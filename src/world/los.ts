// Line of sight. Returns how visible point B is from point A (0 = fully hidden, 1 = clear),
// accounting for terrain, buildings, trees and bushes.

import { MAP_TILES, TILE } from '../config';
import { Tree, WorldData } from './types';

const EYE = 1.7;

export function heightAt(w: WorldData, x: number, y: number) {
  const tx = Math.max(0, Math.min(MAP_TILES - 1, Math.floor(x / TILE)));
  const ty = Math.max(0, Math.min(MAP_TILES - 1, Math.floor(y / TILE)));
  return Math.max(0, w.height[ty * MAP_TILES + tx]);
}

export function tileIndexAt(x: number, y: number) {
  const tx = Math.max(0, Math.min(MAP_TILES - 1, Math.floor(x / TILE)));
  const ty = Math.max(0, Math.min(MAP_TILES - 1, Math.floor(y / TILE)));
  return ty * MAP_TILES + tx;
}

const TREE_OPACITY = [0, 0.27, 0.26, 0.36, 0.33, 0.4]; // per 8 m tile

/**
 * @param ah eye height of viewer above ground
 * @param bh height of target above ground (1.7 standing, 0.8 crouched, 0.3 prone)
 */
export function lineOfSight(
  w: WorldData, ax: number, ay: number, ah: number, bx: number, by: number, bh: number,
): number {
  const dx = bx - ax, dy = by - ay;
  const dist = Math.hypot(dx, dy);
  if (dist < 1) return 1;
  const za = heightAt(w, ax, ay) + ah;
  const zb = heightAt(w, bx, by) + bh;
  const step = 2;
  const n = Math.floor(dist / step);
  let vis = 1;
  const ia = tileIndexAt(ax, ay), ib = tileIndexAt(bx, by);
  const ba = w.bmap[ia], bb = w.bmap[ib];
  let lastTile = -1;
  for (let k = 1; k < n; k++) {
    const t = k / n;
    const x = ax + dx * t, y = ay + dy * t;
    const i = tileIndexAt(x, y);
    if (i === lastTile) continue;
    lastTile = i;
    const z = za + (zb - za) * t;
    const ground = Math.max(0, w.height[i]);
    if (ground > z) return 0;
    const b = w.bmap[i];
    if (b && b !== ba && b !== bb) return 0;
    const tr = w.tree[i];
    if (tr) {
      // bushes only block low lines of sight
      const clearance = z - ground;
      if (tr === Tree.Bush) { if (clearance < 1.5) vis *= 1 - TREE_OPACITY[tr]; }
      else vis *= 1 - TREE_OPACITY[tr] * (clearance < 12 ? 1 : 0.3);
      if (vis < 0.04) return 0;
    }
  }
  return vis;
}

export { EYE };
