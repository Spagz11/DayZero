import { MAP_TILES, TILE, ZONE_CELL, ZONE_GRID } from '../config';
import { Rng, clamp } from '../rng';
import type { Building, BuildingType, WorldData } from '../world/types';
import { ITEM_BY_ID } from './items';
import { AdminConfig, ZoneId, zoneAt } from './zones';

/** Building types whose loot zone is fixed regardless of the painted zone map. */
const FIXED_ZONE: Partial<Record<BuildingType, ZoneId>> = {
  police: 'police',
  clinic: 'medical',
  barracks: 'military',
  tent: 'military',
  watchtower: 'military',
  hq: 'military',
  huntingStand: 'hunting',
  huntingShack: 'hunting',
  hospital: 'medical',
  hangar: 'military',
  controlTower: 'military',
  bunker: 'military',
  ship: 'coastal',
};

/** Loot tier: coast (south/east) is poor, north-west is rich. ~0.6 .. 1.8 */
export function tierAt(tx: number, ty: number) {
  const d = Math.hypot(tx, ty) / (Math.SQRT2 * MAP_TILES);
  return clamp(1.8 - 1.2 * d, 0.6, 1.8);
}

export function zoneGridAt(world: WorldData, tx: number, ty: number): ZoneId {
  const cx = clamp(Math.floor(tx / ZONE_CELL), 0, ZONE_GRID - 1);
  const cy = clamp(Math.floor(ty / ZONE_CELL), 0, ZONE_GRID - 1);
  return zoneAt(world.zones[cy * ZONE_GRID + cx]);
}

/** Pick the zone a building draws loot from. Near zone borders it may draw from a neighbour (blending). */
export function buildingZone(world: WorldData, b: Building, rng: Rng): ZoneId {
  const fixed = FIXED_ZONE[b.type];
  if (fixed) return fixed;
  const jx = b.x / TILE + rng.range(-ZONE_CELL * 0.6, ZONE_CELL * 0.6);
  const jy = b.y / TILE + rng.range(-ZONE_CELL * 0.6, ZONE_CELL * 0.6);
  return zoneGridAt(world, jx, jy);
}

export function spawnLoot(world: WorldData, b: Building, admin: AdminConfig, rng: Rng, gameTime: number) {
  b.zone = buildingZone(world, b, rng);
  b.tier = tierAt(b.tx, b.ty);
  const table = admin.tables[b.zone];
  b.loot = [];
  b.lootSpawnedAt = gameTime;
  if (!table) return;
  const sizeMul = b.type === 'radioMast' || b.type === 'busStop' ? 0 : b.type === 'huntingStand' || b.type === 'tent' || b.type === 'watchtower' || b.type === 'castleTower' ? 0.5
    : b.type === 'apartment' || b.type === 'warehouse' || b.type === 'factory' || b.type === 'hq' || b.type === 'hangar' ? 1.6 : b.type === 'hospital' || b.type === 'ship' || b.type === 'bunker' ? 2.4 : 1;
  // most ordinary buildings have been picked over already: many are empty
  const fixed = FIXED_ZONE[b.type];
  if (rng.chance(fixed ? 0.25 : 0.45)) return;
  const n = Math.floor(rng.range(table.min, table.max + 0.99) * admin.lootMultiplier * sizeMul * (0.75 + 0.25 * b.tier));
  const entries = Object.entries(table.items)
    .filter(([id, w]) => ITEM_BY_ID[id] && w > 0)
    .map(([id, w]) => ({ v: id, w: w * Math.pow(b.tier, ITEM_BY_ID[id].rarity) }));
  for (let i = 0; i < n; i++) {
    const id = rng.weighted(entries);
    if (id) b.loot.push({ id, cond: clamp(rng.range(0.3, 1.05), 0.2, 1) });
  }
  // sheds, garages and barns are where the car parts, tools and building supplies are
  // sheds, garages and barns: tools, car parts and building supplies (up to two rolls)
  const shop = WORKSHOP_CHANCE[b.type];
  if (shop) for (let k = 0; k < 2; k++) {
    if (!rng.chance(shop * admin.lootMultiplier * (k ? 0.5 : 1))) break;
    const id = rng.weighted(WORKSHOP);
    if (id) b.loot.push({ id, cond: id === 'jerrycan' ? rng.range(0, 0.4) : clamp(rng.range(0.3, 1.05), 0.2, 1) });
  }
  // the odd toolbox under the stairs of an ordinary house
  if (TOOLBOX_CHANCE[b.type] && rng.chance(TOOLBOX_CHANCE[b.type]! * admin.lootMultiplier)) {
    const id = rng.weighted(TOOLBOX);
    if (id) b.loot.push({ id, cond: clamp(rng.range(0.3, 1.05), 0.2, 1) });
  }
}

const WORKSHOP_CHANCE: Partial<Record<BuildingType, number>> = {
  shed: 0.55, garageRow: 0.8, garage: 0.85, tractorShed: 0.8, barn: 0.65, warehouse: 0.65, factory: 0.6, fuelStation: 0.75, cowshed: 0.45,
};
const WORKSHOP = Object.entries({
  sparkplug: 8, carbattery: 5.5, radiator: 7, jerrycan: 6, nails: 12, wire: 5, hammer: 4, hatchet: 4, axe: 3.5, handsaw: 5.5,
  pliers: 3, ducttape: 3, codelock: 1.5, planks: 4, rope: 2,
}).map(([v, w]) => ({ v, w }));
const TOOLBOX_CHANCE: Partial<Record<BuildingType, number>> = { house: 0.08, woodHouse: 0.1, huntingShack: 0.15 };
const TOOLBOX = Object.entries({ hammer: 4, handsaw: 3, hatchet: 2.5, nails: 5, wire: 2, sparkplug: 1.5, pliers: 2 }).map(([v, w]) => ({ v, w }));

export function spawnAllLoot(world: WorldData, admin: AdminConfig, seed: number, gameTime: number) {
  const rng = new Rng(seed ^ 0x51f0);
  for (const b of world.buildings) spawnLoot(world, b, admin, rng, gameTime);
}
