import { useState } from 'react';
import { SCENARIOS } from '../data/scenarios';
import { WEATHER_TABLE } from '../data/terrainTable';
import { useGameStore } from '../store/useGameStore';
import type { Faction } from '../types/engine';

export function ScenarioSelector() {
  const startScenario = useGameStore((s) => s.startScenario);
  const savedScenarioId = useGameStore((s) => s.activeScenarioId);
  const savedFaction = useGameStore((s) => s.playerFaction);

  const [selectedScenarioId, setSelectedScenarioId] = useState(
    SCENARIOS.some((s) => s.id === savedScenarioId) ? savedScenarioId : SCENARIOS[0].id
  );
  const [selectedFaction, setSelectedFaction] = useState<Faction>(savedFaction);

  const activeScenario = SCENARIOS.find((s) => s.id === selectedScenarioId) ?? SCENARIOS[0];
  const factionNaval = activeScenario.navalForces.filter((tf) => tf.faction === selectedFaction);
  const factionLand = activeScenario.landUnits.filter((u) => u.faction === selectedFaction);
  const factionGenerals = activeScenario.generals.filter((g) => g.faction === selectedFaction);
  const victoryRule = activeScenario.victoryRules.find((r) => r.faction === selectedFaction);

  const shipCount = factionNaval.reduce((sum, tf) => sum + tf.ships.length, 0);
  const totalManpower = factionLand.reduce((sum, u) => sum + u.manpower, 0);

  return (
    <div className="min-h-screen w-full bg-terminal-bg text-terminal-text crt-surface flex items-center justify-center p-6">
      <div className="w-full max-w-5xl border border-terminal-borderStrong bg-terminal-panel shadow-crt">
        {/* Terminal Header */}
        <header className="border-b border-terminal-border px-6 py-4 flex flex-wrap items-center justify-between gap-3 bg-terminal-bg/60">
          <div>
            <div className="text-[11px] tracking-[0.22em] text-terminal-muted uppercase">
              STRATEGIC TELEGRAPH COMMAND TERMINAL · PHASE 1
            </div>
            <h1 className="text-xl font-bold tracking-[0.08em] text-terminal-text mt-1">
              《战区司令部》二战战略文字兵棋推演
            </h1>
          </div>
          <div className="text-right text-xs text-terminal-muted tabular-nums">
            <div>时钟步长：1 Tick = 15 分钟</div>
            <div>默认流速：1x（10 秒 / 游戏小时）</div>
          </div>
        </header>

        <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-terminal-border">
          {/* Left: Scenario Registry */}
          <section className="lg:col-span-5 p-5 flex flex-col gap-4">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold tracking-[0.16em] text-terminal-amber">
                [01] 选择战区剧本包
              </h2>
              <span className="text-[11px] text-terminal-muted">
                已挂载 {SCENARIOS.length} 套
              </span>
            </div>

            <div className="space-y-2.5">
              {SCENARIOS.map((scenario) => {
                const isActive = scenario.id === activeScenario.id;
                return (
                  <button
                    key={scenario.id}
                    id={`scenario-card-${scenario.id}`}
                    type="button"
                    onClick={() => setSelectedScenarioId(scenario.id)}
                    className={`w-full text-left p-3.5 border transition-colors ${
                      isActive
                        ? 'border-terminal-amber bg-terminal-panelAlt'
                        : 'border-terminal-border hover:border-terminal-borderStrong bg-terminal-bg/40'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-sm text-terminal-text">
                        {scenario.title}
                      </span>
                      <span className="text-[10px] px-1.5 py-0.5 border border-terminal-border text-terminal-naval">
                        {scenario.durationDays} 日
                      </span>
                    </div>
                    <p className="text-xs text-terminal-muted mt-1">{scenario.subtitle}</p>
                    <div className="mt-2.5 flex flex-wrap gap-1.5 text-[10px]">
                      {scenario.enabledDomains.map((domain) => (
                        <span
                          key={domain}
                          className="px-1.5 py-0.5 border border-terminal-border text-terminal-text/80"
                        >
                          {domain === 'NAVAL' ? '海战' : domain === 'LAND' ? '陆战' : '空域'}
                        </span>
                      ))}
                      <span className="px-1.5 py-0.5 border border-terminal-border text-terminal-muted tabular-nums">
                        {scenario.nodes.length} 节点
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="border border-dashed border-terminal-border p-3 text-xs text-terminal-muted leading-relaxed">
              <div className="text-terminal-text/90 font-medium mb-1">引擎解耦架构说明</div>
              底层引擎零战役硬编码。后续新增纯陆战（如阿登）或纯海战（如中途岛）剧本，只需在
              <code className="mx-1 text-terminal-naval">src/data/scenarios/index.ts</code>
              注册数据包即可。
            </div>
          </section>

          {/* Right: Faction Briefing & Start */}
          <section className="lg:col-span-7 p-5 flex flex-col justify-between gap-5">
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold tracking-[0.16em] text-terminal-amber">
                  [02] 选择指挥阵营
                </h2>
                <span className="text-[11px] text-terminal-muted tabular-nums">
                  起始：{activeScenario.startDateISO.slice(0, 16).replace('T', ' ')}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <button
                  id="faction-btn-ALLIES"
                  type="button"
                  onClick={() => setSelectedFaction('ALLIES')}
                  className={`p-3.5 border text-left transition-colors ${
                    selectedFaction === 'ALLIES'
                      ? 'border-terminal-naval bg-terminal-naval/10'
                      : 'border-terminal-border hover:border-terminal-borderStrong bg-terminal-bg/40'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-sm text-terminal-naval">盟军 / ALLIES</span>
                    <span className="text-[10px] text-terminal-muted">USN · USMC</span>
                  </div>
                  <div className="text-xs text-terminal-muted mt-1">
                    太平洋战区司令部 · 守卫机场与补给线
                  </div>
                </button>

                <button
                  id="faction-btn-AXIS"
                  type="button"
                  onClick={() => setSelectedFaction('AXIS')}
                  className={`p-3.5 border text-left transition-colors ${
                    selectedFaction === 'AXIS'
                      ? 'border-terminal-alert bg-terminal-alert/10'
                      : 'border-terminal-border hover:border-terminal-borderStrong bg-terminal-bg/40'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-sm text-terminal-alert">日军 / AXIS</span>
                    <span className="text-[10px] text-terminal-muted">IJN · IJA</span>
                  </div>
                  <div className="text-xs text-terminal-muted mt-1">
                    联合舰队与第17军 · 夜间突击夺取机场
                  </div>
                </button>
              </div>

              {/* Briefing Summary */}
              <div className="border border-terminal-border bg-terminal-bg/50 p-4 space-y-3 text-xs">
                <div className="flex items-center justify-between border-b border-terminal-border pb-2">
                  <span className="text-terminal-muted">当前简报：{activeScenario.title}</span>
                  <span className="text-terminal-amber tabular-nums">
                    初始威望 60 / 100
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-3 tabular-nums">
                  <div>
                    <div className="text-terminal-muted text-[11px]">海军编队</div>
                    <div className="text-sm font-semibold text-terminal-naval mt-0.5">
                      {factionNaval.length} 群 / {shipCount} 舰单位
                    </div>
                  </div>
                  <div>
                    <div className="text-terminal-muted text-[11px]">陆军兵力</div>
                    <div className="text-sm font-semibold text-terminal-amber mt-0.5">
                      {factionLand.length} 部 / {totalManpower.toLocaleString()} 人
                    </div>
                  </div>
                  <div>
                    <div className="text-terminal-muted text-[11px]">气象权重</div>
                    <div className="text-[11px] text-terminal-text mt-1 leading-tight">
                      {Object.entries(activeScenario.weatherWeights)
                        .filter(([, w]) => w > 0)
                        .map(([k, w]) => `${WEATHER_TABLE[k as keyof typeof WEATHER_TABLE].label} ${Math.round(w * 100)}%`)
                        .join(' · ')}
                    </div>
                  </div>
                </div>

                <div className="border-t border-terminal-border pt-2.5 space-y-1.5">
                  <div>
                    <span className="text-terminal-muted">指挥将领：</span>
                    <span className="text-terminal-text">
                      {factionGenerals.map((g) => g.name).join('、')}
                    </span>
                  </div>
                  <div>
                    <span className="text-terminal-muted">战役目标：</span>
                    <span className="text-terminal-text">{victoryRule?.description ?? '达成战略优势'}</span>
                  </div>
                  <div className="text-[11px] text-terminal-muted pt-1">
                    ※ 本阶段为【Phase 1】验收版：含标准化引擎骨架、三栏战情终端、五档时钟与昼夜/气象切换、SVG 双栖拓扑图及 0ms 即时发报延迟队列（战斗/损管/补给网于 Phase 2 接入，AI 与事件于 Phase 3 接入）。
                  </div>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 pt-1">
              <button
                id="btn-enter-theater"
                type="button"
                onClick={() => startScenario(activeScenario.id, selectedFaction)}
                className={`px-6 py-3 font-bold text-sm tracking-[0.12em] border transition-colors ${
                  selectedFaction === 'ALLIES'
                    ? 'border-terminal-naval text-terminal-bg bg-terminal-naval hover:bg-terminal-naval/90'
                    : 'border-terminal-amber text-terminal-bg bg-terminal-amber hover:bg-terminal-amber/90'
                }`}
              >
                &gt;&gt; 接入战区指挥专线 [{selectedFaction === 'ALLIES' ? '盟军' : '日军'}]
              </button>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
