import type { ScenarioConfig } from '../../types/engine';
import { guadalcanalScenario } from './guadalcanal';

/**
 * Scenario registry. Future scenarios (e.g., Ardennes, Midway) are simply registered here
 * without modifying any code under src/engine/.
 */
export const SCENARIOS: ScenarioConfig[] = [guadalcanalScenario];

export function getScenarioById(id: string): ScenarioConfig | undefined {
  return SCENARIOS.find((scenario) => scenario.id === id);
}
