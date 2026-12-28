import type {
  AutoPauseTrigger,
  Faction,
  LandUnit,
  MapNode,
  NavalTaskForce,
  SimLogEntry,
} from '../types/engine';

/**
 * Generic dual-track logistics engine (PRD Section 3.3).
 * Zero campaign-specific hardcoding: operates strictly on MapNode types,
 * node controllers, supplyPool, facilities.portCapacity, and ship cargoCapacity.
 */

export function getTaskForceCargoCapacity(tf: NavalTaskForce): number {
  return tf.ships
    .filter((s) => !s.sunk)
    .reduce((sum, s) => sum + (s.cargoCapacity ?? 0), 0);
}

export function getTaskForceCargoLoaded(tf: NavalTaskForce): number {
  const cap = getTaskForceCargoCapacity(tf);
  return Math.max(0, Math.min(cap, tf.cargoLoaded ?? 0));
}

export function isSupplySourceNode(node: MapNode, faction: Faction): boolean {
  if (node.controller !== faction) return false;
  if (node.type === 'LAND_BASE') return true;
  if ((node.type === 'PORT' || node.type === 'BEACHHEAD') && node.supplyPool > 0) {
    return true;
  }
  return false;
}

/**
 * Computes the BFS land supply graph for a faction.
 * Seeds from all friendly LAND_BASE nodes and PORT/BEACHHEAD nodes holding supplyPool > 0,
 * traversing along friendly-controlled land edges (and stepping ashore from BEACHHEAD/PORT).
 * Returns a map: reachableNodeId -> sourceNodeId.
 */
export function computeFactionSupplyMap(
  nodes: MapNode[],
  faction: Faction
): Record<string, string> {
  const nodesById: Record<string, MapNode> = {};
  for (const n of nodes) nodesById[n.id] = n;

  const reachedBy: Record<string, string> = {};
  const queue: string[] = [];

  for (const node of nodes) {
    if (isSupplySourceNode(node, faction)) {
      reachedBy[node.id] = node.id;
      queue.push(node.id);
    }
  }

  let head = 0;
  while (head < queue.length) {
    const currentId = queue[head++];
    const current = nodesById[currentId];
    if (!current) continue;
    const sourceId = reachedBy[currentId];

    for (const neighborId of current.neighbors) {
      if (reachedBy[neighborId] !== undefined) continue;
      const neighbor = nodesById[neighborId];
      if (!neighbor) continue;

      // Supply broadcasts along friendly-controlled land nodes (stepping off a friendly beachhead/port onto land)
      const isLandTarget = neighbor.type === 'LAND' || neighbor.type === 'LAND_BASE';
      if (isLandTarget && neighbor.controller === faction) {
        reachedBy[neighborId] = sourceId;
        queue.push(neighborId);
      }
    }
  }

  return reachedBy;
}

export interface LandSupplyStepResult {
  nodes: MapNode[];
  landUnits: LandUnit[];
  logs: SimLogEntry[];
  autoPauses: AutoPauseTrigger[];
}

/**
 * Runs every 6 game hours (24 ticks):
 * - Passive rear replenishment at LAND_BASE and major PORT nodes
 * - Land BFS supply network check for both factions
 * - Resupply connected units (drawing from local/source supplyPool) or drain cut-off units
 * - Replenish aviation fuel at supplied airbases
 * - Emit LOW_SUPPLY auto-pause trigger when a friendly unit crosses below 20%
 */
export function stepLandSupplyNetwork(params: {
  nodes: MapNode[];
  landUnits: LandUnit[];
  playerFaction: Faction;
}): LandSupplyStepResult {
  const logs: SimLogEntry[] = [];
  const autoPauses: AutoPauseTrigger[] = [];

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

  // Gentle passive logistics inflow at major rear ports and land bases
  for (const node of nextNodes) {
    if (node.controller !== 'ALLIES' && node.controller !== 'AXIS') continue;
    const isMajorRearPort =
      node.type === 'PORT' && (node.facilities?.portCapacity ?? 0) >= 60;
    if (node.type === 'LAND_BASE' || isMajorRearPort) {
      const inflow = node.type === 'LAND_BASE' ? 28 : 24;
      node.supplyPool = Math.min(450, node.supplyPool + inflow);
    }
  }

  const supplyMaps: Record<Faction, Record<string, string>> = {
    ALLIES: computeFactionSupplyMap(nextNodes, 'ALLIES'),
    AXIS: computeFactionSupplyMap(nextNodes, 'AXIS'),
  };

  // Top up aviation fuel on supplied friendly airbases
  for (const node of nextNodes) {
    const airbase = node.facilities?.airbase;
    if (!airbase) continue;
    if (node.controller !== 'ALLIES' && node.controller !== 'AXIS') continue;
    const sourceId = supplyMaps[node.controller][node.id];
    if (!sourceId || airbase.aviationFuel >= 100) continue;

    const poolNode =
      node.supplyPool >= 6 ? node : nodesById[sourceId] && nodesById[sourceId].supplyPool >= 6
        ? nodesById[sourceId]
        : undefined;
    if (poolNode) {
      const transfer = Math.min(12, 100 - airbase.aviationFuel, Math.floor(poolNode.supplyPool * 0.5));
      if (transfer > 0) {
        airbase.aviationFuel = Math.min(100, airbase.aviationFuel + transfer);
        poolNode.supplyPool = Math.max(0, poolNode.supplyPool - Math.ceil(transfer * 0.5));
      }
    }
  }

  const nextLandUnits = params.landUnits.map((unit) => {
    const prevSupply = unit.supply;
    const sourceId = supplyMaps[unit.faction][unit.nodeId];
    const node = nodesById[unit.nodeId];
    const supplied = Boolean(sourceId);
    let nextSupply = prevSupply;

    if (supplied && sourceId) {
      // Draw from local node pool first, falling back to BFS supply source node
      const localPool = node && node.controller === unit.faction ? node.supplyPool : 0;
      const sourceNode = nodesById[sourceId];
      const drainNode = localPool >= 4 ? node : sourceNode;

      // Baseline consumption for active posture
      const upkeep =
        unit.posture === 'ATTACK' ? 6 : unit.posture === 'PROBE' ? 4 : unit.posture === 'REST' ? 2 : 3;

      if (drainNode && drainNode.supplyPool > 0) {
        const needed = Math.max(0, 100 - (prevSupply - upkeep));
        const maxRefill = Math.min(18, needed, Math.floor(drainNode.supplyPool * 1.5));
        const poolCost = Math.ceil(maxRefill * 0.45);
        drainNode.supplyPool = Math.max(0, drainNode.supplyPool - poolCost);
        nextSupply = Math.min(100, Math.max(0, prevSupply - upkeep + maxRefill));
      } else {
        nextSupply = Math.max(0, prevSupply - upkeep);
      }
    } else {
      // Cut off from BFS supply network
      const cutOffDrain =
        unit.posture === 'ATTACK' ? 12 : unit.posture === 'REST' ? 6 : 8;
      nextSupply = Math.max(0, prevSupply - cutOffDrain);

      if (unit.faction === params.playerFaction && unit.supplied !== false) {
        logs.push({
          category: 'LOGISTICS',
          tag: '【补给中断】',
          text: `${unit.name} 所在节点（${node?.name ?? unit.nodeId}）已被切断陆路补给线，进入断补状态（当前补给 ${Math.round(nextSupply)}%）。`,
          priority: 'URGENT',
        });
      }
    }

    if (
      unit.faction === params.playerFaction &&
      prevSupply >= 20 &&
      nextSupply < 20
    ) {
      const msg = `${unit.name} 补给跌破 20% 警戒线（当前 ${Math.round(nextSupply)}%），作战效能大幅下滑！`;
      logs.push({
        category: 'URGENT',
        tag: '【补给告急】',
        text: msg,
        priority: 'URGENT',
      });
      autoPauses.push({
        type: 'LOW_SUPPLY',
        title: '补给跌破 20% 警戒线',
        detail: msg,
        nodeId: unit.nodeId,
        unitId: unit.id,
      });
    }

    return {
      ...unit,
      supply: Math.round(nextSupply),
      supplied,
      supplySourceNodeId: sourceId,
    };
  });

  return {
    nodes: nextNodes,
    landUnits: nextLandUnits,
    logs,
    autoPauses,
  };
}

export interface NavalLogisticsStepResult {
  nodes: MapNode[];
  navalForces: NavalTaskForce[];
  logs: SimLogEntry[];
}

/**
 * Runs every tick (15 game minutes):
 * - LOAD mission at friendly PORT: transfers supplyPool -> tf.cargoLoaded
 * - UNLOAD mission at friendly PORT/BEACHHEAD: transfers tf.cargoLoaded -> supplyPool
 *   (scaled by facilities.portCapacity / 4 per tick; defense is halved during UNLOAD in navalSim)
 * - Friendly PORT maintenance: slow fuel/ammo replenishment when IDLE/LOAD
 * - Gentle cruise fuel burn when moving along edges
 */
export function stepNavalLogisticsTick(params: {
  nodes: MapNode[];
  navalForces: NavalTaskForce[];
  playerFaction: Faction;
}): NavalLogisticsStepResult {
  const logs: SimLogEntry[] = [];
  const nextNodes = params.nodes.map((n) => ({ ...n }));
  const nodesById: Record<string, MapNode> = {};
  for (const n of nextNodes) nodesById[n.id] = n;

  const nextNaval = params.navalForces.map((tf) => {
    const aliveShips = tf.ships.filter((s) => !s.sunk);
    if (aliveShips.length === 0) return tf;

    const cargoCap = getTaskForceCargoCapacity(tf);
    let cargoLoaded = Math.max(0, Math.min(cargoCap, tf.cargoLoaded ?? 0));
    let mission = tf.mission;
    let ships = tf.ships;
    const node = nodesById[tf.nodeId];

    // Gentle fuel consumption while underway
    if (tf.targetNodeId) {
      ships = ships.map((s) =>
        s.sunk ? s : { ...s, fuel: Math.max(0, Number((s.fuel - 0.25).toFixed(2))) }
      );
      return { ...tf, ships, cargoLoaded };
    }

    if (!node) return { ...tf, cargoLoaded };

    const isFriendly = node.controller === tf.faction;
    const isPort = node.type === 'PORT';
    const isBeachhead = node.type === 'BEACHHEAD';
    const throughputPerTick = Math.max(2, (node.facilities?.portCapacity ?? (isPort ? 40 : 20)) / 4);

    // Passive fuel/ammo resupply & minor emergency patch when docked at friendly PORT
    if (isFriendly && isPort && (mission === 'IDLE' || mission === 'LOAD')) {
      ships = ships.map((s) => {
        if (s.sunk) return s;
        const nextFuel = Math.min(100, Number((s.fuel + 3).toFixed(2)));
        const nextAmmo = Math.min(100, Number((s.ammo + 4).toFixed(2)));
        const canPatch = s.fire === 0 && s.flooding === 0 && s.hull < 100;
        const nextHull = canPatch ? Math.min(100, Number((s.hull + 0.5).toFixed(2))) : s.hull;
        return { ...s, fuel: nextFuel, ammo: nextAmmo, hull: nextHull };
      });
    }

    if (mission === 'LOAD') {
      if (!isFriendly || !isPort) {
        if (tf.faction === params.playerFaction) {
          logs.push({
            category: 'LOGISTICS',
            tag: '【装货中止】',
            text: `${tf.name} 需停靠己方港口（PORT）方可执行装货作业。`,
            priority: 'AMBER',
          });
        }
        mission = 'IDLE';
      } else if (cargoCap <= 0) {
        if (tf.faction === params.playerFaction) {
          logs.push({
            category: 'LOGISTICS',
            tag: '【无货运舰】',
            text: `${tf.name} 未编组运输舰船（cargoCapacity = 0），无法装运物资。`,
            priority: 'AMBER',
          });
        }
        mission = 'IDLE';
      } else if (cargoLoaded >= cargoCap || node.supplyPool <= 0) {
        if (tf.faction === params.playerFaction) {
          logs.push({
            category: 'LOGISTICS',
            tag: '【装货完成】',
            text: `${tf.name} 已在【${node.name}】完成装载（当前载货 ${Math.round(cargoLoaded)} / ${cargoCap}）。`,
            priority: 'NORMAL',
          });
        }
        mission = 'IDLE';
      } else {
        const loadAmt = Math.min(throughputPerTick, cargoCap - cargoLoaded, node.supplyPool);
        node.supplyPool = Math.max(0, Number((node.supplyPool - loadAmt).toFixed(1)));
        cargoLoaded = Number((cargoLoaded + loadAmt).toFixed(1));
        if (cargoLoaded >= cargoCap - 0.01) {
          cargoLoaded = cargoCap;
          mission = 'IDLE';
          if (tf.faction === params.playerFaction) {
            logs.push({
              category: 'LOGISTICS',
              tag: '【满载待航】',
              text: `${tf.name} 已在【${node.name}】满载物资（${Math.round(cargoLoaded)} / ${cargoCap}），可开赴己方港口或滩头抢滩卸货。`,
              priority: 'AMBER',
            });
          }
        }
      }
    } else if (mission === 'UNLOAD') {
      if (!isFriendly || (!isPort && !isBeachhead)) {
        if (tf.faction === params.playerFaction) {
          logs.push({
            category: 'LOGISTICS',
            tag: '【卸货中止】',
            text: `${tf.name} 需抵达己方港口或滩头（PORT/BEACHHEAD）方可执行卸货。`,
            priority: 'AMBER',
          });
        }
        mission = 'IDLE';
      } else if (cargoLoaded <= 0) {
        if (tf.faction === params.playerFaction) {
          logs.push({
            category: 'LOGISTICS',
            tag: '【卸货完成】',
            text: `${tf.name} 在【${node.name}】的物资抢滩卸货已全部结束，防御姿态恢复正常。`,
            priority: 'NORMAL',
          });
        }
        mission = 'IDLE';
      } else {
        const unloadAmt = Math.min(throughputPerTick, cargoLoaded);
        cargoLoaded = Math.max(0, Number((cargoLoaded - unloadAmt).toFixed(1)));
        node.supplyPool = Number((node.supplyPool + unloadAmt).toFixed(1));
        if (cargoLoaded <= 0.01) {
          cargoLoaded = 0;
          mission = 'IDLE';
          if (tf.faction === params.playerFaction) {
            logs.push({
              category: 'LOGISTICS',
              tag: '【抢滩完毕】',
              text: `${tf.name} 已完成向【${node.name}】注入物资，当地库存升至 ${Math.round(node.supplyPool)}。`,
              priority: 'AMBER',
            });
          }
        }
      }
    }

    return {
      ...tf,
      mission,
      cargoLoaded: Number(cargoLoaded.toFixed(1)),
      ships,
    };
  });

  return {
    nodes: nextNodes,
    navalForces: nextNaval,
    logs,
  };
}
