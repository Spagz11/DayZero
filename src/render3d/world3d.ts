// The 3D view: terrain, roads, water, buildings, trees, survivors, sun/moon, fog and flashlights.

import * as THREE from 'three';
import { MAP_METERS, MAP_TILES, TILE } from '../config';
import { tierAt } from '../loot/spawn';
import { clamp, smoothstep } from '../rng';
import type { Sim } from '../sim/sim';
import type { Survivor } from '../sim/survivor';
import { hourOf, moonLight } from '../sim/time';
import { buildBuildings } from './buildings';
import { CombatFX } from './combatfx';
import { Figure, WolfFigure, lookFor } from './characters';
import { CamRig } from './camera';
import { Terrain } from './terrain';
import { roadSurface } from './textures';
import { Trees } from './trees';
import { VehicleLayer } from './vehicles3d';

const CLOTHES = ['#4b5320', '#5a5a52', '#3d4a5c', '#6b5a44', '#2f3a2c', '#7a6e58', '#4a3d34', '#5c6b70', '#704a3a', '#3a3a3a'];

interface Actor {
  fig: Figure;
  phase: number;
  invKey?: string;
  yaw?: number;
}

function turnToward(cur: number, target: number, maxStep: number) {
  let d = target - cur;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return cur + Math.max(-maxStep, Math.min(maxStep, d));
}

export class World3D {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;
  rig: CamRig;
  terrain: Terrain;
  trees: Trees;
  private sun = new THREE.DirectionalLight(0xffffff, 2.5);
  private hemi = new THREE.HemisphereLight(0xbfd2e0, 0x5a5a3c, 0.8);
  private spots: THREE.SpotLight[] = [];
  private actors = new Map<number, Actor>();
  fx: CombatFX;
  vehicles: VehicleLayer;
  private buildingGroup: THREE.Group;
  private roadGroup = new THREE.Group();
  mobile = false;
  private clock = 0;
  private bodies = new Map<number, THREE.Mesh>();
  private sea: THREE.Mesh;
  private flash = 0;
  w = 0;
  h = 0;

  constructor(public canvas: HTMLCanvasElement, private sim: Sim, onProgress: (m: string) => void) {
    const mobile = matchMedia('(pointer: coarse)').matches;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, mobile ? 2 : 1.5));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;

    this.camera = new THREE.PerspectiveCamera(40, 1, 3, 90000);
    this.rig = new CamRig(this.camera);

    onProgress('Painting the land…');
    const maxTex = this.renderer.capabilities.maxTextureSize;
    const texSize = Math.min(maxTex, mobile ? 2048 : 4096);
    this.mobile = mobile;
    this.terrain = new Terrain(sim.world, texSize, tierAt);
    this.scene.add(this.terrain.group);
    this.rig.heightAt = (x, z) => this.terrain.heightAt(x, z);

    onProgress('Building towns…');
    this.buildingGroup = buildBuildings(sim.world, (x, z) => this.terrain.heightAt(x, z));
    this.scene.add(this.buildingGroup);
    this.vehicles = new VehicleLayer(sim, (x, z) => this.terrain.heightAt(x, z));
    this.scene.add(this.vehicles.group);
    this.roadGroup.add(this.buildRoads(), this.buildRails(), this.buildPois(), this.buildWires());
    this.scene.add(this.roadGroup);

    // sea: a glossy surface over the whole bay and beyond the map edge
    const seaGeo = new THREE.PlaneGeometry(MAP_METERS * 4, MAP_METERS * 4);
    seaGeo.rotateX(-Math.PI / 2);
    seaGeo.translate(MAP_METERS / 2, 0.2, MAP_METERS / 2);
    this.sea = new THREE.Mesh(seaGeo, new THREE.MeshStandardMaterial({ color: 0x2b4a58, roughness: 0.18, metalness: 0.1, transparent: true, opacity: 0.6 }));
    this.sea.receiveShadow = true;
    this.scene.add(this.sea);
    // land skirt beyond the north/west edges so tilted views don't show the void
    const skirt = new THREE.Mesh(new THREE.PlaneGeometry(MAP_METERS * 4, MAP_METERS * 4).rotateX(-Math.PI / 2).translate(MAP_METERS / 2, -1, MAP_METERS / 2),
      new THREE.MeshLambertMaterial({ color: 0x4e5636 }));
    this.scene.add(skirt);

    this.trees = new Trees(sim.world, (x, z) => this.terrain.heightAt(x, z));
    this.scene.add(this.trees.group);
    this.fx = new CombatFX(sim, (x, z) => this.terrain.heightAt(x, z));
    this.scene.add(this.fx.group);

    // lights
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(mobile ? 2048 : 4096, mobile ? 2048 : 4096);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.5;
    this.scene.add(this.sun, this.sun.target, this.hemi);
    for (let i = 0; i < 4; i++) {
      const s = new THREE.SpotLight(0xfff1d0, 0, 45, 0.45, 0.6, 1.2);
      this.scene.add(s, s.target);
      this.spots.push(s);
    }
    this.scene.fog = new THREE.Fog(0xb8c0c2, 1000, 8000);
  }

  resize() {
    this.w = window.innerWidth;
    this.h = window.innerHeight;
    this.renderer.setSize(this.w, this.h, false);
    this.camera.aspect = this.w / this.h;
    this.camera.updateProjectionMatrix();
  }

  private buildRoads() {
    const pos: number[] = [], uv: number[] = [], col: number[] = [], idx: number[] = [];
    const lin = (hex: string) => { const c = new THREE.Color(hex); return [c.r, c.g, c.b]; };
    const kinds = { main: { w: 6.6, c: lin('#5f5f5b') }, street: { w: 4.8, c: lin('#66655e') }, dirt: { w: 3, c: lin('#8d7d5c') } };
    for (const r of this.sim.world.roads) {
      const k = kinds[r.kind];
      // resample every ~4 m
      const pts: { x: number; y: number }[] = [];
      for (let i = 0; i < r.pts.length - 1; i++) {
        const a = r.pts[i], b = r.pts[i + 1];
        const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 4));
        for (let j = 0; j < n; j++) pts.push({ x: a.x + (b.x - a.x) * (j / n), y: a.y + (b.y - a.y) * (j / n) });
      }
      pts.push(r.pts[r.pts.length - 1]);
      let dist = 0;
      const base = pos.length / 3;
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i], q = pts[Math.min(pts.length - 1, i + 1)], o = pts[Math.max(0, i - 1)];
        const tx = q.x - o.x, ty = q.y - o.y, tl = Math.hypot(tx, ty) || 1;
        const nx = -ty / tl, ny = tx / tl;
        if (i) dist += Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y);
        const hw = k.w / 2;
        for (const side of [-1, 1]) {
          const x = p.x + nx * hw * side, z = p.y + ny * hw * side;
          const y = Math.max(this.terrain.heightAt(x, z), this.terrain.heightAt(p.x, p.y), 0.4) + 0.18;
          pos.push(x, y, z);
          uv.push((side + 1) / 2 * (k.w / 6), dist / 6);
          col.push(...k.c);
        }
        if (i) {
          const a = base + (i - 1) * 2, b = a + 1, c = a + 2, d = a + 3;
          idx.push(a, c, b, b, c, d);
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({
      map: roadSurface(), vertexColors: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, side: THREE.DoubleSide,
    }));
    m.receiveShadow = true;
    return m;
  }

  private buildRails() {
    const g = new THREE.Group();
    const lin = (hex: string) => { const c = new THREE.Color(hex); return [c.r, c.g, c.b]; };
    const sleeperGeo = new THREE.BoxGeometry(0.25, 0.14, 2.6);
    const sleepers: THREE.Matrix4[] = [];
    for (const r of this.sim.world.rails) {
      // resample every ~0.7 m (one sleeper each), smooth heights so bridges span rivers
      const pts: { x: number; y: number }[] = [];
      for (let i = 0; i < r.pts.length - 1; i++) {
        const a = r.pts[i], b = r.pts[i + 1];
        const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 0.7));
        for (let j = 0; j < n; j++) pts.push({ x: a.x + (b.x - a.x) * (j / n), y: a.y + (b.y - a.y) * (j / n) });
      }
      const raw = pts.map((p) => Math.max(this.terrain.heightAt(p.x, p.y), 0.5));
      const hs = raw.map((_, k) => { let a = 0; let n = 0; for (let j = -28; j <= 28; j += 2) { const v = raw[Math.min(raw.length - 1, Math.max(0, k + j))]; a += v; n++; } return Math.max(a / n, raw[k]); });
      const strip = (off: number, w: number, lift: number, col: number[]) => {
        const pos: number[] = [], cs: number[] = [], idx: number[] = [];
        pts.forEach((p, k) => {
          const q = pts[Math.min(pts.length - 1, k + 1)], o = pts[Math.max(0, k - 1)];
          const tl = Math.hypot(q.x - o.x, q.y - o.y) || 1;
          const nx = -(q.y - o.y) / tl, ny = (q.x - o.x) / tl;
          for (const sd of [-1, 1]) {
            pos.push(p.x + nx * (off + (sd * w) / 2), hs[k] + lift, p.y + ny * (off + (sd * w) / 2));
            cs.push(...col);
          }
          if (k) { const a = (k - 1) * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
          if (lift > 0.35) {
            const m = new THREE.Matrix4().makeRotationY(-Math.atan2(q.y - o.y, q.x - o.x));
            m.setPosition(p.x, hs[k] + 0.4, p.y);
            if (off === -0.75) sleepers.push(m);
          }
        });
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        geo.setAttribute('color', new THREE.Float32BufferAttribute(cs, 3));
        geo.setIndex(idx);
        geo.computeVertexNormals();
        const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }));
        mesh.receiveShadow = true;
        g.add(mesh);
      };
      strip(0, 4.2, 0.3, lin('#6c665c'));
      strip(-0.75, 0.12, 0.56, lin('#8a8680'));
      strip(0.75, 0.12, 0.56, lin('#8a8680'));
    }
    const inst = new THREE.InstancedMesh(sleeperGeo, new THREE.MeshLambertMaterial({ color: 0x4a3a2c }), sleepers.length);
    sleepers.forEach((m, i) => inst.setMatrixAt(i, m));
    inst.instanceMatrix.needsUpdate = true;
    inst.receiveShadow = true;
    g.add(inst);
    return g;
  }

  /** Sagging wires between the dead power-line poles. */
  private buildWires() {
    const pos: number[] = [];
    const poles = this.sim.world.props.filter((p) => p.kind === 'pole');
    for (let k = 0; k < poles.length - 1; k++) {
      const a = poles[k], b = poles[k + 1];
      const d = Math.hypot(b.x - a.x, b.y - a.y);
      if (d > 60 || d < 20) continue;
      const ya = this.terrain.heightAt(a.x, a.y) + 8, yb = this.terrain.heightAt(b.x, b.y) + 8;
      for (const off of [-0.8, 0.8]) {
        const nx = -Math.sin(a.rot) * off, nz = Math.cos(a.rot) * off;
        let px = a.x + nx, py = ya, pz = a.y + nz;
        for (let t = 1; t <= 6; t++) {
          const f = t / 6;
          const x = a.x + (b.x - a.x) * f + nx, z = a.y + (b.y - a.y) * f + nz;
          const y = ya + (yb - ya) * f - Math.sin(Math.PI * f) * 1.2;
          pos.push(px, py, pz, x, y, z);
          px = x; py = y; pz = z;
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    const lines = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0x23231f, transparent: true, opacity: 0.7 }));
    lines.frustumCulled = false;
    return lines;
  }

  private buildPois() {
    const g = new THREE.Group();
    const pumpMat = new THREE.MeshLambertMaterial({ color: 0x3f5a4e });
    const stoneMat = new THREE.MeshLambertMaterial({ color: 0x77736a });
    const fuelMat = new THREE.MeshLambertMaterial({ color: 0xa03a2a });
    for (const p of this.sim.world.pois) {
      const y = this.terrain.heightAt(p.x, p.y);
      let m: THREE.Mesh;
      if (p.kind === 'waterPump') {
        m = new THREE.Mesh(new THREE.BoxGeometry(0.4, 1.3, 0.4).translate(0, 0.65, 0), pumpMat);
        const handle = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.08, 0.08).translate(0.4, 1.2, 0), pumpMat);
        m.add(handle);
      } else if (p.kind === 'well') {
        m = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, 0.8, 10, 1, true).translate(0, 0.4, 0), stoneMat);
        (m.material as THREE.Material).side = THREE.DoubleSide;
        const roof = new THREE.Mesh(new THREE.ConeGeometry(1.2, 0.8, 4).translate(0, 2.2, 0), new THREE.MeshLambertMaterial({ color: 0x5e4c38 }));
        m.add(roof);
      } else {
        m = new THREE.Mesh(new THREE.BoxGeometry(0.7, 1.6, 0.5).translate(0, 0.8, 0), fuelMat);
      }
      m.position.set(p.x, y, p.y);
      m.castShadow = true;
      g.add(m);
    }
    return g;
  }

  private actorFor(s: Survivor): Actor {
    let a = this.actors.get(s.id);
    if (a) return a;
    const fig = new Figure();
    fig.root.scale.setScalar(1.15);
    this.scene.add(fig.root);
    a = { fig, phase: s.id };
    this.actors.set(s.id, a);
    return a;
  }

  private zFigures: { fig: Figure; phase: number }[] = [];
  private wolfFigs: { fig: WolfFigure; phase: number; yaw: number }[] = [];

  /** Sun / moon, sky colour, fog and exposure from the clock and the weather. */
  private updateLighting(dt: number) {
    const sim = this.sim;
    const h = hourOf(sim.gameTime);
    const wx = sim.weather;
    // daytime path: rises in the east at 04:00, south at 13:00, sets in the west at 22:00
    const dayT = (h - 4) / 18;
    const isDay = dayT >= 0 && dayT <= 1;
    const az = Math.PI * clamp(dayT, 0, 1);
    const el = Math.sin(Math.PI * clamp(dayT, 0, 1)) * THREE.MathUtils.degToRad(58);
    const nightT = ((h + 24 - 22) % 24) / 6; // 0..1 across 22:00 -> 04:00
    const moonAz = Math.PI * clamp(nightT, 0, 1);
    const moonEl = Math.sin(Math.PI * clamp(nightT, 0, 1)) * THREE.MathUtils.degToRad(45) + 0.1;
    const cloud = wx.cloud;
    const dark = sim.dark;
    const moon = moonLight(sim.gameTime);

    let dir: THREE.Vector3, intensity: number, color: THREE.Color;
    if (isDay && dark < 0.85) {
      const e = Math.max(el, 0.03);
      dir = new THREE.Vector3(Math.cos(az) * Math.cos(e), Math.sin(e), Math.sin(az) * Math.cos(e));
      const low = 1 - smoothstep(0.05, 0.45, e);
      color = new THREE.Color(1, 0.97 - low * 0.25, 0.9 - low * 0.45);
      intensity = (2.3 - low * 1.2) * (1 - cloud * 0.72) * (1 - dark);
    } else {
      dir = new THREE.Vector3(-Math.cos(moonAz) * Math.cos(moonEl), Math.sin(moonEl), -Math.sin(moonAz) * Math.cos(moonEl) + 0.3).normalize();
      color = new THREE.Color(0.55, 0.65, 0.9);
      intensity = (0.35 + moon * 0.55) * (1 - cloud * 0.6);
    }
    const tgt = this.rig.target;
    this.sun.position.set(tgt.x + dir.x * 3000, (this.terrain.heightAt(tgt.x, tgt.z)) + dir.y * 3000, tgt.z + dir.z * 3000);
    this.sun.target.position.set(tgt.x, this.terrain.heightAt(tgt.x, tgt.z), tgt.z);
    this.sun.color.copy(color);
    this.sun.intensity = intensity;
    this.sun.castShadow = intensity > 0.05;

    // shadow box sized to what's on screen
    const ext = clamp(this.rig.dist * 0.75, 60, 1800);
    const sc = this.sun.shadow.camera;
    if (sc.right !== ext) {
      sc.left = -ext; sc.right = ext; sc.top = ext; sc.bottom = -ext;
      sc.near = 100; sc.far = 6500;
      sc.updateProjectionMatrix();
    }
    this.sun.shadow.normalBias = clamp(ext / 400, 0.3, 4);

    // sky / ambient
    const dayAmt = 1 - dark;
    const skyDay = new THREE.Color(0.75, 0.82, 0.88).lerp(new THREE.Color(0.62, 0.65, 0.68), cloud);
    const skyNight = new THREE.Color(0.2, 0.26, 0.42);
    const sky = skyNight.clone().lerp(skyDay, dayAmt);
    this.hemi.color.copy(sky);
    this.hemi.groundColor.set(0x4a4a32).multiplyScalar(0.3 + dayAmt * 0.7);
    this.hemi.intensity = (0.95 - dayAmt * 0.5 + dayAmt * cloud * 0.9) * (1 + this.flash * 4);
    this.renderer.toneMappingExposure = 1 + (1 - dayAmt) * 0.9;
    this.flash = Math.max(0, wx.lightning > 0.6 ? 1 : this.flash - dt * 4);

    // fog: distance haze always, thick when foggy, darker at night
    const fogCol = new THREE.Color(0.7, 0.74, 0.76).lerp(new THREE.Color(0.6, 0.62, 0.64), cloud).multiplyScalar(0.12 + dayAmt * 0.88);
    if (dayAmt < 0.5) fogCol.lerp(new THREE.Color(0.06, 0.08, 0.13), 1 - dayAmt * 2);
    const fog = this.scene.fog as THREE.Fog;
    fog.color.copy(fogCol);
    const d = this.rig.dist;
    const thick = wx.fog * 0.85 + wx.rain * 0.25;
    // haze grows with distance from the camera, but a top-down view of the whole map stays readable
    const look = Math.sin(this.rig.pitch);
    fog.near = d * (1.3 + look * 0.8 - thick * 1.1) + 40;
    fog.far = d * (6 + look * 4 - thick * 7.5) + 600;
    this.renderer.setClearColor(fogCol);
    (this.sea.material as THREE.MeshStandardMaterial).color.setRGB(0.17, 0.29, 0.35).multiplyScalar(0.3 + dayAmt * 0.7);
  }

  update(dt: number, selected: number) {
    const sim = this.sim;
    this.rig.apply();
    // keep depth precision where the camera is looking: a fixed 3 m near plane made the sea, the coast
    // and the railway flicker through each other when zoomed out
    const nearP = clamp(this.rig.dist * 0.02, 0.5, 450), farP = this.rig.dist * 4 + 30000;
    if (Math.abs(this.camera.near - nearP) > nearP * 0.1 || this.camera.far !== farP) {
      this.camera.near = nearP;
      this.camera.far = farP;
      this.camera.updateProjectionMatrix();
    }
    // cut a hole in the canopy around the followed survivor when zoomed in
    const fs = selected >= 0 ? sim.survivors[selected] : null;
    if (fs?.alive && this.rig.dist < 400) {
      this.trees.cut.focus.value.set(fs.x, this.terrain.heightAt(fs.x, fs.y), fs.y);
      this.trees.cut.radius.value = 9 + this.rig.dist * 0.06;
    } else if (this.rig.dist < 160) {
      const t0 = this.rig.target;
      this.trees.cut.focus.value.set(t0.x, this.terrain.heightAt(t0.x, t0.z), t0.z);
      this.trees.cut.radius.value = 7 + this.rig.dist * 0.08;
    } else this.trees.cut.radius.value = 0;
    this.updateLighting(dt);

    // terrain detail fades out when far away
    this.terrain.uniforms.detailFade.value = 1 - smoothstep(400, 2000, this.rig.dist);
    this.terrain.update(this.rig.target.x, this.rig.target.z, this.rig.dist);
    this.buildingGroup.visible = this.rig.dist < 4500;
    this.roadGroup.visible = this.rig.dist < 5500;

    // trees around the view centre
    const t = this.rig.target;
    const r = this.rig.dist < 1500 ? clamp(this.rig.dist * 0.95, 180, 720) : 0;
    this.trees.update(t.x, t.z, r, 2);

    // survivors
    const near = this.rig.dist < 900;
    this.clock += dt;
    const lit: Survivor[] = [];
    const GAIT = { still: 0, crouch: 1, walk: 1, jog: 2, sprint: 3 } as const;
    for (const s of sim.survivors) {
      const a = this.actorFor(s);
      const r = a.fig.root;
      const close = near && Math.hypot(s.x - this.rig.target.x, s.y - this.rig.target.z) < this.rig.dist * 1.6 + 80;
      r.visible = s.alive && close && s.inCar < 0;
      if (!s.alive || !close) { if (s.light) lit.push(s); continue; }
      const y = this.terrain.heightAt(s.x, s.y);
      r.position.set(s.x, y, s.y);
      // turn smoothly towards the direction of travel instead of snapping
      a.yaw = turnToward(a.yaw ?? s.heading, s.heading, dt * 8 * Math.max(1, sim.speed));
      r.rotation.y = -a.yaw;
      const crouch = s.pace === 'crouch' || s.goal?.kind === 'hide' || (!!s.goal?.arrived && (s.goal.kind === 'overwatch' || s.goal.kind === 'ambush'));
      const sleeping = s.busyLabel === 'Sleeping' && sim.now < s.busyUntil;
      const fighting = s.goal?.kind === 'fight' && s.pace === 'still';
      const gait = s.convo || (sim.now < s.busyUntil) ? 0 : GAIT[s.pace];
      a.phase += dt * Math.min(s.speed, 7) * 2.1 * sim.speed;
      const invKey = s.inv.length + ':' + (s.inv[s.inv.length - 1]?.id ?? '');
      if (a.invKey !== invKey) { a.invKey = invKey; a.fig.dress(lookFor(s.id, s.inv)); }
      a.fig.pose({ gait, phase: a.phase, crouch, aim: fighting, sleep: sleeping, zombie: false, dead: false });
      if (s.light) lit.push(s);
    }
    // the infected nearest the camera get full animated figures; the rest stay simple
    // wolves always get full figures when on screen
    const wolves = near ? sim.horde.zombies.filter((z) => z.kind === 'wolf' && (z.state !== 'dead' || sim.now - z.deadAt < 90000)
      && Math.hypot(z.x - this.rig.target.x, z.y - this.rig.target.z) < this.rig.dist * 1.6 + 80).slice(0, 20) : [];
    while (this.wolfFigs.length < wolves.length) {
      const fig = new WolfFigure();
      fig.root.scale.setScalar(1.1);
      this.scene.add(fig.root);
      this.wolfFigs.push({ fig, phase: this.wolfFigs.length, yaw: 0 });
    }
    this.wolfFigs.forEach((wf, k) => {
      const z = wolves[k];
      wf.fig.root.visible = !!z;
      if (!z) return;
      const dead = z.state === 'dead';
      wf.phase += dt * Math.max(z.speed, 0.3) * 2.6 * sim.speed;
      wf.yaw = turnToward(wf.yaw, z.heading, dt * 10 * Math.max(1, sim.speed));
      wf.fig.root.position.set(z.x, this.terrain.heightAt(z.x, z.y), z.y);
      wf.fig.root.rotation.y = -wf.yaw;
      wf.fig.pose(dead ? 0 : z.state === 'chase' ? 3 : z.speed > 0.1 ? 1 : 0, wf.phase, dead);
    });
    const closeZ = near && this.rig.dist < 450 ? sim.horde.zombies
      .filter((z) => z.kind !== 'wolf' && (z.state !== 'dead' || sim.now - z.deadAt < 90000) && Math.hypot(z.x - this.rig.target.x, z.y - this.rig.target.z) < this.rig.dist * 0.9 + 40)
      .sort((p, q) => Math.hypot(p.x - this.rig.target.x, p.y - this.rig.target.z) - Math.hypot(q.x - this.rig.target.x, q.y - this.rig.target.z))
      .slice(0, 40) : [];
    while (this.zFigures.length < closeZ.length) {
      const fig = new Figure();
      fig.root.scale.setScalar(1.15);
      this.scene.add(fig.root);
      this.zFigures.push({ fig, phase: this.zFigures.length });
    }
    this.zFigures.forEach((zf, k) => {
      const z = closeZ[k];
      zf.fig.root.visible = !!z;
      if (!z) return;
      const dead = z.state === 'dead';
      zf.phase += dt * Math.max(z.speed, 0.2) * 2.3 * sim.speed;
      zf.fig.root.position.set(z.x, this.terrain.heightAt(z.x, z.y), z.y);
      zf.fig.root.rotation.y = -z.heading;
      if ((zf as any).zid !== z.id) { (zf as any).zid = z.id; zf.fig.dress(lookFor(z.id, [], true, z.style)); }
      const gait = dead ? 0 : z.state === 'chase' ? 3 : z.state === 'alert' || z.state === 'search' ? 1.6 : z.state === 'wander' ? 1 : 0;
      zf.fig.pose({ gait, phase: zf.phase, crouch: false, aim: false, sleep: false, zombie: !dead, dead });
    });
    this.fx.skip = new Set([...closeZ.map((z) => z.id), ...sim.horde.zombies.filter((z) => z.kind === 'wolf').map((z) => z.id)]);
    this.fx.update(near, this.clock);
    for (const [id, a] of this.actors) if (!sim.survivors[id]) { this.scene.remove(a.fig.root); this.actors.delete(id); }

    this.vehicles.update(this.rig.dist < 2500);

    // bodies
    const seen = new Set<number>();
    for (const b of sim.bodies) {
      seen.add(b.id);
      let m = this.bodies.get(b.id);
      if (!m) {
        m = new THREE.Mesh(new THREE.CapsuleGeometry(0.24, 1.1, 3, 8), new THREE.MeshLambertMaterial({ color: 0x4a3a30 }));
        m.rotation.z = Math.PI / 2;
        m.rotation.y = b.id;
        m.castShadow = true;
        m.position.set(b.x, this.terrain.heightAt(b.x, b.y) + 0.25, b.y);
        this.scene.add(m);
        this.bodies.set(b.id, m);
      }
      m.visible = near;
    }
    for (const [id, m] of this.bodies) if (!seen.has(id)) { this.scene.remove(m); this.bodies.delete(id); }

    // flashlights: closest lit survivors get a real spotlight
    lit.sort((a, b) => Math.hypot(a.x - t.x, a.y - t.z) - Math.hypot(b.x - t.x, b.y - t.z));
    this.spots.forEach((sp, i) => {
      const s = lit[i];
      if (!s) { sp.intensity = 0; return; }
      const y = this.terrain.heightAt(s.x, s.y) + 1.4;
      sp.position.set(s.x, y, s.y);
      const tx = s.x + Math.cos(s.heading) * 14, tz = s.y + Math.sin(s.heading) * 14;
      sp.target.position.set(tx, this.terrain.heightAt(tx, tz), tz);
      sp.intensity = 60 * sim.dark;
    });
  }

  render() {
    this.renderer.render(this.scene, this.camera);
  }

  /** Screen point -> ground point (metres), or null. */
  pick(sx: number, sy: number) {
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2((sx / this.w) * 2 - 1, -(sy / this.h) * 2 + 1), this.camera);
    const hit = ray.intersectObjects(this.terrain.meshes, false)[0];
    return hit ? { x: hit.point.x, y: hit.point.z } : null;
  }

  /** World (map metres) -> screen pixels. */
  project(x: number, y: number, z: number) {
    const v = new THREE.Vector3(x, y, z).project(this.camera);
    return { x: (v.x + 1) / 2 * this.w, y: (1 - v.y) / 2 * this.h, behind: v.z > 1 };
  }

  groundAt(x: number, z: number) {
    return this.terrain.heightAt(x, z);
  }
}

export const MAP_EDGE = MAP_TILES * TILE;
