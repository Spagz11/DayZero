// Vehicles. A handful of old Soviet-era cars sit around the oblast. Most won't start: a spark plug,
// a battery or the radiator is missing, the tank is dry, the radiator has no water. Survivors who
// find one scavenge the parts, fill it up and drive. Engines are loud.

import { Rng, clamp } from '../rng';
import { Ground, type WorldData } from '../world/types';
import { MAP_TILES, NAV_CELL, TILE } from '../config';
import type { GridAStar } from '../world/path';

export type CarModelId = 'sedan' | 'hatch' | 'compact' | 'offroad' | 'truck';

export interface CarModel {
  id: CarModelId;
  name: string;
  /** m/s on a road */
  speed: number;
  /** speed multiplier off road */
  rough: number;
  seats: number;
  /** litres */
  tank: number;
  /** litres per km */
  burn: number;
  /** length, width, height (m) */
  size: [number, number, number];
  colors: number[];
  weight: number;
}

// An old-Soviet lineup: a big family saloon, a boxy hatchback, a little rear-engined compact,
// a tough little 4x4 and a six-wheel army truck.
export const CAR_MODELS: Record<CarModelId, CarModel> = {
  sedan: { id: 'sedan', name: 'Volna 24 saloon', speed: 19, rough: 0.45, seats: 4, tank: 45, burn: 0.16, size: [4.7, 1.8, 1.45], colors: [0xdad6c8, 0x2e3a4a, 0x5b6b4a, 0x111111, 0x7a1f1a], weight: 3 },
  hatch: { id: 'hatch', name: 'Kroha hatchback', speed: 18, rough: 0.5, seats: 4, tank: 40, burn: 0.13, size: [4.0, 1.7, 1.4], colors: [0xc9b030, 0xb04a2a, 0x3d6f8a, 0xdddddd], weight: 3 },
  compact: { id: 'compact', name: 'Lastochka 120 compact', speed: 16, rough: 0.45, seats: 4, tank: 35, burn: 0.12, size: [4.2, 1.6, 1.4], colors: [0x6e8f5a, 0xd06030, 0xe8e0c8, 0x3a5a8a], weight: 2 },
  offroad: { id: 'offroad', name: 'Taiga 4x4', speed: 16, rough: 0.85, seats: 4, tank: 42, burn: 0.17, size: [3.8, 1.7, 1.65], colors: [0x4a5a3a, 0xa8a090, 0x8a2a22, 0x2a3a2a], weight: 2 },
  truck: { id: 'truck', name: 'army truck', speed: 13, rough: 0.7, seats: 2, tank: 80, burn: 0.35, size: [7.2, 2.4, 2.9], colors: [0x4a5238, 0x5a5a48], weight: 1 },
};

export const PARTS = ['sparkplug', 'carbattery', 'radiator'] as const;
export type PartId = (typeof PARTS)[number];

export interface Vehicle {
  id: number;
  model: CarModelId;
  color: number;
  x: number;
  y: number;
  heading: number;
  speed: number;
  parts: Record<PartId, boolean>;
  /** litres */
  fuel: number;
  /** radiator water 0..1 */
  coolant: number;
  /** engine condition 0..100 */
  engine: number;
  driver: number;
  riders: number[];
  path: { x: number; y: number }[];
  pathI: number;
  /** survivor who got it running last (-1 nobody) */
  owner: number;
  ruined: boolean;
  ruinedAt: number; // game time
  spawnedAt: number;
}

export const VEHICLE_TARGET: [number, number] = [8, 10];

export function partName(p: PartId | 'fuel' | 'water') {
  return ({ sparkplug: 'spark plug', carbattery: 'battery', radiator: 'radiator', fuel: 'fuel', water: 'radiator water' } as Record<string, string>)[p];
}

/** What it still needs before it will run. */
export function missing(v: Vehicle): (PartId | 'fuel' | 'water')[] {
  const out: (PartId | 'fuel' | 'water')[] = PARTS.filter((p) => !v.parts[p]);
  if (v.fuel < 3) out.push('fuel');
  if (v.parts.radiator && v.coolant < 0.4) out.push('water');
  else if (!v.parts.radiator) out.push('water');
  return out;
}

export function runs(v: Vehicle) {
  return !v.ruined && v.engine > 0 && missing(v).length === 0;
}

/** Spawn a car parked by a road near a village, farm or town. Each part is a coin flip. */
export function spawnVehicle(w: WorldData, rng: Rng, id: number, gameTime: number, avoid: { x: number; y: number; r: number }[]): Vehicle | null {
  const models = Object.values(CAR_MODELS);
  const total = models.reduce((a, m) => a + m.weight, 0);
  let r = rng.next() * total;
  let model = models[0];
  for (const m of models) { r -= m.weight; if (r <= 0) { model = m; break; } }
  const kinds = model.id === 'truck' ? ['military', 'airfield', 'industrial', 'farm'] : ['village', 'town', 'farm', 'industrial', 'city'];
  for (let k = 0; k < 60; k++) {
    const road = rng.pick(w.roads);
    if (road.pts.length < 2) continue;
    const i = rng.int(0, road.pts.length - 2);
    const a = road.pts[i], b = road.pts[i + 1];
    const t = rng.next();
    const px = a.x + (b.x - a.x) * t, py = a.y + (b.y - a.y) * t;
    const near = w.settlements.find((s) => kinds.includes(s.kind) && Math.hypot(s.x - px, s.y - py) < s.r + 150);
    if (!near) continue;
    if (avoid.some((q) => Math.hypot(q.x - px, q.y - py) < q.r)) continue;
    const h = Math.atan2(b.y - a.y, b.x - a.x);
    const side = road.kind === 'main' ? 5.5 : 4;
    const x = px + Math.cos(h + Math.PI / 2) * side, y = py + Math.sin(h + Math.PI / 2) * side;
    const ti = Math.floor(y / TILE) * MAP_TILES + Math.floor(x / TILE);
    const g = w.ground[ti];
    if (g === Ground.Sea || g === Ground.Lake || g === Ground.River || w.bmap[ti]) continue;
    return {
      id, model: model.id, color: rng.pick(model.colors), x, y, heading: h + (rng.chance(0.5) ? Math.PI : 0) + rng.range(-0.15, 0.15), speed: 0,
      parts: { sparkplug: rng.chance(0.55), carbattery: rng.chance(0.45), radiator: rng.chance(0.55) },
      fuel: rng.chance(0.55) ? rng.range(4, model.tank * 0.4) : 0, coolant: rng.chance(0.4) ? rng.range(0.4, 1) : 0,
      engine: rng.range(55, 100), driver: -1, riders: [], path: [], pathI: 0, owner: -1, ruined: false, ruinedAt: 0, spawnedAt: gameTime,
    };
  }
  return null;
}

/** Plan a drive: roads are fast, fields and meadows slow, forests, water and buildings impassable. */
export function carPath(w: WorldData, nav: GridAStar, v: Vehicle, tx: number, ty: number): { x: number; y: number }[] | null {
  const N = MAP_TILES;
  const G = N / NAV_CELL;
  const rough = CAR_MODELS[v.model].rough;
  const off = 2.2 / rough;
  const cost = (x: number, y: number) => {
    const i = y * NAV_CELL * N + x * NAV_CELL;
    if (w.road[i]) return 1;
    const g = w.ground[i];
    if (g === Ground.Sea || g === Ground.Lake || g === Ground.River || g === Ground.Rock || g === Ground.Forest || w.bmap[i]) return Infinity;
    if (w.tree[i]) return rough > 0.8 ? off * 2 : Infinity;
    if (g === Ground.Marsh) return rough > 0.8 ? off * 1.5 : Infinity;
    return off;
  };
  const cell = (m: number) => clamp(Math.floor(m / TILE / NAV_CELL), 0, G - 1);
  const p = nav.find(cell(v.x), cell(v.y), cell(tx), cell(ty), cost, 400000, 1);
  if (!p || p.length < 2) return null;
  const pts: { x: number; y: number }[] = [];
  for (let k = 1; k < p.length; k += 2) pts.push({ x: ((p[k] % G) + 0.5) * NAV_CELL * TILE, y: (Math.floor(p[k] / G) + 0.5) * NAV_CELL * TILE });
  const last = p[p.length - 1];
  pts.push({ x: ((last % G) + 0.5) * NAV_CELL * TILE, y: (Math.floor(last / G) + 0.5) * NAV_CELL * TILE });
  return pts;
}

/** Drive along the planned route. Returns 'driving' | 'arrived' | 'empty' (out of fuel) | 'overheated'. */
export function driveStep(w: WorldData, v: Vehicle, dt: number): 'driving' | 'arrived' | 'empty' | 'overheated' {
  const m = CAR_MODELS[v.model];
  if (v.pathI >= v.path.length) { v.speed = 0; return 'arrived'; }
  const tgt = v.path[v.pathI];
  const dx = tgt.x - v.x, dy = tgt.y - v.y;
  const d = Math.hypot(dx, dy);
  if (d < 6) { v.pathI++; return 'driving'; }
  const want = Math.atan2(dy, dx);
  let diff = want - v.heading;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  const turn = Math.min(Math.abs(diff), dt * (0.6 + 6 / Math.max(4, v.speed)));
  v.heading += Math.sign(diff) * turn;
  const ti = Math.floor(v.y / TILE) * MAP_TILES + Math.floor(v.x / TILE);
  const onRoad = w.road[ti] > 0;
  // slow for corners and rough ground
  const corner = clamp(1 - Math.abs(diff) / 1.6, 0.25, 1);
  const top = m.speed * (onRoad ? 1 : m.rough * 0.55) * corner;
  v.speed += clamp(top - v.speed, -dt * 7, dt * 3);
  const mv = Math.min(d, v.speed * dt);
  v.x += Math.cos(v.heading) * mv;
  v.y += Math.sin(v.heading) * mv;
  v.fuel = Math.max(0, v.fuel - (mv / 1000) * m.burn * (onRoad ? 1 : 1.6));
  v.coolant = Math.max(0, v.coolant - mv * 0.000012);
  if (v.coolant <= 0.05 || !v.parts.radiator) v.engine -= dt * 1.5;
  if (v.fuel <= 0) { v.speed = 0; return 'empty'; }
  if (v.engine <= 0) { v.engine = 0; v.speed = 0; return 'overheated'; }
  return 'driving';
}
