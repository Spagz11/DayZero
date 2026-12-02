// Bakes the aerial "satellite photo" ground texture: mottled olive meadows, a patchwork of
// crops with furrows, dark clumpy forest canopy, gardens, yards, concrete and water.

import { MAP_METERS, MAP_TILES, TILE } from '../config';
import { clamp, mulberry32 } from '../rng';
import { Crop, Ground, Tree, WorldData } from '../world/types';

type RGB = [number, number, number];

/** Fast tileable value noise from a lookup table. */
class TNoise {
  private t: Float32Array;
  constructor(seed: number, private n = 256) {
    const r = mulberry32(seed);
    this.t = new Float32Array(n * n);
    for (let i = 0; i < n * n; i++) this.t[i] = r();
  }
  v(x: number, y: number) {
    const n = this.n;
    const xi = Math.floor(x), yi = Math.floor(y);
    let fx = x - xi, fy = y - yi;
    fx = fx * fx * (3 - 2 * fx);
    fy = fy * fy * (3 - 2 * fy);
    const x0 = ((xi % n) + n) % n, y0 = ((yi % n) + n) % n;
    const x1 = (x0 + 1) % n, y1 = (y0 + 1) % n;
    const t = this.t;
    const a = t[y0 * n + x0], b = t[y0 * n + x1], c = t[y1 * n + x0], d = t[y1 * n + x1];
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  }
  fbm(x: number, y: number, o = 3) {
    let s = 0, a = 0.5, f = 1, nrm = 0;
    for (let i = 0; i < o; i++) { s += this.v(x * f, y * f) * a; nrm += a; a *= 0.5; f *= 2.03; }
    return s / nrm;
  }
}

const CROP: Record<Crop, RGB> = {
  wheat: [156, 146, 98], barley: [166, 156, 108], green: [110, 124, 68], ploughed: [114, 100, 76],
  fallow: [126, 124, 82], hay: [142, 136, 92], potato: [98, 106, 64], meadow: [118, 122, 74],
};

const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

let noiseCache: { seed: number; n1: TNoise; n2: TNoise; n3: TNoise } | null = null;
const ROOFS: Record<string, string> = {
  house: '#8a5040', woodHouse: '#6e6458', apartment: '#8e8c84', shop: '#7a7a72', police: '#6a7280', clinic: '#b8b6ae',
  hospital: '#b8b6ae', school: '#8a8478', church: '#5d7466', barn: '#7a4636', cowshed: '#8a8a84', warehouse: '#8a8c86',
  factory: '#7a7a74', hangar: '#7c8078', barracks: '#5a6444', tent: '#5d6440', ship: '#5a2a22',
};

/**
 * Paints the aerial ground texture for a square region of the map (x0,y0 .. +m metres) at `size` pixels.
 * `roofs` also stamps building footprints (used for the zoomed-out whole-map texture).
 */
export function buildGroundTexture(w: WorldData, size: number, x0 = 0, y0 = 0, m = MAP_METERS, roofs = false) {
  const N = MAP_TILES;
  const mpp = m / size;
  if (!noiseCache || noiseCache.seed !== w.seed) noiseCache = { seed: w.seed, n1: new TNoise(w.seed + 1), n2: new TNoise(w.seed + 2), n3: new TNoise(w.seed + 3) };
  const { n1, n2, n3 } = noiseCache;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const d = img.data;

  const { ground, tree, height, fieldMap, fields } = w;
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const mx = x0 + (px + 0.5) * mpp, my = y0 + (py + 0.5) * mpp;
      // jittered lookup makes every land-cover border organic instead of tile-shaped
      const jx = (n1.v(mx / 9, my / 9) - 0.5) * 12 + (n2.v(mx / 3, my / 3) - 0.5) * 3, jy = (n1.v(mx / 9 + 40, my / 9 + 40) - 0.5) * 12 + (n2.v(mx / 3 + 9, my / 3) - 0.5) * 3;
      const tx = clamp(Math.floor((mx + jx) / TILE), 0, N - 1), ty = clamp(Math.floor((my + jy) / TILE), 0, N - 1);
      const ti = ty * N + tx;
      const g = ground[ti];
      const h = height[clamp(Math.floor(my / TILE), 0, N - 1) * N + clamp(Math.floor(mx / TILE), 0, N - 1)];
      if (mx < 0 || my < 0 || mx > MAP_METERS || my > MAP_METERS) { const k = (py * size + px) * 4; d[k] = 78; d[k + 1] = 86; d[k + 2] = 54; d[k + 3] = 255; continue; }
      const big = n2.fbm(mx / 520, my / 520, 3);
      const mid = n2.v(mx / 70, my / 70);
      const fine = n3.v(mx / 3.2, my / 3.2);
      let c: RGB;
      let water = false;
      switch (g) {
        case Ground.Field: {
          const f = fields[fieldMap[ti] - 1] ?? fields[0];
          const base = f ? CROP[f.crop] : CROP.fallow;
          const tone = f ? 0.9 + f.tone * 0.2 : 1;
          const a = f?.angle ?? 0;
          const along = mx * Math.cos(a) + my * Math.sin(a);
          const across = -mx * Math.sin(a) + my * Math.cos(a);
          const furrow = Math.sin(across / (f?.crop === 'ploughed' ? 1.3 : 2.1));
          const amp = f?.crop === 'meadow' ? 0 : f?.crop === 'ploughed' ? 0.08 : f?.crop === 'potato' ? 0.07 : 0.03;
          // tractor turn lines near the strip ends and patchy growth
          const patch = f?.crop === 'meadow' ? (mid - 0.5) * 0.3 + (n1.v(mx / 14, my / 14) > 0.7 ? -0.08 : 0) : (mid - 0.5) * 0.12;
          c = base.map((v) => v * tone * (1 + furrow * amp + patch + (fine - 0.5) * 0.06)) as RGB;
          void along;
          break;
        }
        case Ground.Forest: {
          const t = tree[ti];
          // clumpy tree crowns ~6 m apart
          const crown = n3.fbm(mx / 5.5, my / 5.5, 2);
          let dark: RGB = [40, 50, 30], light: RGB = [74, 84, 48];
          if (t === Tree.Spruce || t === Tree.Pine) { dark = [33, 44, 30]; light = [60, 72, 44]; }
          else if (t === Tree.Birch) { dark = [52, 62, 36]; light = [96, 104, 60]; }
          c = mix(dark, light, clamp((crown - 0.3) * 1.8, 0, 1));
          if (t === Tree.None) c = mix(c, [86, 82, 56], 0.5);
          break;
        }
        case Ground.Grass: {
          c = mix([100, 110, 60], [136, 132, 84], clamp(mid * 1.2 - 0.1 + (big - 0.5) * 0.8, 0, 1));
          if (n1.v(mx / 14, my / 14) > 0.72) c = mix(c, [84, 94, 50], 0.5);
          if (n2.v(mx / 25 + 9, my / 25) > 0.78) c = mix(c, [150, 142, 98], 0.35); // dry patches
          if (tree[ti] === Tree.Bush) c = mix(c, [64, 74, 40], 0.55);
          c = c.map((v) => v * (0.94 + fine * 0.12)) as RGB;
          break;
        }
        case Ground.Beach: c = mix([176, 164, 128], [196, 184, 148], fine); break;
        case Ground.Rock: c = mix([112, 108, 96], [146, 140, 124], n3.fbm(mx / 4, my / 4, 2)); break;
        case Ground.Marsh: c = mix([90, 98, 64], [64, 74, 54], n1.v(mx / 9, my / 9) > 0.6 ? 0.8 : 0.1); break;
        case Ground.Yard: {
          // trampled village ground: grass with worn dirt patches
          const worn = clamp((n3.fbm(mx / 5, my / 5, 2) - 0.55) * 3, 0, 1);
          c = mix(mix([100, 108, 62], [120, 120, 74], mid), [128, 118, 88], worn * 0.7);
          break;
        }
        case Ground.Concrete: c = mix([128, 126, 116], [150, 147, 138], fine); if (n1.v(mx / 2, my / 2) > 0.8) c = mix(c, [100, 98, 90], 0.5); break;
        case Ground.Lake: c = mix([44, 64, 66], [58, 80, 78], mid); water = true; break;
        case Ground.River: c = mix([60, 78, 70], [74, 92, 80], mid); water = true; break;
        default: { // sea
          const depth = clamp(-h / 8, 0, 1);
          c = mix([70, 98, 92], [26, 48, 62], depth);
          water = true;
        }
      }
      if (!water) {
        const hx0 = height[ty * N + clamp(tx - 1, 0, N - 1)], hx1 = height[ty * N + clamp(tx + 1, 0, N - 1)];
        const hy0 = height[clamp(ty - 1, 0, N - 1) * N + tx], hy1 = height[clamp(ty + 1, 0, N - 1) * N + tx];
        const shade = clamp(1 + ((hx0 - hx1) + (hy0 - hy1)) * 0.022, 0.78, 1.15);
        const cav = clamp(((hx0 + hx1 + hy0 + hy1) / 4 - h) * 0.03, -0.08, 0.08);
        c = [c[0] * (shade - cav), c[1] * (shade - cav), c[2] * (shade - cav)];
        // drier, browner on high ground; large-scale aerial colour variation
        const alt = clamp(h / 200, 0, 1);
        c = [c[0] * (1 + alt * 0.1), c[1] * (1 + alt * 0.03), c[2] * (1 - alt * 0.04)];
        const v = 0.92 + big * 0.16;
        c = [c[0] * v, c[1] * v, c[2] * v];
      }
      const k = (py * size + px) * 4;
      d[k] = c[0]; d[k + 1] = c[1]; d[k + 2] = c[2]; d[k + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  // ---- vector details on top ----
  const s = size / m;
  ctx.save();
  ctx.scale(s, s);
  ctx.translate(-x0, -y0);
  const inView = (x: number, y: number, r: number) => x + r > x0 && y + r > y0 && x - r < x0 + m && y - r < y0 + m;
  const rnd = mulberry32(w.seed + 7);
  for (const p of w.patches) {
    const tone0 = rnd();
    if (!inView(p.x, p.y, Math.max(p.w, p.d))) continue;
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rot);
    if (p.kind === 'garden') {
      // vegetable plots with rows, fenced
      const tone = tone0;
      ctx.fillStyle = tone < 0.4 ? 'rgba(124,116,82,0.55)' : tone < 0.75 ? 'rgba(112,124,70,0.5)' : 'rgba(136,128,90,0.5)';
      ctx.fillRect(-p.w / 2, -p.d / 2, p.w, p.d);
      ctx.strokeStyle = 'rgba(70,72,44,0.25)';
      ctx.lineWidth = 0.6;
      for (let x = -p.w / 2 + 1; x < p.w / 2; x += 1.6) {
        ctx.beginPath(); ctx.moveTo(x, -p.d / 2 + 1); ctx.lineTo(x, p.d / 2 - 1); ctx.stroke();
      }
      ctx.strokeStyle = 'rgba(70,60,44,0.7)';
      ctx.lineWidth = 0.35;
      ctx.strokeRect(-p.w / 2, -p.d / 2, p.w, p.d);
    } else if (p.kind === 'helipad') {
      ctx.fillStyle = 'rgba(120,118,110,0.95)';
      ctx.beginPath(); ctx.arc(0, 0, p.w / 2, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(220,214,190,0.8)'; ctx.lineWidth = 0.8;
      ctx.beginPath(); ctx.arc(0, 0, p.w / 2 - 1.5, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = 'rgba(220,214,190,0.85)';
      ctx.fillRect(-4, -5, 1.5, 10); ctx.fillRect(2.5, -5, 1.5, 10); ctx.fillRect(-4, -0.75, 8, 1.5);
    } else if (p.kind === 'platform') {
      ctx.fillStyle = 'rgba(150,146,136,0.95)';
      ctx.fillRect(-p.w / 2, -p.d / 2, p.w, p.d);
      ctx.fillStyle = 'rgba(200,180,90,0.6)';
      ctx.fillRect(-p.w / 2, -p.d / 2, p.w, 0.4);
    } else if (p.kind === 'concrete') {
      ctx.fillStyle = 'rgba(136,134,124,0.9)';
      ctx.fillRect(-p.w / 2, -p.d / 2, p.w, p.d);
    } else if (p.kind === 'yard') {
      ctx.fillStyle = 'rgba(128,118,88,0.55)';
      ctx.fillRect(-p.w / 2, -p.d / 2, p.w, p.d);
    } else {
      ctx.fillStyle = 'rgba(146,132,98,0.8)';
      ctx.fillRect(-p.w / 2, -p.d / 2, p.w, p.d);
    }
    ctx.restore();
  }
  // roads (also drawn as 3D ribbons; this keeps them visible when zoomed out)
  const stroke = (kind: string, width: number, color: string) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const r of w.roads) {
      if (r.kind !== kind) continue;
      if (!r.pts.some((p) => inView(p.x, p.y, 30))) continue;
      ctx.beginPath();
      r.pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
      ctx.stroke();
    }
  };
  // railway ballast
  ctx.strokeStyle = 'rgba(104,98,88,0.95)';
  ctx.lineWidth = 5;
  for (const r of w.rails) { ctx.beginPath(); r.pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.stroke(); }
  stroke('dirt', 5, 'rgba(150,136,100,0.55)');
  stroke('dirt', 3, 'rgba(158,142,104,0.85)');
  stroke('street', 6.5, 'rgba(120,114,92,0.5)');
  stroke('street', 4.8, 'rgb(84,84,80)');
  stroke('main', 9, 'rgba(126,120,96,0.5)');
  stroke('main', 6.6, 'rgb(70,70,68)');
  if (roofs) {
    for (const b of w.buildings) {
      if (!inView(b.x, b.y, 40)) continue;
      ctx.save();
      ctx.translate(b.x, b.y);
      ctx.rotate(b.rot);
      ctx.fillStyle = ROOFS[b.type] ?? '#7a6a5a';
      ctx.fillRect(-b.w / 2, -b.d / 2, b.w, b.d);
      ctx.restore();
    }
  }
  ctx.restore();
  return canvas;
}
