// Terrain analysis: finds places a thinking player would use, such as high ground with cover that
// overlooks a town or a water pump (overwatch), and buildings with a view of a pump, well or fuel
// station (ambush). Survivors use these spots; nothing forces anyone to be there.

import { MAP_METERS, TILE } from '../config';
import { Rng, clamp } from '../rng';
import { heightAt, lineOfSight, tileIndexAt } from '../world/los';
import { Ground, Tree, WorldData } from '../world/types';

export interface Spot { x: number; y: number; score: number; building: number }

export interface Hotspot {
  id: number;
  kind: 'water' | 'fuel' | 'town' | 'base';
  name: string;
  x: number;
  y: number;
  settlement: number;
  overwatch: Spot[];
  ambush: Spot[];
}

export function analyseTerrain(w: WorldData, placeName: (x: number, y: number) => string): Hotspot[] {
  const rng = new Rng(w.seed + 515);
  const hot: Hotspot[] = [];
  const near = (x: number, y: number) => {
    let bi = -1, bd = Infinity;
    w.settlements.forEach((s, i) => { const d = Math.hypot(s.x - x, s.y - y); if (d < bd) { bd = d; bi = i; } });
    return bi;
  };
  for (const p of w.pois) {
    if (p.kind === 'fuelPump' && hot.some((h) => h.kind === 'fuel' && Math.hypot(h.x - p.x, h.y - p.y) < 30)) continue;
    hot.push({
      id: hot.length, kind: p.kind === 'fuelPump' ? 'fuel' : 'water',
      name: `the ${p.kind === 'fuelPump' ? 'fuel station' : p.kind === 'well' ? 'well' : 'water pump'} in ${placeName(p.x, p.y)}`,
      x: p.x, y: p.y, settlement: near(p.x, p.y), overwatch: [], ambush: [],
    });
  }
  w.settlements.forEach((s, i) => {
    if (s.kind === 'hunting' || s.kind === 'farm') return;
    hot.push({ id: hot.length, kind: s.kind === 'military' ? 'base' : 'town', name: s.name, x: s.x, y: s.y, settlement: i, overwatch: [], ambush: [] });
  });

  for (const h of hot) {
    const hz = heightAt(w, h.x, h.y);
    const big = h.kind === 'town' || h.kind === 'base';
    // overwatch: higher ground, cover, clear line of sight
    for (let k = 0; k < 48; k++) {
      const a = rng.range(0, Math.PI * 2), d = rng.range(big ? 220 : 110, big ? 520 : 360);
      const x = clamp(h.x + Math.cos(a) * d, 20, MAP_METERS - 20), y = clamp(h.y + Math.sin(a) * d, 20, MAP_METERS - 20);
      const i = tileIndexAt(x, y);
      const g = w.ground[i];
      if (g === Ground.Sea || g === Ground.Lake || g === Ground.River || w.bmap[i]) continue;
      const rise = heightAt(w, x, y) - hz;
      if (rise < 5) continue;
      const vis = lineOfSight(w, x, y, 1.1, h.x, h.y, 1.6);
      if (vis < 0.35) continue;
      let cover = w.tree[i] ? 12 : 0;
      for (let j = 0; j < 6; j++) {
        const q = tileIndexAt(x + Math.cos(a + 1.2 * j) * 6, y + Math.sin(a + 1.2 * j) * 6);
        if (w.tree[q] && w.tree[q] !== Tree.None) cover += 3;
      }
      const score = rise * 0.8 + cover + vis * 15 - Math.abs(d - (big ? 350 : 220)) * 0.03;
      h.overwatch.push({ x, y, score, building: -1 });
    }
    h.overwatch.sort((a, b) => b.score - a.score);
    h.overwatch = h.overwatch.slice(0, 3);
    // ambush: a building with a view of the spot
    if (h.kind === 'water' || h.kind === 'fuel') {
      for (const b of w.buildings) {
        const d = Math.hypot(b.x - h.x, b.y - h.y);
        if (d < 12 || d > 70) continue;
        if (b.type === 'silo' || b.type === 'huntingStand' || b.type === 'tent') continue;
        const vis = lineOfSight(w, b.x, b.y, 1.6, h.x, h.y, 1.6);
        if (vis < 0.3) continue;
        h.ambush.push({ x: b.x, y: b.y, score: vis * 20 - d * 0.1 + (b.type === 'apartment' || b.type === 'house' ? 3 : 0), building: b.id });
      }
      h.ambush.sort((a, b) => b.score - a.score);
      h.ambush = h.ambush.slice(0, 3);
    }
  }
  return hot;
}

export { TILE };
