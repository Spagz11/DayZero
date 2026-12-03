// The infected. Fast runners, like the survival games that inspired DayZero: they shamble around
// where they spawned, notice survivors by sight and sound, sprint after them, lose them when line
// of sight breaks, and are drawn to gunshots and noise.

import { MAP_METERS, TILE } from '../config';
import { Rng, clamp } from '../rng';
import { lineOfSight, tileIndexAt } from '../world/los';
import { Ground, WorldData } from '../world/types';
import type { Survivor } from './survivor';

export type ZState = 'idle' | 'wander' | 'alert' | 'chase' | 'search' | 'dead';

export interface Zombie {
  id: number;
  kind: 'infected' | 'wolf';
  x: number;
  y: number;
  heading: number;
  state: ZState;
  target: number; // survivor id when chasing
  tx: number;
  ty: number;
  health: number;
  homeX: number;
  homeY: number;
  /** 0 civilian, 1 soldier, 2 worker, 3 farmer */
  style: number;
  aware: Record<number, number>;
  nextThink: number;
  attackAt: number;
  stateUntil: number;
  lastSeenAt: number;
  deadAt: number;
  /** spawn cell (-1 for event spawns) */
  cell: number;
  /** distance to the nearest survivor (cached) for level-of-detail */
  near: number;
  speed: number;
}

export interface HordeHost {
  world: WorldData;
  survivors: Survivor[];
  now: number;
  dark: number;
  weather: { fog: number; rain: number; wind: number };
  rng: Rng;
  zombieHit(z: Zombie, s: Survivor): void;
}

const SPEED: Record<ZState, number> = { idle: 0, wander: 0.7, alert: 2.4, chase: 5.2, search: 1.8, dead: 0 };

interface Cell {
  spots: { x: number; y: number }[];
  /** infected wanted here at density 1 */
  want: number;
  style: number;
  /** real-ms timestamps of recent kills (they don't come straight back) */
  kills: number[];
  nextSpawn: number;
}

const CELL = 128;
const ACTIVE_R = 340; // cells this close to a survivor are populated
const SPAWN_MIN = 95; // never spawn closer than this to anyone
const DESPAWN_R = 560;
const RESPAWN_MS = 240000;
const DENSITY: Record<string, number> = {
  city: 0.11, town: 0.13, village: 0.17, industrial: 0.28, military: 0.45, airfield: 0.45, farm: 0.18,
  hunting: 0.25, castle: 0.5, radio: 0.6, wreck: 0.5,
};

export class Horde {
  zombies: Zombie[] = [];
  private cells = new Map<number, Cell>();
  private nextId = 1;
  private mult = 1;
  private nextPass = 0;

  constructor(private host: HordeHost, seed: number) {
    void seed;
    // infected only ever appear in man-made places: around buildings, in yards and compounds
    const w = host.world;
    for (const b of w.buildings) {
      if (b.type === 'radioMast' || b.type === 'busStop' || b.type === 'huntingStand') continue;
      const st = w.settlements[b.settlement];
      const kind = st?.kind ?? 'village';
      const key = Math.floor(b.y / CELL) * 1000 + Math.floor(b.x / CELL);
      let c = this.cells.get(key);
      if (!c) {
        const style = kind === 'military' || kind === 'airfield' || kind === 'radio' ? 1 : kind === 'industrial' || kind === 'wreck' ? 2 : kind === 'farm' ? 3 : 0;
        c = { spots: [], want: 0, style, kills: [], nextSpawn: 0 };
        this.cells.set(key, c);
      }
      c.want += DENSITY[kind] ?? 0.15;
      // a few spots round the outside of each building
      for (let k = 0; k < 2; k++) {
        const a = b.rot + (k ? Math.PI / 2 : 0) + (b.id % 2 ? Math.PI : 0);
        const off = (k ? b.w : b.d) / 2 + 3;
        const x = b.x + Math.cos(a) * off, y = b.y + Math.sin(a) * off;
        if (this.walkable(x, y)) c.spots.push({ x, y });
      }
    }
  }

  walkable(x: number, y: number) {
    if (x < 2 || y < 2 || x > MAP_METERS - 2 || y > MAP_METERS - 2) return false;
    const g = this.host.world.ground[tileIndexAt(x, y)];
    return g !== Ground.Sea && g !== Ground.Lake && g !== Ground.Rock && g !== Ground.River;
  }

  /** Set the density (admin slider). Existing infected stay; new ones follow the new density. */
  populate(mult: number) {
    this.mult = mult;
    if (mult <= 0) this.zombies = this.zombies.filter((z) => z.state === 'chase');
  }

  private make(x: number, y: number, style: number, cell: number): Zombie {
    const r = this.host.rng;
    return {
      id: this.nextId++, kind: 'infected', x, y, heading: r.range(0, Math.PI * 2),
      state: 'idle', target: -1, tx: x, ty: y, health: 60, homeX: x, homeY: y, style, cell,
      aware: {}, nextThink: r.range(0, 2000), attackAt: 0, stateUntil: 0, lastSeenAt: 0, deadAt: 0, near: 0, speed: 0, // near=0 until the first think so manage() doesn't despawn it
    };
  }

  /** Extra infected (e.g. soldiers around a helicopter crash). */
  spawnAt(x: number, y: number, n: number, style: number) {
    for (let k = 0; k < n; k++) this.zombies.push(this.make(x + this.host.rng.range(-20, 20), y + this.host.rng.range(-20, 20), style, -1));
  }

  /** Server wipe: everyone gone, every area back to full. */
  reset() {
    this.zombies = [];
    for (const c of this.cells.values()) { c.kills = []; c.nextSpawn = 0; }
  }

    /** Called when an infected is put down: its area stays a little quieter for a while. */
  killed(z: Zombie) {
    this.cells.get(z.cell)?.kills.push(this.host.now);
  }

  alive() {
    let n = 0;
    for (const z of this.zombies) if (z.state !== 'dead' && z.kind !== 'wolf') n++;
    return n;
  }

  /** A noise: infected within range come to look. */
  hear(x: number, y: number, radius: number) {
    const r = this.host.rng;
    for (const z of this.zombies) {
      if (z.state === 'dead' || z.state === 'chase') continue;
      const d = Math.hypot(z.x - x, z.y - y);
      if (d > radius) continue;
      z.state = 'alert';
      const err = d * 0.12;
      z.tx = x + r.range(-err, err);
      z.ty = y + r.range(-err, err);
      z.stateUntil = this.host.now + 40000;
    }
  }

  /** Spawn around survivors (out of their sight) and despawn where nobody is. */
  private manage() {
    const H = this.host;
    const now = H.now;
    const alive = H.survivors.filter((s) => s.alive);
    // despawn the forgotten, clear old bodies
    this.zombies = this.zombies.filter((z) => {
      if (z.state === 'dead') return now - z.deadAt < 90000;
      if (z.state === 'chase' || z.state === 'alert') return true;
      return z.near < DESPAWN_R;
    });
    this.spawnWolves(alive);
    if (this.mult <= 0 || this.zombies.length > 700) return;
    const count = new Map<number, number>();
    for (const z of this.zombies) if (z.state !== 'dead') count.set(z.cell, (count.get(z.cell) ?? 0) + 1);
    const seen = new Set<number>();
    for (const s of alive) {
      const c0x = Math.floor((s.x - ACTIVE_R) / CELL), c1x = Math.floor((s.x + ACTIVE_R) / CELL);
      const c0y = Math.floor((s.y - ACTIVE_R) / CELL), c1y = Math.floor((s.y + ACTIVE_R) / CELL);
      for (let cy = c0y; cy <= c1y; cy++) for (let cx = c0x; cx <= c1x; cx++) {
        const key = cy * 1000 + cx;
        if (seen.has(key)) continue;
        seen.add(key);
        const c = this.cells.get(key);
        if (!c || !c.spots.length || now < c.nextSpawn) continue;
        c.kills = c.kills.filter((t) => now - t < RESPAWN_MS);
        const want = Math.min(6, Math.round(c.want * 0.6 * this.mult));
        if ((count.get(key) ?? 0) + c.kills.length >= want) continue;
        const spot = c.spots[Math.floor(H.rng.next() * c.spots.length)];
        if (alive.some((o) => Math.hypot(o.x - spot.x, o.y - spot.y) < SPAWN_MIN)) continue;
        this.zombies.push(this.make(spot.x, spot.y, c.style === 0 && H.rng.chance(0.15) ? 3 : c.style, key));
        count.set(key, (count.get(key) ?? 0) + 1);
        c.nextSpawn = now + 1500;
      }
    }
  }

  /** Wolf packs live in the wild forests, more of them the further north-west and at night. */
  private spawnWolves(alive: Survivor[]) {
    const H = this.host;
    const wolves = this.zombies.filter((z) => z.kind === 'wolf' && z.state !== 'dead').length;
    if (wolves > 40) return;
    for (const s of alive) {
      const wild = clamp(1 - (s.x + s.y) / MAP_METERS, 0, 1);
      const p = 0.0009 * (0.15 + wild * wild * 3) * (1 + H.dark * 1.5);
      if (!H.rng.chance(p)) continue;
      if (this.zombies.some((z) => z.kind === 'wolf' && z.state !== 'dead' && Math.hypot(z.x - s.x, z.y - s.y) < 500)) continue;
      // den somewhere in the forest, out of sight
      for (let k = 0; k < 20; k++) {
        const a = H.rng.range(0, Math.PI * 2), d = H.rng.range(160, 260);
        const x = s.x + Math.cos(a) * d, y = s.y + Math.sin(a) * d;
        if (H.world.ground[tileIndexAt(x, y)] !== Ground.Forest || !this.walkable(x, y)) continue;
        if (this.cells.has(Math.floor(y / CELL) * 1000 + Math.floor(x / CELL))) continue; // not in villages
        const n = H.rng.int(3, 5);
        for (let j = 0; j < n; j++) {
          const w = this.make(x + H.rng.range(-8, 8), y + H.rng.range(-8, 8), 0, -1);
          w.kind = 'wolf';
          w.health = 40;
          this.zombies.push(w);
        }
        break;
      }
    }
  }

  update(dt: number) {
    const H = this.host;
    const now = H.now;
    if (now >= this.nextPass) {
      this.nextPass = now + 1000;
      this.manage();
    }
    for (const z of this.zombies) {
      if (z.state === 'dead') continue;
      if (now >= z.nextThink) {
        z.nextThink = now + 400 + H.rng.range(0, 150);
        z.near = 1e9;
        for (const s of H.survivors) if (s.alive) z.near = Math.min(z.near, Math.hypot(s.x - z.x, s.y - z.y));
        if (z.near > 380 && z.state !== 'alert') { z.state = 'idle'; continue; }
        this.think(z, 0.45);
      }
      if (z.near > 380 && z.state !== 'alert') continue;
      this.move(z, dt);
    }
  }

  private think(z: Zombie, dt: number) {
    const H = this.host;
    const r = H.rng;
    const wolf = z.kind === 'wolf';
    // wolves see better, and smell you even in the dark
    const range = (wolf ? 85 * (1 - H.dark) + 35 * H.dark : 55 * (1 - H.dark) + 16 * H.dark) * (1 - H.weather.fog * 0.6);
    const mask = 1 - H.weather.rain * 0.4 - H.weather.wind * 0.2;
    let bestS: Survivor | null = null, bestA = 0;
    for (const s of H.survivors) {
      if (!s.alive) continue;
      const d = Math.hypot(s.x - z.x, s.y - z.y);
      if (d > (wolf ? 120 : 90)) { delete z.aware[s.id]; continue; }
      let a = z.aware[s.id] ?? 0;
      let gain = 0;
      const lit = s.light && H.dark > 0.3;
      const rr = lit ? range + 45 : range;
      if (d < rr) {
        const ang = Math.atan2(s.y - z.y, s.x - z.x);
        let da = Math.abs(ang - z.heading) % (Math.PI * 2);
        if (da > Math.PI) da = Math.PI * 2 - da;
        if (da < 1.3 || d < 6 || z.state === 'chase') {
          const stance = s.pace === 'crouch' ? 0.45 : s.pace === 'still' ? 0.55 : s.pace === 'sprint' ? 1.3 : 1;
          const vis = lineOfSight(H.world, z.x, z.y, 1.6, s.x, s.y, s.pace === 'crouch' ? 0.9 : 1.6);
          if (vis > 0.15) gain = vis * stance * (1.6 - d / rr) * 2.2;
        }
      }
      const hearR = (s.pace === 'sprint' ? 32 : s.pace === 'jog' ? 18 : s.pace === 'walk' ? 6 : s.pace === 'crouch' ? 2 : 0) * mask;
      if (d < hearR) gain += 0.7;
      a = clamp(a + gain * dt - (gain ? 0 : 0.3 * dt), 0, 1.5);
      z.aware[s.id] = a;
      if (gain > 0 && z.state === 'chase' && z.target === s.id) z.lastSeenAt = H.now;
      if (a >= 1 && a > bestA) { bestA = a; bestS = s; }
      if (a > 0.35 && z.state !== 'chase' && gain > 0) { z.state = 'alert'; z.tx = s.x; z.ty = s.y; z.stateUntil = H.now + 15000; }
    }
    if (bestS && (z.state !== 'chase' || z.target !== bestS.id)) {
      if (z.state !== 'chase') z.lastSeenAt = H.now;
      z.state = 'chase';
      z.target = bestS.id;
      // a wolf on the hunt brings the pack with it
      if (wolf) for (const o of this.zombies) {
        if (o !== z && o.kind === 'wolf' && o.state !== 'dead' && o.state !== 'chase' && Math.hypot(o.x - z.x, o.y - z.y) < 80) {
          o.state = 'chase'; o.target = bestS.id; o.lastSeenAt = H.now;
        }
      }
    }
    // a badly hurt wolf slinks away
    if (wolf && z.health < 15 && z.state === 'chase') {
      const s = H.survivors[z.target];
      if (s) { z.state = 'search'; z.tx = z.x + (z.x - s.x) * 3; z.ty = z.y + (z.y - s.y) * 3; z.stateUntil = H.now + 20000; z.target = -1; }
    }
    switch (z.state) {
      case 'chase': {
        const s = H.survivors[z.target];
        if (!s?.alive || (H.now - z.lastSeenAt > 5000 && Math.hypot(s.x - z.x, s.y - z.y) > 14) || Math.hypot(s.x - z.x, s.y - z.y) > 80) {
          z.state = 'search';
          z.stateUntil = H.now + 15000;
          if (s) { z.tx = s.x + r.range(-8, 8); z.ty = s.y + r.range(-8, 8); }
          z.aware[z.target] = 0.4;
          z.target = -1;
        } else { z.tx = s.x; z.ty = s.y; }
        break;
      }
      case 'alert':
      case 'search':
        if (H.now > z.stateUntil || Math.hypot(z.tx - z.x, z.ty - z.y) < 2) {
          z.state = r.chance(0.5) ? 'wander' : 'idle';
          z.stateUntil = H.now + r.range(4000, 15000);
        }
        break;
      case 'idle':
      case 'wander':
        if (H.now > z.stateUntil) {
          z.state = r.chance(0.55) ? 'wander' : 'idle';
          z.stateUntil = H.now + r.range(5000, 20000);
          if (z.state === 'wander') {
            // drift around home, occasionally further
            const far = r.chance(0.1) ? 160 : 35;
            z.tx = z.homeX + r.range(-far, far);
            z.ty = z.homeY + r.range(-far, far);
          }
        }
    }
  }

  private move(z: Zombie, dt: number) {
    const H = this.host;
    let sp = SPEED[z.state] * (z.kind === 'wolf' ? (z.state === 'chase' ? 1.4 : 1.6) : 1);
    if (z.state === 'idle') { z.speed = 0; return; }
    const dx = z.tx - z.x, dy = z.ty - z.y;
    const d = Math.hypot(dx, dy);
    if (z.state === 'chase') {
      const s = H.survivors[z.target];
      if (s && d < 1.5) {
        z.speed = 0;
        z.heading = Math.atan2(dy, dx);
        if (H.now >= z.attackAt) {
          z.attackAt = H.now + (z.kind === 'wolf' ? 1200 : 1600) + H.rng.range(0, 500);
          H.zombieHit(z, s);
        }
        return;
      }
    }
    if (d < 0.8) { z.speed = 0; return; }
    if (z.health < 25) sp *= 0.75;
    const g = H.world.ground[tileIndexAt(z.x, z.y)];
    if (g === Ground.River) sp *= 0.4;
    else if (g === Ground.Forest) sp *= 0.88;
    let ang = Math.atan2(dy, dx);
    // slide around obstacles (water, rock) by trying angles either side
    const step = Math.min(d, sp * dt);
    for (const off of [0, 0.6, -0.6, 1.2, -1.2, 1.9, -1.9]) {
      const a = ang + off;
      const nx = z.x + Math.cos(a) * Math.max(step, 0.6), ny = z.y + Math.sin(a) * Math.max(step, 0.6);
      if (this.walkable(nx, ny)) { ang = a; break; }
    }
    z.heading = ang;
    z.x += Math.cos(ang) * step;
    z.y += Math.sin(ang) * step;
    z.speed = sp;
  }
}

export { TILE };
