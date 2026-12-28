import { useEffect, useMemo } from 'react';
import { NODE_TYPE_LABELS, TERRAIN_TABLE, TRAIT_LABELS, WEATHER_TABLE } from '../data/terrainTable';
import { formatMilitaryTime, MINUTES_PER_TICK } from '../engine/clock';
import {
  getNavalTaskForceSpeedKnots,
  getOrderProgress,
  isLandPassable,
  isNavalPassable,
} from '../engine/orderQueue';
import { useGameStore } from '../store/useGameStore';
import type { NavalTaskForce, LandUnit, MapNode } from '../types/engine';

interface MenuCommandDef {
  key: string;
  orderType: string;
  label: string;
  hint: string;
  needsTarget: boolean;
}

const NAVAL_COMMANDS: MenuCommandDef[] = [
  { key: '1', orderType: 'MOVE', label: '全速转场机动', hint: '选择相邻海域节点', needsTarget: true },
  { key: '2', orderType: 'PATROL', label: '海域警戒巡逻', hint: '就地待命侦察', needsTarget: false },
  { key: '3', orderType: 'BOMBARD', label: '沿岸对陆炮击', hint: 'Phase 2 结算损伤', needsTarget: false },
  { key: '4', orderType: 'LOAD', label: '港口物资装货', hint: 'Phase 2 接入补给', needsTarget: false },
  { key: '5', orderType: 'UNLOAD', label: '滩头抢滩卸货', hint: 'Phase 2 接入补给', needsTarget: false },
  { key: '6', orderType: 'AIR_STRIKE', label: '舰载航空出击', hint: 'Phase 2 昼间结算', needsTarget: false },
];

const LAND_COMMANDS: MenuCommandDef[] = [
  { key: '1', orderType: 'PROBE', label: '阵地前出机动', hint: '选择相邻陆地节点', needsTarget: true },
  { key: '2', orderType: 'DEFEND', label: '固守当前防线', hint: '构筑野战工事', needsTarget: false },
  { key: '3', orderType: 'ATTACK', label: '发起阵地强攻', hint: '选择目标陆地节点', needsTarget: true },
  { key: '4', orderType: 'REST', label: '就地休整整补', hint: '恢复组织度与疲劳', needsTarget: false },
  { key: '5', orderType: 'RETREAT', label: '向后方撤离', hint: '选择相邻陆地节点', needsTarget: true },
  { key: '6', orderType: 'PROBE', label: '威力侦察渗透', hint: '当前区域警戒侦察', needsTarget: false },
];

const NAVAL_MISSION_LABELS: Record<NavalTaskForce['mission'], string> = {
  IDLE: '待命',
  MOVE: '航渡中',
  PATROL: '巡逻',
  BOMBARD: '炮击',
  LOAD: '装货',
  UNLOAD: '卸货',
  AIR_STRIKE: '空袭',
  RETREAT: '撤退',
};

const LAND_POSTURE_LABELS: Record<LandUnit['posture'], string> = {
  DEFEND: '固守',
  ATTACK: '强攻',
  PROBE: '侦察机动',
  REST: '休整',
  RETREAT: '撤退',
};

function makeAsciiBar(percent: number, width = 10): string {
  const clamped = Math.max(0, Math.min(100, percent));
  const filled = Math.round((clamped / 100) * width);
  return '█'.repeat(filled) + '░'.repeat(Math.max(0, width - filled));
}

export function CommandDesk() {
  const scenario = useGameStore((s) => s.scenario);
  const playerFaction = useGameStore((s) => s.playerFaction);
  const nodes = useGameStore((s) => s.nodes);
  const generals = useGameStore((s) => s.generals);
  const navalForces = useGameStore((s) => s.navalForces);
  const landUnits = useGameStore((s) => s.landUnits);
  const pendingOrders = useGameStore((s) => s.pendingOrders);
  const tick = useGameStore((s) => s.tick);
  const weather = useGameStore((s) => s.weather);

  const selectedNodeId = useGameStore((s) => s.selectedNodeId);
  const selectedUnitId = useGameStore((s) => s.selectedUnitId);
  const selectedUnitType = useGameStore((s) => s.selectedUnitType);
  const orderDraft = useGameStore((s) => s.orderDraft);

  const selectUnit = useGameStore((s) => s.selectUnit);
  const setOrderDraft = useGameStore((s) => s.setOrderDraft);
  const issueOrder = useGameStore((s) => s.issueOrder);
  const cancelOrder = useGameStore((s) => s.cancelOrder);

  const nodesById = useMemo(() => {
    const map: Record<string, MapNode> = {};
    for (const n of nodes) map[n.id] = n;
    return map;
  }, [nodes]);

  const friendlyNaval = useMemo(
    () => navalForces.filter((tf) => tf.faction === playerFaction),
    [navalForces, playerFaction]
  );
  const friendlyLand = useMemo(
    () => landUnits.filter((u) => u.faction === playerFaction),
    [landUnits, playerFaction]
  );

  const selectedNaval =
    selectedUnitType === 'NAVY'
      ? navalForces.find((tf) => tf.id === selectedUnitId)
      : undefined;
  const selectedLand =
    selectedUnitType === 'ARMY'
      ? landUnits.find((u) => u.id === selectedUnitId)
      : undefined;

  const activeUnit = selectedNaval ?? selectedLand;
  const isFriendlyUnit = activeUnit?.faction === playerFaction;
  const activeGeneral = activeUnit
    ? generals.find((g) => g.id === activeUnit.generalId)
    : undefined;
  const activePendingOrder = activeUnit
    ? pendingOrders.find((o) => o.unitId === activeUnit.id)
    : undefined;
  const activeNode =
    (selectedNodeId ? nodesById[selectedNodeId] : undefined) ??
    (activeUnit ? nodesById[activeUnit.nodeId] : undefined);

  const commands = selectedNaval ? NAVAL_COMMANDS : LAND_COMMANDS;

  const eligibleNeighbors = useMemo(() => {
    if (!activeUnit || !orderDraft?.needsTarget) return [];
    const origin = nodesById[activeUnit.nodeId];
    if (!origin) return [];
    return origin.neighbors
      .map((id) => nodesById[id])
      .filter((n): n is MapNode => {
        if (!n) return false;
        return orderDraft.unitType === 'NAVY' ? isNavalPassable(n) : isLandPassable(n);
      });
  }, [activeUnit, orderDraft, nodesById]);

  const handleCommandTrigger = (cmd: MenuCommandDef) => {
    if (!activeUnit || !isFriendlyUnit || !selectedUnitType) return;
    if (cmd.needsTarget) {
      setOrderDraft({
        unitId: activeUnit.id,
        unitType: selectedUnitType,
        orderType: cmd.orderType,
        label: cmd.label,
        needsTarget: true,
      });
    } else {
      issueOrder({
        unitId: activeUnit.id,
        unitType: selectedUnitType,
        orderType: cmd.orderType,
        summaryLabel: cmd.label,
      });
    }
  };

  // Keyboard shortcuts 1-6 for classic Romance-of-the-Three-Kingdoms command menu
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (!activeUnit || !isFriendlyUnit || !selectedUnitType) return;

      if (e.key === 'Escape' && orderDraft) {
        setOrderDraft(null);
        return;
      }

      const cmdList = selectedUnitType === 'NAVY' ? NAVAL_COMMANDS : LAND_COMMANDS;
      const matched = cmdList.find((c) => c.key === e.key);
      if (matched) {
        e.preventDefault();
        if (matched.needsTarget) {
          setOrderDraft({
            unitId: activeUnit.id,
            unitType: selectedUnitType,
            orderType: matched.orderType,
            label: matched.label,
            needsTarget: true,
          });
        } else {
          issueOrder({
            unitId: activeUnit.id,
            unitType: selectedUnitType,
            orderType: matched.orderType,
            summaryLabel: matched.label,
          });
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeUnit, isFriendlyUnit, selectedUnitType, orderDraft, setOrderDraft, issueOrder]);

  if (!scenario) return null;

  const weatherMod = WEATHER_TABLE[weather];

  return (
    <section className="flex flex-col h-full bg-terminal-bg border-r border-terminal-border overflow-hidden">
      {/* Section Header */}
      <div className="h-9 shrink-0 px-3 border-b border-terminal-border bg-terminal-panel flex items-center justify-between text-[11px]">
        <span className="text-terminal-amber font-bold tracking-[0.12em]">
          司令部桌面与指令菜单
        </span>
        <span className="text-terminal-muted text-[10px]">快捷键 1–6 直选</span>
      </div>

      {/* Friendly Unit Quick Switcher */}
      <div className="shrink-0 px-2.5 py-2 border-b border-terminal-border bg-terminal-bg/80 flex flex-wrap gap-1.5">
        {friendlyNaval.map((tf) => {
          const isSelected = selectedUnitId === tf.id && selectedUnitType === 'NAVY';
          const isPending = pendingOrders.some((o) => o.unitId === tf.id);
          return (
            <button
              key={tf.id}
              id={`unit-tab-${tf.id}`}
              type="button"
              onClick={() => selectUnit(tf.id, 'NAVY')}
              className={`px-2 py-1 border text-[10px] transition-colors flex items-center gap-1 ${
                isSelected
                  ? 'border-terminal-amber bg-terminal-panelAlt text-terminal-amber font-bold'
                  : 'border-terminal-border text-terminal-naval hover:border-terminal-naval'
              }`}
            >
              <span>[舰] {tf.name.split(' ')[0]}</span>
              {isPending && <span className="w-1.5 h-1.5 bg-terminal-amber radio-pulse" />}
            </button>
          );
        })}
        {friendlyLand.map((u) => {
          const isSelected = selectedUnitId === u.id && selectedUnitType === 'ARMY';
          const isPending = pendingOrders.some((o) => o.unitId === u.id);
          return (
            <button
              key={u.id}
              id={`unit-tab-${u.id}`}
              type="button"
              onClick={() => selectUnit(u.id, 'ARMY')}
              className={`px-2 py-1 border text-[10px] transition-colors flex items-center gap-1 ${
                isSelected
                  ? 'border-terminal-amber bg-terminal-panelAlt text-terminal-amber font-bold'
                  : 'border-terminal-border text-terminal-land hover:border-terminal-land'
              }`}
            >
              <span>[陆] {u.name}</span>
              {isPending && <span className="w-1.5 h-1.5 bg-terminal-amber radio-pulse" />}
            </button>
          );
        })}
      </div>

      {/* Upper Area: Unit & Node Details (Scrollable) */}
      <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3">
        {/* Selected Unit Card */}
        {activeUnit ? (
          <div className="border border-terminal-border bg-terminal-panel p-3 space-y-2.5">
            <div className="flex items-start justify-between gap-2 border-b border-terminal-border pb-2">
              <div>
                <div className="flex items-center gap-2">
                  <span
                    className={`text-[10px] px-1 border ${
                      selectedNaval
                        ? 'border-terminal-naval text-terminal-naval'
                        : 'border-terminal-land text-terminal-land'
                    }`}
                  >
                    {selectedNaval ? '海军编队' : '陆军单位'}
                  </span>
                  <h2 className="text-sm font-bold text-terminal-text">{activeUnit.name}</h2>
                </div>
                <div className="text-[11px] text-terminal-muted mt-1">
                  当前驻地：
                  <span className="text-terminal-text">
                    {nodesById[activeUnit.nodeId]?.name ?? activeUnit.nodeId}
                  </span>
                  {activeUnit.targetNodeId && (
                    <span className="text-terminal-amber ml-2 tabular-nums">
                      → {nodesById[activeUnit.targetNodeId]?.name} ({Math.round(activeUnit.travelProgress)}%)
                    </span>
                  )}
                </div>
              </div>
              <div className="text-right text-[10px]">
                <div
                  className={
                    isFriendlyUnit ? 'text-terminal-naval font-bold' : 'text-terminal-alert font-bold'
                  }
                >
                  {isFriendlyUnit ? '己方可控' : `敌情等级 L${activeUnit.intelLevel}`}
                </div>
                <div className="text-terminal-muted mt-0.5">
                  {selectedNaval
                    ? `任务：${NAVAL_MISSION_LABELS[selectedNaval.mission]}`
                    : `姿态：${LAND_POSTURE_LABELS[selectedLand!.posture]}`}
                </div>
              </div>
            </div>

            {/* Live 0ms Radio Transmission Progress Bar on Unit Card */}
            {activePendingOrder && (
              <div className="border border-terminal-amber bg-terminal-amber/10 p-2 space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="text-terminal-amber font-bold tabular-nums radio-pulse">
                    [电台发报中 {makeAsciiBar(getOrderProgress(activePendingOrder, tick), 8)} 预计{' '}
                    {formatMilitaryTime(scenario.startDateISO, activePendingOrder.executeAtTick)} 生效]
                  </span>
                  <button
                    id="btn-cancel-order"
                    type="button"
                    onClick={() => cancelOrder(activeUnit.id)}
                    className="px-1.5 py-0.5 border border-terminal-alert text-terminal-alert hover:bg-terminal-alert hover:text-terminal-bg text-[10px] shrink-0 transition-colors"
                  >
                    取消发报
                  </button>
                </div>
                <div className="text-[10px] text-terminal-text flex items-center justify-between">
                  <span className="truncate">{activePendingOrder.summaryText}</span>
                  <span className="text-terminal-muted tabular-nums ml-2 shrink-0">
                    剩余{' '}
                    {(
                      ((activePendingOrder.executeAtTick - tick) * MINUTES_PER_TICK) /
                      60
                    )
                      .toFixed(2)
                      .replace(/\.00$/, '')
                      .replace(/(\.\d)0$/, '$1')}
                    h
                  </span>
                </div>
                <div className="h-1.5 w-full bg-terminal-bg border border-terminal-amber/40 overflow-hidden">
                  <div
                    className="h-full bg-terminal-amber transition-all duration-300"
                    style={{ width: `${getOrderProgress(activePendingOrder, tick)}%` }}
                  />
                </div>
              </div>
            )}

            {/* General Stats (Classic 4-stat bar) */}
            {activeGeneral && isFriendlyUnit && (
              <div className="bg-terminal-bg/60 border border-terminal-border px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px]">
                <div>
                  <span className="text-terminal-muted">主将：</span>
                  <span className="text-terminal-amber font-bold">{activeGeneral.name}</span>
                  <span className="ml-1.5 text-[10px] px-1 border border-terminal-border text-terminal-text/80">
                    {TRAIT_LABELS[activeGeneral.trait]}
                  </span>
                </div>
                <div className="flex items-center gap-2 text-[10px] tabular-nums text-terminal-muted">
                  <span>
                    统 <strong className="text-terminal-text">{activeGeneral.command}</strong>
                  </span>
                  <span>
                    突 <strong className="text-terminal-text">{activeGeneral.aggression}</strong>
                  </span>
                  <span>
                    防 <strong className="text-terminal-text">{activeGeneral.defense}</strong>
                  </span>
                  <span>
                    纪 <strong className="text-terminal-text">{activeGeneral.discipline}</strong>
                  </span>
                </div>
              </div>
            )}

            {/* Naval Ship Roster */}
            {selectedNaval && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[10px] text-terminal-muted">
                  <span>编制舰船（{selectedNaval.ships.length} 单位）</span>
                  <span className="tabular-nums">
                    编队航速：{getNavalTaskForceSpeedKnots(selectedNaval)} 节
                  </span>
                </div>
                {!isFriendlyUnit && selectedNaval.intelLevel < 2 ? (
                  <div className="p-2 border border-dashed border-terminal-alert/50 text-[11px] text-terminal-alert">
                    模糊接触：疑似 {Math.max(2, selectedNaval.ships.length - 1)}–
                    {selectedNaval.ships.length + 2} 艘含主力舰只（详细编成待航空侦察确认）。
                  </div>
                ) : (
                  <div className="space-y-1">
                    {selectedNaval.ships.map((ship) => (
                      <div
                        key={ship.id}
                        className="px-2 py-1.5 bg-terminal-bg/60 border border-terminal-border text-[10px] tabular-nums"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium text-terminal-text truncate">
                            {ship.name}
                          </span>
                          <span className="text-terminal-muted shrink-0">
                            {ship.currentSpeed}kt · 弹{ship.ammo} · 油{ship.fuel}
                          </span>
                        </div>
                        <div className="mt-1 grid grid-cols-3 gap-2 items-center">
                          <div className="flex items-center gap-1">
                            <span className="text-terminal-muted">舰体</span>
                            <div className="flex-1 h-1.5 bg-terminal-panel border border-terminal-border">
                              <div
                                className="h-full bg-terminal-naval"
                                style={{ width: `${ship.hull}%` }}
                              />
                            </div>
                          </div>
                          <div className="text-center text-terminal-muted">
                            起火{' '}
                            <span className={ship.fire > 0 ? 'text-terminal-alert' : ''}>
                              {ship.fire}%
                            </span>
                          </div>
                          <div className="text-right text-terminal-muted">
                            进水{' '}
                            <span className={ship.flooding > 0 ? 'text-terminal-alert' : ''}>
                              {ship.flooding}%
                            </span>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Land Unit Stats */}
            {selectedLand && (
              <div className="space-y-2 text-[11px] tabular-nums">
                {!isFriendlyUnit && selectedLand.intelLevel < 2 ? (
                  <div className="p-2 border border-dashed border-terminal-alert/50 text-[11px] text-terminal-alert">
                    模糊接触：侦测到敌军陆上兵力活动，确切番号与补给状况不明。
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-2">
                    <div className="p-2 bg-terminal-bg/60 border border-terminal-border">
                      <div className="text-[10px] text-terminal-muted">兵力编制</div>
                      <div className="text-sm font-bold text-terminal-text mt-0.5">
                        {selectedLand.manpower.toLocaleString()} /{' '}
                        <span className="text-terminal-muted text-[11px]">
                          {selectedLand.maxManpower.toLocaleString()}
                        </span>
                      </div>
                    </div>
                    <div className="p-2 bg-terminal-bg/60 border border-terminal-border">
                      <div className="text-[10px] text-terminal-muted">阵地工事</div>
                      <div className="text-sm font-bold text-terminal-land mt-0.5">
                        LV.{selectedLand.entrenchment} / 3
                      </div>
                    </div>
                    <div className="p-2 bg-terminal-bg/60 border border-terminal-border space-y-1">
                      <div className="flex justify-between text-[10px]">
                        <span className="text-terminal-muted">组织度</span>
                        <span>{selectedLand.organization}%</span>
                      </div>
                      <div className="h-1.5 bg-terminal-panel border border-terminal-border">
                        <div
                          className="h-full bg-terminal-land"
                          style={{ width: `${selectedLand.organization}%` }}
                        />
                      </div>
                    </div>
                    <div className="p-2 bg-terminal-bg/60 border border-terminal-border space-y-1">
                      <div className="flex justify-between text-[10px]">
                        <span className="text-terminal-muted">补给</span>
                        <span
                          className={
                            selectedLand.supply < 20 ? 'text-terminal-alert' : 'text-terminal-amber'
                          }
                        >
                          {selectedLand.supply}%
                        </span>
                      </div>
                      <div className="h-1.5 bg-terminal-panel border border-terminal-border">
                        <div
                          className="h-full"
                          style={{
                            width: `${selectedLand.supply}%`,
                            backgroundColor: selectedLand.supply < 20 ? '#EF5350' : '#E5A93C',
                          }}
                        />
                      </div>
                    </div>
                    <div className="col-span-2 p-2 bg-terminal-bg/60 border border-terminal-border flex items-center justify-between text-[10px]">
                      <span className="text-terminal-muted">部队疲劳度</span>
                      <span className="text-terminal-text">{selectedLand.fatigue}%</span>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="border border-dashed border-terminal-border p-4 text-xs text-terminal-muted text-center">
            请在左侧拓扑图或上方快捷栏选择己方部队
          </div>
        )}

        {/* Selected Node Details */}
        {activeNode && (
          <div className="border border-terminal-border bg-terminal-panel/70 p-3 text-[11px] space-y-1.5">
            <div className="flex items-center justify-between border-b border-terminal-border pb-1.5">
              <span className="font-bold text-terminal-text">
                {activeNode.isVictoryPoint ? '★ ' : ''}
                {activeNode.name}
              </span>
              <span className="text-[10px] text-terminal-muted">
                {NODE_TYPE_LABELS[activeNode.type]} · {TERRAIN_TABLE[activeNode.terrain].label}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2 text-[10px] tabular-nums">
              <div>
                <span className="text-terminal-muted">机动倍率：</span>
                <span>{TERRAIN_TABLE[activeNode.terrain].moveSpeedMultiplier}</span>
              </div>
              <div>
                <span className="text-terminal-muted">防御加成：</span>
                <span>+{Math.round(TERRAIN_TABLE[activeNode.terrain].defenseBonus * 100)}%</span>
              </div>
              <div>
                <span className="text-terminal-muted">物资库存：</span>
                <span className="text-terminal-amber">{activeNode.supplyPool}</span>
              </div>
            </div>
            <div className="text-[10px] text-terminal-muted">
              当前气象【{weatherMod.label}】影响：航空 ×{weatherMod.airSortieMultiplier} · 陆军机动 ×
              {weatherMod.landMoveMultiplier} · 发报延迟 ×{weatherMod.radioDelayMultiplier}
            </div>
            {activeNode.facilities?.airbase && (
              <div className="p-1.5 bg-terminal-bg/60 border border-terminal-amber/40 text-[10px] flex items-center justify-between tabular-nums">
                <span className="text-terminal-amber">
                  [机场] {activeNode.facilities.airbase.name}
                </span>
                <span>
                  跑道 {activeNode.facilities.airbase.integrity}% · 航油{' '}
                  {activeNode.facilities.airbase.aviationFuel}% · 半径{' '}
                  {activeNode.facilities.airbase.airRange}跳
                </span>
              </div>
            )}
            {activeNode.facilities?.portCapacity && (
              <div className="text-[10px] text-terminal-naval">
                [港湾/滩头] 吞吐上限：{activeNode.facilities.portCapacity} / 游戏小时
              </div>
            )}
          </div>
        )}
      </div>

      {/* Lower Area: Classic Numbered Command Menu (1-6) */}
      <div className="shrink-0 border-t border-terminal-borderStrong bg-terminal-panel p-3 space-y-2">
        <div className="flex items-center justify-between text-[11px]">
          <span className="text-terminal-amber font-bold">
            {orderDraft?.needsTarget
              ? `选择目标节点：${orderDraft.label}`
              : '司令部指令菜单（点击或按 1–6）'}
          </span>
          {orderDraft?.needsTarget && (
            <button
              type="button"
              onClick={() => setOrderDraft(null)}
              className="text-[10px] text-terminal-muted hover:text-terminal-alert"
            >
              [Esc 取消]
            </button>
          )}
        </div>

        {!activeUnit || !isFriendlyUnit ? (
          <div className="py-4 text-center text-xs text-terminal-muted border border-dashed border-terminal-border">
            当前未选中己方部队，无法下达作战指令
          </div>
        ) : orderDraft?.needsTarget ? (
          <div className="grid grid-cols-2 gap-1.5">
            {eligibleNeighbors.length === 0 ? (
              <div className="col-span-2 text-xs text-terminal-muted py-2">
                当前位置无符合军种通行条件的相邻节点。
              </div>
            ) : (
              eligibleNeighbors.map((neighbor) => (
                <button
                  key={neighbor.id}
                  id={`order-target-${neighbor.id}`}
                  type="button"
                  onClick={() =>
                    issueOrder({
                      unitId: activeUnit.id,
                      unitType: orderDraft.unitType,
                      orderType: orderDraft.orderType,
                      targetNodeId: neighbor.id,
                      summaryLabel: orderDraft.label,
                    })
                  }
                  className="px-2.5 py-2 border border-terminal-amber bg-terminal-amber/10 hover:bg-terminal-amber hover:text-terminal-bg text-left text-xs transition-colors flex items-center justify-between gap-1"
                >
                  <span className="font-bold truncate">→ {neighbor.name}</span>
                  <span className="text-[10px] opacity-80 shrink-0">
                    {TERRAIN_TABLE[neighbor.terrain].label}
                  </span>
                </button>
              ))
            )}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-1.5">
            {commands.map((cmd) => (
              <button
                key={cmd.key}
                id={`cmd-btn-${cmd.key}`}
                type="button"
                onClick={() => handleCommandTrigger(cmd)}
                className="px-2.5 py-2 border border-terminal-border bg-terminal-bg/60 hover:border-terminal-amber hover:bg-terminal-panelAlt text-left transition-colors group"
              >
                <div className="flex items-center justify-between gap-1 text-xs">
                  <span className="text-terminal-text group-hover:text-terminal-amber font-medium">
                    <span className="text-terminal-amber mr-1.5 font-bold">{cmd.key}.</span>
                    {cmd.label}
                  </span>
                </div>
                <div className="text-[10px] text-terminal-muted mt-0.5 pl-4">{cmd.hint}</div>
              </button>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
