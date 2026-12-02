// Articulated low-poly people: hips, torso, head, two-part arms and legs, with a walk / run /
// crouch / aim / sleep animation. Clothes come from what a survivor is actually wearing.
// The infected use the same rig with a hunched, arms-out shamble and sprint.

import * as THREE from 'three';

const matCache = new Map<number, THREE.MeshLambertMaterial>();
const mat = (hex: number) => {
  let m = matCache.get(hex);
  if (!m) { m = new THREE.MeshLambertMaterial({ color: hex }); matCache.set(hex, m); }
  return m;
};

const G = {
  torso: new THREE.BoxGeometry(0.26, 0.56, 0.42).translate(0, 0.28, 0),
  hips: new THREE.BoxGeometry(0.24, 0.2, 0.38).translate(0, -0.05, 0),
  head: new THREE.BoxGeometry(0.22, 0.25, 0.21).translate(0, 0.13, 0),
  hair: new THREE.BoxGeometry(0.235, 0.08, 0.225).translate(-0.01, 0.255, 0),
  cap: new THREE.BoxGeometry(0.25, 0.1, 0.24).translate(-0.005, 0.27, 0),
  helmet: new THREE.SphereGeometry(0.16, 8, 5, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 0.2, 0),
  upperArm: new THREE.BoxGeometry(0.11, 0.32, 0.11).translate(0, -0.16, 0),
  lowerArm: new THREE.BoxGeometry(0.095, 0.3, 0.095).translate(0, -0.15, 0),
  hand: new THREE.BoxGeometry(0.08, 0.09, 0.08).translate(0, -0.05, 0),
  thigh: new THREE.BoxGeometry(0.14, 0.44, 0.14).translate(0, -0.22, 0),
  shin: new THREE.BoxGeometry(0.12, 0.44, 0.12).translate(0, -0.22, 0),
  boot: new THREE.BoxGeometry(0.22, 0.1, 0.13).translate(0.04, -0.05, 0),
  pack: new THREE.BoxGeometry(0.2, 0.46, 0.36),
  bigPack: new THREE.BoxGeometry(0.26, 0.6, 0.4),
  rifle: new THREE.BoxGeometry(1.0, 0.06, 0.05),
  vest: new THREE.BoxGeometry(0.3, 0.38, 0.46).translate(0, 0.3, 0),
};

export interface Look {
  skin: number;
  jacket: number;
  pants: number;
  boots: number;
  hair: number;
  hat: 'none' | 'cap' | 'helmet';
  hatColor: number;
  pack: 'none' | 'small' | 'big';
  packColor: number;
  rifle: boolean;
  vest: number; // 0 = none
}

export interface Pose {
  /** 0 still .. 1 walk .. 2 jog .. 3 sprint */
  gait: number;
  phase: number;
  crouch: boolean;
  aim: boolean;
  sleep: boolean;
  zombie: boolean;
  dead: boolean;
}

export class Figure {
  root = new THREE.Group();
  private hips = new THREE.Group();
  private chest = new THREE.Group();
  private neck = new THREE.Group();
  private sh: THREE.Group[] = [new THREE.Group(), new THREE.Group()];
  private el: THREE.Group[] = [new THREE.Group(), new THREE.Group()];
  private hp: THREE.Group[] = [new THREE.Group(), new THREE.Group()];
  private kn: THREE.Group[] = [new THREE.Group(), new THREE.Group()];
  private parts: Record<string, THREE.Mesh> = {};
  private lookKey = '';

  constructor() {
    const add = (parent: THREE.Object3D, name: string, geo: THREE.BufferGeometry) => {
      const m = new THREE.Mesh(geo, mat(0x888888));
      m.castShadow = true;
      parent.add(m);
      this.parts[name] = m;
      return m;
    };
    this.root.add(this.hips);
    this.hips.position.y = 0.92;
    add(this.hips, 'hips', G.hips);
    this.hips.add(this.chest);
    add(this.chest, 'torso', G.torso);
    add(this.chest, 'vest', G.vest);
    this.chest.add(this.neck);
    this.neck.position.y = 0.58;
    add(this.neck, 'head', G.head);
    add(this.neck, 'hair', G.hair);
    add(this.neck, 'cap', G.cap);
    add(this.neck, 'helmet', G.helmet);
    const pack = add(this.chest, 'pack', G.pack);
    pack.position.set(-0.24, 0.3, 0);
    const big = add(this.chest, 'bigPack', G.bigPack);
    big.position.set(-0.28, 0.3, 0);
    const rifle = add(this.chest, 'rifle', G.rifle);
    for (let k = 0; k < 2; k++) {
      const sd = k ? 1 : -1;
      this.chest.add(this.sh[k]);
      this.sh[k].position.set(0, 0.52, sd * 0.26);
      add(this.sh[k], `upper${k}`, G.upperArm);
      this.sh[k].add(this.el[k]);
      this.el[k].position.y = -0.31;
      add(this.el[k], `lower${k}`, G.lowerArm);
      const hand = add(this.el[k], `hand${k}`, G.hand);
      hand.position.y = -0.3;
      this.hips.add(this.hp[k]);
      this.hp[k].position.set(0, -0.08, sd * 0.1);
      add(this.hp[k], `thigh${k}`, G.thigh);
      this.hp[k].add(this.kn[k]);
      this.kn[k].position.y = -0.44;
      add(this.kn[k], `shin${k}`, G.shin);
      const boot = add(this.kn[k], `boot${k}`, G.boot);
      boot.position.y = -0.42;
    }
    rifle.position.set(-0.2, 0.32, 0.05);
    rifle.rotation.set(0.3, 0, 1.1);
  }

  dress(l: Look) {
    const key = JSON.stringify(l);
    if (key === this.lookKey) return;
    this.lookKey = key;
    const p = this.parts;
    p.torso.material = mat(l.jacket);
    for (const k of [0, 1]) {
      p[`upper${k}`].material = mat(l.jacket);
      p[`lower${k}`].material = mat(l.jacket);
      p[`hand${k}`].material = mat(l.skin);
      p[`thigh${k}`].material = mat(l.pants);
      p[`shin${k}`].material = mat(l.pants);
      p[`boot${k}`].material = mat(l.boots);
    }
    p.hips.material = mat(l.pants);
    p.head.material = mat(l.skin);
    p.hair.material = mat(l.hair);
    p.cap.material = mat(l.hatColor);
    p.helmet.material = mat(l.hatColor);
    p.cap.visible = l.hat === 'cap';
    p.helmet.visible = l.hat === 'helmet';
    p.hair.visible = l.hat === 'none';
    p.pack.visible = l.pack === 'small';
    p.bigPack.visible = l.pack === 'big';
    p.pack.material = p.bigPack.material = mat(l.packColor);
    p.rifle.visible = l.rifle;
    p.rifle.material = mat(0x262422);
    p.vest.visible = !!l.vest;
    if (l.vest) p.vest.material = mat(l.vest);
  }

  pose(q: Pose) {
    const { gait, phase } = q;
    const sw = Math.sin(phase);
    const amp = gait <= 0 ? 0 : gait < 1.5 ? 0.45 : gait < 2.5 ? 0.75 : 1.0;
    const bob = Math.abs(Math.cos(phase)) * (gait > 1.5 ? 0.06 : 0.025) * Math.min(1, gait);
    // keep the yaw the caller set (which way the person faces); only reset lean/roll
    this.root.rotation.set(0, this.root.rotation.y, 0);
    this.hips.position.y = (q.crouch ? 0.6 : 0.92) + bob;
    this.hips.rotation.set(0, 0, 0);
    this.chest.rotation.set(0, 0, q.crouch ? -0.45 : gait > 2.5 ? -0.28 : gait > 1.5 ? -0.12 : 0);
    this.neck.rotation.set(0, 0, q.crouch ? 0.35 : 0);
    for (let k = 0; k < 2; k++) {
      const s = k ? -1 : 1;
      this.hp[k].rotation.set(0, 0, s * sw * amp * 0.75 + (q.crouch ? 0.9 : 0));
      this.kn[k].rotation.set(0, 0, -Math.max(0, -s * sw) * amp * 1.1 - (q.crouch ? 1.5 : 0) - (gait > 2.5 ? 0.3 : 0));
      this.sh[k].rotation.set(0, 0, -s * sw * amp * 0.7);
      this.el[k].rotation.set(0, 0, 0.25 + amp * 0.5);
    }
    if (q.aim) {
      // shouldering a weapon, pointing forward
      this.sh[0].rotation.set(-0.2, 0, 1.45);
      this.sh[1].rotation.set(0.3, 0, 1.35);
      this.el[0].rotation.set(0, 0, 0.1);
      this.el[1].rotation.set(0, 0, 0.5);
      const r = this.parts.rifle;
      r.position.set(0.45, 0.5, 0.02);
      r.rotation.set(0, 0, 0);
    } else {
      const r = this.parts.rifle;
      r.position.set(-0.2, 0.32, 0.05);
      r.rotation.set(0.3, 0, 1.1);
    }
    if (q.zombie) {
      // hunched, arms reaching forward, a lurching gait
      this.chest.rotation.z = gait > 2.5 ? -0.55 : -0.3;
      this.neck.rotation.set(0.25 * Math.sin(phase * 0.5), 0, 0.3);
      for (let k = 0; k < 2; k++) {
        this.sh[k].rotation.set((k ? -1 : 1) * 0.15, 0, 1.3 + Math.sin(phase + k) * 0.25);
        this.el[k].rotation.set(0, 0, 0.3);
      }
      this.hips.rotation.x = Math.sin(phase * 0.5) * 0.12;
    }
    if (q.sleep || q.dead) {
      this.root.rotation.set(0, this.root.rotation.y, Math.PI / 2);
      this.hips.position.y = 0.2;
      for (let k = 0; k < 2; k++) {
        this.hp[k].rotation.set(0, 0, k ? 0.2 : 0.5);
        this.kn[k].rotation.set(0, 0, -0.6);
        this.sh[k].rotation.set(0, 0, q.dead ? (k ? 2.6 : -0.4) : 0.3);
      }
    }
  }
}

/** Clothing from inventory, with stable per-person variety. */
export function lookFor(id: number, inv: { id: string }[], zombie = false, style = 0): Look {
  const has = (x: string) => inv.some((i) => i.id === x);
  const pick = <T>(a: T[], salt = 0) => a[(id * 7 + salt * 13) % a.length];
  const skin = pick([0xd9ad8e, 0xc89878, 0xe2bc9e, 0xb58463, 0xd4a383], 1);
  if (zombie) {
    const zSkin = pick([0x8f9a7e, 0x9aa08a, 0x7e8a72, 0xa39c8a], 2);
    const jackets = [[0x4a4640, 0x5a4a3e, 0x3e4652, 0x6a5a48, 0x704a3a], [0x4b5328, 0x55603a, 0x4e5a34], [0x9a5a28, 0x3c4e6a, 0x8a6a2a], [0x5a4e3a, 0x6a5a40, 0x4e5a3a]][style] ?? [0x4a4640];
    return {
      skin: zSkin, jacket: pick(jackets, 3), pants: pick([0x2e3440, 0x3a3328, 0x2a2a28, 0x4a4a3a], 4), boots: 0x241f1a,
      hair: pick([0x1e1a16, 0x3a2e22, 0x6a6a62], 5), hat: style === 1 && id % 2 ? 'helmet' : 'none', hatColor: 0x4a5230,
      pack: 'none', packColor: 0, rifle: false, vest: style === 1 && id % 3 === 0 ? 0x3e4630 : 0,
    };
  }
  let jacket = pick([0x6a6e72, 0x4a5058, 0x7a3a34, 0x3a4a5a, 0x5a5048, 0x6a6a5a], 6); // hoodie-ish civilian
  if (has('gorka')) jacket = 0x5a6040;
  else if (has('camojacket')) jacket = 0x5c5a3e;
  else if (has('raincoat')) jacket = pick([0xb89a2a, 0x2e4a7a, 0x3a5a3a], 7);
  else if (has('workjacket')) jacket = pick([0xb05a20, 0x2e3e6a], 8);
  const military = has('gorka') || has('helmet') || has('platecarrier');
  const pants = military ? 0x4a4e36 : pick([0x2c3446, 0x3a3a34, 0x4a3e30, 0x23262e], 9);
  const packId = inv.find((i) => ['milpack', 'huntingpack', 'tortilla', 'schoolbag', 'burlap'].includes(i.id))?.id;
  const packColor = packId === 'milpack' ? 0x4e5434 : packId === 'huntingpack' ? 0x5a4e36 : packId === 'tortilla' ? 0x4a5234 : packId === 'schoolbag' ? pick([0x2e5a8a, 0x8a2e3a], 10) : 0x8a7a5a;
  return {
    skin, jacket, pants, boots: has('wellies') ? 0x2e3a2a : 0x2a221c,
    hair: pick([0x1e1a16, 0x3a2e22, 0x6a4a2a, 0x8a7a5a, 0x2a2622], 11),
    hat: has('helmet') ? 'helmet' : id % 4 === 0 ? 'cap' : 'none', hatColor: has('helmet') ? 0x4a5230 : pick([0x2a2a2a, 0x4a3a2a, 0x3a4a5a], 12),
    pack: !packId ? 'none' : packId === 'milpack' || packId === 'huntingpack' ? 'big' : 'small', packColor,
    rifle: inv.some((i) => ['mosin', 'sks', 'akm', 'svd', 'shotgun'].includes(i.id)),
    vest: has('platecarrier') ? 0x3e4630 : has('policevest') ? 0x23283a : 0,
  };
}

const wolfMat = new THREE.MeshLambertMaterial({ color: 0x6a645a });
const wolfDark = new THREE.MeshLambertMaterial({ color: 0x3e3a34 });
const W = {
  body: new THREE.BoxGeometry(1.0, 0.36, 0.3),
  head: new THREE.BoxGeometry(0.3, 0.26, 0.24),
  snout: new THREE.BoxGeometry(0.2, 0.12, 0.14),
  ear: new THREE.BoxGeometry(0.06, 0.12, 0.06),
  leg: new THREE.BoxGeometry(0.08, 0.5, 0.08).translate(0, -0.25, 0),
  tail: new THREE.BoxGeometry(0.42, 0.09, 0.09).translate(-0.21, 0, 0),
};

/** A grey wolf: trots when wandering, gallops when hunting, lies still when dead. */
export class WolfFigure {
  root = new THREE.Group();
  /** everything that bobs/rolls lives in here so root keeps the world position */
  private inner = new THREE.Group();
  private legs: THREE.Group[] = [];
  private tail = new THREE.Group();
  private headG = new THREE.Group();
  constructor() {
    this.root.add(this.inner);
    const body = new THREE.Mesh(W.body, wolfMat);
    body.position.y = 0.62;
    this.inner.add(body);
    this.headG.position.set(0.55, 0.78, 0);
    const head = new THREE.Mesh(W.head, wolfMat);
    const snout = new THREE.Mesh(W.snout, wolfDark);
    snout.position.set(0.22, -0.05, 0);
    for (const z of [-0.07, 0.07]) { const e = new THREE.Mesh(W.ear, wolfDark); e.position.set(-0.05, 0.17, z); this.headG.add(e); }
    this.headG.add(head, snout);
    this.inner.add(this.headG);
    for (const [x, z] of [[0.38, -0.1], [0.38, 0.1], [-0.38, -0.1], [-0.38, 0.1]]) {
      const g = new THREE.Group();
      g.position.set(x, 0.55, z);
      g.add(new THREE.Mesh(W.leg, wolfDark));
      this.legs.push(g);
      this.inner.add(g);
    }
    this.tail.position.set(-0.5, 0.7, 0);
    this.tail.add(new THREE.Mesh(W.tail, wolfMat));
    this.inner.add(this.tail);
    this.root.traverse((o) => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).castShadow = true; });
  }

  pose(gait: number, phase: number, dead: boolean) {
    this.inner.rotation.set(dead ? Math.PI / 2 : 0, 0, 0);
    const amp = gait <= 0 ? 0 : gait < 2 ? 0.45 : 0.9;
    this.legs.forEach((l, k) => { l.rotation.z = Math.sin(phase + (k % 2 ? Math.PI : 0) + (k > 1 ? 0.6 : 0)) * amp; });
    this.tail.rotation.z = gait > 2 ? 0.1 : -0.5 + Math.sin(phase * 0.5) * 0.15;
    this.headG.rotation.z = gait > 2 ? -0.2 : Math.sin(phase * 0.3) * 0.08;
    this.inner.position.y = dead ? 0.2 : Math.abs(Math.sin(phase)) * (gait > 2 ? 0.08 : 0.02);
  }
}
