// Where things are likely to be found. A survivor working through a plan ("find nails", "find a gun",
// "find food") heads for the kind of building, and the kind of place, that tends to have it.

import { ITEM_BY_ID } from '../loot/items';
import type { BuildingType } from '../world/types';

const WORKSHOP = new Set<string>(['shed', 'garageRow', 'garage', 'tractorShed', 'barn', 'warehouse', 'factory', 'fuelStation', 'cowshed']);
const MILITARY = new Set<string>(['barracks', 'tent', 'watchtower', 'hq', 'bunker', 'hangar', 'controlTower']);
const HOMES = new Set<string>(['house', 'woodHouse', 'apartment']);
const WORK_TOOLS = new Set(['axe', 'hatchet', 'handsaw', 'hammer', 'pliers', 'pipewrench', 'ducttape', 'rope']);

type Where = 'workshop' | 'arms' | 'food' | 'medical' | 'clothes' | 'pack' | 'other';

export function whereFound(id: string): Where {
  const d = ITEM_BY_ID[id];
  if (!d) return 'other';
  if (d.cat === 'part' || d.cat === 'build' || d.cat === 'fuel' || WORK_TOOLS.has(id)) return 'workshop';
  if (d.cat === 'weapon' || d.cat === 'ammo') return 'arms';
  if (d.cat === 'food' || d.cat === 'drink') return 'food';
  if (d.cat === 'medical') return 'medical';
  if (d.cat === 'clothing') return 'clothes';
  if (d.cat === 'backpack') return 'pack';
  return 'other';
}

/** How much more attractive a building is when you're looking for this item. */
export function buildingAffinity(id: string, type: BuildingType): number {
  switch (whereFound(id)) {
    case 'workshop':
      if (id === 'jerrycan' && type === 'fuelStation') return 4.5;
      if (WORKSHOP.has(type)) return 4;
      if (id === 'axe' && (type === 'huntingShack' || type === 'woodHouse')) return 2;
      return HOMES.has(type) ? 1.3 : 0.5;
    case 'arms':
      if (MILITARY.has(type)) return 4;
      if (type === 'police') return 3.5;
      if (type === 'huntingStand' || type === 'huntingShack') return 3;
      return HOMES.has(type) ? 0.8 : 0.5;
    case 'food':
      return type === 'shop' ? 3 : HOMES.has(type) ? 2.4 : type === 'school' || type === 'station' ? 1.3 : 0.4;
    case 'medical':
      return type === 'clinic' || type === 'hospital' ? 4 : type === 'police' ? 1.8 : HOMES.has(type) ? 1.2 : 0.5;
    case 'clothes':
      return type === 'shop' ? 2 : HOMES.has(type) ? 1.6 : MILITARY.has(type) ? 1.6 : 0.6;
    case 'pack':
      return MILITARY.has(type) ? 2.2 : type === 'huntingShack' ? 2 : HOMES.has(type) || type === 'shop' ? 1.4 : 0.7;
  }
  return 1;
}

/** How much more attractive a settlement is when you're looking for this item. */
export function placeAffinity(id: string, kind: string): number {
  switch (whereFound(id)) {
    case 'workshop': return kind === 'industrial' ? 3 : kind === 'farm' ? 2.6 : kind === 'village' ? 1.4 : kind === 'military' ? 0.6 : 1;
    case 'arms': return kind === 'military' || kind === 'airfield' ? 3 : kind === 'hunting' ? 2.4 : kind === 'town' || kind === 'city' ? 1.3 : 0.7;
    case 'food': return kind === 'town' || kind === 'city' ? 1.8 : kind === 'village' ? 1.6 : kind === 'farm' ? 1.1 : 0.5;
    case 'medical': return kind === 'town' || kind === 'city' ? 2.2 : kind === 'military' ? 1.4 : 0.7;
    case 'clothes': return kind === 'town' || kind === 'city' ? 1.6 : kind === 'military' ? 1.5 : 1;
    case 'pack': return kind === 'military' || kind === 'airfield' ? 2 : kind === 'hunting' ? 1.6 : 1.1;
  }
  return 1;
}

export interface PlanStep {
  text: string;
  done: boolean;
  /** items that would satisfy this step (any one will do) */
  need?: string[];
}
