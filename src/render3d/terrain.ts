// Terrain for the full 20 km map.
// - A light "far" mesh (64 m grid) covers everything, textured with a whole-map aerial texture.
// - Around the camera target, "near" tiles (640 m, 8 m grid) are streamed in with their own sharp
//   ~1 m/px textures. The far mesh hides itself under loaded near tiles via a mask texture.
// - Loot-zone / tier / paint-grid overlays and fine ground detail are injected into both shaders.

import * as THREE from 'three';
import { MAP_METERS, MAP_TILES, TILE, ZONE_GRID } from '../config';
import { ZONES, zoneAt } from '../loot/zones';
import { clamp } from '../rng';
import { WorldData } from '../world/types';
import { buildGroundTexture } from './groundTexture';
import { groundDetail } from './textures';

const G = MAP_TILES + 1; // height vertices per side (tile corners)
export const NEAR_M = 640;
const NEAR_N = MAP_METERS / NEAR_M; // 32
const NEAR_PX = 640;
const FAR_STEP = 8; // in tiles (64 m)

interface NearTile { mesh: THREE.Mesh; tex: THREE.CanvasTexture; lastUsed: number }

export class Terrain {
  grid: Float32Array;
  group = new THREE.Group();
  far: THREE.Mesh;
  meshes: THREE.Mesh[] = [];
  uniforms = {
    detailMap: { value: null as THREE.Texture | null },
    zoneMap: { value: null as THREE.Texture | null },
    tierMap: { value: null as THREE.Texture | null },
    nearMask: { value: null as THREE.Texture | null },
    zoneMix: { value: 0 },
    tierMix: { value: 0 },
    gridMix: { value: 0 },
    detailFade: { value: 1 },
  };
  zoneTex: THREE.DataTexture;
  private maskTex: THREE.DataTexture;
  private near = new Map<number, NearTile>();
  private frame = 0;
  private farMaterial: THREE.MeshStandardMaterial;
  maxNear = 16;

  constructor(private w: WorldData, farSize: number, tierFn: (tx: number, ty: number) => number) {
    const N = MAP_TILES;
    this.grid = new Float32Array(G * G);
    for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) {
      let s = 0;
      for (let oy = -1; oy <= 0; oy++) for (let ox = -1; ox <= 0; ox++) s += w.height[clamp(j + oy, 0, N - 1) * N + clamp(i + ox, 0, N - 1)];
      this.grid[j * G + i] = Math.max(s / 4, -14);
    }
    this.uniforms.detailMap.value = groundDetail();
    this.zoneTex = new THREE.DataTexture(new Uint8Array(ZONE_GRID * ZONE_GRID * 4), ZONE_GRID, ZONE_GRID);
    this.zoneTex.magFilter = this.zoneTex.minFilter = THREE.LinearFilter;
    this.refreshZones();
    this.uniforms.zoneMap.value = this.zoneTex;
    const tier = new Uint8Array(ZONE_GRID * ZONE_GRID * 4);
    const cell = MAP_TILES / ZONE_GRID;
    for (let y = 0; y < ZONE_GRID; y++) for (let x = 0; x < ZONE_GRID; x++) {
      const t = (tierFn((x + 0.5) * cell, (y + 0.5) * cell) - 0.6) / 1.2;
      const k = (y * ZONE_GRID + x) * 4;
      tier[k] = 255 * clamp(t * 2, 0, 1);
      tier[k + 1] = 255 * clamp(t < 0.5 ? 0.4 + t * 1.2 : 1.6 - t * 1.4, 0, 1);
      tier[k + 2] = 255 * clamp(1 - t * 2, 0, 1);
      tier[k + 3] = 255;
    }
    const tierTex = new THREE.DataTexture(tier, ZONE_GRID, ZONE_GRID);
    tierTex.magFilter = tierTex.minFilter = THREE.LinearFilter;
    tierTex.needsUpdate = true;
    this.uniforms.tierMap.value = tierTex;
    this.maskTex = new THREE.DataTexture(new Uint8Array(NEAR_N * NEAR_N * 4), NEAR_N, NEAR_N);
    this.maskTex.magFilter = this.maskTex.minFilter = THREE.NearestFilter;
    this.maskTex.needsUpdate = true;
    this.uniforms.nearMask.value = this.maskTex;

    // far mesh + whole-map texture
    const farTex = new THREE.CanvasTexture(buildGroundTexture(w, farSize, 0, 0, MAP_METERS, true));
    farTex.colorSpace = THREE.SRGBColorSpace;
    farTex.anisotropy = 8;
    this.farMaterial = this.material(farTex, true);
    this.far = new THREE.Mesh(this.geometry(0, 0, MAP_TILES, FAR_STEP, false), this.farMaterial);
    this.far.receiveShadow = true;
    this.far.frustumCulled = false;
    this.group.add(this.far);
    this.meshes.push(this.far);
  }

  private material(map: THREE.Texture, isFar: boolean) {
    const m = new THREE.MeshStandardMaterial({ map, roughness: 1, metalness: 0 });
    m.customProgramCacheKey = () => (isFar ? 'terrain-far' : 'terrain-near');
    const u = this.uniforms;
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, u);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vWorldXZ;')
        .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWorldXZ = (modelMatrix * vec4(transformed, 1.0)).xz;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>
          varying vec2 vWorldXZ;
          uniform sampler2D detailMap; uniform sampler2D zoneMap; uniform sampler2D tierMap; uniform sampler2D nearMask;
          uniform float zoneMix; uniform float tierMix; uniform float gridMix; uniform float detailFade;`)
        .replace('#include <map_fragment>', `#include <map_fragment>
          {
            vec2 muv = vWorldXZ / ${MAP_METERS.toFixed(1)};
            ${isFar ? 'if (texture2D(nearMask, muv).r > 0.5) discard;' : ''}
            vec2 wuv = vWorldXZ / 9.0;
            float d1 = texture2D(detailMap, wuv).r;
            float d2 = texture2D(detailMap, wuv * 0.23 + 0.37).r;
            diffuseColor.rgb *= mix(1.0, (d1 * 0.55 + d2 * 0.45) * 1.9, 0.5 * detailFade);
            if (zoneMix > 0.0) diffuseColor.rgb = mix(diffuseColor.rgb, texture2D(zoneMap, muv).rgb, zoneMix);
            if (tierMix > 0.0) diffuseColor.rgb = mix(diffuseColor.rgb, texture2D(tierMap, muv).rgb, tierMix);
            if (gridMix > 0.0) {
              vec2 g = abs(fract(muv * ${ZONE_GRID.toFixed(1)}) - 0.5);
              diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.0), step(0.47, max(g.x, g.y)) * gridMix);
            }
          }`);
    };
    return m;
  }

  refreshZones() {
    const d = this.zoneTex.image.data as unknown as Uint8Array;
    const z = this.w.zones;
    for (let i = 0; i < z.length; i++) {
      const c = ZONES[zoneAt(z[i])].color;
      d[i * 4] = c[0]; d[i * 4 + 1] = c[1]; d[i * 4 + 2] = c[2]; d[i * 4 + 3] = 255;
    }
    this.zoneTex.needsUpdate = true;
  }

  private gh(i: number, j: number) {
    return this.grid[clamp(j, 0, G - 1) * G + clamp(i, 0, G - 1)];
  }

  /** Grid patch from tile corner (i0,j0) spanning `span` tiles every `step` tiles. */
  private geometry(i0: number, j0: number, span: number, step: number, skirt: boolean) {
    const n = span / step + 1;
    const extra = skirt ? 4 * n : 0;
    const pos = new Float32Array((n * n + extra) * 3);
    const nor = new Float32Array((n * n + extra) * 3);
    const uv = new Float32Array((n * n + extra) * 2);
    const idx: number[] = [];
    const set = (k: number, gi: number, gj: number, drop: number) => {
      const x = gi * TILE, z = gj * TILE;
      pos[k * 3] = x; pos[k * 3 + 1] = this.gh(gi, gj) - drop; pos[k * 3 + 2] = z;
      const dx = (this.gh(gi + step, gj) - this.gh(gi - step, gj)) / (2 * step * TILE);
      const dz = (this.gh(gi, gj + step) - this.gh(gi, gj - step)) / (2 * step * TILE);
      const l = Math.hypot(dx, 1, dz);
      nor[k * 3] = -dx / l; nor[k * 3 + 1] = 1 / l; nor[k * 3 + 2] = -dz / l;
      uv[k * 2] = (gi - i0) / span; uv[k * 2 + 1] = 1 - (gj - j0) / span;
    };
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) set(j * n + i, i0 + i * step, j0 + j * step, 0);
    for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) {
      const a = j * n + i, b = a + 1, c = a + n, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
    if (skirt) {
      // vertical curtains round the edge hide cracks against the coarser far mesh
      let k = n * n;
      const edges: [number, number][][] = [[], [], [], []];
      for (let t = 0; t < n; t++) { edges[0].push([t, 0]); edges[1].push([n - 1, t]); edges[2].push([n - 1 - t, n - 1]); edges[3].push([0, n - 1 - t]); }
      for (const e of edges) {
        const start = k;
        for (const [i, j] of e) { set(k++, i0 + i * step, j0 + j * step, 25); }
        for (let t = 0; t < e.length - 1; t++) {
          const top0 = e[t][1] * n + e[t][0], top1 = e[t + 1][1] * n + e[t + 1][0];
          idx.push(top0, start + t, top1, top1, start + t, start + t + 1);
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }

  private buildNear(cx: number, cy: number): NearTile {
    const canvas = buildGroundTexture(this.w, NEAR_PX, cx * NEAR_M, cy * NEAR_M, NEAR_M, false);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    const span = NEAR_M / TILE;
    const mesh = new THREE.Mesh(this.geometry(cx * span, cy * span, span, 1, true), this.material(tex, false));
    mesh.receiveShadow = true;
    return { mesh, tex, lastUsed: this.frame };
  }

  /** Stream sharp tiles around the camera target. Builds at most one per call. */
  update(x: number, z: number, viewDist: number) {
    this.frame++;
    const radius = clamp(viewDist * 0.9, 500, 1700);
    const want: [number, number, number][] = [];
    const c0x = Math.max(0, Math.floor((x - radius) / NEAR_M)), c1x = Math.min(NEAR_N - 1, Math.floor((x + radius) / NEAR_M));
    const c0y = Math.max(0, Math.floor((z - radius) / NEAR_M)), c1y = Math.min(NEAR_N - 1, Math.floor((z + radius) / NEAR_M));
    for (let cy = c0y; cy <= c1y; cy++) for (let cx = c0x; cx <= c1x; cx++) {
      const d = Math.hypot((cx + 0.5) * NEAR_M - x, (cy + 0.5) * NEAR_M - z);
      want.push([cx, cy, d]);
    }
    want.sort((a, b) => a[2] - b[2]);
    const keep = new Set<number>();
    let built = false;
    for (const [cx, cy] of want.slice(0, this.maxNear)) {
      const key = cy * NEAR_N + cx;
      let t = this.near.get(key);
      if (!t) {
        if (built) continue;
        t = this.buildNear(cx, cy);
        this.near.set(key, t);
        built = true;
      }
      t.lastUsed = this.frame;
      keep.add(key);
    }
    // show wanted tiles, drop the rest (keep a small cache)
    const mask = this.maskTex.image.data as unknown as Uint8Array;
    mask.fill(0);
    for (const [key, t] of this.near) {
      const on = keep.has(key);
      if (on && !t.mesh.parent) this.group.add(t.mesh);
      if (!on && t.mesh.parent) this.group.remove(t.mesh);
      if (on) mask[key * 4] = 255;
      if (!on && this.frame - t.lastUsed > 120 && this.near.size > this.maxNear + 4) {
        t.mesh.geometry.dispose();
        (t.mesh.material as THREE.Material).dispose();
        t.tex.dispose();
        this.near.delete(key);
      }
    }
    this.maskTex.needsUpdate = true;
    this.meshes = [this.far, ...[...this.near.values()].filter((t) => t.mesh.parent).map((t) => t.mesh)];
  }

  /** Terrain surface height at a map position (metres), matching the fine mesh. */
  heightAt(x: number, z: number) {
    const fx = clamp(x / TILE, 0, G - 1.001), fz = clamp(z / TILE, 0, G - 1.001);
    const i = Math.floor(fx), j = Math.floor(fz);
    const tx = fx - i, tz = fz - j;
    const a = this.gh(i, j), b = this.gh(i + 1, j), c = this.gh(i, j + 1), d = this.gh(i + 1, j + 1);
    if (tx + tz <= 1) return a + (b - a) * tx + (c - a) * tz;
    return d + (c - d) * (1 - tx) + (b - d) * (1 - tz);
  }
}
