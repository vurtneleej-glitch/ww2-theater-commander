import type { GameSpeed, WeatherType } from '../types/engine';

/**
 * Standardized simulation clock utilities (PRD Section 2.1).
 * 1 Tick = 15 game minutes.
 * Default 1x speed = 2.5 seconds per tick (10 seconds per game hour).
 */
export const MINUTES_PER_TICK = 15;
export const TICKS_PER_HOUR = 4;
export const TICKS_PER_DAY = 96;

export const SPEED_INTERVAL_MS: Record<GameSpeed, number | null> = {
  0: null,
  0.5: 5000,
  1: 2500,
  2: 1250,
  4: 625,
};

export const SPEED_OPTIONS: GameSpeed[] = [0, 0.5, 1, 2, 4];

export function getGameDate(startDateISO: string, tick: number): Date {
  const startMs = Date.parse(startDateISO);
  return new Date(startMs + tick * MINUTES_PER_TICK * 60 * 1000);
}

export function formatMilitaryDateTime(startDateISO: string, tick: number): string {
  const d = getGameDate(startDateISO, tick);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const min = String(d.getUTCMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${min}`;
}

export function formatMilitaryTime(startDateISO: string, tick: number): string {
  const d = getGameDate(startDateISO, tick);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const min = String(d.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${min}`;
}

/**
 * Dual day/night window rule (PRD Section 2.1):
 * Day:   06:00 - 17:59
 * Night: 18:00 - 05:59
 */
export function isDaytime(startDateISO: string, tick: number): boolean {
  const hour = getGameDate(startDateISO, tick).getUTCHours();
  return hour >= 6 && hour < 18;
}

export function getCampaignDay(tick: number): number {
  return Math.floor(tick / TICKS_PER_DAY) + 1;
}

/**
 * Rolls next weather strictly from the active scenario's weatherWeights table.
 */
export function rollWeather(weatherWeights: Record<WeatherType, number>): WeatherType {
  const entries = (Object.entries(weatherWeights) as [WeatherType, number][]).filter(
    ([, weight]) => weight > 0
  );
  const total = entries.reduce((sum, [, weight]) => sum + weight, 0);
  if (total <= 0) return 'CLEAR';

  let cursor = Math.random() * total;
  for (const [weather, weight] of entries) {
    cursor -= weight;
    if (cursor <= 0) return weather;
  }
  return entries[0][0];
}
