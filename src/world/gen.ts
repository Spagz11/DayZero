// Procedural generation of (a prototype slice of) Kostrova Oblast.
// Order: height -> rivers & lakes -> settlement sites -> ground & vegetation -> roads ->
// streets & buildings -> fields & tree lines -> points of interest -> loot zones.

import { MAP_TILES, NAV_CELL, NAV_GRID, TILE, ZONE_CELL, ZONE_GRID } from '../config';
import { Noise2D, Rng, clamp, hash2, lerp, smoothstep } from '../rng';
import { zoneIndex } from '../loot/zones';
import { GridAStar } from './path';
import {
  Building, BuildingType, Ground, Poi, Road, Settlement, SettlementKind, Tree, WorldData,
} from './types';

const N = MAP_TILES;
const I = (x: number, y: number) => y * N + x;
const inb = (x: number, y: number) => x >= 0 && y >= 0 && x < N && y < N;

export const BUILDING_SIZE: Record<BuildingType, [number, number]> = {
  house: [3, 3], woodHouse: [3, 2], apartment: [10, 4], shop: [4, 3], police: [6, 4], clinic: [8, 5],
  church: [4, 6], shed: [2, 2], barn: [7, 4], silo: [2, 2], tractorShed: [6, 4], warehouse: [9, 6],
  factory: [12, 8], garage: [4, 3], barracks: [8, 3], tent: [3, 2], watchtower: [1, 1], hq: [7, 5],
  huntingStand: [1, 1], huntingShack: [2, 2], fuelStation: [5, 4],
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
      const hills = 22 + base * 48;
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
    let c = 1 + slopeAt(x * NAV_CELL, y * NAV_CELL) * 14;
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
    let pts = p.filter((_, k) => k % 3 === 0 || k === p.length - 1)
      .map((i) => ({ x: ((i % NAV_GRID) + 0.5) * NAV_CELL * TILE, y: (Math.floor(i / NAV_GRID) + 0.5) * NAV_CELL * TILE }));
    pts = chaikin(chaikin(pts));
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

  // ---------- 6. Streets & buildings ----------
  onProgress?.('Building houses…');
  const buildings: Building[] = [];
  const pois: Poi[] = [];
  const fences: WorldData['fences'] = [];
  const canPlace = (tx: number, ty: number, tw: number, th: number, pad = 1) => {
    for (let y = ty - pad; y < ty + th + pad; y++) for (let x = tx - pad; x < tx + tw + pad; x++) {
      if (!inb(x, y)) return false;
      const i = I(x, y);
      if (bmap[i]) return false;
      if (y >= ty && y < ty + th && x >= tx && x < tx + tw) {
        if (road[i] || ground[i] === Ground.Sea || ground[i] === Ground.River || ground[i] === Ground.Lake || ground[i] === Ground.Rock) return false;
      }
    }
    return true;
  };
  const place = (type: BuildingType, tx: number, ty: number, si: number, rot = false, pad = 1): Building | null => {
    let [tw, th] = BUILDING_SIZE[type];
    if (rot) [tw, th] = [th, tw];
    if (!canPlace(tx, ty, tw, th, pad)) return null;
    const b: Building = {
      id: buildings.length, type, tx, ty, tw, th, settlement: si, zone: 'residential', tier: 1, loot: [],
      lastSearched: -1, doorOpen: false, lootSpawnedAt: 0,
    };
    buildings.push(b);
    let hsum = 0;
    for (let y = ty; y < ty + th; y++) for (let x = tx; x < tx + tw; x++) { hsum += height[I(x, y)]; }
    const havg = hsum / (tw * th);
    for (let y = ty - 1; y <= ty + th; y++) for (let x = tx - 1; x <= tx + tw; x++) {
      if (!inb(x, y)) continue;
      const i = I(x, y);
      tree[i] = Tree.None;
      if (y >= ty && y < ty + th && x >= tx && x < tx + tw) {
        bmap[i] = b.id + 1;
        height[i] = havg;
      }
      if (ground[i] === Ground.Forest || ground[i] === Ground.Grass || ground[i] === Ground.Marsh || ground[i] === Ground.Field) {
        ground[i] = type === 'huntingStand' || type === 'watchtower' ? ground[i] : Ground.Yard;
      }
    }
    return b;
  };
  const addPoi = (kind: Poi['kind'], tx: number, ty: number) => {
    pois.push({ id: pois.length, kind, x: (tx + 0.5) * TILE, y: (ty + 0.5) * TILE });
    tree[I(tx, ty)] = Tree.None;
  };

  const pickType = (kind: SettlementKind, f: number): BuildingType => {
    const r = rng.next();
    switch (kind) {
      case 'town':
        if (f < 0.4) return r < 0.4 ? 'apartment' : r < 0.6 ? 'shop' : r < 0.9 ? 'house' : 'garage';
        return r < 0.45 ? 'house' : r < 0.72 ? 'woodHouse' : r < 0.85 ? 'shed' : r < 0.95 ? 'garage' : 'shop';
      case 'village':
        return r < 0.55 ? 'woodHouse' : r < 0.7 ? 'house' : r < 0.85 ? 'shed' : r < 0.95 ? 'barn' : 'shop';
      case 'industrial':
        return r < 0.3 ? 'warehouse' : r < 0.45 ? 'factory' : r < 0.75 ? 'garage' : 'shed';
      case 'military':
        return r < 0.45 ? 'barracks' : r < 0.85 ? 'tent' : 'garage';
      case 'farm':
        return r < 0.35 ? 'barn' : r < 0.5 ? 'silo' : r < 0.75 ? 'tractorShed' : r < 0.9 ? 'shed' : 'woodHouse';
      default:
        return 'huntingShack';
    }
  };

  settlements.forEach((s, si) => {
    const cx = Math.floor(s.x / TILE), cy = Math.floor(s.y / TILE);
    const R = s.r / TILE;
    if (s.kind === 'hunting') {
      for (let k = 0; k < 20 && !place('huntingShack', cx - 1 + rng.int(-4, 4), cy - 1 + rng.int(-4, 4), si, false, 0); k++);
      for (let k = 0; k < 3; k++) {
        const a = rng.range(0, Math.PI * 2), d = rng.range(8, 18);
        place('huntingStand', Math.round(cx + Math.cos(a) * d), Math.round(cy + Math.sin(a) * d), si, false, 0);
      }
      return;
    }
    // Axis-aligned street grid
    const spacing = s.kind === 'military' ? 18 : s.kind === 'industrial' ? 20 : s.kind === 'farm' ? 22 : 14;
    const ox = cx + rng.int(0, spacing - 1), oy = cy + rng.int(0, spacing - 1);
    const lines: { horiz: boolean; c: number; a: number; b: number }[] = [];
    for (let k = -Math.floor(R / spacing); k <= Math.floor(R / spacing); k++) {
      const c = oy + k * spacing;
      const half = Math.sqrt(Math.max(0, R * R - (c - cy) ** 2)) * rng.range(0.6, 1);
      if (half > 6) lines.push({ horiz: true, c, a: Math.round(cx - half), b: Math.round(cx + half) });
      const c2 = ox + k * spacing;
      const half2 = Math.sqrt(Math.max(0, R * R - (c2 - cx) ** 2)) * rng.range(0.6, 1);
      if (half2 > 6 && (s.kind === 'town' || s.kind === 'industrial' || s.kind === 'military' || rng.chance(0.5))) {
        lines.push({ horiz: false, c: c2, a: Math.round(cy - half2), b: Math.round(cy + half2) });
      }
    }
    const streetPts: { x: number; y: number; horiz: boolean }[] = [];
    for (const L of lines) {
      // clip line at water
      let segStart: number | null = null;
      const flush = (end: number) => {
        if (segStart !== null && end - segStart > 4) {
          const p1 = L.horiz ? { x: segStart * TILE, y: (L.c + 0.5) * TILE } : { x: (L.c + 0.5) * TILE, y: segStart * TILE };
          const p2 = L.horiz ? { x: end * TILE, y: (L.c + 0.5) * TILE } : { x: (L.c + 0.5) * TILE, y: end * TILE };
          roads.push({ kind: 'street', pts: [p1, p2] });
          markRoad([p1, p2], 0.5);
          for (let t = segStart; t < end; t += 1) streetPts.push(L.horiz ? { x: t, y: L.c, horiz: true } : { x: L.c, y: t, horiz: false });
        }
        segStart = null;
      };
      for (let t = L.a; t <= L.b; t++) {
        const x = L.horiz ? t : L.c, y = L.horiz ? L.c : t;
        const ok = inb(x, y) && !isWaterTile(I(x, y)) && ground[I(x, y)] !== Ground.Rock;
        if (ok && segStart === null) segStart = t;
        if (!ok) flush(t);
      }
      flush(L.b);
    }
    // specials near the centre
    const specials: BuildingType[] = [];
    if (s.kind === 'town') specials.push('police', 'clinic', 'church', 'apartment', 'apartment');
    if (s.kind === 'village' && rng.chance(0.6)) specials.push('church');
    if (s.kind === 'village' && s.name === 'Gorelovo') specials.push('clinic', 'police');
    if (s.kind === 'military') specials.push('hq', 'barracks', 'barracks');
    if (s.kind === 'industrial') specials.push('factory', 'warehouse');
    const order = streetPts
      .map((p) => ({ p, d: Math.hypot(p.x - cx, p.y - cy) }))
      .sort((a, b) => a.d - b.d);
    for (const sp of specials) {
      for (let k = 0; k < order.length; k += 3) {
        const { p } = order[k];
        const [bw, bh] = BUILDING_SIZE[sp];
        const side = rng.chance(0.5) ? 1 : -1;
        const tx = p.horiz ? p.x : side > 0 ? p.x + 2 : p.x - 1 - bw;
        const ty = p.horiz ? (side > 0 ? p.y + 2 : p.y - 1 - bh) : p.y;
        if (place(sp, tx, ty, si)) break;
      }
    }
    // fill along streets
    const density = s.kind === 'farm' ? 0.25 : s.kind === 'military' ? 0.5 : s.kind === 'industrial' ? 0.45 : 0.85;
    for (let k = 0; k < streetPts.length; k++) {
      const p = streetPts[k];
      if (k % 2 || !rng.chance(density)) continue;
      const f = Math.hypot(p.x - cx, p.y - cy) / R;
      for (const side of [1, -1]) {
        const type = pickType(s.kind, f);
        const rot = (type === 'apartment' || type === 'barracks') && !p.horiz;
        let [bw, bh] = BUILDING_SIZE[type];
        if (rot) [bw, bh] = [bh, bw];
        const gap = s.kind === 'village' || s.kind === 'farm' ? rng.int(2, 4) : 2;
        const tx = p.horiz ? p.x : side > 0 ? p.x + gap : p.x + 1 - gap - bw;
        const ty = p.horiz ? (side > 0 ? p.y + gap : p.y + 1 - gap - bh) : p.y;
        place(type, tx, ty, si, rot);
      }
    }
    // water pumps
    const pumps = s.kind === 'town' ? 3 : s.kind === 'village' ? 2 : 1;
    for (let k = 0, tries = 0; k < pumps && tries < 200; tries++) {
      const p = order[Math.floor(rng.next() * Math.min(order.length, 40 + k * 60))];
      if (!p) break;
      const tx = p.p.horiz ? p.p.x : p.p.x + 1, ty = p.p.horiz ? p.p.y + 1 : p.p.y;
      if (!inb(tx, ty) || bmap[I(tx, ty)] || road[I(tx, ty)] || isWaterTile(I(tx, ty))) continue;
      if (pois.some((q) => Math.hypot(q.x - (tx + 0.5) * TILE, q.y - (ty + 0.5) * TILE) < 60)) continue;
      addPoi(s.kind === 'farm' ? 'well' : 'waterPump', tx, ty);
      k++;
    }
    if (s.kind === 'military') {
      const r = R * 0.95;
      const x0 = (cx - r) * TILE, x1 = (cx + r) * TILE, y0 = (cy - r) * TILE, y1 = (cy + r) * TILE;
      const gw = 14;
      const midx = (x0 + x1) / 2;
      fences.push({ x1: x0, y1: y0, x2: x1, y2: y0 }, { x1: x1, y1: y0, x2: x1, y2: y1 }, { x1: x0, y1: y0, x2: x0, y2: y1 });
      fences.push({ x1: x0, y1: y1, x2: midx - gw, y2: y1 }, { x1: midx + gw, y1: y1, x2: x1, y2: y1 });
      for (const [qx, qy] of [[cx - r + 1, cy - r + 1], [cx + r - 2, cy - r + 1], [cx - r + 1, cy + r - 2], [cx + r - 2, cy + r - 2]]) {
        place('watchtower', Math.round(qx), Math.round(qy), si, false, 0);
      }
      for (let y = Math.floor(cy - r); y <= cy + r; y++) for (let x = Math.floor(cx - r); x <= cx + r; x++) {
        if (!inb(x, y)) continue;
        const i = I(x, y);
        if (!isWaterTile(i) && ground[i] !== Ground.Rock && !bmap[i]) {
          if (hash2(x, y, 9) < 0.55 || Math.abs(x - cx) < r * 0.6 && Math.abs(y - cy) < r * 0.6) {
            ground[i] = Ground.Concrete; tree[i] = Tree.None;
          }
        }
      }
    }
  });

  // Fuel stations on main roads between settlements
  const mainRoads = roads.filter((r) => r.kind === 'main' && r.pts.length > 10);
  for (let k = 0; k < 3 && mainRoads.length; k++) {
    const r = mainRoads[(k * 3 + 1) % mainRoads.length];
    const p = r.pts[Math.floor(r.pts.length * rng.range(0.35, 0.65))];
    const tx = Math.floor(p.x / TILE), ty = Math.floor(p.y / TILE);
    for (const [dx, dy] of [[2, -2], [-7, -2], [-2, 2], [-2, -6]]) {
      const b = place('fuelStation', tx + dx, ty + dy, -1, false, 0);
      if (b) {
        const px = dx > 0 ? b.tx - 1 : dx < -2 ? b.tx + b.tw : b.tx + 2;
        const py = dy > 0 ? b.ty - 1 : dy < -2 ? b.ty + b.th : b.ty + 2;
        if (inb(px, py)) addPoi('fuelPump', px, py);
        break;
      }
    }
  }

  // Scattered hunting stands at forest edges
  for (let k = 0, tries = 0; k < 14 && tries < 4000; tries++) {
    const x = rng.int(10, N - 10), y = rng.int(10, N - 10);
    if (ground[I(x, y)] !== Ground.Grass) continue;
    let forest = 0;
    for (let oy = -3; oy <= 3; oy++) for (let ox = -3; ox <= 3; ox++) if (ground[I(x + ox, y + oy)] === Ground.Forest) forest++;
    if (forest < 12 || forest > 30) continue;
    if (settlements.some((s) => Math.hypot(s.x / TILE - x, s.y / TILE - y) < s.r / TILE + 20)) continue;
    if (place('huntingStand', x, y, -1, false, 0)) k++;
  }

  // ---------- 7. Fields & tree lines ----------
  onProgress?.('Ploughing fields…');
  for (const s of settlements) {
    if (s.kind !== 'farm' && s.kind !== 'village') continue;
    const count = s.kind === 'farm' ? 7 : 3;
    for (let k = 0; k < count; k++) {
      const a = rng.range(0, Math.PI * 2), d = rng.range(s.r * 0.8, s.r * 2.4) / TILE;
      const fx = Math.round(s.x / TILE + Math.cos(a) * d), fy = Math.round(s.y / TILE + Math.sin(a) * d);
      const fw = rng.int(25, 60), fh = rng.int(20, 45);
      let bad = 0;
      for (let y = fy; y < fy + fh; y += 3) for (let x = fx; x < fx + fw; x += 3) {
        if (!inb(x, y)) { bad += 10; continue; }
        const i = I(x, y);
        if (isWaterTile(i) || ground[i] === Ground.Rock || bmap[i] || slopeAt(x, y) > 0.2) bad++;
      }
      if (bad > 10) continue;
      for (let y = fy - 1; y <= fy + fh; y++) for (let x = fx - 1; x <= fx + fw; x++) {
        if (!inb(x, y)) continue;
        const i = I(x, y);
        if (isWaterTile(i) || bmap[i] || road[i] || ground[i] === Ground.Rock || ground[i] === Ground.Yard) continue;
        const edge = y === fy - 1 || y === fy + fh || x === fx - 1 || x === fx + fw;
        if (edge) {
          if (hash2(x, y, seed + 5) < 0.55) { tree[i] = hash2(x, y, seed + 6) < 0.7 ? Tree.Birch : Tree.Bush; ground[i] = Ground.Grass; }
        } else {
          ground[i] = Ground.Field;
          tree[i] = Tree.None;
        }
      }
    }
  }
  // Tree lines along main roads in open land
  for (const r of roads) {
    if (r.kind !== 'main') continue;
    for (let k = 1; k < r.pts.length - 1; k++) {
      const a = r.pts[k - 1], b = r.pts[k + 1];
      const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1;
      for (const side of [1, -1]) {
        const px = r.pts[k].x + (-dy / len) * side * 10, py = r.pts[k].y + (dx / len) * side * 10;
        const tx = Math.floor(px / TILE), ty = Math.floor(py / TILE);
        if (!inb(tx, ty)) continue;
        const i = I(tx, ty);
        if (ground[i] === Ground.Grass && !road[i] && !bmap[i] && hash2(tx, ty, seed + 8) < 0.5) tree[i] = Tree.Birch;
      }
    }
  }

  // Wells in the countryside
  for (let k = 0, tries = 0; k < 8 && tries < 2000; tries++) {
    const r = rng.pick(roads);
    if (r.kind === 'street') continue;
    const p = rng.pick(r.pts);
    const tx = Math.floor(p.x / TILE) + rng.pick([-2, 2]), ty = Math.floor(p.y / TILE) + rng.pick([-2, 2]);
    if (!inb(tx, ty) || isWaterTile(I(tx, ty)) || road[I(tx, ty)] || bmap[I(tx, ty)]) continue;
    if (pois.some((q) => Math.hypot(q.x - tx * TILE, q.y - ty * TILE) < 400)) continue;
    addPoi('well', tx, ty);
    k++;
  }

  // ---------- 8. Loot zones ----------
  onProgress?.('Painting loot zones…');
  const zones = defaultZoneGrid(ground, coastD, settlements, buildings);

  return { seed, height, ground, tree, road, bmap, zones, zonesDefault: zones.slice(), buildings, pois, settlements, roads, fences };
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
    const cx = (b.tx + b.tw / 2) * TILE, cy = (b.ty + b.th / 2) * TILE;
    if (b.type === 'police') paint(cx, cy, 40, 'police');
    if (b.type === 'clinic') paint(cx, cy, 40, 'medical');
    if (b.type === 'fuelStation') paint(cx, cy, 40, 'industrial');
  }
  return zones;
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
