import { TERRAIN_TABLE, WEATHER_TABLE } from '../data/terrainTable';
import type {
  General,
  LandPosture,
  LandUnit,
  MapNode,
  NavalMission,
  NavalTaskForce,
  PendingOrder,
  WeatherType,
} from '../types/engine';

let orderSequence = 1;

function nextOrderId(): string {
  return `ORD-${String(orderSequence++).padStart(4, '0')}`;
}

/**
 * Computes radio transmission + staff deployment delay in ticks (1 Tick = 15 min).
 * Clamped to [4, 8] ticks (1.0 - 2.0 game hours = 10 - 20 real seconds at 1x speed).
 */
export function calculateOrderDelayTicks(
  general: General | undefined,
  weather: WeatherType
): number {
  const commandStat = general?.command ?? 65;
  const commandReduction = (commandStat - 60) / 35; // high command reduces delay
  const weatherMult = WEATHER_TABLE[weather].radioDelayMultiplier;
  const rawTicks = Math.round((6 - commandReduction) * weatherMult);
  return Math.max(4, Math.min(8, rawTicks));
}

export interface CreateOrderParams {
  unitId: string;
  unitType: 'NAVY' | 'ARMY';
  orderType: string;
  targetNodeId?: string;
  issuedAtTick: number;
  general?: General;
  weather: WeatherType;
  summaryText: string;
}

/**
 * Builds a PendingOrder immediately (0ms UI feedback) before replacing any prior order for the unit.
 */
export function createPendingOrder(params: CreateOrderParams): PendingOrder {
  const delayTicks = calculateOrderDelayTicks(params.general, params.weather);
  return {
    id: nextOrderId(),
    unitId: params.unitId,
    unitType: params.unitType,
    orderType: params.orderType,
    targetNodeId: params.targetNodeId,
    issuedAtTick: params.issuedAtTick,
    executeAtTick: params.issuedAtTick + delayTicks,
    summaryText: params.summaryText,
  };
}

export function getOrderProgress(order: PendingOrder, currentTick: number): number {
  const duration = Math.max(1, order.executeAtTick - order.issuedAtTick);
  const elapsed = currentTick - order.issuedAtTick;
  return Math.max(0, Math.min(100, (elapsed / duration) * 100));
}

export function queueOrReplaceOrder(
  existingOrders: PendingOrder[],
  nextOrder: PendingOrder
): PendingOrder[] {
  return [...existingOrders.filter((o) => o.unitId !== nextOrder.unitId), nextOrder];
}

export function cancelOrderByUnit(
  existingOrders: PendingOrder[],
  unitId: string
): PendingOrder[] {
  return existingOrders.filter((o) => o.unitId !== unitId);
}

/**
 * Splits pending orders into orders due at `currentTick` and those still transmitting.
 */
export function partitionDueOrders(
  orders: PendingOrder[],
  currentTick: number
): { due: PendingOrder[]; remaining: PendingOrder[] } {
  const due: PendingOrder[] = [];
  const remaining: PendingOrder[] = [];
  for (const order of orders) {
    if (currentTick >= order.executeAtTick) {
      due.push(order);
    } else {
      remaining.push(order);
    }
  }
  return { due, remaining };
}

/**
 * Phase 1 movement progression helper (campaign-agnostic).
 * Calculates travel progress increment per 15-minute tick using TERRAIN_TABLE and WEATHER_TABLE.
 */
export function getNavalTaskForceSpeedKnots(tf: NavalTaskForce): number {
  const alive = tf.ships.filter((s) => !s.sunk);
  if (alive.length === 0) return 0;
  return Math.min(...alive.map((s) => s.currentSpeed));
}

export function advanceNavalMovementTick(
  tf: NavalTaskForce,
  nodesById: Record<string, MapNode>
): { updated: NavalTaskForce; arrivedNode?: MapNode } {
  if (!tf.targetNodeId) return { updated: tf };
  const target = nodesById[tf.targetNodeId];
  if (!target) {
    return { updated: { ...tf, targetNodeId: undefined, travelProgress: 0, mission: 'IDLE' } };
  }

  const speedKnots = getNavalTaskForceSpeedKnots(tf);
  const terrainMod = TERRAIN_TABLE[target.terrain].moveSpeedMultiplier;
  // Base movement ~2-4 hours across a sea zone for readable Phase 1 verification
  const progressDelta = (speedKnots / 2.6) * terrainMod;
  const nextProgress = tf.travelProgress + progressDelta;

  if (nextProgress >= 100) {
    return {
      updated: {
        ...tf,
        nodeId: target.id,
        targetNodeId: undefined,
        travelProgress: 0,
        mission: tf.mission === 'MOVE' || tf.mission === 'RETREAT' ? 'IDLE' : tf.mission,
      },
      arrivedNode: target,
    };
  }

  return {
    updated: {
      ...tf,
      travelProgress: nextProgress,
    },
  };
}

export function advanceLandMovementTick(
  unit: LandUnit,
  nodesById: Record<string, MapNode>,
  weather: WeatherType
): { updated: LandUnit; arrivedNode?: MapNode } {
  if (!unit.targetNodeId) return { updated: unit };
  const target = nodesById[unit.targetNodeId];
  if (!target) {
    return { updated: { ...unit, targetNodeId: undefined, travelProgress: 0 } };
  }

  const terrainMod = TERRAIN_TABLE[target.terrain].moveSpeedMultiplier;
  const weatherMod = WEATHER_TABLE[weather].landMoveMultiplier;
  // Base ~3-7 hours depending on terrain/weather
  const progressDelta = 9.5 * terrainMod * weatherMod;
  const nextProgress = unit.travelProgress + progressDelta;

  if (nextProgress >= 100) {
    return {
      updated: {
        ...unit,
        nodeId: target.id,
        targetNodeId: undefined,
        travelProgress: 0,
        entrenchment: 0,
      },
      arrivedNode: target,
    };
  }

  return {
    updated: {
      ...unit,
      travelProgress: nextProgress,
    },
  };
}

export function applyOrderToNavalForce(
  tf: NavalTaskForce,
  order: PendingOrder,
  nodesById?: Record<string, MapNode>
): NavalTaskForce {
  const missionMap: Record<string, NavalMission> = {
    MOVE: 'MOVE',
    PATROL: 'PATROL',
    BOMBARD: 'BOMBARD',
    LOAD: 'LOAD',
    UNLOAD: 'UNLOAD',
    AIR_STRIKE: 'AIR_STRIKE',
    RETREAT: 'RETREAT',
    IDLE: 'IDLE',
  };
  const nextMission = missionMap[order.orderType] ?? 'MOVE';
  const targetNode = order.targetNodeId && nodesById ? nodesById[order.targetNodeId] : undefined;

  if (nextMission === 'BOMBARD') {
    if (targetNode && !isNavalPassable(targetNode)) {
      // Coastal bombardment against a land node: remain at current anchorage and fire for 2 hours (8 ticks)
      return {
        ...tf,
        targetNodeId: undefined,
        travelProgress: 0,
        mission: 'BOMBARD',
        bombardTargetNodeId: targetNode.id,
        bombardTicksRemaining: 8,
      };
    }
    if (order.targetNodeId && order.targetNodeId !== tf.nodeId) {
      return {
        ...tf,
        targetNodeId: order.targetNodeId,
        travelProgress: 0,
        mission: 'BOMBARD',
        bombardTargetNodeId: undefined,
        bombardTicksRemaining: 8,
      };
    }
    return {
      ...tf,
      targetNodeId: undefined,
      travelProgress: 0,
      mission: 'BOMBARD',
      bombardTargetNodeId: undefined,
      bombardTicksRemaining: 8,
    };
  }

  if (nextMission === 'AIR_STRIKE') {
    // Designate strike target without forcing carriers onto hostile/land nodes
    return {
      ...tf,
      targetNodeId: undefined,
      travelProgress: 0,
      mission: 'AIR_STRIKE',
      strikeTargetNodeId: order.targetNodeId,
    };
  }

  if (order.targetNodeId && order.targetNodeId !== tf.nodeId) {
    return {
      ...tf,
      targetNodeId: order.targetNodeId,
      travelProgress: 0,
      mission: nextMission,
      bombardTicksRemaining: undefined,
      bombardTargetNodeId: undefined,
      strikeTargetNodeId: undefined,
    };
  }

  return {
    ...tf,
    targetNodeId: undefined,
    travelProgress: 0,
    mission: nextMission,
    bombardTicksRemaining: undefined,
    bombardTargetNodeId: undefined,
    strikeTargetNodeId: undefined,
  };
}

export function applyOrderToLandUnit(unit: LandUnit, order: PendingOrder): LandUnit {
  const postureMap: Record<string, LandPosture> = {
    DEFEND: 'DEFEND',
    ATTACK: 'ATTACK',
    PROBE: 'PROBE',
    REST: 'REST',
    RETREAT: 'RETREAT',
  };
  const nextPosture = postureMap[order.orderType] ?? unit.posture;

  if (order.targetNodeId && order.targetNodeId !== unit.nodeId) {
    return {
      ...unit,
      targetNodeId: order.targetNodeId,
      travelProgress: 0,
      posture: nextPosture,
    };
  }

  return {
    ...unit,
    targetNodeId: undefined,
    travelProgress: 0,
    posture: nextPosture,
  };
}

export function isNavalPassable(node: MapNode): boolean {
  return node.type === 'SEA' || node.type === 'PORT' || node.type === 'BEACHHEAD';
}

export function isLandPassable(node: MapNode): boolean {
  return node.type === 'LAND' || node.type === 'LAND_BASE';
}
