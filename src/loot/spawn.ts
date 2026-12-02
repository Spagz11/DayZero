import { MAP_TILES, ZONE_CELL, ZONE_GRID } from '../config';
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
  const jx = b.tx + b.tw / 2 + rng.range(-ZONE_CELL, ZONE_CELL);
  const jy = b.ty + b.th / 2 + rng.range(-ZONE_CELL, ZONE_CELL);
  return zoneGridAt(world, jx, jy);
}

export function spawnLoot(world: WorldData, b: Building, admin: AdminConfig, rng: Rng, gameTime: number) {
  b.zone = buildingZone(world, b, rng);
  b.tier = tierAt(b.tx, b.ty);
  const table = admin.tables[b.zone];
  b.loot = [];
  b.lootSpawnedAt = gameTime;
  if (!table) return;
  const sizeMul = b.type === 'huntingStand' || b.type === 'tent' || b.type === 'watchtower' ? 0.5
    : b.type === 'apartment' || b.type === 'warehouse' || b.type === 'factory' || b.type === 'hq' ? 1.6 : 1;
  const n = Math.round(rng.range(table.min, table.max + 0.99) * admin.lootMultiplier * sizeMul * (0.7 + 0.3 * b.tier));
  const entries = Object.entries(table.items)
    .filter(([id, w]) => ITEM_BY_ID[id] && w > 0)
    .map(([id, w]) => ({ v: id, w: w * Math.pow(b.tier, ITEM_BY_ID[id].rarity) }));
  for (let i = 0; i < n; i++) {
    const id = rng.weighted(entries);
    if (id) b.loot.push({ id, cond: clamp(rng.range(0.3, 1.05), 0.2, 1) });
  }
}

export function spawnAllLoot(world: WorldData, admin: AdminConfig, seed: number, gameTime: number) {
  const rng = new Rng(seed ^ 0x51f0);
  for (const b of world.buildings) spawnLoot(world, b, admin, rng, gameTime);
}
