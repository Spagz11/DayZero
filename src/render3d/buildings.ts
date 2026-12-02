// Builds all buildings into a handful of merged meshes (one per material), textured and
// tinted per building: plaster, timber, concrete panel and corrugated metal walls; tiled,
// corrugated and flat roofs; silos, towers, tents, a church dome, fences.

import * as THREE from 'three';
import { mulberry32 } from '../rng';
import { Building, WorldData } from '../world/types';
import {
  corrugatedRoof, flatRoof, houseWall, metalWall, panelWall, tileRoof, woodWall,
} from './textures';

type V3 = [number, number, number];
type MatKey = 'house' | 'wood' | 'panel' | 'metal' | 'roofCorr' | 'roofTile' | 'roofFlat' | 'misc';

class Buf {
  pos: number[] = [];
  nor: number[] = [];
  uv: number[] = [];
  col: number[] = [];
  tri(a: V3, b: V3, c: V3, ua: number[], ub: number[], uc: number[], color: THREE.Color, out?: V3) {
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    let n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    if (out && n[0] * out[0] + n[1] * out[1] + n[2] * out[2] < 0) {
      [b, c] = [c, b];
      [ub, uc] = [uc, ub];
      n = [-n[0], -n[1], -n[2]];
    }
    const l = Math.hypot(n[0], n[1], n[2]) || 1;
    for (const [p, u] of [[a, ua], [b, ub], [c, uc]] as [V3, number[]][]) {
      this.pos.push(p[0], p[1], p[2]);
      this.nor.push(n[0] / l, n[1] / l, n[2] / l);
      this.uv.push(u[0], u[1]);
      this.col.push(color.r, color.g, color.b);
    }
  }
  quad(a: V3, b: V3, c: V3, d: V3, ua: number[], ub: number[], uc: number[], ud: number[], color: THREE.Color, out?: V3) {
    this.tri(a, b, c, ua, ub, uc, color, out);
    this.tri(a, c, d, ua, uc, ud, color, out);
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.computeBoundingSphere();
    return g;
  }
}

const C = (hex: string) => new THREE.Color(hex);
const PLASTER = ['#e9dcbf', '#cbc4b6', '#dcc898', '#b9c6cc', '#dcbaa2', '#c9d0ae', '#ebe7df', '#aaa298'].map(C);
const WOOD = ['#8c7b62', '#7a6a55', '#6e6350', '#8e846f', '#6a5c49', '#7d7262', '#93856b', '#5f5546'].map(C);
const PANEL = ['#dcd8d0', '#cac6be', '#bdb9b0', '#d2cdc0'].map(C);
const METAL = ['#9ca2a2', '#8b9191', '#a3a69e', '#918b80', '#7f8a86'].map(C);
const CORR = ['#8c5338', '#9a9e9c', '#5f705c', '#6c7682', '#8f3f2e', '#7d7a72', '#a8603c'].map(C);
const TILE_C = ['#a14d38', '#6d6058', '#5b5d62', '#8a4434', '#7a6a5c'].map(C);

/** Wall texture repeat sizes (metres). */
const TEX: Record<string, [number, number]> = { house: [6, 3], wood: [6, 3], panel: [3.2, 2.8], metal: [2, 2], roofCorr: [2, 2], roofTile: [2, 2], roofFlat: [8, 8], misc: [4, 4] };

export function buildBuildings(w: WorldData, heightAt: (x: number, z: number) => number): THREE.Group {
  const bufs: Record<MatKey, Buf> = {
    house: new Buf(), wood: new Buf(), panel: new Buf(), metal: new Buf(),
    roofCorr: new Buf(), roofTile: new Buf(), roofFlat: new Buf(), misc: new Buf(),
  };
  const rnd = mulberry32(w.seed + 4242);

  for (const b of w.buildings) addBuilding(b, bufs, heightAt, rnd);
  // fences
  const fenceC = C('#3c3e38');
  for (const f of w.fences) {
    const len = Math.hypot(f.x2 - f.x1, f.y2 - f.y1);
    const n = Math.max(1, Math.ceil(len / 6));
    for (let k = 0; k < n; k++) {
      const x1 = f.x1 + (f.x2 - f.x1) * (k / n), z1 = f.y1 + (f.y2 - f.y1) * (k / n);
      const x2 = f.x1 + (f.x2 - f.x1) * ((k + 1) / n), z2 = f.y1 + (f.y2 - f.y1) * ((k + 1) / n);
      const y1 = heightAt(x1, z1), y2 = heightAt(x2, z2);
      bufs.misc.quad([x1, y1 - 0.3, z1], [x2, y2 - 0.3, z2], [x2, y2 + 2.3, z2], [x1, y1 + 2.3, z1], [0, 0], [1, 0], [1, 1], [0, 1], fenceC);
      bufs.misc.quad([x1, y1 + 2.3, z1], [x2, y2 + 2.3, z2], [x2, y2 - 0.3, z2], [x1, y1 - 0.3, z1], [0, 0], [1, 0], [1, 1], [0, 1], fenceC);
    }
  }

  const maps: Record<MatKey, THREE.Texture | null> = {
    house: houseWall(), wood: woodWall(), panel: panelWall(), metal: metalWall(),
    roofCorr: corrugatedRoof(), roofTile: tileRoof(), roofFlat: flatRoof(), misc: null,
  };
  const group = new THREE.Group();
  for (const k of Object.keys(bufs) as MatKey[]) {
    if (!bufs[k].pos.length) continue;
    const mat = new THREE.MeshLambertMaterial({ map: maps[k], vertexColors: true, side: k === 'misc' ? THREE.DoubleSide : THREE.FrontSide });
    const mesh = new THREE.Mesh(bufs[k].geometry(), mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  return group;
}

function addBuilding(b: Building, bufs: Record<MatKey, Buf>, heightAt: (x: number, z: number) => number, rnd: () => number) {
  const c = Math.cos(b.rot), s = Math.sin(b.rot);
  const P = (u: number, v: number, y: number): V3 => [b.x + u * c - v * s, y, b.y + u * s + v * c];
  const hw = b.w / 2, hd = b.d / 2;
  const corners = [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]];
  let lo = Infinity, hi = -Infinity;
  for (const [u, v] of corners) {
    const p = P(u, v, 0);
    const h = heightAt(p[0], p[2]);
    lo = Math.min(lo, h); hi = Math.max(hi, h);
  }
  const base = lo - 1.2;
  const floor = hi + 0.15;
  const t = b.type;
  const st = b.style;

  const wallKind: MatKey =
    t === 'apartment' || t === 'hq' || t === 'barracks' || t === 'clinic' ? 'panel'
      : t === 'woodHouse' || t === 'barn' || t === 'shed' || t === 'huntingShack' || t === 'huntingStand' ? 'wood'
        : t === 'warehouse' || t === 'tractorShed' || t === 'garage' || t === 'garageRow' || t === 'factory' || t === 'watchtower' ? 'metal'
          : 'house';
  const wallC = wallKind === 'panel' ? PANEL[st % PANEL.length] : wallKind === 'wood' ? WOOD[st % WOOD.length]
    : wallKind === 'metal' ? METAL[st % METAL.length] : t === 'cowshed' ? C('#d8d2c4') : t === 'police' ? C('#c8ccd2') : PLASTER[st % PLASTER.length];

  // ---- special shapes
  if (t === 'silo') {
    const r = hw;
    const top = floor + b.h;
    const segs = 14;
    const col = METAL[st % METAL.length];
    for (let k = 0; k < segs; k++) {
      const a0 = (k / segs) * Math.PI * 2, a1 = ((k + 1) / segs) * Math.PI * 2;
      const p0: V3 = [b.x + Math.cos(a0) * r, base, b.y + Math.sin(a0) * r];
      const p1: V3 = [b.x + Math.cos(a1) * r, base, b.y + Math.sin(a1) * r];
      const out: V3 = [Math.cos((a0 + a1) / 2), 0, Math.sin((a0 + a1) / 2)];
      const u0 = (a0 * r) / 2, u1 = (a1 * r) / 2;
      bufs.metal.quad(p0, p1, [p1[0], top, p1[2]], [p0[0], top, p0[2]], [u0, 0], [u1, 0], [u1, b.h / 2], [u0, b.h / 2], col, out);
      bufs.roofCorr.tri([p0[0], top, p0[2]], [p1[0], top, p1[2]], [b.x, top + r * 0.6, b.y], [u0, 0], [u1, 0], [(u0 + u1) / 2, 1.5], CORR[1], [out[0], 1, out[2]]);
    }
    return;
  }
  if (t === 'watchtower' || t === 'huntingStand') {
    const legH = b.h - 2.2;
    const legC = C(t === 'watchtower' ? '#55584f' : '#5e4e3a');
    const L = 0.12;
    for (const [u, v] of corners) box(bufs.misc, P, u * 0.9, v * 0.9, L, L, base, floor + legH, legC);
    box(bufs[t === 'watchtower' ? 'metal' : 'wood'], P, 0, 0, hw, hd, floor + legH, floor + legH + 1.9, wallC, TEX.wood);
    shedRoof(bufs.roofCorr, P, hw + 0.3, hd + 0.3, floor + legH + 1.9, 0.5, CORR[(st + 2) % CORR.length]);
    // ladder
    box(bufs.misc, P, 0, hd + 0.6, 0.3, 0.05, base, floor + legH, legC);
    return;
  }

  const top = floor + b.h;
  // walls
  const wallTex = TEX[wallKind];
  const wallTop = t === 'tent' ? floor + 0.7 : top;
  const wallMat = t === 'tent' ? bufs.misc : bufs[wallKind];
  const wc = t === 'tent' ? C(['#5d6440', '#55603e', '#666a48'][st % 3]) : wallC;
  walls(wallMat, P, hw, hd, base, wallTop, wc, wallTex);

  // roofs
  if (b.roof === 'flat') {
    bufs.roofFlat.quad(P(-hw, -hd, top + 0.05), P(hw, -hd, top + 0.05), P(hw, hd, top + 0.05), P(-hw, hd, top + 0.05),
      [-hw / 8, -hd / 8], [hw / 8, -hd / 8], [hw / 8, hd / 8], [-hw / 8, hd / 8], C(['#9a978e', '#8a8880', '#a5a199'][st % 3]), [0, 1, 0]);
    // parapet lip
    walls(bufs[wallKind], P, hw, hd, top, top + 0.5, wallC.clone().multiplyScalar(0.85), wallTex);
    if (t === 'apartment' || t === 'hq' || t === 'clinic' || t === 'factory') {
      const n = t === 'apartment' ? Math.max(2, Math.round(b.w / 16)) : 1;
      for (let k = 0; k < n; k++) {
        const u = -hw + (b.w / (n + 1)) * (k + 1);
        box(bufs.panel, P, u, 0, 1.6, 1.8, top, top + 2.4, PANEL[(st + 1) % PANEL.length], TEX.panel);
      }
    }
    if (t === 'factory') {
      chimney(bufs.misc, P, hw * 0.6, hd * 0.4, top, 26, C('#7a4e3c'));
    }
    if (t === 'fuelStation') {
      // canopy over the pumps, in front of the shop
      const cy = -(hd + 6);
      box(bufs.metal, P, 0, cy, 7, 4.5, floor + 4.4, floor + 4.9, C('#c9c6bc'), TEX.metal);
      for (const [u, v] of [[-5.5, cy - 3], [5.5, cy - 3], [-5.5, cy + 3], [5.5, cy + 3]]) box(bufs.misc, P, u, v, 0.15, 0.15, floor - 0.5, floor + 4.4, C('#8a8a84'));
    }
    if (t === 'garageRow') {
      // individual doors as darker roof strips give the row of lock-ups look
      const n = Math.max(2, Math.round(b.w / 3.6));
      for (let k = 1; k < n; k++) {
        const u = -hw + (b.w / n) * k;
        box(bufs.misc, P, u, 0, 0.08, hd + 0.05, top, top + 0.12, C('#55544e'));
      }
    }
    return;
  }

  const long = b.w >= b.d;
  const L = long ? hw : hd, S = long ? hd : hw;
  // map (along, across) to local (u, v)
  const Q = (a: number, y: number, x: number): V3 => (long ? P(a, x, y) : P(x, a, y));
  const pitch = b.roof === 'tent' ? 1.25 : b.roof === 'shed' ? 0.2 : t === 'barn' || t === 'cowshed' || t === 'warehouse' || t === 'tractorShed' || t === 'barracks' ? 0.42 : 0.62;
  const rh = S * pitch;
  const o = b.roof === 'tent' ? 0.15 : 0.55;
  const eave = wallTop - o * pitch;
  const roofKind: MatKey = b.roof === 'tent' ? 'misc'
    : (t === 'house' && st % 2 === 0) || (t === 'woodHouse' && st % 3 === 0) || t === 'church' && false ? 'roofTile' : 'roofCorr';
  const roofC = b.roof === 'tent' ? wc.clone().multiplyScalar(0.9)
    : t === 'church' ? C('#5d7466') : t === 'barracks' ? C('#55603f')
      : roofKind === 'roofTile' ? TILE_C[st % TILE_C.length] : CORR[st % CORR.length];
  const rb = bufs[roofKind];
  const slope = Math.hypot(S + o, rh + o * pitch);

  if (b.roof === 'shed') {
    shedRoof(rb, P, hw + 0.3, hd + 0.3, wallTop, Math.max(0.6, S * 0.25), roofC);
    return;
  }
  // two roof planes
  rb.quad(Q(-L - o, eave, -S - o), Q(L + o, eave, -S - o), Q(L + o, wallTop + rh, 0), Q(-L - o, wallTop + rh, 0),
    [(-L - o) / 2, 0], [(L + o) / 2, 0], [(L + o) / 2, slope / 2], [(-L - o) / 2, slope / 2], roofC, up(Q, -1));
  rb.quad(Q(-L - o, eave, S + o), Q(L + o, eave, S + o), Q(L + o, wallTop + rh, 0), Q(-L - o, wallTop + rh, 0),
    [(-L - o) / 2, 0], [(L + o) / 2, 0], [(L + o) / 2, slope / 2], [(-L - o) / 2, slope / 2], roofC.clone().multiplyScalar(0.97), up(Q, 1));
  // gable ends
  for (const e of [-1, 1]) {
    const out = Q(e * 10, 0, 0);
    const ctr = Q(0, 0, 0);
    wallMat.tri(Q(e * L, wallTop, -S), Q(e * L, wallTop, S), Q(e * L, wallTop + rh, 0), [0, 0], [(2 * S) / wallTex[0], 0], [S / wallTex[0], rh / wallTex[1]], wc,
      [out[0] - ctr[0], 0, out[2] - ctr[2]]);
  }
  // chimney on houses
  if ((t === 'house' || t === 'woodHouse') && rnd() < 0.8) {
    const a = (rnd() - 0.5) * L;
    const pos = long ? [a, S * 0.3] : [S * 0.3, a];
    chimney(bufs.misc, P, pos[0], pos[1], wallTop + rh * 0.5, rh * 0.7 + 1, C('#7c5546'));
  }
  if (t === 'church') {
    // bell tower with an onion dome at one end
    const tu = long ? -L + 2.5 : 0, tv = long ? 0 : -L + 2.5;
    box(bufs.house, P, tu, tv, 2.5, 2.5, floor, top + rh + 6, wallC, TEX.house);
    onion(bufs.misc, P(tu, tv, top + rh + 6), 2.2, C(st % 2 ? '#b8963e' : '#4f7a62'));
  }
}

function up(Q: (a: number, y: number, x: number) => V3, side: number): V3 {
  const a = Q(0, 1, side), b = Q(0, 0, 0);
  return [a[0] - b[0], 1, a[2] - b[2]];
}

type PFn = (u: number, v: number, y: number) => V3;

function walls(buf: Buf, P: PFn, hw: number, hd: number, y0: number, y1: number, col: THREE.Color, tex: [number, number]) {
  const sides: [number, number, number, number, number][] = [
    [-hw, -hd, hw, -hd, 2 * hw], [hw, -hd, hw, hd, 2 * hd], [hw, hd, -hw, hd, 2 * hw], [-hw, hd, -hw, -hd, 2 * hd],
  ];
  const ctr = P(0, 0, 0);
  const v0 = (y0 - y1) / tex[1] + (y1 - y0) / tex[1];
  for (const [u0, w0, u1, w1, len] of sides) {
    const a = P(u0, w0, y0), b = P(u1, w1, y0), c = P(u1, w1, y1), d = P(u0, w0, y1);
    const mid = [(a[0] + b[0]) / 2 - ctr[0], 0, (a[2] + b[2]) / 2 - ctr[2]] as V3;
    const vy0 = -(y1 - y0) / tex[1] + v0;
    // anchor texture rows to the roof line so windows sit under the eaves
    buf.quad(a, b, c, d, [0, vy0], [len / tex[0], vy0], [len / tex[0], v0], [0, v0], col, mid);
  }
}

function box(buf: Buf, P: PFn, cu: number, cv: number, hu: number, hv: number, y0: number, y1: number, col: THREE.Color, tex: [number, number] = [4, 4]) {
  const Pc: PFn = (u, v, y) => P(cu + u, cv + v, y);
  walls(buf, Pc, hu, hv, y0, y1, col, tex);
  buf.quad(Pc(-hu, -hv, y1), Pc(hu, -hv, y1), Pc(hu, hv, y1), Pc(-hu, hv, y1), [0, 0], [1, 0], [1, 1], [0, 1], col.clone().multiplyScalar(0.9), [0, 1, 0]);
}

function shedRoof(buf: Buf, P: PFn, hu: number, hv: number, y: number, rise: number, col: THREE.Color) {
  buf.quad(P(-hu, -hv, y), P(hu, -hv, y), P(hu, hv, y + rise), P(-hu, hv, y + rise), [-hu / 2, -hv / 2], [hu / 2, -hv / 2], [hu / 2, hv / 2], [-hu / 2, hv / 2], col, [0, 1, 0]);
}

function chimney(buf: Buf, P: PFn, u: number, v: number, y0: number, h: number, col: THREE.Color) {
  const r = h > 10 ? 1.6 : 0.35;
  box(buf, P, u, v, r, r, y0, y0 + h, col);
}

function onion(buf: Buf, c: V3, r: number, col: THREE.Color) {
  const g = new THREE.SphereGeometry(r, 10, 7);
  g.scale(1, 1.15, 1);
  const pos = g.getAttribute('position');
  const idx = g.getIndex()!;
  const v = (i: number): V3 => [c[0] + pos.getX(i), c[1] + r + pos.getY(i), c[2] + pos.getZ(i)];
  for (let k = 0; k < idx.count; k += 3) {
    const a = v(idx.getX(k)), b = v(idx.getX(k + 1)), d = v(idx.getX(k + 2));
    const out: V3 = [(a[0] + b[0] + d[0]) / 3 - c[0], (a[1] + b[1] + d[1]) / 3 - c[1] - r, (a[2] + b[2] + d[2]) / 3 - c[2]];
    buf.tri(a, b, d, [0, 0], [1, 0], [0, 1], col, out);
  }
  buf.tri([c[0] - 0.3, c[1] + 2.2 * r, c[2]], [c[0] + 0.3, c[1] + 2.2 * r, c[2]], [c[0], c[1] + 3.2 * r, c[2]], [0, 0], [1, 0], [0, 1], col, [0, 0, 1]);
}
