// 3D trees, instanced per species and streamed in 128 m chunks around the camera target.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { MAP_TILES, TILE } from '../config';
import { hash2 } from '../rng';
import { Ground, Tree, WorldData } from '../world/types';

const CH = 32; // tiles per tree chunk
const CHN = MAP_TILES / CH;

function colored(g: THREE.BufferGeometry, hex: string, jitter = 0.08, seed = 1) {
  const g2 = g.index ? g.toNonIndexed() : g;
  const n = g2.getAttribute('position').count;
  const col = new Float32Array(n * 3);
  const c = new THREE.Color(hex);
  for (let i = 0; i < n; i += 3) {
    const j = 1 + (hash2(i, seed, 3) - 0.5) * jitter * 2;
    for (let k = 0; k < 3; k++) {
      col[(i + k) * 3] = c.r * j; col[(i + k) * 3 + 1] = c.g * j; col[(i + k) * 3 + 2] = c.b * j;
    }
  }
  g2.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g2.deleteAttribute('uv');
  return g2;
}

function lumpy(g: THREE.BufferGeometry, amt: number, seed: number) {
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const k = 1 + (hash2(Math.round(x * 10), Math.round(y * 10 + z * 7), seed) - 0.5) * amt;
    p.setXYZ(i, x * k, y * k, z * k);
  }
  g.computeVertexNormals();
  return g;
}

function trunk(r: number, h: number, hex: string) {
  const g = new THREE.CylinderGeometry(r * 0.7, r, h, 5, 1, true);
  g.translate(0, h / 2, 0);
  return colored(g, hex, 0.05);
}

function makeSpecies(): Record<number, THREE.BufferGeometry> {
  const spruce = mergeGeometries([
    trunk(0.22, 3, '#4a3a2a'),
    colored(new THREE.ConeGeometry(2.4, 6, 7).translate(0, 5, 0), '#2e4630'),
    colored(new THREE.ConeGeometry(1.8, 5, 7).translate(0, 8, 0), '#34502f'),
    colored(new THREE.ConeGeometry(1.1, 3.6, 6).translate(0, 10.6, 0), '#3a5634'),
  ])!;
  const pine = mergeGeometries([
    trunk(0.24, 9.5, '#6a4a32'),
    colored(lumpy(new THREE.IcosahedronGeometry(2.6, 1), 0.35, 5).scale(1, 0.55, 1).translate(0, 10, 0), '#3d5733'),
    colored(lumpy(new THREE.IcosahedronGeometry(1.7, 0), 0.3, 6).scale(1, 0.6, 1).translate(1.2, 11.2, 0.4), '#45603a'),
  ])!;
  const birch = mergeGeometries([
    trunk(0.15, 7, '#d8d4c8'),
    colored(lumpy(new THREE.IcosahedronGeometry(2.1, 1), 0.4, 7).scale(0.9, 1.25, 0.9).translate(0, 8, 0), '#6f8848', 0.12),
    colored(lumpy(new THREE.IcosahedronGeometry(1.3, 0), 0.3, 8).translate(0.8, 10, -0.5), '#7d9450'),
  ])!;
  const oak = mergeGeometries([
    trunk(0.38, 4.5, '#4f3d2b'),
    colored(lumpy(new THREE.IcosahedronGeometry(3.2, 1), 0.35, 9).scale(1, 0.75, 1).translate(0, 7, 0), '#4b6630', 0.12),
    colored(lumpy(new THREE.IcosahedronGeometry(2.2, 0), 0.3, 10).translate(1.8, 7.8, 1), '#557236'),
  ])!;
  const bush = colored(lumpy(new THREE.IcosahedronGeometry(1.3, 1), 0.45, 11).scale(1, 0.65, 1).translate(0, 0.6, 0), '#4c6034', 0.15);
  return { [Tree.Spruce]: spruce, [Tree.Pine]: pine, [Tree.Birch]: birch, [Tree.Oak]: oak, [Tree.Bush]: bush };
}

interface TreeChunk { group: THREE.Group; inScene: boolean; lastUsed: number }

export class Trees {
  group = new THREE.Group();
  private geos = makeSpecies();
  private mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  /** canopy cut-away around the followed survivor so you can see them under the trees */
  cut = { focus: { value: new THREE.Vector3(-1e5, 0, -1e5) }, radius: { value: 0 } };
  private chunks = new Map<number, TreeChunk>();
  private frame = 0;
  shadows = true;

  constructor(private w: WorldData, private heightAt: (x: number, z: number) => number) {
    const cut = this.cut;
    this.mat.onBeforeCompile = (sh) => {
      sh.uniforms.cutFocus = cut.focus;
      sh.uniforms.cutRadius = cut.radius;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vCutPos;')
        .replace('#include <project_vertex>', `#include <project_vertex>
          vec4 cutWp = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            cutWp = instanceMatrix * cutWp;
          #endif
          vCutPos = (modelMatrix * cutWp).xyz;`);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vCutPos; uniform vec3 cutFocus; uniform float cutRadius;')
        .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
          if (cutRadius > 0.0) {
            // clear a tunnel along the line of sight from the camera to the followed survivor
            vec3 ca = cutFocus + vec3(0.0, 1.0, 0.0);
            vec3 cb = cameraPosition - ca;
            float ct = clamp(dot(vCutPos - ca, cb) / dot(cb, cb), 0.0, 1.0);
            float cd = length(vCutPos - (ca + ct * cb));
            if (cd < cutRadius && vCutPos.y > cutFocus.y + 1.8) discard;
          }`);
    };
  }

  private build(cx: number, cy: number): THREE.Group {
    const w = this.w;
    const lists: Record<number, THREE.Matrix4[]> = { 1: [], 2: [], 3: [], 4: [], 5: [] };
    const cols: Record<number, THREE.Color[]> = { 1: [], 2: [], 3: [], 4: [], 5: [] };
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), p = new THREE.Vector3();
    const yAxis = new THREE.Vector3(0, 1, 0);
    for (let ty = cy * CH; ty < (cy + 1) * CH; ty++) for (let tx = cx * CH; tx < (cx + 1) * CH; tx++) {
      const i = ty * MAP_TILES + tx;
      const t = w.tree[i];
      if (!t) continue;
      const forest = w.ground[i] === Ground.Forest;
      const count = forest ? (hash2(tx, ty, 21) > 0.85 ? 1 : 2) : 1;
      for (let n = 0; n < count; n++) {
        const sx = tx * 7 + n * 131, sy = ty * 5 + n * 71;
        // forest tiles hold two trees, mostly the tile's species with some mixing
        const species = n && forest && hash2(sx, sy, 19) < 0.25 ? (t === Tree.Spruce ? Tree.Birch : t === Tree.Birch ? Tree.Spruce : t) : t;
        const half = count === 2 ? 0.5 : 1;
        const ox = count === 2 ? (n ? 0.5 : 0) : 0;
        const x = (tx + ox + (0.1 + hash2(sx, sy, 11) * 0.8) * half) * TILE, z = (ty + 0.1 + hash2(sx, sy, 12) * 0.8) * TILE;
        const s = species === Tree.Bush ? 0.7 + hash2(sx, sy, 13) * 0.8 : 0.85 + hash2(sx, sy, 13) * 0.6;
        const tall = species === Tree.Spruce ? 1.1 + hash2(sx, sy, 14) * 0.6 : 1;
        p.set(x, this.heightAt(x, z) - 0.2, z);
        q.setFromAxisAngle(yAxis, hash2(sx, sy, 15) * Math.PI * 2);
        sc.set(s, s * tall, s);
        m.compose(p, q, sc);
        lists[species].push(m.clone());
        const v = 0.82 + hash2(sx, sy, 16) * 0.36;
        const autumn = species === Tree.Birch && hash2(sx, sy, 17) < 0.12;
        cols[species].push(autumn ? new THREE.Color(1.25 * v, 1.05 * v, 0.55 * v) : new THREE.Color(v, v * (0.95 + hash2(sx, sy, 18) * 0.1), v));
      }
    }
    const g = new THREE.Group();
    for (const k of Object.keys(lists)) {
      const list = lists[+k];
      if (!list.length) continue;
      const im = new THREE.InstancedMesh(this.geos[+k], this.mat, list.length);
      list.forEach((mm, j) => { im.setMatrixAt(j, mm); im.setColorAt(j, cols[+k][j]); });
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      im.castShadow = this.shadows;
      im.receiveShadow = true;
      im.computeBoundingSphere();
      g.add(im);
    }
    return g;
  }

  /** Show chunks within `radius` metres of (x, z); build at most `budget` new ones. */
  update(x: number, z: number, radius: number, budget = 2) {
    this.frame++;
    const want = new Set<number>();
    if (radius > 0) {
      const c0x = Math.max(0, Math.floor((x - radius) / (CH * TILE))), c1x = Math.min(CHN - 1, Math.floor((x + radius) / (CH * TILE)));
      const c0y = Math.max(0, Math.floor((z - radius) / (CH * TILE))), c1y = Math.min(CHN - 1, Math.floor((z + radius) / (CH * TILE)));
      const list: [number, number, number][] = [];
      for (let cy = c0y; cy <= c1y; cy++) for (let cx = c0x; cx <= c1x; cx++) {
        const d = Math.hypot((cx + 0.5) * CH * TILE - x, (cy + 0.5) * CH * TILE - z);
        if (d < radius + CH * TILE * 0.7) list.push([cx, cy, d]);
      }
      list.sort((a, b) => a[2] - b[2]);
      for (const [cx, cy] of list) {
        const key = cy * 1000 + cx;
        let ch = this.chunks.get(key);
        if (!ch) {
          if (budget <= 0) continue;
          budget--;
          ch = { group: this.build(cx, cy), inScene: false, lastUsed: this.frame };
          this.chunks.set(key, ch);
        }
        want.add(key);
      }
    }
    for (const [key, ch] of this.chunks) {
      const on = want.has(key);
      if (on) ch.lastUsed = this.frame;
      if (on && !ch.inScene) { this.group.add(ch.group); ch.inScene = true; }
      if (!on && ch.inScene) { this.group.remove(ch.group); ch.inScene = false; }
    }
    // evict long-unused chunks
    if (this.chunks.size > 160) {
      for (const [key, ch] of this.chunks) {
        if (!ch.inScene && this.frame - ch.lastUsed > 600) {
          ch.group.children.forEach((o) => (o as THREE.InstancedMesh).dispose());
          this.chunks.delete(key);
        }
      }
    }
  }
}
