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

export class Horde {
  zombies: Zombie[] = [];
  private homes: { x: number; y: number; style: number }[] = [];
  private nextId = 1;

  constructor(private host: HordeHost, seed: number) {
    const w = host.world;
    const r = new Rng(seed + 9090);
    // spawn homes: inside settlements, weighted by size, plus a few drifting in the countryside
    w.settlements.forEach((s) => {
      const n = ({ city: 80, town: 26, village: 8, industrial: 20, military: 28, airfield: 30, farm: 5, hunting: 1, castle: 3, radio: 6, wreck: 8 } as Record<string, number>)[s.kind] ?? 4;
      const style = s.kind === 'military' || s.kind === 'airfield' || s.kind === 'radio' ? 1 : s.kind === 'industrial' || s.kind === 'wreck' ? 2 : s.kind === 'farm' ? 3 : 0;
      for (let k = 0, t = 0; k < n && t < n * 10; t++) {
        const a = r.range(0, Math.PI * 2), d = r.range(0, s.r * 0.9);
        const x = s.x + Math.cos(a) * d, y = s.y + Math.sin(a) * d;
        if (!this.walkable(x, y)) continue;
        this.homes.push({ x, y, style: style === 0 && r.chance(0.15) ? 3 : style });
        k++;
      }
    });
    for (let k = 0, t = 0; k < 60 && t < 2000; t++) {
      const x = r.range(100, MAP_METERS - 100), y = r.range(100, MAP_METERS - 100);
      if (this.walkable(x, y)) { this.homes.push({ x, y, style: r.int(0, 3) }); k++; }
    }
  }

  walkable(x: number, y: number) {
    if (x < 2 || y < 2 || x > MAP_METERS - 2 || y > MAP_METERS - 2) return false;
    const g = this.host.world.ground[tileIndexAt(x, y)];
    return g !== Ground.Sea && g !== Ground.Lake && g !== Ground.Rock;
  }

  /** Bring the population to `mult` x the default. */
  populate(mult: number) {
    const want = Math.round(this.homes.length * mult);
    const alive = this.zombies;
    while (alive.length < want) {
      const h = this.homes[alive.length % this.homes.length];
      alive.push(this.make(h));
    }
    if (alive.length > want) alive.length = want;
  }

  private make(h: { x: number; y: number; style: number }): Zombie {
    const r = this.host.rng;
    return {
      id: this.nextId++, x: h.x + r.range(-6, 6), y: h.y + r.range(-6, 6), heading: r.range(0, Math.PI * 2),
      state: 'idle', target: -1, tx: h.x, ty: h.y, health: 60, homeX: h.x, homeY: h.y, style: h.style,
      aware: {}, nextThink: r.range(0, 2000), attackAt: 0, stateUntil: 0, lastSeenAt: 0, deadAt: 0, near: 1e9, speed: 0,
    };
  }

  /** Extra infected (e.g. soldiers around a helicopter crash). */
  spawnAt(x: number, y: number, n: number, style: number) {
    for (let k = 0; k < n; k++) {
      const z = this.make({ x: x + this.host.rng.range(-20, 20), y: y + this.host.rng.range(-20, 20), style });
      this.zombies.push(z);
    }
  }

  alive() {
    return this.zombies.filter((z) => z.state !== 'dead').length;
  }

  /** A noise: zombies within range come to look. */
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

  update(dt: number) {
    const H = this.host;
    const now = H.now;
    for (const z of this.zombies) {
      if (z.state === 'dead') {
        // respawn at home after a while, out of sight
        if (now - z.deadAt > 300000) {
          const seen = H.survivors.some((s) => s.alive && Math.hypot(s.x - z.homeX, s.y - z.homeY) < 160);
          if (!seen) Object.assign(z, this.make({ x: z.homeX, y: z.homeY, style: z.style }), { id: z.id });
        }
        continue;
      }
      if (now >= z.nextThink) {
        z.nextThink = now + 400 + H.rng.range(0, 150);
        z.near = 1e9;
        for (const s of H.survivors) if (s.alive) z.near = Math.min(z.near, Math.hypot(s.x - z.x, s.y - z.y));
        // asleep when nobody is around (level of detail)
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
    const range = (55 * (1 - H.dark) + 16 * H.dark) * (1 - H.weather.fog * 0.6);
    const mask = 1 - H.weather.rain * 0.4 - H.weather.wind * 0.2;
    let bestS: Survivor | null = null, bestA = 0;
    for (const s of H.survivors) {
      if (!s.alive) continue;
      const d = Math.hypot(s.x - z.x, s.y - z.y);
      if (d > 90) { delete z.aware[s.id]; continue; }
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
    let sp = SPEED[z.state];
    if (z.state === 'idle') { z.speed = 0; return; }
    const dx = z.tx - z.x, dy = z.ty - z.y;
    const d = Math.hypot(dx, dy);
    if (z.state === 'chase') {
      const s = H.survivors[z.target];
      if (s && d < 1.5) {
        z.speed = 0;
        z.heading = Math.atan2(dy, dx);
        if (H.now >= z.attackAt) {
          z.attackAt = H.now + 1600 + H.rng.range(0, 500);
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
