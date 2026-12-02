// Terrain rendering: a 1px-per-tile overview of the whole map, plus detailed chunks that are
// rendered on demand (pixel-blended ground, roads, buildings, trees) and cached.

import { MAP_TILES, TILE } from '../config';
import { clamp, hash2 } from '../rng';
import { Building, BuildingType, Ground, Tree, WorldData } from '../world/types';

export const CHUNK_TILES = 32;
export const PPT = 14; // pixels per tile in detail chunks (3.5 px per metre)
export const PPM = PPT / TILE;
const CHUNK_PX = CHUNK_TILES * PPT;
const N = MAP_TILES;

const GROUND_RGB: Record<number, [number, number, number]> = {
  [Ground.Sea]: [46, 70, 84],
  [Ground.Beach]: [170, 160, 126],
  [Ground.Grass]: [98, 112, 66],
  [Ground.Field]: [140, 128, 80],
  [Ground.Forest]: [58, 72, 44],
  [Ground.Rock]: [118, 114, 106],
  [Ground.Lake]: [52, 80, 90],
  [Ground.River]: [58, 86, 94],
  [Ground.Marsh]: [86, 96, 70],
  [Ground.Yard]: [102, 102, 86],
  [Ground.Concrete]: [116, 116, 110],
};

const ROOF: Record<BuildingType, string> = {
  house: '#7b4a3a', woodHouse: '#6b5a48', apartment: '#8d8c86', shop: '#6f7570', police: '#4f5e78', clinic: '#c9c7bd',
  church: '#4d6b5a', shed: '#5d5548', barn: '#6e3d30', silo: '#9a968a', tractorShed: '#5f6460', warehouse: '#77796f',
  factory: '#686a63', garage: '#5f615c', barracks: '#56603e', tent: '#5c6640', watchtower: '#4e4a3e', hq: '#5a6146',
  huntingStand: '#5a4632', huntingShack: '#5b4a36', fuelStation: '#a8a49a',
};

export class TerrainRenderer {
  overview: HTMLCanvasElement;
  private rgb: Uint8Array;
  private cache = new Map<number, HTMLCanvasElement>();
  private maxCache = 40;
  private roadBoxes: { x0: number; y0: number; x1: number; y1: number }[];

  constructor(private w: WorldData) {
    this.rgb = new Uint8Array(N * N * 3);
    this.computeColors();
    this.roadBoxes = w.roads.map((r) => {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const p of r.pts) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
      return { x0: x0 - 10, y0: y0 - 10, x1: x1 + 10, y1: y1 + 10 };
    });
    this.overview = this.renderOverview();
  }

  invalidate() {
    this.cache.clear();
  }

  private computeColors() {
    const { height, ground, tree } = this.w;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const i = y * N + x;
      const g = ground[i];
      let [r, gg, b] = GROUND_RGB[g] ?? [100, 100, 100];
      const h = height[i];
      if (g === Ground.Sea || g === Ground.Lake || g === Ground.River) {
        const depth = clamp(-h / 10, 0, 1);
        r = r * (1 - depth * 0.35); gg = gg * (1 - depth * 0.3); b = b * (1 - depth * 0.2);
      } else {
        const hx = height[y * N + Math.min(N - 1, x + 1)] - height[y * N + Math.max(0, x - 1)];
        const hy = height[Math.min(N - 1, y + 1) * N + x] - height[Math.max(0, y - 1) * N + x];
        const shade = clamp(1 - (hx + hy) * 0.06, 0.62, 1.3);
        const alt = clamp(h / 220, 0, 1);
        r = (r + alt * 18) * shade; gg = (gg + alt * 8) * shade; b = (b + alt * 14) * shade;
        if (tree[i] && g === Ground.Forest) { r *= 0.85; gg *= 0.88; b *= 0.85; }
      }
      this.rgb[i * 3] = clamp(r, 0, 255);
      this.rgb[i * 3 + 1] = clamp(gg, 0, 255);
      this.rgb[i * 3 + 2] = clamp(b, 0, 255);
    }
  }

  private renderOverview() {
    const c = document.createElement('canvas');
    c.width = N;
    c.height = N;
    const ctx = c.getContext('2d')!;
    const img = ctx.createImageData(N, N);
    const { tree, bmap } = this.w;
    for (let i = 0; i < N * N; i++) {
      let r = this.rgb[i * 3], g = this.rgb[i * 3 + 1], b = this.rgb[i * 3 + 2];
      if (tree[i] && tree[i] !== Tree.Bush) { r *= 0.72; g *= 0.8; b *= 0.72; }
      if (bmap[i]) { r = 70; g = 66; b = 60; }
      img.data[i * 4] = r; img.data[i * 4 + 1] = g; img.data[i * 4 + 2] = b; img.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    ctx.scale(1 / TILE, 1 / TILE);
    for (const r of this.w.roads) {
      ctx.strokeStyle = r.kind === 'dirt' ? '#7d6c52' : '#5d5c57';
      ctx.lineWidth = r.kind === 'main' ? 8 : 5;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      r.pts.forEach((p, k) => (k ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
      ctx.stroke();
    }
    for (const b of this.w.buildings) {
      ctx.fillStyle = ROOF[b.type];
      ctx.fillRect(b.tx * TILE, b.ty * TILE, b.tw * TILE, b.th * TILE);
    }
    return c;
  }

  /** Returns a cached chunk or renders it if `allowRender`. */
  chunk(cx: number, cy: number, allowRender: boolean): HTMLCanvasElement | null {
    const key = cy * 1000 + cx;
    const c = this.cache.get(key);
    if (c) {
      this.cache.delete(key);
      this.cache.set(key, c);
      return c;
    }
    if (!allowRender) return null;
    const out = this.renderChunk(cx, cy);
    this.cache.set(key, out);
    if (this.cache.size > this.maxCache) {
      const first = this.cache.keys().next().value as number;
      this.cache.delete(first);
    }
    return out;
  }

  private renderChunk(cx: number, cy: number) {
    const c = document.createElement('canvas');
    c.width = CHUNK_PX;
    c.height = CHUNK_PX;
    const ctx = c.getContext('2d')!;
    const img = ctx.createImageData(CHUNK_PX, CHUNK_PX);
    const d = img.data;
    const rgb = this.rgb;
    const ground = this.w.ground;
    const t0x = cx * CHUNK_TILES, t0y = cy * CHUNK_TILES;
    for (let py = 0; py < CHUNK_PX; py++) {
      const fy = t0y + (py + 0.5) / PPT - 0.5;
      const y0 = clamp(Math.floor(fy), 0, N - 1), y1 = clamp(y0 + 1, 0, N - 1);
      const ty = fy - Math.floor(fy);
      for (let px = 0; px < CHUNK_PX; px++) {
        const fx = t0x + (px + 0.5) / PPT - 0.5;
        const x0 = clamp(Math.floor(fx), 0, N - 1), x1 = clamp(x0 + 1, 0, N - 1);
        const tx = fx - Math.floor(fx);
        const i00 = (y0 * N + x0) * 3, i10 = (y0 * N + x1) * 3, i01 = (y1 * N + x0) * 3, i11 = (y1 * N + x1) * 3;
        const w00 = (1 - tx) * (1 - ty), w10 = tx * (1 - ty), w01 = (1 - tx) * ty, w11 = tx * ty;
        let r = rgb[i00] * w00 + rgb[i10] * w10 + rgb[i01] * w01 + rgb[i11] * w11;
        let g = rgb[i00 + 1] * w00 + rgb[i10 + 1] * w10 + rgb[i01 + 1] * w01 + rgb[i11 + 1] * w11;
        let b = rgb[i00 + 2] * w00 + rgb[i10 + 2] * w10 + rgb[i01 + 2] * w01 + rgb[i11 + 2] * w11;
        const gx = t0x * PPT + px, gy = t0y * PPT + py;
        const nz = (hash2(gx, gy, 7) - 0.5) * 10 + (hash2(gx >> 2, gy >> 2, 3) - 0.5) * 8;
        const nt = ground[clamp(Math.round(fy), 0, N - 1) * N + clamp(Math.round(fx), 0, N - 1)];
        let stripe = 0;
        if (nt === Ground.Field) stripe = ((gy >> 1) % 3 === 0 ? -9 : 3);
        else if (nt === Ground.Sea || nt === Ground.Lake || nt === Ground.River) stripe = Math.sin(gx * 0.05 + gy * 0.13) * 2;
        const k = (py * CHUNK_PX + px) * 4;
        d[k] = r + nz + stripe;
        d[k + 1] = g + nz + stripe;
        d[k + 2] = b + nz * 0.8 + stripe;
        d[k + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);

    // vector layers in metres
    const mx = t0x * TILE, my = t0y * TILE, size = CHUNK_TILES * TILE;
    ctx.save();
    ctx.scale(PPM, PPM);
    ctx.translate(-mx, -my);
    this.drawRoads(ctx, mx, my, size);
    this.drawFences(ctx);
    this.drawPois(ctx, mx, my, size);
    // buildings + trees, sorted by row for nice overlap
    const margin = 3;
    const blds = new Set<number>();
    for (let ty = t0y - margin; ty < t0y + CHUNK_TILES + margin; ty++) {
      if (ty < 0 || ty >= N) continue;
      for (let tx = t0x - margin; tx < t0x + CHUNK_TILES + margin; tx++) {
        if (tx < 0 || tx >= N) continue;
        const i = ty * N + tx;
        const bi = this.w.bmap[i];
        if (bi && !blds.has(bi)) {
          blds.add(bi);
        }
      }
    }
    // building shadows first, then roofs
    const list = [...blds].map((id) => this.w.buildings[id - 1]);
    for (const b of list) this.drawBuildingShadow(ctx, b);
    for (const b of list) this.drawBuilding(ctx, b);
    for (let ty = t0y - margin; ty < t0y + CHUNK_TILES + margin; ty++) {
      if (ty < 0 || ty >= N) continue;
      for (let tx = t0x - margin; tx < t0x + CHUNK_TILES + margin; tx++) {
        if (tx < 0 || tx >= N) continue;
        const t = this.w.tree[ty * N + tx];
        if (t) this.drawTree(ctx, t, tx, ty, true);
      }
    }
    for (let ty = t0y - margin; ty < t0y + CHUNK_TILES + margin; ty++) {
      if (ty < 0 || ty >= N) continue;
      for (let tx = t0x - margin; tx < t0x + CHUNK_TILES + margin; tx++) {
        if (tx < 0 || tx >= N) continue;
        const t = this.w.tree[ty * N + tx];
        if (t) this.drawTree(ctx, t, tx, ty, false);
      }
    }
    ctx.restore();
    return c;
  }

  private drawRoads(ctx: CanvasRenderingContext2D, mx: number, my: number, size: number) {
    const roads = this.w.roads;
    const pass = (kinds: string[], width: (k: string) => number, color: (k: string) => string, dash?: number[]) => {
      for (let k = 0; k < roads.length; k++) {
        const r = roads[k], bb = this.roadBoxes[k];
        if (!kinds.includes(r.kind)) continue;
        if (bb.x1 < mx || bb.y1 < my || bb.x0 > mx + size || bb.y0 > my + size) continue;
        ctx.strokeStyle = color(r.kind);
        ctx.lineWidth = width(r.kind);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.setLineDash(dash ?? []);
        ctx.beginPath();
        r.pts.forEach((p, j) => (j ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
        ctx.stroke();
      }
      ctx.setLineDash([]);
    };
    pass(['dirt'], () => 4.6, () => 'rgba(70,58,40,0.55)');
    pass(['dirt'], () => 3.4, () => '#7a6a4f');
    pass(['main', 'street'], (k) => (k === 'main' ? 8.5 : 6), () => 'rgba(40,40,36,0.6)');
    pass(['main', 'street'], (k) => (k === 'main' ? 7 : 5), (k) => (k === 'main' ? '#5b5a55' : '#64625b'));
    pass(['main'], () => 0.3, () => 'rgba(210,205,170,0.55)', [3, 5]);
    // bridges: dark railings where road crosses water
    const { road } = this.w;
    ctx.fillStyle = 'rgba(30,30,28,0.9)';
    const t0x = Math.floor(mx / TILE), t0y = Math.floor(my / TILE), T = Math.ceil(size / TILE);
    for (let ty = t0y; ty < t0y + T; ty++) for (let tx = t0x; tx < t0x + T; tx++) {
      if (road[ty * N + tx] === 2) {
        ctx.fillRect(tx * TILE - 0.3, ty * TILE - 0.3, TILE + 0.6, 0.5);
        ctx.fillRect(tx * TILE - 0.3, ty * TILE + TILE - 0.2, TILE + 0.6, 0.5);
      }
    }
  }

  private drawFences(ctx: CanvasRenderingContext2D) {
    ctx.strokeStyle = 'rgba(40,42,38,0.9)';
    ctx.lineWidth = 0.4;
    for (const f of this.w.fences) {
      ctx.beginPath();
      ctx.moveTo(f.x1, f.y1);
      ctx.lineTo(f.x2, f.y2);
      ctx.stroke();
    }
  }

  private drawPois(ctx: CanvasRenderingContext2D, mx: number, my: number, size: number) {
    for (const p of this.w.pois) {
      if (p.x < mx - 5 || p.y < my - 5 || p.x > mx + size + 5 || p.y > my + size + 5) continue;
      if (p.kind === 'waterPump') {
        ctx.fillStyle = 'rgba(0,0,0,0.35)';
        ctx.fillRect(p.x - 0.6, p.y - 0.6, 2, 2);
        ctx.fillStyle = '#3d6a7a';
        ctx.fillRect(p.x - 1, p.y - 1, 1.6, 1.6);
        ctx.strokeStyle = '#2a2a2a';
        ctx.lineWidth = 0.25;
        ctx.beginPath();
        ctx.moveTo(p.x - 0.2, p.y - 0.2);
        ctx.lineTo(p.x + 1.3, p.y - 1.2);
        ctx.stroke();
      } else if (p.kind === 'well') {
        ctx.fillStyle = '#7d7a72';
        ctx.beginPath(); ctx.arc(p.x, p.y, 1.4, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#20343c';
        ctx.beginPath(); ctx.arc(p.x, p.y, 0.8, 0, Math.PI * 2); ctx.fill();
      } else {
        ctx.fillStyle = '#9b3b2b';
        ctx.fillRect(p.x - 0.8, p.y - 0.5, 1.6, 1);
      }
    }
  }

  private drawBuildingShadow(ctx: CanvasRenderingContext2D, b: Building) {
    const x = b.tx * TILE, y = b.ty * TILE, w = b.tw * TILE, h = b.th * TILE;
    const tall = b.type === 'apartment' ? 5 : b.type === 'silo' || b.type === 'watchtower' || b.type === 'church' ? 4 : b.type === 'tent' || b.type === 'huntingStand' ? 1 : 2;
    ctx.fillStyle = 'rgba(15,18,12,0.38)';
    ctx.fillRect(x + tall * 0.7, y + tall * 0.9, w, h);
  }

  private drawBuilding(ctx: CanvasRenderingContext2D, b: Building) {
    const x = b.tx * TILE, y = b.ty * TILE, w = b.tw * TILE, h = b.th * TILE;
    const roof = ROOF[b.type];
    ctx.fillStyle = roof;
    if (b.type === 'silo') {
      ctx.beginPath(); ctx.arc(x + w / 2, y + h / 2, w / 2 - 0.4, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.3)'; ctx.lineWidth = 0.3; ctx.stroke();
      return;
    }
    if (b.type === 'huntingStand' || b.type === 'watchtower') {
      ctx.fillRect(x + 0.6, y + 0.6, w - 1.2, h - 1.2);
      ctx.strokeStyle = 'rgba(20,16,10,0.8)'; ctx.lineWidth = 0.3;
      ctx.strokeRect(x + 0.6, y + 0.6, w - 1.2, h - 1.2);
      ctx.beginPath(); ctx.moveTo(x + w / 2, y + h - 0.6); ctx.lineTo(x + w / 2, y + h + 1.4); ctx.stroke();
      return;
    }
    const inset = b.type === 'tent' ? 0.5 : 0.3;
    ctx.fillRect(x + inset, y + inset, w - inset * 2, h - inset * 2);
    ctx.strokeStyle = 'rgba(15,15,12,0.55)';
    ctx.lineWidth = 0.35;
    ctx.strokeRect(x + inset, y + inset, w - inset * 2, h - inset * 2);
    const flat = b.type === 'apartment' || b.type === 'warehouse' || b.type === 'factory' || b.type === 'police' || b.type === 'clinic' || b.type === 'hq' || b.type === 'garage' || b.type === 'fuelStation' || b.type === 'shop';
    if (flat) {
      ctx.strokeStyle = 'rgba(255,255,255,0.08)';
      ctx.strokeRect(x + 1.2, y + 1.2, w - 2.4, h - 2.4);
      // vents / roof details
      ctx.fillStyle = 'rgba(30,30,28,0.45)';
      const n = Math.max(1, Math.floor((w * h) / 120));
      for (let k = 0; k < n; k++) {
        const vx = x + 2 + hash2(b.id, k, 1) * (w - 4), vy = y + 2 + hash2(b.id, k, 2) * (h - 4);
        ctx.fillRect(vx, vy, 1, 1);
      }
      if (b.type === 'clinic') {
        ctx.fillStyle = '#a63a32';
        ctx.fillRect(x + w / 2 - 0.5, y + h / 2 - 2, 1, 4);
        ctx.fillRect(x + w / 2 - 2, y + h / 2 - 0.5, 4, 1);
      }
      if (b.type === 'police') {
        ctx.fillStyle = '#c9c4b0';
        ctx.fillRect(x + 1.5, y + 1.5, 2, 1);
      }
    } else {
      // pitched roof ridge
      ctx.strokeStyle = 'rgba(0,0,0,0.35)';
      ctx.lineWidth = 0.3;
      ctx.beginPath();
      if (w >= h) { ctx.moveTo(x + 0.5, y + h / 2); ctx.lineTo(x + w - 0.5, y + h / 2); }
      else { ctx.moveTo(x + w / 2, y + 0.5); ctx.lineTo(x + w / 2, y + h - 0.5); }
      ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.06)';
      if (w >= h) ctx.fillRect(x + 0.3, y + 0.3, w - 0.6, h / 2 - 0.3);
      else ctx.fillRect(x + 0.3, y + 0.3, w / 2 - 0.3, h - 0.6);
      if (b.type === 'church') {
        ctx.fillStyle = '#b89a4a';
        ctx.beginPath(); ctx.arc(x + w / 2, y + 2.5, 1.6, 0, Math.PI * 2); ctx.fill();
      }
    }
    // abandoned feel: occasional rust/moss stains
    if (hash2(b.id, 9, 9) < 0.5) {
      ctx.fillStyle = 'rgba(60,40,20,0.18)';
      ctx.fillRect(x + hash2(b.id, 3, 3) * (w - 2), y + hash2(b.id, 4, 4) * (h - 2), 2, 1.5);
    }
  }

  private drawTree(ctx: CanvasRenderingContext2D, t: number, tx: number, ty: number, shadow: boolean) {
    const jx = hash2(tx, ty, 11), jy = hash2(tx, ty, 12), js = hash2(tx, ty, 13);
    const x = (tx + 0.2 + jx * 0.6) * TILE, y = (ty + 0.2 + jy * 0.6) * TILE;
    let r: number, col: string, hi: string;
    switch (t) {
      case Tree.Birch: r = 1.7 + js * 0.8; col = '#6f8248'; hi = '#90a262'; break;
      case Tree.Pine: r = 2.1 + js * 0.8; col = '#3c5530'; hi = '#4d6a3b'; break;
      case Tree.Spruce: r = 2 + js * 0.7; col = '#2c4330'; hi = '#3a573c'; break;
      case Tree.Oak: r = 2.9 + js * 1.1; col = '#4b6431'; hi = '#5f7a3c'; break;
      default: r = 1 + js * 0.6; col = '#4a5a33'; hi = '#5b6c3e';
    }
    if (shadow) {
      ctx.fillStyle = 'rgba(10,14,8,0.33)';
      ctx.beginPath();
      ctx.ellipse(x + r * 0.55, y + r * 0.7, r, r * 0.9, 0, 0, Math.PI * 2);
      ctx.fill();
      return;
    }
    ctx.fillStyle = col;
    if (t === Tree.Spruce) {
      ctx.beginPath();
      const n = 8;
      for (let k = 0; k < n * 2; k++) {
        const a = (k / (n * 2)) * Math.PI * 2 + js;
        const rr = k % 2 ? r * 0.55 : r;
        const px = x + Math.cos(a) * rr, py = y + Math.sin(a) * rr;
        k ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = hi;
      ctx.beginPath(); ctx.arc(x - r * 0.15, y - r * 0.15, r * 0.3, 0, Math.PI * 2); ctx.fill();
    } else {
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = hi;
      ctx.beginPath(); ctx.arc(x - r * 0.3, y - r * 0.3, r * 0.5, 0, Math.PI * 2); ctx.fill();
      if (t === Tree.Birch) {
        ctx.fillStyle = 'rgba(230,225,210,0.5)';
        ctx.fillRect(x - 0.15, y - 0.15, 0.3, 0.3);
      }
    }
  }
}
