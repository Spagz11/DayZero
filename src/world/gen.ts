// Procedural generation of Kostrova Oblast (~20 x 20 km).
// Order: height -> rivers & lakes -> settlement sites -> ground & vegetation -> roads & railway ->
// towns, compounds and landmarks -> fields & tracks -> points of interest -> loot zones.
// All distances are in metres unless a name says "tiles".

import { MAP_METERS, MAP_TILES, NAV_CELL, NAV_GRID, TILE, ZONE_CELL, ZONE_GRID } from '../config';
import { Noise2D, Rng, clamp, hash2, lerp, smoothstep } from '../rng';
import { zoneIndex } from '../loot/zones';
import { GridAStar } from './path';
import {
  Building, BuildingType, Field, Ground, GroundPatch, Poi, Prop, PropKind, Road, RoofKind, Settlement, SettlementKind, Tree, WorldData,
} from './types';

const N = MAP_TILES;
const S = MAP_METERS;
const I = (x: number, y: number) => y * N + x;
const inb = (x: number, y: number) => x >= 0 && y >= 0 && x < N && y < N;
const T = (m: number) => Math.floor(m / TILE);

export const BUILDING_SPEC: Record<BuildingType, { w: number; d: number; h: number; roof: RoofKind }> = {
  house: { w: 9, d: 8, h: 3.2, roof: 'gable' }, woodHouse: { w: 7.5, d: 6.5, h: 2.8, roof: 'gable' },
  apartment: { w: 46, d: 12, h: 15, roof: 'flat' }, shop: { w: 12, d: 10, h: 3.8, roof: 'flat' },
  police: { w: 22, d: 13, h: 7, roof: 'flat' }, clinic: { w: 32, d: 15, h: 10, roof: 'flat' },
  church: { w: 20, d: 10, h: 9, roof: 'gable' }, shed: { w: 4, d: 5, h: 2.4, roof: 'shed' },
  barn: { w: 22, d: 12, h: 6, roof: 'gable' }, silo: { w: 6, d: 6, h: 14, roof: 'dome' },
  tractorShed: { w: 24, d: 14, h: 6, roof: 'gable' }, warehouse: { w: 40, d: 20, h: 8, roof: 'gable' },
  factory: { w: 50, d: 30, h: 11, roof: 'flat' }, garage: { w: 7, d: 6, h: 3, roof: 'flat' },
  garageRow: { w: 30, d: 6.5, h: 2.8, roof: 'flat' }, barracks: { w: 36, d: 12, h: 6.5, roof: 'gable' },
  tent: { w: 8, d: 5, h: 2.6, roof: 'tent' }, watchtower: { w: 3, d: 3, h: 7, roof: 'shed' },
  hq: { w: 28, d: 16, h: 7, roof: 'flat' }, huntingStand: { w: 2, d: 2, h: 4, roof: 'shed' },
  huntingShack: { w: 5, d: 6, h: 2.8, roof: 'gable' }, fuelStation: { w: 10, d: 8, h: 3.5, roof: 'flat' },
  cowshed: { w: 60, d: 12, h: 5, roof: 'gable' }, station: { w: 28, d: 11, h: 6.5, roof: 'gable' },
  hospital: { w: 60, d: 16, h: 16, roof: 'flat' }, school: { w: 40, d: 14, h: 7, roof: 'flat' },
  hangar: { w: 44, d: 32, h: 12, roof: 'gable' }, controlTower: { w: 9, d: 9, h: 18, roof: 'flat' },
  radioMast: { w: 4, d: 4, h: 70, roof: 'none' }, bunker: { w: 16, d: 10, h: 3.4, roof: 'flat' },
  castleKeep: { w: 16, d: 14, h: 13, roof: 'none' }, castleTower: { w: 7, d: 7, h: 11, roof: 'none' },
  ship: { w: 150, d: 24, h: 14, roof: 'flat' }, busStop: { w: 4, d: 2, h: 2.4, roof: 'shed' },
};

const VILLAGE_NAMES = [
  'Lipovka', 'Krasny Bor', 'Sosnovka', 'Dubki', 'Polyana', 'Zarechye', 'Kamenka', 'Staroye Selo', 'Berezovka',
  'Ivanovka', 'Rybachye', 'Malinovka', 'Gorki', 'Kluchi', 'Vishnevoye', 'Pesochnoye', 'Lugovoye', 'Ryabinovka',
  'Kholmy', 'Osinovka', 'Medvedkovo', 'Zhuravli', 'Belyi Klyuch', 'Krutoyar', 'Lesnoye', 'Vysokoye', 'Ozerki',
  'Pogost', 'Svetloye', 'Chernoye', 'Nikolskoye', 'Dolgoye', 'Topolki', 'Sokolovo', 'Glinka', 'Mokhovoye',
  'Zabolotye', 'Rozhdestveno', 'Tishkino', 'Gribovo',
];

interface Anchor { name: string; kind: SettlementKind; fx: number; fy: number; r: number }

const ANCHORS: Anchor[] = [
  { name: 'Kostrovsk', kind: 'city', fx: 0.46, fy: 0.9, r: 720 },
  { name: 'Kostrovsk Port Works', kind: 'industrial', fx: 0.55, fy: 0.9, r: 260 },
  { name: 'Zavodsk', kind: 'city', fx: 0.84, fy: 0.55, r: 620 },
  { name: 'Zavodsk Industrial Zone', kind: 'industrial', fx: 0.8, fy: 0.62, r: 300 },
  { name: 'Belaya Rechka', kind: 'town', fx: 0.2, fy: 0.88, r: 400 },
  { name: 'Tikhaya Gavan', kind: 'town', fx: 0.74, fy: 0.91, r: 330 },
  { name: 'Gorelovo', kind: 'town', fx: 0.4, fy: 0.42, r: 360 },
  { name: 'Ozyorsk', kind: 'town', fx: 0.63, fy: 0.5, r: 360 },
  { name: 'Severomorsk', kind: 'town', fx: 0.9, fy: 0.25, r: 340 },
  { name: 'Military Base 41', kind: 'military', fx: 0.12, fy: 0.13, r: 420 },
  { name: 'Northern Checkpoint', kind: 'military', fx: 0.5, fy: 0.14, r: 240 },
  { name: 'Severny Airfield', kind: 'airfield', fx: 0.3, fy: 0.12, r: 900 },
  { name: 'Krasnoye Airstrip', kind: 'airfield', fx: 0.6, fy: 0.7, r: 520 },
  { name: 'Ruins of Volchiy Kamen', kind: 'castle', fx: 0.27, fy: 0.55, r: 80 },
  { name: 'Signal-7 Radio Station', kind: 'radio', fx: 0.78, fy: 0.19, r: 90 },
  { name: 'Wreck of the MV Baltika', kind: 'wreck', fx: 0.33, fy: 0.97, r: 120 },
];

const MOUNTAINS = [
  { x: 0.78, y: 0.19, r: 1400, h: 340 }, // Gora Kostyor
  { x: 0.6, y: 0.08, r: 1000, h: 190 },
  { x: 0.94, y: 0.08, r: 900, h: 210 },
  { x: 0.14, y: 0.42, r: 1100, h: 140 },
  { x: 0.42, y: 0.25, r: 800, h: 90 },
];

let sharedNav: GridAStar | null = null;
export function navAStar() {
  if (!sharedNav) sharedNav = new GridAStar(NAV_GRID, NAV_GRID);
  return sharedNav;
}

export function generateWorld(seed: number, onProgress?: (msg: string) => void): WorldData {
  const rng = new Rng(seed);
  const nH = new Noise2D(seed);
  const nC = new Noise2D(seed + 11);
  const nF = new Noise2D(seed + 23);
  const nS = new Noise2D(seed + 37);
  const nM = new Noise2D(seed + 51);

  const height = new Float32Array(N * N);
  const ground = new Uint8Array(N * N);
  const tree = new Uint8Array(N * N);
  const road = new Uint8Array(N * N);
  const bmap = new Uint16Array(N * N);
  const coastD = new Float32Array(N * N); // metres to the coast line (approx)

  // ---------- 1. Height ----------
  onProgress?.('Raising the land…');
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const X = (x + 0.5) * TILE, Y = (y + 0.5) * TILE;
      const nx = X / S, ny = Y / S;
      const base = nH.fbm(X / 3400, Y / 3400, 6);
      const rid = 1 - Math.abs(nH.fbm(X / 1500 + 50, Y / 1500 + 50, 4));
      const hills = 38 + base * 78 + rid * rid * rid * 48;
      const nwRise = clamp(1 - (nx * 0.9 + ny * 1.1) / 1.55, 0, 1) * 120;
      let mtn = 0;
      for (const m of MOUNTAINS) {
        const dx = X - m.x * S, dy = Y - m.y * S;
        mtn += m.h * Math.exp(-(dx * dx + dy * dy) / (2 * m.r * m.r)) * (0.7 + 0.45 * rid);
      }
      const raw = Math.max(hills + nwRise + mtn, 6);
      const d = Math.min(S - Y, S - X) + nC.fbm(X / 2600, Y / 2600, 4) * 650 + nC.noise(X / 700, Y / 700) * 120;
      coastD[I(x, y)] = d;
      const cliff = smoothstep(0.08, 0.32, nC.noise(X / 4200 + 10, Y / 4200 + 10));
      const t = smoothstep(120, lerp(1400, 320, cliff), d);
      height[I(x, y)] = -14 + t * (raw + 14);
    }
  }

  // ---------- 2. Rivers & lakes ----------
  onProgress?.('Carving rivers…');
  const isWaterTile = (i: number) => ground[i] === Ground.River || ground[i] === Ground.Lake || height[i] < 0;
  const coarse = 4;
  const CW = N / coarse;
  const riverAStar = new GridAStar(CW, CW);
  function carveRiver(sx: number, sy: number, ex: number, ey: number, w0: number, w1: number) {
    const path = riverAStar.find(
      clamp(Math.floor(T(sx) / coarse), 0, CW - 1), clamp(Math.floor(T(sy) / coarse), 0, CW - 1),
      clamp(Math.floor(T(ex) / coarse), 0, CW - 1), clamp(Math.floor(T(ey) / coarse), 0, CW - 1),
      (x, y, px, py) => {
        const h = height[I(x * coarse, y * coarse)];
        const hp = height[I(px * coarse, py * coarse)];
        return 1 + Math.max(0, h - hp) * 2.5 + Math.max(h, 0) * 0.03;
      }, 400000,
    );
    if (!path) return;
    const orig = height.slice();
    let pts = path.map((i) => ({ x: (i % CW) * coarse + coarse / 2, y: Math.floor(i / CW) * coarse + coarse / 2 }));
    pts = chaikin(chaikin(pts));
    pts = chaikin(meander(pts, 7 + w1 * 2, 40, nM, sx * 0.0003 + sy * 0.0001, 2, (x, y) => inb(Math.round(x), Math.round(y))));
    let wl = orig[I(clamp(Math.round(pts[0].x), 0, N - 1), clamp(Math.round(pts[0].y), 0, N - 1))];
    const total = pts.length;
    for (let k = 0; k < total - 1; k++) {
      const a = pts[k], b = pts[k + 1];
      const steps = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) * 2);
      for (let st = 0; st <= steps; st++) {
        const px = lerp(a.x, b.x, st / steps), py = lerp(a.y, b.y, st / steps);
        const tx = Math.round(px), ty = Math.round(py);
        if (!inb(tx, ty)) continue;
        wl = Math.min(wl, orig[I(tx, ty)] - 0.2);
        const rw = lerp(w0, w1, k / total);
        const R = Math.ceil(rw + 4);
        for (let oy = -R; oy <= R; oy++) for (let ox = -R; ox <= R; ox++) {
          const x = tx + ox, y = ty + oy;
          if (!inb(x, y)) continue;
          const dd = Math.hypot(x - px, y - py);
          const i = I(x, y);
          if (dd <= rw) {
            if (orig[i] >= 0) ground[i] = Ground.River;
            height[i] = Math.min(height[i], wl - 1.5);
          } else if (dd <= rw + 4 && ground[i] !== Ground.River) {
            const bank = wl + (dd - rw) * 1.4;
            if (height[i] > bank) height[i] = lerp(bank, height[i], (dd - rw) / 4);
          }
        }
      }
    }
  }
  carveRiver(0.74 * S, 0.27 * S, 0.5 * S, S - 20, 0.6, 1.7);
  carveRiver(0.38 * S, 0.3 * S, 0.24 * S, S - 20, 0.6, 1.4);
  carveRiver(0.9 * S, 0.33 * S, S - 20, 0.42 * S, 0.5, 1.2);
  carveRiver(0.55 * S, 0.35 * S, 0.62 * S, 0.62 * S, 0.4, 0.9);
  carveRiver(0.18 * S, 0.62 * S, 0.12 * S, S - 20, 0.4, 0.9);

  for (let k = 0, tries = 0; k < 8 && tries < 400; tries++) {
    const cx = rng.int(N * 0.08, N * 0.85), cy = rng.int(N * 0.08, N * 0.8);
    const h0 = height[I(cx, cy)];
    if (h0 < 15 || coastD[I(cx, cy)] < 1500) continue;
    const Rt = rng.range(14, 38);
    const wl = h0 - 0.5;
    const R = Math.ceil(Rt + 10);
    for (let oy = -R; oy <= R; oy++) for (let ox = -R; ox <= R; ox++) {
      const x = cx + ox, y = cy + oy;
      if (!inb(x, y)) continue;
      const ang = Math.atan2(oy, ox);
      const rr = Rt * (0.75 + 0.45 * nM.noise(Math.cos(ang) * 1.5 + cx, Math.sin(ang) * 1.5 + cy)) * (ox * ox > oy * oy ? 1.25 : 1);
      const d = Math.hypot(ox, oy);
      const i = I(x, y);
      if (d < rr) { ground[i] = Ground.Lake; height[i] = wl - 1 - (1 - d / rr) * 5; }
      else if (d < rr + 6) { const bank = wl + (d - rr) * 1.2; if (height[i] > bank) height[i] = lerp(bank, height[i], (d - rr) / 6); }
    }
    k++;
  }

  const slopeAt = (x: number, y: number) => {
    const x0 = clamp(x - 1, 0, N - 1), x1 = clamp(x + 1, 0, N - 1);
    const y0 = clamp(y - 1, 0, N - 1), y1 = clamp(y + 1, 0, N - 1);
    const dx = (height[I(x1, y)] - height[I(x0, y)]) / ((x1 - x0) * TILE);
    const dy = (height[I(x, y1)] - height[I(x, y0)]) / ((y1 - y0) * TILE);
    return Math.hypot(dx, dy);
  };

  // ---------- 3. Settlement sites ----------
  onProgress?.('Founding towns and villages…');
  const settlements: Settlement[] = [];
  const siteScore = (X: number, Y: number, r: number, kind: SettlementKind) => {
    const x = T(X), y = T(Y);
    if (!inb(x, y)) return -Infinity;
    const i = I(x, y);
    if (height[i] < 2 || ground[i] === Ground.River || ground[i] === Ground.Lake) return -Infinity;
    let water = 0, slope = 0;
    const rt = r / TILE / 2;
    for (let a = 0; a < 16; a++) {
      const ang = (a / 16) * Math.PI * 2;
      const qx = clamp(Math.round(x + Math.cos(ang) * rt), 0, N - 1), qy = clamp(Math.round(y + Math.sin(ang) * rt), 0, N - 1);
      if (isWaterTile(I(qx, qy))) water++;
      slope += slopeAt(qx, qy);
    }
    if (kind === 'castle' || kind === 'radio') return height[i] * 0.5 - slope * 4;
    if (kind === 'wreck') return -Math.abs(coastD[i] - 160) * 0.05 - (height[i] > 4 ? 20 : 0);
    return -water * 3 - slope * 18 - slopeAt(x, y) * 10;
  };
  const place = (name: string, kind: SettlementKind, X: number, Y: number, r: number, spread: number) => {
    let best = { x: X, y: Y, score: -Infinity };
    for (let k = 0; k < 160; k++) {
      const x = clamp(X + rng.range(-spread, spread), 150, S - 150), y = clamp(Y + rng.range(-spread, spread), 150, S - 150);
      const sc = siteScore(x, y, r, kind) - Math.hypot(x - X, y - Y) * 0.002;
      if (sc > best.score) best = { x, y, score: sc };
    }
    if (best.score === -Infinity) return false;
    settlements.push({ name, kind, x: best.x, y: best.y, r });
    return true;
  };
  for (const a of ANCHORS) place(a.name, a.kind, a.fx * S, a.fy * S, a.r, a.kind === 'wreck' ? 900 : a.kind === 'castle' || a.kind === 'radio' ? 500 : 450);
  const tooClose = (x: number, y: number, gap: number) => settlements.some((s) => Math.hypot(s.x - x, s.y - y) < s.r + gap);
  const names = [...VILLAGE_NAMES];
  for (let k = 0, tries = 0; k < 30 && tries < 6000 && names.length; tries++) {
    const x = rng.range(600, S - 600), y = rng.range(600, S - 600);
    if (tooClose(x, y, 1050)) continue;
    const i = I(T(x), T(y));
    if (height[i] < 4 || coastD[i] < 250 || isWaterTile(i) || slopeAt(T(x), T(y)) > 0.15) continue;
    if (x + y < S * 0.5 && rng.chance(0.4)) continue;
    const name = names.splice(rng.int(0, names.length - 1), 1)[0];
    if (place(name, 'village', x, y, rng.range(150, 250), 120)) k++;
  }
  const farmNames = ['Kolkhoz Rassvet', 'Kolkhoz Zarya', 'Sovkhoz Pobeda', 'Kolkhoz Iskra', 'Sovkhoz Kostrovsky', 'Kolkhoz Mayak', 'Kolkhoz Put Ilyicha', 'Sovkhoz Rodina'];
  for (let k = 0, tries = 0; k < farmNames.length && tries < 3000; tries++) {
    const v = rng.pick(settlements.filter((s) => s.kind === 'village' || s.kind === 'town'));
    const a = rng.range(0, Math.PI * 2), d = rng.range(500, 900);
    const x = v.x + Math.cos(a) * d, y = v.y + Math.sin(a) * d;
    if (x < 300 || y < 300 || x > S - 300 || y > S - 300 || tooClose(x, y, 350)) continue;
    const i = I(T(x), T(y));
    if (height[i] < 4 || isWaterTile(i) || slopeAt(T(x), T(y)) > 0.12) continue;
    if (place(farmNames[k], 'farm', x, y, 150, 60)) k++;
  }
  const huntNames = ['Lisiy', 'Medvezhy', 'Volchiy', 'Kabaniy', 'Olenyi', 'Gluhar', 'Barsuchiy', 'Rysiy', 'Sovinyi', 'Zayachiy', 'Losinyi', 'Tetereviy'];
  for (let k = 0, tries = 0; k < huntNames.length && tries < 5000; tries++) {
    const x = rng.range(400, S - 400), y = rng.range(400, S - 400);
    if (tooClose(x, y, 600)) continue;
    if (nF.fbm(x / 3000, y / 3000, 6) < 0.12 || height[I(T(x), T(y))] < 10) continue;
    if (place(`${huntNames[k]} Hunting Camp`, 'hunting', x, y, 60, 40)) k++;
  }
  for (const s of settlements) {
    if (s.kind === 'hunting' || s.kind === 'castle' || s.kind === 'radio' || s.kind === 'wreck') continue;
    const cx = T(s.x), cy = T(s.y);
    const hc = height[I(cx, cy)];
    const R = Math.ceil((s.kind === 'airfield' ? s.r * 1.1 : s.r) / TILE);
    for (let oy = -R; oy <= R; oy++) for (let ox = -R; ox <= R; ox++) {
      const x = cx + ox, y = cy + oy;
      if (!inb(x, y)) continue;
      const i = I(x, y);
      if (ground[i] === Ground.River || ground[i] === Ground.Lake || height[i] < 0.5) continue;
      const f = 1 - smoothstep(0.35, 1, Math.hypot(ox, oy) / R);
      height[i] = lerp(height[i], Math.max(hc, 1.5), (s.kind === 'airfield' ? 0.95 : 0.6) * f);
    }
  }

  // ---------- 4. Ground & vegetation ----------
  onProgress?.('Growing forests…');
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const i = I(x, y);
      if (ground[i] === Ground.River || ground[i] === Ground.Lake) continue;
      const h = height[i];
      if (h < 0) { ground[i] = Ground.Sea; continue; }
      const sl = slopeAt(x, y);
      const X = x * TILE, Y = y * TILE;
      if (h < 2.5 && coastD[i] < 900 && sl < 0.3) { ground[i] = Ground.Beach; continue; }
      if (sl > 0.7) { ground[i] = Ground.Rock; continue; }
      const wet = nM.fbm(X / 900, Y / 900, 3);
      if (h < 16 && wet > 0.3) { ground[i] = Ground.Marsh; if (hash2(x, y, seed) < 0.15) tree[i] = Tree.Bush; continue; }
      const f = nF.fbm(X / 3000, Y / 3000, 6) + sl * 0.45 + (h > 150 ? 0.2 : 0) - (coastD[i] < 700 ? 0.18 : 0) + nF.noise(X / 400, Y / 400) * 0.06;
      if (f > 0.04) {
        ground[i] = Ground.Forest;
        const r = hash2(x, y, seed + 1);
        if (r < 0.06) tree[i] = Tree.Bush;
        else {
          const sp = nS.fbm(X / 1200, Y / 1200, 3);
          const r2 = hash2(x, y, seed + 2);
          if (h > 170) tree[i] = r2 < 0.85 ? Tree.Spruce : Tree.Pine;
          else if (r2 < 0.08) tree[i] = Tree.Oak;
          else if (sp > 0.12) tree[i] = Tree.Birch;
          else if (sp < -0.12) tree[i] = Tree.Pine;
          else tree[i] = r2 < 0.55 ? Tree.Spruce : Tree.Birch;
        }
      } else {
        ground[i] = Ground.Grass;
        const r = hash2(x, y, seed + 3);
        if (f > -0.03 && r < 0.3) tree[i] = r < 0.1 ? Tree.Birch : Tree.Bush;
        else if (r < 0.015) tree[i] = Tree.Bush;
        else if (r < 0.02) tree[i] = Tree.Oak;
      }
    }
  }

  // ---------- 5. Roads ----------
  onProgress?.('Laying roads…');
  const roads: Road[] = [];
  const nav = navAStar();
  const navTile = (cx: number, cy: number) => I(cx * NAV_CELL, cy * NAV_CELL);
  const RC = 32;
  const segIndex = new Map<number, number[]>();
  const segs: { ax: number; ay: number; bx: number; by: number; half: number }[] = [];
  const addSeg = (a: { x: number; y: number }, b: { x: number; y: number }, half: number) => {
    const id = segs.length;
    segs.push({ ax: a.x, ay: a.y, bx: b.x, by: b.y, half });
    const x0 = Math.floor((Math.min(a.x, b.x) - half) / RC), x1 = Math.floor((Math.max(a.x, b.x) + half) / RC);
    const y0 = Math.floor((Math.min(a.y, b.y) - half) / RC), y1 = Math.floor((Math.max(a.y, b.y) + half) / RC);
    for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) {
      const k = cy * 4096 + cx;
      let l = segIndex.get(k);
      if (!l) { l = []; segIndex.set(k, l); }
      l.push(id);
    }
  };
  /** Clearance from (x,y) to the edge of the nearest road (negative = on the road). */
  const roadClear = (x: number, y: number) => {
    let best = 64;
    const cx = Math.floor(x / RC), cy = Math.floor(y / RC);
    for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
      const l = segIndex.get((cy + oy) * 4096 + cx + ox);
      if (!l) continue;
      for (const id of l) {
        const sg = segs[id];
        const dx = sg.bx - sg.ax, dy = sg.by - sg.ay;
        const l2 = dx * dx + dy * dy || 1;
        const t = clamp(((x - sg.ax) * dx + (y - sg.ay) * dy) / l2, 0, 1);
        const d = Math.hypot(x - (sg.ax + dx * t), y - (sg.ay + dy * t)) - sg.half;
        if (d < best) best = d;
      }
    }
    return best;
  };
  const markRoad = (pts: { x: number; y: number }[], halfM: number, value = 1) => {
    for (let k = 0; k < pts.length - 1; k++) {
      const a = pts[k], b = pts[k + 1];
      addSeg(a, b, halfM);
      const steps = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / (TILE * 0.5));
      for (let st = 0; st <= steps; st++) {
        const px = lerp(a.x, b.x, st / steps), py = lerp(a.y, b.y, st / steps);
        const tx = T(px), ty = T(py);
        const R = Math.ceil(halfM / TILE);
        for (let oy = -R; oy <= R; oy++) for (let ox = -R; ox <= R; ox++) {
          const x = tx + ox, y = ty + oy;
          if (!inb(x, y)) continue;
          if (Math.hypot((x + 0.5) * TILE - px, (y + 0.5) * TILE - py) > halfM + TILE * 0.5) continue;
          const i = I(x, y);
          if (ground[i] === Ground.Sea) continue;
          tree[i] = Tree.None;
          if (value === 3) { road[i] = 3; continue; }
          if (road[i] !== 3) road[i] = ground[i] === Ground.River || ground[i] === Ground.Lake ? 2 : value;
        }
      }
    }
  };
  const roadCost = (x: number, y: number) => {
    const i = navTile(x, y);
    if (ground[i] === Ground.Sea) return Infinity;
    if (road[i] === 1 || road[i] === 2) return 0.35;
    let c = 1 + slopeAt(x * NAV_CELL, y * NAV_CELL) * 16 + (nS.noise(x * 0.03, y * 0.03) + 0.7) * 0.4;
    if (ground[i] === Ground.River) c += 30;
    else if (ground[i] === Ground.Lake) c += 400;
    else if (ground[i] === Ground.Forest) c += 0.6;
    else if (ground[i] === Ground.Marsh) c += 2;
    else if (ground[i] === Ground.Rock) c += 10;
    if (road[i] === 3) c += 6;
    return c;
  };
  const okLand = (x: number, y: number) => { const tx = T(x), ty = T(y); return inb(tx, ty) && ground[I(tx, ty)] !== Ground.Sea && ground[I(tx, ty)] !== Ground.Lake && slopeAt(tx, ty) < 0.4; };
  const buildRoad = (a: Settlement, b: Settlement, kind: 'main' | 'dirt') => {
    const p = nav.find(
      clamp(Math.floor(a.x / TILE / NAV_CELL), 0, NAV_GRID - 1), clamp(Math.floor(a.y / TILE / NAV_CELL), 0, NAV_GRID - 1),
      clamp(Math.floor(b.x / TILE / NAV_CELL), 0, NAV_GRID - 1), clamp(Math.floor(b.y / TILE / NAV_CELL), 0, NAV_GRID - 1), roadCost, 400000, 0.35,
    );
    if (!p || p.length < 2) return;
    const shared = p.filter((i) => { const r = road[navTile(i % NAV_GRID, Math.floor(i / NAV_GRID))]; return r === 1 || r === 2; }).length / p.length;
    if (shared > 0.55 && roads.length) return;
    let pts = p.filter((_, k) => k % 3 === 0 || k === p.length - 1)
      .map((i) => ({ x: ((i % NAV_GRID) + 0.5) * NAV_CELL * TILE, y: (Math.floor(i / NAV_GRID) + 0.5) * NAV_CELL * TILE }));
    pts = chaikin(chaikin(pts));
    pts = chaikin(meander(pts, kind === 'main' ? 18 : 12, kind === 'main' ? 220 : 120, nS, a.x * 0.001 + b.y * 0.0007, 8, okLand));
    roads.push({ kind, pts });
    markRoad(pts, kind === 'main' ? 3.4 : 1.7);
  };
  const linkable = settlements.filter((s) => s.kind !== 'hunting' && s.kind !== 'wreck');
  const big = (s: Settlement) => s.kind === 'city' || s.kind === 'town' || s.kind === 'military' || s.kind === 'airfield' || s.kind === 'industrial';
  const inTree = new Set<number>([Math.max(0, linkable.findIndex((s) => s.kind === 'city'))]);
  const edges: [number, number][] = [];
  while (inTree.size < linkable.length) {
    let best: [number, number] | null = null, bd = Infinity;
    for (const a of inTree) for (let b = 0; b < linkable.length; b++) {
      if (inTree.has(b)) continue;
      const d = Math.hypot(linkable[a].x - linkable[b].x, linkable[a].y - linkable[b].y);
      if (d < bd) { bd = d; best = [a, b]; }
    }
    if (!best) break;
    inTree.add(best[1]);
    edges.push(best);
  }
  for (let a = 0; a < linkable.length; a++) {
    const near = linkable.map((s, b) => ({ b, d: Math.hypot(s.x - linkable[a].x, s.y - linkable[a].y) }))
      .filter((q) => q.b !== a && !edges.some(([p, r]) => (p === a && r === q.b) || (p === q.b && r === a)))
      .sort((p, q) => p.d - q.d);
    if (near[0] && near[0].d < 3200 && rng.chance(0.55)) edges.push([a, near[0].b]);
  }
  edges.sort((e1, e2) => Number(big(linkable[e2[0]]) && big(linkable[e2[1]])) - Number(big(linkable[e1[0]]) && big(linkable[e1[1]])));
  for (const [a, b] of edges) {
    const A = linkable[a], B = linkable[b];
    const minor = [A.kind, B.kind].some((k) => k === 'farm' || k === 'castle' || k === 'radio');
    buildRoad(A, B, minor ? 'dirt' : 'main');
  }
  for (const h of settlements.filter((s) => s.kind === 'hunting' || s.kind === 'wreck')) {
    let best = linkable[0], bd = Infinity;
    for (const m of linkable) { const d = Math.hypot(m.x - h.x, m.y - h.y); if (d < bd) { bd = d; best = m; } }
    buildRoad(h, best, 'dirt');
  }

  // ---------- 5b. Railway along the coast and up the east side ----------
  onProgress?.('Laying the railway…');
  const rails: WorldData['rails'] = [];
  {
    const railCost = (x: number, y: number) => {
      const i = navTile(x, y);
      if (ground[i] === Ground.Sea || ground[i] === Ground.Lake) return Infinity;
      let c = 1 + slopeAt(x * NAV_CELL, y * NAV_CELL) * 120;
      if (ground[i] === Ground.River) c += 25;
      else if (ground[i] === Ground.Rock) c += 80;
      if (road[i]) c += 4;
      return c;
    };
    const way: { x: number; y: number }[] = [{ x: 10, y: S * 0.8 }];
    for (const n of ['Belaya Rechka', 'Kostrovsk', 'Tikhaya Gavan', 'Zavodsk', 'Severomorsk']) {
      const s = settlements.find((q) => q.name === n);
      if (s) way.push({ x: s.x + s.r * 0.2, y: s.y - s.r * 0.75 });
    }
    way.push({ x: S * 0.93, y: 10 });
    let cells: number[] = [];
    for (let k = 0; k < way.length - 1; k++) {
      const a = way[k], b = way[k + 1];
      const p = nav.find(
        clamp(Math.floor(a.x / TILE / NAV_CELL), 0, NAV_GRID - 1), clamp(Math.floor(a.y / TILE / NAV_CELL), 0, NAV_GRID - 1),
        clamp(Math.floor(b.x / TILE / NAV_CELL), 0, NAV_GRID - 1), clamp(Math.floor(b.y / TILE / NAV_CELL), 0, NAV_GRID - 1), railCost, 600000, 1,
      );
      if (p) cells = cells.concat(k ? p.slice(1) : p);
    }
    if (cells.length > 10) {
      let pts = cells.filter((_, k) => k % 6 === 0 || k === cells.length - 1)
        .map((i) => ({ x: ((i % NAV_GRID) + 0.5) * NAV_CELL * TILE, y: (Math.floor(i / NAV_GRID) + 0.5) * NAV_CELL * TILE }));
      for (let k = 0; k < 4; k++) pts = chaikin(pts);
      pts = resample(pts, 8);
      const hs = pts.map((p) => Math.max(height[I(clamp(T(p.x), 0, N - 1), clamp(T(p.y), 0, N - 1))], 1));
      const sm = hs.map((_, k) => { let a = 0, n = 0; for (let j = -16; j <= 16; j++) { a += hs[clamp(k + j, 0, hs.length - 1)]; n++; } return a / n; });
      pts.forEach((p, k) => {
        const cx = p.x / TILE, cy = p.y / TILE;
        for (let oy = -3; oy <= 3; oy++) for (let ox = -3; ox <= 3; ox++) {
          const x = Math.floor(cx) + ox, y = Math.floor(cy) + oy;
          if (!inb(x, y)) continue;
          const i = I(x, y);
          if (isWaterTile(i)) continue;
          const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy) * TILE;
          height[i] = lerp(height[i], sm[k], 1 - smoothstep(6, 22, d));
          if (d < 12) tree[i] = Tree.None;
        }
      });
      markRoad(pts, 2.6, 3);
      rails.push({ pts });
    }
  }

  // ---------- 6. Towns, compounds, landmarks ----------
  onProgress?.('Building towns…');
  const buildings: Building[] = [];
  const pois: Poi[] = [];
  const fences: WorldData['fences'] = [];
  const patches: GroundPatch[] = [];
  const props: Prop[] = [];
  const isBlockedGround = (i: number) => ground[i] === Ground.Sea || ground[i] === Ground.River || ground[i] === Ground.Lake || ground[i] === Ground.Rock;

  const rectTiles = (cx: number, cy: number, w: number, d: number, rot: number, pad: number, fn: (x: number, y: number) => boolean | void) => {
    const c = Math.cos(rot), s = Math.sin(rot);
    const hw = w / 2 + pad, hd = d / 2 + pad;
    const ex = Math.abs(c) * hw + Math.abs(s) * hd, ey = Math.abs(s) * hw + Math.abs(c) * hd;
    const x0 = T(cx - ex), x1 = T(cx + ex), y0 = T(cy - ey), y1 = T(cy + ey);
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const dx = (x + 0.5) * TILE - cx, dy = (y + 0.5) * TILE - cy;
      const lx = dx * c + dy * s, ly = -dx * s + dy * c;
      if (Math.abs(lx) <= hw && Math.abs(ly) <= hd) if (fn(x, y) === false) return false;
    }
    return true;
  };

  // building footprints (oriented boxes) in a spatial hash for exact overlap tests
  const BC = 64;
  const bIndex = new Map<number, number[]>();
  const corners = (cx: number, cy: number, w: number, d: number, rot: number) => {
    const c = Math.cos(rot), s = Math.sin(rot), hw = w / 2, hd = d / 2;
    return [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]].map(([u, v]) => ({ x: cx + u * c - v * s, y: cy + u * s + v * c }));
  };
  const obbOverlap = (A: { x: number; y: number }[], B: { x: number; y: number }[]) => {
    for (const P of [A, B]) {
      for (let k = 0; k < 2; k++) {
        const nx = -(P[k + 1].y - P[k].y), ny = P[k + 1].x - P[k].x;
        let amin = Infinity, amax = -Infinity, bmin = Infinity, bmax = -Infinity;
        for (const p of A) { const v = p.x * nx + p.y * ny; amin = Math.min(amin, v); amax = Math.max(amax, v); }
        for (const p of B) { const v = p.x * nx + p.y * ny; bmin = Math.min(bmin, v); bmax = Math.max(bmax, v); }
        if (amax < bmin || bmax < amin) return false;
      }
    }
    return true;
  };
  const hits = (cx: number, cy: number, w: number, d: number, rot: number, pad: number) => {
    const A = corners(cx, cy, w + pad * 2, d + pad * 2, rot);
    const r = Math.hypot(w, d) / 2 + pad + 80;
    for (let gy = Math.floor((cy - r) / BC); gy <= Math.floor((cy + r) / BC); gy++) for (let gx = Math.floor((cx - r) / BC); gx <= Math.floor((cx + r) / BC); gx++) {
      const l = bIndex.get(gy * 4096 + gx);
      if (!l) continue;
      for (const id of l) {
        const b = buildings[id];
        if (Math.hypot(b.x - cx, b.y - cy) > (Math.hypot(w, d) + Math.hypot(b.w, b.d)) / 2 + pad) continue;
        if (obbOverlap(A, corners(b.x, b.y, b.w, b.d, b.rot))) return true;
      }
    }
    return false;
  };
  const canPlaceR = (cx: number, cy: number, w: number, d: number, rot: number, pad = 2, roadGap = 1.5) => {
    if (cx < 20 || cy < 20 || cx > S - 20 || cy > S - 20) return false;
    if (hits(cx, cy, w, d, rot, pad)) return false;
    const cs = corners(cx, cy, w, d, rot);
    const probes = [...cs, { x: cx, y: cy }];
    for (let k = 0; k < 4; k++) probes.push({ x: (cs[k].x + cs[(k + 1) % 4].x) / 2, y: (cs[k].y + cs[(k + 1) % 4].y) / 2 });
    for (const p of probes) {
      const tx = T(p.x), ty = T(p.y);
      if (!inb(tx, ty) || isBlockedGround(I(tx, ty))) return false;
      if (roadClear(p.x, p.y) < roadGap) return false;
    }
    return true;
  };

  const placeR = (type: BuildingType, cx: number, cy: number, rot: number, si: number, opts: { pad?: number; jitter?: number; groundKind?: Ground; roadGap?: number; force?: boolean } = {}): Building | null => {
    const sp = BUILDING_SPEC[type];
    const j = opts.jitter ?? (type === 'house' || type === 'woodHouse' || type === 'shed' ? 0.15 : 0.05);
    const w = sp.w * rng.range(1 - j, 1 + j), d = sp.d * rng.range(1 - j, 1 + j);
    if (!opts.force && !canPlaceR(cx, cy, w, d, rot, opts.pad ?? 2, opts.roadGap ?? 1.5)) return null;
    const id = buildings.length;
    let hs = 0, hn = 0;
    let minX = T(cx), minY = T(cy), maxX = minX, maxY = minY;
    rectTiles(cx, cy, w, d, rot, 0, (x, y) => {
      if (!inb(x, y)) return;
      const i = I(x, y);
      bmap[i] = id + 1;
      hs += height[i]; hn++;
      minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
    });
    if (!hn && inb(T(cx), T(cy))) { bmap[I(T(cx), T(cy))] = id + 1; hs = height[I(T(cx), T(cy))]; hn = 1; }
    const havg = hs / Math.max(1, hn);
    rectTiles(cx, cy, w, d, rot, 2, (x, y) => {
      if (!inb(x, y)) return;
      const i = I(x, y);
      tree[i] = Tree.None;
      if (bmap[i] === id + 1) height[i] = lerp(height[i], havg, 0.7);
      if (opts.groundKind !== undefined && !isBlockedGround(i) && (ground[i] === Ground.Forest || ground[i] === Ground.Grass || ground[i] === Ground.Marsh)) ground[i] = opts.groundKind;
    });
    const tall = type === 'apartment' ? 2.9 * rng.int(4, 9) + 0.5 : type === 'clinic' ? 3.4 * rng.int(2, 3) : type === 'hospital' ? 3.4 * rng.int(4, 6) : sp.h * rng.range(0.92, 1.1);
    const b: Building = {
      id, type, x: cx, y: cy, w, d, rot, h: tall, roof: sp.roof, style: rng.int(0, 7),
      tx: minX, ty: minY, tw: maxX - minX + 1, th: maxY - minY + 1,
      settlement: si, zone: 'residential', tier: 1, loot: [], lastSearched: -1, doorOpen: false, lootSpawnedAt: 0,
    };
    buildings.push(b);
    const r = Math.hypot(w, d) / 2;
    for (let gy = Math.floor((cy - r) / BC); gy <= Math.floor((cy + r) / BC); gy++) for (let gx = Math.floor((cx - r) / BC); gx <= Math.floor((cx + r) / BC); gx++) {
      const k = gy * 4096 + gx;
      let l = bIndex.get(k);
      if (!l) { l = []; bIndex.set(k, l); }
      l.push(id);
    }
    return b;
  };

  const addPoi = (kind: Poi['kind'], x: number, y: number) => {
    const tx = T(x), ty = T(y);
    if (!inb(tx, ty) || isBlockedGround(I(tx, ty)) || roadClear(x, y) < 0.5 || hits(x, y, 1, 1, 0, 0.5)) return false;
    pois.push({ id: pois.length, kind, x, y });
    return true;
  };
  const addProp = (kind: PropKind, x: number, y: number, rot: number, force = false) => {
    const tx = T(x), ty = T(y);
    if (!inb(tx, ty)) return false;
    if (!force && (isBlockedGround(I(tx, ty)) || roadClear(x, y) < 0.8 || hits(x, y, 3, 3, rot, 0.5))) return false;
    if (!force && props.some((p) => Math.abs(p.x - x) < 4 && Math.abs(p.y - y) < 4)) return false;
    props.push({ kind, x, y, rot, style: rng.int(0, 7) });
    return true;
  };
  const picket = (pts: { x: number; y: number }[]) => {
    for (let k = 0; k < pts.length - 1; k++) fences.push({ x1: pts[k].x, y1: pts[k].y, x2: pts[k + 1].x, y2: pts[k + 1].y, kind: 'picket' });
  };
  const walk = (pts: { x: number; y: number }[], step: () => number, fn: (x: number, y: number, ang: number) => void) => {
    let next = step() * rng.range(0, 1);
    let acc = 0;
    for (let k = 0; k < pts.length - 1; k++) {
      const a = pts[k], b = pts[k + 1];
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (!len) continue;
      const ang = Math.atan2(b.y - a.y, b.x - a.x);
      while (acc + len >= next) {
        const t = (next - acc) / len;
        fn(lerp(a.x, b.x, t), lerp(a.y, b.y, t), ang);
        next += step();
      }
      acc += len;
    }
  };
  const growStreet = (sx: number, sy: number, ang: number, maxLen: number, s: Settlement) => {
    const pts = [{ x: sx, y: sy }];
    let x = sx, y = sy, a = ang, len = 0;
    const turn = rng.range(-0.04, 0.04);
    while (len < maxLen) {
      a += turn + rng.range(-0.1, 0.1);
      x += Math.cos(a) * 10;
      y += Math.sin(a) * 10;
      len += 10;
      const tx = T(x), ty = T(y);
      if (!inb(tx, ty) || isBlockedGround(I(tx, ty)) || slopeAt(tx, ty) > 0.3 || road[I(tx, ty)] === 3) break;
      if (Math.hypot(x - s.x, y - s.y) > s.r * 1.1) break;
      pts.push({ x, y });
      if (len > 40 && roadClear(x, y) < -1) break;
    }
    return len >= 40 ? pts : null;
  };
  const pickCity = (f: number): BuildingType => {
    const r = rng.next();
    if (f < 0.3) return r < 0.45 ? 'apartment' : r < 0.65 ? 'shop' : r < 0.85 ? 'house' : 'garageRow';
    if (f < 0.55) return r < 0.2 ? 'apartment' : r < 0.62 ? 'house' : r < 0.86 ? 'woodHouse' : r < 0.93 ? 'shop' : 'garageRow';
    return r < 0.45 ? 'house' : r < 0.95 ? 'woodHouse' : 'garageRow';
  };
  const pickTown = (f: number): BuildingType => {
    const r = rng.next();
    if (f < 0.32) return r < 0.22 ? 'apartment' : r < 0.4 ? 'shop' : r < 0.9 ? 'house' : 'garageRow';
    if (f < 0.6) return r < 0.6 ? 'house' : r < 0.9 ? 'woodHouse' : 'shop';
    return r < 0.45 ? 'house' : 'woodHouse';
  };
  const pickVillage = (): BuildingType => {
    const r = rng.next();
    return r < 0.66 ? 'woodHouse' : r < 0.96 ? 'house' : 'shop';
  };
  const roadHalf = (k: Road['kind']) => (k === 'main' ? 3.4 : k === 'street' ? 2.6 : 1.7);

  const lineSettlement = (s: Settlement, si: number) => {
    const city = s.kind === 'city', town = s.kind === 'town';
    const near = () => {
      const c: { x: number; y: number; ang: number }[] = [];
      for (const r of roads) for (let k = 0; k < r.pts.length - 1; k++) {
        const p = r.pts[k];
        if (Math.hypot(p.x - s.x, p.y - s.y) < s.r * 0.85) c.push({ x: p.x, y: p.y, ang: Math.atan2(r.pts[k + 1].y - p.y, r.pts[k + 1].x - p.x) });
      }
      return c;
    };
    const nStreets = city ? 42 : town ? 16 : 6;
    for (let k = 0, tries = 0; k < nStreets && tries < nStreets * 6; tries++) {
      const c = near();
      const sp = c.length ? rng.pick(c) : { x: s.x, y: s.y, ang: rng.range(0, Math.PI * 2) };
      const ang = sp.ang + (rng.chance(0.5) ? 1 : -1) * (Math.PI / 2 + rng.range(-0.4, 0.4));
      const pts = growStreet(sp.x, sp.y, ang, rng.range(s.r * 0.3, s.r * 0.9), s);
      if (!pts) continue;
      const sm = chaikin(pts);
      roads.push({ kind: 'street', pts: sm });
      markRoad(sm, 2.6);
      k++;
    }
    const specials: BuildingType[] = [];
    if (city) specials.push('hospital', 'police', 'police', 'school', 'school', 'church', 'clinic', 'shop', 'shop');
    if (town) specials.push('police', 'clinic', 'school', 'church', 'apartment', 'apartment', 'shop');
    if (s.kind === 'village') { if (rng.chance(0.55)) specials.push('church'); specials.push('shop'); }
    const nearRoads = roads.filter((r) => r.pts.some((p) => Math.hypot(p.x - s.x, p.y - s.y) < s.r));
    const sidePts: { x: number; y: number; ang: number; half: number; d: number }[] = [];
    for (const r of nearRoads) walk(r.pts, () => 8, (x, y, ang) => {
      const d = Math.hypot(x - s.x, y - s.y);
      if (d < s.r) sidePts.push({ x, y, ang, half: roadHalf(r.kind), d });
    });
    sidePts.sort((a, b) => a.d - b.d);
    for (const sp of specials) {
      const spec = BUILDING_SPEC[sp];
      for (let k = 0; k < Math.min(sidePts.length, 220); k++) {
        const p = sidePts[Math.floor(k * 1.3) % Math.max(1, sidePts.length)];
        const side = rng.chance(0.5) ? 1 : -1;
        const nx = -Math.sin(p.ang) * side, ny = Math.cos(p.ang) * side;
        const off = p.half + rng.range(6, 14) + spec.d / 2;
        if (placeR(sp, p.x + nx * off, p.y + ny * off, p.ang + rng.range(-0.03, 0.03), si, { groundKind: Ground.Yard, roadGap: 3 })) {
          const fd = off - p.half - spec.d / 2;
          patches.push({ kind: 'concrete', x: p.x + nx * (p.half + fd / 2), y: p.y + ny * (p.half + fd / 2), w: spec.w * 0.9, d: fd, rot: p.ang });
          break;
        }
      }
    }
    // Soviet panel blocks in the centre stand in courtyards set back from the streets
    if (city || town) {
      const baseAng = sidePts[0]?.ang ?? 0;
      for (let k = 0, made = 0; k < 260 && made < (city ? 30 : 6); k++) {
        const a = rng.range(0, Math.PI * 2), d = rng.range(50, s.r * (city ? 0.62 : 0.4));
        const x = s.x + Math.cos(a) * d, y = s.y + Math.sin(a) * d;
        const ang = baseAng + (rng.chance(0.5) ? 0 : Math.PI / 2);
        if (placeR('apartment', x, y, ang, si, { pad: 12, roadGap: 7, groundKind: Ground.Yard })) {
          made++;
          patches.push({ kind: 'yard', x: x + Math.cos(ang + Math.PI / 2) * 16, y: y + Math.sin(ang + Math.PI / 2) * 16, w: 40, d: 16, rot: ang });
        }
      }
    }
    for (const r of nearRoads) {
      const half = roadHalf(r.kind);
      walk(r.pts, () => rng.range(12, 19), (x, y, ang) => {
        const f = Math.hypot(x - s.x, y - s.y) / s.r;
        if (f > 1.05) return;
        for (const side of [1, -1]) {
          const pBuild = (city ? 0.93 : town ? 0.9 : 0.82) * (1 - smoothstep(0.7, 1.05, f)) * (r.kind === 'main' && s.kind === 'village' ? 0.7 : 1);
          if (!rng.chance(pBuild)) continue;
          const type = city ? pickCity(f) : town ? pickTown(f) : pickVillage();
          const spec = BUILDING_SPEC[type];
          const nx = -Math.sin(ang) * side, ny = Math.cos(ang) * side;
          const setback = (city || town) && f < 0.4 ? rng.range(3, 7) : rng.range(4, 11);
          const off = half + setback + spec.d / 2;
          const rot = ang + rng.range(-0.07, 0.07) + (rng.chance(0.08) ? Math.PI / 2 : 0);
          const bx = x + nx * off, by = y + ny * off;
          const b = placeR(type, bx, by, rot, si, { groundKind: Ground.Yard });
          if (!b) continue;
          patches.push({ kind: 'dirt', x: x + nx * (half + setback / 2), y: y + ny * (half + setback / 2), w: 1.3, d: setback + 0.5, rot: ang });
          if (type === 'house' || type === 'woodHouse') {
            const gd = rng.range(14, 34), gw = b.w + rng.range(2, 10);
            const gx = bx + nx * (b.d / 2 + gd / 2 + 1), gy = by + ny * (b.d / 2 + gd / 2 + 1);
            if (!hits(gx, gy, gw, gd, ang, 0) && roadClear(gx, gy) > gd / 2) {
              patches.push({ kind: 'garden', x: gx, y: gy, w: gw, d: gd, rot: ang });
              rectTiles(gx, gy, gw, gd, ang, 0, (tx, ty) => { if (inb(tx, ty)) tree[I(tx, ty)] = hash2(tx, ty, 77) < 0.12 ? Tree.Oak : Tree.None; });
              if (rng.chance(0.65)) {
                // picket fence round house and garden, with a gate gap at the front
                const c = Math.cos(ang), sn = Math.sin(ang);
                const P = (u: number, v: number) => ({ x: bx + u * c + v * nx, y: by + u * sn + v * ny });
                const hw = Math.max(b.w, gw) / 2 + 1.5;
                const front = -(b.d / 2 + Math.min(setback - 1, 3.5));
                const back = b.d / 2 + gd + 1.5;
                picket([P(-hw, front), P(-1.4, front)]);
                picket([P(1.4, front), P(hw, front), P(hw, back), P(-hw, back), P(-hw, front)]);
              }
              if (rng.chance(0.45)) placeR('shed', gx + nx * (gd / 2 - 3) + Math.cos(ang) * (gw / 2 - 3), gy + ny * (gd / 2 - 3) + Math.sin(ang) * (gw / 2 - 3), ang, si, { pad: 0.5, roadGap: 1 });
              if (rng.chance(0.35)) addProp('woodpile', bx + Math.cos(ang) * (b.w / 2 + 1.5), by + Math.sin(ang) * (b.w / 2 + 1.5), ang + Math.PI / 2);
            }
          } else if (type === 'apartment' || type === 'shop') {
            patches.push({ kind: 'concrete', x: bx + nx * (b.d / 2 + 6), y: by + ny * (b.d / 2 + 6), w: b.w + 6, d: 10, rot: ang });
            if (rng.chance(0.3)) addProp('bench', bx + nx * (b.d / 2 + 3), by + ny * (b.d / 2 + 3), ang);
          }
        }
      });
    }
    const pumps = city ? 6 : town ? 3 : 2;
    for (let k = 0, tries = 0; k < pumps && tries < 400 && sidePts.length; tries++) {
      const p = sidePts[Math.floor(rng.next() * Math.min(sidePts.length, 30 + k * 60))];
      const side = rng.chance(0.5) ? 1 : -1;
      const x = p.x - Math.sin(p.ang) * side * (p.half + 2), y = p.y + Math.cos(p.ang) * side * (p.half + 2);
      if (pois.some((q) => Math.hypot(q.x - x, q.y - y) < 90)) continue;
      if (addPoi('waterPump', x, y)) k++;
    }
    const mains = sidePts.filter((p) => p.half > 3);
    for (let k = 0; k < 14 && mains.length; k++) {
      const p = rng.pick(mains);
      const side = rng.chance(0.5) ? 1 : -1;
      const nx = -Math.sin(p.ang) * side, ny = Math.cos(p.ang) * side;
      if (placeR('busStop', p.x + nx * (p.half + 2.5), p.y + ny * (p.half + 2.5), p.ang, si, { pad: 1, roadGap: 0.5 })) break;
    }
  };

  const fenceRect = (s: Settlement, toWorld: (u: number, v: number) => { x: number; y: number }, W: number, H: number, ang: number, si: number, towers: boolean) => {
    const cs = [toWorld(-W / 2, -H / 2), toWorld(W / 2, -H / 2), toWorld(W / 2, H / 2), toWorld(-W / 2, H / 2)];
    for (let k = 0; k < 4; k++) {
      const a = cs[k], b = cs[(k + 1) % 4];
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      const n = Math.ceil(len / 6);
      let start: { x: number; y: number } | null = null;
      for (let j = 0; j <= n; j++) {
        const p = { x: lerp(a.x, b.x, j / n), y: lerp(a.y, b.y, j / n) };
        const tx = T(p.x), ty = T(p.y);
        const blocked = !inb(tx, ty) || roadClear(p.x, p.y) < 1 || isBlockedGround(I(tx, ty));
        if (!blocked && !start) start = p;
        if ((blocked || j === n) && start) { fences.push({ x1: start.x, y1: start.y, x2: p.x, y2: p.y, kind: 'chain' }); start = null; }
      }
      if (!towers) continue;
      const nt = Math.max(2, Math.round(len / 120));
      for (let j = 0; j < nt; j++) {
        const t = (j + 0.5) / nt;
        const ux = lerp(a.x, b.x, t), uy = lerp(a.y, b.y, t);
        const inx = s.x - ux, iny = s.y - uy, il = Math.hypot(inx, iny) || 1;
        placeR('watchtower', ux + (inx / il) * 5, uy + (iny / il) * 5, ang, si, { pad: 0.5, jitter: 0, roadGap: 0.5 });
      }
    }
  };

  const compound = (s: Settlement, si: number) => {
    let ang = rng.range(0, Math.PI), bd = Infinity;
    for (const r of roads) for (let k = 0; k < r.pts.length - 1; k++) {
      const d = Math.hypot(r.pts[k].x - s.x, r.pts[k].y - s.y);
      if (d < bd) { bd = d; ang = Math.atan2(r.pts[k + 1].y - r.pts[k].y, r.pts[k + 1].x - r.pts[k].x); }
    }
    const W = s.kind === 'military' ? s.r * 1.1 : s.kind === 'industrial' ? s.r * 1.2 : 230;
    const H = s.kind === 'military' ? s.r * 0.85 : s.kind === 'industrial' ? s.r * 0.9 : 170;
    const c = Math.cos(ang), sn = Math.sin(ang);
    const toWorld = (u: number, v: number) => ({ x: s.x + u * c - v * sn, y: s.y + u * sn + v * c });
    const lots: { u0: number; v0: number; u1: number; v1: number }[] = [];
    const inner: [number, number, number, number][] = [];
    const split = (u0: number, v0: number, u1: number, v1: number, depth: number) => {
      const w = u1 - u0, h = v1 - v0;
      if ((w < 85 && h < 85) || depth > 5 || (depth >= 2 && w < 130 && h < 130 && rng.chance(0.25))) { lots.push({ u0, v0, u1, v1 }); return; }
      const gap = 12;
      if (w >= h) {
        const m = u0 + w * rng.range(0.36, 0.64);
        inner.push([m, v0, m, v1]);
        split(u0, v0, m - gap / 2, v1, depth + 1);
        split(m + gap / 2, v0, u1, v1, depth + 1);
      } else {
        const m = v0 + h * rng.range(0.36, 0.64);
        inner.push([u0, m, u1, m]);
        split(u0, v0, u1, m - gap / 2, depth + 1);
        split(u0, m + gap / 2, u1, v1, depth + 1);
      }
    };
    split(-W / 2, -H / 2, W / 2, H / 2, 0);
    for (const [u0, v0, u1, v1] of inner) {
      const pts: { x: number; y: number }[] = [];
      const n = Math.ceil(Math.hypot(u1 - u0, v1 - v0) / 10);
      for (let k = 0; k <= n; k++) {
        const p = toWorld(lerp(u0, u1, k / n), lerp(v0, v1, k / n));
        const tx = T(p.x), ty = T(p.y);
        if (!inb(tx, ty) || isBlockedGround(I(tx, ty)) || road[I(tx, ty)] === 3) { if (pts.length > 3) break; pts.length = 0; continue; }
        pts.push(p);
      }
      if (pts.length > 3) { roads.push({ kind: 'street', pts }); markRoad(pts, 2.6); }
    }
    type Lot = { b: BuildingType[]; props: PropKind[]; n: [number, number]; surface?: GroundPatch['kind'] };
    const lotTypes: Lot[] = s.kind === 'military' ? [
      { b: ['barracks', 'barracks'], props: ['sandbags', 'crates', 'barrels'], n: [2, 5] },
      { b: ['hq'], props: ['sandbags', 'blocks', 'crates'], n: [3, 6] },
      { b: ['garageRow', 'garageRow'], props: ['wreckTruck', 'wreckTruck', 'barrels', 'crates'], n: [3, 7] },
      { b: ['tent', 'tent', 'tent', 'tent', 'tent'], props: ['crates', 'sandbags', 'barrels'], n: [2, 5] },
      { b: ['warehouse'], props: ['container', 'container', 'crates', 'pallets'], n: [3, 7] },
      { b: ['barracks', 'tent', 'tent'], props: ['sandbags', 'crates'], n: [2, 4] },
      { b: [], props: ['wreckTruck', 'wreckTruck', 'wreckTruck', 'barrels', 'container'], n: [5, 9] },
      { b: [], props: [], n: [0, 0], surface: 'helipad' },
    ] : s.kind === 'industrial' ? [
      { b: ['factory'], props: ['pipes', 'barrels', 'pallets', 'crates'], n: [3, 7] },
      { b: ['warehouse', 'shed'], props: ['container', 'pallets', 'crates', 'wreckTruck'], n: [3, 7] },
      { b: ['warehouse'], props: ['container', 'container', 'pallets'], n: [3, 8] },
      { b: ['garageRow', 'garage', 'garage'], props: ['wreckCar', 'wreckCar', 'barrels', 'blocks'], n: [3, 6] },
      { b: ['tractorShed', 'shed'], props: ['pipes', 'blocks', 'barrels'], n: [3, 6] },
      { b: [], props: ['tank', 'tank', 'tank', 'pipes', 'barrels'], n: [4, 7] },
      { b: [], props: ['container', 'container', 'container', 'container', 'crane'], n: [7, 12] },
      { b: ['factory', 'shed'], props: ['pipes', 'blocks', 'wreckTruck'], n: [2, 5] },
    ] : [
      { b: ['cowshed'], props: ['hay', 'pallets', 'barrels'], n: [2, 5] },
      { b: ['cowshed', 'silo', 'silo'], props: ['hay', 'tractor'], n: [2, 4] },
      { b: ['barn', 'shed'], props: ['hay', 'hay', 'tractor', 'wreckCar'], n: [3, 6] },
      { b: ['tractorShed'], props: ['tractor', 'tractor', 'barrels', 'wreckTruck'], n: [3, 6] },
      { b: ['woodHouse', 'shed', 'shed'], props: ['pallets', 'barrels', 'wreckCar', 'woodpile'], n: [2, 4] },
      { b: [], props: ['hay', 'hay', 'hay', 'hay', 'tractor'], n: [6, 11], surface: 'dirt' },
    ];
    const gKind = s.kind === 'farm' ? Ground.Yard : Ground.Concrete;
    lots.forEach((L, li) => {
      const cu = (L.u0 + L.u1) / 2, cv = (L.v0 + L.v1) / 2;
      const lw = L.u1 - L.u0 - 3, lh = L.v1 - L.v0 - 3;
      const lot = li < lotTypes.length ? lotTypes[li] : rng.pick(lotTypes.filter((l) => !l.surface));
      const centre = toWorld(cu, cv);
      const tx = T(centre.x), ty = T(centre.y);
      if (!inb(tx, ty) || isBlockedGround(I(tx, ty))) return;
      const overgrown = rng.chance(0.18);
      const surface: GroundPatch['kind'] = lot.surface ?? (s.kind === 'farm' ? 'yard' : rng.chance(0.75) ? 'concrete' : 'dirt');
      patches.push({ kind: surface === 'helipad' ? 'concrete' : surface, x: centre.x, y: centre.y, w: lw, d: lh, rot: ang });
      if (surface === 'helipad') patches.push({ kind: 'helipad', x: centre.x, y: centre.y, w: 22, d: 22, rot: ang });
      rectTiles(centre.x, centre.y, lw, lh, ang, 0, (x, y) => {
        if (!inb(x, y)) return;
        const i = I(x, y);
        if (isBlockedGround(i)) return;
        ground[i] = gKind;
        tree[i] = overgrown && hash2(x, y, 31) < 0.12 ? (hash2(x, y, 32) < 0.5 ? Tree.Bush : Tree.Birch) : Tree.None;
      });
      const reps = Math.max(1, Math.round((lw * lh) / 4200));
      const blist: BuildingType[] = [];
      for (let r2 = 0; r2 < reps; r2++) blist.push(...lot.b);
      for (const t of blist) {
        const sp = BUILDING_SPEC[t];
        for (let k = 0; k < 14; k++) {
          const turn = rng.chance(0.5) ? Math.PI / 2 : 0;
          const ew = turn ? sp.d : sp.w, eh = turn ? sp.w : sp.d;
          if (ew > lw - 4 || eh > lh - 4) { if (k > 6) break; continue; }
          const p = toWorld(cu + rng.range(-(lw - ew) / 2 + 2, (lw - ew) / 2 - 2), cv + rng.range(-(lh - eh) / 2 + 2, (lh - eh) / 2 - 2));
          if (placeR(t, p.x, p.y, ang + turn + rng.range(-0.02, 0.02), si, { pad: 3, jitter: 0.06, roadGap: 2 })) break;
        }
      }
      const np = Math.round(rng.int(lot.n[0], lot.n[1]) * Math.max(1, (lw * lh) / 4500));
      for (let k = 0, tries = 0; k < np && tries < np * 6; tries++) {
        const p = toWorld(cu + rng.range(-lw / 2 + 3, lw / 2 - 3), cv + rng.range(-lh / 2 + 3, lh / 2 - 3));
        const turn = rng.chance(0.6) ? (rng.chance(0.5) ? Math.PI / 2 : 0) : rng.range(0, Math.PI);
        if (addProp(rng.pick(lot.props), p.x, p.y, ang + turn)) k++;
      }
    });
    if (s.kind === 'military') fenceRect(s, toWorld, W, H, ang, si, true);
    if (s.kind === 'farm') { const p = toWorld(W / 2 - 15, H / 2 - 15); addPoi('well', p.x, p.y); }
    else { const pp = toWorld(rng.range(-60, 60), rng.range(-40, 40)); addPoi('waterPump', pp.x, pp.y); }
  };

  const airfield = (s: Settlement, si: number) => {
    let bestA = 0, bs = Infinity;
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI;
      let v = 0;
      for (let t = -1; t <= 1; t += 0.25) {
        const tx = clamp(T(s.x + Math.cos(a) * t * s.r), 0, N - 1), ty = clamp(T(s.y + Math.sin(a) * t * s.r), 0, N - 1);
        v += Math.abs(height[I(tx, ty)] - height[I(T(s.x), T(s.y))]) + (isWaterTile(I(tx, ty)) ? 200 : 0);
      }
      if (v < bs) { bs = v; bestA = a; }
    }
    const ang = bestA;
    const c = Math.cos(ang), sn = Math.sin(ang);
    const toWorld = (u: number, v: number) => ({ x: s.x + u * c - v * sn, y: s.y + u * sn + v * c });
    const L = s.r * 1.7, Wd = s.r > 700 ? 45 : 30;
    const h0 = height[I(T(s.x), T(s.y))];
    rectTiles(s.x, s.y, L + 40, Wd + 480, ang, 0, (x, y) => {
      if (!inb(x, y)) return;
      const i = I(x, y);
      if (isBlockedGround(i)) return;
      height[i] = lerp(height[i], h0, 0.92);
      tree[i] = Tree.None;
      ground[i] = Ground.Grass;
    });
    patches.push({ kind: 'concrete', x: s.x, y: s.y, w: L, d: Wd, rot: ang });
    rectTiles(s.x, s.y, L, Wd, ang, 0, (x, y) => { if (inb(x, y)) ground[I(x, y)] = Ground.Concrete; });
    const tw = toWorld(0, Wd / 2 + 55);
    patches.push({ kind: 'concrete', x: tw.x, y: tw.y, w: L * 0.6, d: 14, rot: ang });
    const apron = toWorld(-L * 0.12, Wd / 2 + 105);
    patches.push({ kind: 'concrete', x: apron.x, y: apron.y, w: L * 0.45, d: 80, rot: ang });
    rectTiles(apron.x, apron.y, L * 0.45, 80, ang, 0, (x, y) => { if (inb(x, y)) ground[I(x, y)] = Ground.Concrete; });
    for (const u of [-0.25, 0.25]) { const p = toWorld(u * L, Wd / 2 + 28); patches.push({ kind: 'concrete', x: p.x, y: p.y, w: 14, d: 56, rot: ang }); }
    const nh = s.r > 700 ? 5 : 2;
    for (let k = 0; k < nh; k++) { const p = toWorld(-L * 0.32 + k * 60, Wd / 2 + 175); placeR('hangar', p.x, p.y, ang, si, { pad: 4, roadGap: 0.5, jitter: 0.03, groundKind: Ground.Concrete }); }
    const ct = toWorld(L * 0.16, Wd / 2 + 150);
    placeR('controlTower', ct.x, ct.y, ang, si, { pad: 3, roadGap: 0.5 });
    if (s.r > 700) {
      for (let k = 0; k < 4; k++) { const p = toWorld(L * 0.24 + k * 46, Wd / 2 + 190); placeR('barracks', p.x, p.y, ang, si, { pad: 3, roadGap: 0.5 }); }
      for (let k = 0; k < 8; k++) { const p = toWorld(L * 0.25 + (k % 4) * 14, Wd / 2 + 230 + Math.floor(k / 4) * 12); placeR('tent', p.x, p.y, ang, si, { pad: 1, roadGap: 0.5 }); }
    }
    for (let k = 0; k < (s.r > 700 ? 14 : 6); k++) {
      const p = toWorld(rng.range(-L * 0.3, L * 0.3), Wd / 2 + rng.range(80, 140));
      addProp(rng.pick(['wreckTruck', 'barrels', 'crates', 'container', 'sandbags'] as PropKind[]), p.x, p.y, ang + rng.pick([0, Math.PI / 2]));
    }
    // clear and level everything inside the perimeter
    rectTiles(s.x, s.y, L + 60, Wd + 520, ang, 0, (x, y) => { if (inb(x, y) && !isBlockedGround(I(x, y)) && !bmap[I(x, y)]) { tree[I(x, y)] = Tree.None; if (ground[I(x, y)] === Ground.Forest) ground[I(x, y)] = Ground.Grass; } });
    fenceRect(s, toWorld, L + 60, Wd + 520, ang, si, s.r > 700);
    const pp = toWorld(L * 0.1, Wd / 2 + 130);
    addPoi('waterPump', pp.x, pp.y);
  };

  const castle = (s: Settlement, si: number) => {
    const ang = rng.range(0, Math.PI);
    rectTiles(s.x, s.y, 120, 120, ang, 0, (x, y) => { if (inb(x, y) && !isBlockedGround(I(x, y))) { tree[I(x, y)] = hash2(x, y, 5) < 0.06 ? Tree.Bush : Tree.None; ground[I(x, y)] = Ground.Rock; } });
    placeR('castleKeep', s.x, s.y, ang, si, { force: true });
    const R = 46;
    const ring: { x: number; y: number }[] = [];
    for (let k = 0; k <= 10; k++) {
      const a = ang + (k / 10) * Math.PI * 2;
      const rr = R * (k % 2 ? 1.08 : 0.94);
      ring.push({ x: s.x + Math.cos(a) * rr, y: s.y + Math.sin(a) * rr });
    }
    for (let k = 0; k < ring.length - 1; k++) {
      if (k === 3 || rng.chance(0.25)) continue;
      fences.push({ x1: ring[k].x, y1: ring[k].y, x2: ring[k + 1].x, y2: ring[k + 1].y, kind: 'stone' });
      if (k % 2 === 0) placeR('castleTower', ring[k].x, ring[k].y, ang + k, si, { force: true });
    }
    patches.push({ kind: 'dirt', x: s.x, y: s.y, w: 70, d: 70, rot: ang });
  };

  const radio = (s: Settlement, si: number) => {
    const ang = rng.range(0, Math.PI);
    const c = Math.cos(ang), sn = Math.sin(ang);
    const toWorld = (u: number, v: number) => ({ x: s.x + u * c - v * sn, y: s.y + u * sn + v * c });
    const h0 = height[I(T(s.x), T(s.y))];
    rectTiles(s.x, s.y, 120, 100, ang, 0, (x, y) => { if (inb(x, y)) { const i = I(x, y); height[i] = lerp(height[i], h0, 0.85); tree[i] = Tree.None; if (!isBlockedGround(i)) ground[i] = Ground.Concrete; } });
    patches.push({ kind: 'concrete', x: s.x, y: s.y, w: 110, d: 90, rot: ang });
    placeR('radioMast', s.x, s.y, 0, si, { force: true });
    for (const [u, v, t] of [[-30, -25, 'bunker'], [28, -20, 'bunker'], [-28, 25, 'hq'], [30, 28, 'garageRow']] as [number, number, BuildingType][]) {
      const p = toWorld(u, v);
      placeR(t, p.x, p.y, ang, si, { pad: 2, roadGap: 0.5, force: true });
    }
    for (let k = 0; k < 6; k++) { const p = toWorld(rng.range(-45, 45), rng.range(-38, 38)); addProp(rng.pick(['sandbags', 'crates', 'barrels', 'wreckTruck'] as PropKind[]), p.x, p.y, ang); }
    fenceRect(s, toWorld, 120, 100, ang, si, true);
  };

  const wreck = (s: Settlement, si: number) => {
    let ang = 0;
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      const x = clamp(T(s.x + Math.cos(a) * 200), 0, N - 1), y = clamp(T(s.y + Math.sin(a) * 200), 0, N - 1);
      if (height[I(x, y)] > 2) { ang = a; break; }
    }
    const cx = s.x - Math.cos(ang) * 40, cy = s.y - Math.sin(ang) * 40;
    rectTiles(cx, cy, 160, 30, ang, 0, (x, y) => { if (inb(x, y)) { const i = I(x, y); ground[i] = Ground.Beach; height[i] = Math.max(height[i], 0.6); } });
    placeR('ship', cx, cy, ang + 0.12, si, { force: true });
    for (let k = 0; k < 10; k++) {
      const a = ang + rng.range(-1.2, 1.2), d = rng.range(70, 140);
      addProp('container', cx + Math.cos(a) * d, cy + Math.sin(a) * d, rng.range(0, Math.PI), true);
    }
  };

  // railway stations where the line passes towns, freight wagons near industry
  for (const r of rails) {
    for (const t of settlements.filter((q) => q.kind === 'city' || q.kind === 'town')) {
      let bi = -1, bd2 = Infinity;
      r.pts.forEach((p, k) => { const d = Math.hypot(p.x - t.x, p.y - t.y); if (d < bd2) { bd2 = d; bi = k; } });
      if (bd2 > t.r * 1.3 || bi < 3 || bi > r.pts.length - 4) continue;
      const p = r.pts[bi], q = r.pts[bi + 1];
      const ang = Math.atan2(q.y - p.y, q.x - p.x);
      const side = ((t.x - p.x) * -Math.sin(ang) + (t.y - p.y) * Math.cos(ang)) > 0 ? 1 : -1;
      const nx = -Math.sin(ang) * side, ny = Math.cos(ang) * side;
      patches.push({ kind: 'platform', x: p.x + nx * 5.5, y: p.y + ny * 5.5, w: 80, d: 4.5, rot: ang });
      for (let k = 0; k < 6; k++) if (placeR('station', p.x + nx * (16 + k * 2), p.y + ny * (16 + k * 2), ang, settlements.indexOf(t), { groundKind: Ground.Yard, roadGap: 1 })) break;
    }
    const inds = settlements.filter((q) => q.kind === 'industrial');
    let wag = 0;
    r.pts.forEach((p, k) => {
      if (wag >= 16 || k >= r.pts.length - 1) return;
      const nearInd = inds.some((ind) => Math.hypot(p.x - ind.x, p.y - ind.y) < ind.r * 1.4);
      if ((nearInd && k % 2 === 0) || rng.chance(0.002)) {
        const q = r.pts[k + 1];
        if (!props.some((o) => o.kind === 'wagon' && Math.hypot(o.x - p.x, o.y - p.y) < 15)) { props.push({ kind: 'wagon', x: p.x, y: p.y, rot: Math.atan2(q.y - p.y, q.x - p.x), style: rng.int(0, 7) }); wag++; }
      }
    });
  }
  const order = settlements.map((s, i) => ({ s, i })).sort((a, b) => b.s.r - a.s.r);
  for (const { s, i } of order) {
    onProgress?.(`Building ${s.name}…`);
    switch (s.kind) {
      case 'city': case 'town': case 'village': lineSettlement(s, i); break;
      case 'industrial': case 'military': case 'farm': compound(s, i); break;
      case 'airfield': airfield(s, i); break;
      case 'castle': castle(s, i); break;
      case 'radio': radio(s, i); break;
      case 'wreck': wreck(s, i); break;
      case 'hunting': {
        patches.push({ kind: 'dirt', x: s.x, y: s.y, w: 26, d: 20, rot: rng.range(0, Math.PI) });
        rectTiles(s.x, s.y, 30, 30, 0, 0, (x, y) => { if (inb(x, y)) tree[I(x, y)] = Tree.None; });
        for (let k = 0; k < 20 && !placeR('huntingShack', s.x + rng.range(-8, 8), s.y + rng.range(-8, 8), rng.range(0, Math.PI), i, { roadGap: 0.5 }); k++);
        addProp('woodpile', s.x + rng.range(-10, 10), s.y + rng.range(-10, 10), rng.range(0, Math.PI));
        for (let k = 0, t = 0; k < 3 && t < 40; t++) {
          const a = rng.range(0, Math.PI * 2), d = rng.range(40, 100);
          if (placeR('huntingStand', s.x + Math.cos(a) * d, s.y + Math.sin(a) * d, rng.range(0, Math.PI), i, { pad: 0.5, roadGap: 0.5 })) k++;
        }
      }
    }
  }

  // abandoned cars along roads
  for (let k = 0, tries = 0; k < 260 && tries < 9000; tries++) {
    const r = rng.pick(roads);
    if (r.kind === 'dirt' && rng.chance(0.7)) continue;
    const i0 = rng.int(0, r.pts.length - 2);
    const p = r.pts[i0], q = r.pts[i0 + 1];
    const ang = Math.atan2(q.y - p.y, q.x - p.x);
    const side = rng.chance(0.5) ? 1 : -1;
    const off = (r.kind === 'main' ? 2.2 : 1.8) * side;
    const x = p.x - Math.sin(ang) * off, y = p.y + Math.cos(ang) * off;
    if (props.some((o) => Math.hypot(o.x - x, o.y - y) < 60)) continue;
    props.push({ kind: rng.chance(0.82) ? 'wreckCar' : 'wreckTruck', x, y, rot: ang + rng.range(-0.3, 0.3) + (rng.chance(0.3) ? Math.PI : 0), style: rng.int(0, 7) });
    k++;
  }
  // dead power lines: wooden poles along main roads
  for (const r of roads) {
    if (r.kind !== 'main') continue;
    const side = rng.chance(0.5) ? 1 : -1;
    walk(r.pts, () => 45, (x, y, ang) => {
      const px = x - Math.sin(ang) * side * 7, py = y + Math.cos(ang) * side * 7;
      const tx = T(px), ty = T(py);
      if (!inb(tx, ty) || isBlockedGround(I(tx, ty)) || bmap[I(tx, ty)]) return;
      props.push({ kind: 'pole', x: px, y: py, rot: ang, style: 0 });
    });
  }

  // Fuel stations beside main roads, between settlements
  const mainRoads = roads.filter((r) => r.kind === 'main' && r.pts.length > 20);
  for (let k = 0, made = 0; k < mainRoads.length * 4 && made < 10 && mainRoads.length; k++) {
    const r = mainRoads[(k * 7 + 3) % mainRoads.length];
    const i0 = Math.floor(r.pts.length * rng.range(0.2, 0.8));
    const p = r.pts[i0], q = r.pts[Math.min(r.pts.length - 1, i0 + 1)];
    if (settlements.some((s) => Math.hypot(s.x - p.x, s.y - p.y) < s.r + 80)) continue;
    if (pois.some((o) => o.kind === 'fuelPump' && Math.hypot(o.x - p.x, o.y - p.y) < 2500)) continue;
    const ang = Math.atan2(q.y - p.y, q.x - p.x);
    const side = rng.chance(0.5) ? 1 : -1;
    const nx = -Math.sin(ang) * side, ny = Math.cos(ang) * side;
    if (!placeR('fuelStation', p.x + nx * 22, p.y + ny * 22, ang, -1, { groundKind: Ground.Concrete, roadGap: 3 })) continue;
    patches.push({ kind: 'concrete', x: p.x + nx * 12, y: p.y + ny * 12, w: 36, d: 15, rot: ang });
    addPoi('fuelPump', p.x + nx * 10 - Math.cos(ang) * 3, p.y + ny * 10 - Math.sin(ang) * 3);
    addPoi('fuelPump', p.x + nx * 10 + Math.cos(ang) * 3, p.y + ny * 10 + Math.sin(ang) * 3);
    made++;
  }

  // Scattered hunting stands at forest edges
  for (let k = 0, tries = 0; k < 70 && tries < 20000; tries++) {
    const x = rng.int(10, N - 10), y = rng.int(10, N - 10);
    if (ground[I(x, y)] !== Ground.Grass) continue;
    let forest = 0;
    for (let oy = -2; oy <= 2; oy++) for (let ox = -2; ox <= 2; ox++) if (ground[I(x + ox, y + oy)] === Ground.Forest) forest++;
    if (forest < 7 || forest > 17) continue;
    if (settlements.some((s) => Math.hypot(s.x / TILE - x, s.y / TILE - y) < s.r / TILE + 20)) continue;
    if (placeR('huntingStand', (x + 0.5) * TILE, (y + 0.5) * TILE, rng.range(0, Math.PI), -1, { pad: 0.5, roadGap: 0.5 })) k++;
  }

  // ---------- 7. Field patchwork (warped Voronoi strips), tree lines, dirt tracks ----------
  onProgress?.('Ploughing fields…');
  const fieldMap = new Uint16Array(N * N);
  const fields: Field[] = [];
  const seeds: { x: number; y: number }[] = [];
  const farmland = settlements.filter((s) => s.kind === 'farm' || s.kind === 'village' || s.kind === 'town' || s.kind === 'city');
  const SB = 256;
  const sBuckets = new Map<number, number[]>();
  for (let t = 0; t < 60000 && seeds.length < 3200; t++) {
    const x = rng.int(4, N - 5), y = rng.int(4, N - 5);
    const i = I(x, y);
    if (ground[i] !== Ground.Grass || slopeAt(x, y) > 0.1 || coastD[i] < 500) continue;
    const mx = x * TILE, my = y * TILE;
    if (!farmland.some((s) => { const d = Math.hypot(s.x - mx, s.y - my); return d > s.r * 0.8 && d < (s.kind === 'farm' ? 1500 : s.kind === 'city' ? 1400 : 1000); })) continue;
    const spacing = rng.range(90, 190);
    const bx = Math.floor(mx / SB), by = Math.floor(my / SB);
    let clash = false;
    for (let oy = -1; oy <= 1 && !clash; oy++) for (let ox = -1; ox <= 1 && !clash; ox++) {
      for (const k of sBuckets.get((by + oy) * 4096 + bx + ox) ?? []) if (Math.hypot(seeds[k].x - mx, seeds[k].y - my) < spacing) { clash = true; break; }
    }
    if (clash) continue;
    let open = 0;
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2;
      const qx = clamp(Math.round(x + Math.cos(a) * 8), 0, N - 1), qy = clamp(Math.round(y + Math.sin(a) * 8), 0, N - 1);
      if (ground[I(qx, qy)] === Ground.Grass) open++;
    }
    if (open < 8) continue;
    const key = by * 4096 + bx;
    if (!sBuckets.has(key)) sBuckets.set(key, []);
    sBuckets.get(key)!.push(seeds.length);
    seeds.push({ x: mx, y: my });
    const crops: { w: number; v: Field['crop'] }[] = [
      { w: 3, v: 'wheat' }, { w: 2, v: 'barley' }, { w: 3, v: 'green' }, { w: 2.5, v: 'ploughed' },
      { w: 3, v: 'fallow' }, { w: 1.5, v: 'hay' }, { w: 1, v: 'potato' }, { w: 5, v: 'meadow' },
    ];
    const ang = (nS.noise(mx * 0.0004 + 7, my * 0.0004 + 3) + 1) * Math.PI + rng.range(-0.25, 0.25);
    fields.push({ crop: rng.weighted(crops)!, angle: ang, tone: rng.next() });
  }
  const nW = new Noise2D(seed + 91);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const i = I(x, y);
    if (ground[i] !== Ground.Grass || bmap[i] || road[i] || slopeAt(x, y) > 0.18) continue;
    const wx = (x + 0.5) * TILE + nW.noise(x * 0.012, y * 0.012) * 24, wy = (y + 0.5) * TILE + nW.noise(x * 0.012 + 50, y * 0.012) * 24;
    const bx = Math.floor(wx / SB), by = Math.floor(wy / SB);
    let best = -1, bd = 150, second = 1e9;
    for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
      const list = sBuckets.get((by + oy) * 4096 + bx + ox);
      if (!list) continue;
      for (const k of list) {
        const ddx = wx - seeds[k].x, ddy = wy - seeds[k].y;
        if (ddx * ddx + ddy * ddy > 400 * 400) continue;
        const fa = fields[k].angle;
        const along = ddx * Math.cos(fa) + ddy * Math.sin(fa), across = -ddx * Math.sin(fa) + ddy * Math.cos(fa);
        const d = Math.hypot(along / 2.4, across);
        if (d < bd) { second = bd; bd = d; best = k; } else if (d < second) second = d;
      }
    }
    if (best < 0 || second - bd < 4) continue;
    fieldMap[i] = best + 1;
    ground[i] = Ground.Field;
    tree[i] = Tree.None;
  }
  const treeline = fields.map(() => rng.chance(0.35));
  for (let y = 1; y < N - 1; y++) for (let x = 1; x < N - 1; x++) {
    const i = I(x, y);
    if (fieldMap[i] || ground[i] !== Ground.Grass || bmap[i] || road[i]) continue;
    const nb = fieldMap[I(x + 1, y)] || fieldMap[I(x - 1, y)] || fieldMap[I(x, y + 1)] || fieldMap[I(x, y - 1)];
    if (nb && treeline[nb - 1] && hash2(x, y, seed + 5) < 0.7) tree[i] = hash2(x, y, seed + 6) < 0.65 ? Tree.Birch : Tree.Bush;
  }
  const trackCost = (x: number, y: number) => {
    const i = navTile(x, y);
    if (ground[i] === Ground.Sea || ground[i] === Ground.Lake) return Infinity;
    if (road[i] === 1 || road[i] === 2) return 0.4;
    let c = 1 + slopeAt(x * NAV_CELL, y * NAV_CELL) * 12;
    if (ground[i] === Ground.River) c += 40;
    else if (ground[i] === Ground.Forest) c += 2.5;
    else if (ground[i] === Ground.Rock) c += 20;
    else if (bmap[i]) c += 50;
    else if (fieldMap[i]) c += 0.4;
    if (road[i] === 3) c += 8;
    return c;
  };
  for (const s of farmland) {
    const n = s.kind === 'farm' ? 4 : s.kind === 'village' ? 2 : 3;
    for (let k = 0; k < n; k++) {
      const cands = seeds.filter((q) => { const d = Math.hypot(q.x - s.x, q.y - s.y); return d > 300 && d < 1200; });
      if (!cands.length) break;
      const to = rng.pick(cands);
      const p = nav.find(
        clamp(Math.floor(s.x / TILE / NAV_CELL), 0, NAV_GRID - 1), clamp(Math.floor(s.y / TILE / NAV_CELL), 0, NAV_GRID - 1),
        clamp(Math.floor(to.x / TILE / NAV_CELL), 0, NAV_GRID - 1), clamp(Math.floor(to.y / TILE / NAV_CELL), 0, NAV_GRID - 1), trackCost, 60000, 0.4,
      );
      if (!p || p.length < 4) continue;
      let pts = p.filter((_, j) => j % 2 === 0 || j === p.length - 1)
        .map((i) => ({ x: ((i % NAV_GRID) + 0.5) * NAV_CELL * TILE + rng.range(-3, 3), y: (Math.floor(i / NAV_GRID) + 0.5) * NAV_CELL * TILE + rng.range(-3, 3) }));
      pts = chaikin(chaikin(pts));
      pts = chaikin(meander(pts, 8, 70, nS, s.x * 0.002 + to.y * 0.001, 6, (x, y) => { const tx = T(x), ty = T(y); return inb(tx, ty) && !isWaterTile(I(tx, ty)); }));
      roads.push({ kind: 'dirt', pts });
      markRoad(pts, 1.5);
    }
  }
  for (const r of roads) {
    if (r.kind !== 'main') continue;
    for (let k = 1; k < r.pts.length - 1; k++) {
      const a = r.pts[k - 1], b = r.pts[k + 1];
      const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1;
      for (const side of [1, -1]) {
        const px = r.pts[k].x + (-dy / len) * side * 11, py = r.pts[k].y + (dx / len) * side * 11;
        const tx = T(px), ty = T(py);
        if (!inb(tx, ty)) continue;
        const i = I(tx, ty);
        if (ground[i] === Ground.Grass && !road[i] && !bmap[i] && hash2(tx, ty, seed + 8) < 0.4) tree[i] = Tree.Birch;
      }
    }
  }
  for (let k = 0, tries = 0; k < 40 && tries < 6000; tries++) {
    const r = rng.pick(roads);
    if (r.kind === 'street') continue;
    const p = rng.pick(r.pts);
    const x = p.x + rng.pick([-9, 9]), y = p.y + rng.pick([-9, 9]);
    if (pois.some((q) => Math.hypot(q.x - x, q.y - y) < 700)) continue;
    if (addPoi('well', x, y)) k++;
  }

  // ---------- 8. Loot zones ----------
  onProgress?.('Painting loot zones…');
  const zones = defaultZoneGrid(ground, coastD, settlements, buildings);
  return {
    seed, height, ground, tree, road, bmap, zones, zonesDefault: zones.slice(), buildings, pois, settlements, roads, fences,
    fieldMap, fields, patches, props, rails,
  };
}

export function defaultZoneGrid(ground: Uint8Array, coastD: Float32Array, settlements: Settlement[], buildings: Building[]): Uint8Array {
  const zones = new Uint8Array(ZONE_GRID * ZONE_GRID);
  for (let zy = 0; zy < ZONE_GRID; zy++) for (let zx = 0; zx < ZONE_GRID; zx++) {
    let forest = 0, total = 0, coast = 0;
    for (let y = zy * ZONE_CELL; y < (zy + 1) * ZONE_CELL; y += 2) for (let x = zx * ZONE_CELL; x < (zx + 1) * ZONE_CELL; x += 2) {
      const i = I(x, y);
      total++;
      if (ground[i] === Ground.Forest) forest++;
      if (coastD[i] < 700) coast++;
    }
    let z: Parameters<typeof zoneIndex>[0] = 'rural';
    if (coast > total * 0.4) z = 'coastal';
    else if (forest > total * 0.55) z = 'hunting';
    zones[zy * ZONE_GRID + zx] = zoneIndex(z);
  }
  const paint = (x: number, y: number, r: number, z: Parameters<typeof zoneIndex>[0]) => {
    const c = ZONE_CELL * TILE;
    for (let zy = Math.max(0, Math.floor((y - r) / c)); zy <= Math.min(ZONE_GRID - 1, Math.floor((y + r) / c)); zy++) {
      for (let zx = Math.max(0, Math.floor((x - r) / c)); zx <= Math.min(ZONE_GRID - 1, Math.floor((x + r) / c)); zx++) {
        if (Math.hypot((zx + 0.5) * c - x, (zy + 0.5) * c - y) <= r) zones[zy * ZONE_GRID + zx] = zoneIndex(z);
      }
    }
  };
  for (const s of settlements) {
    if (s.kind === 'city' || s.kind === 'town' || s.kind === 'village') paint(s.x, s.y, s.r * 0.95, 'residential');
    else if (s.kind === 'industrial') paint(s.x, s.y, s.r * 1.1, 'industrial');
    else if (s.kind === 'military' || s.kind === 'airfield' || s.kind === 'radio') paint(s.x, s.y, s.r * 1.2, 'military');
    else if (s.kind === 'farm') paint(s.x, s.y, s.r * 1.1, 'rural');
    else if (s.kind === 'hunting') paint(s.x, s.y, 120, 'hunting');
    else if (s.kind === 'wreck') paint(s.x, s.y, 220, 'coastal');
  }
  for (const b of buildings) {
    if (b.type === 'police') paint(b.x, b.y, 50, 'police');
    if (b.type === 'clinic' || b.type === 'hospital') paint(b.x, b.y, 60, 'medical');
    if (b.type === 'fuelStation') paint(b.x, b.y, 50, 'industrial');
  }
  return zones;
}

function resample(pts: { x: number; y: number }[], step: number) {
  const out = [pts[0]];
  let carry = 0;
  for (let k = 0; k < pts.length - 1; k++) {
    const a = pts[k], b = pts[k + 1];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    let t = step - carry;
    while (t <= len) { out.push({ x: a.x + (b.x - a.x) * (t / len), y: a.y + (b.y - a.y) * (t / len) }); t += step; }
    carry = len - (t - step);
  }
  out.push(pts[pts.length - 1]);
  return out;
}

/** Push a path sideways with smooth noise so it wanders like a real river or country road. */
function meander(
  pts: { x: number; y: number }[], amp: number, wavelength: number, nz: Noise2D, off: number, step: number,
  ok: (x: number, y: number) => boolean,
) {
  if (pts.length < 3) return pts;
  const res = resample(pts, step);
  let total = 0;
  for (let k = 1; k < res.length; k++) total += Math.hypot(res[k].x - res[k - 1].x, res[k].y - res[k - 1].y);
  const out: { x: number; y: number }[] = [];
  let dist = 0;
  for (let k = 0; k < res.length; k++) {
    if (k) dist += Math.hypot(res[k].x - res[k - 1].x, res[k].y - res[k - 1].y);
    const a = res[Math.max(0, k - 2)], b = res[Math.min(res.length - 1, k + 2)];
    const tl = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const nx = -(b.y - a.y) / tl, ny = (b.x - a.x) / tl;
    const taper = smoothstep(0, wavelength * 0.8, dist) * smoothstep(0, wavelength * 0.8, total - dist);
    const o = (nz.noise(dist / wavelength + off, off * 1.7) * 1.3 + nz.noise(dist / (wavelength * 0.37) + off * 3, off) * 0.35) * amp * taper;
    const x = res[k].x + nx * o, y = res[k].y + ny * o;
    out.push(ok(x, y) ? { x, y } : res[k]);
  }
  return out;
}

function chaikin(pts: { x: number; y: number }[]) {
  if (pts.length < 3) return pts;
  const out = [pts[0]];
  for (let k = 0; k < pts.length - 1; k++) {
    const a = pts[k], b = pts[k + 1];
    out.push({ x: a.x * 0.75 + b.x * 0.25, y: a.y * 0.75 + b.y * 0.25 });
    out.push({ x: a.x * 0.25 + b.x * 0.75, y: a.y * 0.25 + b.y * 0.75 });
  }
  out.push(pts[pts.length - 1]);
  return out;
}
