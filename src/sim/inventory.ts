// Inventory space. Survivors carry what fits: a couple of trouser pockets, plus whatever their
// clothes and backpack add. Better jackets and bigger packs hold more. Worn clothes, the backpack,
// the tool or weapon in hand and up to two long guns on the shoulder don't take up space.

import type { LootItem } from '../world/types';
import { ITEM_BY_ID } from '../loot/items';
import { MELEE } from './weapons';

/** Where a piece of clothing is worn. */
export const WEAR: Record<string, 'top' | 'legs' | 'head' | 'vest' | 'feet'> = {
  hoodie: 'top', raincoat: 'top', workjacket: 'top', camojacket: 'top', gorka: 'top',
  trackpants: 'legs', cargopants: 'legs', hunterpants: 'legs',
  helmet: 'head', policevest: 'vest', platecarrier: 'vest', wellies: 'feet',
};

/** Slots each worn piece adds. */
export const POCKETS: Record<string, number> = {
  hoodie: 4, raincoat: 4, workjacket: 6, camojacket: 8, gorka: 10,
  trackpants: 3, cargopants: 6, hunterpants: 6, policevest: 3, platecarrier: 6,
};

/** Base pockets without anything (the clothes you wash up in). */
export const BASE_SLOTS = 4;

const LONG_GUNS = new Set(['mosin', 'sks', 'akm', 'svd', 'shotgun']);

const SIZE: Record<string, number> = {
  mre: 2, pasta: 2, potato: 1, water: 2, canteen: 2, waterbottle: 2, saline: 2,
  hammer: 2, pipewrench: 3, hatchet: 3, axe: 6, handsaw: 3, binoculars: 2, fishingrod: 4, rope: 2, radio: 2,
  jerrycan: 6, makarov: 2, shotgun: 8, mosin: 8, sks: 8, akm: 8, svd: 8,
  carbattery: 6, radiator: 8, sparkplug: 1, planks: 8, logs: 12, nails: 1, wire: 1, codelock: 1,
  helmet: 3, platecarrier: 6, policevest: 4, wellies: 3,
};

export function itemSize(id: string): number {
  if (SIZE[id] !== undefined) return SIZE[id];
  const d = ITEM_BY_ID[id];
  if (!d) return 1;
  if (d.cat === 'clothing') return 3;
  if (d.cat === 'backpack') return 4;
  return 1;
}

/** Warmth and rain-proofing for clothes (also used by the thermal model). */
export const CLOTHES: Record<string, [number, number]> = {
  hoodie: [1, 0], raincoat: [0.8, 0.85], workjacket: [1.4, 0.3], wellies: [0.3, 0.1], camojacket: [1.8, 0.4],
  gorka: [2.4, 0.6], helmet: [0.2, 0], policevest: [0.3, 0], platecarrier: [0.3, 0],
  trackpants: [0.3, 0], cargopants: [0.5, 0.1], hunterpants: [0.7, 0.2],
};

/** The items that are worn, in hand or slung (and so take no space). */
export function worn(inv: LootItem[]): Set<LootItem> {
  const out = new Set<LootItem>();
  const best: Record<string, LootItem> = {};
  const val = (id: string) => (POCKETS[id] ?? 0) + (CLOTHES[id]?.[0] ?? 0) * 3 + (id === 'platecarrier' ? 20 : id === 'policevest' ? 10 : id === 'helmet' ? 5 : 0);
  let pack: LootItem | null = null;
  let hand: LootItem | null = null;
  let under: LootItem | null = null;
  const guns: LootItem[] = [];
  for (const it of inv) {
    const slot = WEAR[it.id];
    if (slot) {
      const cur = best[slot];
      if (!cur || val(it.id) > val(cur.id)) {
        if (slot === 'top' && cur && (!under || val(cur.id) > val(under.id))) under = cur;
        best[slot] = it;
      } else if (slot === 'top' && (!under || val(it.id) > val(under.id))) under = it;
      continue;
    }
    const d = ITEM_BY_ID[it.id];
    if (d?.cat === 'backpack') { if (!pack || (d.capacity ?? 0) > (ITEM_BY_ID[pack.id]?.capacity ?? 0)) pack = it; continue; }
    if (LONG_GUNS.has(it.id)) { guns.push(it); continue; }
    if (MELEE[it.id] || it.id === 'axe') {
      const dmg = (x: string) => (x === 'axe' ? 55 : MELEE[x]?.dmg ?? 0);
      if (!hand || dmg(it.id) > dmg(hand.id)) hand = it;
    }
  }
  for (const k in best) out.add(best[k]);
  if (under) out.add(under); // a second layer under the jacket
  if (pack) out.add(pack);
  if (hand) out.add(hand);
  guns.sort((a, b) => (ITEM_BY_ID[b.id]?.rarity ?? 0) - (ITEM_BY_ID[a.id]?.rarity ?? 0));
  for (const g of guns.slice(0, 2)) out.add(g);
  return out;
}

export function capacity(inv: LootItem[], w = worn(inv)): number {
  let c = BASE_SLOTS;
  for (const it of w) {
    c += POCKETS[it.id] ?? 0;
    const d = ITEM_BY_ID[it.id];
    if (d?.cat === 'backpack') c += d.capacity ?? 0;
  }
  return c;
}

export function used(inv: LootItem[], w = worn(inv)): number {
  let u = 0;
  for (const it of inv) if (!w.has(it)) u += itemSize(it.id);
  return u;
}

export function freeSlots(inv: LootItem[]) {
  const w = worn(inv);
  return capacity(inv, w) - used(inv, w);
}

/** Would this item fit (counting the space it might add if it's worn)? */
export function fits(inv: LootItem[], it: LootItem) {
  const after = [...inv, it];
  const w = worn(after);
  return used(after, w) <= capacity(after, w);
}
