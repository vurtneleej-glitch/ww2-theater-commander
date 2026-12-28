import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { getScenarioById, SCENARIOS } from '../data/scenarios';
import { WEATHER_TABLE } from '../data/terrainTable';
import {
  formatMilitaryDateTime,
  formatMilitaryTime,
  isDaytime,
  MINUTES_PER_TICK,
  rollWeather,
  TICKS_PER_DAY,
} from '../engine/clock';
import {
  advanceLandMovementTick,
  advanceNavalMovementTick,
  applyOrderToLandUnit,
  applyOrderToNavalForce,
  cancelOrderByUnit,
  createPendingOrder,
  queueOrReplaceOrder,
} from '../engine/orderQueue';
import type {
  AutoPauseSettings,
  Faction,
  GameSpeed,
  General,
  LandUnit,
  MapNode,
  NavalTaskForce,
  PendingOrder,
  ScenarioConfig,
  TelegraphCategory,
  TelegraphMessage,
  WeatherType,
} from '../types/engine';

let msgSequence = 1;

function nextMsgId(): string {
  return `MSG-${String(msgSequence++).padStart(5, '0')}`;
}

function deepClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function makeTelegraph(
  startDateISO: string,
  tick: number,
  category: TelegraphCategory,
  tag: string,
  text: string,
  priority: TelegraphMessage['priority'] = 'NORMAL'
): TelegraphMessage {
  return {
    id: nextMsgId(),
    tick,
    timestamp: formatMilitaryDateTime(startDateISO, tick),
    category,
    tag,
    text,
    priority,
  };
}

export type OrderDraftMode =
  | {
      unitId: string;
      unitType: 'NAVY' | 'ARMY';
      orderType: string;
      label: string;
      needsTarget: boolean;
    }
  | null;

interface GameState {
  // Phase / Navigation
  inGame: boolean;
  activeScenarioId: string;
  playerFaction: Faction;

  // Active Scenario Runtime State
  scenario: ScenarioConfig | null;
  nodes: MapNode[];
  generals: General[];
  navalForces: NavalTaskForce[];
  landUnits: LandUnit[];

  // Clock & Environment
  tick: number;
  speed: GameSpeed;
  lastActiveSpeed: Exclude<GameSpeed, 0>;
  ironmanMode: boolean;
  weather: WeatherType;
  commandAuthority: number; // 0-100, initial 60 per PRD Section 3.5

  // Orders & Telegraph
  pendingOrders: PendingOrder[];
  telegraphLog: TelegraphMessage[];
  autoPause: AutoPauseSettings;

  // UI Selection
  selectedNodeId: string | null;
  selectedUnitId: string | null;
  selectedUnitType: 'NAVY' | 'ARMY' | null;
  orderDraft: OrderDraftMode;
  activeTelegraphFilter: 'ALL' | TelegraphCategory;

  // Actions
  startScenario: (scenarioId: string, faction: Faction) => void;
  returnToSelector: () => void;
  resetScenario: () => void;

  setSpeed: (speed: GameSpeed) => void;
  togglePause: () => void;
  toggleIronman: () => void;
  advanceTick: () => void;
  cycleWeatherManual: () => void;
  toggleDayNightManual: () => void;

  selectNode: (nodeId: string | null) => void;
  selectUnit: (unitId: string, unitType: 'NAVY' | 'ARMY') => void;
  setOrderDraft: (draft: OrderDraftMode) => void;
  setTelegraphFilter: (filter: 'ALL' | TelegraphCategory) => void;
  toggleAutoPause: (key: keyof AutoPauseSettings) => void;

  issueOrder: (params: {
    unitId: string;
    unitType: 'NAVY' | 'ARMY';
    orderType: string;
    targetNodeId?: string;
    summaryLabel: string;
  }) => void;
  cancelOrder: (unitId: string) => void;
  appendTelegraph: (
    category: TelegraphCategory,
    tag: string,
    text: string,
    priority?: TelegraphMessage['priority']
  ) => void;
}

const DEFAULT_AUTO_PAUSE: AutoPauseSettings = {
  firstContact: true,
  keyNodeUnderAttack: true,
  lowSupply: true,
  hqDirective: true,
};

const ORDER_WEATHER_CYCLE: WeatherType[] = ['CLEAR', 'RAIN_MUD', 'STORM', 'FOG', 'FREEZE'];

function buildInitialTelegraphs(
  scenario: ScenarioConfig,
  faction: Faction,
  weather: WeatherType
): TelegraphMessage[] {
  const factionLabel = faction === 'ALLIES' ? '盟军太平洋战区司令部' : '日军联合舰队战情室';
  const weatherLabel = WEATHER_TABLE[weather].label;
  return [
    makeTelegraph(
      scenario.startDateISO,
      0,
      'HQ',
      '【开局指令】',
      `${factionLabel}已接入【${scenario.title}】战区专线。当前气象：${weatherLabel}，所有部队待命。`,
      'AMBER'
    ),
    makeTelegraph(
      scenario.startDateISO,
      0,
      'NAVAL',
      '【加密通信】',
      '发报延迟机制已上线：下达指令瞬间即绘制琥珀色虚线路径并开始电台发报，约 1.0–2.0 游戏小时后生效。',
      'NORMAL'
    ),
  ];
}

export const useGameStore = create<GameState>()(
  persist(
    (set, get) => ({
      inGame: false,
      activeScenarioId: SCENARIOS[0].id,
      playerFaction: 'ALLIES',

      scenario: null,
      nodes: [],
      generals: [],
      navalForces: [],
      landUnits: [],

      tick: 0,
      speed: 1,
      lastActiveSpeed: 1,
      ironmanMode: false,
      weather: 'CLEAR',
      commandAuthority: 60,

      pendingOrders: [],
      telegraphLog: [],
      autoPause: DEFAULT_AUTO_PAUSE,

      selectedNodeId: null,
      selectedUnitId: null,
      selectedUnitType: null,
      orderDraft: null,
      activeTelegraphFilter: 'ALL',

      startScenario: (scenarioId, faction) => {
        const scenario = getScenarioById(scenarioId) ?? SCENARIOS[0];
        const clonedNodes = deepClone(scenario.nodes);
        const clonedGenerals = deepClone(scenario.generals);
        const clonedNaval = deepClone(scenario.navalForces);
        const clonedLand = deepClone(scenario.landUnits);

        // Select first friendly naval force or land unit for immediate command readiness
        const firstFriendlyNaval = clonedNaval.find((tf) => tf.faction === faction);
        const firstFriendlyLand = clonedLand.find((u) => u.faction === faction);
        const initialUnitId = firstFriendlyNaval?.id ?? firstFriendlyLand?.id ?? null;
        const initialUnitType = firstFriendlyNaval ? 'NAVY' : firstFriendlyLand ? 'ARMY' : null;
        const initialNodeId =
          firstFriendlyNaval?.nodeId ?? firstFriendlyLand?.nodeId ?? clonedNodes[0]?.id ?? null;

        const initialWeather: WeatherType = 'CLEAR';

        set({
          inGame: true,
          activeScenarioId: scenario.id,
          playerFaction: faction,
          scenario,
          nodes: clonedNodes,
          generals: clonedGenerals,
          navalForces: clonedNaval,
          landUnits: clonedLand,
          tick: 0,
          speed: 1,
          lastActiveSpeed: 1,
          ironmanMode: false,
          weather: initialWeather,
          commandAuthority: 60,
          pendingOrders: [],
          telegraphLog: buildInitialTelegraphs(scenario, faction, initialWeather),
          selectedNodeId: initialNodeId,
          selectedUnitId: initialUnitId,
          selectedUnitType: initialUnitType,
          orderDraft: null,
          activeTelegraphFilter: 'ALL',
        });
      },

      returnToSelector: () => {
        set({ inGame: false, orderDraft: null });
      },

      resetScenario: () => {
        const { activeScenarioId, playerFaction, startScenario } = get();
        startScenario(activeScenarioId, playerFaction);
      },

      setSpeed: (nextSpeed) => {
        const { ironmanMode } = get();
        if (ironmanMode) {
          set({ speed: 1, lastActiveSpeed: 1 });
          return;
        }
        if (nextSpeed === 0) {
          set({ speed: 0 });
        } else {
          set({ speed: nextSpeed, lastActiveSpeed: nextSpeed });
        }
      },

      togglePause: () => {
        const { speed, lastActiveSpeed, ironmanMode, scenario, tick } = get();
        if (ironmanMode || !scenario) return;
        if (speed === 0) {
          set({ speed: lastActiveSpeed });
        } else {
          set({ speed: 0 });
          const ts = formatMilitaryTime(scenario.startDateISO, tick);
          get().appendTelegraph('HQ', '【战情暂停】', `${ts} 战情时钟已挂起，可从容研判并排期指令。`);
        }
      },

      toggleIronman: () => {
        const { ironmanMode } = get();
        const next = !ironmanMode;
        set({
          ironmanMode: next,
          speed: next ? 1 : get().speed,
          lastActiveSpeed: 1,
        });
      },

      cycleWeatherManual: () => {
        const { scenario, weather, tick } = get();
        if (!scenario) return;
        const allowed = ORDER_WEATHER_CYCLE.filter(
          (w) => (scenario.weatherWeights[w] ?? 0) > 0 || w === 'FOG' || w === 'FREEZE'
        );
        const currentIndex = allowed.indexOf(weather);
        const nextWeather = allowed[(currentIndex + 1) % allowed.length];
        set({ weather: nextWeather });
        const mod = WEATHER_TABLE[nextWeather];
        get().appendTelegraph(
          'HQ',
          '【气象通报】',
          `气象已切换为【${mod.label}】（航空倍率 ${mod.airSortieMultiplier.toFixed(1)}，陆军机动 ${mod.landMoveMultiplier.toFixed(2)}，发报延迟系数 ${mod.radioDelayMultiplier.toFixed(2)}）。`,
          nextWeather === 'STORM' ? 'URGENT' : 'AMBER'
        );
        void tick;
      },

      toggleDayNightManual: () => {
        const { scenario, tick } = get();
        if (!scenario) return;
        // Jump +12 hours (48 ticks) to preview day/night window switch cleanly
        const deltaTicks = TICKS_PER_DAY / 2;
        const nextTick = tick + deltaTicks;
        const nextIsDay = isDaytime(scenario.startDateISO, nextTick);
        set({ tick: nextTick });
        get().appendTelegraph(
          'HQ',
          nextIsDay ? '【昼间窗口】' : '【夜间窗口】',
          `已手动切换至${nextIsDay ? '昼间（06:00–18:00 航空侦察与空袭窗口）' : '夜间（18:00–06:00 炮雷夜战与抢滩窗口）'}。`,
          'AMBER'
        );
      },

      advanceTick: () => {
        const state = get();
        if (!state.scenario || !state.inGame) return;

        const prevTick = state.tick;
        const nextTick = prevTick + 1;
        const startISO = state.scenario.startDateISO;
        const newMessages: TelegraphMessage[] = [];

        // Day/night window transition check
        const prevDay = isDaytime(startISO, prevTick);
        const nextDay = isDaytime(startISO, nextTick);
        if (prevDay !== nextDay) {
          newMessages.push(
            makeTelegraph(
              startISO,
              nextTick,
              'HQ',
              nextDay ? '【拂晓换班】' : '【入夜戒备】',
              nextDay
                ? '进入昼间窗口（06:00–18:00），航空基地与航母恢复起降条件。'
                : '进入夜间窗口（18:00–06:00），常规航空作业暂停，水面夜战窗口开启。',
              'AMBER'
            )
          );
        }

        // Weighted weather rotation every 6 game hours (24 ticks)
        let nextWeather = state.weather;
        if (nextTick > 0 && nextTick % 24 === 0) {
          const rolled = rollWeather(state.scenario.weatherWeights);
          if (rolled !== state.weather) {
            nextWeather = rolled;
            const mod = WEATHER_TABLE[nextWeather];
            newMessages.push(
              makeTelegraph(
                startISO,
                nextTick,
                'HQ',
                '【气象变动】',
                `战区气象转变为【${mod.label}】（航空出击 ×${mod.airSortieMultiplier.toFixed(1)}，陆军移动 ×${mod.landMoveMultiplier.toFixed(2)}）。`,
                nextWeather === 'STORM' ? 'URGENT' : 'NORMAL'
              )
            );
          }
        }

        // Execute due orders from orderQueue
        const nodesById: Record<string, MapNode> = {};
        for (const n of state.nodes) {
          nodesById[n.id] = n;
        }

        const dueOrders: PendingOrder[] = [];
        const remainingOrders: PendingOrder[] = [];
        for (const order of state.pendingOrders) {
          if (nextTick >= order.executeAtTick) {
            dueOrders.push(order);
          } else {
            remainingOrders.push(order);
          }
        }

        let nextNaval = state.navalForces;
        let nextLand = state.landUnits;

        if (dueOrders.length > 0) {
          nextNaval = nextNaval.map((tf) => ({ ...tf }));
          nextLand = nextLand.map((u) => ({ ...u }));

          for (const order of dueOrders) {
            if (order.unitType === 'NAVY') {
              const idx = nextNaval.findIndex((tf) => tf.id === order.unitId);
              if (idx !== -1) {
                const updatedTf = applyOrderToNavalForce(nextNaval[idx], order);
                nextNaval[idx] = updatedTf;
                const destName = order.targetNodeId
                  ? nodesById[order.targetNodeId]?.name ?? order.targetNodeId
                  : '当前海域';
                newMessages.push(
                  makeTelegraph(
                    startISO,
                    nextTick,
                    'NAVAL',
                    '【指令生效】',
                    `${updatedTf.name} 已收到加密电令并展开执行：${order.summaryText}（目标：${destName}）。`,
                    'AMBER'
                  )
                );
              }
            } else {
              const idx = nextLand.findIndex((u) => u.id === order.unitId);
              if (idx !== -1) {
                const updatedUnit = applyOrderToLandUnit(nextLand[idx], order);
                nextLand[idx] = updatedUnit;
                const destName = order.targetNodeId
                  ? nodesById[order.targetNodeId]?.name ?? order.targetNodeId
                  : '当前阵地';
                newMessages.push(
                  makeTelegraph(
                    startISO,
                    nextTick,
                    'LAND',
                    '【指令生效】',
                    `${updatedUnit.name} 已收到加密电令并展开行动：${order.summaryText}（目标：${destName}）。`,
                    'AMBER'
                  )
                );
              }
            }
          }
        }

        // Phase 1 smooth edge movement progression (no Phase 2 combat/damage/supply yet)
        nextNaval = nextNaval.map((tf) => {
          if (!tf.targetNodeId) return tf;
          const { updated, arrivedNode } = advanceNavalMovementTick(tf, nodesById);
          if (arrivedNode) {
            newMessages.push(
              makeTelegraph(
                startISO,
                nextTick,
                'NAVAL',
                '【航渡抵达】',
                `${tf.name} 已抵达【${arrivedNode.name}】，转入待命警戒状态。`
              )
            );
          }
          return updated;
        });

        nextLand = nextLand.map((unit) => {
          if (!unit.targetNodeId) return unit;
          const { updated, arrivedNode } = advanceLandMovementTick(unit, nodesById, nextWeather);
          if (arrivedNode) {
            newMessages.push(
              makeTelegraph(
                startISO,
                nextTick,
                'LAND',
                '【机动抵达】',
                `${unit.name} 已开进【${arrivedNode.name}】，正在建立临时通信点。`
              )
            );
          }
          return updated;
        });

        const mergedLog =
          newMessages.length > 0
            ? [...newMessages.reverse(), ...state.telegraphLog].slice(0, 120)
            : state.telegraphLog;

        set({
          tick: nextTick,
          weather: nextWeather,
          pendingOrders: remainingOrders,
          navalForces: nextNaval,
          landUnits: nextLand,
          telegraphLog: mergedLog,
        });
      },

      selectNode: (nodeId) => {
        set({ selectedNodeId: nodeId });
      },

      selectUnit: (unitId, unitType) => {
        const { navalForces, landUnits } = get();
        const nodeId =
          unitType === 'NAVY'
            ? navalForces.find((tf) => tf.id === unitId)?.nodeId
            : landUnits.find((u) => u.id === unitId)?.nodeId;
        set({
          selectedUnitId: unitId,
          selectedUnitType: unitType,
          selectedNodeId: nodeId ?? get().selectedNodeId,
          orderDraft: null,
        });
      },

      setOrderDraft: (draft) => set({ orderDraft: draft }),

      setTelegraphFilter: (filter) => set({ activeTelegraphFilter: filter }),

      toggleAutoPause: (key) => {
        set((state) => ({
          autoPause: { ...state.autoPause, [key]: !state.autoPause[key] },
        }));
      },

      issueOrder: ({ unitId, unitType, orderType, targetNodeId, summaryLabel }) => {
        const state = get();
        if (!state.scenario) return;

        const unit =
          unitType === 'NAVY'
            ? state.navalForces.find((tf) => tf.id === unitId)
            : state.landUnits.find((u) => u.id === unitId);
        if (!unit) return;

        const general = state.generals.find((g) => g.id === unit.generalId);
        const targetNode = targetNodeId
          ? state.nodes.find((n) => n.id === targetNodeId)
          : undefined;
        const summaryText = targetNode ? `${summaryLabel} → ${targetNode.name}` : summaryLabel;

        const order = createPendingOrder({
          unitId,
          unitType,
          orderType,
          targetNodeId,
          issuedAtTick: state.tick,
          general,
          weather: state.weather,
          summaryText,
        });

        const delayHours = ((order.executeAtTick - order.issuedAtTick) * MINUTES_PER_TICK) / 60;
        const execTime = formatMilitaryTime(state.scenario.startDateISO, order.executeAtTick);
        const replaced = state.pendingOrders.some((o) => o.unitId === unitId);

        const telegraph = makeTelegraph(
          state.scenario.startDateISO,
          state.tick,
          unitType === 'NAVY' ? 'NAVAL' : 'LAND',
          replaced ? '【覆写发报】' : '【司令部发报】',
          `已向 ${unit.name} 发送加密电令：${summaryText}，预计 ${delayHours.toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1')} 小时后（${execTime}）展开执行。`,
          'AMBER'
        );

        set({
          pendingOrders: queueOrReplaceOrder(state.pendingOrders, order),
          telegraphLog: [telegraph, ...state.telegraphLog].slice(0, 120),
          orderDraft: null,
        });
      },

      cancelOrder: (unitId) => {
        const state = get();
        if (!state.scenario) return;
        const targetOrder = state.pendingOrders.find((o) => o.unitId === unitId);
        if (!targetOrder) return;

        const unitName =
          targetOrder.unitType === 'NAVY'
            ? state.navalForces.find((tf) => tf.id === unitId)?.name ?? unitId
            : state.landUnits.find((u) => u.id === unitId)?.name ?? unitId;

        const telegraph = makeTelegraph(
          state.scenario.startDateISO,
          state.tick,
          targetOrder.unitType === 'NAVY' ? 'NAVAL' : 'LAND',
          '【取消发报】',
          `已中止向 ${unitName} 拍发的电令：${targetOrder.summaryText}。`,
          'NORMAL'
        );

        set({
          pendingOrders: cancelOrderByUnit(state.pendingOrders, unitId),
          telegraphLog: [telegraph, ...state.telegraphLog].slice(0, 120),
        });
      },

      appendTelegraph: (category, tag, text, priority = 'NORMAL') => {
        const { scenario, tick, telegraphLog } = get();
        if (!scenario) return;
        const msg = makeTelegraph(scenario.startDateISO, tick, category, tag, text, priority);
        set({ telegraphLog: [msg, ...telegraphLog].slice(0, 120) });
      },
    }),
    {
      name: 'ww2-theater-commander-phase1',
      partialize: (state) => ({
        autoPause: state.autoPause,
        activeScenarioId: state.activeScenarioId,
        playerFaction: state.playerFaction,
      }),
    }
  )
);
