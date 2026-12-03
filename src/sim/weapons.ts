// Weapon stats for Stage 3 combat.

import type { LootItem } from '../world/types';

export interface GunDef {
  id: string;
  cal: 'ammo9' | 'ammo12' | 'ammo762';
  /** effective range (m); hit chance falls off beyond it */
  range: number;
  acc: number;
  dmg: number;
  /** seconds between shots */
  rate: number;
  /** how far the shot is heard (m) */
  loud: number;
  /** rounds fired per trigger pull */
  burst: number;
}

export const GUNS: Record<string, GunDef> = {
  makarov: { id: 'makarov', cal: 'ammo9', range: 45, acc: 0.55, dmg: 30, rate: 0.6, loud: 380, burst: 1 },
  shotgun: { id: 'shotgun', cal: 'ammo12', range: 30, acc: 0.8, dmg: 70, rate: 1.1, loud: 550, burst: 1 },
  mosin: { id: 'mosin', cal: 'ammo762', range: 380, acc: 0.82, dmg: 85, rate: 1.9, loud: 950, burst: 1 },
  sks: { id: 'sks', cal: 'ammo762', range: 240, acc: 0.68, dmg: 50, rate: 0.75, loud: 850, burst: 1 },
  akm: { id: 'akm', cal: 'ammo762', range: 190, acc: 0.5, dmg: 38, rate: 0.5, loud: 900, burst: 3 },
  svd: { id: 'svd', cal: 'ammo762', range: 480, acc: 0.82, dmg: 75, rate: 0.95, loud: 980, burst: 1 },
};

/** Rounds in one ammo box picked up as loot. */
export const BOX_ROUNDS: Record<string, number> = { ammo9: 15, ammo12: 8, ammo762: 20 };

export interface MeleeDef { id: string; name: string; dmg: number; rate: number }

export const MELEE: Record<string, MeleeDef> = {
  axe: { id: 'axe', name: 'wood axe', dmg: 58, rate: 1.3 },
  hatchet: { id: 'hatchet', name: 'hatchet', dmg: 48, rate: 1.0 },
  pipewrench: { id: 'pipewrench', name: 'pipe wrench', dmg: 36, rate: 1.1 },
  huntingknife: { id: 'huntingknife', name: 'hunting knife', dmg: 32, rate: 0.75 },
  hammer: { id: 'hammer', name: 'hammer', dmg: 30, rate: 1.0 },
  kitchenknife: { id: 'kitchenknife', name: 'kitchen knife', dmg: 22, rate: 0.75 },
  fists: { id: 'fists', name: 'fists', dmg: 7.5, rate: 0.65 },
};

export function bestGun(inv: LootItem[], ammo: Record<string, number>): GunDef | null {
  let best: GunDef | null = null;
  for (const it of inv) {
    const g = GUNS[it.id];
    if (!g || (ammo[g.cal] ?? 0) <= 0) continue;
    if (!best || g.dmg * g.acc > best.dmg * best.acc) best = g;
  }
  return best;
}

export function bestMelee(inv: LootItem[]): MeleeDef {
  let best = MELEE.fists;
  for (const it of inv) {
    const m = MELEE[it.id];
    if (m && m.dmg > best.dmg) best = m;
  }
  return best;
}
