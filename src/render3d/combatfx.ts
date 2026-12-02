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
  }
}
