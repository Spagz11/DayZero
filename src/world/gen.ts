// Procedural generation of (a prototype slice of) Kostrova Oblast.
// Order: height -> rivers & lakes -> settlement sites -> ground & vegetation -> roads ->
// streets & buildings -> fields & tree lines -> points of interest -> loot zones.

import { MAP_METERS, MAP_TILES, NAV_CELL, NAV_GRID, TILE, ZONE_CELL, ZONE_GRID } from '../config';
import { Noise2D, Rng, clamp, hash2, lerp, smoothstep } from '../rng';
import { zoneIndex } from '../loot/zones';
import { GridAStar } from './path';
import {
  Building, BuildingType, Field, Ground, GroundPatch, Poi, Prop, PropKind, Road, RoofKind, Settlement, SettlementKind, Tree, WorldData,
} from './types';

const N = MAP_TILES;
const I = (x: number, y: number) => y * N + x;
const inb = (x: number, y: number) => x >= 0 && y >= 0 && x < N && y < N;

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
};

interface SiteDef { name: string; kind: SettlementKind; fx: number; fy: number; r: number }

const SITES: SiteDef[] = [
  { name: 'Belaya Rechka', kind: 'town', fx: 0.36, fy: 0.84, r: 260 },
  { name: 'Sosnovka', kind: 'village', fx: 0.86, fy: 0.52, r: 150 },
  { name: 'Tikhaya Gavan', kind: 'village', fx: 0.64, fy: 0.88, r: 130 },
  { name: 'Lipovka', kind: 'village', fx: 0.5, fy: 0.56, r: 170 },
  { name: 'Krasny Bor', kind: 'village', fx: 0.17, fy: 0.5, r: 160 },
  { name: 'Gorelovo', kind: 'village', fx: 0.42, fy: 0.27, r: 150 },
  { name: 'Zavodsk Industrial Zone', kind: 'industrial', fx: 0.68, fy: 0.68, r: 190 },
  { name: 'Kolkhoz Rassvet', kind: 'farm', fx: 0.28, fy: 0.68, r: 140 },
  { name: 'Military Base 41', kind: 'military', fx: 0.15, fy: 0.15, r: 200 },
  { name: 'Lisiy Hunting Camp', kind: 'hunting', fx: 0.6, fy: 0.36, r: 60 },
  { name: 'Medvezhy Hunting Camp', kind: 'hunting', fx: 0.07, fy: 0.78, r: 60 },
  { name: 'Volchiy Hunting Camp', kind: 'hunting', fx: 0.86, fy: 0.24, r: 60 },
];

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
  const coastD = new Float32Array(N * N);

  // ---------- 1. Height ----------
  onProgress?.('Raising the land…');
  const mx = 0.76 * N, my = 0.2 * N;
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const nx = x / N, ny = y / N;
      const base = nH.fbm(nx * 4, ny * 4, 6);
      const valley = 1 - Math.abs(nC.noise(nx * 5 + 3, ny * 5 + 9));
      const hills = 22 + base * 52 + valley * valley * 26;
      const nwRise = (1 - (nx + ny) / 2) * 60;
      const dmx = x - mx, dmy = y - my;
      const g = Math.exp(-(dmx * dmx + dmy * dmy) / (2 * 95 * 95));
      const ridge = 1 - Math.abs(nH.noise(nx * 18 + 7, ny * 18 + 3));
      const mountain = 175 * g * (0.75 + 0.35 * ridge);
      const raw = Math.max(hills + nwRise + mountain, 4);
      const d = Math.min(N - 1 - y, N - 1 - x) + nC.fbm(nx * 5, ny * 5, 4) * 55;
      coastD[I(x, y)] = d;
      const cliff = smoothstep(0.05, 0.25, nC.noise(nx * 3 + 10, ny * 3 + 10));
      const t = smoothstep(42, lerp(170, 62, cliff), d);
      height[I(x, y)] = -8 + t * (raw + 8);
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
      Math.floor(sx / coarse), Math.floor(sy / coarse), Math.floor(ex / coarse), Math.floor(ey / coarse),
      (x, y, px, py) => {
        const h = height[I(x * coarse, y * coarse)];
        const hp = height[I(px * coarse, py * coarse)];
        return 1 + Math.max(0, h - hp) * 2.5 + Math.max(h, 0) * 0.04;
      }, 200000,
    );
    if (!path) return;
    const orig = height.slice();
    // densify & smooth
    let pts = path.map((i) => ({ x: (i % CW) * coarse + coarse / 2, y: Math.floor(i / CW) * coarse + coarse / 2 }));
    pts = chaikin(chaikin(pts));
    pts = chaikin(meander(pts, w1 * 3 + 6, 26, nM, sx * 0.01 + sy * 0.003, 2, (x, y) => inb(Math.round(x), Math.round(y))));
    let wl = orig[I(clamp(Math.round(pts[0].x), 0, N - 1), clamp(Math.round(pts[0].y), 0, N - 1))];
    const total = pts.length;
    for (let k = 0; k < total - 1; k++) {
      const a = pts[k], b = pts[k + 1];
      const steps = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) * 2);
      for (let s = 0; s <= steps; s++) {
        const px = lerp(a.x, b.x, s / steps), py = lerp(a.y, b.y, s / steps);
        const tx = Math.round(px), ty = Math.round(py);
        if (!inb(tx, ty)) continue;
        const hHere = orig[I(tx, ty)];
        wl = Math.min(wl, hHere - 0.2);
        const prog = k / total;
        const rw = lerp(w0, w1, prog);
        const R = Math.ceil(rw + 4);
        for (let oy = -R; oy <= R; oy++) for (let ox = -R; ox <= R; ox++) {
          const x = tx + ox, y = ty + oy;
          if (!inb(x, y)) continue;
          const dd = Math.hypot(x - px, y - py);
          const i = I(x, y);
          if (dd <= rw) {
            if (orig[i] >= 0) ground[i] = Ground.River;
            height[i] = Math.min(height[i], wl - 1.2);
          } else if (dd <= rw + 4 && ground[i] !== Ground.River) {
            const bank = wl + (dd - rw) * 0.8;
            if (height[i] > bank) height[i] = lerp(bank, height[i], (dd - rw) / 4);
          }
        }
      }
    }
  }
  carveRiver(0.7 * N, 0.3 * N, 0.33 * N, N - 1, 1.2, 3.2);
  carveRiver(0.3 * N, 0.35 * N, 0.36 * N, 0.75 * N, 0.6, 1.3);
  carveRiver(0.9 * N, 0.36 * N, N - 1, 0.62 * N, 0.5, 1.2);

  const lakeSpots = [
    { fx: 0.27, fy: 0.3, r: 26 },
    { fx: 0.56, fy: 0.45, r: 20 },
    { fx: 0.12, fy: 0.62, r: 16 },
    { fx: 0.47, fy: 0.12, r: 22 },
  ];
  for (const L of lakeSpots) {
    const cx = Math.round(L.fx * N + rng.range(-20, 20)), cy = Math.round(L.fy * N + rng.range(-20, 20));
    const wl = height[I(cx, cy)] - 0.5;
    const R = L.r + 12;
    for (let oy = -R; oy <= R; oy++) for (let ox = -R; ox <= R; ox++) {
      const x = cx + ox, y = cy + oy;
      if (!inb(x, y)) continue;
      const ang = Math.atan2(oy, ox);
      const rr = L.r * (0.75 + 0.45 * nM.noise(Math.cos(ang) * 1.5 + cx, Math.sin(ang) * 1.5 + cy)) * (ox * ox > oy * oy ? 1.2 : 1);
      const d = Math.hypot(ox, oy);
      const i = I(x, y);
      if (d < rr) {
        ground[i] = Ground.Lake;
        height[i] = wl - 1 - (1 - d / rr) * 4;
      } else if (d < rr + 8) {
        const bank = wl + (d - rr) * 0.6;
        if (height[i] > bank) height[i] = lerp(bank, height[i], (d - rr) / 8);
      }
    }
  }

  // ---------- 3. Settlement sites ----------
  onProgress?.('Founding villages…');
  const slopeAt = (x: number, y: number) => {
    const x0 = clamp(x - 1, 0, N - 1), x1 = clamp(x + 1, 0, N - 1);
    const y0 = clamp(y - 1, 0, N - 1), y1 = clamp(y + 1, 0, N - 1);
    const dx = (height[I(x1, y)] - height[I(x0, y)]) / ((x1 - x0) * TILE);
    const dy = (height[I(x, y1)] - height[I(x, y0)]) / ((y1 - y0) * TILE);
    return Math.hypot(dx, dy);
  };
  const settlements: Settlement[] = [];
  for (const s of SITES) {
    let best = { x: Math.round(s.fx * N), y: Math.round(s.fy * N), score: -Infinity };
    for (let k = 0; k < 400; k++) {
      const x = Math.round(s.fx * N + rng.range(-70, 70)), y = Math.round(s.fy * N + rng.range(-70, 70));
      if (!inb(x, y)) continue;
      const i = I(x, y);
      if (height[i] < 2 || ground[i] === Ground.River || ground[i] === Ground.Lake) continue;
      let water = 0, slope = 0;
      const rt = Math.round(s.r / TILE / 2);
      for (let a = 0; a < 16; a++) {
        const ang = (a / 16) * Math.PI * 2;
        const qx = clamp(Math.round(x + Math.cos(ang) * rt), 0, N - 1), qy = clamp(Math.round(y + Math.sin(ang) * rt), 0, N - 1);
        if (isWaterTile(I(qx, qy))) water++;
        slope += slopeAt(qx, qy);
      }
      const dist = Math.hypot(x - s.fx * N, y - s.fy * N);
      const score = -water * 3 - slope * 20 - dist * 0.02 - (s.kind === 'hunting' ? 0 : slopeAt(x, y) * 10);
      if (score > best.score) best = { x, y, score };
    }
    settlements.push({ name: s.name, kind: s.kind, x: (best.x + 0.5) * TILE, y: (best.y + 0.5) * TILE, r: s.r });
  }
  // Flatten settlement land a little
  for (const s of settlements) {
    if (s.kind === 'hunting') continue;
    const cx = Math.floor(s.x / TILE), cy = Math.floor(s.y / TILE);
    const hc = height[I(cx, cy)];
    const R = Math.ceil(s.r / TILE);
    for (let oy = -R; oy <= R; oy++) for (let ox = -R; ox <= R; ox++) {
      const x = cx + ox, y = cy + oy;
      if (!inb(x, y)) continue;
      const i = I(x, y);
      if (ground[i] === Ground.River || ground[i] === Ground.Lake || height[i] < 0.5) continue;
      const f = 1 - smoothstep(0.4, 1, Math.hypot(ox, oy) / R);
      height[i] = lerp(height[i], Math.max(hc, 1.5), 0.6 * f);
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
      if (h < 2.2 && coastD[i] < 120 && sl < 0.3) { ground[i] = Ground.Beach; continue; }
      if (sl > 0.75) { ground[i] = Ground.Rock; continue; }
      const nx = x / N, ny = y / N;
      const wet = nM.fbm(nx * 9, ny * 9, 3);
      if (h < 14 && wet > 0.28) { ground[i] = Ground.Marsh; if (hash2(x, y, seed) < 0.12) tree[i] = Tree.Bush; continue; }
      const f = nF.fbm(nx * 6, ny * 6, 5) + sl * 0.5 + (h > 110 ? 0.25 : 0) - (coastD[i] < 110 ? 0.2 : 0);
      if (f > 0.06) {
        ground[i] = Ground.Forest;
        const r = hash2(x, y, seed + 1);
        if (r < 0.1) tree[i] = Tree.Bush;
        else if (r < 0.16) tree[i] = Tree.None;
        else {
          const s = nS.fbm(nx * 10, ny * 10, 3);
          const r2 = hash2(x, y, seed + 2);
          if (h > 115) tree[i] = r2 < 0.8 ? Tree.Spruce : Tree.Pine;
          else if (r2 < 0.1) tree[i] = Tree.Oak;
          else if (s > 0.12) tree[i] = Tree.Birch;
          else if (s < -0.12) tree[i] = Tree.Pine;
          else tree[i] = r2 < 0.55 ? Tree.Spruce : Tree.Birch;
        }
      } else {
        ground[i] = Ground.Grass;
        const r = hash2(x, y, seed + 3);
        if (f > -0.02 && r < 0.25) tree[i] = r < 0.06 ? Tree.Birch : Tree.Bush;
        else if (r < 0.012) tree[i] = Tree.Bush;
        else if (r < 0.016) tree[i] = Tree.Oak;
      }
    }
  }

  // ---------- 5. Roads ----------
  onProgress?.('Laying roads…');
  const roads: Road[] = [];
  const nav = new GridAStar(NAV_GRID, NAV_GRID);
  const navTile = (cx: number, cy: number) => I(cx * NAV_CELL, cy * NAV_CELL);
  const roadCost = (x: number, y: number) => {
    const i = navTile(x, y);
    if (ground[i] === Ground.Sea) return Infinity;
    if (road[i]) return 0.35;
    let c = 1 + slopeAt(x * NAV_CELL, y * NAV_CELL) * 14 + (nS.noise(x * 0.04, y * 0.04) + 0.7) * 0.5;
    if (ground[i] === Ground.River) c += 30;
    else if (ground[i] === Ground.Lake) c += 400;
    else if (ground[i] === Ground.Forest) c += 0.6;
    else if (ground[i] === Ground.Marsh) c += 2;
    else if (ground[i] === Ground.Rock) c += 10;
    return c;
  };
  const markRoad = (pts: { x: number; y: number }[], halfW: number) => {
    for (let k = 0; k < pts.length - 1; k++) {
      const a = pts[k], b = pts[k + 1];
      const steps = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / (TILE * 0.5));
      for (let s = 0; s <= steps; s++) {
        const px = lerp(a.x, b.x, s / steps) / TILE, py = lerp(a.y, b.y, s / steps) / TILE;
        const R = Math.ceil(halfW);
        for (let oy = -R; oy <= R; oy++) for (let ox = -R; ox <= R; ox++) {
          const x = Math.floor(px) + ox, y = Math.floor(py) + oy;
          if (!inb(x, y) || Math.hypot(x + 0.5 - px, y + 0.5 - py) > halfW + 0.2) continue;
          const i = I(x, y);
          if (ground[i] === Ground.Sea) continue;
          road[i] = ground[i] === Ground.River || ground[i] === Ground.Lake ? 2 : 1;
          tree[i] = Tree.None;
        }
      }
    }
  };
  const buildRoad = (a: Settlement, b: Settlement, kind: 'main' | 'dirt') => {
    const p = nav.find(
      Math.floor(a.x / TILE / NAV_CELL), Math.floor(a.y / TILE / NAV_CELL),
      Math.floor(b.x / TILE / NAV_CELL), Math.floor(b.y / TILE / NAV_CELL), roadCost, 150000, 0.35,
    );
    if (!p || p.length < 2) return;
    // skip links that would mostly run on top of an existing road
    const shared = p.filter((i) => road[navTile(i % NAV_GRID, Math.floor(i / NAV_GRID))]).length / p.length;
    if (shared > 0.55 && roads.length) return;
    let pts = p.filter((_, k) => k % 3 === 0 || k === p.length - 1)
      .map((i) => ({ x: ((i % NAV_GRID) + 0.5) * NAV_CELL * TILE, y: (Math.floor(i / NAV_GRID) + 0.5) * NAV_CELL * TILE }));
    pts = chaikin(chaikin(pts));
    const okLand = (x: number, y: number) => { const tx = Math.floor(x / TILE), ty = Math.floor(y / TILE); return inb(tx, ty) && ground[I(tx, ty)] !== Ground.Sea && ground[I(tx, ty)] !== Ground.Lake && slopeAt(tx, ty) < 0.4; };
    pts = chaikin(meander(pts, kind === 'main' ? 16 : 10, kind === 'main' ? 150 : 90, nS, a.x * 0.001 + b.y * 0.0007, 6, okLand));
    roads.push({ kind, pts });
    markRoad(pts, kind === 'main' ? 1.0 : 0.6);
  };
  // MST + extra links
  const major = settlements.filter((s) => s.kind !== 'hunting');
  const inTree = new Set<number>([0]);
  const edges: [number, number][] = [];
  while (inTree.size < major.length) {
    let best: [number, number] | null = null, bd = Infinity;
    for (const a of inTree) for (let b = 0; b < major.length; b++) {
      if (inTree.has(b)) continue;
      const d = Math.hypot(major[a].x - major[b].x, major[a].y - major[b].y);
      if (d < bd) { bd = d; best = [a, b]; }
    }
    if (!best) break;
    inTree.add(best[1]);
    edges.push(best);
  }
  for (let a = 0; a < major.length; a++) {
    let bi = -1, bd = Infinity;
    for (let b = 0; b < major.length; b++) {
      if (a === b || edges.some(([p, q]) => (p === a && q === b) || (p === b && q === a))) continue;
      const d = Math.hypot(major[a].x - major[b].x, major[a].y - major[b].y);
      if (d < bd) { bd = d; bi = b; }
    }
    if (bi >= 0 && bd < 1700 && rng.chance(0.6)) edges.push([a, bi]);
  }
  for (const [a, b] of edges) {
    const kind = major[a].kind === 'farm' || major[b].kind === 'farm' ? 'dirt' : 'main';
    buildRoad(major[a], major[b], kind);
  }
  for (const h of settlements.filter((s) => s.kind === 'hunting')) {
    let best = major[0], bd = Infinity;
    for (const m of major) {
      const d = Math.hypot(m.x - h.x, m.y - h.y);
      if (d < bd) { bd = d; best = m; }
    }
    buildRoad(h, best, 'dirt');
  }

  // ---------- 5b. Railway ----------
  onProgress?.('Laying the railway…');
  const rails: WorldData['rails'] = [];
  {
    const railCost = (x: number, y: number) => {
      const i = navTile(x, y);
      if (ground[i] === Ground.Sea || ground[i] === Ground.Lake) return Infinity;
      let c = 1 + slopeAt(x * NAV_CELL, y * NAV_CELL) * 90;
      if (ground[i] === Ground.River) c += 25;
      else if (ground[i] === Ground.Rock) c += 80;
      if (road[i]) c += 4;
      return c;
    };
    const find = (kind: SettlementKind, name?: string) => settlements.find((s) => s.kind === kind && (!name || s.name === name));
    const ind = find('industrial'), town = find('town'), kb = find('village', 'Krasny Bor');
    const way: { x: number; y: number }[] = [{ x: MAP_METERS - 6, y: MAP_METERS * 0.7 }];
    if (ind) way.push({ x: ind.x + 40, y: ind.y - 30 });
    if (town) way.push({ x: town.x + 30, y: town.y - town.r * 0.9 });
    if (kb) way.push({ x: kb.x + 20, y: kb.y + kb.r * 0.95 });
    way.push({ x: 6, y: MAP_METERS * 0.44 });
    let cells: number[] = [];
    for (let k = 0; k < way.length - 1; k++) {
      const a = way[k], b = way[k + 1];
      const p = nav.find(
        clamp(Math.floor(a.x / TILE / NAV_CELL), 0, NAV_GRID - 1), clamp(Math.floor(a.y / TILE / NAV_CELL), 0, NAV_GRID - 1),
        clamp(Math.floor(b.x / TILE / NAV_CELL), 0, NAV_GRID - 1), clamp(Math.floor(b.y / TILE / NAV_CELL), 0, NAV_GRID - 1), railCost, 250000, 1,
      );
      if (p) cells = cells.concat(k ? p.slice(1) : p);
    }
    if (cells.length > 10) {
      let pts = cells.filter((_, k) => k % 5 === 0 || k === cells.length - 1)
        .map((i) => ({ x: ((i % NAV_GRID) + 0.5) * NAV_CELL * TILE, y: (Math.floor(i / NAV_GRID) + 0.5) * NAV_CELL * TILE }));
      for (let k = 0; k < 4; k++) pts = chaikin(pts);
      pts = resample(pts, 8);
      // graded track bed: cuttings and embankments
      const hs = pts.map((p) => Math.max(height[I(clamp(Math.floor(p.x / TILE), 0, N - 1), clamp(Math.floor(p.y / TILE), 0, N - 1))], 1));
      const sm = hs.map((_, k) => { let a = 0, n = 0; for (let j = -14; j <= 14; j++) { const v = hs[clamp(k + j, 0, hs.length - 1)]; a += v; n++; } return a / n; });
      pts.forEach((p, k) => {
        const cx = p.x / TILE, cy = p.y / TILE;
        for (let oy = -4; oy <= 4; oy++) for (let ox = -4; ox <= 4; ox++) {
          const x = Math.floor(cx) + ox, y = Math.floor(cy) + oy;
          if (!inb(x, y)) continue;
          const i = I(x, y);
          if (isWaterTile(i)) continue;
          const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
          const f = 1 - smoothstep(1.2, 4, d);
          height[i] = lerp(height[i], sm[k], f);
          if (d < 1.1) { road[i] = 3; tree[i] = Tree.None; }
          else if (d < 2.6) tree[i] = Tree.None;
        }
      });
      rails.push({ pts });
    }
  }

  // ---------- 6. Organic streets, buildings & compounds ----------
  onProgress?.('Building villages…');
  const buildings: Building[] = [];
  const pois: Poi[] = [];
  const fences: WorldData['fences'] = [];
  const patches: GroundPatch[] = [];
  const props: Prop[] = [];
  const isBlockedGround = (i: number) => ground[i] === Ground.Sea || ground[i] === Ground.River || ground[i] === Ground.Lake || ground[i] === Ground.Rock;

  /** Visit tiles covered by a rotated rectangle (centre cx,cy metres; w along rot, d across). */
  const rectTiles = (cx: number, cy: number, w: number, d: number, rot: number, pad: number, fn: (x: number, y: number) => boolean | void) => {
    const c = Math.cos(rot), s = Math.sin(rot);
    const hw = w / 2 + pad, hd = d / 2 + pad;
    const ex = Math.abs(c) * hw + Math.abs(s) * hd, ey = Math.abs(s) * hw + Math.abs(c) * hd;
    const x0 = Math.floor((cx - ex) / TILE), x1 = Math.floor((cx + ex) / TILE);
    const y0 = Math.floor((cy - ey) / TILE), y1 = Math.floor((cy + ey) / TILE);
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const dx = (x + 0.5) * TILE - cx, dy = (y + 0.5) * TILE - cy;
      const lx = dx * c + dy * s, ly = -dx * s + dy * c;
      if (Math.abs(lx) <= hw && Math.abs(ly) <= hd) if (fn(x, y) === false) return false;
    }
    return true;
  };

  const canPlaceR = (cx: number, cy: number, w: number, d: number, rot: number, pad = 2) => {
    const okPad = rectTiles(cx, cy, w, d, rot, pad, (x, y) => inb(x, y) && !bmap[I(x, y)]);
    if (!okPad) return false;
    return rectTiles(cx, cy, w, d, rot, -0.5, (x, y) => {
      const i = I(x, y);
      return inb(x, y) && !road[i] && !isBlockedGround(i);
    }) && inb(Math.floor(cx / TILE), Math.floor(cy / TILE)) && !road[I(Math.floor(cx / TILE), Math.floor(cy / TILE))];
  };

  const placeR = (type: BuildingType, cx: number, cy: number, rot: number, si: number, opts: { pad?: number; jitter?: number; groundKind?: Ground } = {}): Building | null => {
    const sp = BUILDING_SPEC[type];
    const j = opts.jitter ?? (type === 'house' || type === 'woodHouse' || type === 'shed' ? 0.15 : 0.05);
    const w = sp.w * rng.range(1 - j, 1 + j), d = sp.d * rng.range(1 - j, 1 + j);
    if (!canPlaceR(cx, cy, w, d, rot, opts.pad ?? 2)) return null;
    const id = buildings.length;
    let hs = 0, hn = 0;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    rectTiles(cx, cy, w, d, rot, 0, (x, y) => {
      const i = I(x, y);
      bmap[i] = id + 1;
      hs += height[i]; hn++;
      minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
    });
    const ctx = Math.floor(cx / TILE), cty = Math.floor(cy / TILE);
    if (!hn) {
      bmap[I(ctx, cty)] = id + 1;
      hs = height[I(ctx, cty)]; hn = 1;
      minX = maxX = ctx; minY = maxY = cty;
    }
    const havg = hs / hn;
    rectTiles(cx, cy, w, d, rot, 3, (x, y) => {
      if (!inb(x, y)) return;
      const i = I(x, y);
      tree[i] = Tree.None;
      if (bmap[i] === id + 1) height[i] = lerp(height[i], havg, 0.7);
      if (opts.groundKind !== undefined && !isBlockedGround(i) && (ground[i] === Ground.Forest || ground[i] === Ground.Grass || ground[i] === Ground.Marsh)) ground[i] = opts.groundKind;
    });
    const tall = type === 'apartment' ? 3 * rng.int(4, 5) + 0.5 : type === 'clinic' ? 3.4 * rng.int(2, 3) : sp.h * rng.range(0.92, 1.1);
    const b: Building = {
      id, type, x: cx, y: cy, w, d, rot, h: tall, roof: sp.roof, style: rng.int(0, 7),
      tx: minX, ty: minY, tw: maxX - minX + 1, th: maxY - minY + 1,
      settlement: si, zone: 'residential', tier: 1, loot: [], lastSearched: -1, doorOpen: false, lootSpawnedAt: 0,
    };
    buildings.push(b);
    return b;
  };

  const addPoi = (kind: Poi['kind'], x: number, y: number) => {
    const tx = Math.floor(x / TILE), ty = Math.floor(y / TILE);
    if (!inb(tx, ty)) return false;
    const i = I(tx, ty);
    if (bmap[i] || road[i] || isBlockedGround(i)) return false;
    pois.push({ id: pois.length, kind, x, y });
    tree[i] = Tree.None;
    return true;
  };

  /** Polyline sampler: walks along points, calling fn(x, y, tangent, dist). */
  const walk = (pts: { x: number; y: number }[], step: () => number, fn: (x: number, y: number, ang: number) => void) => {
    let next = step() * rng.range(0, 1);
    let acc = 0;
    for (let k = 0; k < pts.length - 1; k++) {
      const a = pts[k], b = pts[k + 1];
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      const ang = Math.atan2(b.y - a.y, b.x - a.x);
      while (acc + len >= next) {
        const t = (next - acc) / len;
        fn(lerp(a.x, b.x, t), lerp(a.y, b.y, t), ang);
        next += step();
      }
      acc += len;
    }
  };

  const growStreet = (sx: number, sy: number, ang: number, maxLen: number, s: Settlement): { x: number; y: number }[] | null => {
    const pts = [{ x: sx, y: sy }];
    let x = sx, y = sy, a = ang, len = 0;
    const turn = rng.range(-0.05, 0.05);
    while (len < maxLen) {
      a += turn + rng.range(-0.12, 0.12);
      x += Math.cos(a) * 8;
      y += Math.sin(a) * 8;
      len += 8;
      const tx = Math.floor(x / TILE), ty = Math.floor(y / TILE);
      if (!inb(tx, ty) || isBlockedGround(I(tx, ty)) || slopeAt(tx, ty) > 0.35) break;
      if (Math.hypot(x - s.x, y - s.y) > s.r * 1.12) break;
      pts.push({ x, y });
      if (len > 24 && road[I(tx, ty)]) break; // joined the network
    }
    return len >= 32 ? pts : null;
  };

  const pickTown = (f: number): BuildingType => {
    const r = rng.next();
    if (f < 0.32) return r < 0.32 ? 'apartment' : r < 0.47 ? 'shop' : r < 0.9 ? 'house' : 'garageRow';
    if (f < 0.6) return r < 0.6 ? 'house' : r < 0.88 ? 'woodHouse' : r < 0.94 ? 'shop' : 'garageRow';
    return r < 0.45 ? 'house' : 'woodHouse';
  };
  const pickVillage = (): BuildingType => {
    const r = rng.next();
    return r < 0.62 ? 'woodHouse' : r < 0.95 ? 'house' : 'shop';
  };

  const roadHalf = (k: Road['kind']) => (k === 'main' ? 3.6 : k === 'street' ? 2.8 : 2);

  const lineSettlement = (s: Settlement, si: number) => {
    const town = s.kind === 'town';
    // seed points: anywhere on the network inside the settlement
    const near = () => {
      const cands: { x: number; y: number; ang: number }[] = [];
      for (const r of roads) {
        for (let k = 0; k < r.pts.length - 1; k++) {
          const p = r.pts[k];
          if (Math.hypot(p.x - s.x, p.y - s.y) < s.r * 0.85) {
            cands.push({ x: p.x, y: p.y, ang: Math.atan2(r.pts[k + 1].y - p.y, r.pts[k + 1].x - p.x) });
          }
        }
      }
      return cands;
    };
    const nStreets = town ? 15 : s.kind === 'village' ? 7 : 2;
    for (let k = 0, tries = 0; k < nStreets && tries < nStreets * 6; tries++) {
      const c = near();
      const seedPt = c.length ? rng.pick(c) : { x: s.x, y: s.y, ang: rng.range(0, Math.PI * 2) };
      const ang = seedPt.ang + (rng.chance(0.5) ? 1 : -1) * (Math.PI / 2 + rng.range(-0.45, 0.45));
      const pts = growStreet(seedPt.x, seedPt.y, ang, rng.range(s.r * 0.35, s.r * 0.95), s);
      if (!pts) continue;
      const smooth = chaikin(pts);
      roads.push({ kind: 'street', pts: smooth });
      markRoad(smooth, 0.55);
      k++;
    }
    // specials first, near the centre
    const specials: BuildingType[] = [];
    if (town) specials.push('police', 'clinic', 'church', 'apartment', 'apartment', 'apartment', 'shop');
    if (s.kind === 'village') { if (rng.chance(0.6)) specials.push('church'); specials.push('shop'); }
    if (s.name === 'Gorelovo') specials.push('clinic', 'police');
    const nearRoads = roads.filter((r) => r.pts.some((p) => Math.hypot(p.x - s.x, p.y - s.y) < s.r));
    const sidePts: { x: number; y: number; ang: number; half: number; d: number }[] = [];
    for (const r of nearRoads) {
      walk(r.pts, () => 6, (x, y, ang) => {
        const d = Math.hypot(x - s.x, y - s.y);
        if (d < s.r) sidePts.push({ x, y, ang, half: roadHalf(r.kind), d });
      });
    }
    sidePts.sort((a, b) => a.d - b.d);
    for (const sp of specials) {
      const spec = BUILDING_SPEC[sp];
      for (let k = 0; k < Math.min(sidePts.length, 120); k++) {
        const p = sidePts[Math.floor(k * 0.9)];
        const side = rng.chance(0.5) ? 1 : -1;
        const nx = -Math.sin(p.ang) * side, ny = Math.cos(p.ang) * side;
        const off = p.half + rng.range(5, 10) + spec.d / 2;
        if (placeR(sp, p.x + nx * off, p.y + ny * off, p.ang + rng.range(-0.03, 0.03), si, { groundKind: Ground.Yard })) {
          patches.push({ kind: 'concrete', x: p.x + nx * (p.half + (off - p.half - spec.d / 2) / 2), y: p.y + ny * (p.half + (off - p.half - spec.d / 2) / 2), w: spec.w * 0.9, d: off - p.half - spec.d / 2, rot: p.ang });
          break;
        }
      }
    }
    // houses along every road through the settlement
    for (const r of nearRoads) {
      const half = roadHalf(r.kind);
      walk(r.pts, () => rng.range(11, 19), (x, y, ang) => {
        const dist = Math.hypot(x - s.x, y - s.y);
        const f = dist / s.r;
        if (f > 1.05) return;
        for (const side of [1, -1]) {
          const pBuild = (town ? 0.92 : 0.82) * (1 - smoothstep(0.7, 1.05, f)) * (r.kind === 'main' && !town ? 0.7 : 1);
          if (!rng.chance(pBuild)) continue;
          const type = town ? pickTown(f) : pickVillage();
          const spec = BUILDING_SPEC[type];
          const nx = -Math.sin(ang) * side, ny = Math.cos(ang) * side;
          const setback = town && f < 0.4 ? rng.range(2.5, 6) : rng.range(4, 11);
          const off = half + setback + spec.d / 2;
          const rot = ang + rng.range(-0.07, 0.07) + (rng.chance(0.08) ? Math.PI / 2 : 0);
          const bx = x + nx * off, by = y + ny * off;
          const b = placeR(type, bx, by, rot, si, { groundKind: Ground.Yard });
          if (!b) continue;
          // front path from the road to the door
          patches.push({ kind: 'dirt', x: x + nx * (half + setback / 2), y: y + ny * (half + setback / 2), w: 1.3, d: setback + 0.5, rot: ang });
          if (type === 'house' || type === 'woodHouse') {
            const gd = rng.range(12, 32), gw = b.w + rng.range(0, 8);
            const gx = bx + nx * (b.d / 2 + gd / 2 + 1), gy = by + ny * (b.d / 2 + gd / 2 + 1);
            const gtx = Math.floor(gx / TILE), gty = Math.floor(gy / TILE);
            if (inb(gtx, gty) && !road[I(gtx, gty)] && !bmap[I(gtx, gty)] && !isBlockedGround(I(gtx, gty))) {
              patches.push({ kind: 'garden', x: gx, y: gy, w: gw, d: gd, rot: ang });
              rectTiles(gx, gy, gw, gd, ang, 0, (tx, ty) => { if (inb(tx, ty)) tree[I(tx, ty)] = hash2(tx, ty, 77) < 0.08 ? Tree.Oak : Tree.None; });
              if (rng.chance(0.45)) {
                const sx = gx + nx * (gd / 2 - 3) + Math.cos(ang) * (gw / 2 - 3) * (rng.chance(0.5) ? 1 : -1);
                const sy = gy + ny * (gd / 2 - 3) + Math.sin(ang) * (gw / 2 - 3) * (rng.chance(0.5) ? 1 : -1);
                placeR('shed', sx, sy, ang, si, { pad: 0.5 });
              }
            }
          } else if (type === 'apartment' || type === 'shop') {
            patches.push({ kind: 'concrete', x: bx + nx * (b.d / 2 + 6), y: by + ny * (b.d / 2 + 6), w: b.w + 6, d: 10, rot: ang });
          }
        }
      });
    }
    // water pumps along streets
    const pumps = town ? 3 : 2;
    for (let k = 0, tries = 0; k < pumps && tries < 300 && sidePts.length; tries++) {
      const p = sidePts[Math.floor(rng.next() * Math.min(sidePts.length, 30 + k * 40))];
      const side = rng.chance(0.5) ? 1 : -1;
      const x = p.x - Math.sin(p.ang) * side * (p.half + 2), y = p.y + Math.cos(p.ang) * side * (p.half + 2);
      if (pois.some((q) => Math.hypot(q.x - x, q.y - y) < 70)) continue;
      if (addPoi('waterPump', x, y)) k++;
    }
  };

  const addProp = (kind: PropKind, x: number, y: number, rot: number) => {
    const tx = Math.floor(x / TILE), ty = Math.floor(y / TILE);
    if (!inb(tx, ty)) return false;
    const i = I(tx, ty);
    if (bmap[i] || road[i] || isBlockedGround(i)) return false;
    if (props.some((p) => Math.abs(p.x - x) < 5 && Math.abs(p.y - y) < 5)) return false;
    props.push({ kind, x, y, rot, style: rng.int(0, 7) });
    tree[i] = Tree.None;
    return true;
  };

  /** Compounds are split into walled-off lots by internal roads (BSP), each with its own buildings and clutter. */
  const compound = (s: Settlement, si: number) => {
    let ang = rng.range(0, Math.PI);
    let bd = Infinity;
    for (const r of roads) for (let k = 0; k < r.pts.length - 1; k++) {
      const d = Math.hypot(r.pts[k].x - s.x, r.pts[k].y - s.y);
      if (d < bd) { bd = d; ang = Math.atan2(r.pts[k + 1].y - r.pts[k].y, r.pts[k + 1].x - r.pts[k].x); }
    }
    const W = s.kind === 'military' ? 400 : s.kind === 'industrial' ? 330 : 230;
    const H = s.kind === 'military' ? 320 : s.kind === 'industrial' ? 250 : 170;
    const c = Math.cos(ang), sn = Math.sin(ang);
    const toWorld = (u: number, v: number) => ({ x: s.x + u * c - v * sn, y: s.y + u * sn + v * c });

    const lots: { u0: number; v0: number; u1: number; v1: number }[] = [];
    const inner: [number, number, number, number][] = [];
    const split = (u0: number, v0: number, u1: number, v1: number, depth: number) => {
      const w = u1 - u0, h = v1 - v0;
      if ((w < 85 && h < 85) || depth > 5 || (depth >= 2 && w < 130 && h < 130 && rng.chance(0.25))) { lots.push({ u0, v0, u1, v1 }); return; }
      const gap = 10;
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
    // internal roads (slightly wobbly, they are old concrete slab roads)
    for (const [u0, v0, u1, v1] of inner) {
      const pts: { x: number; y: number }[] = [];
      const len = Math.hypot(u1 - u0, v1 - v0);
      const n = Math.ceil(len / 8);
      for (let k = 0; k <= n; k++) {
        const p = toWorld(lerp(u0, u1, k / n), lerp(v0, v1, k / n));
        const tx = Math.floor(p.x / TILE), ty = Math.floor(p.y / TILE);
        if (!inb(tx, ty) || isBlockedGround(I(tx, ty))) { if (pts.length > 3) break; pts.length = 0; continue; }
        pts.push(p);
      }
      if (pts.length > 3) { roads.push({ kind: 'street', pts }); markRoad(pts, 0.6); }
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
      { b: ['woodHouse', 'shed', 'shed'], props: ['pallets', 'barrels', 'wreckCar'], n: [2, 4] },
      { b: [], props: ['hay', 'hay', 'hay', 'hay', 'tractor'], n: [6, 11], surface: 'dirt' },
    ];
    const gKind = s.kind === 'farm' ? Ground.Yard : Ground.Concrete;
    lots.forEach((L, li) => {
      const cu = (L.u0 + L.u1) / 2, cv = (L.v0 + L.v1) / 2;
      const lw = L.u1 - L.u0 - 3, lh = L.v1 - L.v0 - 3;
      const lot = li < lotTypes.length ? lotTypes[li] : rng.pick(lotTypes.filter((l) => !l.surface));
      const centre = toWorld(cu, cv);
      const tx = Math.floor(centre.x / TILE), ty = Math.floor(centre.y / TILE);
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
          const u = cu + rng.range(-(lw - ew) / 2 + 2, (lw - ew) / 2 - 2);
          const v = cv + rng.range(-(lh - eh) / 2 + 2, (lh - eh) / 2 - 2);
          const p = toWorld(u, v);
          if (placeR(t, p.x, p.y, ang + turn + rng.range(-0.02, 0.02), si, { pad: 3, jitter: 0.06 })) break;
        }
      }
      const np = Math.round(rng.int(lot.n[0], lot.n[1]) * Math.max(1, (lw * lh) / 4500));
      for (let k = 0, tries = 0; k < np && tries < np * 6; tries++) {
        const kind = rng.pick(lot.props);
        const p = toWorld(cu + rng.range(-lw / 2 + 3, lw / 2 - 3), cv + rng.range(-lh / 2 + 3, lh / 2 - 3));
        const turn = rng.chance(0.6) ? (rng.chance(0.5) ? Math.PI / 2 : 0) : rng.range(0, Math.PI);
        if (addProp(kind, p.x, p.y, ang + turn)) k++;
      }
    });

    if (s.kind === 'military') {
      // fence with gaps where roads pass, watchtowers along it
      const corners = [toWorld(-W / 2, -H / 2), toWorld(W / 2, -H / 2), toWorld(W / 2, H / 2), toWorld(-W / 2, H / 2)];
      for (let k = 0; k < 4; k++) {
        const a = corners[k], b = corners[(k + 1) % 4];
        const len = Math.hypot(b.x - a.x, b.y - a.y);
        const n = Math.ceil(len / 6);
        let start: { x: number; y: number } | null = null;
        for (let j = 0; j <= n; j++) {
          const p = { x: lerp(a.x, b.x, j / n), y: lerp(a.y, b.y, j / n) };
          const tx = Math.floor(p.x / TILE), ty = Math.floor(p.y / TILE);
          const blocked = !inb(tx, ty) || road[I(tx, ty)] || isBlockedGround(I(tx, ty));
          if (!blocked && !start) start = p;
          if ((blocked || j === n) && start) {
            fences.push({ x1: start.x, y1: start.y, x2: p.x, y2: p.y });
            start = null;
          }
        }
        const towers = Math.max(2, Math.round(len / 110));
        for (let j = 0; j < towers; j++) {
          const t = (j + 0.5) / towers;
          const ux = lerp(a.x, b.x, t), uy = lerp(a.y, b.y, t);
          const inx = s.x - ux, iny = s.y - uy, il = Math.hypot(inx, iny) || 1;
          placeR('watchtower', ux + (inx / il) * 5, uy + (iny / il) * 5, ang, si, { pad: 0.5, jitter: 0 });
        }
      }
      const pp = toWorld(rng.range(-40, 40), rng.range(-30, 30));
      addPoi('waterPump', pp.x, pp.y);
    }
    if (s.kind === 'farm') {
      const pp = toWorld(W / 2 - 15, H / 2 - 15);
      addPoi('well', pp.x, pp.y);
    }
    if (s.kind === 'industrial') {
      const pp = toWorld(rng.range(-60, 60), rng.range(-40, 40));
      addPoi('waterPump', pp.x, pp.y);
    }
  };

  // Railway station beside the town, freight wagons in the industrial zone
  for (const r of rails) {
    const town = settlements.find((q) => q.kind === 'town');
    if (town) {
      let bi = -1, bd2 = Infinity;
      r.pts.forEach((p, k) => { const d = Math.hypot(p.x - town.x, p.y - town.y); if (d < bd2) { bd2 = d; bi = k; } });
      if (bi > 2 && bi < r.pts.length - 3) {
        const p = r.pts[bi], q = r.pts[bi + 1];
        const ang = Math.atan2(q.y - p.y, q.x - p.x);
        const side = ((town.x - p.x) * -Math.sin(ang) + (town.y - p.y) * Math.cos(ang)) > 0 ? 1 : -1;
        const nx = -Math.sin(ang) * side, ny = Math.cos(ang) * side;
        patches.push({ kind: 'platform', x: p.x + nx * 5.5, y: p.y + ny * 5.5, w: 70, d: 4.5, rot: ang });
        for (let k = 0; k < 6; k++) {
          if (placeR('station', p.x + nx * (14 + k * 2), p.y + ny * (14 + k * 2), ang, settlements.indexOf(town), { groundKind: Ground.Yard })) break;
        }
      }
    }
    const ind = settlements.find((q) => q.kind === 'industrial');
    let wag = 0;
    r.pts.forEach((p, k) => {
      if (wag >= 6 || k >= r.pts.length - 1) return;
      const nearInd = ind && Math.hypot(p.x - ind.x, p.y - ind.y) < ind.r * 1.3;
      if ((nearInd && k % 2 === 0) || rng.chance(0.004)) {
        const q = r.pts[k + 1];
        const tx = Math.floor(p.x / TILE), ty = Math.floor(p.y / TILE);
        if (inb(tx, ty) && !isWaterTile(I(tx, ty)) && !props.some((o) => Math.hypot(o.x - p.x, o.y - p.y) < 15)) {
          props.push({ kind: 'wagon', x: p.x, y: p.y, rot: Math.atan2(q.y - p.y, q.x - p.x), style: rng.int(0, 7) });
          wag++;
        }
      }
    });
  }
  settlements.forEach((s, si) => {
    if (s.kind === 'hunting') {
      const cx = s.x, cy = s.y;
      patches.push({ kind: 'dirt', x: cx, y: cy, w: 26, d: 20, rot: rng.range(0, Math.PI) });
      rectTiles(cx, cy, 26, 20, 0, 4, (x, y) => { if (inb(x, y)) tree[I(x, y)] = Tree.None; });
      for (let k = 0; k < 20 && !placeR('huntingShack', cx + rng.range(-8, 8), cy + rng.range(-8, 8), rng.range(0, Math.PI), si); k++);
      for (let k = 0, t = 0; k < 3 && t < 40; t++) {
        const a = rng.range(0, Math.PI * 2), d = rng.range(35, 80);
        if (placeR('huntingStand', cx + Math.cos(a) * d, cy + Math.sin(a) * d, rng.range(0, Math.PI), si, { pad: 0.5 })) k++;
      }
      return;
    }
    if (s.kind === 'town' || s.kind === 'village') lineSettlement(s, si);
    else compound(s, si);
  });

  // abandoned cars along roads and in towns
  for (let k = 0, tries = 0; k < 45 && tries < 3000; tries++) {
    const r = rng.pick(roads);
    if (r.kind === 'dirt' && rng.chance(0.7)) continue;
    const i0 = rng.int(0, r.pts.length - 2);
    const p = r.pts[i0], q = r.pts[i0 + 1];
    const ang = Math.atan2(q.y - p.y, q.x - p.x);
    const side = rng.chance(0.5) ? 1 : -1;
    const off = (r.kind === 'main' ? 4.5 : 3.5) * side;
    const x = p.x - Math.sin(ang) * off, y = p.y + Math.cos(ang) * off;
    const tx = Math.floor(x / TILE), ty = Math.floor(y / TILE);
    if (!inb(tx, ty) || bmap[I(tx, ty)] || isBlockedGround(I(tx, ty))) continue;
    if (props.some((o) => Math.hypot(o.x - x, o.y - y) < 30)) continue;
    props.push({ kind: rng.chance(0.8) ? 'wreckCar' : 'wreckTruck', x, y, rot: ang + rng.range(-0.4, 0.4) + (rng.chance(0.3) ? Math.PI : 0), style: rng.int(0, 7) });
    k++;
  }

  // Fuel stations beside main roads, between settlements
  const mainRoads = roads.filter((r) => r.kind === 'main' && r.pts.length > 10);
  for (let k = 0, made = 0; k < mainRoads.length * 3 && made < 3; k++) {
    const r = mainRoads[(k * 5 + 1) % mainRoads.length];
    const i0 = Math.floor(r.pts.length * rng.range(0.3, 0.7));
    const p = r.pts[i0], q = r.pts[Math.min(r.pts.length - 1, i0 + 1)];
    if (settlements.some((s) => Math.hypot(s.x - p.x, s.y - p.y) < s.r + 60)) continue;
    if (pois.some((o) => o.kind === 'fuelPump' && Math.hypot(o.x - p.x, o.y - p.y) < 800)) continue;
    const ang = Math.atan2(q.y - p.y, q.x - p.x);
    const side = rng.chance(0.5) ? 1 : -1;
    const nx = -Math.sin(ang) * side, ny = Math.cos(ang) * side;
    const b = placeR('fuelStation', p.x + nx * 20, p.y + ny * 20, ang, -1, { groundKind: Ground.Concrete });
    if (!b) continue;
    patches.push({ kind: 'concrete', x: p.x + nx * 11, y: p.y + ny * 11, w: 34, d: 14, rot: ang });
    addPoi('fuelPump', p.x + nx * 9 - Math.cos(ang) * 3, p.y + ny * 9 - Math.sin(ang) * 3);
    addPoi('fuelPump', p.x + nx * 9 + Math.cos(ang) * 3, p.y + ny * 9 + Math.sin(ang) * 3);
    made++;
  }

  // Scattered hunting stands at forest edges
  for (let k = 0, tries = 0; k < 16 && tries < 4000; tries++) {
    const x = rng.int(10, N - 10), y = rng.int(10, N - 10);
    if (ground[I(x, y)] !== Ground.Grass) continue;
    let forest = 0;
    for (let oy = -3; oy <= 3; oy++) for (let ox = -3; ox <= 3; ox++) if (ground[I(x + ox, y + oy)] === Ground.Forest) forest++;
    if (forest < 12 || forest > 30) continue;
    if (settlements.some((s) => Math.hypot(s.x / TILE - x, s.y / TILE - y) < s.r / TILE + 20)) continue;
    if (placeR('huntingStand', (x + 0.5) * TILE, (y + 0.5) * TILE, rng.range(0, Math.PI), -1, { pad: 0.5 })) k++;
  }

  // ---------- 7. Field patchwork (Voronoi), tree lines, dirt tracks ----------
  onProgress?.('Ploughing fields…');
  const fieldMap = new Uint16Array(N * N);
  const fields: Field[] = [];
  const seeds: { x: number; y: number }[] = [];
  const farmland = settlements.filter((s) => s.kind === 'farm' || s.kind === 'village' || s.kind === 'town');
  for (let t = 0; t < 9000 && seeds.length < 320; t++) {
    const x = rng.int(4, N - 5), y = rng.int(4, N - 5);
    const i = I(x, y);
    if (ground[i] !== Ground.Grass || slopeAt(x, y) > 0.11 || coastD[i] < 70) continue;
    const mx2 = x * TILE, my2 = y * TILE;
    const near = farmland.some((s) => { const d = Math.hypot(s.x - mx2, s.y - my2); return d > s.r * 0.75 && d < (s.kind === 'farm' ? 1100 : s.kind === 'town' ? 650 : 700); });
    if (!near) continue;
    const spacing = rng.range(60, 120);
    if (seeds.some((s) => Math.hypot(s.x - mx2, s.y - my2) < spacing)) continue;
    let open = 0;
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2;
      const qx = clamp(Math.round(x + Math.cos(a) * 9), 0, N - 1), qy = clamp(Math.round(y + Math.sin(a) * 9), 0, N - 1);
      if (ground[I(qx, qy)] === Ground.Grass) open++;
    }
    if (open < 8) continue;
    seeds.push({ x: mx2, y: my2 });
    const crops: { w: number; v: Field['crop'] }[] = [
      { w: 3, v: 'wheat' }, { w: 2, v: 'barley' }, { w: 3, v: 'green' }, { w: 2.5, v: 'ploughed' },
      { w: 3, v: 'fallow' }, { w: 1.5, v: 'hay' }, { w: 1, v: 'potato' }, { w: 5, v: 'meadow' },
    ];
    // neighbouring fields share a rough orientation, like real collective-farm strips
    const ang = (nS.noise(mx2 * 0.0006 + 7, my2 * 0.0006 + 3) + 1) * Math.PI + rng.range(-0.25, 0.25);
    fields.push({ crop: rng.weighted(crops)!, angle: ang, tone: rng.next() });
  }
  // bucket the seeds for fast nearest lookups
  const SB = 160;
  const sBuckets = new Map<number, number[]>();
  seeds.forEach((s, k) => {
    const key = Math.floor(s.x / SB) * 1000 + Math.floor(s.y / SB);
    if (!sBuckets.has(key)) sBuckets.set(key, []);
    sBuckets.get(key)!.push(k);
  });
  const nW = new Noise2D(seed + 91);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const i = I(x, y);
    if (ground[i] !== Ground.Grass || bmap[i] || road[i] || slopeAt(x, y) > 0.2) continue;
    // domain warp gives wobbly, hand-drawn-looking field borders
    const wx = x * TILE + nW.noise(x * 0.02, y * 0.02) * 18, wy = y * TILE + nW.noise(x * 0.02 + 50, y * 0.02) * 18;
    const bx = Math.floor(wx / SB), by = Math.floor(wy / SB);
    let best = -1, bd = 95, second = 1e9;
    for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
      const list = sBuckets.get((bx + ox) * 1000 + by + oy);
      if (!list) continue;
      for (const k of list) {
        const ddx = wx - seeds[k].x, ddy = wy - seeds[k].y;
        if (ddx * ddx + ddy * ddy > 230 * 230) continue;
        const fa = fields[k].angle;
        const along = ddx * Math.cos(fa) + ddy * Math.sin(fa), across = -ddx * Math.sin(fa) + ddy * Math.cos(fa);
        const d = Math.hypot(along / 2.6, across);
        if (d < bd) { second = bd; bd = d; best = k; } else if (d < second) second = d;
      }
    }
    if (best < 0) continue;
    if (second - bd < 2.5) continue; // border strip
    fieldMap[i] = best + 1;
    ground[i] = Ground.Field;
    tree[i] = Tree.None;
  }
  // field borders: grass strips, some with tree lines
  const treeline = fields.map(() => rng.chance(0.3));
  for (let y = 1; y < N - 1; y++) for (let x = 1; x < N - 1; x++) {
    const i = I(x, y);
    if (fieldMap[i] || ground[i] !== Ground.Grass || bmap[i] || road[i]) continue;
    const nb = fieldMap[I(x + 1, y)] || fieldMap[I(x - 1, y)] || fieldMap[I(x, y + 1)] || fieldMap[I(x, y - 1)];
    if (nb && treeline[nb - 1] && hash2(x, y, seed + 5) < 0.55) tree[i] = hash2(x, y, seed + 6) < 0.65 ? Tree.Birch : Tree.Bush;
  }

  // Dirt tracks across the farmland
  const trackCost = (x: number, y: number) => {
    const i = navTile(x, y);
    if (ground[i] === Ground.Sea || ground[i] === Ground.Lake) return Infinity;
    if (road[i]) return 0.4;
    let c = 1 + slopeAt(x * NAV_CELL, y * NAV_CELL) * 12;
    if (ground[i] === Ground.River) c += 40;
    else if (ground[i] === Ground.Forest) c += 2.5;
    else if (ground[i] === Ground.Rock) c += 20;
    else if (bmap[i]) c += 50;
    else if (fieldMap[i]) c += 0.4;
    return c;
  };
  const tracks = (from: { x: number; y: number }, to: { x: number; y: number }) => {
    const p = nav.find(
      Math.floor(from.x / TILE / NAV_CELL), Math.floor(from.y / TILE / NAV_CELL),
      Math.floor(to.x / TILE / NAV_CELL), Math.floor(to.y / TILE / NAV_CELL), trackCost, 60000, 0.4,
    );
    if (!p || p.length < 4) return;
    let pts = p.filter((_, k) => k % 2 === 0 || k === p.length - 1)
      .map((i) => ({ x: ((i % NAV_GRID) + 0.5) * NAV_CELL * TILE + rng.range(-2, 2), y: (Math.floor(i / NAV_GRID) + 0.5) * NAV_CELL * TILE + rng.range(-2, 2) }));
    pts = chaikin(chaikin(pts));
    pts = chaikin(meander(pts, 7, 60, nS, from.x * 0.002 + to.y * 0.001, 5, (x, y) => { const tx = Math.floor(x / TILE), ty = Math.floor(y / TILE); return inb(tx, ty) && !isWaterTile(I(tx, ty)); }));
    roads.push({ kind: 'dirt', pts });
    markRoad(pts, 0.4);
  };
  for (const s of farmland) {
    const n = s.kind === 'farm' ? 4 : 2;
    for (let k = 0; k < n; k++) {
      const cands = seeds.filter((q) => { const d = Math.hypot(q.x - s.x, q.y - s.y); return d > 250 && d < 900; });
      if (!cands.length) break;
      tracks(s, rng.pick(cands));
    }
  }

  // Tree lines along main roads in open land
  for (const r of roads) {
    if (r.kind !== 'main') continue;
    for (let k = 1; k < r.pts.length - 1; k++) {
      const a = r.pts[k - 1], b = r.pts[k + 1];
      const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1;
      for (const side of [1, -1]) {
        const px = r.pts[k].x + (-dy / len) * side * 9, py = r.pts[k].y + (dx / len) * side * 9;
        const tx = Math.floor(px / TILE), ty = Math.floor(py / TILE);
        if (!inb(tx, ty)) continue;
        const i = I(tx, ty);
        if ((ground[i] === Ground.Grass) && !road[i] && !bmap[i] && hash2(tx, ty, seed + 8) < 0.45) tree[i] = Tree.Birch;
      }
    }
  }

  // Wells in the countryside
  for (let k = 0, tries = 0; k < 8 && tries < 2000; tries++) {
    const r = rng.pick(roads);
    if (r.kind === 'street') continue;
    const p = rng.pick(r.pts);
    const x = p.x + rng.pick([-8, 8]), y = p.y + rng.pick([-8, 8]);
    if (pois.some((q) => Math.hypot(q.x - x, q.y - y) < 400)) continue;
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

export function defaultZoneGrid(
  ground: Uint8Array, coastD: Float32Array, settlements: Settlement[], buildings: Building[],
): Uint8Array {
  const zones = new Uint8Array(ZONE_GRID * ZONE_GRID);
  for (let zy = 0; zy < ZONE_GRID; zy++) for (let zx = 0; zx < ZONE_GRID; zx++) {
    let forest = 0, total = 0, coast = 0;
    for (let y = zy * ZONE_CELL; y < (zy + 1) * ZONE_CELL; y += 2) for (let x = zx * ZONE_CELL; x < (zx + 1) * ZONE_CELL; x += 2) {
      const i = I(x, y);
      total++;
      if (ground[i] === Ground.Forest) forest++;
      if (coastD[i] < 95) coast++;
    }
    let z: Parameters<typeof zoneIndex>[0] = 'rural';
    if (coast > total * 0.4) z = 'coastal';
    else if (forest > total * 0.55) z = 'hunting';
    zones[zy * ZONE_GRID + zx] = zoneIndex(z);
  }
  const paint = (x: number, y: number, r: number, z: Parameters<typeof zoneIndex>[0]) => {
    for (let zy = 0; zy < ZONE_GRID; zy++) for (let zx = 0; zx < ZONE_GRID; zx++) {
      const px = (zx + 0.5) * ZONE_CELL * TILE, py = (zy + 0.5) * ZONE_CELL * TILE;
      if (Math.hypot(px - x, py - y) <= r) zones[zy * ZONE_GRID + zx] = zoneIndex(z);
    }
  };
  for (const s of settlements) {
    if (s.kind === 'town' || s.kind === 'village') paint(s.x, s.y, s.r * 0.95, 'residential');
    else if (s.kind === 'industrial') paint(s.x, s.y, s.r * 1.1, 'industrial');
    else if (s.kind === 'military') paint(s.x, s.y, s.r * 1.25, 'military');
    else if (s.kind === 'farm') paint(s.x, s.y, s.r * 1.1, 'rural');
    else if (s.kind === 'hunting') paint(s.x, s.y, 90, 'hunting');
  }
  for (const b of buildings) {
    const cx = b.x, cy = b.y;
    if (b.type === 'police') paint(cx, cy, 40, 'police');
    if (b.type === 'clinic') paint(cx, cy, 40, 'medical');
    if (b.type === 'fuelStation') paint(cx, cy, 40, 'industrial');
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
