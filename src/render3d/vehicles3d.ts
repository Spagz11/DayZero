// Cars and bases in 3D: simple boxy Soviet-era bodies, log-and-plank walls, tree house platforms.

import * as THREE from 'three';
import type { Sim } from '../sim/sim';
import { CAR_MODELS, type Vehicle } from '../sim/vehicles';
import { partPos, type Base, type BasePart } from '../sim/bases';

const glass = new THREE.MeshStandardMaterial({ color: 0x1c2328, roughness: 0.15, metalness: 0.3 });
const tyre = new THREE.MeshLambertMaterial({ color: 0x161616 });
const chrome = new THREE.MeshStandardMaterial({ color: 0x9a9a98, roughness: 0.4, metalness: 0.6 });
const rust = new THREE.MeshLambertMaterial({ color: 0x5a3a26 });
const lampMat = new THREE.MeshBasicMaterial({ color: 0xfff2c0 });

function box(w: number, h: number, d: number, m: THREE.Material, x: number, y: number, z: number) {
  const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
  b.position.set(x, y, z);
  b.castShadow = true;
  b.receiveShadow = true;
  return b;
}

/** A car model built along +x (length), y up, z width. */
export function carMesh(v: Vehicle): THREE.Group {
  const m = CAR_MODELS[v.model];
  const [L, W, H] = m.size;
  const g = new THREE.Group();
  const paint = new THREE.MeshStandardMaterial({ color: v.color, roughness: 0.55, metalness: 0.15 });
  const wheelR = v.model === 'truck' ? 0.55 : v.model === 'offroad' ? 0.38 : 0.31;
  const wheelGeo = new THREE.CylinderGeometry(wheelR, wheelR, 0.24, 14);
  wheelGeo.rotateX(Math.PI / 2);
  const clear = wheelR * 0.9;
  if (v.model === 'truck') {
    // cab up front, canvas-covered bed behind
    g.add(box(1.9, 1.4, W, paint, L / 2 - 1.0, clear + 1.0, 0));
    g.add(box(1.0, 0.7, W * 0.92, glass, L / 2 - 0.6, clear + 1.55, 0));
    g.add(box(L - 2.1, 0.25, W, rust, -1.05, clear + 0.5, 0));
    const canvas = new THREE.MeshLambertMaterial({ color: 0x5a5a40 });
    g.add(box(L - 2.2, 1.7, W, canvas, -1.1, clear + 1.5, 0));
    for (const x of [L / 2 - 1.0, -L / 2 + 1.3, -L / 2 + 2.6]) for (const z of [-W / 2, W / 2]) {
      const wh = new THREE.Mesh(wheelGeo, tyre); wh.position.set(x, wheelR, z); g.add(wh);
    }
  } else {
    const body = H * 0.48;
    // lower body, cabin with windows, a bonnet and boot
    g.add(box(L, body, W, paint, 0, clear + body / 2, 0));
    const cabL = v.model === 'offroad' ? L * 0.62 : v.model === 'hatch' ? L * 0.58 : L * 0.5;
    const cabX = v.model === 'offroad' ? -L * 0.1 : v.model === 'hatch' ? -L * 0.12 : -L * 0.04;
    const cabH = H - body - clear * 0.3;
    g.add(box(cabL, cabH, W * 0.9, paint, cabX, clear + body + cabH / 2, 0));
    g.add(box(cabL * 0.98, cabH * 0.7, W * 0.92, glass, cabX, clear + body + cabH * 0.45, 0));
    g.add(box(0.06, cabH * 0.65, W * 0.82, glass, cabX + cabL / 2 + 0.01, clear + body + cabH * 0.42, 0));
    // bumpers and lamps
    g.add(box(0.12, 0.16, W * 1.02, chrome, L / 2 + 0.04, clear + 0.18, 0));
    g.add(box(0.12, 0.16, W * 1.02, chrome, -L / 2 - 0.04, clear + 0.18, 0));
    for (const z of [-W * 0.33, W * 0.33]) g.add(box(0.05, 0.14, 0.22, lampMat, L / 2 + 0.02, clear + body * 0.65, z));
    if (v.model === 'offroad') g.add(box(0.5, 0.5, 0.5, tyre, -L / 2 - 0.2, clear + body * 0.8, 0)); // spare wheel
    const wx = L / 2 - wheelR * 2.1;
    for (const x of [wx, -wx]) for (const z of [-W / 2 + 0.08, W / 2 - 0.08]) {
      const wh = new THREE.Mesh(wheelGeo, tyre); wh.position.set(x, wheelR, z); g.add(wh);
    }
  }
  return g;
}

const logMat = new THREE.MeshLambertMaterial({ color: 0x6a4a30 });
const plankMat = new THREE.MeshLambertMaterial({ color: 0x9a7a52 });
const plankDark = new THREE.MeshLambertMaterial({ color: 0x6e5236 });
const lockMat = new THREE.MeshStandardMaterial({ color: 0x8a8a80, metalness: 0.7, roughness: 0.3 });
const brokenMat = new THREE.MeshLambertMaterial({ color: 0x3a2a1e });

function post(h: number, x: number, z: number, y0: number) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, h, 7), logMat);
  m.position.set(x, y0 + h / 2, z);
  m.castShadow = true;
  return m;
}

/** One part of a base, in base-local coordinates (x along the base's rotation). */
function partMesh(b: Base, p: BasePart): THREE.Object3D | null {
  if (p.stage <= 0) return null;
  const g = new THREE.Group();
  const y0 = p.lz;
  const finished = p.stage >= 2;
  const L = p.len;
  switch (p.kind) {
    case 'wall':
    case 'door': {
      const h = 2.4;
      g.add(post(h, -L / 2, 0, y0), post(h, L / 2, 0, y0));
      g.add(box(L, 0.16, 0.16, logMat, 0, y0 + 0.3, 0), box(L, 0.16, 0.16, logMat, 0, y0 + h - 0.15, 0));
      if (finished) {
        if (p.kind === 'wall') {
          for (let k = 0; k < 6; k++) g.add(box(L - 0.1, 0.36, 0.06, k % 2 ? plankMat : plankDark, 0, y0 + 0.25 + k * 0.37, 0.09));
        } else {
          // walls either side of a door
          const side = (L - 1.1) / 2;
          for (const sx of [-1, 1]) for (let k = 0; k < 6; k++) g.add(box(side, 0.36, 0.06, k % 2 ? plankMat : plankDark, sx * (L / 2 - side / 2), y0 + 0.25 + k * 0.37, 0.09));
          const door = new THREE.Group();
          door.add(box(1.0, 2.1, 0.07, b.breached ? brokenMat : plankDark, 0, y0 + 1.1, 0.1));
          if (!b.breached) door.add(box(0.1, 0.16, 0.06, lockMat, 0.35, y0 + 1.1, 0.16));
          if (b.breached) { door.rotation.y = 1.1; door.position.x = -0.5; }
          g.add(door);
        }
      }
      break;
    }
    case 'barricade': {
      // boards nailed across the windows of a house face
      for (const off of [-L / 2 + 0.2, L / 2 - 0.2]) for (let k = 0; k < 3; k++) {
        const bd = box(1.1, 0.18, 0.05, k % 2 ? plankMat : plankDark, off * 0.9, 1.2 + k * 0.25, 0);
        bd.rotation.z = (k - 1) * 0.12;
        g.add(bd);
      }
      break;
    }
    case 'platform': {
      const s = L / 2;
      for (const [x, z] of [[-s, -s], [s, -s], [-s, s], [s, s]]) g.add(post(b.height, x, z, 0));
      g.add(box(L + 0.3, 0.12, 0.16, logMat, 0, b.height - 0.05, -s), box(L + 0.3, 0.12, 0.16, logMat, 0, b.height - 0.05, s));
      if (finished) for (let k = 0; k < 8; k++) g.add(box(L + 0.2, 0.06, L / 8 - 0.03, k % 2 ? plankMat : plankDark, 0, b.height + 0.04, -s + (k + 0.5) * (L / 8)));
      break;
    }
    case 'ladder': {
      const h = b.height + 0.2;
      const lad = new THREE.Group();
      lad.add(post(h, -0.25, 0, 0), post(h, 0.25, 0, 0));
      for (let y = 0.3; y < h; y += 0.4) lad.add(box(0.5, 0.05, 0.06, logMat, 0, y, 0));
      lad.rotation.x = -0.18;
      g.add(lad);
      break;
    }
    case 'roof': {
      const s = L / 2;
      const roof = box(L + 0.4, 0.07, L + 0.4, plankDark, 0, y0 + 2.55, 0);
      roof.rotation.x = 0.12;
      g.add(roof);
      void s;
      break;
    }
  }
  g.position.set(p.lx, 0, p.ly);
  g.rotation.y = -p.rot;
  return g;
}

export function baseMesh(b: Base, ground: number): THREE.Group {
  const g = new THREE.Group();
  for (const p of b.parts) {
    const m = partMesh(b, p);
    if (m) g.add(m);
  }
  // materials on site
  for (let k = 0; k < Math.min(b.logs, 6); k++) g.add(box(2.6, 0.26, 0.26, logMat, -3.2, 0.14 + Math.floor(k / 3) * 0.26, 1.2 + (k % 3) * 0.28));
  for (let k = 0; k < Math.min(b.planks, 4); k++) g.add(box(2.2, 0.12, 0.5, plankMat, -3.2, 0.07 + k * 0.13, -1.2));
  g.position.set(b.x, ground, b.y);
  g.rotation.y = -b.rot;
  return g;
}

/** Keeps the 3D scene in sync with the sim's cars and bases. */
export class VehicleLayer {
  group = new THREE.Group();
  private cars = new Map<number, { g: THREE.Group; ruined: boolean }>();
  private bases = new THREE.Group();
  private baseVersion = -1;

  constructor(private sim: Sim, private heightAt: (x: number, z: number) => number) {
    this.group.add(this.bases);
  }

  update(near: boolean) {
    const sim = this.sim;
    const seen = new Set<number>();
    for (const v of sim.vehicles) {
      seen.add(v.id);
      let c = this.cars.get(v.id);
      if (c && c.ruined !== v.ruined) { this.group.remove(c.g); c = undefined; }
      if (!c) {
        const g = carMesh(v);
        if (v.ruined) g.traverse((o) => { if (o instanceof THREE.Mesh && o.material !== tyre) o.material = rust; });
        c = { g, ruined: v.ruined };
        this.cars.set(v.id, c);
        this.group.add(g);
      }
      const y = this.heightAt(v.x, v.y);
      // tilt with the slope
      const L = CAR_MODELS[v.model].size[0];
      const fx = v.x + Math.cos(v.heading) * L / 2, fz = v.y + Math.sin(v.heading) * L / 2;
      const pitch = Math.atan2(this.heightAt(fx, fz) - this.heightAt(v.x - Math.cos(v.heading) * L / 2, v.y - Math.sin(v.heading) * L / 2), L);
      c.g.position.set(v.x, y, v.y);
      c.g.rotation.set(0, -v.heading, pitch, 'YZX');
      c.g.visible = near;
    }
    for (const [id, c] of this.cars) if (!seen.has(id)) { this.group.remove(c.g); this.cars.delete(id); }
    if (sim.basesVersion !== this.baseVersion) {
      this.baseVersion = sim.basesVersion;
      this.bases.clear();
      for (const b of sim.bases) this.bases.add(baseMesh(b, this.heightAt(b.x, b.y)));
    }
    this.bases.visible = near;
  }
}

export { partPos };
