// Loot zones, their colours and default spawn tables. The admin panel edits a copy of
// these tables, which is saved on the device.

import { ADMIN_KEY } from '../config';

export const ZONE_IDS = [
  'residential', 'industrial', 'military', 'medical', 'police', 'rural', 'hunting', 'coastal',
] as const;
export type ZoneId = (typeof ZONE_IDS)[number];

export interface ZoneDef {
  id: ZoneId;
  name: string;
  color: [number, number, number];
}

export const ZONES: Record<ZoneId, ZoneDef> = {
  residential: { id: 'residential', name: 'Residential', color: [240, 200, 70] },
  industrial: { id: 'industrial', name: 'Industrial', color: [240, 130, 40] },
  military: { id: 'military', name: 'Military', color: [215, 45, 45] },
  medical: { id: 'medical', name: 'Medical', color: [200, 245, 255] },
  police: { id: 'police', name: 'Police', color: [60, 110, 230] },
  rural: { id: 'rural', name: 'Rural / Farm', color: [110, 200, 80] },
  hunting: { id: 'hunting', name: 'Hunting', color: [140, 95, 50] },
  coastal: { id: 'coastal', name: 'Coastal', color: [40, 190, 180] },
};

export const zoneIndex = (z: ZoneId) => ZONE_IDS.indexOf(z);
export const zoneAt = (i: number): ZoneId => ZONE_IDS[i] ?? 'rural';

export interface ZoneTable {
  /** item id -> weight */
  items: Record<string, number>;
  /** items per building */
  min: number;
  max: number;
}

export type LootTables = Record<ZoneId, ZoneTable>;

export const DEFAULT_TABLES: LootTables = {
  residential: {
    min: 0, max: 2,
    items: {
      beans: 10, sardines: 8, pasta: 8, crackers: 8, apple: 6, tushonka: 3,
      water: 8, soda: 10, waterbottle: 5,
      rag: 8, bandage: 3, canopener: 6, kitchenknife: 6, matches: 6, flashlight: 2, battery: 4,
      hoodie: 6, raincoat: 4, schoolbag: 4, burlap: 2, tortilla: 1, map: 1, makarov: 0.3,
    },
  },
  industrial: {
    min: 0, max: 2,
    items: {
      pipewrench: 8, ducttape: 10, sewingkit: 6, hammer: 8, pliers: 8, sparkplug: 4, jerrycan: 5,
      workjacket: 6, wellies: 3, rope: 4, flashlight: 3, battery: 4, water: 3, beans: 3, crackers: 3,
      tortilla: 1, hatchet: 2,
    },
  },
  military: {
    min: 1, max: 3,
    items: {
      mre: 10, canteen: 8, akm: 3, sks: 4, svd: 1, mosin: 2, ammo762: 10, makarov: 3, ammo9: 6,
      helmet: 6, gorka: 6, platecarrier: 1.5, milpack: 3, compass: 4, binoculars: 3, radio: 2,
      bandage: 5, morphine: 2, flare: 3, flashlight: 3,
    },
  },
  medical: {
    min: 0, max: 2,
    items: {
      bandage: 12, rag: 6, disinfectant: 8, antibiotics: 6, morphine: 3, saline: 4, splint: 5,
      water: 4, crackers: 3,
    },
  },
  police: {
    min: 0, max: 2,
    items: {
      makarov: 6, shotgun: 3, ammo9: 10, ammo12: 6, policevest: 4, handcuffs: 6, radio: 4,
      flashlight: 8, battery: 5, bandage: 4, water: 3, soda: 3,
    },
  },
  rural: {
    min: 0, max: 2,
    items: {
      potato: 12, apple: 8, seeds: 6, hatchet: 4, rope: 6, burlap: 8, jerrycan: 3, wellies: 5,
      raincoat: 4, matches: 5, waterbottle: 4, beans: 3, kitchenknife: 3, sparkplug: 1, pliers: 2,
    },
  },
  hunting: {
    min: 0, max: 2,
    items: {
      mosin: 3, ammo762: 5, shotgun: 2, ammo12: 4, huntingknife: 6, camojacket: 6, huntingpack: 3,
      binoculars: 2, compass: 3, canteen: 4, matches: 5, rope: 3, flare: 2, tushonka: 4,
    },
  },
  coastal: {
    min: 0, max: 2,
    items: {
      fishingrod: 6, rope: 8, raincoat: 8, sardines: 10, flare: 4, wellies: 4, water: 6, soda: 4,
      rag: 6, burlap: 4, canopener: 3, kitchenknife: 2,
    },
  },
};

export interface AdminConfig {
  tables: LootTables;
  /** painted zone grid overrides (null = use generated) */
  zoneGrid: number[] | null;
  /** global multiplier for items per building */
  lootMultiplier: number;
  /** real minutes before an emptied building can respawn loot */
  respawnMinutes: number;
  /** infected population multiplier */
  zombieMultiplier: number;
}

export function cloneTables(t: LootTables): LootTables {
  return JSON.parse(JSON.stringify(t));
}

export function defaultAdmin(): AdminConfig {
  return { tables: cloneTables(DEFAULT_TABLES), zoneGrid: null, lootMultiplier: 1, respawnMinutes: 45, zombieMultiplier: 1 };
}

export function loadAdmin(): AdminConfig {
  try {
    const raw = localStorage.getItem(ADMIN_KEY);
    if (!raw) return defaultAdmin();
    const a = JSON.parse(raw) as Partial<AdminConfig>;
    const d = defaultAdmin();
    return {
      tables: { ...d.tables, ...(a.tables ?? {}) },
      zoneGrid: a.zoneGrid ?? null,
      lootMultiplier: a.lootMultiplier ?? 1,
      respawnMinutes: a.respawnMinutes ?? 45,
      zombieMultiplier: a.zombieMultiplier ?? 1,
    };
  } catch {
    return defaultAdmin();
  }
}

export function saveAdmin(a: AdminConfig) {
  try {
    localStorage.setItem(ADMIN_KEY, JSON.stringify(a));
  } catch {
    /* storage unavailable */
  }
}
