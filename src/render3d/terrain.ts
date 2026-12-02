// Terrain: a height grid (8 m spacing) split into chunks for frustum culling, textured with the
// baked aerial ground texture, real lighting and shadows, plus shader overlays for loot zones.

import * as THREE from 'three';
import { MAP_METERS, MAP_TILES, ZONE_GRID } from '../config';
import { ZONES, zoneAt } from '../loot/zones';
import { clamp } from '../rng';
import { WorldData } from '../world/types';
import { buildGroundTexture } from './groundTexture';
import { groundDetail } from './textures';

export const GRID_STEP = 8;
const G = MAP_METERS / GRID_STEP + 1; // vertices per side
const CHUNKS = 8;

export class Terrain {
  grid: Float32Array;
  group = new THREE.Group();
  meshes: THREE.Mesh[] = [];
  material: THREE.MeshStandardMaterial;
  uniforms = {
    detailMap: { value: null as THREE.Texture | null },
    zoneMap: { value: null as THREE.Texture | null },
    tierMap: { value: null as THREE.Texture | null },
    zoneMix: { value: 0 },
    tierMix: { value: 0 },
    gridMix: { value: 0 },
    detailFade: { value: 1 },
  };
  zoneTex: THREE.DataTexture;

  constructor(private w: WorldData, texSize: number, tierFn: (tx: number, ty: number) => number) {
    // height grid: average 2x2 tiles per vertex, shallow sea floor clamped
    this.grid = new Float32Array(G * G);
    const N = MAP_TILES;
    for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) {
      let s = 0, n = 0;
      for (let oy = -1; oy <= 0; oy++) for (let ox = -1; ox <= 0; ox++) {
        const tx = clamp(i * 2 + ox, 0, N - 1), ty = clamp(j * 2 + oy, 0, N - 1);
        s += w.height[ty * N + tx]; n++;
      }
      this.grid[j * G + i] = Math.max(s / n, -12);
    }

    const { albedo, rough } = buildGroundTexture(w, texSize);
    const map = new THREE.CanvasTexture(albedo);
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 8;
    map.generateMipmaps = true;
    map.minFilter = THREE.LinearMipmapLinearFilter;
    const roughMap = new THREE.CanvasTexture(rough);
    this.uniforms.detailMap.value = groundDetail();

    this.zoneTex = new THREE.DataTexture(new Uint8Array(ZONE_GRID * ZONE_GRID * 4), ZONE_GRID, ZONE_GRID);
    this.zoneTex.magFilter = THREE.LinearFilter;
    this.zoneTex.minFilter = THREE.LinearFilter;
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

    this.material = new THREE.MeshStandardMaterial({ map, roughnessMap: roughMap, roughness: 1, metalness: 0 });
    const u = this.uniforms;
    this.material.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, u);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>
          uniform sampler2D detailMap; uniform sampler2D zoneMap; uniform sampler2D tierMap;
          uniform float zoneMix; uniform float tierMix; uniform float gridMix; uniform float detailFade;`)
        .replace('#include <map_fragment>', `#include <map_fragment>
          {
            vec2 wuv = vMapUv * ${(MAP_METERS / 9).toFixed(1)};
            float d1 = texture2D(detailMap, wuv).r;
            float d2 = texture2D(detailMap, wuv * 0.23 + 0.37).r;
            diffuseColor.rgb *= mix(1.0, (d1 * 0.55 + d2 * 0.45) * 1.9 - 0.0, 0.5 * detailFade);
            vec2 zuv = vec2(vMapUv.x, 1.0 - vMapUv.y);
            if (zoneMix > 0.0) diffuseColor.rgb = mix(diffuseColor.rgb, texture2D(zoneMap, zuv).rgb, zoneMix);
            if (tierMix > 0.0) diffuseColor.rgb = mix(diffuseColor.rgb, texture2D(tierMap, zuv).rgb, tierMix);
            if (gridMix > 0.0) {
              vec2 g = abs(fract(zuv * ${ZONE_GRID.toFixed(1)}) - 0.5);
              float line = step(0.47, max(g.x, g.y));
              diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.0), line * gridMix);
            }
          }`);
    };

    const per = (G - 1) / CHUNKS;
    for (let cy = 0; cy < CHUNKS; cy++) for (let cx = 0; cx < CHUNKS; cx++) {
      const geo = this.chunkGeometry(cx * per, cy * per, per);
      const m = new THREE.Mesh(geo, this.material);
      m.receiveShadow = true;
      m.castShadow = true;
      this.meshes.push(m);
      this.group.add(m);
    }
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

  private chunkGeometry(i0: number, j0: number, per: number) {
    const n = per + 1;
    const pos = new Float32Array(n * n * 3);
    const nor = new Float32Array(n * n * 3);
    const uv = new Float32Array(n * n * 2);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const gi = i0 + i, gj = j0 + j;
      const k = j * n + i;
      const x = gi * GRID_STEP, z = gj * GRID_STEP;
      pos[k * 3] = x; pos[k * 3 + 1] = this.gh(gi, gj); pos[k * 3 + 2] = z;
      const dx = (this.gh(gi + 1, gj) - this.gh(gi - 1, gj)) / (2 * GRID_STEP);
      const dz = (this.gh(gi, gj + 1) - this.gh(gi, gj - 1)) / (2 * GRID_STEP);
      const l = Math.hypot(dx, 1, dz);
      nor[k * 3] = -dx / l; nor[k * 3 + 1] = 1 / l; nor[k * 3 + 2] = -dz / l;
      uv[k * 2] = x / MAP_METERS; uv[k * 2 + 1] = 1 - z / MAP_METERS;
    }
    const idx: number[] = [];
    for (let j = 0; j < per; j++) for (let i = 0; i < per; i++) {
      const a = j * n + i, b = a + 1, c = a + n, d = c + 1;
      idx.push(a, c, b, b, c, d);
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

  /** Terrain surface height at a map position (metres), matching the rendered mesh. */
  heightAt(x: number, z: number) {
    const fx = clamp(x / GRID_STEP, 0, G - 1.001), fz = clamp(z / GRID_STEP, 0, G - 1.001);
    const i = Math.floor(fx), j = Math.floor(fz);
    const tx = fx - i, tz = fz - j;
    const a = this.gh(i, j), b = this.gh(i + 1, j), c = this.gh(i, j + 1), d = this.gh(i + 1, j + 1);
    // match the triangle split used by the mesh (a,c,b) / (b,c,d)
    if (tx + tz <= 1) return a + (b - a) * tx + (c - a) * tz;
    return d + (c - d) * (1 - tx) + (b - d) * (1 - tz);
  }
}
