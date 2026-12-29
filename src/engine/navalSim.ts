import { WEATHER_TABLE } from '../data/terrainTable';
import type {
  AutoPauseTrigger,
  Domain,
  Faction,
  General,
  LandUnit,
  MapNode,
  NavalTaskForce,
  ShipUnit,
  SimLogEntry,
  WeatherType,
} from '../types/engine';
import { getNodesInHexRange } from './hexGrid';
import { isLandPassable, isNavalPassable } from './orderQueue';

/**
 * Generic naval combat, daytime air strike, coastal bombardment, per-ship damage control,
 * task-force detachment, and fog-of-war recon engine (PRD Section 3.5).
 * Strictly zero campaign-specific hardcoding.
 */

let detachSequence = 1;

export const CARRIER_STRIKE_RANGE = 2;

export function isKeyFacilityNode(node: MapNode): boolean {
  return Boolean(
    node.isVictoryPoint ||
      node.type === 'PORT' ||
      node.type === 'BEACHHEAD' ||
      node.facilities?.airbase
  );
}

export function getNodesWithinHops(
  startNodeId: string,
  maxHops: number,
  nodesById: Record<string, MapNode>
): Map<string, number> {
  return getNodesInHexRange(startNodeId, maxHops, nodesById);
}

/**
 * Returns all hex/node IDs within carrier air-strike range (default 2 hexes).
 */
export function getEligibleAirStrikeNodeIds(
  tfNodeId: string,
  nodesById: Record<string, MapNode>,
  range = CARRIER_STRIKE_RANGE
): Set<string> {
  const distances = getNodesInHexRange(tfNodeId, range, nodesById);
  const result = new Set<string>();
  for (const [nodeId, dist] of distances.entries()) {
    if (dist > 0) result.add(nodeId);
  }
  return result;
}

/**
 * Returns eligible land nodes that a naval task force at `seaNodeId` can bombard:
 * - Any adjacent land node (1 hop)
 * - Any hostile/contested land node with an airbase within 2 hops of a BEACHHEAD/sea node
 *   (generic coastal-plain airfield doctrine, zero campaign hardcoding)
 */
export function getEligibleBombardTargets(
  seaNodeId: string,
  faction: Faction,
  nodesById: Record<string, MapNode>
): MapNode[] {
  const origin = nodesById[seaNodeId];
  if (!origin || !isNavalPassable(origin)) return [];

  const found = new Map<string, MapNode>();
  const hops = getNodesWithinHops(seaNodeId, 2, nodesById);

  for (const [nodeId, dist] of hops.entries()) {
    if (dist === 0) continue;
    const node = nodesById[nodeId];
    if (!node || !isLandPassable(node)) continue;
    const isHostile = node.controller !== faction;
    if (dist === 1) {
      if (isHostile) found.set(node.id, node);
    } else if (dist === 2 && node.facilities?.airbase && isHostile) {
      // Allow capital ships to reach an airbase directly behind a coastal land sector
      found.set(node.id, node);
    }
  }

  return Array.from(found.values());
}

export function getTaskForceAliveShips(tf: NavalTaskForce): ShipUnit[] {
  return tf.ships.filter((s) => !s.sunk);
}

export function getTaskForceAA(tf: NavalTaskForce): number {
  const raw = getTaskForceAliveShips(tf).reduce((sum, s) => sum + s.aaRating, 0);
  // Defense halved while actively UNLOADing at port/beachhead (PRD Section 3.3)
  return tf.mission === 'UNLOAD' ? raw * 0.5 : raw;
}

export function getTaskForceAirPower(tf: NavalTaskForce): number {
  return getTaskForceAliveShips(tf).reduce((sum, s) => {
    if (s.shipClass !== 'CV' || !s.airPower) return sum;
    if (s.hull <= 30 || s.fire >= 60 || s.ammo <= 0) return sum;
    return sum + s.airPower;
  }, 0);
}

export function hasCapitalGunShips(tf: NavalTaskForce): boolean {
  return getTaskForceAliveShips(tf).some(
    (s) => s.shipClass === 'BB' || s.shipClass === 'CA'
  );
}

export function hasActiveCarriers(tf: NavalTaskForce): boolean {
  return getTaskForceAirPower(tf) > 0;
}

/**
 * Computes ship speed loss from hull damage, flooding, and fire.
 */
export function recalculateShipSpeed(ship: ShipUnit): number {
  if (ship.sunk || ship.hull <= 0) return 0;
  const hullFactor =
    ship.hull <= 25 ? 0.35 : ship.hull <= 50 ? 0.6 : ship.hull <= 75 ? 0.82 : 1.0;
  const floodFactor = 1 - Math.min(0.65, ship.flooding * 0.009);
  const fireFactor = 1 - Math.min(0.25, ship.fire * 0.003);
  const computed = Math.round(ship.maxSpeed * Math.min(hullFactor, floodFactor) * fireFactor);
  return Math.max(4, Math.min(ship.maxSpeed, computed));
}

export function isShipHeavilyDamaged(ship: ShipUnit): boolean {
  return !ship.sunk && (ship.hull <= 50 || ship.flooding >= 35 || ship.fire >= 40);
}

export function canDetachDamagedShips(tf: NavalTaskForce): boolean {
  const alive = getTaskForceAliveShips(tf);
  const damaged = alive.filter(isShipHeavilyDamaged);
  return damaged.length > 0 && damaged.length < alive.length;
}

/**
 * Splits heavily damaged ships into an independent retreating NavalTaskForce
 * so the main battle group regains full speed (PRD Section 3.4).
 */
export function detachDamagedShips(
  tf: NavalTaskForce,
  nodesById: Record<string, MapNode>
): {
  updatedOriginal: NavalTaskForce;
  detachedForce: NavalTaskForce | null;
  reason?: string;
} {
  const alive = getTaskForceAliveShips(tf);
  const damaged = alive.filter(isShipHeavilyDamaged);

  if (damaged.length === 0) {
    return {
      updatedOriginal: tf,
      detachedForce: null,
      reason: '编队内当前无重伤舰船（舰体≤50%、进水≥35% 或起火≥40%）。',
    };
  }

  if (damaged.length >= alive.length) {
    return {
      updatedOriginal: tf,
      detachedForce: null,
      reason: '全队存活舰船均已重伤，建议直接对整支编队下达撤退指令。',
    };
  }

  const damagedIds = new Set(damaged.map((s) => s.id));
  const remainingShips = tf.ships.filter((s) => !damagedIds.has(s.id));

  // Choose an adjacent friendly port or safest passable sea node for immediate withdrawal
  const origin = nodesById[tf.nodeId];
  let retreatTargetId: string | undefined;
  if (origin) {
    const passableNeighbors = origin.neighbors
      .map((id) => nodesById[id])
      .filter((n): n is MapNode => Boolean(n && isNavalPassable(n)));
    const friendlyPort = passableNeighbors.find(
      (n) => n.controller === tf.faction && n.type === 'PORT'
    );
    const friendlyBeach = passableNeighbors.find((n) => n.controller === tf.faction);
    retreatTargetId = friendlyPort?.id ?? friendlyBeach?.id ?? passableNeighbors[0]?.id;
  }

  const detId = `${tf.id}_det_${detachSequence++}`;
  const detachedForce: NavalTaskForce = {
    id: detId,
    name: `${tf.name.split(' ')[0]} · 重伤分队`,
    faction: tf.faction,
    nodeId: tf.nodeId,
    targetNodeId: retreatTargetId,
    travelProgress: 0,
    mission: 'RETREAT',
    generalId: tf.generalId,
    ships: damaged.map((s) => ({ ...s })),
    intelLevel: tf.intelLevel,
    cargoLoaded: 0,
    inCombat: false,
    detachedFromId: tf.id,
  };

  return {
    updatedOriginal: {
      ...tf,
      ships: remainingShips,
    },
    detachedForce,
  };
}

/**
 * Per-ship damage control resolved EVERY TICK (15 min) per PRD Section 3.5.3:
 * Δhull = -(fire * 0.04 + flooding * 0.06)
 * DC reduction per tick = 2 + general.defense * 0.04 (doubled when retreating or disengaged).
 */
export function stepNavalDamageControlTick(params: {
  navalForces: NavalTaskForce[];
  generalsById: Record<string, General>;
  playerFaction: Faction;
}): {
  navalForces: NavalTaskForce[];
  logs: SimLogEntry[];
} {
  const logs: SimLogEntry[] = [];

  const nextForces = params.navalForces.map((tf) => {
    const general = params.generalsById[tf.generalId];
    const baseDc = 2 + (general?.defense ?? 60) * 0.04;
    const disengagedOrRetreating = tf.mission === 'RETREAT' || !tf.inCombat;
    const dcRate = disengagedOrRetreating ? baseDc * 2 : baseDc * 0.55;

    let anyChanged = false;
    const nextShips = tf.ships.map((ship) => {
      if (ship.sunk) return ship;
      if (ship.fire <= 0 && ship.flooding <= 0) {
        const syncedSpeed = recalculateShipSpeed(ship);
        if (syncedSpeed !== ship.currentSpeed) {
          anyChanged = true;
          return { ...ship, currentSpeed: syncedSpeed };
        }
        return ship;
      }

      anyChanged = true;
      const hullLoss = ship.fire * 0.04 + ship.flooding * 0.06;
      const nextHull = Math.max(0, Number((ship.hull - hullLoss).toFixed(2)));
      const nextFire = Math.max(0, Number((ship.fire - dcRate).toFixed(1)));
      const nextFlood = Math.max(0, Number((ship.flooding - dcRate).toFixed(1)));

      if (nextHull <= 0) {
        logs.push({
          category: 'URGENT',
          tag: '【舰船沉没】',
          text: `${tf.name} 所属 ${ship.name} 因损管失败（起火/进水失控）已沉没！`,
          priority: 'URGENT',
        });
        return {
          ...ship,
          hull: 0,
          fire: 0,
          flooding: 0,
          currentSpeed: 0,
          sunk: true,
        };
      }

      const nextSpeed = recalculateShipSpeed({
        ...ship,
        hull: nextHull,
        fire: nextFire,
        flooding: nextFlood,
      });

      if (
        tf.faction === params.playerFaction &&
        ship.fire > 0 &&
        nextFire === 0 &&
        nextFlood === 0
      ) {
        logs.push({
          category: 'NAVAL',
          tag: '【损管脱险】',
          text: `${tf.name} 的 ${ship.name} 火势已扑灭、进水受控（舰体 ${Math.round(nextHull)}%，航速 ${nextSpeed}kt）。`,
          priority: 'NORMAL',
        });
      }

      return {
        ...ship,
        hull: nextHull,
        fire: nextFire,
        flooding: nextFlood,
        currentSpeed: nextSpeed,
      };
    });

    if (!anyChanged) return tf;
    return { ...tf, ships: nextShips };
  });

  return { navalForces: nextForces, logs };
}

const SHIP_ARMOR_MULT: Record<ShipUnit['shipClass'], number> = {
  BB: 0.78,
  CA: 0.92,
  DD: 1.1,
  CV: 1.15,
  AP: 1.25,
};

function pickWeightedTargetIndex(
  ships: ShipUnit[],
  candidates: number[],
  mode: 'SURFACE' | 'AIR'
): number {
  const hasScreen = candidates.some(
    (idx) => ships[idx].shipClass === 'DD' || ships[idx].shipClass === 'CA' || ships[idx].shipClass === 'BB'
  );
  const weights = candidates.map((idx) => {
    const cls = ships[idx].shipClass;
    if (mode === 'AIR') {
      // Aircraft prioritize high-value CV / BB / AP
      if (cls === 'CV') return 3.0;
      if (cls === 'BB') return 2.2;
      if (cls === 'AP') return 1.8;
      return 1.2;
    }
    // Surface gunfire: escorts (BB/CA/DD) screen fragile CV/AP while alive
    if (!hasScreen) return 1.0;
    if (cls === 'BB') return 3.0;
    if (cls === 'CA') return 2.6;
    if (cls === 'DD') return 2.2;
    return 0.6;
  });
  const total = weights.reduce((s, w) => s + w, 0);
  let cursor = Math.random() * total;
  for (let i = 0; i < candidates.length; i++) {
    cursor -= weights[i];
    if (cursor <= 0) return candidates[i];
  }
  return candidates[candidates.length - 1];
}

function applyDistributedDamage(
  target: NavalTaskForce,
  totalDamage: number,
  options: {
    fireChance: number;
    floodChance: number;
    fireScale: number;
    floodScale: number;
    mode?: 'SURFACE' | 'AIR';
  }
): {
  updated: NavalTaskForce;
  sunkNames: string[];
  damagedSummary: string;
} {
  const aliveIndices = target.ships
    .map((s, idx) => (s.sunk ? -1 : idx))
    .filter((idx) => idx >= 0);
  if (aliveIndices.length === 0 || totalDamage <= 0) {
    return { updated: target, sunkNames: [], damagedSummary: '未造成有效命中' };
  }

  const nextShips = target.ships.map((s) => ({ ...s }));
  const sunkNames: string[] = [];
  const hits: string[] = [];

  // Split damage into 1-3 salvo hits across alive ships
  const hitCount = Math.min(aliveIndices.length, totalDamage >= 30 ? 3 : totalDamage >= 14 ? 2 : 1);
  let remaining = totalDamage;

  for (let i = 0; i < hitCount; i++) {
    const pickPool = aliveIndices.filter((idx) => !nextShips[idx].sunk);
    if (pickPool.length === 0) break;
    const targetIdx = pickWeightedTargetIndex(nextShips, pickPool, options.mode ?? 'SURFACE');
    const ship = nextShips[targetIdx];
    const share = i === hitCount - 1 ? remaining : remaining * (0.45 + Math.random() * 0.25);
    remaining = Math.max(0, remaining - share);

    const armorMult = SHIP_ARMOR_MULT[ship.shipClass];
    const hullDmg = Math.max(2, Math.round(share * armorMult));
    ship.hull = Math.max(0, Math.round((ship.hull - hullDmg) * 10) / 10);

    let extraFire = 0;
    let extraFlood = 0;
    if (Math.random() < options.fireChance) {
      extraFire = Math.round(hullDmg * options.fireScale + 6);
      ship.fire = Math.min(100, Math.round(ship.fire + extraFire));
    }
    if (Math.random() < options.floodChance) {
      extraFlood = Math.round(hullDmg * options.floodScale + 8);
      ship.flooding = Math.min(100, Math.round(ship.flooding + extraFlood));
    }

    if (ship.hull <= 0) {
      ship.hull = 0;
      ship.fire = 0;
      ship.flooding = 0;
      ship.currentSpeed = 0;
      ship.sunk = true;
      sunkNames.push(ship.name);
      hits.push(`${ship.name} 沉没`);
    } else {
      ship.currentSpeed = recalculateShipSpeed(ship);
      const flags = [
        extraFire > 0 ? `火+${extraFire}` : '',
        extraFlood > 0 ? `水+${extraFlood}` : '',
      ]
        .filter(Boolean)
        .join('/');
      hits.push(`${ship.name} -${hullDmg}${flags ? `(${flags})` : ''}`);
    }
  }

  return {
    updated: { ...target, ships: nextShips, inCombat: true },
    sunkNames,
    damagedSummary: hits.join('，'),
  };
}

export interface NavalCombatWaveResult {
  nodes: MapNode[];
  navalForces: NavalTaskForce[];
  landUnits: LandUnit[];
  logs: SimLogEntry[];
  autoPauses: AutoPauseTrigger[];
  seenEnemyIds: string[];
}

/**
 * Runs every 2 ticks (30 game minutes) per PRD Section 3.5.2:
 * - Daytime air strikes from operable airbases and CV task forces
 * - Surface gun/torpedo battles (same-node encounter, enhanced at night / straits)
 * - Coastal shore bombardment (BOMBARD mission, 2h / 8 ticks, hits airbase.integrity & land org)
 */
export function stepNavalCombatWave(params: {
  nodes: MapNode[];
  navalForces: NavalTaskForce[];
  landUnits: LandUnit[];
  generalsById: Record<string, General>;
  enabledDomains: Domain[];
  weather: WeatherType;
  isDay: boolean;
  playerFaction: Faction;
  seenEnemyIds: string[];
}): NavalCombatWaveResult {
  const logs: SimLogEntry[] = [];
  const autoPauses: AutoPauseTrigger[] = [];
  const seenSet = new Set(params.seenEnemyIds);

  const weatherMod = WEATHER_TABLE[params.weather];
  const nextNodes = params.nodes.map((n) => ({
    ...n,
    facilities: n.facilities
      ? {
          ...n.facilities,
          airbase: n.facilities.airbase ? { ...n.facilities.airbase } : undefined,
        }
      : undefined,
  }));
  const nodesById: Record<string, MapNode> = {};
  for (const n of nextNodes) nodesById[n.id] = n;

  // Reset inCombat flag at start of wave; engagements below set it true
  const nextNaval: NavalTaskForce[] = params.navalForces.map((tf) => ({
    ...tf,
    inCombat: false,
    ships: tf.ships.map((s) => ({ ...s })),
  }));
  let nextLand = params.landUnits.map((u) => ({ ...u }));

  const recordFirstContact = (enemyTf: NavalTaskForce, reasonNodeName: string) => {
    if (enemyTf.faction === params.playerFaction) return;
    if (seenSet.has(enemyTf.id)) return;
    seenSet.add(enemyTf.id);
    const msg = `首次接触敌方海军编队（位置：${reasonNodeName}），敌情已标记！`;
    logs.push({
      category: 'URGENT',
      tag: '【首次接敌】',
      text: msg,
      priority: 'URGENT',
    });
    autoPauses.push({
      type: 'FIRST_CONTACT',
      title: '首次接触敌军舰队',
      detail: msg,
      nodeId: enemyTf.nodeId,
      unitId: enemyTf.id,
    });
  };

  const recordKeyNodeAttack = (node: MapNode, detail: string) => {
    if (node.controller !== params.playerFaction) return;
    if (!isKeyFacilityNode(node)) return;
    autoPauses.push({
      type: 'KEY_NODE_UNDER_ATTACK',
      title: `关键节点遭袭：${node.name}`,
      detail,
      nodeId: node.id,
    });
  };

  // ------------------------------------------------------------------
  // 1. Daytime Air Strikes (Airbases + Carriers)
  // ------------------------------------------------------------------
  const canFlyAir =
    params.isDay &&
    params.enabledDomains.includes('AIR') &&
    weatherMod.airSortieMultiplier > 0;

  if (canFlyAir) {
    // 1A. Operable Land Airbases strike enemy naval forces within airRange hops
    for (const node of nextNodes) {
      const airbase = node.facilities?.airbase;
      if (!airbase) continue;
      if (node.controller !== 'ALLIES' && node.controller !== 'AXIS') continue;
      if (airbase.integrity < 40 || airbase.aviationFuel <= 0) continue;

      const hops = getNodesWithinHops(node.id, airbase.airRange, nodesById);
      const candidates = nextNaval
        .map((tf, idx) => ({ tf, idx, dist: hops.get(tf.nodeId) }))
        .filter(
          (item): item is { tf: NavalTaskForce; idx: number; dist: number } =>
            item.dist !== undefined &&
            item.tf.faction !== node.controller &&
            getTaskForceAliveShips(item.tf).length > 0 &&
            (item.tf.faction !== params.playerFaction
              ? item.tf.intelLevel >= 1
              : true)
        )
        .sort((a, b) => a.dist - b.dist);

      if (candidates.length === 0) continue;
      const targetEntry = candidates[0];
      const targetTf = nextNaval[targetEntry.idx];

      // Average aggression of friendly ground commanders at this node (fallback 70)
      const localGens = nextLand
        .filter((u) => u.nodeId === node.id && u.faction === node.controller)
        .map((u) => params.generalsById[u.generalId]?.aggression ?? 70);
      const avgAggression =
        localGens.length > 0
          ? localGens.reduce((s, v) => s + v, 0) / localGens.length
          : 70;

      const targetAA = getTaskForceAA(targetTf);
      const effectivePower = airbase.squadronPower * (airbase.integrity / 100);
      const rawHit =
        effectivePower * (1 + avgAggression / 200) * weatherMod.airSortieMultiplier -
        targetAA * 0.6;

      airbase.aviationFuel = Math.max(0, Number((airbase.aviationFuel - 4).toFixed(1)));

      const targetNode = nodesById[targetTf.nodeId];
      if (rawHit > 4) {
        const dmg = Math.min(48, Math.round(rawHit * 0.65));
        const res = applyDistributedDamage(targetTf, dmg, {
          fireChance: 0.72,
          floodChance: 0.48,
          fireScale: 0.85,
          floodScale: 0.7,
          mode: 'AIR',
        });
        // Reveal attacked enemy
        if (targetTf.faction !== params.playerFaction) {
          res.updated.intelLevel = Math.max(res.updated.intelLevel, 2) as 0 | 1 | 2 | 3;
          recordFirstContact(res.updated, targetNode?.name ?? targetTf.nodeId);
        }
        nextNaval[targetEntry.idx] = res.updated;

        const text = `【${airbase.name}】航空队对 ${targetNode?.name ?? targetTf.nodeId} 敌舰队发动空袭（命中值 ${Math.round(rawHit)}）：${res.damagedSummary}。`;
        logs.push({
          category: 'NAVAL',
          tag: '【基地空袭】',
          text,
          priority: res.sunkNames.length > 0 || targetTf.faction === params.playerFaction ? 'URGENT' : 'AMBER',
        });
        if (targetTf.faction === params.playerFaction && targetNode) {
          recordKeyNodeAttack(targetNode, text);
        }
      } else {
        logs.push({
          category: 'NAVAL',
          tag: '【空袭受阻】',
          text: `【${airbase.name}】航空队出击 ${targetNode?.name ?? targetTf.nodeId}，遭目标防空火力拦截未能造成重创。`,
          priority: 'NORMAL',
        });
      }
    }

    // 1B. Carrier (CV) Task Force Air Strikes
    for (let i = 0; i < nextNaval.length; i++) {
      const attacker = nextNaval[i];
      if (getTaskForceAliveShips(attacker).length === 0) continue;
      if (attacker.mission === 'RETREAT' || attacker.mission === 'UNLOAD') continue;
      const cvPower = getTaskForceAirPower(attacker);
      if (cvPower <= 0) continue;

      const hops = getNodesWithinHops(attacker.nodeId, CARRIER_STRIKE_RANGE, nodesById);
      const preferredNode = attacker.strikeTargetNodeId;
      const hasExplicitTarget = attacker.mission === 'AIR_STRIKE' && Boolean(preferredNode);

      if (hasExplicitTarget && preferredNode && !hops.has(preferredNode)) {
        const destName = nodesById[preferredNode]?.name ?? preferredNode;
        logs.push({
          category: 'NAVAL',
          tag: '【超距取消】',
          text: `${attacker.name} 指定的空袭目标格【${destName}】超出舰载机航程（${CARRIER_STRIKE_RANGE} 格），出击中止。`,
          priority: 'AMBER',
        });
        nextNaval[i] = { ...attacker, mission: 'IDLE', strikeTargetNodeId: undefined };
        continue;
      }

      const candidates = nextNaval
        .map((tf, idx) => ({ tf, idx, dist: hops.get(tf.nodeId) }))
        .filter(
          (item): item is { tf: NavalTaskForce; idx: number; dist: number } => {
            if (item.idx === i || item.dist === undefined) return false;
            if (item.tf.faction === attacker.faction) return false;
            if (getTaskForceAliveShips(item.tf).length === 0) return false;
            if (hasExplicitTarget) {
              return item.tf.nodeId === preferredNode;
            }
            return item.dist <= CARRIER_STRIKE_RANGE;
          }
        )
        .sort((a, b) => a.dist - b.dist);

      if (candidates.length === 0) {
        if (hasExplicitTarget && preferredNode) {
          const destName = nodesById[preferredNode]?.name ?? preferredNode;
          // Also check if attacking an enemy land airbase in the designated target hex
          const tgtLandNode = nodesById[preferredNode];
          if (tgtLandNode?.facilities?.airbase && tgtLandNode.controller !== attacker.faction) {
            const general = params.generalsById[attacker.generalId];
            const traitMult = general?.trait === 'CARRIER_ACE' ? 1.2 : 1.0;
            const integLoss = Math.max(
              4,
              Math.round(cvPower * 0.14 * traitMult * weatherMod.airSortieMultiplier)
            );
            tgtLandNode.facilities.airbase.integrity = Math.max(
              0,
              tgtLandNode.facilities.airbase.integrity - integLoss
            );
            nextNaval[i] = {
              ...attacker,
              inCombat: true,
              ships: attacker.ships.map((s) =>
                !s.sunk && s.shipClass === 'CV' && s.airPower
                  ? { ...s, ammo: Math.max(0, s.ammo - 6) }
                  : s
              ),
            };
            const text = `${attacker.name} 舰载机空袭【${tgtLandNode.name}】航空基地：跑道 -${integLoss}%（余 ${tgtLandNode.facilities.airbase.integrity}%）。`;
            logs.push({
              category: 'NAVAL',
              tag: '【舰载空袭】',
              text,
              priority: tgtLandNode.controller === params.playerFaction ? 'URGENT' : 'AMBER',
            });
            recordKeyNodeAttack(tgtLandNode, text);
            continue;
          }
          logs.push({
            category: 'NAVAL',
            tag: '【目标扑空】',
            text: `${attacker.name} 舰载机飞抵目标格【${destName}】，未发现敌方舰艇或机场目标，返航待命。`,
            priority: 'NORMAL',
          });
          nextNaval[i] = { ...attacker, mission: 'IDLE', strikeTargetNodeId: undefined };
        }
        continue;
      }

      const targetEntry = candidates[0];
      const targetTf = nextNaval[targetEntry.idx];
      if (
        !hasExplicitTarget &&
        attacker.faction === params.playerFaction &&
        targetTf.intelLevel === 0
      ) {
        continue;
      }

      const general = params.generalsById[attacker.generalId];
      const traitMult = general?.trait === 'CARRIER_ACE' ? 1.2 : 1.0;
      const targetAA = getTaskForceAA(targetTf);
      const wavePower = cvPower * 0.55 * traitMult;
      const rawHit =
        wavePower * (1 + (general?.aggression ?? 70) / 200) * weatherMod.airSortieMultiplier -
        targetAA * 0.6;

      // Consume CV ammo
      nextNaval[i] = {
        ...attacker,
        inCombat: true,
        ships: attacker.ships.map((s) =>
          !s.sunk && s.shipClass === 'CV' && s.airPower
            ? { ...s, ammo: Math.max(0, s.ammo - 6) }
            : s
        ),
      };

      const targetNode = nodesById[targetTf.nodeId];
      if (rawHit > 4) {
        const dmg = Math.min(54, Math.round(rawHit * 0.6));
        const res = applyDistributedDamage(targetTf, dmg, {
          fireChance: 0.75,
          floodChance: 0.55,
          fireScale: 0.9,
          floodScale: 0.75,
          mode: 'AIR',
        });
        if (targetTf.faction !== params.playerFaction) {
          res.updated.intelLevel = Math.max(res.updated.intelLevel, 2) as 0 | 1 | 2 | 3;
          recordFirstContact(res.updated, targetNode?.name ?? targetTf.nodeId);
        }
        nextNaval[targetEntry.idx] = res.updated;

        const text = `${attacker.name} 舰载机群空袭【${targetNode?.name ?? targetTf.nodeId}】敌舰队（命中值 ${Math.round(rawHit)}）：${res.damagedSummary}。`;
        logs.push({
          category: 'NAVAL',
          tag: '【舰载空袭】',
          text,
          priority: res.sunkNames.length > 0 || targetTf.faction === params.playerFaction ? 'URGENT' : 'AMBER',
        });
        if (targetTf.faction === params.playerFaction && targetNode) {
          recordKeyNodeAttack(targetNode, text);
        }
      } else {
        logs.push({
          category: 'NAVAL',
          tag: '【空袭交战】',
          text: `${attacker.name} 舰载机出击【${targetNode?.name ?? targetTf.nodeId}】，被敌防空火力压缩，未取得决定性命中。`,
          priority: 'NORMAL',
        });
      }
    }
  }

  // ------------------------------------------------------------------
  // 2. Surface Gun / Torpedo Battle (Same-node encounter, night bonus)
  // ------------------------------------------------------------------
  const forcesByNode = new Map<string, number[]>();
  for (let i = 0; i < nextNaval.length; i++) {
    const tf = nextNaval[i];
    if (getTaskForceAliveShips(tf).length === 0) continue;
    const list = forcesByNode.get(tf.nodeId) ?? [];
    list.push(i);
    forcesByNode.set(tf.nodeId, list);
  }

  for (const [nodeId, indices] of forcesByNode.entries()) {
    const alliesIdx = indices.filter((i) => nextNaval[i].faction === 'ALLIES');
    const axisIdx = indices.filter((i) => nextNaval[i].faction === 'AXIS');
    if (alliesIdx.length === 0 || axisIdx.length === 0) continue;

    const node = nodesById[nodeId];
    const isStrait = node?.terrain === 'STRAIT';
    const battleTag = !params.isDay ? '【夜间炮雷战】' : '【水面交火】';

    // Same-node encounter guarantees exact visibility
    for (const idx of indices) {
      if (nextNaval[idx].faction !== params.playerFaction) {
        nextNaval[idx].intelLevel = 3;
        recordFirstContact(nextNaval[idx], node?.name ?? nodeId);
      }
    }

    const resolveSalvo = (attackers: number[], defenders: number[]) => {
      for (const aIdx of attackers) {
        const atk = nextNaval[aIdx];
        const aliveDef = defenders.filter((dIdx) => getTaskForceAliveShips(nextNaval[dIdx]).length > 0);
        if (aliveDef.length === 0) break;

        const targetIdx = aliveDef[Math.floor(Math.random() * aliveDef.length)];
        const def = nextNaval[targetIdx];
        const gen = params.generalsById[atk.generalId];

        const nightTraitMult =
          !params.isDay && gen?.trait === 'NIGHT_FIGHTER'
            ? 1.35
            : !params.isDay && isStrait
              ? 1.15
              : 1.0;

        // PRD 3.3: UNLOAD halves defensive capability (and weakens outgoing gunfire)
        const atkUnloadPenalty = atk.mission === 'UNLOAD' ? 0.5 : 1.0;
        const defUnloadMult = def.mission === 'UNLOAD' ? 1.5 : 1.0;

        let totalDmg = 0;
        let hasTorpedoThreat = false;
        const updatedAtkShips = atk.ships.map((ship) => {
          if (ship.sunk) return ship;
          const ammoMult = ship.ammo > 0 ? 1 : 0.2;
          const randFactor = 1 + (Math.random() * 0.3 - 0.15);
          const shipDmg =
            ship.firepower * ammoMult * nightTraitMult * atkUnloadPenalty * randFactor;
          // Phase 2.1 tuning: raise gun/torpedo coefficient from 0.12 -> 0.22 so BB/CA salvos feel decisive
          totalDmg += shipDmg * 0.22;
          if (!params.isDay && (ship.shipClass === 'DD' || ship.shipClass === 'CA')) {
            hasTorpedoThreat = true;
          }
          return {
            ...ship,
            ammo: Math.max(0, ship.ammo - 6),
          };
        });

        totalDmg = Math.max(6, Math.round(totalDmg * defUnloadMult));
        nextNaval[aIdx] = { ...atk, ships: updatedAtkShips, inCombat: true };

        const res = applyDistributedDamage(def, totalDmg, {
          fireChance: 0.65,
          floodChance: hasTorpedoThreat ? 0.72 : 0.35,
          fireScale: 0.7,
          floodScale: hasTorpedoThreat ? 1.05 : 0.55,
          mode: 'SURFACE',
        });
        nextNaval[targetIdx] = res.updated;

        logs.push({
          category: 'NAVAL',
          tag: battleTag,
          text: `${atk.name} 于【${node?.name ?? nodeId}】重炮/鱼雷攻击 ${def.name}：${res.damagedSummary}。`,
          priority: res.sunkNames.length > 0 || def.faction === params.playerFaction ? 'URGENT' : 'AMBER',
        });
      }
    };

    resolveSalvo(alliesIdx, axisIdx);
    resolveSalvo(axisIdx, alliesIdx);

    if (node) {
      recordKeyNodeAttack(
        node,
        `敌军舰队正在【${node.name}】海域与我方发生炮雷交战！`
      );
    }
  }

  // ------------------------------------------------------------------
  // 3. Coastal Shore Bombardment (BB / CA, 2 hours = 8 ticks)
  // ------------------------------------------------------------------
  for (let i = 0; i < nextNaval.length; i++) {
    const tf = nextNaval[i];
    if (tf.mission !== 'BOMBARD' || tf.targetNodeId) continue;
    const capitalShips = getTaskForceAliveShips(tf).filter(
      (s) => s.shipClass === 'BB' || s.shipClass === 'CA'
    );
    if (capitalShips.length === 0) {
      if (tf.faction === params.playerFaction) {
        logs.push({
          category: 'NAVAL',
          tag: '【炮击中止】',
          text: `${tf.name} 缺乏主力舰（BB/CA），无法执行沿岸对陆炮击。`,
          priority: 'AMBER',
        });
      }
      nextNaval[i] = { ...tf, mission: 'IDLE', bombardTicksRemaining: undefined, bombardTargetNodeId: undefined };
      continue;
    }

    const candidates = getEligibleBombardTargets(tf.nodeId, tf.faction, nodesById);
    if (candidates.length === 0) {
      if (tf.faction === params.playerFaction) {
        logs.push({
          category: 'NAVAL',
          tag: '【无炮击目标】',
          text: `${tf.name} 当前海域周边无敌方陆地据点可供炮击。`,
          priority: 'NORMAL',
        });
      }
      nextNaval[i] = { ...tf, mission: 'IDLE', bombardTicksRemaining: undefined, bombardTargetNodeId: undefined };
      continue;
    }

    // Prefer explicitly targeted node, otherwise prioritize airbase or victory point
    const targetNode =
      candidates.find((c) => c.id === tf.bombardTargetNodeId) ??
      candidates.find((c) => Boolean(c.facilities?.airbase)) ??
      candidates.find((c) => c.isVictoryPoint) ??
      candidates[0];

    const rawPower = capitalShips.reduce(
      (sum, s) => sum + s.firepower * (s.ammo > 0 ? 1 : 0.2),
      0
    );
    const remainingTicks = (tf.bombardTicksRemaining ?? 8) - 2;

    // Damage airbase runway & aviation fuel
    let airbaseNote = '';
    if (targetNode.facilities?.airbase) {
      const integLoss = Math.max(4, Math.round(rawPower * 0.14));
      const fuelLoss = Math.max(2, Math.round(rawPower * 0.08));
      targetNode.facilities.airbase.integrity = Math.max(
        0,
        targetNode.facilities.airbase.integrity - integLoss
      );
      targetNode.facilities.airbase.aviationFuel = Math.max(
        0,
        targetNode.facilities.airbase.aviationFuel - fuelLoss
      );
      airbaseNote = `跑道 -${integLoss}%（余 ${targetNode.facilities.airbase.integrity}%），航油 -${fuelLoss}%`;
    }

    // Reduce defending garrison organization & light manpower attrition
    const orgLoss = Math.max(3, Math.round(rawPower * 0.09));
    let hitGarrisonCount = 0;
    nextLand = nextLand.map((u) => {
      if (u.nodeId !== targetNode.id || u.faction === tf.faction) return u;
      hitGarrisonCount++;
      const mpLoss = Math.min(u.manpower, Math.round(rawPower * 0.7));
      return {
        ...u,
        organization: Math.max(5, Math.round(u.organization - orgLoss)),
        manpower: Math.max(100, u.manpower - mpLoss),
      };
    });

    // Consume BB/CA ammo and update remaining bombardment duration
    const updatedShips = tf.ships.map((s) =>
      !s.sunk && (s.shipClass === 'BB' || s.shipClass === 'CA')
        ? { ...s, ammo: Math.max(0, s.ammo - 7) }
        : s
    );

    nextNaval[i] = {
      ...tf,
      ships: updatedShips,
      inCombat: true,
      mission: remainingTicks <= 0 ? 'IDLE' : 'BOMBARD',
      bombardTargetNodeId: remainingTicks <= 0 ? undefined : targetNode.id,
      bombardTicksRemaining: remainingTicks <= 0 ? undefined : remainingTicks,
    };

    const noteParts = [
      airbaseNote,
      hitGarrisonCount > 0 ? `驻军组织度 -${orgLoss}%` : '',
    ]
      .filter(Boolean)
      .join('，');

    const text = `${tf.name} 对【${targetNode.name}】实施沿岸炮击：${noteParts || '震慑敌阵地'}。${remainingTicks <= 0 ? '（2小时炮击任务完成）' : ''}`;
    logs.push({
      category: 'NAVAL',
      tag: '【沿岸炮击】',
      text,
      priority: targetNode.controller === params.playerFaction ? 'URGENT' : 'AMBER',
    });

    recordKeyNodeAttack(targetNode, text);
  }

  return {
    nodes: nextNodes,
    navalForces: nextNaval,
    landUnits: nextLand,
    logs,
    autoPauses,
    seenEnemyIds: Array.from(seenSet),
  };
}

/**
 * Fog-of-war recon update & 6-hour decay (PRD Section 3.5.1):
 * - Friendly units always stay intelLevel = 3
 * - Every 6 hours (decayThisTick = true): enemy intelLevel decays by 1 (min 0)
 * - Refreshed by same-node contact (3), adjacent patrol/probe, daytime airbase recon, and CV recon
 * - Weather reconClarityDelta shifts air/adjacent clarity
 */
export function updateFogOfWar(params: {
  nodes: MapNode[];
  navalForces: NavalTaskForce[];
  landUnits: LandUnit[];
  enabledDomains: Domain[];
  weather: WeatherType;
  isDay: boolean;
  playerFaction: Faction;
  decayThisTick: boolean;
  seenEnemyIds: string[];
}): {
  navalForces: NavalTaskForce[];
  landUnits: LandUnit[];
  logs: SimLogEntry[];
  autoPauses: AutoPauseTrigger[];
  seenEnemyIds: string[];
} {
  const logs: SimLogEntry[] = [];
  const autoPauses: AutoPauseTrigger[] = [];
  const seenSet = new Set(params.seenEnemyIds);
  const weatherMod = WEATHER_TABLE[params.weather];

  const nodesById: Record<string, MapNode> = {};
  for (const n of params.nodes) nodesById[n.id] = n;

  // Map best observed intelLevel per nodeId from friendly sensors
  const sensorClarity = new Map<string, number>();
  const raiseClarity = (nodeId: string, level: number) => {
    const clamped = Math.max(0, Math.min(3, level));
    const prev = sensorClarity.get(nodeId) ?? 0;
    if (clamped > prev) sensorClarity.set(nodeId, clamped);
  };

  // 1. Friendly naval units: same node = 3, adjacent PATROL/IDLE = 2 + weather delta
  for (const tf of params.navalForces) {
    if (tf.faction !== params.playerFaction) continue;
    if (getTaskForceAliveShips(tf).length === 0) continue;
    raiseClarity(tf.nodeId, 3);

    const origin = nodesById[tf.nodeId];
    if (origin) {
      const adjBase = tf.mission === 'PATROL' ? 2 : 1;
      for (const nId of origin.neighbors) {
        raiseClarity(nId, Math.max(1, adjBase + weatherMod.reconClarityDelta));
      }
    }

    // Daytime carrier recon within 2 hops
    if (
      params.isDay &&
      params.enabledDomains.includes('AIR') &&
      weatherMod.airSortieMultiplier > 0 &&
      hasActiveCarriers(tf)
    ) {
      const hops = getNodesWithinHops(tf.nodeId, 2, nodesById);
      for (const [nId, dist] of hops.entries()) {
        const base = dist <= 1 ? 3 : 2;
        raiseClarity(nId, base + weatherMod.reconClarityDelta);
      }
    }
  }

  // 2. Friendly land units: same node = 3, adjacent PROBE/ATTACK = 2 + weather delta
  for (const u of params.landUnits) {
    if (u.faction !== params.playerFaction) continue;
    raiseClarity(u.nodeId, 3);

    const origin = nodesById[u.nodeId];
    if (origin) {
      const adjBase = u.posture === 'PROBE' || u.posture === 'ATTACK' ? 2 : 1;
      for (const nId of origin.neighbors) {
        raiseClarity(nId, Math.max(1, adjBase + weatherMod.reconClarityDelta));
      }
    }
  }

  // 3. Friendly operable airbase daytime recon within airRange hops
  if (
    params.isDay &&
    params.enabledDomains.includes('AIR') &&
    weatherMod.airSortieMultiplier > 0
  ) {
    for (const node of params.nodes) {
      const airbase = node.facilities?.airbase;
      if (!airbase || node.controller !== params.playerFaction) continue;
      if (airbase.integrity < 40 || airbase.aviationFuel <= 0) continue;

      const hops = getNodesWithinHops(node.id, airbase.airRange, nodesById);
      for (const [nId, dist] of hops.entries()) {
        const base = dist <= 1 ? 3 : 2;
        raiseClarity(nId, base + weatherMod.reconClarityDelta);
      }
    }
  }

  const nextNaval = params.navalForces.map((tf) => {
    if (tf.faction === params.playerFaction) {
      return tf.intelLevel === 3 ? tf : { ...tf, intelLevel: 3 as const };
    }
    const prev = tf.intelLevel;
    const decayed = params.decayThisTick ? Math.max(0, prev - 1) : prev;
    const observed = sensorClarity.get(tf.nodeId) ?? 0;
    const nextLevel = Math.max(decayed, observed) as 0 | 1 | 2 | 3;

    if (nextLevel >= 1 && prev === 0 && !seenSet.has(tf.id)) {
      seenSet.add(tf.id);
      const nodeName = nodesById[tf.nodeId]?.name ?? tf.nodeId;
      const msg = `侦察发现敌方海军编队活动于【${nodeName}】（情报等级 L${nextLevel}）。`;
      logs.push({
        category: 'URGENT',
        tag: '【侦察接触】',
        text: msg,
        priority: 'URGENT',
      });
      autoPauses.push({
        type: 'FIRST_CONTACT',
        title: '首次发现敌方舰队',
        detail: msg,
        nodeId: tf.nodeId,
        unitId: tf.id,
      });
    }

    return nextLevel === prev ? tf : { ...tf, intelLevel: nextLevel };
  });

  const nextLand = params.landUnits.map((u) => {
    if (u.faction === params.playerFaction) {
      return u.intelLevel === 3 ? u : { ...u, intelLevel: 3 as const };
    }
    const prev = u.intelLevel;
    const decayed = params.decayThisTick ? Math.max(0, prev - 1) : prev;
    const observed = sensorClarity.get(u.nodeId) ?? 0;
    const nextLevel = Math.max(decayed, observed) as 0 | 1 | 2 | 3;

    if (nextLevel >= 1 && prev === 0 && !seenSet.has(u.id)) {
      seenSet.add(u.id);
      const nodeName = nodesById[u.nodeId]?.name ?? u.nodeId;
      const msg = `侦察发现敌方陆军部队活动于【${nodeName}】（情报等级 L${nextLevel}）。`;
      logs.push({
        category: 'URGENT',
        tag: '【陆情接触】',
        text: msg,
        priority: 'URGENT',
      });
      autoPauses.push({
        type: 'FIRST_CONTACT',
        title: '首次发现敌方陆军',
        detail: msg,
        nodeId: u.nodeId,
        unitId: u.id,
      });
    }

    return nextLevel === prev ? u : { ...u, intelLevel: nextLevel };
  });

  return {
    navalForces: nextNaval,
    landUnits: nextLand,
    logs,
    autoPauses,
    seenEnemyIds: Array.from(seenSet),
  };
}
