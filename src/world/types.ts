import type { ZoneId } from '../loot/zones';

export enum Ground {
  Sea = 0,
  Beach = 1,
  Grass = 2,
  Field = 3,
  Forest = 4,
  Rock = 5,
  Lake = 6,
  River = 7,
  Marsh = 8,
  Yard = 9,
  Concrete = 10,
}

export enum Tree {
  None = 0,
  Birch = 1,
  Pine = 2,
  Spruce = 3,
  Oak = 4,
  Bush = 5,
}

export type BuildingType =
  | 'house' | 'woodHouse' | 'apartment' | 'shop' | 'police' | 'clinic' | 'church'
  | 'shed' | 'barn' | 'silo' | 'tractorShed'
  | 'warehouse' | 'factory' | 'garage'
  | 'barracks' | 'tent' | 'watchtower' | 'hq'
  | 'huntingStand' | 'huntingShack'
  | 'fuelStation' | 'cowshed' | 'garageRow' | 'station'
  | 'hospital' | 'school' | 'hangar' | 'controlTower' | 'radioMast' | 'bunker' | 'castleKeep' | 'castleTower' | 'ship' | 'busStop';

export type RoofKind = 'gable' | 'flat' | 'shed' | 'tent' | 'dome' | 'none';

export interface LootItem {
  id: string;
  /** 0..1 condition */
  cond: number;
}

export interface Building {
  id: number;
  type: BuildingType;
  /** centre (metres), footprint size (metres) along local axes, rotation (radians) */
  x: number;
  y: number;
  w: number;
  d: number;
  rot: number;
  /** wall height (metres) */
  h: number;
  roof: RoofKind;
  /** palette variant */
  style: number;
  /** tile bounding box */
  tx: number;
  ty: number;
  tw: number;
  th: number;
  settlement: number; // index or -1
  zone: ZoneId;
  tier: number;
  loot: LootItem[];
  /** game time (s) of last time someone searched it; -1 never */
  lastSearched: number;
  /** true if a door was left open (a clue) */
  doorOpen: boolean;
  lootSpawnedAt: number;
}

export type PoiKind = 'waterPump' | 'well' | 'fuelPump';

export interface Poi {
  id: number;
  kind: PoiKind;
  x: number; // metres
  y: number;
}

export type SettlementKind = 'city' | 'town' | 'village' | 'industrial' | 'military' | 'airfield' | 'farm' | 'hunting' | 'castle' | 'radio' | 'wreck';

export interface Settlement {
  name: string;
  kind: SettlementKind;
  x: number; // metres
  y: number;
  r: number; // metres
}

export interface Road {
  kind: 'main' | 'dirt' | 'street';
  pts: { x: number; y: number }[]; // metres
}

export type Crop = 'wheat' | 'barley' | 'green' | 'ploughed' | 'fallow' | 'hay' | 'potato' | 'meadow';

export interface Field {
  crop: Crop;
  angle: number;
  tone: number;
}

/** Rotated rectangle painted on the ground (gardens, yards, compounds). */
export interface GroundPatch {
  kind: 'garden' | 'concrete' | 'yard' | 'dirt' | 'helipad' | 'platform';
  x: number;
  y: number;
  w: number;
  d: number;
  rot: number;
}

export type PropKind =
  | 'container' | 'tank' | 'crates' | 'pallets' | 'wreckCar' | 'wreckTruck' | 'sandbags' | 'barrels'
  | 'blocks' | 'pipes' | 'wagon' | 'hay' | 'tractor' | 'crane' | 'pole' | 'woodpile' | 'bench';

/** Decorative scenery (no loot yet). */
export interface Prop {
  kind: PropKind;
  x: number;
  y: number;
  rot: number;
  style: number;
}

export interface WorldData {
  seed: number;
  height: Float32Array;
  ground: Uint8Array;
  tree: Uint8Array;
  road: Uint8Array; // 0 none, 1 road, 2 bridge
  bmap: Uint16Array; // building id + 1
  zones: Uint8Array; // ZONE_GRID^2 zone index
  zonesDefault: Uint8Array;
  buildings: Building[];
  pois: Poi[];
  settlements: Settlement[];
  roads: Road[];
  fences: { x1: number; y1: number; x2: number; y2: number; kind?: 'chain' | 'stone' | 'picket' }[];
  /** per tile field index + 1 (0 = not a field) */
  fieldMap: Uint16Array;
  fields: Field[];
  patches: GroundPatch[];
  props: Prop[];
  rails: { pts: { x: number; y: number }[] }[];
}
