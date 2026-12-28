import { useState } from 'react';
import { WEATHER_TABLE } from '../data/terrainTable';
import {
  formatMilitaryDateTime,
  getCampaignDay,
  isDaytime,
  SPEED_OPTIONS,
} from '../engine/clock';
import { useGameStore } from '../store/useGameStore';
import type { AutoPauseSettings } from '../types/engine';

const AUTO_PAUSE_LABELS: { key: keyof AutoPauseSettings; label: string; level: string }[] = [
  { key: 'firstContact', label: '首次接触敌军主力 (FIRST_CONTACT)', level: '特急' },
  { key: 'keyNodeUnderAttack', label: '关键设施遭袭 (KEY_NODE_UNDER_ATTACK)', level: '特急' },
  { key: 'lowSupply', label: '补给跌破 20% (LOW_SUPPLY)', level: '警告' },
  { key: 'hqDirective', label: '统帅部限时电报 (HQ_DIRECTIVE)', level: '特急' },
];

export function TopCommandBar() {
  const scenario = useGameStore((s) => s.scenario);
  const playerFaction = useGameStore((s) => s.playerFaction);
  const tick = useGameStore((s) => s.tick);
  const speed = useGameStore((s) => s.speed);
  const ironmanMode = useGameStore((s) => s.ironmanMode);
  const weather = useGameStore((s) => s.weather);
  const commandAuthority = useGameStore((s) => s.commandAuthority);
  const autoPause = useGameStore((s) => s.autoPause);
  const lastAutoPause = useGameStore((s) => s.lastAutoPause);
  const pendingOrdersCount = useGameStore((s) => s.pendingOrders.length);

  const setSpeed = useGameStore((s) => s.setSpeed);
  const togglePause = useGameStore((s) => s.togglePause);
  const toggleIronman = useGameStore((s) => s.toggleIronman);
  const cycleWeatherManual = useGameStore((s) => s.cycleWeatherManual);
  const toggleDayNightManual = useGameStore((s) => s.toggleDayNightManual);
  const toggleAutoPause = useGameStore((s) => s.toggleAutoPause);
  const dismissAutoPause = useGameStore((s) => s.dismissAutoPause);
  const returnToSelector = useGameStore((s) => s.returnToSelector);
  const resetScenario = useGameStore((s) => s.resetScenario);

  const [showSettings, setShowSettings] = useState(false);

  if (!scenario) return null;

  const dateTimeStr = formatMilitaryDateTime(scenario.startDateISO, tick);
  const dayNum = getCampaignDay(tick);
  const isDay = isDaytime(scenario.startDateISO, tick);
  const weatherMod = WEATHER_TABLE[weather];

  return (
    <header className="relative h-12 shrink-0 bg-terminal-panel border-b border-terminal-border px-3 flex items-center justify-between gap-2 text-xs select-none z-20">
      {/* Left: Scenario Title & Faction Badge */}
      <div className="flex items-center gap-2.5 min-w-0">
        <button
          id="btn-back-selector"
          type="button"
          onClick={returnToSelector}
          className="px-2 py-1 border border-terminal-border hover:border-terminal-amber text-terminal-muted hover:text-terminal-amber transition-colors text-[11px] shrink-0"
          title="返回剧本与阵营选择"
        >
          ◀ 剧本
        </button>

        <div className="truncate font-bold text-terminal-text tracking-[0.04em]">
          {scenario.title}
        </div>

        <span
          className={`px-1.5 py-0.5 text-[10px] font-bold border shrink-0 ${
            playerFaction === 'ALLIES'
              ? 'border-terminal-naval text-terminal-naval bg-terminal-naval/10'
              : 'border-terminal-alert text-terminal-alert bg-terminal-alert/10'
          }`}
        >
          {playerFaction === 'ALLIES' ? '盟军 ALLIES' : '日军 AXIS'}
        </span>
      </div>

      {/* Center: Military Clock, Day/Night & Weather Switchers, 5-Speed Controls */}
      <div className="flex items-center gap-2 shrink-0">
        {/* Clock readout */}
        <div className="px-2.5 py-1 bg-terminal-bg border border-terminal-border flex items-center gap-2 tabular-nums">
          <span className="font-bold text-terminal-amber">{dateTimeStr}</span>
          <span className="text-[10px] text-terminal-muted">
            D{dayNum}/{scenario.durationDays}
          </span>
        </div>

        {/* Day / Night toggle button */}
        <button
          id="btn-toggle-day-night"
          type="button"
          onClick={toggleDayNightManual}
          title="点击切换昼夜窗口（+12小时预览：昼间 06:00–18:00 / 夜间 18:00–06:00）"
          className={`px-2 py-1 border text-[11px] font-medium transition-colors ${
            isDay
              ? 'border-terminal-amber/70 text-terminal-amber bg-terminal-amber/10 hover:bg-terminal-amber/20'
              : 'border-terminal-naval/70 text-terminal-naval bg-terminal-naval/10 hover:bg-terminal-naval/20'
          }`}
        >
          {isDay ? '昼 DAY' : '夜 NGT'}
        </button>

        {/* Weather cycle button */}
        <button
          id="btn-cycle-weather"
          type="button"
          onClick={cycleWeatherManual}
          title="点击切换战区气象（实时影响航空倍率、机动与发报延迟）"
          className={`px-2 py-1 border text-[11px] transition-colors ${
            weather === 'STORM'
              ? 'border-terminal-alert text-terminal-alert bg-terminal-alert/10'
              : weather === 'CLEAR'
                ? 'border-terminal-border text-terminal-text hover:border-terminal-borderStrong'
                : 'border-terminal-amber/70 text-terminal-amber bg-terminal-amber/10'
          }`}
        >
          {weatherMod.label} [{weatherMod.shortTag}]
        </button>

        {/* 5-Speed Controls */}
        <div className="flex items-center border border-terminal-border bg-terminal-bg">
          {SPEED_OPTIONS.map((opt) => {
            const active = speed === opt;
            const label = opt === 0 ? '暂停' : `${opt}x`;
            return (
              <button
                key={opt}
                id={`btn-speed-${String(opt).replace('.', '_')}`}
                type="button"
                disabled={ironmanMode && opt !== 1}
                onClick={() => setSpeed(opt)}
                title={
                  opt === 0
                    ? '暂停（快捷键 Space）'
                    : opt === 1
                      ? '1x 默认速度：2.5秒/Tick（10秒/游戏小时）'
                      : `${opt}x 速度`
                }
                className={`px-2 py-1 text-[11px] tabular-nums transition-colors border-r last:border-r-0 border-terminal-border ${
                  active
                    ? opt === 0
                      ? 'bg-terminal-alert text-terminal-bg font-bold'
                      : 'bg-terminal-amber text-terminal-bg font-bold'
                    : 'text-terminal-muted hover:text-terminal-text hover:bg-terminal-panelAlt disabled:opacity-35 disabled:cursor-not-allowed'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>

        <button
          id="btn-ironman"
          type="button"
          onClick={toggleIronman}
          title="铁人指挥室模式：禁用暂停并锁定 1x 推进"
          className={`px-2 py-1 border text-[10px] transition-colors ${
            ironmanMode
              ? 'border-terminal-alert text-terminal-alert bg-terminal-alert/15 font-bold'
              : 'border-terminal-border text-terminal-muted hover:text-terminal-text'
          }`}
        >
          铁人
        </button>
      </div>

      {/* Right: Authority, Active Transmissions, Auto-Pause & Reset */}
      <div className="flex items-center gap-2.5 shrink-0">
        {pendingOrdersCount > 0 && (
          <div className="px-2 py-0.5 border border-terminal-amber/80 bg-terminal-amber/10 text-terminal-amber text-[10px] radio-pulse tabular-nums">
            发报 {pendingOrdersCount}
          </div>
        )}

        {/* Command Authority bar */}
        <div className="hidden xl:flex items-center gap-2">
          <span className="text-[11px] text-terminal-muted">威望</span>
          <div className="w-20 h-2.5 bg-terminal-bg border border-terminal-border overflow-hidden">
            <div
              className="h-full transition-all duration-300"
              style={{
                width: `${commandAuthority}%`,
                backgroundColor: commandAuthority <= 25 ? '#EF5350' : '#E5A93C',
              }}
            />
          </div>
          <span className="text-[11px] tabular-nums text-terminal-text w-6 text-right">
            {commandAuthority}
          </span>
        </div>

        <button
          id="btn-auto-pause-menu"
          type="button"
          onClick={() => setShowSettings((prev) => !prev)}
          className={`px-2 py-1 border text-[11px] transition-colors ${
            showSettings
              ? 'border-terminal-amber text-terminal-amber bg-terminal-panelAlt'
              : 'border-terminal-border text-terminal-muted hover:text-terminal-text'
          }`}
        >
          自动暂停
        </button>

        <button
          id="btn-reset-scenario"
          type="button"
          onClick={resetScenario}
          title="重置当前剧本到起始时刻"
          className="px-2 py-1 border border-terminal-border text-terminal-muted hover:border-terminal-alert hover:text-terminal-alert text-[11px] transition-colors"
        >
          重置
        </button>
      </div>

      {/* Auto-Pause Alert Banner */}
      {lastAutoPause && (
        <div
          id="auto-pause-banner"
          className="absolute left-1/2 -translate-x-1/2 top-12 z-40 mt-1.5 px-3 py-2 border border-terminal-alert bg-terminal-bg/95 shadow-2xl flex items-center gap-3 max-w-[680px]"
        >
          <span className="px-1.5 py-0.5 text-[10px] font-bold bg-terminal-alert text-terminal-bg shrink-0">
            {lastAutoPause.type}
          </span>
          <div className="min-w-0 text-[11px]">
            <div className="font-bold text-terminal-alert truncate">{lastAutoPause.title}</div>
            <div className="text-terminal-text/90 text-[10px] truncate">{lastAutoPause.detail}</div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={togglePause}
              className="px-2 py-1 border border-terminal-amber text-terminal-amber hover:bg-terminal-amber hover:text-terminal-bg text-[10px] font-bold"
            >
              继续推进
            </button>
            <button
              type="button"
              onClick={dismissAutoPause}
              className="px-1.5 py-1 border border-terminal-border text-terminal-muted hover:text-terminal-text text-[10px]"
            >
              关闭
            </button>
          </div>
        </div>
      )}

      {/* Auto-Pause Dropdown */}
      {showSettings && (
        <div className="absolute right-3 top-12 w-80 bg-terminal-panel border border-terminal-borderStrong p-3 shadow-2xl z-50">
          <div className="flex items-center justify-between border-b border-terminal-border pb-2 mb-2">
            <span className="text-xs font-bold text-terminal-amber">通用自动暂停规则</span>
            <button
              type="button"
              onClick={() => setShowSettings(false)}
              className="text-terminal-muted hover:text-terminal-text text-xs"
            >
              [×]
            </button>
          </div>
          <div className="space-y-2">
            {AUTO_PAUSE_LABELS.map((item) => (
              <label
                key={item.key}
                className="flex items-start justify-between gap-2 text-[11px] cursor-pointer hover:bg-terminal-bg/40 p-1"
              >
                <span className="flex items-start gap-2">
                  <input
                    type="checkbox"
                    checked={autoPause[item.key]}
                    onChange={() => toggleAutoPause(item.key)}
                    className="mt-0.5 accent-amber-500"
                  />
                  <span className="text-terminal-text">{item.label}</span>
                </span>
                <span
                  className={`text-[10px] shrink-0 ${
                    item.level === '特急' ? 'text-terminal-alert' : 'text-terminal-amber'
                  }`}
                >
                  {item.level}
                </span>
              </label>
            ))}
          </div>
          <div className="mt-2 pt-2 border-t border-terminal-border text-[10px] text-terminal-muted">
            ※ 已接入实时引擎事件触发器并保存偏好至 localStorage（铁人模式下仅告警不暂停）。
          </div>
        </div>
      )}
    </header>
  );
}
