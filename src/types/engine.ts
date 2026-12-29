export type Faction = 'ALLIES' | 'AXIS';
export type NodeController = Faction | 'CONTESTED' | 'NEUTRAL';
export type Domain = 'LAND' | 'NAVAL' | 'AIR';
export type NodeType = 'SEA' | 'PORT' | 'BEACHHEAD' | 'LAND' | 'LAND_BASE';
export type TerrainType =
  | 'PLAIN'
  | 'FOREST'
  | 'URBAN'
  | 'MOUNTAIN'
  | 'JUNGLE'
  | 'SEA'
  | 'STRAIT';
export type WeatherType = 'CLEAR' | 'RAIN_MUD' | 'STORM' | 'FOG' | 'FREEZE';
export type GameSpeed = 0 | 0.5 | 1 | 2 | 4;

export type GeneralTrait =
  | 'NIGHT_FIGHTER'
  | 'CARRIER_ACE'
  | 'IRON_DEFENSE'
  | 'CAUTIOUS'
  | 'RECKLESS';

export type ShipClass = 'CV' | 'BB' | 'CA' | 'DD' | 'AP';

export type NavalMission =
  | 'IDLE'
  | 'MOVE'
  | 'PATROL'
  | 'BOMBARD'
  | 'LOAD'
  | 'UNLOAD'
  | 'AIR_STRIKE'
  | 'RETREAT';

export type LandPosture = 'DEFEND' | 'ATTACK' | 'PROBE' | 'REST' | 'RETREAT';

export type TelegraphCategory = 'URGENT' | 'NAVAL' | 'LAND' | 'LOGISTICS' | 'HQ';

export interface NodeFacilities {
  airbase?: {
    name: string;
    integrity: number; // 0-100, >=40 operable
    aviationFuel: number; // 0-100
    airRange: number; // strike & recon radius in hops
    squadronPower: number; // base air power
  };
  fortificationLevel?: number; // 0-3
  portCapacity?: number; // max supply loaded/unloaded per hour
}

export interface MapNode {
  id: string;
  name: string;
  type: NodeType;
  terrain: TerrainType;
  x: number; // 0-100 relative coordinate
  y: number; // 0-100 relative coordinate
  q?: number;
  r?: number;
  shortLabel?: string;
  isMajorNode?: boolean;
  neighbors: string[];
  controller: NodeController;
  supplyPool: number;
  isVictoryPoint?: boolean;
  facilities?: NodeFacilities;
}

export interface General {
  id: string;
  name: string;
  faction: Faction;
  branch: 'NAVY' | 'ARMY';
  command: number;
  aggression: number;
  defense: number;
  discipline: number;
  trait: GeneralTrait;
}

export interface ShipUnit {
  id: string;
  name: string;
  shipClass: ShipClass;
  hull: number;
  fire: number;
  flooding: number;
  maxSpeed: number;
  currentSpeed: number;
  firepower: number;
  aaRating: number;
  airPower?: number;
  cargoCapacity?: number;
  ammo: number;
  fuel: number;
  sunk: boolean;
}

export interface NavalTaskForce {
  id: string;
  name: string;
  faction: Faction;
  nodeId: string;
  targetNodeId?: string;
  movePath?: string[];
  travelProgress: number; // 0-100 along edge
  mission: NavalMission;
  generalId: string;
  ships: ShipUnit[];
  intelLevel: 0 | 1 | 2 | 3;
  // Phase 2 runtime state (optional so ScenarioConfig stays minimal)
  cargoLoaded?: number;
  bombardTicksRemaining?: number;
  bombardTargetNodeId?: string;
  strikeTargetNodeId?: string;
  inCombat?: boolean;
  detachedFromId?: string;
}

export interface LandUnit {
  id: string;
  name: string;
  faction: Faction;
  nodeId: string;
  targetNodeId?: string;
  movePath?: string[];
  travelProgress: number; // 0-100 along edge
  posture: LandPosture;
  manpower: number;
  maxManpower: number;
  organization: number;
  supply: number;
  entrenchment: number;
  fatigue: number;
  generalId: string;
  intelLevel: 0 | 1 | 2 | 3;
  // Phase 2 runtime state (optional so ScenarioConfig stays minimal)
  supplied?: boolean;
  supplySourceNodeId?: string;
}

export interface PendingOrder {
  id: string;
  unitId: string;
  unitType: 'NAVY' | 'ARMY';
  orderType: string;
  targetNodeId?: string;
  issuedAtTick: number;
  executeAtTick: number;
  summaryText: string; // immediate UI display for radio transmission
}

export interface VictoryRule {
  faction: Faction;
  type: 'HOLD_NODES' | 'SURVIVE_DAYS' | 'DESTROY_SHIPS';
  targetNodeIds?: string[];
  requiredDays?: number;
  description: string;
}

export interface ScenarioEvent {
  id: string;
  triggerTick?: number;
  condition?: 'NODE_LOST' | 'SHIP_SUNK' | 'LOW_SUPPLY';
  targetId?: string;
  faction: Faction;
  title: string;
  telegraphText: string;
  choices: {
    label: string;
    authorityDelta: number;
    supplyDelta?: number;
    effectNote: string;
  }[];
}

export interface ScenarioConfig {
  id: string;
  title: string;
  subtitle: string;
  startDateISO: string;
  durationDays: number;
  enabledDomains: Domain[]; // e.g. ['LAND', 'NAVAL', 'AIR'] or ['LAND', 'AIR']
  weatherWeights: Record<WeatherType, number>;
  nodes: MapNode[];
  generals: General[];
  navalForces: NavalTaskForce[];
  landUnits: LandUnit[];
  victoryRules: VictoryRule[];
  events: ScenarioEvent[];
}

export interface TelegraphMessage {
  id: string;
  tick: number;
  timestamp: string;
  category: TelegraphCategory;
  tag: string;
  text: string;
  priority: 'NORMAL' | 'AMBER' | 'URGENT';
}

export interface AutoPauseSettings {
  firstContact: boolean;
  keyNodeUnderAttack: boolean;
  lowSupply: boolean;
  hqDirective: boolean;
}

export interface TerrainModifier {
  terrain: TerrainType;
  label: string;
  branch: 'ARMY' | 'NAVY';
  moveSpeedMultiplier: number;
  defenseBonus: number; // e.g. 0.25 = +25%
  fatiguePer6Hours: number;
  description: string;
}

export interface WeatherModifier {
  weather: WeatherType;
  label: string;
  shortTag: string;
  airSortieMultiplier: number;
  landMoveMultiplier: number;
  reconClarityDelta: number;
  extraFatiguePer6Hours: number;
  radioDelayMultiplier: number;
}

export type AutoPauseEventType =
  | 'FIRST_CONTACT'
  | 'KEY_NODE_UNDER_ATTACK'
  | 'LOW_SUPPLY'
  | 'HQ_DIRECTIVE';

export interface AutoPauseTrigger {
  type: AutoPauseEventType;
  title: string;
  detail: string;
  nodeId?: string;
  unitId?: string;
}

export interface SimLogEntry {
  category: TelegraphCategory;
  tag: string;
  text: string;
  priority: TelegraphMessage['priority'];
}
