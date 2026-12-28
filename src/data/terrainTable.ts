import type {
  GeneralTrait,
  TerrainModifier,
  TerrainType,
  WeatherModifier,
  WeatherType,
} from '../types/engine';

/**
 * Standardized terrain modifier table (PRD Section 3.1).
 * The engine reads modifiers purely by TerrainType enum with zero campaign hardcoding.
 */
export const TERRAIN_TABLE: Record<TerrainType, TerrainModifier> = {
  PLAIN: {
    terrain: 'PLAIN',
    label: '平原',
    branch: 'ARMY',
    moveSpeedMultiplier: 1.0,
    defenseBonus: 0,
    fatiguePer6Hours: 1,
    description: '开阔地形，机动顺畅，易于展开机械化与机场设施。',
  },
  FOREST: {
    terrain: 'FOREST',
    label: '森林',
    branch: 'ARMY',
    moveSpeedMultiplier: 0.75,
    defenseBonus: 0.25,
    fatiguePer6Hours: 2,
    description: '林木茂密，行军受阻，有利于防线隐蔽。',
  },
  URBAN: {
    terrain: 'URBAN',
    label: '城镇',
    branch: 'ARMY',
    moveSpeedMultiplier: 0.8,
    defenseBonus: 0.45,
    fatiguePer6Hours: 2,
    description: '街区工事错综复杂，进攻代价高昂。',
  },
  MOUNTAIN: {
    terrain: 'MOUNTAIN',
    label: '山地',
    branch: 'ARMY',
    moveSpeedMultiplier: 0.55,
    defenseBonus: 0.5,
    fatiguePer6Hours: 4,
    description: '高地险峻，易守难攻，持续作战体能消耗巨大。',
  },
  JUNGLE: {
    terrain: 'JUNGLE',
    label: '丛林',
    branch: 'ARMY',
    moveSpeedMultiplier: 0.5,
    defenseBonus: 0.35,
    fatiguePer6Hours: 5,
    description: '热带雨林湿热泥泞，严重拖慢行军并加剧非战斗损耗。',
  },
  SEA: {
    terrain: 'SEA',
    label: '海域',
    branch: 'NAVY',
    moveSpeedMultiplier: 1.0,
    defenseBonus: 0,
    fatiguePer6Hours: 0,
    description: '开阔大洋与外海机动区，适合舰队展开与航空作业。',
  },
  STRAIT: {
    terrain: 'STRAIT',
    label: '海峡',
    branch: 'NAVY',
    moveSpeedMultiplier: 0.85,
    defenseBonus: 0,
    fatiguePer6Hours: 0,
    description: '狭窄水道，机动受限，夜间极易触发近距遭遇战。',
  },
};

/**
 * Standardized weather modifier table (PRD Section 3.2).
 */
export const WEATHER_TABLE: Record<WeatherType, WeatherModifier> = {
  CLEAR: {
    weather: 'CLEAR',
    label: '晴朗',
    shortTag: 'CLR',
    airSortieMultiplier: 1.0,
    landMoveMultiplier: 1.0,
    reconClarityDelta: 0,
    extraFatiguePer6Hours: 0,
    radioDelayMultiplier: 1.0,
  },
  RAIN_MUD: {
    weather: 'RAIN_MUD',
    label: '降雨/泥泞',
    shortTag: 'RNM',
    airSortieMultiplier: 0.4,
    landMoveMultiplier: 0.65,
    reconClarityDelta: -1,
    extraFatiguePer6Hours: 2,
    radioDelayMultiplier: 1.15,
  },
  STORM: {
    weather: 'STORM',
    label: '风暴',
    shortTag: 'STM',
    airSortieMultiplier: 0.0,
    landMoveMultiplier: 0.5,
    reconClarityDelta: -2,
    extraFatiguePer6Hours: 4,
    radioDelayMultiplier: 1.35,
  },
  FOG: {
    weather: 'FOG',
    label: '大雾',
    shortTag: 'FOG',
    airSortieMultiplier: 0.2,
    landMoveMultiplier: 0.85,
    reconClarityDelta: -2,
    extraFatiguePer6Hours: 0,
    radioDelayMultiplier: 1.1,
  },
  FREEZE: {
    weather: 'FREEZE',
    label: '严寒',
    shortTag: 'FRZ',
    airSortieMultiplier: 0.7,
    landMoveMultiplier: 0.75,
    reconClarityDelta: 0,
    extraFatiguePer6Hours: 5,
    radioDelayMultiplier: 1.05,
  },
};

export const TRAIT_LABELS: Record<GeneralTrait, string> = {
  NIGHT_FIGHTER: '夜战专家',
  CARRIER_ACE: '航母王牌',
  IRON_DEFENSE: '铁壁防御',
  CAUTIOUS: '谨慎稳重',
  RECKLESS: '鲁莽急躁',
};

export const NODE_TYPE_LABELS: Record<string, string> = {
  SEA: '海域',
  PORT: '港口',
  BEACHHEAD: '滩头',
  LAND: '陆地',
  LAND_BASE: '后方基地',
};
