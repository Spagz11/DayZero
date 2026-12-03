// Base building. Survivors fortify a house (boarded windows, a locked door), knock up a log hut
// in the woods, or build a platform up a tree. Everything is made of logs (cut with an axe or
// hatchet), planks (sawn from logs with a hand saw) and nails (hammered in with a hatchet or a
// hammer). Doors also need metal wire for the hinges and a combination lock.

import type { LootItem } from '../world/types';

export type BaseKind = 'house' | 'hut' | 'treehouse';
export type PartKind = 'wall' | 'door' | 'barricade' | 'platform' | 'ladder' | 'roof';

export interface BasePart {
  kind: PartKind;
  /** offset from the base centre in base-local metres (x along rot, y across) */
  lx: number;
  ly: number;
  /** height above the ground the part stands on (tree house) */
  lz: number;
  /** extra rotation relative to the base */
  rot: number;
  len: number;
  /** 0 nothing, 1 frame up, 2 finished */
  stage: number;
}

export interface Base {
  id: number;
  kind: BaseKind;
  x: number;
  y: number;
  rot: number;
  owner: number;
  /** group id at founding; members know the code */
  group: number;
  building: number;
  parts: BasePart[];
  stash: LootItem[];
  /** stockpiled materials on site */
  logs: number;
  planks: number;
  code: string;
  /** door has been broken in */
  breached: boolean;
  since: number;
  name: string;
  /** a tree house platform height */
  height: number;
}

export interface Recipe {
  logs: number;
  planks: number;
  /** nail uses (a box has 6) */
  nails: number;
  wire?: boolean;
  lock?: boolean;
}

/** What the next stage of a part costs. */
export function recipe(p: BasePart): Recipe | null {
  if (p.stage >= 2) return null;
  switch (p.kind) {
    case 'wall': return p.stage === 0 ? { logs: 2, planks: 0, nails: 1 } : { logs: 0, planks: 1, nails: 1 };
    case 'door': return p.stage === 0 ? { logs: 2, planks: 0, nails: 1 } : { logs: 0, planks: 1, nails: 1, wire: true, lock: true };
    case 'barricade': return { logs: 0, planks: 1, nails: 1 };
    case 'platform': return p.stage === 0 ? { logs: 4, planks: 0, nails: 1 } : { logs: 0, planks: 2, nails: 1 };
    case 'ladder': return { logs: 2, planks: 0, nails: 1 };
    case 'roof': return { logs: 0, planks: 2, nails: 1 };
  }
}

export const PART_NAMES: Record<PartKind, string> = {
  wall: 'wall', door: 'door', barricade: 'window barricade', platform: 'platform', ladder: 'ladder', roof: 'roof',
};

/** Layout for a fresh base. Base-local: +x along rot. */
export function layout(kind: BaseKind, houseW = 8, houseD = 8): BasePart[] {
  const P = (kind: PartKind, lx: number, ly: number, rot: number, len = 4, lz = 0): BasePart => ({ kind, lx, ly, lz, rot, len, stage: 0 });
  if (kind === 'house') {
    // door on the front face, boards over the windows on the other three
    return [
      P('door', 0, houseD / 2 + 0.05, 0, 1.2),
      P('barricade', 0, -houseD / 2 - 0.05, 0, 2),
      P('barricade', houseW / 2 + 0.05, 0, Math.PI / 2, 2),
      P('barricade', -houseW / 2 - 0.05, 0, Math.PI / 2, 2),
    ];
  }
  if (kind === 'hut') {
    return [
      P('wall', 0, -2, 0), P('wall', 2, 0, Math.PI / 2), P('wall', -2, 0, Math.PI / 2),
      P('door', 0, 2, 0), P('roof', 0, 0, 0, 4.4),
    ];
  }
  // tree house
  const h = 3.6;
  return [
    P('platform', 0, 0, 0, 4), P('ladder', 0, 2.3, 0, 1, 0),
    P('wall', 0, -2, 0, 4, h), P('wall', 2, 0, Math.PI / 2, 4, h), P('wall', -2, 0, Math.PI / 2, 4, h),
    P('door', 0, 2, 0, 4, h), P('roof', 0, 0, 0, 4.4, h),
  ];
}

export function progress(b: Base) {
  const tot = b.parts.length * 2;
  return b.parts.reduce((a, p) => a + Math.min(2, p.stage), 0) / tot;
}

export function done(b: Base) {
  return b.parts.every((p) => p.stage >= 2 || ((p.kind === 'barricade' || p.kind === 'ladder' || p.kind === 'roof') && p.stage >= 1));
}

/** Parts that are 'single stage' finish at stage 1; normalise so they read as finished. */
export function advance(p: BasePart) {
  p.stage = p.kind === 'barricade' || p.kind === 'ladder' || p.kind === 'roof' ? 2 : p.stage + 1;
}

export function locked(b: Base) {
  const d = b.parts.find((p) => p.kind === 'door');
  return !!d && d.stage >= 2 && !b.breached;
}

/** World position of a part. */
export function partPos(b: Base, p: BasePart) {
  const c = Math.cos(b.rot), s = Math.sin(b.rot);
  return { x: b.x + p.lx * c - p.ly * s, y: b.y + p.lx * s + p.ly * c };
}

export function totalNeeds(b: Base): Recipe & { wireN: number; lockN: number } {
  const t = { logs: 0, planks: 0, nails: 0, wireN: 0, lockN: 0 };
  for (const p of b.parts) {
    const copy = { ...p };
    for (let r = recipe(copy); r; r = recipe(copy)) {
      t.logs += r.logs; t.planks += r.planks; t.nails += r.nails;
      if (r.wire) t.wireN++;
      if (r.lock) t.lockN++;
      advance(copy);
    }
  }
  return t;
}
