// Builds all buildings into a handful of merged meshes (one per material), textured and
// tinted per building: plaster, timber, concrete panel and corrugated metal walls; tiled,
// corrugated and flat roofs; silos, towers, tents, a church dome, fences.

import * as THREE from 'three';
import { mulberry32 } from '../rng';
import { Building, Prop, WorldData } from '../world/types';
import {
  corrugatedRoof, flatRoof, houseWall, metalWall, panelWall, stoneWall, tileRoof, woodWall,
} from './textures';

type V3 = [number, number, number];
type MatKey = 'house' | 'wood' | 'panel' | 'metal' | 'roofCorr' | 'roofTile' | 'roofFlat' | 'misc' | 'stone';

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
const TEX: Record<string, [number, number]> = { house: [6, 3], wood: [6, 3], panel: [3.2, 2.8], metal: [2, 2], roofCorr: [2, 2], roofTile: [2, 2], roofFlat: [8, 8], misc: [4, 4], stone: [3, 3] };
const REGION = 2560;

export function buildBuildings(w: WorldData, heightAt: (x: number, z: number) => number): THREE.Group {
  // geometry is grouped into 2.5 km regions so off-screen parts of the map are skipped
  const regions = new Map<number, Record<MatKey, Buf>>();
  const bufsAt = (x: number, y: number) => {
    const key = Math.floor(y / REGION) * 64 + Math.floor(x / REGION);
    let r = regions.get(key);
    if (!r) {
      r = { house: new Buf(), wood: new Buf(), panel: new Buf(), metal: new Buf(), roofCorr: new Buf(), roofTile: new Buf(), roofFlat: new Buf(), misc: new Buf(), stone: new Buf() };
      regions.set(key, r);
    }
    return r;
  };
  const rnd = mulberry32(w.seed + 4242);
  for (const b of w.buildings) addBuilding(b, bufsAt(b.x, b.y), heightAt, rnd);
  for (const p of w.props) addProp(p, bufsAt(p.x, p.y), heightAt, rnd);
  for (const f of w.fences) addFence(f, bufsAt((f.x1 + f.x2) / 2, (f.y1 + f.y2) / 2), heightAt);

  const maps: Record<MatKey, THREE.Texture | null> = {
    house: houseWall(), wood: woodWall(), panel: panelWall(), metal: metalWall(),
    roofCorr: corrugatedRoof(), roofTile: tileRoof(), roofFlat: flatRoof(), misc: null, stone: stoneWall(),
  };
  const mats = {} as Record<MatKey, THREE.Material>;
  for (const k of Object.keys(maps) as MatKey[]) mats[k] = new THREE.MeshLambertMaterial({ map: maps[k], vertexColors: true, side: k === 'misc' ? THREE.DoubleSide : THREE.FrontSide });
  const group = new THREE.Group();
  for (const bufs of regions.values()) {
    for (const k of Object.keys(bufs) as MatKey[]) {
      if (!bufs[k].pos.length) continue;
      const mesh = new THREE.Mesh(bufs[k].geometry(), mats[k]);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
    }
  }
  return group;
}

function addFence(f: { x1: number; y1: number; x2: number; y2: number; kind?: string }, bufs: Record<MatKey, Buf>, heightAt: (x: number, z: number) => number) {
  const kind = f.kind ?? 'chain';
  const len = Math.hypot(f.x2 - f.x1, f.y2 - f.y1);
  const step = kind === 'picket' ? 3 : 6;
  const n = Math.max(1, Math.ceil(len / step));
  const ux = (f.x2 - f.x1) / (len || 1), uz = (f.y2 - f.y1) / (len || 1);
  for (let k = 0; k < n; k++) {
    const x1 = f.x1 + (f.x2 - f.x1) * (k / n), z1 = f.y1 + (f.y2 - f.y1) * (k / n);
    const x2 = f.x1 + (f.x2 - f.x1) * ((k + 1) / n), z2 = f.y1 + (f.y2 - f.y1) * ((k + 1) / n);
    const y1 = heightAt(x1, z1), y2 = heightAt(x2, z2);
    if (kind === 'stone') {
      // thick crumbling curtain wall, height varies along its length
      const h1 = 3 + ((k * 37) % 5) * 0.4, t = 1.2;
      const nx = -uz * t / 2, nz = ux * t / 2;
      const col = C('#8a857a').multiplyScalar(0.9 + ((k * 13) % 7) * 0.03);
      const ext = len / n;
      bufs.stone.quad([x1 + nx, y1 - 0.5, z1 + nz], [x2 + nx, y2 - 0.5, z2 + nz], [x2 + nx, y2 + h1, z2 + nz], [x1 + nx, y1 + h1, z1 + nz], [0, 0], [ext / 3, 0], [ext / 3, h1 / 3], [0, h1 / 3], col, [nx, 0, nz]);
      bufs.stone.quad([x1 - nx, y1 - 0.5, z1 - nz], [x2 - nx, y2 - 0.5, z2 - nz], [x2 - nx, y2 + h1, z2 - nz], [x1 - nx, y1 + h1, z1 - nz], [0, 0], [ext / 3, 0], [ext / 3, h1 / 3], [0, h1 / 3], col, [-nx, 0, -nz]);
      bufs.stone.quad([x1 + nx, y1 + h1, z1 + nz], [x2 + nx, y2 + h1, z2 + nz], [x2 - nx, y2 + h1, z2 - nz], [x1 - nx, y1 + h1, z1 - nz], [0, 0], [1, 0], [1, 0.4], [0, 0.4], col.clone().multiplyScalar(0.9), [0, 1, 0]);
      continue;
    }
    const top = kind === 'picket' ? 1.1 : 2.3;
    const col = kind === 'picket' ? C(['#7a6a52', '#8a7a5e', '#6a6a60'][k % 3]) : C('#3c3e38');
    bufs.misc.quad([x1, y1 - 0.3, z1], [x2, y2 - 0.3, z2], [x2, y2 + top, z2], [x1, y1 + top, z1], [0, 0], [1, 0], [1, 1], [0, 1], col);
    if (kind === 'picket') box(bufs.misc, (u, v, y) => [x1 + u, y, z1 + v], 0, 0, 0.07, 0.07, y1 - 0.3, y1 + 1.25, C('#5a4a38'));
  }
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
    t === 'apartment' || t === 'hq' || t === 'barracks' || t === 'clinic' || t === 'hospital' || t === 'school' || t === 'bunker' || t === 'controlTower' ? 'panel'
      : t === 'castleKeep' || t === 'castleTower' ? 'stone'
      : t === 'hangar' ? 'metal'
      : t === 'woodHouse' || t === 'barn' || t === 'shed' || t === 'huntingShack' || t === 'huntingStand' ? 'wood'
        : t === 'warehouse' || t === 'tractorShed' || t === 'garage' || t === 'garageRow' || t === 'factory' || t === 'watchtower' ? 'metal'
          : 'house';
  const wallC = wallKind === 'panel' ? PANEL[st % PANEL.length] : wallKind === 'wood' ? WOOD[st % WOOD.length]
    : wallKind === 'metal' ? METAL[st % METAL.length] : t === 'cowshed' ? C('#d8d2c4') : t === 'police' ? C('#c8ccd2') : PLASTER[st % PLASTER.length];

  // ---- special shapes
  if (t === 'castleKeep' || t === 'castleTower') {
    // roofless ruin: walls with a broken, uneven top and an open interior
    const segs = t === 'castleKeep' ? 6 : 3;
    const col = C('#8a857a');
    const thick = 1.4;
    for (const [u0, v0, u1, v1] of [[-hw, -hd, hw, -hd], [hw, -hd, hw, hd], [hw, hd, -hw, hd], [-hw, hd, -hw, -hd]]) {
      for (let k = 0; k < segs; k++) {
        const a0 = k / segs, a1 = (k + 1) / segs;
        const top = floor + b.h * (0.45 + (((k * 7 + st * 3 + Math.round(u0)) % 5) / 5) * 0.55);
        const pu0 = u0 + (u1 - u0) * a0, pv0 = v0 + (v1 - v0) * a0, pu1 = u0 + (u1 - u0) * a1, pv1 = v0 + (v1 - v0) * a1;
        const nu = (v1 - v0) === 0 ? 0 : Math.sign(u0 === u1 ? u0 : 0), nv = (u1 - u0) === 0 ? 0 : Math.sign(v0 === v1 ? v0 : 0);
        const L = Math.hypot(pu1 - pu0, pv1 - pv0);
        bufs.stone.quad(P(pu0, pv0, base), P(pu1, pv1, base), P(pu1, pv1, top), P(pu0, pv0, top), [0, 0], [L / 3, 0], [L / 3, (top - base) / 3], [0, (top - base) / 3], col, (() => { const q = P(nu, nv, 0), o = P(0, 0, 0); return [q[0] - o[0], 0, q[2] - o[2]] as V3; })());
        const iu0 = pu0 - nu * thick, iv0 = pv0 - nv * thick, iu1 = pu1 - nu * thick, iv1 = pv1 - nv * thick;
        bufs.stone.quad(P(iu0, iv0, base), P(iu1, iv1, base), P(iu1, iv1, top), P(iu0, iv0, top), [0, 0], [L / 3, 0], [L / 3, (top - base) / 3], [0, (top - base) / 3], col.clone().multiplyScalar(0.8), (() => { const q = P(-nu, -nv, 0), o = P(0, 0, 0); return [q[0] - o[0], 0, q[2] - o[2]] as V3; })());
        bufs.stone.quad(P(pu0, pv0, top), P(pu1, pv1, top), P(iu1, iv1, top), P(iu0, iv0, top), [0, 0], [1, 0], [1, 0.4], [0, 0.4], col.clone().multiplyScalar(0.92), [0, 1, 0]);
      }
    }
    return;
  }
  if (t === 'radioMast') {
    // tapered lattice mast in red and white bands, with dish antennas
    const H = b.h;
    const bands = 7;
    for (let k = 0; k < bands; k++) {
      const y0 = floor + (H * k) / bands, y1 = floor + (H * (k + 1)) / bands;
      const r = 1.1 * (1 - k / bands * 0.65);
      box(bufs.misc, P, 0, 0, r, r, y0, y1, k % 2 ? C('#d8d6d0') : C('#b03a2e'));
    }
    for (const [u, v] of [[1, 0], [-0.7, 0.8], [0, -1]]) box(bufs.metal, P, u * 1.6, v * 1.6, 0.6, 0.6, floor + H * 0.62, floor + H * 0.62 + 1.4, C('#c8c8c2'), [2, 2]);
    return;
  }
  if (t === 'ship') {
    // rusting cargo ship hull run aground, listing slightly, with a bridge tower at the stern
    const hullC = C('#8a4434'), deckC = C('#6a5a4e'), topC = C('#d6d0c4');
    const bow = hw, stern = -hw;
    const Hh = 11;
    const yb = base - 2, yt = floor + Hh;
    const side = (sgn: number) => {
      bufs.metal.quad(P(stern, sgn * hd, yb), P(bow - 18, sgn * hd, yb), P(bow - 18, sgn * hd, yt), P(stern, sgn * hd, yt), [0, 0], [(bow - 18 - stern) / 2, 0], [(bow - 18 - stern) / 2, Hh / 2], [0, Hh / 2], hullC, (() => { const q = P(0, sgn, 0), o = P(0, 0, 0); return [q[0] - o[0], 0, q[2] - o[2]] as V3; })());
      bufs.metal.quad(P(bow - 18, sgn * hd, yb), P(bow, 0, yb), P(bow, 0, yt + 2), P(bow - 18, sgn * hd, yt), [0, 0], [9, 0], [9, 6], [0, 5], hullC, (() => { const q = P(1, sgn, 0), o = P(0, 0, 0); return [q[0] - o[0], 0, q[2] - o[2]] as V3; })());
    };
    side(1); side(-1);
    bufs.roofFlat.quad(P(stern, -hd, yt), P(bow - 18, -hd, yt), P(bow - 18, hd, yt), P(stern, hd, yt), [0, 0], [15, 0], [15, 3], [0, 3], deckC, [0, 1, 0]);
    bufs.roofFlat.tri(P(bow - 18, -hd, yt), P(bow, 0, yt + 2), P(bow - 18, hd, yt), [0, 0], [2, 1], [0, 2], deckC, [0, 1, 0]);
    walls(bufs.metal, P, hd * 0.4, hd, yb, yt, hullC, [2, 2]);
    box(bufs.panel, (u, v, y) => P(stern + 12 + u, v, y), 0, 0, 8, hd * 0.8, yt, yt + 13, topC, TEX.panel);
    box(bufs.misc, (u, v, y) => P(stern + 8 + u, v, y), 0, 0, 1.6, 1.6, yt + 13, yt + 19, C('#2a2a28'));
    // deck cargo
    for (let k = 0; k < 9; k++) {
      const u = stern + 30 + k * 11;
      if (u > bow - 22) break;
      for (const v of [-6, 0, 6]) if ((k + v) % 3 !== 0) box(bufs.metal, (uu, vv, y) => P(u + uu, v + vv, y), 0, 0, 5.5, 1.2, yt, yt + 2.6 * (1 + ((k + v) % 2)), CONT[(k * 3 + v + 30) % CONT.length], [2, 2]);
    }
    return;
  }
  if (t === 'busStop') {
    box(bufs.panel, P, 0, hd - 0.15, hw, 0.12, floor, floor + 2.2, C('#9a9890'), TEX.panel);
    shedRoof(bufs.roofCorr, P, hw + 0.3, hd + 0.4, floor + 2.3, 0.2, C('#6a7a8a'));
    box(bufs.wood, P, 0, hd - 0.6, hw * 0.8, 0.2, floor + 0.45, floor + 0.55, C('#7a6a52'), [1, 1]);
    return;
  }
  if (t === 'controlTower') {
    box(bufs.panel, P, 0, 0, hw * 0.7, hd * 0.7, base, floor + b.h - 3.5, wallC, TEX.panel);
    box(bufs.misc, P, 0, 0, hw, hd, floor + b.h - 3.5, floor + b.h - 0.6, C('#2a3a42'));
    box(bufs.roofFlat, P, 0, 0, hw + 0.4, hd + 0.4, floor + b.h - 0.6, floor + b.h, C('#8a8880'), [8, 8]);
    box(bufs.misc, P, hw * 0.4, 0, 0.1, 0.1, floor + b.h, floor + b.h + 4, C('#c8c8c0'));
    return;
  }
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
  const pitch = b.roof === 'tent' ? 1.25 : b.roof === 'shed' ? 0.2 : t === 'hangar' ? 0.32 : t === 'barn' || t === 'cowshed' || t === 'warehouse' || t === 'tractorShed' || t === 'barracks' || t === 'station' ? 0.42 : 0.62;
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


// ---------------------------------------------------------------- props

const CONT = ['#8a3b2c', '#2f5a7a', '#3e6a44', '#7a7c78', '#b0702a', '#6a3a5a', '#9a8a3a', '#43555e'].map(C);
const CARS = ['#c9bfa4', '#5a6e8a', '#8a3a30', '#4e6a4a', '#d0cfc8', '#7a6a3a', '#3e4a5a', '#9a8a6a'].map(C);

/** Cylinder: vertical when axis is null, otherwise lying along local u. */
function cylinder(buf: Buf, P: PFn, cu: number, cv: number, y0: number, r: number, len: number, col: THREE.Color, lying: boolean, segs = 10, caps = true) {
  const pt = (a: number, t: number): V3 => lying
    ? P(cu + (t - 0.5) * len, cv + Math.cos(a) * r, y0 + r + Math.sin(a) * r)
    : P(cu + Math.cos(a) * r, cv + Math.sin(a) * r, y0 + t * len);
  const ctr = lying ? P(cu, cv, y0 + r) : P(cu, cv, y0 + len / 2);
  for (let k = 0; k < segs; k++) {
    const a0 = (k / segs) * Math.PI * 2, a1 = ((k + 1) / segs) * Math.PI * 2;
    const p00 = pt(a0, 0), p10 = pt(a1, 0), p11 = pt(a1, 1), p01 = pt(a0, 1);
    const m = pt((a0 + a1) / 2, 0.5);
    const out: V3 = [m[0] - ctr[0], m[1] - ctr[1], m[2] - ctr[2]];
    const u0 = (a0 * r) / 2, u1 = (a1 * r) / 2;
    buf.quad(p00, p10, p11, p01, [u0, 0], [u1, 0], [u1, len / 2], [u0, len / 2], col, out);
    if (caps) {
      for (const t of [0, 1]) {
        const c = lying ? P(cu + (t - 0.5) * len, cv, y0 + r) : P(cu, cv, y0 + t * len);
        const a = pt(a0, t), b = pt(a1, t);
        const n: V3 = lying ? (() => { const q = P(cu + (t - 0.5) * len * 2, cv, y0 + r); return [q[0] - ctr[0], q[1] - ctr[1], q[2] - ctr[2]] as V3; })() : [0, t ? 1 : -1, 0];
        buf.tri(c, a, b, [0, 0], [1, 0], [0, 1], col.clone().multiplyScalar(0.9), n);
      }
    }
  }
}

function addProp(p: Prop, bufs: Record<MatKey, Buf>, heightAt: (x: number, z: number) => number, rnd: () => number) {
  const c = Math.cos(p.rot), s = Math.sin(p.rot);
  const P: PFn = (u, v, y) => [p.x + u * c - v * s, y, p.y + u * s + v * c];
  const g = heightAt(p.x, p.y) - 0.1;
  const st = p.style;
  const rust = C('#6e4a32');
  switch (p.kind) {
    case 'container': {
      const col = CONT[st % CONT.length];
      const stack = st % 4 === 0 ? 2 : 1;
      for (let k = 0; k < stack; k++) box(bufs.metal, P, k * 0.3, 0, 3.05, 1.22, g + k * 2.6, g + (k + 1) * 2.6, k ? CONT[(st + 3) % CONT.length] : col, [2, 2]);
      break;
    }
    case 'tank': {
      const r = 4 + (st % 3);
      cylinder(bufs.metal, P, 0, 0, g, r, 6 + (st % 2) * 2, C(st % 2 ? '#c8c6be' : '#9aa0a0'), false, 16);
      break;
    }
    case 'crates':
      for (let k = 0; k < 3 + (st % 3); k++) {
        const u = (rnd() - 0.5) * 2.5, v = (rnd() - 0.5) * 2.5, h = k > 3 ? 1.1 : 0;
        box(bufs.wood, P, u, v, 0.55, 0.55, g + h, g + h + 1.1, C(st % 2 ? '#8a7350' : '#5d6040'), [1.1, 1.1]);
      }
      break;
    case 'pallets':
      for (let k = 0; k < 2 + (st % 3); k++) box(bufs.wood, P, (k % 2) * 1.4, 0, 0.6, 0.5, g + 0, g + 0.15 * (k + 1) * 2, C('#9a8460'), [1.2, 1.2]);
      break;
    case 'wreckCar': {
      const col = CARS[st % CARS.length].clone().lerp(rust, 0.25);
      box(bufs.metal, P, 0, 0, 2.1, 0.85, g + 0.15, g + 0.95, col, [4, 4]);
      box(bufs.metal, P, -0.2, 0, 1.0, 0.75, g + 0.95, g + 1.45, col.clone().multiplyScalar(0.85), [4, 4]);
      for (const [u, v] of [[-1.3, -0.8], [1.3, -0.8], [-1.3, 0.8], [1.3, 0.8]]) if (rnd() < 0.7) box(bufs.misc, P, u, v, 0.32, 0.1, g, g + 0.55, C('#1e1e1c'));
      break;
    }
    case 'wreckTruck': {
      const col = C(['#4e5a3a', '#3e5266', '#6a5a3c', '#5a5e58'][st % 4]).lerp(rust, 0.2);
      box(bufs.metal, P, 2.6, 0, 1.1, 1.2, g + 0.5, g + 2.7, col, [2, 2]);
      box(bufs.metal, P, -1.2, 0, 2.6, 1.25, g + 0.6, g + (st % 2 ? 3.0 : 1.6), col.clone().multiplyScalar(0.85), [2, 2]);
      for (const u of [-2.6, -0.4, 2.6]) for (const v of [-1.15, 1.15]) box(bufs.misc, P, u, v, 0.5, 0.18, g, g + 1.0, C('#1e1e1c'));
      break;
    }
    case 'sandbags':
      box(bufs.misc, P, 0, 0, 2.2 + (st % 3), 0.45, g, g + 1.1, C('#9a8a64'));
      if (st % 2) box(bufs.misc, P, -2.2 - (st % 3), 1.2, 0.45, 1.6, g, g + 1.1, C('#93835e'));
      break;
    case 'barrels':
      for (let k = 0; k < 3 + (st % 4); k++) {
        const col = C(['#2f4e7a', '#7a3a2a', '#3e5a3a', '#5a5a52'][(st + k) % 4]).lerp(rust, 0.3);
        cylinder(bufs.metal, P, (k % 3) * 0.7 - 0.7, Math.floor(k / 3) * 0.7, g, 0.3, 0.9, col, false, 8);
      }
      break;
    case 'blocks':
      for (let k = 0; k < 2 + (st % 4); k++) box(bufs.panel, P, (k % 3) * 2.2 - 2.2, Math.floor(k / 3) * 1.2, 1, 0.5, g, g + 1, C('#a8a49a'), [3.2, 2.8]);
      break;
    case 'pipes':
      for (let k = 0; k < 4; k++) cylinder(bufs.metal, P, 0, (k % 3) * 0.9 - 0.9, g + Math.floor(k / 3) * 0.75, 0.4, 9, C('#7a5038').lerp(C('#8a8a84'), (st % 3) / 3), true, 8);
      break;
    case 'wagon': {
      const tanker = st % 3 === 0;
      const col = C(['#6a3a2a', '#3e5652', '#5a4a3a', '#4a4e52', '#7a5a3a'][st % 5]).lerp(rust, 0.15);
      box(bufs.misc, P, 0, 0, 6.8, 1.3, g + 0.4, g + 1.2, C('#2a2a28'));
      if (tanker) cylinder(bufs.metal, P, 0, 0, g + 1.2, 1.45, 12, C('#3a3a38'), true, 12);
      else box(bufs.metal, P, 0, 0, 7.0, 1.5, g + 1.2, g + 4.1, col, [2, 2]);
      break;
    }
    case 'hay':
      for (let k = 0; k < 1 + (st % 3); k++) cylinder(bufs.misc, P, k * 1.8, (st % 2) * 1.2 * k, g, 0.75, 1.3, C('#b4a46a').multiplyScalar(0.9 + rnd() * 0.2), true, 10);
      break;
    case 'tractor': {
      const col = C(['#8a3a2a', '#3e5a7a', '#5a6a3a', '#9a7a3a'][st % 4]).lerp(rust, 0.3);
      box(bufs.metal, P, 0.4, 0, 1.3, 0.6, g + 0.8, g + 1.7, col, [2, 2]);
      box(bufs.metal, P, -0.9, 0, 0.7, 0.75, g + 1.0, g + 2.7, col.clone().multiplyScalar(0.9), [2, 2]);
      cylinder(bufs.misc, P, -1.0, 0, g, 0.85, 2.0, C('#1e1e1c'), true, 10, false);
      box(bufs.misc, P, 1.4, 0, 0.4, 0.9, g, g + 0.8, C('#1e1e1c'));
      break;
    }
    case 'pole':
      box(bufs.misc, P, 0, 0, 0.13, 0.13, g, g + 8.5, C('#4a3e30'));
      box(bufs.misc, P, 0, 0, 0.08, 0.9, g + 7.9, g + 8.1, C('#4a3e30'));
      break;
    case 'woodpile':
      for (let k = 0; k < 3; k++) cylinder(bufs.wood, P, 0, (k - 1) * 0.5, g + (k === 1 ? 0.45 : 0), 0.22, 2.2, C('#8a6a48'), true, 6);
      shedRoof(bufs.roofCorr, P, 1.3, 0.9, g + 1.5, 0.15, C('#5a4a3a'));
      break;
    case 'bench':
      box(bufs.wood, P, 0, 0, 0.9, 0.22, g + 0.42, g + 0.5, C('#6a5a40'), [1, 1]);
      box(bufs.wood, P, 0, 0.22, 0.9, 0.05, g + 0.5, g + 0.9, C('#6a5a40'), [1, 1]);
      break;
    case 'crane': {
      const col = C('#b08a3a').lerp(rust, 0.35);
      for (const u of [-10, 10]) for (const v of [-1.5, 1.5]) box(bufs.misc, P, u, v, 0.35, 0.35, g, g + 12, col);
      box(bufs.metal, P, 0, 0, 12, 1.9, g + 12, g + 13.4, col, [2, 2]);
      box(bufs.metal, P, 3, 0, 1.2, 1.4, g + 10.6, g + 12, C('#6a6a62'), [2, 2]);
      break;
    }
  }
}
