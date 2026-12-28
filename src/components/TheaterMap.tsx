import { useMemo } from 'react';
import { TERRAIN_TABLE } from '../data/terrainTable';
import { isDaytime } from '../engine/clock';
import { isLandPassable, isNavalPassable } from '../engine/orderQueue';
import { useGameStore } from '../store/useGameStore';
import type { MapNode } from '../types/engine';

interface EdgePair {
  a: MapNode;
  b: MapNode;
  kind: 'SEA' | 'LAND' | 'AMPHIBIOUS';
}

/**
 * Computes a simple convex hull around land nodes in 0-100 map coordinates so any
 * amphibious scenario automatically renders a soft landmass contour without hardcoding.
 */
function computeLandHull(landNodes: MapNode[]): string | null {
  if (landNodes.length < 3) return null;
  const pts = landNodes
    .map((n) => ({ x: n.x, y: n.y }))
    .sort((p1, p2) => (p1.x === p2.x ? p1.y - p2.y : p1.x - p2.x));

  const cross = (
    o: { x: number; y: number },
    a: { x: number; y: number },
    b: { x: number; y: number }
  ) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

  const lower: { x: number; y: number }[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }
  const upper: { x: number; y: number }[] = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  const hull = [...lower, ...upper];

  // Expand slightly outward from centroid for comfortable visual padding
  const cx = hull.reduce((s, p) => s + p.x, 0) / hull.length;
  const cy = hull.reduce((s, p) => s + p.y, 0) / hull.length;
  return hull
    .map((p) => {
      const dx = p.x - cx;
      const dy = p.y - cy;
      const len = Math.hypot(dx, dy) || 1;
      const pad = 8;
      return `${(p.x + (dx / len) * pad).toFixed(1)},${(p.y + (dy / len) * pad).toFixed(1)}`;
    })
    .join(' ');
}

function getControllerColor(controller: MapNode['controller']): string {
  switch (controller) {
    case 'ALLIES':
      return '#4DD0E1';
    case 'AXIS':
      return '#EF5350';
    case 'CONTESTED':
      return '#E5A93C';
    default:
      return '#526B5D';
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

  const nodesById = useMemo(() => {
    const map: Record<string, MapNode> = {};
    for (const n of nodes) map[n.id] = n;
    return map;
  }, [nodes]);

  const edges = useMemo<EdgePair[]>(() => {
    const seen = new Set<string>();
    const list: EdgePair[] = [];
    for (const a of nodes) {
      for (const nId of a.neighbors) {
        const b = nodesById[nId];
        if (!b) continue;
        const key = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`;
        if (seen.has(key)) continue;
        seen.add(key);

        const aLand = isLandPassable(a);
        const bLand = isLandPassable(b);
        const kind: EdgePair['kind'] =
          aLand && bLand ? 'LAND' : aLand || bLand ? 'AMPHIBIOUS' : 'SEA';
        list.push({ a, b, kind });
      }
    }
    return list;
  }, [nodes, nodesById]);

  const landHullPoints = useMemo(
    () => computeLandHull(nodes.filter((n) => isLandPassable(n))),
    [nodes]
  );

  // Eligible target nodes when player is choosing a destination for an active orderDraft
  const draftEligibleTargetIds = useMemo(() => {
    if (!orderDraft || !orderDraft.needsTarget) return new Set<string>();
    const unit =
      orderDraft.unitType === 'NAVY'
        ? navalForces.find((tf) => tf.id === orderDraft.unitId)
        : landUnits.find((u) => u.id === orderDraft.unitId);
    if (!unit) return new Set<string>();
    const origin = nodesById[unit.nodeId];
    if (!origin) return new Set<string>();

    const eligible = new Set<string>();
    for (const neighborId of origin.neighbors) {
      const target = nodesById[neighborId];
      if (!target) continue;
      if (orderDraft.unitType === 'NAVY' && isNavalPassable(target)) {
        eligible.add(neighborId);
      } else if (orderDraft.unitType === 'ARMY' && isLandPassable(target)) {
        eligible.add(neighborId);
      }
    }
    return eligible;
  }, [orderDraft, navalForces, landUnits, nodesById]);

  const isDay = scenario ? isDaytime(scenario.startDateISO, tick) : true;

  // Build list of active pending-order routes (drawn immediately at 0ms in amber dashed line!)
  const pendingRoutes = useMemo(() => {
    return pendingOrders
      .filter((o) => !!o.targetNodeId)
      .map((order) => {
        const unit =
          order.unitType === 'NAVY'
            ? navalForces.find((tf) => tf.id === order.unitId)
            : landUnits.find((u) => u.id === order.unitId);
        if (!unit || !order.targetNodeId) return null;
        const from = nodesById[unit.nodeId];
        const to = nodesById[order.targetNodeId];
        if (!from || !to) return null;
        return { order, from, to, isSelected: unit.id === selectedUnitId };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);
  }, [pendingOrders, navalForces, landUnits, nodesById, selectedUnitId]);

  // Build list of active moving units (interpolated marker gliding along edge)
  const movingMarkers = useMemo(() => {
    const markers: {
      id: string;
      label: string;
      unitType: 'NAVY' | 'ARMY';
      faction: 'ALLIES' | 'AXIS';
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      mx: number;
      my: number;
      progress: number;
    }[] = [];

    for (const tf of navalForces) {
      if (!tf.targetNodeId) continue;
      if (!tf.ships.some((s) => !s.sunk)) continue;
      if (tf.faction !== playerFaction && tf.intelLevel === 0) continue;
      const from = nodesById[tf.nodeId];
      const to = nodesById[tf.targetNodeId];
      if (!from || !to) continue;
      const t = Math.max(0, Math.min(1, tf.travelProgress / 100));
      const isFuzzy = tf.faction !== playerFaction && tf.intelLevel === 1;
      markers.push({
        id: tf.id,
        label: isFuzzy ? '不明舰队' : tf.name.split(' ')[0],
        unitType: 'NAVY',
        faction: tf.faction,
        x1: from.x,
        y1: from.y,
        x2: to.x,
        y2: to.y,
        mx: from.x + (to.x - from.x) * t,
        my: from.y + (to.y - from.y) * t,
        progress: tf.travelProgress,
      });
    }

    for (const u of landUnits) {
      if (!u.targetNodeId) continue;
      if (u.faction !== playerFaction && u.intelLevel === 0) continue;
      const from = nodesById[u.nodeId];
      const to = nodesById[u.targetNodeId];
      if (!from || !to) continue;
      const t = Math.max(0, Math.min(1, u.travelProgress / 100));
      const isFuzzy = u.faction !== playerFaction && u.intelLevel === 1;
      markers.push({
        id: u.id,
        label: isFuzzy ? '不明兵力' : u.name.slice(0, 4),
        unitType: 'ARMY',
        faction: u.faction,
        x1: from.x,
        y1: from.y,
        x2: to.x,
        y2: to.y,
        mx: from.x + (to.x - from.x) * t,
        my: from.y + (to.y - from.y) * t,
        progress: u.travelProgress,
      });
    }

    return markers;
  }, [navalForces, landUnits, nodesById, playerFaction]);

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
    // Convenience: if user clicks a node holding a friendly unit and no draft is active, auto-focus first friendly unit there
    if (!orderDraft) {
      const friendlyNaval = navalForces.find(
        (tf) => tf.nodeId === node.id && tf.faction === playerFaction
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

  return (
    <section className="flex flex-col h-full bg-terminal-bg border-r border-terminal-border relative overflow-hidden">
      {/* Map Header Bar */}
      <div className="h-9 shrink-0 px-3 border-b border-terminal-border bg-terminal-panel flex items-center justify-between text-[11px]">
        <div className="flex items-center gap-2">
          <span className="text-terminal-amber font-bold tracking-[0.12em]">战区拓扑态势</span>
          <span className="text-terminal-muted tabular-nums">[{nodes.length} 节点]</span>
        </div>
        {orderDraft?.needsTarget ? (
          <div className="flex items-center gap-2">
            <span className="text-terminal-amber radio-pulse">
              请点选高亮相邻节点：{orderDraft.label}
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

      {/* Main Topology Canvas */}
      <div
        className={`relative flex-1 min-h-0 overflow-hidden transition-colors duration-700 ${
          isDay ? 'bg-[#0D1611]' : 'bg-[#070C0A]'
        }`}
      >
        {/* Subtle compass/range ring framing */}
        <svg
          className="absolute inset-0 w-full h-full pointer-events-none"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
        >
          <defs>
            <marker
              id="arrow-amber"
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
              id="arrow-cyan"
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

          {/* Soft auto-computed landmass contour behind land nodes */}
          {landHullPoints && (
            <polygon
              points={landHullPoints}
              fill="rgba(34, 58, 44, 0.36)"
              stroke="rgba(102, 187, 106, 0.25)"
              strokeWidth="0.35"
              strokeLinejoin="round"
            />
          )}

          {/* Base topology edges */}
          {edges.map(({ a, b, kind }) => {
            const isHighlightedDraft =
              orderDraft?.needsTarget &&
              ((draftEligibleTargetIds.has(a.id) &&
                (selectedUnitType === 'NAVY'
                  ? navalForces.find((t) => t.id === selectedUnitId)?.nodeId === b.id
                  : landUnits.find((u) => u.id === selectedUnitId)?.nodeId === b.id)) ||
                (draftEligibleTargetIds.has(b.id) &&
                  (selectedUnitType === 'NAVY'
                    ? navalForces.find((t) => t.id === selectedUnitId)?.nodeId === a.id
                    : landUnits.find((u) => u.id === selectedUnitId)?.nodeId === a.id)));

            return (
              <line
                key={`${a.id}-${b.id}`}
                x1={a.x}
                y1={a.y}
                x2={b.x}
                y2={b.y}
                stroke={
                  isHighlightedDraft
                    ? '#E5A93C'
                    : kind === 'SEA'
                      ? 'rgba(77, 208, 225, 0.38)'
                      : kind === 'AMPHIBIOUS'
                        ? 'rgba(229, 169, 60, 0.48)'
                        : 'rgba(124, 150, 134, 0.55)'
                }
                strokeWidth={isHighlightedDraft ? 0.65 : kind === 'LAND' ? 0.48 : 0.36}
                strokeDasharray={
                  kind === 'SEA' ? '1.6 1.2' : kind === 'AMPHIBIOUS' ? '0.9 0.9' : undefined
                }
              />
            );
          })}

          {/* Active moving progress tracks */}
          {movingMarkers.map((m) => (
            <g key={`track-${m.id}`}>
              <line
                x1={m.x1}
                y1={m.y1}
                x2={m.x2}
                y2={m.y2}
                stroke={m.unitType === 'NAVY' ? 'rgba(77, 208, 225, 0.85)' : 'rgba(102, 187, 106, 0.85)'}
                strokeWidth="0.65"
                markerEnd={m.unitType === 'NAVY' ? 'url(#arrow-cyan)' : undefined}
              />
            </g>
          ))}

          {/* 0ms Instant-Feedback PendingOrder Amber Dashed Paths */}
          {pendingRoutes.map(({ order, from, to, isSelected }) => {
            const dx = to.x - from.x;
            const dy = to.y - from.y;
            const len = Math.hypot(dx, dy) || 1;
            const sx = from.x + (dx / len) * 5;
            const sy = from.y + (dy / len) * 4;
            const ex = to.x - (dx / len) * 5.5;
            const ey = to.y - (dy / len) * 4.5;
            return (
              <g key={`pending-${order.id}`}>
                <line
                  x1={sx}
                  y1={sy}
                  x2={ex}
                  y2={ey}
                  stroke="#E5A93C"
                  strokeWidth={isSelected ? 0.85 : 0.6}
                  strokeDasharray="2.2 1.4"
                  markerEnd="url(#arrow-amber)"
                  className="dashed-route-anim"
                />
              </g>
            );
          })}
        </svg>

        {/* Moving unit interpolated pills */}
        {movingMarkers.map((m) => (
          <div
            key={`marker-${m.id}`}
            className={`absolute -translate-x-1/2 -translate-y-1/2 z-10 pointer-events-none px-1.5 py-0.5 border text-[9px] font-bold tabular-nums whitespace-nowrap ${
              m.faction === 'ALLIES'
                ? 'bg-terminal-bg border-terminal-naval text-terminal-naval'
                : 'bg-terminal-bg border-terminal-alert text-terminal-alert'
            }`}
            style={{ left: `${m.mx}%`, top: `${m.my}%` }}
          >
            {m.unitType === 'NAVY' ? '▸舰' : '▸陆'} {m.label} {Math.round(m.progress)}%
          </div>
        ))}

        {/* Pending route midpoint badge */}
        {pendingRoutes.map(({ order, from, to }) => {
          const mx = (from.x + to.x) / 2;
          const my = (from.y + to.y) / 2;
          return (
            <div
              key={`pending-tag-${order.id}`}
              className="absolute -translate-x-1/2 -translate-y-1/2 z-10 pointer-events-none px-1 py-0.5 bg-terminal-bg/95 border border-terminal-amber text-terminal-amber text-[9px] whitespace-nowrap radio-pulse"
              style={{ left: `${mx}%`, top: `${my}%` }}
            >
              发报中
            </div>
          );
        })}

        {/* HTML Pure-Text Node Boxes */}
        {nodes.map((node) => {
          const isSea = !isLandPassable(node);
          const isSelected = selectedNodeId === node.id;
          const isDraftTarget = draftEligibleTargetIds.has(node.id);
          const ctrlColor = getControllerColor(node.controller);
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

          const hasPendingFromHere = [...nodeNaval, ...nodeLand].some(
            (u) =>
              u.faction === playerFaction && pendingOrders.some((o) => o.unitId === u.id)
          );
          const airbase = node.facilities?.airbase;
          const airbaseOperable = airbase ? airbase.integrity >= 40 && airbase.aviationFuel > 0 : false;

          return (
            <div
              key={node.id}
              id={`map-node-${node.id}`}
              onClick={() => handleNodeClick(node)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  handleNodeClick(node);
                }
              }}
              style={{ left: `${node.x}%`, top: `${node.y}%` }}
              className={`absolute -translate-x-1/2 -translate-y-1/2 min-w-[104px] max-w-[130px] px-1.5 py-1 border text-left cursor-pointer transition-all select-none ${
                isDraftTarget
                  ? 'border-terminal-amber bg-terminal-amber/20 ring-1 ring-terminal-amber z-20'
                  : isSelected
                    ? 'border-terminal-amber bg-terminal-panelAlt z-20'
                    : isSea
                      ? 'border-terminal-naval/55 bg-terminal-bg/90 hover:border-terminal-naval z-10'
                      : 'border-terminal-borderStrong bg-terminal-panel/95 hover:border-terminal-amber/70 z-10'
              }`}
            >
              {/* Top thin controller bar */}
              <div
                className="h-[2px] w-full mb-1"
                style={{ backgroundColor: ctrlColor }}
              />

              <div className="flex items-center justify-between gap-1 leading-tight">
                <span
                  className={`text-[10px] font-semibold truncate ${
                    isSea ? 'text-terminal-naval' : 'text-terminal-text'
                  }`}
                >
                  {node.isVictoryPoint ? '★ ' : ''}
                  {node.name}
                </span>
              </div>

              {/* Terrain + facility micro badges */}
              <div className="flex items-center justify-between gap-1 mt-0.5 text-[9px] text-terminal-muted">
                <span>{TERRAIN_TABLE[node.terrain].label}</span>
                <span className="flex items-center gap-0.5">
                  {airbase && (
                    <span
                      className={airbaseOperable ? 'text-terminal-amber' : 'text-terminal-alert'}
                      title={`跑道完好度 ${airbase.integrity}% / 航油 ${airbase.aviationFuel}%`}
                    >
                      [空{airbase.integrity < 40 ? '!' : ''}]
                    </span>
                  )}
                  {node.facilities?.portCapacity && (
                    <span className="text-terminal-naval">[港]</span>
                  )}
                  {node.facilities?.fortificationLevel &&
                    node.facilities.fortificationLevel > 0 && (
                      <span className="text-terminal-land">
                        [垒{node.facilities.fortificationLevel}]
                      </span>
                    )}
                </span>
              </div>

              {/* Stationed Unit Badges */}
              {(nodeNaval.length > 0 || nodeLand.length > 0) && (
                <div className="mt-1 pt-0.5 border-t border-terminal-border/70 flex flex-wrap gap-1">
                  {nodeNaval.map((tf) => {
                    const isOrderPending =
                      tf.faction === playerFaction && pendingOrders.some((o) => o.unitId === tf.id);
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
                    return (
                      <button
                        key={tf.id}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          selectUnit(tf.id, 'NAVY');
                        }}
                        className={`px-1 text-[9px] border leading-[14px] ${
                          unitSelected
                            ? 'border-terminal-amber bg-terminal-amber text-terminal-bg font-bold'
                            : isEnemy
                              ? 'border-terminal-alert/70 text-terminal-alert bg-terminal-alert/10'
                              : hasHeavyDmg
                                ? 'border-terminal-alert text-terminal-alert bg-terminal-alert/15'
                                : 'border-terminal-naval/70 text-terminal-naval bg-terminal-naval/10 hover:border-terminal-amber'
                        }`}
                      >
                        舰{intelSuffix}
                        {hasHeavyDmg ? '损' : ''}
                        {isOrderPending ? '·' : ''}
                      </button>
                    );
                  })}
                  {nodeLand.map((u) => {
                    const isOrderPending =
                      u.faction === playerFaction && pendingOrders.some((o) => o.unitId === u.id);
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
                    return (
                      <button
                        key={u.id}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          selectUnit(u.id, 'ARMY');
                        }}
                        className={`px-1 text-[9px] border leading-[14px] ${
                          unitSelected
                            ? 'border-terminal-amber bg-terminal-amber text-terminal-bg font-bold'
                            : isEnemy
                              ? 'border-terminal-alert/70 text-terminal-alert bg-terminal-alert/10'
                              : isCutOff
                                ? 'border-terminal-alert text-terminal-alert bg-terminal-alert/15'
                                : 'border-terminal-land/70 text-terminal-land bg-terminal-land/10 hover:border-terminal-amber'
                        }`}
                      >
                        陆{intelSuffix}
                        {isCutOff ? '断' : ''}
                        {isOrderPending ? '·' : ''}
                      </button>
                    );
                  })}
                </div>
              )}

              {hasPendingFromHere && (
                <div className="absolute -top-1 -right-1 w-2 h-2 bg-terminal-amber radio-pulse" />
              )}
            </div>
          );
        })}
      </div>

      {/* Map Legend Footer */}
      <div className="h-8 shrink-0 px-3 border-t border-terminal-border bg-terminal-panel flex items-center justify-between text-[10px] text-terminal-muted">
        <div className="flex items-center gap-3">
          <span className="flex items-center gap-1">
            <span className="inline-block w-3 border-t border-dashed border-terminal-naval" />
            航道
          </span>
          <span className="flex items-center gap-1">
            <span className="inline-block w-3 border-t border-terminal-land" />
            陆路
          </span>
          <span className="flex items-center gap-1">
            <span className="inline-block w-3 border-t-2 border-dashed border-terminal-amber" />
            发报规划
          </span>
          <span className="text-terminal-amber">★ 关键据点</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-terminal-naval">■ 盟军</span>
          <span className="text-terminal-alert">■ 日军</span>
          <span className="text-terminal-amber">■ 争夺</span>
        </div>
      </div>
    </section>
  );
}
