import { TERRAIN_TABLE, WEATHER_TABLE } from '../data/terrainTable';
import type {
  AutoPauseTrigger,
  Faction,
  General,
  LandUnit,
  MapNode,
  SimLogEntry,
  WeatherType,
} from '../types/engine';
import { isKeyFacilityNode } from './navalSim';
import { isLandPassable } from './orderQueue';

/**
 * Generic land warfare, positional attrition, organization collapse,
 * entrenchment, environmental fatigue, and airbase runway repair engine (PRD Section 3.5.4).
 * Zero campaign-specific hardcoding.
 */

export function getLandSupplyMultiplier(supply: number): number {
  if (supply >= 50) return 1.0;
  if (supply >= 20) return 0.65;
  return 0.3;
}

/**
 * PRD Section 3.5.4 combat power formula:
 * 有效陆战力 = (manpower / 1000) × (organization / 100) × 补给系数
 *             × (1 - fatigue / 200) × (1 + 总工事等级 × 0.25)
 *             × (1 + 地形防御加成) × (1 + 将领修正)
 */
export function calculateEffectiveLandPower(
  unit: LandUnit,
  node: MapNode,
  general: General | undefined,
  isDefender: boolean
): number {
  const supplyMult = getLandSupplyMultiplier(unit.supply);
  const fatigueMult = Math.max(0.25, 1 - unit.fatigue / 200);
  const base = (unit.manpower / 1000) * (unit.organization / 100) * supplyMult * fatigueMult;

  const totalFort = isDefender
    ? Math.min(4, (node.facilities?.fortificationLevel ?? 0) + unit.entrenchment)
    : 0;
  const fortMult = 1 + totalFort * 0.25;

  const terrainDefenseBonus = isDefender ? TERRAIN_TABLE[node.terrain].defenseBonus : 0;
  const terrainMult = 1 + terrainDefenseBonus;

  let generalMod = 0;
  if (general) {
    generalMod += isDefender ? general.defense / 400 : general.aggression / 400;
    if (isDefender && general.trait === 'IRON_DEFENSE') generalMod += 0.15;
    if (isDefender && general.trait === 'CAUTIOUS') generalMod += 0.08;
    if (!isDefender && general.trait === 'RECKLESS') generalMod += 0.12;
    if (isDefender && general.trait === 'RECKLESS') generalMod -= 0.08;
  }

  return Math.max(0.05, base * fortMult * terrainMult * (1 + generalMod));
}

function findRetreatLandNode(
  unit: LandUnit,
  nodesById: Record<string, MapNode>,
  allUnits: LandUnit[]
): MapNode | undefined {
  const origin = nodesById[unit.nodeId];
  if (!origin) return undefined;

  const neighbors = origin.neighbors
    .map((id) => nodesById[id])
    .filter((n): n is MapNode => Boolean(n && isLandPassable(n)));

  const enemyFaction: Faction = unit.faction === 'ALLIES' ? 'AXIS' : 'ALLIES';
  const hasEnemyAt = (nodeId: string) =>
    allUnits.some((u) => u.nodeId === nodeId && u.faction === enemyFaction && u.manpower > 0);

  // Prefer friendly uncontested node, then any node without enemies, then any land neighbor
  return (
    neighbors.find((n) => n.controller === unit.faction && !hasEnemyAt(n.id)) ??
    neighbors.find((n) => !hasEnemyAt(n.id)) ??
    neighbors[0]
  );
}

export interface LandCycleResult {
  nodes: MapNode[];
  landUnits: LandUnit[];
  logs: SimLogEntry[];
  autoPauses: AutoPauseTrigger[];
}

/**
 * Runs every 6 game hours (24 ticks):
 * - Terrain & weather environmental fatigue
 * - Rest/defend organization recovery and entrenchment digging
 * - Positional tug-of-war on contested land nodes
 * - Organization collapse (< 15) triggering automatic retreat
 * - Node controller resolution
 * - Airbase runway repair by stationed friendly land units
 */
export function stepLandCombatCycle(params: {
  nodes: MapNode[];
  landUnits: LandUnit[];
  generalsById: Record<string, General>;
  weather: WeatherType;
  playerFaction: Faction;
}): LandCycleResult {
  const logs: SimLogEntry[] = [];
  const autoPauses: AutoPauseTrigger[] = [];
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

  const nextUnits = params.landUnits.map((u) => ({ ...u }));

  // 1. Environmental fatigue, recovery & entrenchment
  for (const unit of nextUnits) {
    const node = nodesById[unit.nodeId];
    if (!node) continue;

    const envFatigue =
      TERRAIN_TABLE[node.terrain].fatiguePer6Hours + weatherMod.extraFatiguePer6Hours;
    const isSupplied = unit.supply >= 20 && unit.supplied !== false;

    if (unit.posture === 'REST' && !unit.targetNodeId) {
      unit.fatigue = Math.max(0, Math.min(100, Math.round(unit.fatigue - (isSupplied ? 10 : 4) + envFatigue * 0.4)));
      unit.organization = Math.min(100, Math.round(unit.organization + (isSupplied ? 10 : 3)));
    } else if (unit.posture === 'DEFEND' && !unit.targetNodeId) {
      unit.fatigue = Math.max(0, Math.min(100, Math.round(unit.fatigue + envFatigue * 0.7)));
      if (isSupplied && unit.organization > 30) {
        unit.organization = Math.min(100, Math.round(unit.organization + 3));
        if (unit.entrenchment < 3) {
          unit.entrenchment = Math.min(3, Number((unit.entrenchment + 0.5).toFixed(1)));
        }
      }
    } else {
      const postureFatigue = unit.posture === 'ATTACK' ? 6 : 2;
      unit.fatigue = Math.max(0, Math.min(100, Math.round(unit.fatigue + envFatigue + postureFatigue)));
    }
  }

  // 2. Positional tug-of-war combat on shared land nodes
  const unitsByNode = new Map<string, LandUnit[]>();
  for (const u of nextUnits) {
    if (u.manpower <= 0) continue;
    const list = unitsByNode.get(u.nodeId) ?? [];
    list.push(u);
    unitsByNode.set(u.nodeId, list);
  }

  for (const [nodeId, occupants] of unitsByNode.entries()) {
    const node = nodesById[nodeId];
    if (!node || !isLandPassable(node)) continue;

    const allies = occupants.filter((u) => u.faction === 'ALLIES' && u.posture !== 'RETREAT');
    const axis = occupants.filter((u) => u.faction === 'AXIS' && u.posture !== 'RETREAT');

    if (allies.length === 0 || axis.length === 0) continue;

    // Determine attacker vs defender role from original controller (default Allies defends if neutral)
    const alliesDefending = node.controller === 'ALLIES' || allies.every((u) => u.posture === 'DEFEND' || u.posture === 'REST');
    const axisDefending = node.controller === 'AXIS' || axis.every((u) => u.posture === 'DEFEND' || u.posture === 'REST');

    const alliesPower = allies.reduce(
      (sum, u) => sum + calculateEffectiveLandPower(u, node, params.generalsById[u.generalId], alliesDefending),
      0
    );
    const axisPower = axis.reduce(
      (sum, u) => sum + calculateEffectiveLandPower(u, node, params.generalsById[u.generalId], axisDefending),
      0
    );

    const applyLosses = (side: LandUnit[], enemyPower: number) => {
      const powerShare = enemyPower / Math.max(1, side.length);
      let totalMpLoss = 0;
      for (const u of side) {
        const rand = 0.85 + Math.random() * 0.3;
        const orgLoss = Math.max(4, Math.min(24, Math.round(powerShare * 1.45 * rand)));
        const mpLoss = Math.min(u.manpower - 100, Math.max(30, Math.round(powerShare * 36 * rand)));
        u.organization = Math.max(0, Math.round(u.organization - orgLoss));
        u.manpower = Math.max(100, u.manpower - Math.max(0, mpLoss));
        u.fatigue = Math.min(100, Math.round(u.fatigue + 5));
        totalMpLoss += Math.max(0, mpLoss);

        // Organization collapse (< 15) triggers retreat (PRD Section 3.5.4)
        if (u.organization < 15) {
          const retreatNode = findRetreatLandNode(u, nodesById, nextUnits);
          u.posture = 'RETREAT';
          u.entrenchment = 0;
          if (retreatNode) {
            u.targetNodeId = retreatNode.id;
            u.travelProgress = 0;
          }
          logs.push({
            category: 'URGENT',
            tag: '【防线崩溃】',
            text: `${u.name} 在【${node.name}】组织度跌破 15%（余 ${u.organization}%），防线崩溃并向${retreatNode ? `【${retreatNode.name}】` : '后方'}溃退！`,
            priority: 'URGENT',
          });
        }
      }
      return totalMpLoss;
    };

    const alliesLoss = applyLosses(allies, axisPower);
    const axisLoss = applyLosses(axis, alliesPower);

    const text = `【${node.name}】阵地拉锯（${TERRAIN_TABLE[node.terrain].label}）：盟军战力 ${alliesPower.toFixed(1)}（伤亡 ${alliesLoss}），日军战力 ${axisPower.toFixed(1)}（伤亡 ${axisLoss}）。`;
    logs.push({
      category: 'LAND',
      tag: '【阵地交战】',
      text,
      priority: alliesLoss > 250 || axisLoss > 250 ? 'AMBER' : 'NORMAL',
    });

    if (node.controller === params.playerFaction && isKeyFacilityNode(node)) {
      autoPauses.push({
        type: 'KEY_NODE_UNDER_ATTACK',
        title: `关键据点遭地面进攻：${node.name}`,
        detail: text,
        nodeId: node.id,
      });
    }
  }

  // 3. Recompute land node controller purely from remaining occupying factions
  for (const node of nextNodes) {
    if (!isLandPassable(node)) continue;
    const here = nextUnits.filter((u) => u.nodeId === node.id && u.manpower > 0);
    if (here.length === 0) continue;
    const hasAllies = here.some((u) => u.faction === 'ALLIES');
    const hasAxis = here.some((u) => u.faction === 'AXIS');
    const prevCtrl = node.controller;

    if (hasAllies && hasAxis) {
      node.controller = 'CONTESTED';
    } else if (hasAllies) {
      node.controller = 'ALLIES';
    } else if (hasAxis) {
      node.controller = 'AXIS';
    }

    if (prevCtrl !== node.controller && node.controller !== 'CONTESTED') {
      const sideLabel = node.controller === 'ALLIES' ? '盟军' : '日军';
      logs.push({
        category: 'LAND',
        tag: '【据点易手】',
        text: `${sideLabel}已完全控制【${node.name}】！`,
        priority: node.isVictoryPoint ? 'URGENT' : 'AMBER',
      });
    }
  }

  // 4. Airbase runway repair by stationed friendly land units
  const repairWeatherMult =
    params.weather === 'STORM' ? 0.5 : params.weather === 'RAIN_MUD' ? 0.75 : 1.0;

  for (const node of nextNodes) {
    const airbase = node.facilities?.airbase;
    if (!airbase || airbase.integrity >= 100) continue;
    if (node.controller !== 'ALLIES' && node.controller !== 'AXIS') continue;

    const crew = nextUnits.filter(
      (u) =>
        u.nodeId === node.id &&
        u.faction === node.controller &&
        u.posture !== 'RETREAT' &&
        u.organization >= 20 &&
        u.supply >= 20
    );
    if (crew.length === 0) continue;

    const prevIntegrity = airbase.integrity;
    const totalManpower = crew.reduce((s, u) => s + u.manpower, 0);
    const hasDedicatedCrew = crew.some((u) => u.posture === 'REST' || u.posture === 'DEFEND');
    const repairAmount = Math.max(
      2,
      Math.round((6 + Math.min(8, totalManpower / 500) + (hasDedicatedCrew ? 4 : 0)) * repairWeatherMult)
    );

    airbase.integrity = Math.min(100, prevIntegrity + repairAmount);

    if (prevIntegrity < 40 && airbase.integrity >= 40) {
      logs.push({
        category: 'LOGISTICS',
        tag: '【跑道复航】',
        text: `【${airbase.name}】经驻军抢修，跑道完好度恢复至 ${airbase.integrity}%（≥40%），重新具备起降与侦察能力！`,
        priority: 'AMBER',
      });
    } else if (airbase.integrity === 100) {
      logs.push({
        category: 'LOGISTICS',
        tag: '【抢修完毕】',
        text: `【${airbase.name}】跑道已完全修复至 100%。`,
        priority: 'NORMAL',
      });
    } else {
      logs.push({
        category: 'LOGISTICS',
        tag: '【跑道抢修】',
        text: `驻守部队正抢修【${airbase.name}】，完好度 ${prevIntegrity}% → ${airbase.integrity}%。`,
        priority: 'NORMAL',
      });
    }
  }

  return {
    nodes: nextNodes,
    landUnits: nextUnits,
    logs,
    autoPauses,
  };
}
