import { useMemo, useState } from 'react';
import { TERRAIN_TABLE } from '../data/terrainTable';
import { isDaytime } from '../engine/clock';
import {
  findShortestPath,
  formatHexCoord,
  getReachableNodeIds,
  hexPolygonPoints,
  hexToPixel,
  isHexScenario,
} from '../engine/hexGrid';
import {
  CARRIER_STRIKE_RANGE,
  getEligibleAirStrikeNodeIds,
  getEligibleBombardTargets,
} from '../engine/navalSim';
import { isLandPassable, isNavalPassable } from '../engine/orderQueue';
import { useGameStore } from '../store/useGameStore';
import type { MapNode } from '../types/engine';

const HEX_SIZE = 38;

function getControllerColor(controller: MapNode['controller']): string {
  switch (controller) {
    case 'ALLIES':
      return '#4DD0E1';
    case 'AXIS':
      return '#EF5350';
    case 'CONTESTED':
      return '#E5A93C';
    default:
      return '#2C4637';
  }
}

function getHexFill(node: MapNode, isDay: boolean): string {
  if (node.type === 'PORT') {
    return node.controller === 'ALLIES'
      ? '#12313A'
      : node.controller === 'AXIS'
        ? '#311B1C'
        : '#10242A';
  }
  if (node.type === 'BEACHHEAD') {
    return isDay ? '#1B2D28' : '#11201C';
  }
  switch (node.terrain) {
    case 'STRAIT':
      return isDay ? '#0D1E26' : '#081318';
    case 'SEA':
      return isDay ? '#0A161D' : '#060D12';
    case 'PLAIN':
      return isDay ? '#223322' : '#162217';
    case 'FOREST':
      return isDay ? '#1B2E1E' : '#121E14';
    case 'JUNGLE':
      return isDay ? '#152A1B' : '#0D1B11';
    case 'MOUNTAIN':
      return isDay ? '#2E2B22' : '#1E1C16';
    case 'URBAN':
      return isDay ? '#2A2C2A' : '#1B1D1B';
    default:
      return '#0F1B14';
  }
}

export function TheaterMap() {
  const scenario = useGameStore((s) => s.scenario);
  const nodes = useGameStore((s) => s.nodes);
  const navalForces = useGameStore((s) => s.navalForces);
  const landUnits = useGameStore((s) => s.landUnits);
  const pendingOrders = useGameStore((s) => s.pendingOrders);
  const tick = useGameStore((s) => s.tick);
  const playerFaction = useGameStore((s) => s.playerFaction);

  const selectedNodeId = useGameStore((s) => s.selectedNodeId);
  const selectedUnitId = useGameStore((s) => s.selectedUnitId);
  const selectedUnitType = useGameStore((s) => s.selectedUnitType);
  const orderDraft = useGameStore((s) => s.orderDraft);

  const selectNode = useGameStore((s) => s.selectNode);
  const selectUnit = useGameStore((s) => s.selectUnit);
  const issueOrder = useGameStore((s) => s.issueOrder);
  const setOrderDraft = useGameStore((s) => s.setOrderDraft);

  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);

  const useHex = useMemo(() => isHexScenario(nodes), [nodes]);
  const isDay = scenario ? isDaytime(scenario.startDateISO, tick) : true;

  const nodesById = useMemo(() => {
    const map: Record<string, MapNode> = {};
    for (const n of nodes) map[n.id] = n;
    return map;
  }, [nodes]);

  // Compute SVG pixel centers for hex nodes
  const hexLayout = useMemo(() => {
    if (!useHex) return null;
    const centers: Record<string, { x: number; y: number }> = {};
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;

    for (const n of nodes) {
      const p = hexToPixel(n.q!, n.r!, HEX_SIZE);
      centers[n.id] = p;
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }

    const pad = HEX_SIZE * 1.3;
    return {
      centers,
      viewBox: `${(minX - pad).toFixed(1)} ${(minY - pad).toFixed(1)} ${(maxX - minX + pad * 2).toFixed(1)} ${(maxY - minY + pad * 2).toFixed(1)}`,
    };
  }, [nodes, useHex]);

  const draftModeKind = useMemo<'MOVE' | 'AIR_STRIKE' | 'BOMBARD' | null>(() => {
    if (!orderDraft || !orderDraft.needsTarget) return null;
    if (orderDraft.orderType === 'AIR_STRIKE') return 'AIR_STRIKE';
    if (orderDraft.orderType === 'BOMBARD') return 'BOMBARD';
    return 'MOVE';
  }, [orderDraft]);

  const activeDraftUnit = useMemo(() => {
    if (!orderDraft) return undefined;
    return orderDraft.unitType === 'NAVY'
      ? navalForces.find((tf) => tf.id === orderDraft.unitId)
      : landUnits.find((u) => u.id === orderDraft.unitId);
  }, [orderDraft, navalForces, landUnits]);

  // Eligible target hexes based on draft order type
  const draftEligibleTargetIds = useMemo(() => {
    if (!orderDraft || !orderDraft.needsTarget || !activeDraftUnit) return new Set<string>();
    const origin = nodesById[activeDraftUnit.nodeId];
    if (!origin) return new Set<string>();

    if (orderDraft.orderType === 'AIR_STRIKE') {
      return getEligibleAirStrikeNodeIds(origin.id, nodesById, CARRIER_STRIKE_RANGE);
    }

    if (orderDraft.orderType === 'BOMBARD' && orderDraft.unitType === 'NAVY') {
      const targets = getEligibleBombardTargets(origin.id, activeDraftUnit.faction, nodesById);
      return new Set(targets.map((n) => n.id));
    }

    // Multi-hex movement on hex maps; 1-hop fallback on legacy node maps
    const passable = orderDraft.unitType === 'NAVY' ? isNavalPassable : isLandPassable;
    if (useHex) {
      return getReachableNodeIds(origin.id, nodesById, passable);
    }
    const adjacent = new Set<string>();
    for (const neighborId of origin.neighbors) {
      const target = nodesById[neighborId];
      if (target && passable(target)) adjacent.add(neighborId);
    }
    return adjacent;
  }, [orderDraft, activeDraftUnit, nodesById, useHex]);

  // Live hover path preview for multi-hex movement
  const hoverPathIds = useMemo(() => {
    if (!draftModeKind || draftModeKind !== 'MOVE' || !activeDraftUnit || !hoveredNodeId) {
      return [];
    }
    if (!draftEligibleTargetIds.has(hoveredNodeId)) return [];
    const passable = orderDraft?.unitType === 'NAVY' ? isNavalPassable : isLandPassable;
    return [activeDraftUnit.nodeId, ...findShortestPath(activeDraftUnit.nodeId, hoveredNodeId, nodesById, passable)];
  }, [draftModeKind, activeDraftUnit, hoveredNodeId, draftEligibleTargetIds, orderDraft, nodesById]);

  // Active friendly unit movement polylines (multi-hex)
  const activeRoutePolylines = useMemo(() => {
    const routes: { id: string; ids: string[]; color: string; dashed: boolean }[] = [];

    for (const tf of navalForces) {
      if (!tf.targetNodeId || !tf.ships.some((s) => !s.sunk)) continue;
      if (tf.faction !== playerFaction && tf.intelLevel === 0) continue;
      const ids = [tf.nodeId, tf.targetNodeId, ...(tf.movePath ?? [])];
      routes.push({
        id: `move-${tf.id}`,
        ids,
        color: tf.faction === playerFaction ? '#4DD0E1' : '#EF5350',
        dashed: false,
      });
      if (tf.faction === playerFaction && tf.mission === 'AIR_STRIKE' && tf.strikeTargetNodeId) {
        routes.push({
          id: `strike-${tf.id}`,
          ids: [tf.nodeId, tf.strikeTargetNodeId],
          color: '#EF5350',
          dashed: true,
        });
      }
      if (tf.faction === playerFaction && tf.mission === 'BOMBARD' && tf.bombardTargetNodeId) {
        routes.push({
          id: `bombard-${tf.id}`,
          ids: [tf.nodeId, tf.bombardTargetNodeId],
          color: '#E5A93C',
          dashed: true,
        });
      }
    }

    for (const u of landUnits) {
      if (!u.targetNodeId) continue;
      if (u.faction !== playerFaction && u.intelLevel === 0) continue;
      routes.push({
        id: `move-${u.id}`,
        ids: [u.nodeId, u.targetNodeId, ...(u.movePath ?? [])],
        color: u.faction === playerFaction ? '#66BB6A' : '#EF5350',
        dashed: false,
      });
    }

    return routes;
  }, [navalForces, landUnits, playerFaction]);

  // 0ms Instant-Feedback PendingOrder Amber Dashed Paths
  const pendingRoutes = useMemo(() => {
    return pendingOrders
      .filter((o) => Boolean(o.targetNodeId))
      .map((order) => {
        const unit =
          order.unitType === 'NAVY'
            ? navalForces.find((tf) => tf.id === order.unitId)
            : landUnits.find((u) => u.id === order.unitId);
        if (!unit || !order.targetNodeId) return null;

        let ids: string[];
        if (order.orderType === 'AIR_STRIKE' || order.orderType === 'BOMBARD') {
          ids = [unit.nodeId, order.targetNodeId];
        } else {
          const passable = order.unitType === 'NAVY' ? isNavalPassable : isLandPassable;
          const path = findShortestPath(unit.nodeId, order.targetNodeId, nodesById, passable);
          ids = path.length > 0 ? [unit.nodeId, ...path] : [unit.nodeId, order.targetNodeId];
        }

        return {
          order,
          ids,
          isSelected: unit.id === selectedUnitId,
          isAttackOrder: order.orderType === 'AIR_STRIKE' || order.orderType === 'BOMBARD',
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);
  }, [pendingOrders, navalForces, landUnits, nodesById, selectedUnitId]);

  const handleNodeClick = (node: MapNode) => {
    if (orderDraft && orderDraft.needsTarget && draftEligibleTargetIds.has(node.id)) {
      issueOrder({
        unitId: orderDraft.unitId,
        unitType: orderDraft.unitType,
        orderType: orderDraft.orderType,
        targetNodeId: node.id,
        summaryLabel: orderDraft.label,
      });
      return;
    }

    selectNode(node.id);
    if (!orderDraft) {
      const friendlyNaval = navalForces.find(
        (tf) =>
          tf.nodeId === node.id &&
          tf.faction === playerFaction &&
          tf.ships.some((s) => !s.sunk)
      );
      if (friendlyNaval) {
        selectUnit(friendlyNaval.id, 'NAVY');
        return;
      }
      const friendlyLand = landUnits.find(
        (u) => u.nodeId === node.id && u.faction === playerFaction
      );
      if (friendlyLand) {
        selectUnit(friendlyLand.id, 'ARMY');
      }
    }
  };

  const inspectedNode =
    (hoveredNodeId ? nodesById[hoveredNodeId] : undefined) ??
    (selectedNodeId ? nodesById[selectedNodeId] : undefined);

  const toPolylinePoints = (ids: string[]) => {
    if (!hexLayout) return '';
    return ids
      .map((id) => hexLayout.centers[id])
      .filter((pt): pt is { x: number; y: number } => Boolean(pt))
      .map((pt) => `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`)
      .join(' ');
  };

  return (
    <section className="flex flex-col h-full bg-terminal-bg border-r border-terminal-border relative overflow-hidden">
      {/* Map Header Bar */}
      <div className="h-9 shrink-0 px-3 border-b border-terminal-border bg-terminal-panel flex items-center justify-between text-[11px]">
        <div className="flex items-center gap-2">
          <span className="text-terminal-amber font-bold tracking-[0.12em]">
            {useHex ? '六角格战区沙盘' : '战区拓扑态势'}
          </span>
          <span className="text-terminal-muted tabular-nums">[{nodes.length} 格]</span>
        </div>
        {orderDraft?.needsTarget ? (
          <div className="flex items-center gap-2">
            <span
              className={`radio-pulse font-bold ${
                draftModeKind === 'AIR_STRIKE'
                  ? 'text-terminal-alert'
                  : draftModeKind === 'BOMBARD'
                    ? 'text-terminal-alert'
                    : 'text-terminal-amber'
              }`}
            >
              {draftModeKind === 'AIR_STRIKE'
                ? `请选择空袭目标格（${CARRIER_STRIKE_RANGE}格内）`
                : draftModeKind === 'BOMBARD'
                  ? '请选择沿岸炮击目标格'
                  : `请点选可达六角格：${orderDraft.label}`}
            </span>
            <button
              type="button"
              onClick={() => setOrderDraft(null)}
              className="px-1.5 py-0.5 border border-terminal-border text-terminal-muted hover:text-terminal-alert text-[10px]"
            >
              取消
            </button>
          </div>
        ) : (
          <span className="text-terminal-muted text-[10px]">
            {isDay ? '昼间光学视野' : '夜间雷达/夜战窗口'}
          </span>
        )}
      </div>

      {/* Main Hex Canvas */}
      <div
        className={`relative flex-1 min-h-0 overflow-hidden transition-colors duration-700 ${
          isDay ? 'bg-[#081014]' : 'bg-[#050A0C]'
        }`}
      >
        {useHex && hexLayout ? (
          <svg
            className="w-full h-full select-none"
            viewBox={hexLayout.viewBox}
            preserveAspectRatio="xMidYMid meet"
          >
            <defs>
              <marker
                id="hex-arrow-amber"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1 L 10 5 L 0 9 z" fill="#E5A93C" />
              </marker>
              <marker
                id="hex-arrow-red"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1 L 10 5 L 0 9 z" fill="#EF5350" />
              </marker>
              <marker
                id="hex-arrow-cyan"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="5"
                markerHeight="5"
                orient="auto-start-reverse"
              >
                <path d="M 0 1 L 10 5 L 0 9 z" fill="#4DD0E1" />
              </marker>
            </defs>

            {/* Base Hex Cells */}
            {nodes.map((node) => {
              const center = hexLayout.centers[node.id];
              const isSelected = selectedNodeId === node.id;
              const isHovered = hoveredNodeId === node.id;
              const isDraftTarget = draftEligibleTargetIds.has(node.id);
              const isLand = isLandPassable(node);
              const ctrlColor = getControllerColor(node.controller);
              const fill = getHexFill(node, isDay);
              const coord = formatHexCoord(node);
              const label = node.shortLabel ?? (node.isMajorNode ? node.name : undefined);
              const airbase = node.facilities?.airbase;
              const airbaseOperable = airbase
                ? airbase.integrity >= 40 && airbase.aviationFuel > 0
                : false;

              const nodeNaval = navalForces.filter(
                (tf) =>
                  tf.nodeId === node.id &&
                  tf.ships.some((s) => !s.sunk) &&
                  (tf.faction === playerFaction || tf.intelLevel > 0)
              );
              const nodeLand = landUnits.filter(
                (u) =>
                  u.nodeId === node.id &&
                  (u.faction === playerFaction || u.intelLevel > 0)
              );

              let strokeColor = isLand ? '#3E6045' : '#1B333D';
              let strokeWidth = 1.1;
              if (node.controller === 'ALLIES' || node.controller === 'AXIS' || node.controller === 'CONTESTED') {
                strokeColor = ctrlColor;
                strokeWidth = isLand ? 1.7 : 1.4;
              }
              if (isDraftTarget) {
                strokeColor =
                  draftModeKind === 'AIR_STRIKE' || draftModeKind === 'BOMBARD'
                    ? '#EF5350'
                    : '#E5A93C';
                strokeWidth = isHovered ? 2.8 : 1.9;
              }
              if (isSelected) {
                strokeColor = '#E5A93C';
                strokeWidth = 2.6;
              }

              return (
                <g
                  key={node.id}
                  id={`map-node-${node.id}`}
                  className="cursor-pointer"
                  onClick={() => handleNodeClick(node)}
                  onMouseEnter={() => setHoveredNodeId(node.id)}
                  onMouseLeave={() => setHoveredNodeId((prev) => (prev === node.id ? null : prev))}
                >
                  {/* Base hex fill */}
                  <polygon
                    points={hexPolygonPoints(center.x, center.y, HEX_SIZE - 0.8)}
                    fill={fill}
                    stroke={strokeColor}
                    strokeWidth={strokeWidth}
                  />

                  {/* Subtle overlay tint for draftable targets */}
                  {isDraftTarget && (
                    <polygon
                      points={hexPolygonPoints(center.x, center.y, HEX_SIZE - 3.2)}
                      fill={
                        draftModeKind === 'AIR_STRIKE' || draftModeKind === 'BOMBARD'
                          ? isHovered
                            ? 'rgba(239, 83, 80, 0.34)'
                            : 'rgba(239, 83, 80, 0.14)'
                          : isHovered
                            ? 'rgba(229, 169, 60, 0.28)'
                            : 'rgba(229, 169, 60, 0.10)'
                      }
                      stroke={
                        draftModeKind === 'AIR_STRIKE' || draftModeKind === 'BOMBARD'
                          ? 'rgba(239, 83, 80, 0.55)'
                          : 'rgba(229, 169, 60, 0.45)'
                      }
                      strokeWidth="0.9"
                      strokeDasharray={draftModeKind === 'AIR_STRIKE' ? '3 2' : undefined}
                      pointerEvents="none"
                    />
                  )}

                  {/* Top coordinate label */}
                  <text
                    x={center.x}
                    y={center.y - 21}
                    textAnchor="middle"
                    fontSize="6.5"
                    fill={node.isMajorNode ? '#7C9686' : '#3C565E'}
                    pointerEvents="none"
                  >
                    {coord}
                  </text>

                  {/* Terrain/facility micro icons */}
                  {(node.isVictoryPoint || airbase || node.facilities?.portCapacity || (node.facilities?.fortificationLevel ?? 0) > 0) && (
                    <text
                      x={center.x}
                      y={center.y - 12}
                      textAnchor="middle"
                      fontSize="7.2"
                      fontWeight="700"
                      fill={
                        node.isVictoryPoint
                          ? '#E5A93C'
                          : airbase
                            ? airbaseOperable
                              ? '#E5A93C'
                              : '#EF5350'
                            : '#4DD0E1'
                      }
                      pointerEvents="none"
                    >
                      {[
                        node.isVictoryPoint ? '★' : '',
                        airbase ? (airbaseOperable ? '空' : '空!') : '',
                        node.facilities?.portCapacity ? '港' : '',
                        node.facilities?.fortificationLevel ? `垒${node.facilities.fortificationLevel}` : '',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                    </text>
                  )}

                  {/* Node short name */}
                  {label && (
                    <text
                      x={center.x}
                      y={center.y + (nodeNaval.length > 0 || nodeLand.length > 0 ? 19 : 3)}
                      textAnchor="middle"
                      fontSize="8.2"
                      fontWeight={node.isMajorNode ? '700' : '500'}
                      fill={isLand ? '#D8E6DC' : '#7BC7D3'}
                      pointerEvents="none"
                    >
                      {label}
                    </text>
                  )}

                  {/* Stationed Naval / Land Counters inside hex */}
                  {nodeNaval.map((tf, idx) => {
                    const isEnemy = tf.faction !== playerFaction;
                    const unitSelected = selectedUnitId === tf.id && selectedUnitType === 'NAVY';
                    const hasHeavyDmg =
                      !isEnemy &&
                      tf.ships.some(
                        (s) => !s.sunk && (s.hull <= 50 || s.flooding >= 35 || s.fire >= 40)
                      );
                    const intelSuffix = isEnemy
                      ? tf.intelLevel === 1
                        ? '?'
                        : tf.intelLevel === 2
                          ? '~'
                          : ''
                      : '';
                    const isPending =
                      !isEnemy && pendingOrders.some((o) => o.unitId === tf.id);
                    const totalBadges = nodeNaval.length + nodeLand.length;
                    const bx = center.x + (idx - (totalBadges - 1) / 2) * 20;
                    const by = center.y + 1;
                    return (
                      <g
                        key={tf.id}
                        onClick={(e) => {
                          if (orderDraft?.needsTarget && isDraftTarget) {
                            return; // Allow clicking hex to target enemy force directly!
                          }
                          e.stopPropagation();
                          selectUnit(tf.id, 'NAVY');
                        }}
                      >
                        <rect
                          x={bx - 9}
                          y={by - 7.5}
                          width={18}
                          height={15}
                          rx={1.5}
                          fill={
                            unitSelected
                              ? '#E5A93C'
                              : isEnemy
                                ? '#2F1515'
                                : hasHeavyDmg
                                  ? '#351717'
                                  : '#0F2B33'
                          }
                          stroke={
                            unitSelected
                              ? '#E5A93C'
                              : isEnemy || hasHeavyDmg
                                ? '#EF5350'
                                : '#4DD0E1'
                          }
                          strokeWidth={unitSelected ? 1.8 : 1.1}
                        />
                        <text
                          x={bx}
                          y={by + 3}
                          textAnchor="middle"
                          fontSize="7.8"
                          fontWeight="700"
                          fill={
                            unitSelected
                              ? '#0B120E'
                              : isEnemy || hasHeavyDmg
                                ? '#EF5350'
                                : '#4DD0E1'
                          }
                          pointerEvents="none"
                        >
                          {`舰${intelSuffix}${hasHeavyDmg ? '!' : ''}${isPending ? '·' : ''}`}
                        </text>
                      </g>
                    );
                  })}

                  {nodeLand.map((u, idx) => {
                    const isEnemy = u.faction !== playerFaction;
                    const unitSelected = selectedUnitId === u.id && selectedUnitType === 'ARMY';
                    const isCutOff = !isEnemy && (u.supplied === false || u.supply < 20);
                    const intelSuffix = isEnemy
                      ? u.intelLevel === 1
                        ? '?'
                        : u.intelLevel === 2
                          ? '~'
                          : ''
                      : '';
                    const isPending =
                      !isEnemy && pendingOrders.some((o) => o.unitId === u.id);
                    const totalBadges = nodeNaval.length + nodeLand.length;
                    const slotIdx = nodeNaval.length + idx;
                    const bx = center.x + (slotIdx - (totalBadges - 1) / 2) * 20;
                    const by = center.y + 1;
                    return (
                      <g
                        key={u.id}
                        onClick={(e) => {
                          if (orderDraft?.needsTarget && isDraftTarget) {
                            return;
                          }
                          e.stopPropagation();
                          selectUnit(u.id, 'ARMY');
                        }}
                      >
                        <rect
                          x={bx - 9}
                          y={by - 7.5}
                          width={18}
                          height={15}
                          rx={1.5}
                          fill={
                            unitSelected
                              ? '#E5A93C'
                              : isEnemy
                                ? '#2F1515'
                                : isCutOff
                                  ? '#351717'
                                  : '#172E1A'
                          }
                          stroke={
                            unitSelected
                              ? '#E5A93C'
                              : isEnemy || isCutOff
                                ? '#EF5350'
                                : '#66BB6A'
                          }
                          strokeWidth={unitSelected ? 1.8 : 1.1}
                        />
                        <text
                          x={bx}
                          y={by + 3}
                          textAnchor="middle"
                          fontSize="7.8"
                          fontWeight="700"
                          fill={
                            unitSelected
                              ? '#0B120E'
                              : isEnemy || isCutOff
                                ? '#EF5350'
                                : '#66BB6A'
                          }
                          pointerEvents="none"
                        >
                          {`陆${intelSuffix}${isCutOff ? '!' : ''}${isPending ? '·' : ''}`}
                        </text>
                      </g>
                    );
                  })}
                </g>
              );
            })}

            {/* Active Moving Routes */}
            {activeRoutePolylines.map((r) => (
              <polyline
                key={r.id}
                points={toPolylinePoints(r.ids)}
                fill="none"
                stroke={r.color}
                strokeWidth={r.dashed ? 2.1 : 2.3}
                strokeDasharray={r.dashed ? '5 3' : undefined}
                strokeOpacity={0.85}
                markerEnd={
                  r.color === '#EF5350'
                    ? 'url(#hex-arrow-red)'
                    : r.color === '#E5A93C'
                      ? 'url(#hex-arrow-amber)'
                      : 'url(#hex-arrow-cyan)'
                }
                pointerEvents="none"
              />
            ))}

            {/* Hover Preview Path while picking a hex target */}
            {hoverPathIds.length >= 2 && (
              <polyline
                points={toPolylinePoints(hoverPathIds)}
                fill="none"
                stroke="#E5A93C"
                strokeWidth="2.8"
                strokeDasharray="6 3"
                strokeOpacity="0.9"
                markerEnd="url(#hex-arrow-amber)"
                pointerEvents="none"
              />
            )}

            {/* 0ms PendingOrder Amber/Red Dashed Lines */}
            {pendingRoutes.map(({ order, ids, isSelected, isAttackOrder }) => (
              <polyline
                key={`pending-${order.id}`}
                points={toPolylinePoints(ids)}
                fill="none"
                stroke={isAttackOrder ? '#EF5350' : '#E5A93C'}
                strokeWidth={isSelected ? 3.2 : 2.3}
                strokeDasharray="6 4"
                markerEnd={isAttackOrder ? 'url(#hex-arrow-red)' : 'url(#hex-arrow-amber)'}
                className="dashed-route-anim"
                pointerEvents="none"
              />
            ))}

            {/* Interpolated Moving Markers */}
            {navalForces
              .filter(
                (tf) =>
                  tf.targetNodeId &&
                  tf.ships.some((s) => !s.sunk) &&
                  (tf.faction === playerFaction || tf.intelLevel > 0)
              )
              .map((tf) => {
                const a = hexLayout.centers[tf.nodeId];
                const b = hexLayout.centers[tf.targetNodeId!];
                if (!a || !b) return null;
                const t = Math.max(0, Math.min(1, tf.travelProgress / 100));
                const mx = a.x + (b.x - a.x) * t;
                const my = a.y + (b.y - a.y) * t;
                return (
                  <g key={`mv-${tf.id}`} pointerEvents="none">
                    <circle
                      cx={mx}
                      cy={my}
                      r={5.5}
                      fill={tf.faction === playerFaction ? '#4DD0E1' : '#EF5350'}
                      stroke="#0B120E"
                      strokeWidth="1.5"
                    />
                  </g>
                );
              })}

            {landUnits
              .filter(
                (u) =>
                  u.targetNodeId &&
                  (u.faction === playerFaction || u.intelLevel > 0)
              )
              .map((u) => {
                const a = hexLayout.centers[u.nodeId];
                const b = hexLayout.centers[u.targetNodeId!];
                if (!a || !b) return null;
                const t = Math.max(0, Math.min(1, u.travelProgress / 100));
                const mx = a.x + (b.x - a.x) * t;
                const my = a.y + (b.y - a.y) * t;
                return (
                  <g key={`mv-${u.id}`} pointerEvents="none">
                    <rect
                      x={mx - 4.5}
                      y={my - 4.5}
                      width={9}
                      height={9}
                      fill={u.faction === playerFaction ? '#66BB6A' : '#EF5350'}
                      stroke="#0B120E"
                      strokeWidth="1.5"
                    />
                  </g>
                );
              })}
          </svg>
        ) : (
          <div className="p-4 text-xs text-terminal-muted">
            当前剧本未使用六角格坐标。
          </div>
        )}
      </div>

      {/* Map Footer: Live Hex Coordinate Inspector & Legend */}
      <div className="h-8 shrink-0 px-3 border-t border-terminal-border bg-terminal-panel flex items-center justify-between text-[10px] text-terminal-muted gap-2">
        <div className="flex items-center gap-2 truncate">
          {inspectedNode ? (
            <>
              <span className="text-terminal-amber font-bold tabular-nums">
                [{formatHexCoord(inspectedNode)}]
              </span>
              <span className="text-terminal-text">{inspectedNode.name}</span>
              <span>· {TERRAIN_TABLE[inspectedNode.terrain].label}</span>
              {hoverPathIds.length >= 2 && (
                <span className="text-terminal-amber tabular-nums">
                  · 航程 {hoverPathIds.length - 1} 格
                </span>
              )}
            </>
          ) : (
            <span>悬停或点击六角格查看态势</span>
          )}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span className="text-terminal-naval">■ 盟</span>
          <span className="text-terminal-alert">■ 日</span>
          <span className="text-terminal-amber">--- 发报/空袭</span>
        </div>
      </div>
    </section>
  );
}
