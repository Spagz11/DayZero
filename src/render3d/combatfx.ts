// Renders the infected (instanced), bullet tracers with muzzle flashes, and blood on the ground.

import * as THREE from 'three';
import type { Sim } from '../sim/sim';

const MAXZ = 400;
const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);
const STYLE_CLOTH = [
  [0x4a4640, 0x5a4a3e, 0x3e4652, 0x5c5a50], // civilians
  [0x4b5328, 0x55603a, 0x4e5a34, 0x5a5e40], // soldiers
  [0x9a5a28, 0x3c4e6a, 0x8a6a2a, 0x4a5a6a], // workers
  [0x5a4e3a, 0x6a5a40, 0x4e5a3a, 0x60584a], // farmers
];

export class CombatFX {
  group = new THREE.Group();
  /** infected drawn elsewhere as full figures */
  skip = new Set<number>();
  private body: THREE.InstancedMesh;
  private head: THREE.InstancedMesh;
  private tracers: THREE.LineSegments;
  private flashes: THREE.InstancedMesh;
  private blood: THREE.InstancedMesh;
  private flames: THREE.InstancedMesh;
  private smoke: THREE.InstancedMesh;
  private fireLights: THREE.PointLight[] = [];
  private wrecks = new Map<number, THREE.Group>();
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private q2 = new THREE.Quaternion();
  private v = new THREE.Vector3();
  private sc = new THREE.Vector3();

  constructor(private sim: Sim, private ground: (x: number, z: number) => number) {
    const bodyGeo = new THREE.CapsuleGeometry(0.23, 1.0, 3, 8).translate(0, 0.75, 0);
    this.body = new THREE.InstancedMesh(bodyGeo, new THREE.MeshLambertMaterial(), MAXZ);
    this.head = new THREE.InstancedMesh(new THREE.SphereGeometry(0.15, 8, 6).translate(0.06, 1.56, 0), new THREE.MeshLambertMaterial(), MAXZ);
    for (const im of [this.body, this.head]) {
      im.castShadow = true;
      im.count = 0;
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.frustumCulled = false;
      this.group.add(im);
    }
    const c = new THREE.Color();
    for (let i = 0; i < MAXZ; i++) {
      this.head.setColorAt(i, c.setHex(0x8a9a7e).multiplyScalar(0.85 + (i % 5) * 0.05));
      this.body.setColorAt(i, c.setHex(0x4a4640));
    }
    const tg = new THREE.BufferGeometry();
    tg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(64 * 6), 3));
    tg.setAttribute('color', new THREE.BufferAttribute(new Float32Array(64 * 6), 3));
    this.tracers = new THREE.LineSegments(tg, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.9 }));
    this.tracers.frustumCulled = false;
    this.group.add(this.tracers);
    this.flashes = new THREE.InstancedMesh(new THREE.SphereGeometry(0.16, 6, 4), new THREE.MeshBasicMaterial({ color: 0xffe2a0 }), 64);
    this.flashes.count = 0;
    this.flashes.frustumCulled = false;
    this.group.add(this.flashes);
    const bg = new THREE.CircleGeometry(0.55, 7).rotateX(-Math.PI / 2);
    this.blood = new THREE.InstancedMesh(bg, new THREE.MeshLambertMaterial({ color: 0x4a0f0c, transparent: true, opacity: 0.85, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }), 300);
    this.blood.count = 0;
    this.blood.frustumCulled = false;
    this.blood.receiveShadow = true;
    this.group.add(this.blood);
    this.flames = new THREE.InstancedMesh(new THREE.ConeGeometry(0.35, 0.9, 6).translate(0, 0.45, 0), new THREE.MeshBasicMaterial({ color: 0xffa040 }), 80);
    this.flames.count = 0;
    this.flames.frustumCulled = false;
    this.group.add(this.flames);
    this.smoke = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0), new THREE.MeshLambertMaterial({ color: 0x55524c, transparent: true, opacity: 0.55, depthWrite: false }), 400);
    this.smoke.count = 0;
    this.smoke.frustumCulled = false;
    this.group.add(this.smoke);
    for (let k = 0; k < 4; k++) {
      const l = new THREE.PointLight(0xff9a40, 0, 28, 1.6);
      this.fireLights.push(l);
      this.group.add(l);
    }
  }

  update(near: boolean, t: number) {
    const sim = this.sim;
    // ---- infected
    let n = 0;
    if (near) {
      const c = new THREE.Color();
      for (const z of sim.horde.zombies) {
        if (n >= MAXZ) break;
        const dead = z.state === 'dead';
        if (dead && sim.now - z.deadAt > 90000) continue;
        if (this.skip.has(z.id)) continue;
        const gy = this.ground(z.x, z.y);
        const run = z.state === 'chase' && z.speed > 1;
        const bob = z.speed > 0 ? Math.sin(t * (run ? 14 : 5) + z.id) * (run ? 0.08 : 0.04) : 0;
        // forward is local +x (same convention as survivors); lean = rotation about local z
        const lean = dead ? (z.id % 2 ? 1 : -1) * Math.PI / 2 : run ? 0.38 : z.state === 'wander' ? 0.1 + Math.sin(t * 2 + z.id) * 0.06 : 0.08;
        this.q.setFromAxisAngle(Y, -z.heading).multiply(this.q2.setFromAxisAngle(Z, -lean));
        this.v.set(z.x, gy + (dead ? 0.25 : bob), z.y);
        this.sc.set(1.3, 1.3, 1.3);
        this.m.compose(this.v, this.q, this.sc);
        this.body.setMatrixAt(n, this.m);
        this.head.setMatrixAt(n, this.m);
        const pal = STYLE_CLOTH[z.style] ?? STYLE_CLOTH[0];
        this.body.setColorAt(n, c.setHex(pal[z.id % pal.length]).multiplyScalar(dead ? 0.6 : 1));
        n++;
      }
    }
    this.body.count = this.head.count = n;
    this.body.instanceMatrix.needsUpdate = this.head.instanceMatrix.needsUpdate = true;
    if (this.body.instanceColor) this.body.instanceColor.needsUpdate = true;

    // ---- tracers + muzzle flashes
    const pos = this.tracers.geometry.getAttribute('position') as THREE.BufferAttribute;
    const col = this.tracers.geometry.getAttribute('color') as THREE.BufferAttribute;
    let k = 0;
    for (const s of sim.shots) {
      if (k >= 64) break;
      const age = (sim.now - s.at) / 1000;
      if (age > 0.25) continue;
      const y1 = this.ground(s.x1, s.y1) + 1.4, y2 = this.ground(s.x2, s.y2) + 1.1;
      pos.setXYZ(k * 2, s.x1, y1, s.y1);
      pos.setXYZ(k * 2 + 1, s.x2, y2, s.y2);
      const b = 1 - age / 0.25;
      col.setXYZ(k * 2, 1 * b, 0.85 * b, 0.4 * b);
      col.setXYZ(k * 2 + 1, 1 * b, 0.6 * b, 0.2 * b);
      if (age < 0.07) {
        const len = Math.hypot(s.x2 - s.x1, s.y2 - s.y1) || 1;
        this.m.makeTranslation(s.x1 + ((s.x2 - s.x1) / len) * 1.1, y1 - 0.25, s.y1 + ((s.y2 - s.y1) / len) * 1.1);
        this.flashes.setMatrixAt(k, this.m);
      } else {
        this.m.makeScale(0, 0, 0);
        this.flashes.setMatrixAt(k, this.m);
      }
      k++;
    }
    this.tracers.geometry.setDrawRange(0, k * 2);
    pos.needsUpdate = col.needsUpdate = true;
    this.flashes.count = k;
    this.flashes.instanceMatrix.needsUpdate = true;

    // ---- blood
    let bn = 0;
    for (const b of sim.blood) {
      if (bn >= 300) break;
      if (sim.gameTime - b.at > 3600 * 18) continue;
      const s = 0.6 + ((b.x * 7 + b.y * 13) % 1 + 1) % 1 * 0.9;
      this.m.makeScale(s, 1, s);
      this.m.setPosition(b.x, this.ground(b.x, b.y) + 0.06, b.y);
      this.blood.setMatrixAt(bn++, this.m);
    }
    this.blood.count = bn;
    this.blood.instanceMatrix.needsUpdate = true;

    // ---- campfires: flickering flames, light at night, a thin smoke trail
    let fn = 0, sn = 0;
    const fires = sim.fires.filter((f) => f.until > sim.gameTime);
    for (const f of fires) {
      const gy = this.ground(f.x, f.y);
      const crash = f.owner < 0;
      if (fn < 80) {
        const fl = 0.8 + Math.sin(t * 13 + f.x) * 0.15 + Math.sin(t * 7.3 + f.y) * 0.1;
        this.m.makeScale(crash ? 3 : 1, fl * (crash ? 3 : 1), crash ? 3 : 1);
        this.m.setPosition(f.x, gy, f.y);
        this.flames.setMatrixAt(fn++, this.m);
      }
      const puffs = crash ? 40 : 8;
      for (let k = 0; k < puffs && sn < 400; k++) {
        const life = ((t * (crash ? 0.12 : 0.25) + k / puffs) % 1);
        const rise = life * (crash ? 90 : 14);
        const drift = life * (crash ? 30 : 4);
        const sz = (crash ? 3 : 0.5) + life * (crash ? 9 : 2.2);
        this.m.makeScale(sz, sz, sz);
        this.m.setPosition(f.x + drift + Math.sin(k * 1.7) * sz * 0.3, gy + 1 + rise, f.y + Math.cos(k * 2.3) * sz * 0.3);
        this.smoke.setMatrixAt(sn++, this.m);
      }
    }
    this.flames.count = fn;
    this.flames.instanceMatrix.needsUpdate = true;
    this.smoke.count = sn;
    this.smoke.instanceMatrix.needsUpdate = true;
    const dark = sim.dark;
    fires.sort((a, b) => a.owner - b.owner);
    this.fireLights.forEach((l, k) => {
      const f = fires[k];
      if (!f || dark < 0.2) { l.intensity = 0; return; }
      l.position.set(f.x, this.ground(f.x, f.y) + 1.2, f.y);
      l.intensity = (f.owner < 0 ? 160 : 75) * dark * (0.85 + Math.sin(t * 11 + k) * 0.15);
      l.distance = f.owner < 0 ? 60 : 26;
    });

    // ---- helicopter wrecks
    for (const c of sim.crashes) {
      if (this.wrecks.has(c.id)) continue;
      const g = new THREE.Group();
      const olive = new THREE.MeshLambertMaterial({ color: 0x3e4630 }), black = new THREE.MeshLambertMaterial({ color: 0x1e1e1c });
      const body = new THREE.Mesh(new THREE.BoxGeometry(11, 3, 3.2), olive); body.position.y = 1.4; body.rotation.z = 0.12;
      const tail = new THREE.Mesh(new THREE.BoxGeometry(9, 0.9, 0.9), olive); tail.position.set(-9, 2, 1.5); tail.rotation.y = 0.5;
      const fin = new THREE.Mesh(new THREE.BoxGeometry(1.6, 2.4, 0.3), olive); fin.position.set(-13, 3, 3.3);
      const glass = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.6, 2.6), black); glass.position.set(5.8, 2, 0);
      for (let k = 0; k < 3; k++) {
        const blade = new THREE.Mesh(new THREE.BoxGeometry(8, 0.1, 0.5), black);
        blade.position.set(-1 + k * 3, 0.2, (k - 1) * 4); blade.rotation.y = k * 1.3;
        g.add(blade);
      }
      for (const m of [body, tail, fin, glass]) { m.castShadow = true; g.add(m); }
      g.position.set(c.x, this.ground(c.x, c.y), c.y);
      g.rotation.y = c.heading;
      this.group.add(g);
      this.wrecks.set(c.id, g);
    }
    for (const [id, g] of this.wrecks) if (!sim.crashes.some((c) => c.id === id)) { this.group.remove(g); this.wrecks.delete(id); }
  }
}
