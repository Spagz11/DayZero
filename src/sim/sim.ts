// The world simulation: survivors perceive, believe, decide and act.
// Nothing here forces two survivors to interact. Every interaction starts because a
// survivor noticed someone (sight / hearing) and chose to do something about it.

import { MAP_METERS, MAP_TILES, NAV_CELL, NAV_GRID, SURVIVOR_COUNT, TILE, TIME_SCALE } from '../config';
import { ITEM_BY_ID, itemName } from '../loot/items';
import { spawnLoot } from '../loot/spawn';
import type { AdminConfig } from '../loot/zones';
import { Rng, clamp } from '../rng';
import { effectiveTraits, excite, lifeValue, moodWords, newMood, scar, updateMood } from './mind';
import { heightAt, lineOfSight, tileIndexAt } from '../world/los';
import { navAStar } from '../world/gen';
import { Building, Ground, LootItem, Settlement, Tree, WorldData } from '../world/types';
import { Tone, line, thought } from './dialogue';
import { FIRST_NAMES, SURNAMES, surnameFor } from './names';
import {
  ARCHETYPES, AmbitionKind, Goal, GoalKind, PersonMemory, Survivor, emptyMemory, fullName, makeTraits, routeFor,
} from './survivor';
import { Hotspot, analyseTerrain } from './tactics';
import { BOX_ROUNDS, GunDef, bestGun, bestMelee } from './weapons';
import { Horde, Zombie } from './zombies';

export interface Group {
  id: number;
  members: number[];
  leader: number;
  since: number;
  /** team colour shown on the map */
  color: string;
}

export const TEAM_COLORS = ['#e05a4a', '#4aa8e0', '#6ad06a', '#e0a83a', '#b06ae0', '#3ad0c0', '#e06ab0', '#c8d040', '#8a8aff', '#ff8a3a'];
import { GAME_DAY, WeatherState, darkness, moonLight, newWeather, updateWeather } from './time';

export interface LogEntry {
  t: number; // game time
  kind: 'talk' | 'event' | 'loot' | 'death' | 'system' | 'combat';
  who: number[];
  text: string;
}

export interface Body {
  id: number;
  survivor: number;
  name: string;
  x: number;
  y: number;
  t: number;
  inv: LootItem[];
}

interface Sound {
  x: number;
  y: number;
  r: number;
  kind: 'speech' | 'door' | 'shout' | 'gunshot';
  src: number;
  at: number;
}

interface ConvoLine {
  who: number;
  text: string;
  fx?: () => void;
}

interface Convo {
  id: number;
  a: number;
  b: number;
  lines: ConvoLine[];
  i: number;
  nextAt: number;
}

const TYPE_VALUE: Record<string, number> = {
  house: 1.1, woodHouse: 1, apartment: 1.6, shop: 1.4, police: 2.4, clinic: 2.2, church: 0.7,
  shed: 0.6, barn: 0.8, silo: 0.3, tractorShed: 0.8, warehouse: 1.3, factory: 1.2, garage: 0.9,
  barracks: 2.6, tent: 2, watchtower: 1.8, hq: 3, huntingStand: 1.2, huntingShack: 1.6, fuelStation: 1, cowshed: 0.8, garageRow: 1, station: 1.2, hospital: 2.6, school: 1.3, hangar: 2.2, controlTower: 2.2,
  radioMast: 0, bunker: 2.8, castleKeep: 1.4, castleTower: 0.8, ship: 2.4, busStop: 0,
};

const PACE_SPEED = { still: 0, crouch: 1.1, walk: 1.6, jog: 4.6, sprint: 6.3 };
/** clothing: [insulation, rain protection] */
const CLOTHES: Record<string, [number, number]> = {
  hoodie: [1, 0], raincoat: [0.8, 0.85], workjacket: [1.4, 0.3], wellies: [0.3, 0.1], camojacket: [1.8, 0.4],
  gorka: [2.4, 0.6], helmet: [0.2, 0], policevest: [0.3, 0], platecarrier: [0.3, 0],
};
export interface Crash { id: number; x: number; y: number; t: number; heading: number; loot: LootItem[] }
export interface Fire { x: number; y: number; until: number; owner: number }
const GUNS_BY_CAL: Record<string, string[]> = { ammo9: ['makarov'], ammo12: ['shotgun'], ammo762: ['mosin', 'sks', 'akm', 'svd'] };

export class Sim {
  world: WorldData;
  admin: AdminConfig;
  survivors: Survivor[] = [];
  bodies: Body[] = [];
  log: LogEntry[] = [];
  gameTime = 7 * 3600; // Day 1, 07:00
  now = 0; // simulation clock in ms (advances with speed)
  speed = 1;
  weather: WeatherState = newWeather();
  rng = new Rng((Date.now() & 0x7fffffff) ^ 0x2545f491);
  private nav = navAStar();
  private convos = new Map<number, Convo>();
  private sounds: Sound[] = [];
  private nextConvo = 1;
  private nextBody = 1;
  private spawnPoints: { x: number; y: number }[] = [];
  private bGrid = new Map<number, number[]>();
  private respawnCheckAt = 0;
  hotspots: Hotspot[] = [];
  groups = new Map<number, Group>();
  private nextGroup = 1;
  private lastStake = new Map<number, number>();
  horde: Horde;
  /** recent shots, for tracers */
  shots: { x1: number; y1: number; x2: number; y2: number; at: number; hit: boolean }[] = [];
  /** blood on the ground */
  blood: { x: number; y: number; at: number }[] = [];
  fires: Fire[] = [];
  crashes: Crash[] = [];
  nextCrashAt = 3600 * 2;
  private nextCrash = 1;
  onLog?: (e: LogEntry) => void;

  constructor(world: WorldData, admin: AdminConfig) {
    this.world = world;
    this.admin = admin;
    for (const b of world.buildings) {
      const k = this.gridKey(b.x, b.y);
      if (!this.bGrid.has(k)) this.bGrid.set(k, []);
      this.bGrid.get(k)!.push(b.id);
    }
    this.findSpawnPoints();
    this.hotspots = analyseTerrain(world, (x, y) => this.placeName(x, y));
    this.horde = new Horde(this, world.seed);
    this.horde.populate(admin.zombieMultiplier ?? 1);
  }

  // ---------------------------------------------------------------- setup

  private gridKey(x: number, y: number) {
    return Math.floor(x / 128) * 1000 + Math.floor(y / 128);
  }

  buildingsNear(x: number, y: number, r: number): Building[] {
    const out: Building[] = [];
    const c0x = Math.floor((x - r) / 128), c1x = Math.floor((x + r) / 128);
    const c0y = Math.floor((y - r) / 128), c1y = Math.floor((y + r) / 128);
    for (let cx = c0x; cx <= c1x; cx++) for (let cy = c0y; cy <= c1y; cy++) {
      const ids = this.bGrid.get(cx * 1000 + cy);
      if (!ids) continue;
      for (const id of ids) {
        const b = this.world.buildings[id];
        const bx = b.x, by = b.y;
        if (Math.hypot(bx - x, by - y) <= r) out.push(b);
      }
    }
    return out;
  }

  private findSpawnPoints() {
    const w = this.world, N = MAP_TILES;
    const r = new Rng(w.seed + 99);
    for (let k = 0; k < 200000 && this.spawnPoints.length < 400; k++) {
      const x = r.int(0, N - 1), y = r.int(0, N - 1);
      if (y < N * 0.7 && x < N * 0.7) continue;
      const g = w.ground[y * N + x];
      if (g !== Ground.Beach && g !== Ground.Grass) continue;
      let sea = false;
      for (let o = -8; o <= 8 && !sea; o += 2) for (let p = -8; p <= 8; p += 2) {
        const xx = x + o, yy = y + p;
        if (xx >= 0 && yy >= 0 && xx < N && yy < N && w.ground[yy * N + xx] === Ground.Sea) { sea = true; break; }
      }
      if (sea) this.spawnPoints.push({ x: (x + 0.5) * TILE, y: (y + 0.5) * TILE });
    }
    if (!this.spawnPoints.length) this.spawnPoints.push({ x: N * TILE * 0.5, y: N * TILE * 0.8 });
  }

  populate(count = SURVIVOR_COUNT) {
    const usedNames = new Set<string>();
    for (let i = 0; i < count; i++) {
      let first = '', last = '';
      do {
        first = this.rng.pick(FIRST_NAMES);
        last = surnameFor(first, this.rng.pick(SURNAMES));
      } while (usedNames.has(first) && usedNames.size < FIRST_NAMES.length);
      usedNames.add(first);
      const archetype = ARCHETYPES[i % ARCHETYPES.length];
      const s: Survivor = {
        id: i, first, last, archetype, base: makeTraits(this.rng, archetype), traits: null!, mood: newMood(this.rng), gait: this.rng.range(0.92, 1.08), moodAt: 0, whimAt: this.rng.range(20000, 90000), route: routeFor(archetype),
        alive: true, respawnAt: 0, x: 0, y: 0, heading: 0, speed: 0, pace: 'still',
        health: 100, food: 70, water: 70, energy: 90, inv: [], goal: null, path: [], pathI: 0,
        busyUntil: 0, busyLabel: '', thought: '', thoughtAt: 0, lines: [], mem: emptyMemory(), aware: {},
        convo: 0, lives: 1, lifeStart: this.gameTime, totalTime: 0, light: false,
        nextThink: this.rng.range(0, 2000), nextPerceive: this.rng.range(0, 500), stuck: 0, lastX: 0, lastY: 0, needPath: false,
        fear: 0.25, morale: 0.55, ambition: null, group: 0, grudges: [], betrayedBy: -1, nextAmbitionCheck: this.rng.range(3000, 15000),
        bleeding: 0, infection: 0, ammo: {}, kills: { z: 0, s: 0 }, combat: null, lastHurtBy: -1, lastHurtAt: 0, warmth: 60, wet: 0, zSeen: [], replanAt: 0,
      };
      s.traits = { ...s.base };
      this.placeAtSpawn(s);
      // stagger starting needs so they don't all behave identically
      s.food = this.rng.range(45, 85);
      s.water = this.rng.range(40, 85);
      s.energy = this.rng.range(60, 100);
      this.survivors.push(s);
    }
    this.addLog('system', [], `${count} survivors have washed up on the coast of Kostrova Oblast.`);
    this.nextCrashAt = this.gameTime + 3600 * this.rng.range(2, 5);
  }

  private placeAtSpawn(s: Survivor) {
    // usually wake up alone; now and then someone else washes up on the same stretch of beach
    const together = this.rng.chance(0.12);
    const others = this.survivors.filter((o) => o !== s && o.alive);
    const lonely = together ? this.spawnPoints : this.spawnPoints.filter((q) => !others.some((o) => Math.hypot(o.x - q.x, o.y - q.y) < 450));
    let p = this.rng.pick(lonely.length ? lonely : this.spawnPoints);
    for (let k = 0; k < 20 && this.horde && this.horde.zombies.some((z) => z.state !== 'dead' && Math.hypot(z.x - p.x, z.y - p.y) < 90); k++) p = this.rng.pick(lonely.length ? lonely : this.spawnPoints);
    s.x = p.x + this.rng.range(-6, 6);
    s.y = p.y + this.rng.range(-6, 6);
    s.lastX = s.x;
    s.lastY = s.y;
    s.inv = [{ id: 'rag', cond: 1 }];
    s.ammo = {};
    s.bleeding = 0;
    s.infection = 0;
    s.combat = null;
    if (this.rng.chance(0.4)) s.inv.push({ id: this.rng.pick(['apple', 'soda', 'crackers']), cond: 1 });
    if (this.rng.chance(0.15)) s.inv.push({ id: 'flare', cond: 1 });
  }

  // ---------------------------------------------------------------- helpers

  get dark() {
    return darkness(this.gameTime);
  }

  nearestSettlement(x: number, y: number): { s: Settlement; i: number; d: number } {
    let best = 0, bd = Infinity;
    this.world.settlements.forEach((s, i) => {
      const d = Math.hypot(s.x - x, s.y - y);
      if (d < bd) { bd = d; best = i; }
    });
    return { s: this.world.settlements[best], i: best, d: bd };
  }

  placeName(x: number, y: number) {
    const { s, d } = this.nearestSettlement(x, y);
    if (d < s.r * 1.2) return s.name;
    const dir = compass(s.x, s.y, x, y);
    const g = this.world.ground[tileIndexAt(x, y)];
    const what = g === Ground.Forest ? 'the woods' : g === Ground.Field ? 'the fields' : g === Ground.Beach ? 'the shore' : 'the hills';
    return `${what} ${dir} of ${s.name}`;
  }

  private settlementOf(x: number, y: number) {
    const n = this.nearestSettlement(x, y);
    return n.d < n.s.r ? n.i : -1;
  }

  private addLog(kind: LogEntry['kind'], who: number[], text: string) {
    const e: LogEntry = { t: this.gameTime, kind, who, text };
    this.log.push(e);
    if (this.log.length > 1500) this.log.splice(0, this.log.length - 1500);
    this.onLog?.(e);
  }

  private think(s: Survivor, text: string) {
    s.thought = text;
    s.thoughtAt = this.now;
  }

  speak(s: Survivor, text: string, loud = false) {
    s.lines.push({ text, at: this.now });
    if (s.lines.length > 5) s.lines.shift();
    this.addLog('talk', [s.id], `${s.first}: "${text}"`);
    this.sounds.push({ x: s.x, y: s.y, r: loud ? 90 : 40, kind: loud ? 'shout' : 'speech', src: s.id, at: this.now });
  }

  private carryCap(s: Survivor) {
    let cap = 6;
    for (const it of s.inv) cap += ITEM_BY_ID[it.id]?.capacity ?? 0;
    return cap;
  }
  private carried(s: Survivor) {
    return s.inv.reduce((a, it) => a + (ITEM_BY_ID[it.id]?.kg ?? 0), 0);
  }
  private has(s: Survivor, pred: (id: string) => boolean) {
    return s.inv.some((i) => pred(i.id));
  }
  private count(s: Survivor, cat: string) {
    return s.inv.filter((i) => ITEM_BY_ID[i.id]?.cat === cat && !(ITEM_BY_ID[i.id]?.refillWater && i.cond <= 0)).length;
  }
  gearScore(s: Survivor) {
    let g = 0;
    for (const it of s.inv) {
      const d = ITEM_BY_ID[it.id];
      if (!d) continue;
      if (d.cat === 'weapon') g += 3 + d.rarity;
      else if (d.cat === 'backpack') g += (d.capacity ?? 0) / 6;
      else if (d.cat === 'clothing') g += 0.5 + d.rarity * 0.5;
      else g += 0.15;
    }
    return g;
  }
  /** What another survivor can see of you: weapons, big backpacks, armour. */
  private visibleThreat(o: Survivor) {
    let t = 0;
    for (const it of o.inv) {
      const d = ITEM_BY_ID[it.id];
      if (!d) continue;
      if (d.cat === 'weapon') t = Math.max(t, 0.5 + d.rarity * 0.15);
      if (d.id === 'helmet' || d.id === 'platecarrier' || d.id === 'gorka') t += 0.15;
    }
    return clamp(t, 0, 1);
  }
  private personMem(s: Survivor, o: Survivor): PersonMemory {
    let m = s.mem.people[o.id];
    if (!m) {
      m = { trust: 0, met: 0, seen: 0, lastX: o.x, lastY: o.y, lastT: this.gameTime, knowsName: false, lastEncounterReal: -1e9, note: '' };
      s.mem.people[o.id] = m;
    }
    return m;
  }
  private callName(s: Survivor, o: Survivor) {
    return s.mem.people[o.id]?.knowsName ? o.first : 'the stranger';
  }

  // ---------------------------------------------------------------- main update

  /** Advance the world. `fast` uses coarse steps (catching up on time you were away). */
  update(dtReal: number, fast = false) {
    const total = fast ? dtReal : Math.min(dtReal, 0.25) * this.speed;
    let left = total;
    while (left > 1e-6) {
      const dt = Math.min(left, fast ? 0.5 : 0.1);
      left -= dt;
      this.step(dt);
    }
  }

  private step(dt: number) {
    this.now += dt * 1000;
    const dtGame = dt * TIME_SCALE;
    this.gameTime += dtGame;
    updateWeather(this.weather, dtGame, this.rng);
    this.horde.update(dt);
    this.maybeCrash();
    if (this.fires.length && this.fires[0].until < this.gameTime) this.fires = this.fires.filter((f) => f.until > this.gameTime);
    if (this.shots.length && this.now - this.shots[0].at > 400) this.shots = this.shots.filter((x) => this.now - x.at < 400);

    this.sounds = this.sounds.filter((x) => this.now - x.at < 600);
    let paths = 0;
    for (const s of this.survivors) {
      if (!s.alive) {
        if (this.now >= s.respawnAt) this.respawn(s);
        continue;
      }
      this.vitals(s, dt);
      if (!s.alive) continue;
      if (this.now >= s.nextPerceive) {
        s.nextPerceive = this.now + 500;
        this.perceive(s, 0.5);
      }
      if (this.now >= s.nextThink && !s.convo) {
        s.nextThink = this.now + 1500 + this.rng.range(0, 800);
        this.refreshMind(s);
        this.decide(s);
      }
      if (s.needPath && paths < 2) {
        paths++;
        this.computePath(s);
      }
      this.act(s, dt);
    }
    for (const c of [...this.convos.values()]) this.runConvo(c);
    for (const b of this.bodies) if (this.gameTime - b.t > GAME_DAY * 1.5) b.inv = [];
    this.bodies = this.bodies.filter((b) => this.gameTime - b.t < GAME_DAY * 2);

    if (this.now >= this.respawnCheckAt) {
      this.respawnCheckAt = this.now + 20000;
      this.respawnLoot();
    }
  }

  private respawnLoot() {
    const minGame = this.admin.respawnMinutes * 60 * TIME_SCALE;
    for (const b of this.world.buildings) {
      if (b.loot.length > 0 || b.lastSearched < 0) continue;
      if (this.gameTime - b.lastSearched < minGame) continue;
      if (this.survivors.some((s) => s.alive && Math.hypot(s.x - b.x, s.y - b.y) < 120)) continue;
      spawnLoot(this.world, b, this.admin, this.rng, this.gameTime);
      b.doorOpen = false;
      b.lastSearched = -1;
    }
  }

  // ---------------------------------------------------------------- vitals

  private vitals(s: Survivor, dt: number) {
    const exert = s.pace === 'sprint' ? 2.2 : s.pace === 'jog' ? 1.4 : 1;
    const rain = this.weather.rain;
    this.thermal(s, dt);
    s.water -= dt * (100 / (45 * 60)) * exert;
    s.food -= dt * (100 / (75 * 60)) * (1 + (exert - 1) * 0.5) * (1 + rain * 0.2);
    if (s.busyLabel === 'Sleeping' && this.now < s.busyUntil) s.energy += dt * 0.14;
    else s.energy -= dt * (100 / (160 * 60)) * (s.pace === 'sprint' ? 3 : 1);
    s.water = clamp(s.water, 0, 100);
    s.food = clamp(s.food, 0, 100);
    s.energy = clamp(s.energy, 0, 100);
    if (s.water <= 0 || s.food <= 0) s.health -= dt * 0.35 * ((s.water <= 0 ? 1 : 0) + (s.food <= 0 ? 0.6 : 0));
    else if (s.food > 50 && s.water > 50) s.health = Math.min(100, s.health + dt * 0.04);
    if (s.energy <= 0) s.health -= dt * 0.05;
    // emotions drift back towards a baseline set by personality and circumstances
    const baseFear = s.base.caution * 0.22 + (this.dark > 0.7 && !s.group ? 0.1 : 0) + (s.health < 40 ? 0.15 : 0);
    s.fear = clamp(s.fear + (baseFear - s.fear) * dt * 0.015, 0, 1);
    const baseMorale = clamp(0.42 + Math.min(this.gearScore(s), 10) * 0.03 + (s.group ? 0.15 : 0) - (s.water < 25 ? 0.2 : 0) - (s.food < 25 ? 0.15 : 0) - (s.health < 50 ? 0.15 : 0), 0, 1);
    s.morale = clamp(s.morale + (baseMorale - s.morale) * dt * 0.006, 0, 1);
    // wounds and infection
    if (s.bleeding > 0) {
      s.health -= s.bleeding * dt;
      s.bleeding = Math.max(0, s.bleeding - dt * (s.bleeding < 0.35 ? 0.012 : 0.005)); // small cuts clot on their own
    }
    if (s.infection > 0) {
      // a healthy, well-fed body can fight a mild infection off; a starving one can't
      const fighting = s.food > 55 && s.water > 55 && s.infection < 0.5;
      s.infection = fighting ? Math.max(0, s.infection - dt * 0.0004) : Math.min(1, s.infection + dt * 0.0007);
      s.health -= s.infection * 0.08 * dt;
      if (s.infection > 0.4 && this.rng.chance(dt * 0.01)) this.think(s, 'Burning up… the bite. It\'s the bite.');
    }
    if (s.health <= 0) {
      const by = this.now - s.lastHurtAt < 60000 ? s.lastHurtBy : -1;
      this.die(s, s.bleeding > 0 ? 'blood loss' : s.infection > 0.3 ? 'infection' : s.water <= 0 ? 'thirst' : s.food <= 0 ? 'starvation' : 'exhaustion', by);
    }
  }

  private die(s: Survivor, cause: string, killer = -1) {
    s.alive = false;
    s.health = 0;
    this.endConvo(s);
    const place = this.placeName(s.x, s.y);
    const inv = s.inv;
    for (const [cal, n] of Object.entries(s.ammo)) for (let k = 0; k < Math.ceil(n / BOX_ROUNDS[cal]); k++) inv.push({ id: cal, cond: 1 });
    this.bodies.push({ id: this.nextBody++, survivor: s.id, name: fullName(s), x: s.x, y: s.y, t: this.gameTime, inv });
    s.inv = [];
    s.ammo = {};
    s.combat = null;
    s.bleeding = 0;
    s.infection = 0;
    const K = killer >= 0 ? this.survivors[killer] : null;
    if (K) {
      K.kills.s++;
      scar(K, 'killed');
      const m = this.personMem(s, K);
      m.trust = -1;
      m.note = 'killed me';
      if (!s.grudges.includes(K.id)) s.grudges.push(K.id);
      this.personMem(K, s).note = 'I killed them';
      // friends who saw it want revenge too
      for (const mate of this.mates(s)) {
        if (Math.hypot(mate.x - s.x, mate.y - s.y) < 250 && !mate.grudges.includes(K.id)) { mate.grudges.push(K.id); this.personMem(mate, K).note = `killed ${s.first}`; }
      }
    }
    s.mem.deaths.push({ x: s.x, y: s.y, t: this.gameTime, cause, settlement: this.settlementOf(s.x, s.y) });
    s.totalTime += this.gameTime - s.lifeStart;
    s.respawnAt = this.now + 20000;
    s.goal = null;
    s.path = [];
    s.lines = [];
    for (const m of this.mates(s)) {
      m.morale = clamp(m.morale - 0.3, 0, 1);
      m.fear = clamp(m.fear + 0.15, 0, 1);
      if (Math.hypot(m.x - s.x, m.y - s.y) < 200) this.think(m, `${s.first}… no. Not ${s.first}.`);
    }
    if (s.group) this.leaveGroup(s, 'died', true);
    const life = fmtDuration(this.gameTime - s.lifeStart);
    if (K) this.addLog('death', [s.id, K.id], `${fullName(s)} was ${cause === 'a beating' ? 'beaten to death' : 'killed'} by ${fullName(K)} near ${place} after ${life}.`);
    else if (cause === 'the infected') this.addLog('death', [s.id], `${fullName(s)} was torn apart by the infected in ${place} after ${life}.`);
    else if (cause === 'wolves') this.addLog('death', [s.id], `${fullName(s)} was brought down by wolves in ${place} after ${life}.`);
    else this.addLog('death', [s.id], `${fullName(s)} died of ${cause} in ${place} after ${life}.`);
  }

  private respawn(s: Survivor) {
    s.alive = true;
    s.health = 100;
    s.food = 55;
    s.water = 55;
    s.energy = 85;
    s.lives++;
    s.lifeStart = this.gameTime;
    s.aware = {};
    s.busyUntil = 0;
    s.busyLabel = '';
    s.fear = 0.35;
    s.morale = 0.35;
    s.ambition = null;
    s.nextAmbitionCheck = this.now + 8000;
    s.mood = newMood(this.rng);
    s.plot = undefined;
    this.placeAtSpawn(s);
    const d = s.mem.deaths[s.mem.deaths.length - 1];
    const where = d ? this.placeName(d.x, d.y) : '';
    this.think(s, d ? `Back on the coast with nothing. Last time it was ${d.cause} near ${where}. Not again.` : 'Where am I?');
    this.addLog('event', [s.id], `${fullName(s)} wakes up on the coast near ${this.placeName(s.x, s.y)} (life #${s.lives}).`);
  }

  // ---------------------------------------------------------------- perception

  private sightRange() {
    const dark = this.dark;
    const night = 30 + moonLight(this.gameTime) * 70;
    let r = 520 * (1 - dark) + night * dark;
    r *= 1 - this.weather.fog * 0.75;
    r *= 1 - this.weather.rain * 0.35;
    return Math.max(18, r);
  }

  private perceive(s: Survivor, dt: number) {
    const w = this.world;
    const posted = (s.goal?.kind === 'overwatch' || s.goal?.kind === 'ambush') && s.goal.arrived;
    const binocs = posted && s.inv.some((i) => i.id === 'binoculars' || i.id === 'svd');
    const range = this.sightRange() * (binocs ? 1.7 : 1);
    const dark = this.dark;
    const mask = 1 - this.weather.rain * 0.45 - this.weather.wind * 0.2;
    const eye = s.pace === 'crouch' || s.pace === 'still' && (s.goal?.kind === 'hide' || posted) ? 1.0 : 1.7;
    const inSettlement = this.settlementOf(s.x, s.y);
    if (inSettlement >= 0) s.mem.settlements[inSettlement] = this.gameTime;

    // --- other survivors
    for (const o of this.survivors) {
      if (o === s || !o.alive) continue;
      const d = Math.hypot(o.x - s.x, o.y - s.y);
      const prev = s.aware[o.id] ?? 0;
      let gain = 0;
      const lit = (o.light || !!this.nearFire(o.x, o.y, 5)) && dark > 0.3;
      const r = lit ? Math.max(range, 320) : range;
      if (d < r) {
        const ang = Math.atan2(o.y - s.y, o.x - s.x);
        const inFov = Math.abs(angDiff(ang, s.heading)) < 1.1 || d < 10;
        if (inFov || d < 25) {
          const th = o.pace === 'crouch' || o.pace === 'still' && o.goal?.kind === 'hide' ? 0.9 : 1.7;
          const vis = lineOfSight(w, s.x, s.y, eye, o.x, o.y, th);
          if (vis > 0) {
            const moving = o.pace === 'still' ? 0.55 : o.pace === 'crouch' ? 0.65 : o.pace === 'sprint' ? 1.25 : 1;
            const cover = w.tree[tileIndexAt(o.x, o.y)] !== Tree.None ? 0.7 : 1;
            gain = vis * (1 - d / r) * moving * cover * (inFov ? 2.6 : 0.8) * (lit ? 2 : 1);
          }
        }
      }
      // hearing footsteps
      const stepR = (o.pace === 'sprint' ? 45 : o.pace === 'jog' ? 30 : o.pace === 'walk' ? 12 : o.pace === 'crouch' ? 4 : 0) * mask;
      if (d < stepR) gain += 0.4;
      let a = prev + gain * dt - (gain === 0 ? 0.25 * dt : 0);
      a = clamp(a, 0, 1.5);
      s.aware[o.id] = a;
      if (a >= 1) {
        const m = this.personMem(s, o);
        m.lastX = o.x;
        m.lastY = o.y;
        m.lastT = this.gameTime;
        if (prev < 1) {
          m.seen++;
          if (!s.group || s.group !== o.group) {
            s.fear = clamp(s.fear + this.visibleThreat(o) * 0.15 * (1 - s.traits.bravery * 0.5), 0, 1);
            // warn the group
            const mates = this.mates(s).filter((x) => Math.hypot(x.x - s.x, x.y - s.y) < 80);
            if (mates.length && m.trust < 0.3 && !s.convo) {
              for (const x of mates) x.aware[o.id] = Math.max(x.aware[o.id] ?? 0, 1.05);
              this.speak(s, line(this.rng, 'alert', 'neutral', { dir: compass(s.x, s.y, o.x, o.y) }));
            }
          }
          this.reactToPerson(s, o, gain > 0.4);
        }
      }
    }

    // --- sounds
    for (const snd of this.sounds) {
      if (snd.src === s.id) continue;
      const d = Math.hypot(snd.x - s.x, snd.y - s.y);
      if (d > snd.r * mask) continue;
      const o = this.survivors[snd.src];
      if (snd.kind === 'gunshot') {
        this.hearGunshot(s, o, d, snd.r);
        continue;
      }
      if (snd.kind !== 'door') {
        // a voice makes you aware of the speaker
        if ((s.aware[o.id] ?? 0) < 1 && d < snd.r * 0.6 * mask) {
          s.aware[o.id] = 1;
          const m = this.personMem(s, o);
          m.seen++;
          this.reactToPerson(s, o, false);
          continue;
        }
      }
      if ((s.aware[snd.src] ?? 0) >= 1) continue;
      const already = s.mem.beliefs.some((b) => b.kind === 'heard' && this.gameTime - b.t < 120 && Math.hypot(b.x - snd.x, b.y - snd.y) < 40);
      if (already) continue;
      const err = d * 0.25;
      const bx = snd.x + this.rng.range(-err, err), by = snd.y + this.rng.range(-err, err);
      const what = snd.kind === 'door' ? 'a door' : 'voices';
      s.mem.beliefs.push({ kind: 'heard', x: bx, y: by, t: this.gameTime, what });
      this.reactToSound(s, bx, by, what);
    }
    s.mem.beliefs = s.mem.beliefs.filter((b) => this.gameTime - b.t < 3600 * 3).slice(-20);

    // --- the infected
    const zr = Math.min(range, 75);
    let chasing = 0;
    for (const z of this.horde.zombies) {
      if (z.state === 'dead') continue;
      const d = Math.hypot(z.x - s.x, z.y - s.y);
      if (d > zr) continue;
      if (z.state === 'chase' && z.target === s.id) { chasing++; continue; }
      if (d > 45 || lineOfSight(w, s.x, s.y, eye, z.x, z.y, 1.6) < 0.2) continue;
      // remember it, so routes go round it
      const known = s.zSeen.find((q) => q.id === z.id);
      if (known) { known.x = z.x; known.y = z.y; known.at = this.now; }
      else { s.zSeen.push({ id: z.id, x: z.x, y: z.y, at: this.now }); if (s.zSeen.length > 12) s.zSeen.shift(); if (s.goal && !s.combat && d < 70 && this.now - s.replanAt > 3000) { s.needPath = true; s.replanAt = this.now; } }
      // a lone infected near where I'm going: deal with it quietly, or steer clear
      const g = s.goal;
      if (!s.combat && g && (g.kind === 'loot' || g.kind === 'water') && Math.hypot(z.x - g.x, z.y - g.y) < 30) {
        const others = this.horde.zombies.filter((q) => q !== z && q.state !== 'dead' && Math.hypot(q.x - z.x, q.y - z.y) < 30).length;
        if (others <= 1 && !this.isCoward(s) && (bestMelee(s.inv).dmg >= 22 || s.traits.bravery > 0.5) && s.health > 50) {
          this.startFight(s, z.id, true, 'clearing the way');
          this.think(s, 'One of them by the door. Quietly now…');
        } else if (!s.mem.avoid.some((a) => Math.hypot(a.x - z.x, a.y - z.y) < 30)) {
          s.mem.avoid.push({ x: z.x, y: z.y, r: 35, until: this.gameTime + 1800, why: others ? 'infected there' : 'an infected there' });
          this.think(s, others ? `Infected around ${this.placeName(z.x, z.y)}. Find another way.` : 'An infected. Go around.');
          s.goal = null;
        }
      }
    }
    if (chasing && !s.convo && s.goal?.kind !== 'fight' && s.goal?.kind !== 'flee') this.reactToZombies(s, this.chasers(s));

    // --- bodies
    for (const b of this.bodies) {
      const d = Math.hypot(b.x - s.x, b.y - s.y);
      if (d > Math.min(range, 80)) continue;
      if (s.mem.beliefs.some((x) => x.kind === 'body' && Math.hypot(x.x - b.x, x.y - b.y) < 5)) continue;
      if (lineOfSight(w, s.x, s.y, eye, b.x, b.y, 0.4) <= 0) continue;
      s.mem.beliefs.push({ kind: 'body', x: b.x, y: b.y, t: this.gameTime, what: b.name });
      this.think(s, `A body… ${b.survivor === s.id ? 'wait, that\'s my old gear!' : 'poor soul.'}`);
      if (b.inv.length && (s.traits.greed > 0.3 || b.survivor === s.id)) {
        this.setGoal(s, 'lootBody', b.x, b.y, `Searching a body in ${this.placeName(b.x, b.y)}`, 1.2, b.id);
      }
    }

    // --- buildings & landmarks (discovery)
    const look = Math.min(range, 140);
    const near = this.buildingsNear(s.x, s.y, look);
    let checks = 0;
    for (const b of near) {
      if (s.mem.buildings[b.id] !== undefined) continue;
      if (checks++ > 10) break;
      const bx = b.x, by = b.y;
      if (lineOfSight(w, s.x, s.y, eye, bx, by, 3) > 0.05) s.mem.buildings[b.id] = -1;
    }
    for (const p of w.pois) {
      if (p.kind === 'fuelPump' || s.mem.water.includes(p.id)) continue;
      const d = Math.hypot(p.x - s.x, p.y - s.y);
      if (d < Math.min(range, 90) && lineOfSight(w, s.x, s.y, eye, p.x, p.y, 1.2) > 0) {
        s.mem.water.push(p.id);
        this.think(s, `A ${p.kind === 'well' ? 'well' : 'water pump'}. Good to know.`);
      }
    }
    for (let k = 0; k < 3; k++) {
      const a = this.rng.range(0, Math.PI * 2), d = this.rng.range(10, Math.min(range, 70));
      const x = s.x + Math.cos(a) * d, y = s.y + Math.sin(a) * d;
      const g = w.ground[tileIndexAt(x, y)];
      if ((g === Ground.River || g === Ground.Lake) && !s.mem.natural.some((n) => Math.hypot(n.x - x, n.y - y) < 150)) {
        s.mem.natural.push({ x, y });
        if (s.mem.natural.length > 12) s.mem.natural.shift();
      }
    }
  }

  // ---------------------------------------------------------------- reactions (event-driven)

  private reactToPerson(s: Survivor, o: Survivor, sawThem: boolean) {
    if (s.convo || this.now < s.busyUntil && s.busyLabel === 'Sleeping') return;
    if (s.group && s.group === o.group) return;
    // followers let the leader do the talking; they hold position unless it's personal
    const grp = this.groupOf(s);
    const follower = !!grp && grp.leader !== s.id;
    const m = this.personMem(s, o);
    if (this.now - m.lastEncounterReal < 60000) return;
    // already talked recently and parted on fine terms: no need to do it all again
    const needy = (s.water < 25 && this.count(s, 'drink') === 0) || (s.food < 20 && this.count(s, 'food') === 0);
    if (m.met > 0 && m.trust > -0.2 && m.trust < 0.45 && !needy && this.now - m.lastEncounterReal < 600000 && !(s.group && s.group === o.group)) { m.lastEncounterReal = this.now; return; }
    m.lastEncounterReal = this.now;
    const T = s.traits;
    const threat = this.visibleThreat(o);
    const desperate = (s.water < 25 && this.count(s, 'drink') === 0 ? 0.6 : 0) + (s.food < 20 && this.count(s, 'food') === 0 ? 0.4 : 0);
    const theyFaceMe = Math.abs(angDiff(Math.atan2(s.y - o.y, s.x - o.x), o.heading)) < 0.7;
    const theyKnow = (o.aware[s.id] ?? 0) >= 1;
    const gearEnvy = clamp((this.gearScore(o) - this.gearScore(s)) / 8, 0, 1);
    const dark = this.dark;
    const name = m.knowsName ? o.first : 'someone';
    // first a beat to watch them, if they haven't seen us: then decide with a better look
    const observedRecently = m.observed !== undefined && this.now - m.observed < 45000;
    if (!observedRecently && !theyKnow && !s.combat && this.rng.next() < 0.15 + T.caution * 0.55 && Math.hypot(o.x - s.x, o.y - s.y) > 35) {
      m.observed = this.now;
      m.lastEncounterReal = this.now - 60000 + this.rng.range(3500, 8000);
      this.setGoal(s, 'hide', s.x, s.y, `Freezing, watching ${this.callName(s, o)}`, 1.3, o.id, this.now + 9000);
      this.think(s, this.rng.pick(['Wait. Someone there.', 'Hold on… movement.', `Who's that?`, 'Stop. Don\'t move.']));
      excite(s, 0.4, 0.2);
      return;
    }
    const noise = (observedRecently ? 0.15 : 0.3) + s.mood.adrenaline * 0.25 + s.mood.impatience * 0.15;
    const n = () => this.rng.range(0, noise);

    const armed = this.hasWeapon(s);
    const a = s.ambition;
    const isRevengeTarget = a?.kind === 'revenge' && a.target === o.id;
    const lyingInWait = s.goal?.kind === 'ambush' && !!s.goal.arrived;
    const watching = s.goal?.kind === 'overwatch' && !!s.goal.arrived;
    const theirBackup = this.mates(o).filter((x) => Math.hypot(x.x - o.x, x.y - o.y) < 50).length;
    const crooked = T.greed * (1 - T.honesty);
    const fear = s.fear;
    if (s.combat) return;
    const scores: Record<'talk' | 'hide' | 'avoid' | 'follow' | 'ignore' | 'holdup' | 'shoot', number> = {
      shoot: this.shootScore(s, o, m, threat, gearEnvy, theyFaceMe, follower),
      holdup: (m.note === 'robbed them' && gearEnvy < 0.35) || !(armed || bestMelee(s.inv).dmg >= 30) || threat > 0.45 || (!armed && this.visibleThreat(o) > 0.2) ? -9 : 0.1 + crooked * 1.3 + gearEnvy * 0.4 + (a?.kind === 'bandit' ? 0.45 : 0) + (lyingInWait ? 0.6 : 0)
        + (isRevengeTarget ? 1.2 : 0) + (s.morale < 0.25 ? 0.15 : 0) - theirBackup * 0.5 - fear * 0.4 - (follower ? 0.4 : 0) + n(),
      talk: T.sociability * 0.8 + desperate * 0.7 + m.trust * 0.7 - T.caution * 0.5 - threat * 0.5 + (theyKnow ? 0.15 : -0.1) - dark * 0.3 + n(),
      hide: T.caution * 0.7 + (theyKnow ? -0.4 : 0.25) + threat * 0.3 - T.bravery * 0.2 + n(),
      avoid: T.caution * 0.5 + threat * 0.6 - T.bravery * 0.3 - m.trust * 0.5 + (theyFaceMe && theyKnow ? 0.2 : 0) + n(),
      follow: T.greed * 0.5 * gearEnvy + (1 - T.honesty) * 0.3 * gearEnvy + (theyKnow ? -0.5 : 0.1) - T.caution * 0.2 + n(),
      ignore: 0.25 + T.bravery * 0.15 - T.caution * 0.2 + (s.goal?.kind === 'water' && s.water < 30 ? 0.3 : 0) + n(),
    };
    scores.hide += fear * 0.3 + (watching || lyingInWait ? 0.3 : 0);
    scores.avoid += fear * 0.4 + (isRevengeTarget ? -0.6 : 0);
    scores.talk += (a?.kind === 'company' ? 0.35 : 0) + (a?.kind === 'samaritan' ? 0.2 : 0) - (follower ? 0.5 : 0) - (isRevengeTarget ? 2 : 0) - (s.grudges.includes(o.id) ? 1 : 0);
    scores.follow += isRevengeTarget && !armed ? 0.7 : 0;
    if (watching && !isRevengeTarget) scores.ignore += 0.6; // stay on the hill and keep watching
    if (follower) scores.ignore += 0.3;
    if (m.trust < -0.4) { scores.talk -= 0.6; scores.avoid += 0.4; }
    // a friendly face is the oldest trick: crooked, armed people walk up to well-geared strangers smiling
    if (armed && crooked > 0.3 && gearEnvy > 0.2) scores.talk += crooked * 0.5;
    let choice: keyof typeof scores = 'ignore';
    for (const k of Object.keys(scores) as (keyof typeof scores)[]) if (scores[k] > scores[choice]) choice = k;
    excite(s, 0.3, threat * 0.3);

    const where = this.placeName(o.x, o.y);
    switch (choice) {
      case 'shoot':
        this.think(s, isRevengeTarget || s.grudges.includes(o.id) ? `${o.first}. This ends now.` : threat > 0.35 ? 'Armed. Them or me.' : 'Easy pickings.');
        this.addLog('combat', [s.id, o.id], `${s.first} opens fire on ${o.first} near ${where}.`);
        this.startFight(s, o.id, false, 'opened fire');
        break;
      case 'holdup':
        this.think(s, isRevengeTarget ? `${o.first}. Finally.` : lyingInWait ? 'Here we go. Nice and easy.' : `${name} looks easy. Let's see what they're carrying.`);
        this.setGoal(s, 'holdup', o.x, o.y, `Moving in on ${this.callName(s, o)}`, 1.7, o.id, this.now + 60000);
        if (lyingInWait) this.addLog('event', [s.id, o.id], `${s.first} spots ${o.first} at ${where} from their hiding place and moves in.`);
        break;
      case 'talk':
        this.think(s, m.met ? `${name}! I know them. Let's go say hello.` : desperate > 0 ? 'Maybe they have water. I have to risk it.' : 'Another survivor. Could be a friend…');
        this.setGoal(s, 'approach', o.x, o.y, `Approaching ${this.callName(s, o)}`, 1.4, o.id);
        break;
      case 'hide':
        this.think(s, theyKnow ? 'I think they saw me. Get down…' : thought(this.rng, 'hide'));
        this.setGoal(s, 'hide', s.x, s.y, `Hiding from ${this.callName(s, o)}`, 1.3, o.id, this.now + this.rng.range(15000, 40000));
        break;
      case 'avoid': {
        const a = Math.atan2(s.y - o.y, s.x - o.x) + this.rng.range(-0.6, 0.6);
        const d = this.rng.range(160, 280);
        const p = this.landNear(s.x + Math.cos(a) * d, s.y + Math.sin(a) * d);
        this.think(s, threat > 0.4 ? 'They\'re armed. Not worth it. Move.' : `Not today. I'm getting away from ${name}.`);
        s.mem.avoid.push({ x: o.x, y: o.y, r: 120, until: this.gameTime + 3600, why: `${name} was there` });
        this.setGoal(s, 'avoid', p.x, p.y, `Avoiding ${this.callName(s, o)}`, 1.3, o.id);
        break;
      }
      case 'follow':
        this.think(s, `${name} has good gear… let's see where they go.`);
        this.setGoal(s, 'follow', o.x, o.y, `Shadowing ${this.callName(s, o)}`, 1.25, o.id, this.now + this.rng.range(40000, 100000));
        this.addLog('event', [s.id, o.id], `${s.first} spots ${o.first} near ${where} and quietly starts following.`);
        break;
      default:
        if (watching) {
          this.think(s, `${name} at ${where}. ${threat > 0.4 ? 'Armed.' : 'Doesn\'t look armed.'} They haven't seen me.`);
          this.addLog('event', [s.id, o.id], `${s.first}, watching from the high ground, spots ${o.first} near ${where}.`);
        } else if (sawThem) this.think(s, `Someone near ${where}. Keep an eye on them.`);
    }
  }

  private reactToSound(s: Survivor, x: number, y: number, what: string) {
    if (s.convo || s.goal && ['approach', 'hide', 'avoid', 'follow'].includes(s.goal.kind)) return;
    const T = s.traits;
    this.think(s, `${what === 'voices' ? 'Voices' : 'A door creaked'}… ${compassWord(s.x, s.y, x, y)}.`);
    const investigate = T.bravery * 0.6 + T.sociability * 0.3 + T.greed * 0.2 + this.rng.range(0, 0.3);
    const hide = T.caution * 0.8 + this.rng.range(0, 0.3);
    if (investigate > hide && investigate > 0.55) {
      this.setGoal(s, 'investigate', x, y, 'Investigating a sound', 1.05, -1, this.now + 60000);
    } else if (hide > 0.6) {
      this.setGoal(s, 'hide', s.x, s.y, 'Listening, crouched', 1.05, -1, this.now + this.rng.range(8000, 20000));
    }
  }

  // ---------------------------------------------------------------- decisions

  private setGoal(s: Survivor, kind: GoalKind, x: number, y: number, label: string, score: number, target = -1, until?: number) {
    if (s.goal && s.goal.kind === kind && s.goal.target === target && Math.hypot(s.goal.x - x, s.goal.y - y) < 20) {
      s.goal.until = until ?? s.goal.until;
      return;
    }
    s.goal = { kind, x, y, label, score, target, since: this.gameTime, until };
    s.path = [];
    s.pathI = 0;
    s.needPath = !['hide', 'idle', 'talk'].includes(kind);
    s.stuck = 0;
    if (this.now < s.busyUntil && s.busyLabel !== 'Sleeping') s.busyUntil = 0;
    if (s.busyLabel === 'Sleeping' && score > 1.2) { s.busyUntil = 0; s.busyLabel = ''; }
  }

  private decide(s: Survivor) {
    if (this.now < s.busyUntil) return;
    s.busyLabel = '';
    this.consume(s);
    this.groupCare(s);
    if (this.now >= s.nextAmbitionCheck) {
      s.nextAmbitionCheck = this.now + 30000 + this.rng.range(0, 10000);
      this.updateAmbition(s);
      if (s.morale < 0.2 && this.rng.chance(0.3)) this.think(s, thought(this.rng, 'lowMorale'));
      else if (s.fear > 0.7 && this.rng.chance(0.3)) this.think(s, thought(this.rng, 'scared'));
      // groups break up when trust in the leader is gone
      const grp = this.groupOf(s);
      if (grp && grp.leader !== s.id && this.personMem(s, this.survivors[grp.leader]).trust < -0.2) {
        this.speak(s, line(this.rng, 'leaving'));
        this.leaveGroup(s, `lost faith in ${this.survivors[grp.leader].first}`);
      }
    }
    if (this.maybeBetray(s)) return;
    if (this.runPlot(s)) return;

    const g = s.goal;
    const needyNow = (s.water < 38 && this.count(s, 'drink') === 0) || (s.food < 32 && this.count(s, 'food') === 0) || s.energy < 15;
    // long stake-outs: keep at it until the time is up or needs win
    if (g && (g.kind === 'overwatch' || g.kind === 'ambush' || g.kind === 'holdout')) {
      if ((g.until && this.now > g.until) || needyNow || (this.dark > 0.85 && g.kind !== 'holdout')) {
        if (g.arrived) this.think(s, g.kind === 'ambush' ? 'Nobody\'s coming. Move on.' : 'Time to move.');
        s.goal = null;
      } else return;
    }
    if (g?.kind === 'fight') return;
    if (g?.kind === 'scout') {
      if (g.until && this.now < g.until) return;
      s.goal = s.resume && s.resume.kind !== 'scout' ? s.resume : null;
      s.resume = null;
      if (s.goal) { s.needPath = true; this.think(s, 'Looks clear enough. Moving in.'); }
      return;
    }
    if (g?.kind === 'flee') {
      if ((g.until && this.now > g.until) || (!s.path.length && !s.needPath && Math.hypot(g.x - s.x, g.y - s.y) < 8)) {
        const ch = this.chasers(s);
        if (!ch.length) { s.goal = null; this.think(s, 'Lost them… stay low and go round.'); }
        else if (ch.length <= 2 && s.health > 25) {
          // cornered: can't shake it, so turn and fight
          this.startFight(s, ch[0].id, true, 'cornered');
          this.think(s, 'It won\'t give up. Fine. Fight!');
        } else this.reactToZombies(s, ch);
      }
      return;
    }
    const reactive = g && ['approach', 'hide', 'avoid', 'follow', 'investigate', 'lootBody', 'holdup', 'crash'].includes(g.kind);
    if (reactive && g!.until && this.now > g!.until) s.goal = null;
    else if (reactive && !(s.water < 10 && this.count(s, 'drink') === 0)) {
      this.updateReactive(s);
      return;
    }

    const T = s.traits;
    const dark = this.dark;
    const drinks = this.count(s, 'drink');
    const foods = this.count(s, 'food');
    const thirst = clamp((60 - s.water) / 60, 0, 1);
    const hunger = clamp((60 - s.food) / 60, 0, 1);
    const cands: Goal[] = [];
    const mk = (kind: GoalKind, x: number, y: number, label: string, score: number, target = -1): Goal =>
      ({ kind, x, y, label, score, target, since: this.gameTime });

    // Water
    if (drinks === 0 && (s.water < 60 || this.hasEmptyBottle(s) && s.water < 85)) {
      const src = this.nearestWater(s);
      if (src) cands.push(mk('water', src.x, src.y, src.label, 0.35 + thirst * 1.6, src.id));
    }
    // Loot
    const lt = this.bestLootTarget(s);
    if (lt) {
      const score = 0.55 + T.greed * 0.3 + (foods === 0 ? hunger * 0.8 : 0) + (drinks === 0 ? thirst * 0.5 : 0);
      cands.push(mk('loot', lt.x, lt.y, lt.label, score, lt.b.id));
    }
    // Forage: hungry with nothing to eat, look for berries, mushrooms and wild apples nearby
    if (foods === 0 && s.food < 45) {
      const spot = this.forageSpot(s);
      if (spot) cands.push(mk('forage', spot.x, spot.y, spot.label, 0.3 + hunger * 1.1 * (s.archetype === 'Woodsman' ? 1.4 : 1) + (s.food < 20 ? 0.9 : 0)));
    }
    // Rest
    const nightRest = dark > 0.8 && (!this.has(s, (id) => !!ITEM_BY_ID[id]?.light) || T.caution > 0.6) && s.energy < 75;
    if (s.energy < 25 || nightRest) {
      const shelter = this.nearestShelter(s);
      const score = (s.energy < 25 ? 0.7 + (25 - s.energy) / 25 : 0) + (nightRest ? 0.75 + T.caution * 0.4 : 0);
      cands.push(mk('rest', shelter.x, shelter.y, shelter.label, score, shelter.id));
    }
    // Travel to another place
    const dest = g?.kind === 'travel' && g.target !== undefined ? { x: g.x, y: g.y, i: g.target, label: g.label } : this.chooseDestination(s);
    // planning ahead: fill up before a long walk if there is no water to carry
    if (dest && Math.hypot(dest.x - s.x, dest.y - s.y) > 1800 && s.water < 85 && this.count(s, 'drink') === 0 && !cands.some((c) => c.kind === 'water')) {
      const src = this.nearestWater(s);
      if (src && Math.hypot(src.x - s.x, src.y - s.y) < 500) cands.push(mk('water', src.x, src.y, 'Filling up before the long walk', 0.85, src.id));
    }
    if (dest) {
      const score = 0.4 + (lt ? 0 : 0.3) + (drinks === 0 && !cands.some((c) => c.kind === 'water') ? thirst * 1.2 : 0);
      cands.push(mk('travel', dest.x, dest.y, dest.label, score, dest.i));
    }
    for (const c of this.ambitionCandidates(s, needyNow || (thirst > 0.35 && drinks === 0) || (hunger > 0.4 && foods === 0), mk)) cands.push(c);
    const grp = this.groupOf(s);
    if (grp && grp.leader !== s.id) {
      // followers don't wander off on their own trips; they loot near the leader
      for (const c of cands) {
        if (c.kind === 'travel') c.score *= 0.2;
        if (c.kind === 'loot') {
          const L = this.survivors[grp.leader];
          c.score += Math.hypot(c.x - L.x, c.y - L.y) < 60 ? 0.15 : -0.5;
        }
      }
    }
    if (s.ambition?.kind === 'gearUp') for (const c of cands) if (c.kind === 'loot') c.score += 0.2;
    cands.push(mk('wander', s.x, s.y, 'Looking around', 0.1));
    // Whims: something catches their eye, they want a look from the hill, or they just need a minute
    if (this.now >= s.whimAt && !needyNow && !(grp && grp.leader !== s.id) && !this.chasers(s).length) {
      s.whimAt = this.now + this.rng.range(25000, 70000);
      if (this.whimBreather(s)) return;
      const w = this.whim(s, mk);
      if (w) cands.push(w);
    }

    // Commitment: a task already under way stays a candidate (people finish what they started)
    if (g && !reactive && ['loot', 'water', 'travel', 'rest', 'wander'].includes(g.kind) && !cands.some((c) => c.kind === g.kind && c.target === g.target)) {
      const stillValid = g.kind !== 'loot' || !(s.mem.buildings[g.target!] >= 0 && this.gameTime - s.mem.buildings[g.target!] < 3600 * 8);
      const same = cands.find((c) => c.kind === g.kind);
      if (stillValid) cands.push({ ...g, score: same ? same.score : 0.5 });
    }
    let best = cands[0];
    for (const c of cands) if (c.score > best.score) best = c;
    // People aren't argmax machines: between options that are about as good, mood picks.
    // Agitated, bored or impatient people are less predictable; urgent needs leave little room.
    {
      const m = s.mood;
      let temp = 0.05 + m.impatience * 0.07 + m.adrenaline * 0.05 + m.boredom * 0.06 + m.curiosity * 0.04;
      if (best.score > 1.4) temp *= 0.35;
      if (['water', 'forage', 'rest'].includes(best.kind) && best.score > 0.9) temp = 0.0001;
      const near = cands.filter((c) => c.score > best.score - 0.4);
      if (near.length > 1) {
        const w = near.map((c) => Math.exp((c.score - best.score) / temp));
        let r = this.rng.next() * w.reduce((a, b) => a + b, 0);
        for (let k = 0; k < near.length; k++) { r -= w[k]; if (r <= 0) { best = near[k]; break; } }
      }
    }
    // Hysteresis: keep doing the current thing unless something is clearly better.
    if (g && g.kind === best.kind && g.target === best.target) return;
    if (g && !reactive) {
      const cur = cands.find((c) => c.kind === g.kind && c.target === g.target);
      const progress = Math.hypot(g.x - s.x, g.y - s.y) < 60 ? 0.25 : 0;
      if (cur && cur.score + 0.3 + progress > best.score) return;
    }
    if (best.kind === 'wander') {
      const p = this.landNear(s.x + this.rng.range(-120, 120), s.y + this.rng.range(-120, 120));
      best.x = p.x;
      best.y = p.y;
    }
    const stake = best.kind === 'overwatch' ? this.rng.range(120000, 260000) : best.kind === 'ambush' ? this.rng.range(100000, 220000) : best.kind === 'holdout' ? this.rng.range(90000, 200000) : 0;
    this.setGoal(s, best.kind, best.x, best.y, best.label, best.score, best.target, stake ? this.now + stake : best.kind === 'investigate' ? this.now + 120000 : undefined);
    if (best.kind === 'travel' && Math.hypot(best.x - s.x, best.y - s.y) > 1200 && this.rng.chance(0.6)) {
      s.busyUntil = this.now + this.rng.range(1500, 4000);
      s.busyLabel = s.inv.some((i) => i.id === 'map' || i.id === 'compass') ? 'Checking the map' : 'Getting bearings';
    }
    this.narrateGoal(s, best);
  }

  private narrateGoal(s: Survivor, g: Goal) {
    switch (g.kind) {
      case 'water':
        this.think(s, s.water < 30 ? thought(this.rng, 'thirsty') : 'Should fill up while I can.');
        break;
      case 'rest':
        this.think(s, this.dark > 0.7 ? thought(this.rng, 'night') : thought(this.rng, 'tired'));
        break;
      case 'travel': {
        const st = this.world.settlements[g.target!];
        const died = s.mem.deaths.find((d) => d.settlement === g.target);
        if (died) this.think(s, s.traits.bravery > 0.6 ? `Back to ${st.name}. My gear is still there.` : `${st.name}… last time I died there. Careful this time.`);
        else if (s.mem.tips[g.target!]) this.think(s, `Someone said ${st.name} still has loot.`);
        else if (st.kind === 'military') this.think(s, 'The base. That\'s where the real gear is.');
        else if (st.kind === 'hunting') this.think(s, 'Hunting camp. Rifles, maybe. Quiet out there.');
        else this.think(s, s.food < 40 ? thought(this.rng, 'hungry') : `Heading for ${st.name}.`);
        if (s.lastDest !== g.target) this.addLog('event', [s.id], `${s.first} sets off toward ${st.name}.`);
        s.lastDest = g.target;
        break;
      }
      case 'loot':
        if (this.rng.chance(0.3)) this.think(s, thought(this.rng, 'explore'));
        break;
      case 'investigate':
        if (g.label.startsWith('Climbing')) this.think(s, this.rng.pick(['Let me get up there and have a look around.', 'High ground. I want to see what\'s out there.', 'Up the hill. Quick look.']));
        else if (g.label.startsWith('Checking')) this.think(s, this.rng.pick(['What\'s that over there?', 'Hm. Worth a look.', 'Just a quick look, then I\'m gone.', 'Something over there…']));
        excite(s, 0.3);
        break;
    }
  }

  private updateReactive(s: Survivor) {
    const g = s.goal!;
    const o = g.target !== undefined && g.target >= 0 ? this.survivors[g.target] : null;
    switch (g.kind) {
      case 'approach': {
        if (!o || !o.alive || o.convo) { s.goal = null; return; }
        const d = Math.hypot(o.x - s.x, o.y - s.y);
        if ((s.aware[o.id] ?? 0) < 0.5 && d > 40) { this.think(s, 'Lost sight of them.'); s.goal = null; return; }
        if (d < 15) { this.startConvo(s, o); return; }
        if (!g.arrived && d < 60 && d > 20) { g.arrived = true; if (this.callOut(s, o)) return; }
        if (Math.hypot(g.x - o.x, g.y - o.y) > 12) { g.x = o.x; g.y = o.y; if (d > 45) s.needPath = true; }
        break;
      }
      case 'holdup': {
        if (!o || !o.alive || o.convo) { s.goal = null; return; }
        const d = Math.hypot(o.x - s.x, o.y - s.y);
        if ((s.aware[o.id] ?? 0) < 0.4 && d > 30) { this.think(s, 'Lost them.'); s.goal = null; return; }
        if (d < 13) { this.startHoldup(s, o); return; }
        if (Math.hypot(g.x - o.x, g.y - o.y) > 8) { g.x = o.x; g.y = o.y; if (d > 45) s.needPath = true; }
        break;
      }
      case 'follow': {
        if (!o || !o.alive) { s.goal = null; return; }
        if ((s.aware[o.id] ?? 0) < 0.3) { this.think(s, 'Lost them.'); s.goal = null; return; }
        if ((o.aware[s.id] ?? 0) >= 1 && this.rng.chance(0.5)) {
          this.think(s, 'They spotted me. Back off.');
          s.goal = null;
          return;
        }
        const d = Math.hypot(o.x - s.x, o.y - s.y);
        if (d > 90) { g.x = o.x; g.y = o.y; s.needPath = true; } else { s.path = []; }
        break;
      }
      case 'hide': {
        if (o && (s.aware[o.id] ?? 0) < 0.2) {
          this.think(s, 'They\'re gone. Move on.');
          s.goal = null;
        }
        break;
      }
      case 'avoid':
      case 'investigate':
      case 'crash':
      case 'lootBody':
        if (!s.path.length && !s.needPath && Math.hypot(g.x - s.x, g.y - s.y) < 6) {
          if (g.kind === 'investigate' && g.label.startsWith('Climbing')) {
            s.busyUntil = this.now + this.rng.range(6000, 14000);
            s.busyLabel = 'Scanning the horizon';
            this.perceive(s, 0.5);
          } else if (g.kind === 'investigate' && g.label.startsWith('Checking') && this.rng.chance(0.4)) {
            this.think(s, this.rng.pick(['Nothing. Waste of time.', 'Huh. Nothing.', 'Already picked clean.']));
          }
          s.goal = null;
        }
        break;
    }
  }

  private consume(s: Survivor) {
    const cold = s.warmth < 38 || (s.warmth < 46 && this.dark > 0.6) || (s.wet > 0.55 && this.dark > 0.4);
    if (cold && !this.nearFire(s.x, s.y, 8) && !this.chasers(s).length && !s.combat) {
      const strangers = this.survivors.some((o) => o !== s && o.alive && (s.aware[o.id] ?? 0) >= 1 && (!s.group || o.group !== s.group));
      const risk = this.dark > 0.5 ? s.traits.caution : 0;
      if (!strangers && (risk < 0.75 || s.warmth < 22) && this.lightFire(s)) return;
    }
    if (s.bleeding > 0 && !this.chasers(s).length) {
      const it = s.inv.find((i) => i.id === 'bandage') ?? s.inv.find((i) => i.id === 'rag');
      if (it) {
        s.inv.splice(s.inv.indexOf(it), 1);
        if (it.id === 'bandage' || this.rng.chance(0.7)) s.bleeding = 0; else s.bleeding *= 0.4;
        s.busyUntil = this.now + 4000;
        s.busyLabel = it.id === 'bandage' ? 'Bandaging a wound' : 'Tying rags around a wound';
        this.think(s, s.bleeding ? 'Still bleeding… need a proper bandage.' : 'Bleeding\'s stopped. Thank God.');
        return;
      }
      if (s.bleeding > 0.5 && this.rng.chance(0.2)) this.think(s, 'I\'m bleeding out. Need rags, anything!');
    }
    if (s.infection > 0.12) {
      const it = s.inv.find((i) => i.id === 'antibiotics');
      if (it) {
        s.inv.splice(s.inv.indexOf(it), 1);
        s.infection = 0;
        s.busyUntil = this.now + 2500;
        s.busyLabel = 'Taking antibiotics';
        this.addLog('event', [s.id], `${s.first} beats the infection with antibiotics.`);
        return;
      }
    }
    if (s.water < 65) {
      const it = s.inv.find((i) => ITEM_BY_ID[i.id]?.cat === 'drink' && !(ITEM_BY_ID[i.id]?.refillWater && i.cond <= 0));
      if (it) {
        const d = ITEM_BY_ID[it.id];
        if (d.refillWater) {
          const amt = Math.min(d.refillWater * it.cond, 100 - s.water);
          s.water += amt;
          it.cond = Math.max(0, it.cond - amt / d.refillWater);
        } else {
          s.water += d.water ?? 0;
          s.food += d.food ?? 0;
          s.inv.splice(s.inv.indexOf(it), 1);
        }
        s.busyUntil = this.now + 2500;
        s.busyLabel = `Drinking ${d.name}`;
        return;
      }
    }
    if (s.food < 65) {
      const opener = this.has(s, (id) => !!ITEM_BY_ID[id]?.opener);
      const foods = s.inv.filter((i) => ITEM_BY_ID[i.id]?.cat === 'food');
      foods.sort((a, b) => (ITEM_BY_ID[a.id].needsOpener && !opener ? 1 : 0) - (ITEM_BY_ID[b.id].needsOpener && !opener ? 1 : 0));
      const it = foods[0];
      if (it) {
        const d = ITEM_BY_ID[it.id];
        let f = d.food ?? 0;
        if (d.needsOpener && !opener) {
          f *= 0.55;
          this.think(s, `No opener. Smashing the ${d.name.toLowerCase()} open on a rock…`);
        }
        s.food = Math.min(100, s.food + f);
        s.water = Math.min(100, s.water + (d.water ?? 0));
        s.inv.splice(s.inv.indexOf(it), 1);
        s.busyUntil = this.now + 4000;
        s.busyLabel = `Eating ${d.name}`;
        return;
      }
    }
    if (s.health < 60) {
      const it = s.inv.find((i) => (ITEM_BY_ID[i.id]?.heal ?? 0) > 0);
      if (it) {
        s.health = Math.min(100, s.health + ITEM_BY_ID[it.id].heal!);
        s.inv.splice(s.inv.indexOf(it), 1);
        s.busyUntil = this.now + 3000;
        s.busyLabel = `Using ${ITEM_BY_ID[it.id].name}`;
      }
    }
  }

  private hasEmptyBottle(s: Survivor) {
    return s.inv.some((i) => ITEM_BY_ID[i.id]?.refillWater && i.cond < 0.5);
  }

  private inAvoid(s: Survivor, x: number, y: number) {
    s.mem.avoid = s.mem.avoid.filter((a) => a.until > this.gameTime);
    return s.mem.avoid.some((a) => Math.hypot(a.x - x, a.y - y) < a.r);
  }

  private nearestWater(s: Survivor) {
    let best: { x: number; y: number; id: number; label: string } | null = null, bd = Infinity;
    // like a player who knows the map: every village has a pump, even ones not seen yet this life
    const thirsty = s.water < 50 && this.count(s, 'drink') === 0;
    const known = thirsty
      ? [...new Set([...s.mem.water, ...this.world.pois.filter((p) => p.kind !== 'fuelPump' && Math.hypot(p.x - s.x, p.y - s.y) < 2500).map((p) => p.id)])]
      : s.mem.water;
    for (const id of known) {
      const p = this.world.pois[id];
      const d = Math.hypot(p.x - s.x, p.y - s.y) * (this.inAvoid(s, p.x, p.y) ? 3 : 1);
      if (d < bd) { bd = d; best = { x: p.x, y: p.y, id: 1000 + id, label: `Going to the ${p.kind === 'well' ? 'well' : 'water pump'} in ${this.placeName(p.x, p.y)}` }; }
    }
    // no pump in reach: look for a stream or lake on the map
    if (!best && thirsty) {
      for (let r = 60; r <= 900 && !best; r += 60) {
        for (let k = 0; k < 16; k++) {
          const a = (k / 16) * Math.PI * 2;
          const x = s.x + Math.cos(a) * r, y = s.y + Math.sin(a) * r;
          const g = this.world.ground[tileIndexAt(x, y)];
          if (g === Ground.River || g === Ground.Lake) { s.mem.natural.push({ x, y }); if (s.mem.natural.length > 12) s.mem.natural.shift(); break; }
        }
      }
    }
    for (let k = 0; k < s.mem.natural.length; k++) {
      const p = s.mem.natural[k];
      // natural water is a fallback: unboiled water is risky, cautious people prefer pumps
      const d = Math.hypot(p.x - s.x, p.y - s.y) * (1.3 + s.traits.caution);
      if (d < bd) { bd = d; best = { x: p.x, y: p.y, id: 2000 + k, label: `Going to drink from the water near ${this.placeName(p.x, p.y)}` }; }
    }
    return best;
  }

  private bestLootTarget(s: Survivor) {
    let best: { b: Building; x: number; y: number; label: string } | null = null, bs = 0;
    for (const key in s.mem.buildings) {
      const id = +key;
      const last = s.mem.buildings[id];
      if (last >= 0 && this.gameTime - last < 3600 * 8) continue;
      const b = this.world.buildings[id];
      const bx = b.x, by = b.y;
      const d = Math.hypot(bx - s.x, by - s.y);
      if (d > 450) continue;
      if (this.inAvoid(s, bx, by)) continue;
      let v = TYPE_VALUE[b.type] ?? 1;
      const hungry = (s.food < 45 && this.count(s, 'food') === 0) || (s.water < 45 && this.count(s, 'drink') === 0);
      if (hungry) v *= ['house', 'woodHouse', 'apartment', 'shop'].includes(b.type) ? 2 : 0.4;
      if (s.archetype === 'Woodsman' && (b.type === 'huntingStand' || b.type === 'huntingShack')) v *= 2;
      if (b.doorOpen && Math.hypot(bx - s.x, by - s.y) < 40) v *= 0.4; // they can see it's been opened
      const score = v / (1 + d / 70);
      if (score > bs) {
        bs = score;
        best = { b, x: bx, y: by, label: `Searching ${aTypeLabel(b.type)} in ${this.placeName(bx, by)}` };
      }
    }
    return best;
  }

  private nearestShelter(s: Survivor) {
    const fire = this.fires.find((f) => f.owner === s.id && f.until > this.gameTime + 1800 && Math.hypot(f.x - s.x, f.y - s.y) < 40);
    if (fire) return { x: fire.x + 1.5, y: fire.y + 1, id: -1, label: 'Sleeping by the campfire' };
    let best: Building | null = null, bd = 350;
    for (const b of this.buildingsNear(s.x, s.y, 350)) {
      if (s.mem.buildings[b.id] === undefined) continue;
      if (b.type === 'huntingStand' || b.type === 'watchtower' || b.type === 'silo' || b.type === 'tent' || b.type === 'garageRow') continue;
      const bx = b.x, by = b.y;
      const d = Math.hypot(bx - s.x, by - s.y) * (b.type === 'shed' || b.type === 'woodHouse' || b.type === 'huntingShack' ? 0.8 : 1);
      if (d < bd) { bd = d; best = b; }
    }
    if (best) {
      const bx = best.x, by = best.y;
      return { x: bx, y: by, id: best.id, label: `Bedding down in ${aTypeLabel(best.type)}` };
    }
    return { x: s.x, y: s.y, id: -1, label: 'Sleeping rough under the trees' };
  }

  /** Like a human player: they know the map, but not what's left in each place. */
  private chooseDestination(s: Survivor) {
    const T = s.traits;
    const ambition = clamp(0.25 + this.gearScore(s) / 10 + T.bravery * 0.35 + (s.lives - 1) * 0.1, 0, 1.6);
    const cur = this.settlementOf(s.x, s.y);
    let best = -1, bs = 0;
    this.world.settlements.forEach((st, i) => {
      if (i === cur) return;
      let v = ({ city: 1.5, town: 1.25, village: 1, industrial: 0.9, military: 0.4 + ambition * (T.bravery + T.greed), airfield: 0.4 + ambition * (T.bravery + T.greed) * 1.1, farm: 0.65, hunting: 0.75, castle: 0.35, radio: 0.3 + ambition * 0.4, wreck: 0.6 } as Record<string, number>)[st.kind] ?? 0.5;
      if (s.archetype === 'Woodsman' && st.kind === 'hunting') v *= 2.2;
      if (s.ambition?.kind === 'military' && s.ambition.target === i && this.gearScore(s) >= 3) v *= 3;
      if (s.ambition?.kind === 'woodsman' && st.kind === 'hunting') v *= 1.6;
      if (s.ambition?.kind === 'settle' && (st.kind === 'town' || st.kind === 'military')) v *= 0.4;
      // Needs come first: hungry or thirsty people head for houses and water pumps
      const need = Math.max(clamp((50 - s.water) / 50, 0, 1) * (this.count(s, 'drink') ? 0.3 : 1), clamp((45 - s.food) / 45, 0, 1) * (this.count(s, 'food') ? 0.3 : 1));
      if (need > 0) v *= st.kind === 'town' || st.kind === 'village' ? 1 + need * 2 : 1 - need * 0.8;
      if (s.archetype === 'Hermit' && (st.kind === 'town' || st.kind === 'military')) v *= 0.4;
      const last = s.mem.settlements[i];
      if (last !== undefined) v *= clamp((this.gameTime - last) / (3600 * 12), 0.08, 1);
      if (s.mem.tips[i] && this.gameTime - s.mem.tips[i] < 3600 * 10) v *= 1.6;
      const died = s.mem.deaths.filter((d) => d.settlement === i && this.gameTime - d.t < GAME_DAY * 2);
      if (died.length) v *= T.bravery > 0.65 && T.caution < 0.5 ? 1.3 : 0.25 + (1 - T.caution) * 0.3;
      if (this.inAvoid(s, st.x, st.y)) v *= 0.15;
      const d = Math.hypot(st.x - s.x, st.y - s.y);
      // Ambitious survivors favour the rich north-west
      const tier = 1 - Math.hypot(st.x, st.y) / (MAP_TILES * TILE * 1.414);
      v *= 1 + tier * ambition * 0.8;
      // nobody sensible heads into the frozen north-west in a hoodie
      const wildness = clamp(1 - (st.x + st.y) / MAP_METERS, 0, 1);
      const ins = this.insulation(s).ins;
      if (wildness > 0.35 && ins < 2.2) v *= clamp(1 - (wildness - 0.35) * (2.2 - ins), 0.08, 1);
      v *= this.rng.range(0.75, 1.25);
      const score = v / (1 + d / (1100 * (1 - 0.6 * clamp((50 - Math.min(s.water, s.food)) / 50, 0, 1))));
      if (score > bs) { bs = score; best = i; }
    });
    if (best < 0) return null;
    const st = this.world.settlements[best];
    const p = this.landNear(st.x + this.rng.range(-st.r * 0.3, st.r * 0.3), st.y + this.rng.range(-st.r * 0.3, st.r * 0.3));
    return { x: p.x, y: p.y, i: best, label: `Travelling to ${st.name}` };
  }

  private landNear(x: number, y: number) {
    const max = MAP_TILES * TILE - 10;
    for (let k = 0; k < 30; k++) {
      const px = clamp(x + (k ? this.rng.range(-k * 8, k * 8) : 0), 10, max);
      const py = clamp(y + (k ? this.rng.range(-k * 8, k * 8) : 0), 10, max);
      if (this.walkable(px, py)) return { x: px, y: py };
    }
    return { x: clamp(x, 10, max), y: clamp(y, 10, max) };
  }

  private walkable(x: number, y: number) {
    const g = this.world.ground[tileIndexAt(x, y)];
    return g !== Ground.Sea && g !== Ground.Lake && g !== Ground.Rock;
  }

  // ---------------------------------------------------------------- movement

  private computePath(s: Survivor) {
    s.needPath = false;
    const g = s.goal;
    if (!g) return;
    const w = this.world;
    const N = MAP_TILES;
    // how careful they feel right now bends their usual route: scared people hug the trees,
    // impatient or desperate people cut straight across open fields
    const dc = s.traits.caution - s.base.caution;
    const r = { road: Math.max(0.6, s.route.road * (1 + dc * 0.6)), open: Math.max(0.75, s.route.open * (1 + dc * 0.9)), forest: Math.max(0.7, s.route.forest * (1 - dc * 0.2)) };
    const cautious = g.kind === 'follow' || g.kind === 'avoid' ? 0.5 : 0;
    const zs = s.zSeen.filter((z) => this.now - z.at < 90000);
    const zPenalty = (x: number, y: number) => {
      if (!zs.length) return 0;
      const mx = (x + 0.5) * NAV_CELL * TILE, my = (y + 0.5) * NAV_CELL * TILE;
      let p = 0;
      for (const z of zs) {
        const d = Math.hypot(mx - z.x, my - z.y);
        if (d < 22) p += 8; else if (d < 40) p += 2.5;
      }
      return p;
    };
    const cost = (x: number, y: number) => cost0(x, y) + zPenalty(x, y);
    const cost0 = (x: number, y: number) => {
      const i = y * NAV_CELL * N + x * NAV_CELL;
      const gr = w.ground[i];
      if (gr === Ground.Sea || gr === Ground.Lake && !w.road[i]) return Infinity;
      if (gr === Ground.Rock) return 9;
      if (w.road[i]) return r.road;
      if (gr === Ground.River) return 7;
      if (w.bmap[i]) return 1.4;
      if (gr === Ground.Forest) return r.forest - cautious * 0.2;
      if (gr === Ground.Marsh) return 2.2;
      return r.open + cautious;
    };
    // short hop with nothing in the way: just walk straight there
    if (Math.hypot(g.x - s.x, g.y - s.y) < 45 && this.clearLine(s.x, s.y, g.x, g.y)) {
      s.path = [{ x: g.x, y: g.y }];
      s.pathI = 0;
      return;
    }
    const minCost = Math.min(r.road, r.forest - 0.1, r.open, 1) * 0.9;
    const sx = clamp(Math.floor(s.x / TILE / NAV_CELL), 0, NAV_GRID - 1), sy = clamp(Math.floor(s.y / TILE / NAV_CELL), 0, NAV_GRID - 1);
    const gx = clamp(Math.floor(g.x / TILE / NAV_CELL), 0, NAV_GRID - 1), gy = clamp(Math.floor(g.y / TILE / NAV_CELL), 0, NAV_GRID - 1);
    const p = this.nav.find(sx, sy, gx, gy, cost, 120000, minCost);
    if (!p) {
      s.path = [{ x: g.x, y: g.y }];
      s.pathI = 0;
      return;
    }
    const pts: { x: number; y: number }[] = [];
    for (let k = 1; k < p.length; k++) {
      if (k % 2 && k !== p.length - 1) continue;
      const i = p[k];
      pts.push({ x: ((i % NAV_GRID) + 0.5) * NAV_CELL * TILE, y: (Math.floor(i / NAV_GRID) + 0.5) * NAV_CELL * TILE });
    }
    if (p[p.length - 1] === gy * NAV_GRID + gx) pts.push({ x: g.x, y: g.y });
    // drop waypoints that lie behind us (grid cell centres), which caused the back-and-forth shuffle
    while (pts.length > 1 && Math.hypot(pts[1].x - s.x, pts[1].y - s.y) <= Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) + 0.5) pts.shift();
    // skip ahead to the furthest waypoint we can walk to in a straight line
    let skip = 0;
    for (let k = Math.min(pts.length - 1, 6); k > 0; k--) if (this.clearLine(s.x, s.y, pts[k].x, pts[k].y)) { skip = k; break; }
    s.path = pts.slice(skip);
    s.pathI = 0;
  }

  /** True when the straight walk between two points crosses no water, rock or building walls. */
  clearLine(ax: number, ay: number, bx: number, by: number) {
    const d = Math.hypot(bx - ax, by - ay);
    const n = Math.ceil(d / 2);
    const startB = this.world.bmap[tileIndexAt(ax, ay)], endB = this.world.bmap[tileIndexAt(bx, by)];
    for (let k = 1; k < n; k++) {
      const x = ax + ((bx - ax) * k) / n, y = ay + ((by - ay) * k) / n;
      const i = tileIndexAt(x, y);
      const gr = this.world.ground[i];
      if (gr === Ground.Sea || gr === Ground.Lake || gr === Ground.Rock || gr === Ground.River) return false;
      const b = this.world.bmap[i];
      if (b && b !== startB && b !== endB) return false;
    }
    return true;
  }

  private act(s: Survivor, dt: number) {
    if (s.convo) { s.pace = 'still'; return; }
    if (s.goal?.kind === 'fight') { this.combatAct(s, dt); return; }
    if (this.now < s.busyUntil) { s.pace = 'still'; return; }
    if (s.busyLabel) this.finishBusy(s);
    const g = s.goal;
    if (!g) { s.pace = 'still'; this.lookAround(s, dt); return; }

    // pace
    const dark = this.dark;
    const T = s.traits;
    let pace: Survivor['pace'] = 'jog';
    const inTown = this.settlementOf(s.x, s.y) >= 0;
    if (g.kind === 'hide') pace = 'still';
    else if (g.kind === 'follow') pace = Math.hypot(g.x - s.x, g.y - s.y) < 100 ? 'crouch' : 'walk';
    else if (g.kind === 'investigate') { const dd = Math.hypot(g.x - s.x, g.y - s.y); pace = dd > 70 ? (T.caution > 0.75 ? 'walk' : 'jog') : T.caution > 0.5 ? 'crouch' : 'walk'; }
    else if (g.kind === 'approach') pace = Math.hypot(g.x - s.x, g.y - s.y) < 60 ? 'walk' : 'jog';
    else if (g.kind === 'avoid') pace = T.caution > 0.7 ? 'sprint' : 'jog';
    else if (g.kind === 'loot' && inTown && Math.hypot(g.x - s.x, g.y - s.y) < (T.caution > 0.6 ? 60 : 30)) pace = 'walk'; // house to house at a walk
    else if (g.kind === 'holdup') {
      const o = this.survivors[g.target!];
      const dd = Math.hypot(g.x - s.x, g.y - s.y);
      const slow = o && o.speed < 2;
      pace = dd > 70 || !slow ? 'jog' : (o && (o.aware[s.id] ?? 0) < 1) ? 'crouch' : 'walk';
    } else if (g.kind === 'escort') {
      const L = this.survivors[g.target!];
      const dd = Math.hypot(L.x - s.x, L.y - s.y);
      pace = dd > 35 ? 'jog' : L.pace === 'still' ? 'walk' : L.pace === 'sprint' ? 'sprint' : L.pace;
    } else if ((g.kind === 'ambush' || g.kind === 'overwatch') && Math.hypot(g.x - s.x, g.y - s.y) < 90) pace = 'walk';
    if (g.arrived && (g.kind === 'overwatch' || g.kind === 'ambush' || g.kind === 'holdout')) {
      s.pace = g.kind === 'overwatch' ? 'crouch' : 'still';
      s.light = false;
      const h = g.kind === 'holdout' ? null : this.hotspots[g.target!];
      if (h && this.rng.chance(0.01)) s.heading = Math.atan2(h.y - s.y, h.x - s.x) + this.rng.range(-0.6, 0.6);
      return;
    }
    // a leader waits for stragglers
    const grp = this.groupOf(s);
    if (grp && grp.leader === s.id && pace === 'jog' && this.mates(s).some((m) => Math.hypot(m.x - s.x, m.y - s.y) > 70)) pace = 'walk';
    if (g.kind === 'flee') pace = s.energy > 8 ? 'sprint' : 'jog';
    if (s.energy < 15 && pace === 'jog') pace = 'walk';
    // nervous near the infected: slow down and stay low
    // exposed in an open field: nervous people make a dash for the next cover
    if (pace === 'jog' && !grp && s.energy > 35 && T.caution > 0.62 && ['travel', 'loot', 'water', 'investigate'].includes(g.kind) && this.exposed(s)) pace = 'sprint';
    // now and then people stop and look over their shoulder, more often when on edge
    if ((pace === 'jog' || pace === 'walk') && ['travel', 'loot', 'water', 'forage'].includes(g.kind) && this.rng.chance(dt * (0.003 + T.caution * 0.01 + s.mood.adrenaline * 0.02))) {
      s.busyUntil = this.now + this.rng.range(1200, 4000);
      s.busyLabel = this.rng.chance(0.7) ? 'Looking back' : 'Listening';
      s.heading += Math.PI + this.rng.range(-0.9, 0.9);
      s.pace = 'still';
      s.speed = 0;
      return;
    }
    if ((pace === 'jog' || pace === 'walk') && g.kind !== 'flee' && this.horde.zombies.some((z) => z.state !== 'dead' && z.state !== 'chase' && Math.hypot(z.x - s.x, z.y - s.y) < 45)) pace = 'crouch';
    s.pace = pace;
    s.light = dark > 0.6 && pace !== 'crouch' && pace !== 'still' && this.has(s, (id) => !!ITEM_BY_ID[id]?.light)
      && !(T.caution > 0.8 && dark < 0.95);

    if (g.kind === 'hide') {
      const o = g.target! >= 0 ? this.survivors[g.target!] : null;
      if (o) s.heading = Math.atan2(o.y - s.y, o.x - s.x);
      else this.lookAround(s, dt);
      return;
    }
    if (g.kind === 'scout') {
      s.pace = 'crouch';
      s.speed = 0;
      const st = this.world.settlements[g.target!];
      if (st && this.rng.chance(dt * 0.6)) s.heading = Math.atan2(st.y - s.y, st.x - s.x) + this.rng.range(-0.7, 0.7);
      return;
    }
    // about to walk into a town or base: careful people stop short and watch it first
    if ((g.kind === 'travel' || g.kind === 'loot') && !s.group && this.dark < 0.85) {
      const n = this.nearestSettlement(s.x, s.y);
      const big = n.s.kind !== 'hunting' && n.s.kind !== 'farm' && n.s.kind !== 'castle';
      const edge = n.d < n.s.r + 140 && n.d > n.s.r * 0.75;
      const last = s.mem.scouted[n.i] ?? -1e9;
      if (big && edge && this.gameTime - last > 3600 * 3) s.mem.scouted[n.i] = this.gameTime; // one decision per approach
      if (big && edge && this.gameTime - last > 3600 * 3 && this.rng.next() < T.caution * 0.9 + 0.1 - (s.archetype === 'Daredevil' ? 0.5 : 0)) {
        const resume = g;
        s.goal = { kind: 'scout', x: s.x, y: s.y, label: `Watching ${n.s.name} before going in`, score: 1.2, target: n.i, since: this.gameTime, until: this.now + this.rng.range(8000, 8000 + T.caution * 25000) };
        s.resume = resume;
        s.heading = Math.atan2(n.s.y - s.y, n.s.x - s.x);
        this.think(s, n.s.kind === 'military' || n.s.kind === 'airfield' ? 'Wait. Check the towers and the tents first.' : `${n.s.name}. Watch for movement first.`);
        return;
      }
    }
    // close to a moving person: steer straight at them instead of re-planning paths every second
    const mover = ['approach', 'holdup', 'escort', 'follow'].includes(g.kind) && g.target !== undefined && g.target >= 0 ? this.survivors[g.target] : null;
    if (mover && mover.alive) {
      const dd = Math.hypot(mover.x - s.x, mover.y - s.y);
      if (dd < 45 && this.clearLine(s.x, s.y, mover.x, mover.y)) {
        s.needPath = false;
        const tx = g.kind === 'escort' ? g.x : mover.x, ty = g.kind === 'escort' ? g.y : mover.y;
        s.path = g.kind === 'follow' ? [] : [{ x: tx, y: ty }];
        s.pathI = 0;
      }
    }
    if (s.needPath) return;
    if (s.pathI >= s.path.length) {
      this.arrive(s);
      return;
    }
    const tgt = s.path[s.pathI];
    const dx = tgt.x - s.x, dy = tgt.y - s.y;
    const d = Math.hypot(dx, dy);
    const gr = this.world.ground[tileIndexAt(s.x, s.y)];
    const terr = this.world.road[tileIndexAt(s.x, s.y)] ? 1.05 : gr === Ground.Forest ? 0.85 : gr === Ground.Marsh ? 0.6 : gr === Ground.River ? 0.35 : gr === Ground.Field ? 0.92 : 1;
    const slope = (heightAt(this.world, s.x + Math.cos(s.heading) * 4, s.y + Math.sin(s.heading) * 4) - heightAt(this.world, s.x, s.y)) / 4;
    const slopeMul = clamp(1 - Math.max(0, slope) * 1.5, 0.45, 1.1);
    const sp = PACE_SPEED[s.pace] * terr * slopeMul * (s.health < 30 ? 0.7 : 1) * (s.pace === 'crouch' ? 1 : s.gait);
    s.speed = sp;
    if (d < 1.5) { s.pathI++; return; }
    const ang = Math.atan2(dy, dx);
    s.heading = ang;
    const mv = Math.min(d, sp * dt);
    s.x += Math.cos(ang) * mv;
    s.y += Math.sin(ang) * mv;

    // stuck detection
    s.stuck += dt;
    if (s.stuck > 6) {
      if (Math.hypot(s.x - s.lastX, s.y - s.lastY) < 2) { s.goal = null; s.path = []; }
      s.stuck = 0;
      s.lastX = s.x;
      s.lastY = s.y;
    }
  }

  private arrive(s: Survivor) {
    const g = s.goal!;
    const w = this.world;
    switch (g.kind) {
      case 'loot': {
        const b = w.buildings[g.target!];
        const recent = b.lastSearched >= 0 && this.gameTime - b.lastSearched < 3600 * 2;
        if (b.doorOpen && recent && b.loot.length === 0) {
          this.think(s, thought(this.rng, 'looted'));
          s.mem.buildings[b.id] = this.gameTime;
          if (s.traits.caution > 0.6) {
            s.mem.avoid.push({ x: s.x, y: s.y, r: 60, until: this.gameTime + 1800, why: 'someone looted it just now' });
            this.setGoal(s, 'hide', s.x, s.y, 'Someone was just here. Listening…', 1.1, -1, this.now + 10000);
          } else s.goal = null;
          return;
        }
        if (!b.doorOpen) this.sounds.push({ x: s.x, y: s.y, r: 35, kind: 'door', src: s.id, at: this.now });
        b.doorOpen = true;
        s.busyUntil = this.now + (3500 + Math.min(b.w * b.d, 600) * 18) * (s.traits.greed > 0.6 ? 1.2 : 1);
        s.busyLabel = `Searching ${typeLabel(b.type)}`;
        return;
      }
      case 'water': {
        s.busyUntil = this.now + 5000;
        s.busyLabel = g.target! >= 2000 ? 'Drinking from the water' : 'Drinking at the pump';
        return;
      }
      case 'rest': {
        s.busyUntil = this.now + clamp((95 - s.energy) / 0.14, 20, 600) * 1000;
        s.busyLabel = 'Sleeping';
        this.think(s, thought(this.rng, 'rest'));
        return;
      }
      case 'forage': {
        s.busyUntil = this.now + this.rng.range(12000, 22000);
        s.busyLabel = 'Foraging';
        return;
      }
      case 'crash': {
        const c = this.crashes.find((x) => x.id === g.target);
        if (c && c.loot.length) {
          const taken = this.takeItems(s, c.loot);
          if (taken.length) {
            this.addLog('loot', [s.id], `${s.first} picks through the helicopter wreck: ${taken.map(itemName).join(', ')}.`);
            this.think(s, 'Military gear. This was worth it.');
          }
        } else this.think(s, 'Someone got here first.');
        s.goal = null;
        return;
      }
      case 'lootBody': {
        const b = this.bodies.find((x) => x.id === g.target);
        if (b && b.inv.length) {
          const taken = this.takeItems(s, b.inv);
          if (taken.length) {
            this.addLog('loot', [s.id], `${s.first} searched the body of ${b.name} and took ${taken.map(itemName).join(', ')}.`);
            if (b.survivor === s.id) this.think(s, 'Got some of my old gear back.');
          }
        }
        s.goal = null;
        return;
      }
      case 'investigate':
        this.think(s, 'Nothing here… or they\'re hiding.');
        s.goal = null;
        return;
      case 'overwatch':
      case 'ambush':
      case 'holdout': {
        if (!g.arrived) {
          g.arrived = true;
          s.path = [];
          const h = g.kind === 'holdout' ? null : this.hotspots[g.target!];
          if (h) s.heading = Math.atan2(h.y - s.y, h.x - s.x);
          this.think(s, g.kind === 'holdout' ? 'Home, for now. Keep quiet.' : thought(this.rng, g.kind));
          if (g.kind === 'overwatch') this.addLog('event', [s.id], `${s.first} settles in on high ground above ${h?.name}, watching.`);
          if (g.kind === 'ambush' && this.lastStake.get(s.id) !== g.target) this.addLog('event', [s.id], `${s.first} takes up a hidden position overlooking ${h?.name}.`);
          this.lastStake.set(s.id, g.target!);
        }
        return;
      }
      case 'escort':
        s.path = [];
        return;
      case 'flee':
        s.path = [];
        return;
      case 'hunt':
        this.think(s, `No sign of ${this.survivors[g.target!]?.first}. They were here, though.`);
        s.goal = null;
        return;
      case 'approach':
      case 'follow':
      case 'holdup':
        return;
      default:
        s.goal = null;
    }
  }

  private finishBusy(s: Survivor) {
    const label = s.busyLabel;
    s.busyLabel = '';
    const g = s.goal;
    if (label.startsWith('Searching') && g?.kind === 'loot') {
      const b = this.world.buildings[g.target!];
      const had = b.loot.length;
      const taken = this.takeItems(s, b.loot);
      b.lastSearched = this.gameTime;
      s.mem.buildings[b.id] = this.gameTime;
      const place = this.placeName(s.x, s.y);
      if (taken.length) {
        this.addLog('loot', [s.id], `${s.first} searched ${aTypeLabel(b.type)} in ${place}: ${taken.map(itemName).join(', ')}.`);
        const notable = taken.find((id) => (ITEM_BY_ID[id]?.rarity ?? 0) >= 2);
        if (notable) {
          this.think(s, `${itemName(notable)}! Today is a good day.`);
          excite(s, 0.6, 0.1);
          this.mateCovets(s, notable);
        }
      } else if (had === 0) {
        this.think(s, thought(this.rng, 'looted'));
      }
      s.goal = null;
    } else if (label.startsWith('Drinking at') || label.startsWith('Drinking from')) {
      s.water = 100;
      for (const it of s.inv) if (ITEM_BY_ID[it.id]?.refillWater) it.cond = 1;
      s.goal = null;
    } else if (label === 'Foraging') {
      // forests and tree lines feed you; open meadows less so; and it's lean pickings in the cold north
      const g = this.world.ground[tileIndexAt(s.x, s.y)];
      const wild = clamp(1 - (s.x + s.y) / MAP_METERS, 0, 1);
      const luck = (g === Ground.Forest ? 0.75 : 0.5) * (1 - wild * 0.5) * (s.archetype === 'Woodsman' ? 1.3 : 1);
      if (this.rng.next() < luck) {
        const gain = this.rng.range(12, 24);
        s.food = Math.min(100, s.food + gain);
        s.water = Math.min(100, s.water + gain * 0.2);
        this.think(s, this.rng.pick(['Berries. Not much, but it\'s something.', 'Mushrooms. Hope these are the right ones.', 'Wild apples. Sour, but food.']));
      } else this.think(s, 'Nothing here worth eating.');
      s.goal = null;
    } else if (label === 'Sleeping') {
      s.goal = null;
      this.onWake(s);
    }
  }

  /** Choose what to take, the way a player would: needs first, then upgrades, then valuables. */
  private takeItems(s: Survivor, pile: LootItem[]): string[] {
    const taken: string[] = [];
    const cap = () => this.carryCap(s) - this.carried(s);
    const want = (id: string): number => {
      const d = ITEM_BY_ID[id];
      if (!d) return 0;
      const T = s.traits;
      switch (d.cat) {
        case 'food': return this.count(s, 'food') < 4 ? 10 : this.count(s, 'food') < 6 + s.traits.greed * 4 ? 1.6 : 0;
        case 'drink': return this.count(s, 'drink') < 3 ? 10 : this.count(s, 'drink') < 5 ? 1.6 : 0;
        case 'backpack': {
          const curBest = Math.max(0, ...s.inv.map((i) => ITEM_BY_ID[i.id]?.capacity ?? 0));
          return (d.capacity ?? 0) > curBest ? 12 : 0;
        }
        case 'medical': return s.bleeding > 0 || (id === 'antibiotics' && s.infection > 0) ? 12 : this.count(s, 'medical') < 4 ? 6 : 0;
        case 'weapon': return s.inv.some((i) => ITEM_BY_ID[i.id]?.cat === 'weapon') ? 2 + d.rarity : 9 + T.bravery * 2 - (s.archetype === 'Good Samaritan' ? 4 : 0);
        case 'ammo': return s.inv.some((i) => GUNS_BY_CAL[id]?.includes(i.id)) ? ((s.ammo[id] ?? 0) < 60 ? 9 : 1) : (s.inv.filter((i) => i.id === id).length < 2 ? 2 + T.greed : 0);
        case 'clothing':
          if ((s.warmth < 50 || clamp(1 - (s.x + s.y) / MAP_METERS, 0, 1) > 0.3) && (CLOTHES[id]?.[0] ?? 0) > Math.max(0, ...s.inv.map((i) => CLOTHES[i.id]?.[0] ?? 0))) return 9;
          // layering: a second warm layer is worth carrying too
          if ((CLOTHES[id]?.[0] ?? 0) >= 1.4 && this.insulation(s).ins < 3) return 6;
          if (this.weather.rain > 0.3 && (CLOTHES[id]?.[1] ?? 0) > 0.5 && !s.inv.some((i) => (CLOTHES[i.id]?.[1] ?? 0) > 0.5)) return 8;
          return s.inv.some((i) => i.id === id) ? 0 : s.inv.filter((i) => ITEM_BY_ID[i.id]?.cat === 'clothing').length < 2 ? 5 + d.rarity : 1;
        case 'tool':
          if (d.opener && !s.inv.some((i) => ITEM_BY_ID[i.id]?.opener)) return 8;
          if (d.light && !s.inv.some((i) => ITEM_BY_ID[i.id]?.light)) return 7;
          if (s.inv.some((i) => i.id === id)) return 0;
          return 2 + d.rarity + T.greed * 2;
        case 'fuel': return 1 + T.greed;
        default: return T.greed * 2;
      }
    };
    const order = [...pile].sort((a, b) => want(b.id) - want(a.id));
    for (const it of order) {
      const d = ITEM_BY_ID[it.id];
      if (!d) continue;
      const wv = want(it.id);
      if (wv < 1.5) continue;
      if (d.cat === 'backpack') {
        // swap packs: drop the old one
        const old = s.inv.find((i) => ITEM_BY_ID[i.id]?.cat === 'backpack');
        if (old) { s.inv.splice(s.inv.indexOf(old), 1); pile.push(old); }
      } else if (d.kg > cap()) continue;
      s.inv.push(it);
      pile.splice(pile.indexOf(it), 1);
      taken.push(it.id);
    }
    this.convertAmmo(s);
    return taken;
  }

  // ---------------------------------------------------------------- conversations

  private tone(s: Survivor, o: Survivor): Tone {
    const m = this.personMem(s, o);
    const T = s.traits;
    if (m.trust < -0.35) return 'hostile';
    if (s.health < 40 && T.bravery < 0.5 || this.visibleThreat(o) > 0.5 && T.bravery < 0.4) return 'scared';
    if (m.trust > 0.3 || T.sociability > 0.75 && T.caution < 0.5) return 'warm';
    if (T.caution > 0.7 || this.visibleThreat(o) > 0.4) return 'wary';
    return 'neutral';
  }

  private startConvo(a: Survivor, b: Survivor) {
    if (a.convo || b.convo || !b.alive) return;
    const ma = this.personMem(a, b), mb = this.personMem(b, a);
    const rng = this.rng;
    const lines: ConvoLine[] = [];
    const ta = this.tone(a, b);
    // A opens
    if (ma.knowsName && ma.met > 0) lines.push({ who: a.id, text: line(rng, ma.trust >= 0 ? 'remember_good' : 'remember_bad', ta, { name: b.first }) });
    else lines.push({ who: a.id, text: line(rng, 'callout', ta) });

    // B decides whether to engage
    b.aware[a.id] = Math.max(b.aware[a.id] ?? 0, 1);
    const TB = b.traits;
    const desperateB = (b.water < 25 && this.count(b, 'drink') === 0 ? 0.5 : 0) + (b.food < 20 && this.count(b, 'food') === 0 ? 0.3 : 0);
    const accept = TB.sociability * 0.7 + mb.trust * 0.7 + desperateB - TB.caution * 0.45 - this.visibleThreat(a) * 0.4 + rng.range(0, 0.4);
    const tb = this.tone(b, a);
    if (accept < 0.25) {
      lines.push({
        who: b.id, text: line(rng, 'callout', tb === 'scared' ? 'scared' : 'hostile'),
        fx: () => {
          ma.trust -= 0.1;
          mb.lastEncounterReal = this.now;
          const ang = Math.atan2(b.y - a.y, b.x - a.x);
          const p = this.landNear(b.x + Math.cos(ang) * 200, b.y + Math.sin(ang) * 200);
          b.mem.avoid.push({ x: a.x, y: a.y, r: 100, until: this.gameTime + 3600, why: `stranger approached` });
          this.addLog('event', [a.id, b.id], `${b.first} refuses to talk to ${a.first} and backs away.`);
          this.think(b, tb === 'scared' ? 'Too risky. Get out of here.' : 'I don\'t trust them.');
          this.think(a, 'Fine. Suit yourself.');
          this.endConvo(a);
          this.setGoal(b, 'avoid', p.x, p.y, `Backing away from ${this.callName(b, a)}`, 1.3, a.id);
        },
      });
    } else {
      lines.push({ who: b.id, text: mb.knowsName && mb.met > 0 ? line(rng, mb.trust >= 0 ? 'remember_good' : 'remember_bad', tb, { name: a.first }) : line(rng, 'reply', tb) });
      // introductions
      if (!ma.knowsName || !mb.knowsName) {
        lines.push({ who: a.id, text: `I'm ${a.first}.`, fx: () => { mb.knowsName = true; } });
        lines.push({ who: b.id, text: TB.caution > 0.8 && TB.honesty < 0.4 ? 'Call me… Ivan.' : `${b.first}.`, fx: () => { ma.knowsName = true; } });
      }
      // needs
      for (const [asker, giver] of [[a, b], [b, a]] as [Survivor, Survivor][]) {
        const needWater = asker.water < 40 && this.count(asker, 'drink') === 0;
        const needFood = asker.food < 35 && this.count(asker, 'food') === 0;
        if (!needWater && !needFood) continue;
        const cat = needWater ? 'drink' : 'food';
        lines.push({ who: asker.id, text: line(rng, needWater ? 'ask_water' : 'ask_food') });
        const spare = giver.inv.find((i) => ITEM_BY_ID[i.id]?.cat === cat && !(ITEM_BY_ID[i.id]?.refillWater && i.cond <= 0));
        const gm = this.personMem(giver, asker);
        const willing = giver.traits.generosity * 0.9 + gm.trust * 0.4 + (this.count(giver, cat) > 1 ? 0.3 : -0.2) + rng.range(-0.15, 0.15);
        if (spare && willing > 0.5) {
          lines.push({
            who: giver.id, text: line(rng, 'give', 'neutral', { item: itemName(spare.id).toLowerCase() }),
            fx: () => {
              const idx = giver.inv.indexOf(spare);
              if (idx >= 0) {
                giver.inv.splice(idx, 1);
                asker.inv.push(spare);
                this.personMem(asker, giver).trust += 0.45;
                gm.trust += 0.1;
                this.addLog('event', [giver.id, asker.id], `${giver.first} gives ${itemName(spare.id)} to ${asker.first}.`);
                scar(asker, 'helped');
              }
            },
          });
          lines.push({ who: asker.id, text: line(rng, 'thanks') });
        } else {
          lines.push({ who: giver.id, text: line(rng, 'refuse'), fx: () => { this.personMem(asker, giver).trust -= 0.05; } });
        }
      }
      // information: true tips, or self-serving lies
      for (const [teller, listener] of [[a, b], [b, a]] as [Survivor, Survivor][]) {
        const TT = teller.traits;
        if (rng.next() > TT.sociability * 0.8 + 0.15) continue;
        const lieChance = TT.greed * (1 - TT.honesty);
        const target = teller.goal?.kind === 'travel' ? teller.goal.target! : -1;
        if (target >= 0 && rng.next() < lieChance) {
          const st = this.world.settlements[target];
          lines.push({
            who: teller.id, text: line(rng, 'warn_place', 'neutral', { place: st.name }),
            fx: () => {
              const lm = this.personMem(listener, teller);
              if (rng.next() < 0.4 + lm.trust * 0.5) {
                listener.mem.avoid.push({ x: st.x, y: st.y, r: st.r, until: this.gameTime + 3600 * 6, why: `${teller.first} warned me` });
              }
            },
          });
          continue;
        }
        const pumpId = teller.mem.water.find((id) => !listener.mem.water.includes(id));
        if (pumpId !== undefined && (listener.water < 70 || rng.chance(0.5))) {
          const p = this.world.pois[pumpId];
          lines.push({
            who: teller.id, text: line(rng, 'share_water', 'neutral', { place: this.placeName(p.x, p.y) }),
            fx: () => { if (!listener.mem.water.includes(pumpId)) listener.mem.water.push(pumpId); },
          });
          continue;
        }
        const fresh = Object.entries(teller.mem.settlements).filter(([, t]) => this.gameTime - t > 3600 * 4).map(([i]) => +i);
        const goodTip = this.world.settlements.findIndex((_, i) => teller.mem.settlements[i] !== undefined && !fresh.includes(i) && i !== this.settlementOf(teller.x, teller.y));
        if (goodTip >= 0 && rng.chance(0.4)) {
          const st = this.world.settlements[goodTip];
          // honest people tell you a place they've already picked through, liars send you nowhere useful
          lines.push({
            who: teller.id, text: TT.honesty > 0.5 ? `I already cleared most of ${st.name}. Don't bother.` : line(rng, 'share_loot', 'neutral', { place: st.name }),
            fx: () => {
              if (TT.honesty > 0.5) listener.mem.settlements[goodTip] = this.gameTime;
              else listener.mem.tips[goodTip] = this.gameTime;
            },
          });
        }
      }
      // where are you going
      if (rng.chance(0.5)) {
        lines.push({ who: a.id, text: line(rng, 'ask_where') });
        const ambitious = b.traits.bravery > 0.6 || this.gearScore(b) > 4;
        lines.push({ who: b.id, text: line(rng, ambitious ? 'going_nw' : 'going_wander') });
      }
      if (this.dark > 0.6 && rng.chance(0.5)) lines.push({ who: a.id, text: line(rng, 'night') });
      else if (this.weather.rain > 0.5 && rng.chance(0.5)) lines.push({ who: b.id, text: line(rng, 'rain') });
      // teaming up
      const groupScore = (x: Survivor, y: Survivor) => {
        const mx = this.personMem(x, y);
        const loner = x.archetype === 'Hermit' || x.archetype === 'Paranoid' ? 0.45 : 0;
        const size = (this.groupOf(x)?.members.length ?? 1) + (this.groupOf(y)?.members.length ?? 1);
        return x.traits.sociability * 0.6 + (x.ambition?.kind === 'company' ? 0.45 : 0) + mx.trust * 0.7 + x.fear * 0.25
          + (x.morale < 0.35 ? 0.15 : 0) - loner - (size > 4 ? 2 : 0) + rng.range(0, 0.3);
      };
      const already = a.group && a.group === b.group;
      if (!already && groupScore(a, b) > 0.78) {
        lines.push({ who: a.id, text: line(rng, 'propose') });
        if (groupScore(b, a) > 0.62) {
          lines.push({ who: b.id, text: line(rng, 'accept'), fx: () => { ma.trust = clamp(ma.trust + 0.2, -1, 1); mb.trust = clamp(mb.trust + 0.2, -1, 1); } });
          lines.push({
            who: a.id, text: line(rng, 'follow_me'),
            fx: () => {
              ma.met++; mb.met++;
              ma.lastEncounterReal = mb.lastEncounterReal = this.now;
              this.formGroup(a, b);
            },
          });
          const c0: Convo = { id: this.nextConvo++, a: a.id, b: b.id, lines, i: 0, nextAt: this.now };
          this.beginConvo(c0, a, b);
          return;
        }
        lines.push({ who: b.id, text: line(rng, 'decline') });
      }
      const warm = (x: Survivor, y: Survivor) => this.personMem(x, y).trust > -0.1 && x.traits.sociability > 0.3;
      lines.push({ who: a.id, text: line(rng, warm(a, b) ? 'farewell_warm' : 'farewell_cold') });
      lines.push({
        who: b.id, text: line(rng, warm(b, a) ? 'farewell_warm' : 'farewell_cold'),
        fx: () => {
          ma.trust = clamp(ma.trust + 0.15, -1, 1);
          mb.trust = clamp(mb.trust + 0.15, -1, 1);
          ma.met++;
          mb.met++;
          ma.lastEncounterReal = mb.lastEncounterReal = this.now;
          this.addLog('event', [a.id, b.id], `${a.first} and ${b.first} talked near ${this.placeName(a.x, a.y)} and parted ways.`);
          this.considerBackstab(a, b);
          this.considerBackstab(b, a);
        },
      });
    }

    const c: Convo = { id: this.nextConvo++, a: a.id, b: b.id, lines, i: 0, nextAt: this.now };
    this.beginConvo(c, a, b);
  }

  private beginConvo(c: Convo, a: Survivor, b: Survivor) {
    this.convos.set(c.id, c);
    a.convo = b.convo = c.id;
    a.goal = { kind: 'talk', x: a.x, y: a.y, label: `Talking with ${this.callName(a, b)}`, score: 2, target: b.id, since: this.gameTime };
    b.goal = { kind: 'talk', x: b.x, y: b.y, label: `Talking with ${this.callName(b, a)}`, score: 2, target: a.id, since: this.gameTime };
    a.path = [];
    b.path = [];
    b.busyUntil = 0;
    b.busyLabel = '';
    this.addLog('event', [a.id, b.id], `${a.first} approaches ${b.first} near ${this.placeName(a.x, a.y)}.`);
  }

  private runConvo(c: Convo) {
    const a = this.survivors[c.a], b = this.survivors[c.b];
    if (!a.alive || !b.alive || a.convo !== c.id || b.convo !== c.id) {
      this.convos.delete(c.id);
      if (a.convo === c.id) a.convo = 0;
      if (b.convo === c.id) b.convo = 0;
      return;
    }
    a.heading = Math.atan2(b.y - a.y, b.x - a.x);
    b.heading = Math.atan2(a.y - b.y, a.x - b.x);
    if (this.now < c.nextAt) return;
    if (c.i >= c.lines.length) {
      this.convos.delete(c.id);
      a.convo = b.convo = 0;
      a.goal = null;
      b.goal = null;
      a.nextThink = b.nextThink = this.now + 500;
      return;
    }
    const L = c.lines[c.i++];
    const sp = this.survivors[L.who];
    this.speak(sp, L.text);
    L.fx?.();
    c.nextAt = this.now + 1800 + L.text.length * 45 + this.rng.range(0, 700);
  }

  private endConvo(s: Survivor) {
    if (!s.convo) return;
    const c = this.convos.get(s.convo);
    if (c) {
      const other = this.survivors[c.a === s.id ? c.b : c.a];
      other.convo = 0;
      if (other.goal?.kind === 'talk') other.goal = null;
      this.convos.delete(c.id);
    }
    s.convo = 0;
    if (s.goal?.kind === 'talk') s.goal = null;
  }

  // ================================================================ Stage 5: cold, wet, fire, events

  /** Outside air temperature (°C) here and now. */
  airTemp(x: number, y: number) {
    const w = this.weather;
    const h = heightAt(this.world, x, y);
    const hour = ((this.gameTime % 86400) + 86400) % 86400 / 3600;
    const daily = Math.cos(((hour - 15) / 24) * Math.PI * 2); // warmest mid-afternoon
    // the further north-west, the colder (on top of altitude): the north is no place for a hoodie
    const wild = clamp(1 - (x + y) / MAP_METERS, 0, 1);
    return 11 + daily * 5 - w.rain * 4 - w.wind * 3 - w.cloud * 1.5 - h / 70 - wild * wild * 15;
  }

  private insulation(s: Survivor) {
    let ins = 0, rainproof = 0;
    for (const it of s.inv) {
      const v = CLOTHES[it.id];
      if (v) { ins += v[0]; rainproof = Math.max(rainproof, v[1]); }
    }
    return { ins: Math.min(ins, 5), rainproof };
  }

  private indoors(s: Survivor) {
    return this.world.bmap[tileIndexAt(s.x, s.y)] > 0;
  }

  nearFire(x: number, y: number, r = 6) {
    return this.fires.find((f) => Math.hypot(f.x - x, f.y - y) < r && f.until > this.gameTime) ?? null;
  }

  private thermal(s: Survivor, dt: number) {
    const air = this.airTemp(s.x, s.y);
    const { ins, rainproof } = this.insulation(s);
    const inside = this.indoors(s);
    const fire = this.nearFire(s.x, s.y);
    const rain = this.weather.rain;
    // wetness: rain soaks you unless you're under a roof or in rain gear; fire and shelter dry you
    if (rain > 0.05 && !inside) s.wet = Math.min(1, s.wet + dt * rain * 0.004 * (1 - rainproof));
    if (this.world.ground[tileIndexAt(s.x, s.y)] === Ground.River) s.wet = Math.min(1, s.wet + dt * 0.05);
    s.wet = Math.max(0, s.wet - dt * (fire ? 0.01 : inside ? 0.002 : rain < 0.05 ? 0.0008 : 0));
    const exertion = s.pace === 'sprint' ? 6 : s.pace === 'jog' ? 4 : s.pace === 'walk' ? 1.5 : 0;
    const feels = air + ins * 3.2 + exertion + (inside ? 5 : 0) + (fire ? 14 : 0) - s.wet * 9 + (s.busyLabel === 'Sleeping' ? -2 : 0);
    // body warmth (0 hypothermic .. 100 hot); comfortable around 60
    const target = clamp(40 + feels * 2.2, 0, 100);
    s.warmth += (target - s.warmth) * dt * 0.004;
    s.warmth = clamp(s.warmth, 0, 100);
    if (s.warmth < 20) {
      s.health -= dt * (20 - s.warmth) * 0.004;
      s.energy -= dt * 0.01;
      if (this.rng.chance(dt * 0.008)) this.think(s, s.wet > 0.5 ? 'Soaked and freezing. I need a fire.' : 'So cold… can\'t feel my fingers.');
    }
  }

  /** Light a campfire: warmth, drying, cooking light, and a beacon others can see at night. */
  private lightFire(s: Survivor) {
    const m = s.inv.find((i) => i.id === 'matches' || i.id === 'flare');
    if (!m) return false;
    if (m.id === 'flare' || this.rng.chance(0.25)) s.inv.splice(s.inv.indexOf(m), 1);
    this.fires.push({ x: s.x + Math.cos(s.heading) * 1.2, y: s.y + Math.sin(s.heading) * 1.2, until: this.gameTime + 3600 * 2.5, owner: s.id });
    if (this.fires.length > 60) this.fires.shift();
    s.busyUntil = this.now + 6000;
    s.busyLabel = 'Lighting a campfire';
    this.think(s, this.dark > 0.5 ? 'A small fire. Worth the risk to stay warm.' : 'Get a fire going and dry off.');
    this.addLog('event', [s.id], `${s.first} lights a campfire near ${this.placeName(s.x, s.y)}.`);
    return true;
  }

  /** Random helicopter crashes: smoke and noise for kilometres, military loot, infected soldiers. */
  private maybeCrash() {
    if (this.gameTime < this.nextCrashAt) return;
    this.nextCrashAt = this.gameTime + 3600 * this.rng.range(3, 7);
    const S = MAP_METERS;
    for (let k = 0; k < 60; k++) {
      // mostly over the wilder north and west
      const x = this.rng.range(S * 0.05, S * 0.85), y = this.rng.range(S * 0.05, S * 0.8);
      const g = this.world.ground[tileIndexAt(x, y)];
      if (g !== Ground.Grass && g !== Ground.Field) continue;
      if (this.world.tree[tileIndexAt(x, y)]) continue;
      if (this.world.bmap[tileIndexAt(x, y)]) continue;
      const loot: LootItem[] = [];
      const pool = ['akm', 'svd', 'sks', 'ammo762', 'ammo762', 'ammo762', 'helmet', 'platecarrier', 'gorka', 'milpack', 'mre', 'mre', 'morphine', 'saline', 'antibiotics', 'binoculars', 'radio', 'compass'];
      for (let n = this.rng.int(5, 9); n > 0; n--) loot.push({ id: this.rng.pick(pool), cond: this.rng.range(0.4, 1) });
      const c: Crash = { id: this.nextCrash++, x, y, t: this.gameTime, heading: this.rng.range(0, Math.PI * 2), loot };
      this.crashes.push(c);
      if (this.crashes.length > 6) this.crashes.shift();
      this.fires.push({ x: x + 3, y, until: this.gameTime + 3600 * 3, owner: -1 });
      this.horde.spawnAt(x, y, 6, 1);
      this.horde.hear(x, y, 600);
      this.addLog('system', [], `A military helicopter has crashed near ${this.placeName(x, y)}. Black smoke rises over the trees.`);
      for (const s of this.survivors) {
        if (!s.alive) continue;
        const d = Math.hypot(s.x - x, s.y - y);
        if (d > 5500) continue;
        s.mem.beliefs.push({ kind: 'heard', x, y, t: this.gameTime, what: 'helicopter crash' });
        this.reactToCrash(s, c, d);
      }
      return;
    }
  }

  private reactToCrash(s: Survivor, c: Crash, d: number) {
    if (s.combat || s.convo || s.goal?.kind === 'flee') return;
    const T = s.traits;
    this.think(s, d < 1200 ? `A helicopter just came down, ${compassWord(s.x, s.y, c.x, c.y)}!` : 'Was that… a crash? Smoke on the horizon.');
    const want = T.greed * 0.5 + T.bravery * 0.4 + (this.hasGun(s) ? 0.3 : -0.2) + (s.ambition?.kind === 'gearUp' || s.ambition?.kind === 'military' ? 0.25 : 0) - d / 7000 + this.rng.range(0, 0.3);
    if (want > 0.6) {
      this.setGoal(s, 'crash', c.x, c.y, 'Heading for the helicopter crash', 1.3, c.id, this.now + 600000);
      this.addLog('event', [s.id], `${s.first} heads for the helicopter crash.`);
    } else if (T.caution > 0.6) {
      s.mem.avoid.push({ x: c.x, y: c.y, r: 500, until: this.gameTime + 3600 * 6, why: 'the crash site will draw a crowd' });
    }
  }

  // ================================================================ Stage 3: combat, injuries, the infected

  zombieHit(z: Zombie, s: Survivor) {
    if (!s.alive) return;
    const wolf = z.kind === 'wolf';
    if (this.rng.chance(wolf ? 0.25 : 0.3)) return; // swing missed
    // someone facing the infected (not running from it) has an even chance to block or dodge
    const facing = Math.abs(angDiff(Math.atan2(z.y - s.y, z.x - s.x), s.heading)) < 1.2;
    // a lunging wolf is much harder to fend off than a shambling infected
    if ((s.goal?.kind === 'fight' || (facing && s.pace !== 'sprint')) && this.rng.chance(wolf ? 0.35 : 0.5)) {
      if (this.rng.chance(0.15)) this.think(s, 'Blocked it!');
      return;
    }
    const dmg = wolf ? this.rng.range(4, 8) : this.rng.range(3, 7);
    this.hurt(s, dmg, wolf ? 'wolves' : 'the infected', -2, wolf
      ? { bleed: this.rng.chance(0.35) ? this.rng.range(0.15, 0.4) : 0 }
      : { bleed: this.rng.chance(0.1) ? this.rng.range(0.08, 0.25) : 0, infect: this.rng.chance(0.025) });
    if (s.alive && s.goal?.kind !== 'fight' && s.goal?.kind !== 'flee') this.reactToZombies(s, this.chasers(s));
  }

  /** Infected currently chasing this survivor. */
  chasers(s: Survivor): Zombie[] {
    return this.horde.zombies.filter((z) => z.state === 'chase' && z.target === s.id && Math.hypot(z.x - s.x, z.y - s.y) < 70);
  }

  hurt(s: Survivor, dmg: number, cause: string, by: number, opts: { bleed?: number; infect?: boolean } = {}) {
    if (!s.alive) return;
    s.health -= dmg;
    if (opts.bleed) s.bleeding = Math.min(2.5, s.bleeding + opts.bleed);
    if (opts.infect && s.infection === 0) s.infection = 0.02;
    s.lastHurtBy = by;
    s.lastHurtAt = this.now;
    s.fear = clamp(s.fear + dmg / 120, 0, 1);
    s.morale = clamp(s.morale - dmg / 300, 0, 1);
    this.blood.push({ x: s.x + this.rng.range(-0.6, 0.6), y: s.y + this.rng.range(-0.6, 0.6), at: this.gameTime });
    if (this.blood.length > 260) this.blood.shift();
    if (s.busyLabel === 'Sleeping') { s.busyUntil = 0; s.busyLabel = ''; }
    if (s.health <= 0) { this.die(s, cause, by); return; }
    if (dmg > 4 && this.rng.chance(0.35) && this.now - s.thoughtAt > 1500) {
      const ow = this.rng.pick(['Agh!', 'Argh!', 'Damn it!', 'Ah, God!', 'Get off me!']);
      s.lines.push({ text: ow, at: this.now });
      if (s.lines.length > 5) s.lines.shift();
      this.sounds.push({ x: s.x, y: s.y, r: 35, kind: 'shout', src: s.id, at: this.now });
    }
    if (by >= 0) this.onShotAt(s, this.survivors[by], true);
  }

  private hasGun(s: Survivor) {
    return !!bestGun(s.inv, s.ammo);
  }

  startFight(s: Survivor, target: number, zombie: boolean, reason: string) {
    if (s.convo) this.endConvo(s);
    const tx = zombie ? this.horde.zombies.find((z) => z.id === target) : this.survivors[target];
    if (!tx) return;
    s.combat = { target, zombie, since: this.now, lastSeen: this.now, lastX: tx.x, lastY: tx.y, nextAttack: this.now + this.rng.range(200, 900), reason };
    excite(s, 0.6, 0.7);
    if (!zombie) { const v = tx as Survivor; scar(v, 'shotAt'); excite(v, 0.6, 0.8); }
    s.goal = { kind: 'fight', x: tx.x, y: tx.y, label: zombie ? 'Fighting off the infected' : `Fighting ${this.callName(s, tx as Survivor)}`, score: 3, target, since: this.gameTime };
    s.path = [];
    s.needPath = false;
    s.busyUntil = 0;
    s.busyLabel = '';
  }

  private endFight(s: Survivor) {
    s.combat = null;
    if (s.goal?.kind === 'fight') s.goal = null;
  }

  flee(s: Survivor, fx: number, fy: number, label: string, dist = 200) {
    if (s.convo) this.endConvo(s);
    s.combat = null;
    const a = Math.atan2(s.y - fy, s.x - fx) + this.rng.range(-0.5, 0.5);
    const p = this.landNear(s.x + Math.cos(a) * dist, s.y + Math.sin(a) * dist);
    this.setGoal(s, 'flee', p.x, p.y, label, 3, -1, this.now + 45000);
  }

  private reactToZombies(s: Survivor, chasers: Zombie[]) {
    if (!chasers.length || s.convo && this.convos.get(s.convo)?.lines.length === 0) return;
    const T = s.traits;
    const n = chasers.length;
    const melee = bestMelee(s.inv);
    const gun = bestGun(s.inv, s.ammo);
    const nearest = chasers.reduce((a, b) => (Math.hypot(a.x - s.x, a.y - s.y) < Math.hypot(b.x - s.x, b.y - s.y) ? a : b));
    // Most people stand and fight the infected (even bare-handed, a few blows to the head do it).
    // Cowards run, and anyone runs from a whole pack or when badly hurt.
    const coward = this.isCoward(s);
    const wolves = chasers.some((z) => z.kind === 'wolf');
    if (wolves) this.think(s, gun ? 'Wolves! Shoot them!' : 'Wolves! Can\'t outrun them, back against something and fight!');
    // you can't outrun a wolf pack, so even cowards stand their ground
    const overwhelmed = !wolves && n >= (gun ? 6 : melee.id === 'fists' ? 3 : 4);
    if ((!coward || wolves) && !overwhelmed && (s.health > 30 || wolves)) {
      this.startFight(s, nearest.id, true, 'infected');
      if (!wolves) this.think(s, n > 1 ? `${n} of them. Stand and fight!` : melee.id === 'fists' ? 'Just one. Go for the head.' : `Just one. The ${melee.name} will do.`);
      return;
    }
    this.flee(s, chasers.reduce((a, z) => a + z.x, 0) / n, chasers.reduce((a, z) => a + z.y, 0) / n, 'Running from the infected', 140);
    this.think(s, n > 1 ? 'Too many of them! Run!' : 'Infected! Get away, break line of sight!');
  }

  isCoward(s: Survivor) {
    const T = s.traits;
    return T.bravery < 0.33 || (T.bravery < 0.45 && T.caution > 0.75) || s.fear > 0.85;
  }

  /** Someone shot at / hit this survivor. */
  private onShotAt(s: Survivor, by: Survivor, hit: boolean) {
    if (!s.alive || !by) return;
    s.aware[by.id] = Math.max(s.aware[by.id] ?? 0, 1.2);
    const m = this.personMem(s, by);
    m.trust = -1;
    m.lastX = by.x; m.lastY = by.y; m.lastT = this.gameTime;
    if (!m.note) m.note = 'shot at me';
    if (s.combat && !s.combat.zombie && s.combat.target === by.id) return;
    if (s.convo) this.endConvo(s);
    const T = s.traits;
    const armed = this.hasGun(s);
    const nerve = T.bravery + s.morale * 0.4 - s.fear * 0.6 + (s.grudges.includes(by.id) ? 0.3 : 0) + (s.health > 60 ? 0.1 : -0.2);
    if (armed && nerve > 0.25) {
      this.startFight(s, by.id, false, 'returning fire');
      this.think(s, hit ? 'I\'m hit! Where is that coming from?!' : 'Someone\'s shooting at me! Return fire!');
    } else {
      this.flee(s, by.x, by.y, `Running from ${this.callName(s, by)}'s gunfire`, 240);
      this.think(s, hit ? 'I\'m hit… get out, get OUT!' : 'Shots! Get down and run!');
    }
    // the group backs each other up
    for (const mate of this.mates(s)) {
      if (Math.hypot(mate.x - s.x, mate.y - s.y) > 160 || mate.combat) continue;
      mate.aware[by.id] = Math.max(mate.aware[by.id] ?? 0, 1.1);
      this.personMem(mate, by).trust = -1;
      if (this.hasGun(mate) && mate.traits.bravery + mate.morale * 0.3 - mate.fear * 0.5 > 0.2) {
        this.startFight(mate, by.id, false, `defending ${s.first}`);
        this.addLog('combat', [mate.id, by.id], `${mate.first} returns fire on ${by.first} to cover ${s.first}.`);
      } else this.flee(mate, by.x, by.y, `Running from ${this.callName(mate, by)}'s gunfire`, 220);
    }
  }

  private gunSound(s: Survivor, loud: number) {
    this.sounds.push({ x: s.x, y: s.y, r: loud, kind: 'gunshot', src: s.id, at: this.now });
    this.horde.hear(s.x, s.y, loud * 0.42);
  }

  /** Movement + attacks while fighting. */
  private combatAct(s: Survivor, dt: number) {
    const c = s.combat;
    if (!c) { s.goal = null; return; }
    const T = s.traits;
    if (s.health < 28 && s.fear > 0.45) {
      this.think(s, 'I can\'t take another hit. Get out!');
      this.flee(s, c.lastX, c.lastY, 'Retreating, badly hurt', 220);
      return;
    }
    // ---- fighting the infected
    if (c.zombie) {
      let z = this.horde.zombies.find((q) => q.id === c.target && q.state !== 'dead');
      if (!z) {
        const next = this.chasers(s)[0];
        if (!next) { this.endFight(s); this.think(s, 'Clear. Breathe…'); return; }
        z = next;
        c.target = z.id;
      }
      const d = Math.hypot(z.x - s.x, z.y - s.y);
      c.lastX = z.x; c.lastY = z.y; c.lastSeen = this.now;
      const gun = bestGun(s.inv, s.ammo);
      const melee = bestMelee(s.inv);
      const pack = this.chasers(s).length;
      // gunfire draws every infected for half a kilometre, so melee unless swarmed or hurt
      const useGun = !!gun && (z.kind === 'wolf' || pack >= 3 || s.health < 50 || (melee.id === 'fists' && pack >= 2 && d > 5));
      s.heading = Math.atan2(z.y - s.y, z.x - s.x);
      if (useGun && d < 45) {
        s.pace = 'still';
        if (this.now >= c.nextAttack) {
          c.nextAttack = this.now + gun!.rate * 1000 * this.rng.range(0.9, 1.4);
          this.fire(s, gun!, z.x, z.y, (hitDmg) => {
            z!.health -= hitDmg;
            if (z!.health <= 0) this.killZombie(s, z!, gun!.id);
          }, d, z.speed > 4 ? 0.75 : 1);
        }
        return;
      }
      if (d > 1.7) {
        this.steer(s, z.x, z.y, d > 4 ? 'sprint' : 'walk', dt);
        return;
      }
      s.pace = 'still';
      if (this.now >= c.nextAttack) {
        c.nextAttack = this.now + melee.rate * 1000 * this.rng.range(0.9, 1.3);
        if (this.rng.chance(0.8)) {
          // every landed blow goes for the head: bare fists take 8, a hatchet 2
          z.health -= melee.id === 'fists' ? 7.5 : melee.dmg * this.rng.range(0.85, 1.2);
          if (z.health <= 0) this.killZombie(s, z, melee.id);
        }
      }
      return;
    }
    // ---- fighting another survivor
    const t = this.survivors[c.target];
    if (!t?.alive) {
      this.endFight(s);
      s.morale = clamp(s.morale + (T.honesty > 0.6 ? -0.1 : 0.05), 0, 1);
      this.think(s, T.honesty > 0.6 ? 'It\'s over. God forgive me.' : 'Got them.');
      return;
    }
    const d = Math.hypot(t.x - s.x, t.y - s.y);
    const vis = (s.aware[t.id] ?? 0) >= 0.6 && d < 600 ? lineOfSight(this.world, s.x, s.y, s.pace === 'crouch' ? 1.0 : 1.6, t.x, t.y, t.pace === 'crouch' ? 0.9 : 1.6) : 0;
    if (vis > 0.08) { c.lastSeen = this.now; c.lastX = t.x; c.lastY = t.y; }
    if (this.now - c.lastSeen > 25000) {
      this.endFight(s);
      this.think(s, `Lost ${this.callName(s, t)}. Stay sharp.`);
      return;
    }
    const gun = bestGun(s.inv, s.ammo);
    if (!gun && this.hasGun(t) && vis > 0.1 && d > 6) {
      this.think(s, 'They\'re armed and I\'m out of ammo!');
      this.flee(s, t.x, t.y, `Running from ${this.callName(s, t)}`, 240);
      return;
    }
    if (gun && vis > 0.08 && d < gun.range * 1.6) {
      s.heading = Math.atan2(t.y - s.y, t.x - s.x);
      s.pace = T.caution > 0.5 || d > 60 ? 'crouch' : 'still';
      s.speed = 0;
      if (this.now >= c.nextAttack) {
        c.nextAttack = this.now + gun.rate * 1000 * this.rng.range(1, 1.6) + (this.now - c.since < 1500 ? 400 : 0);
        const moving = t.pace === 'sprint' ? 0.55 : t.pace === 'jog' ? 0.72 : 1;
        this.fire(s, gun, t.x, t.y, (dmg) => {
          this.hurt(t, dmg, 'gunshot wounds', s.id, { bleed: this.rng.chance(0.65) ? this.rng.range(0.4, 1.2) : 0 });
        }, d, moving * (0.4 + vis * 0.6) * (s.fear > 0.6 ? 0.8 : 1), t);
      }
      return;
    }
    if (!gun && d < 2) {
      s.pace = 'still';
      if (this.now >= c.nextAttack) {
        const m = bestMelee(s.inv);
        c.nextAttack = this.now + m.rate * 1000 * this.rng.range(0.9, 1.3);
        if (this.rng.chance(0.65)) this.hurt(t, m.dmg * this.rng.range(0.7, 1.2), 'a beating', s.id, { bleed: m.id !== 'fists' && this.rng.chance(0.3) ? 0.4 : 0 });
        else this.onShotAt(t, s, false);
      }
      return;
    }
    // close in on the last place we saw them
    const tx = vis > 0.08 ? t.x : c.lastX, ty = vis > 0.08 ? t.y : c.lastY;
    // a runner gets chased at a run; a hidden enemy gets stalked carefully
    const running = vis > 0.08 && (t.pace === 'sprint' || t.pace === 'jog');
    this.steer(s, tx, ty, running ? (s.energy > 10 ? 'sprint' : 'jog') : Math.hypot(tx - s.x, ty - s.y) > 40 ? 'jog' : 'crouch', dt);
  }

  /** Straight-line movement used in fights (with a path fallback when blocked). */
  private steer(s: Survivor, x: number, y: number, pace: Survivor['pace'], dt: number) {
    s.pace = pace === 'sprint' && s.energy < 10 ? 'jog' : pace;
    if (!this.clearLine(s.x, s.y, x, y)) {
      const g = s.goal!;
      if (Math.hypot(g.x - x, g.y - y) > 10 || (!s.path.length && !s.needPath)) { g.x = x; g.y = y; s.needPath = true; }
      if (s.needPath) { this.computePath(s); }
      if (s.pathI < s.path.length) {
        const p = s.path[s.pathI];
        if (Math.hypot(p.x - s.x, p.y - s.y) < 1.5) s.pathI++;
        x = p.x; y = p.y;
      }
    }
    const ang = Math.atan2(y - s.y, x - s.x);
    s.heading = ang;
    const sp = PACE_SPEED[s.pace] * (s.health < 30 ? 0.7 : 1);
    const mv = Math.min(Math.hypot(x - s.x, y - s.y), sp * dt);
    s.x += Math.cos(ang) * mv;
    s.y += Math.sin(ang) * mv;
    s.speed = sp;
  }

  private fire(s: Survivor, gun: GunDef, tx: number, ty: number, onHit: (dmg: number) => void, d: number, mod: number, victim?: Survivor) {
    for (let k = 0; k < gun.burst; k++) {
      if ((s.ammo[gun.cal] ?? 0) <= 0) break;
      s.ammo[gun.cal]--;
      const falloff = clamp(1.25 - d / gun.range, 0.12, 1);
      const p = gun.acc * falloff * mod * (s.pace === 'crouch' ? 1.1 : 1) * (this.dark > 0.7 ? 0.65 : 1) * (k ? 0.7 : 1);
      const hit = this.rng.next() < p;
      const spread = hit ? 0.4 : 1.5 + d * 0.04;
      this.shots.push({ x1: s.x, y1: s.y, x2: tx + this.rng.range(-spread, spread), y2: ty + this.rng.range(-spread, spread), at: this.now, hit });
      if (hit) {
        const head = this.rng.chance(0.1);
        onHit(gun.dmg * this.rng.range(0.75, 1.25) * (head ? 2.5 : 1) * (gun.id === 'shotgun' ? clamp(1.4 - d / 40, 0.3, 1.2) : 1));
      } else if (victim && d < 120) this.onShotAt(victim, s, false);
    }
    if (this.shots.length > 60) this.shots.splice(0, this.shots.length - 60);
    this.gunSound(s, gun.loud);
  }

  private killZombie(s: Survivor, z: Zombie, weapon: string) {
    if (z.state === 'dead') return;
    if (z.kind === 'wolf') this.addLog('combat', [s.id], `${s.first} kills a wolf near ${this.placeName(z.x, z.y)}.`);
    this.horde.killed(z);
    z.state = 'dead';
    z.deadAt = this.now;
    z.health = 0;
    s.kills.z++;
    s.morale = clamp(s.morale + 0.03, 0, 1);
    this.blood.push({ x: z.x, y: z.y, at: this.gameTime });
    if (s.kills.z % 10 === 0) this.addLog('combat', [s.id], `${s.first} put down an infected with ${weapon === 'fists' ? 'their bare hands' : `a ${itemName(weapon).toLowerCase()}`} near ${this.placeName(z.x, z.y)} (${s.kills.z} so far).`.replace('put down an infected', 'puts down another infected'));
  }

  /** Decide to open fire on someone, from reactToPerson. Returns a score for the "shoot" option. */
  private shootScore(s: Survivor, o: Survivor, m: PersonMemory, threat: number, gearEnvy: number, theyFaceMe: boolean, follower: boolean) {
    const gun = bestGun(s.inv, s.ammo);
    if (!gun) return -9;
    const d = Math.hypot(o.x - s.x, o.y - s.y);
    if (d > gun.range * 1.3) return -9;
    const T = s.traits;
    const crooked = T.greed * (1 - T.honesty);
    const revenge = s.ambition?.kind === 'revenge' && s.ambition.target === o.id;
    return -0.05
      + (revenge ? 1.5 : 0)
      + (s.grudges.includes(o.id) ? 0.55 : 0)
      + (crooked > 0.3 && (threat > 0.35 || d > 60) ? crooked * 1.2 + gearEnvy * 0.3 : 0)
      + (s.fear > 0.6 && threat > 0.4 && theyFaceMe && d < 90 ? s.fear * T.caution * 0.9 : 0)
      + (m.trust < -0.6 ? 0.4 : 0)
      + (s.ambition?.kind === 'bandit' && threat > 0.45 ? 0.55 : 0)
      + ((s.goal?.kind === 'ambush' || s.goal?.kind === 'overwatch') && s.goal.arrived && crooked > 0.3 ? 0.3 : 0)
      - T.honesty * 0.45 - (follower ? 0.3 : 0) - (o.group && o.group === s.group ? 9 : 0)
      + this.rng.range(0, 0.25);
  }

  private hearGunshot(s: Survivor, shooter: Survivor, d: number, r: number) {
    if (s.combat && !s.combat.zombie && s.combat.target === shooter.id) return;
    const recent = s.mem.beliefs.some((b) => b.kind === 'heard' && b.what === 'gunshots' && this.gameTime - b.t < 240 && Math.hypot(b.x - shooter.x, b.y - shooter.y) < 150);
    s.fear = clamp(s.fear + 0.1 * (1 - d / r) * (1 - s.traits.bravery * 0.5), 0, 1);
    if (recent) return;
    const err = d * 0.15;
    const bx = shooter.x + this.rng.range(-err, err), by = shooter.y + this.rng.range(-err, err);
    s.mem.beliefs.push({ kind: 'heard', x: bx, y: by, t: this.gameTime, what: 'gunshots' });
    if (s.group && s.group === shooter.group) return;
    if (s.combat || s.convo || s.goal?.kind === 'flee') return;
    const T = s.traits;
    if (d < 70) {
      s.aware[shooter.id] = Math.max(s.aware[shooter.id] ?? 0, 1);
      this.think(s, 'Gunfire, right here! Get down!');
      if (this.hasGun(s) && T.bravery > 0.6 && s.fear < 0.5) return; // hold position, ready
      this.flee(s, shooter.x, shooter.y, 'Getting away from the gunfire', 180);
      return;
    }
    excite(s, 0.5, 0.6 * (1 - d / r));
    // even hardened people sometimes lose their nerve when it's close
    if (d < 300 && this.rng.next() < 0.12 + s.fear * 0.45 + s.mood.adrenaline * 0.2 - s.mood.nerve * 0.15 - T.bravery * 0.15) {
      this.think(s, this.rng.pick(['That was close. Too close. Get down!', 'Where did that come from?! Hide!', 'No no no… get inside, now.', 'Down! Stay down!']));
      const b = this.nearestShelter(s);
      if (Math.hypot(b.x - s.x, b.y - s.y) < 60 && this.rng.chance(0.6)) this.setGoal(s, 'avoid', b.x, b.y, 'Running for cover', 1.5, -1, this.now + 30000);
      else this.setGoal(s, 'hide', s.x, s.y, 'Lying low after the shots', 1.5, -1, this.now + this.rng.range(15000, 45000));
      return;
    }
    this.think(s, `Gunshots… ${compassWord(s.x, s.y, bx, by)}.`);
    const vulture = (s.ambition?.kind === 'bandit' ? 0.5 : 0) + T.greed * 0.4 + T.bravery * 0.3 + (this.hasGun(s) ? 0.2 : -0.3) + this.rng.range(0, 0.3);
    if (vulture > 0.85 && d < 700) {
      this.setGoal(s, 'investigate', bx, by, 'Heading towards the gunfire', 1.1, -1, this.now + 120000);
      this.think(s, 'Shooting means bodies. Bodies mean loot.');
    } else if (T.caution > 0.5) {
      s.mem.avoid.push({ x: bx, y: by, r: 280, until: this.gameTime + 3600 * 2, why: 'gunfire' });
    }
  }

  private convertAmmo(s: Survivor) {
    for (let k = s.inv.length - 1; k >= 0; k--) {
      const id = s.inv[k].id;
      if (BOX_ROUNDS[id]) {
        s.ammo[id] = (s.ammo[id] ?? 0) + BOX_ROUNDS[id];
        s.inv.splice(k, 1);
      }
    }
  }

  // ================================================================ Phase 2: the brain

  private forageSpot(s: Survivor) {
    for (let k = 0; k < 14; k++) {
      const a = this.rng.range(0, Math.PI * 2), d = this.rng.range(15, 160);
      const x = s.x + Math.cos(a) * d, y = s.y + Math.sin(a) * d;
      const i = tileIndexAt(x, y);
      const g = this.world.ground[i];
      if ((g === Ground.Forest || (g === Ground.Grass && this.world.tree[i])) && !this.inAvoid(s, x, y)) {
        return { x, y, label: g === Ground.Forest ? 'Foraging in the woods' : 'Picking fruit from the tree line' };
      }
    }
    return null;
  }

  /** Standing still, people glance around now and then. */
  private lookAround(s: Survivor, dt: number) {
    if (this.rng.chance(dt * 0.35)) s.heading += this.rng.range(-1.4, 1.4);
  }

  private hasWeapon(s: Survivor) {
    return s.inv.some((i) => ITEM_BY_ID[i.id]?.cat === 'weapon');
  }

  private hasPack(s: Survivor) {
    return s.inv.some((i) => ITEM_BY_ID[i.id]?.cat === 'backpack');
  }

  groupOf(s: Survivor): Group | null {
    return s.group ? this.groups.get(s.group) ?? null : null;
  }

  private mates(s: Survivor): Survivor[] {
    const g = this.groupOf(s);
    return g ? g.members.filter((id) => id !== s.id).map((id) => this.survivors[id]).filter((m) => m?.alive) : [];
  }

  /** Long-term aim: what this person is trying to achieve over the next hours. */
  private updateAmbition(s: Survivor) {
    const T = s.traits;
    const weapon = this.hasWeapon(s), pack = this.hasPack(s), gear = this.gearScore(s);
    const grudge = s.grudges.find((id) => this.survivors[id]?.alive);
    let kind: AmbitionKind;
    if (grudge !== undefined && T.bravery > 0.5 && (weapon || T.bravery > 0.78)) kind = 'revenge';
    else if (!pack || gear < 2.5) kind = 'gearUp';
    else if ((weapon || bestMelee(s.inv).dmg >= 30) && T.greed * (1 - T.honesty) > 0.22) kind = 'bandit';
    else if (s.archetype === 'Woodsman') kind = 'woodsman';
    else if (s.archetype === 'Good Samaritan') kind = 'samaritan';
    else if (s.inv.some((i) => ['binoculars', 'mosin', 'svd', 'sks'].includes(i.id)) && T.caution > 0.45) kind = 'watcher';
    else if (T.sociability > 0.6 && !s.group) kind = 'company';
    else if (s.archetype === 'Hermit' || s.archetype === 'Paranoid') kind = 'settle';
    else kind = 'military';
    if (s.ambition?.kind === kind) return;

    let target = -1, label = '';
    const sts = this.world.settlements;
    switch (kind) {
      case 'revenge': target = grudge!; label = `Get even with ${this.survivors[target].first}`; break;
      case 'gearUp': label = 'Gear up: a backpack, a weapon, supplies'; break;
      case 'bandit': label = 'Rob other survivors'; break;
      case 'woodsman': label = 'Live off the forest'; break;
      case 'samaritan': label = 'Help whoever needs it'; break;
      case 'company': label = 'Find people to trust'; break;
      case 'watcher': {
        const opts = this.hotspots.filter((h) => h.overwatch.length && (h.kind === 'town' || h.kind === 'water'));
        opts.sort((a, b) => Math.hypot(a.x - s.x, a.y - s.y) - Math.hypot(b.x - s.x, b.y - s.y));
        const h = opts[Math.min(opts.length - 1, this.rng.int(0, 2))];
        target = h ? h.id : -1;
        label = h ? `Keep watch over ${h.name}` : 'Keep watch from high ground';
        break;
      }
      case 'settle': {
        let best = -1, bs = -Infinity;
        for (const key in s.mem.buildings) {
          const b = this.world.buildings[+key];
          if (!['house', 'woodHouse', 'huntingShack', 'shed'].includes(b.type)) continue;
          const water = s.mem.water.map((id) => this.world.pois[id]).reduce((m, p) => Math.min(m, Math.hypot(p.x - b.x, p.y - b.y)), 5000);
          if (water > 450) continue;
          const st = this.nearestSettlement(b.x, b.y);
          const score = -water * 0.01 + (st.d > st.s.r * 0.6 ? 2 : 0) + (b.type === 'huntingShack' ? 2 : 0) - Math.hypot(b.x - s.x, b.y - s.y) * 0.001;
          if (score > bs) { bs = score; best = b.id; }
        }
        target = best;
        label = best >= 0 ? `Hold out in ${aTypeLabel(this.world.buildings[best].type)} near ${this.placeName(this.world.buildings[best].x, this.world.buildings[best].y)}` : 'Find somewhere safe to hold out';
        break;
      }
      default: {
        target = sts.findIndex((q) => q.kind === 'military');
        label = target >= 0 ? `Raid ${sts[target].name}` : 'Head north-west for better gear';
      }
    }
    s.ambition = { kind, label, target, since: this.gameTime };
    this.addLog('event', [s.id], `${s.first} has a new aim: ${label.charAt(0).toLowerCase() + label.slice(1)}.`);
    this.think(s, ({
      revenge: `I know what ${this.survivors[target]?.first ?? 'they'} did. They're going to pay.`,
      gearUp: 'First things first. A bag, a weapon, food.',
      bandit: 'Why scavenge when others do it for you?',
      woodsman: 'The forest provides. Stay away from the towns.',
      samaritan: 'Someone out there needs help. Might as well be me.',
      company: 'Nobody survives alone for long.',
      watcher: 'High ground. Patience. See them before they see me.',
      settle: 'Find a hole, stock it, and stay put.',
      military: 'Time to go where the real gear is.',
    } as Record<AmbitionKind, string>)[kind]);
  }

  /** The plan as steps, for the UI. */
  ambitionSteps(s: Survivor): { text: string; done: boolean }[] {
    const a = s.ambition;
    if (!a) return [];
    const weapon = this.hasWeapon(s), pack = this.hasPack(s);
    const fed = this.count(s, 'food') >= 2 && this.count(s, 'drink') >= 1;
    const g = s.goal;
    switch (a.kind) {
      case 'gearUp': return [{ text: 'Find a backpack', done: pack }, { text: 'Find a weapon', done: weapon }, { text: 'Stock up on food and water', done: fed }];
      case 'military': {
        const st = this.world.settlements[a.target];
        const there = st && Math.hypot(st.x - s.x, st.y - s.y) < st.r;
        return [{ text: 'Gear up first', done: this.gearScore(s) >= 3 }, { text: `Get to ${st?.name ?? 'the base'}`, done: there }, { text: 'Search the barracks and tents', done: false }];
      }
      case 'bandit': return [{ text: 'Get a gun', done: weapon }, { text: 'Find a spot overlooking a water pump', done: g?.kind === 'ambush' && !!g.arrived }, { text: 'Wait for someone to come for water', done: false }];
      case 'watcher': {
        const h = this.hotspots[a.target];
        return [{ text: `Find high ground over ${h?.name ?? 'a town'}`, done: g?.kind === 'overwatch' && !!g.arrived }, { text: 'Watch, and stay unseen', done: false }];
      }
      case 'revenge': {
        const t = this.survivors[a.target];
        const m = s.mem.people[a.target];
        return [{ text: weapon ? 'Armed' : 'Get a weapon', done: weapon }, { text: `Track down ${t?.first}`, done: (s.aware[a.target] ?? 0) >= 1 }, { text: 'Make them pay', done: false }].concat(
          m ? [{ text: `Last seen near ${this.placeName(m.lastX, m.lastY)}`, done: false }] : []);
      }
      case 'company': return [{ text: 'Find someone trustworthy', done: !!s.group }, { text: 'Stick together', done: false }];
      case 'woodsman': return [{ text: 'Head into the forest', done: this.world.ground[tileIndexAt(s.x, s.y)] === Ground.Forest }, { text: 'Use the hunting camps', done: false }];
      case 'settle': {
        const b = this.world.buildings[a.target];
        return [{ text: b ? `Get to the ${typeLabel(b.type)}` : 'Find a quiet house near water', done: !!b && Math.hypot(b.x - s.x, b.y - s.y) < 20 }, { text: 'Stock it and hold out', done: false }];
      }
      case 'samaritan': return [{ text: 'Carry spare water', done: this.count(s, 'drink') >= 2 }, { text: 'Help anyone in need', done: false }];
    }
    return [];
  }

  /** Extra goal candidates driven by the long-term aim and by groups. */
  private ambitionCandidates(s: Survivor, needy: boolean, mk: (kind: GoalKind, x: number, y: number, label: string, score: number, target?: number) => Goal): Goal[] {
    const out: Goal[] = [];
    const a = s.ambition;
    const T = s.traits;
    // group: followers stay with their leader
    const grp = this.groupOf(s);
    if (grp && grp.leader !== s.id) {
      const L = this.survivors[grp.leader];
      if (L?.alive) {
        const d = Math.hypot(L.x - s.x, L.y - s.y);
        if (d > 900) { this.leaveGroup(s, `lost track of ${L.first}`); }
        else {
          const off = ((grp.members.indexOf(s.id) % 3) - 1) * 5;
          const ex = L.x - Math.cos(L.heading) * 6 + Math.cos(L.heading + Math.PI / 2) * off, ey = L.y - Math.sin(L.heading) * 6 + Math.sin(L.heading + Math.PI / 2) * off;
          const g = s.goal;
          if (g?.kind === 'escort') {
            const far = Math.hypot(g.x - ex, g.y - ey) > 25;
            g.x = ex; g.y = ey;
            if (far && d > 45) s.needPath = true;
          }
          out.push(mk('escort', ex, ey, `Sticking with ${L.first}`, d > 30 ? 1.05 : 0.62, L.id));
        }
      }
    }
    if (!a || needy) return out;
    if (a.kind === 'bandit' && (this.hasWeapon(s) || bestMelee(s.inv).dmg >= 30) && this.dark < 0.8) {
      const opts = this.hotspots.filter((h) => h.ambush.length && !this.inAvoid(s, h.x, h.y) && Math.hypot(h.x - s.x, h.y - s.y) < 1200);
      if (opts.length) {
        const h = opts[Math.floor(this.rng.next() * opts.length)];
        const sp = h.ambush[0];
        out.push(mk('ambush', sp.x, sp.y, `Lying in wait near ${h.name}`, 0.78 + T.greed * 0.2, h.id));
      }
    }
    if (a.kind === 'watcher' && a.target >= 0 && this.dark < 0.85) {
      const h = this.hotspots[a.target];
      const sp = h?.overwatch[this.rng.int(0, h.overwatch.length - 1)];
      if (sp) out.push(mk('overwatch', sp.x, sp.y, `Keeping watch over ${h.name}`, 0.8, h.id));
    }
    if (a.kind === 'revenge') {
      const m = s.mem.people[a.target];
      if (m && this.gameTime - m.lastT < 3600 * 20) out.push(mk('hunt', m.lastX, m.lastY, `Hunting for ${this.survivors[a.target].first}`, 0.85 + T.bravery * 0.2, a.target));
    }
    if (a.kind === 'settle' && a.target >= 0) {
      const b = this.world.buildings[a.target];
      if (Math.hypot(b.x - s.x, b.y - s.y) < 2000) out.push(mk('holdout', b.x, b.y, `Holding out in the ${typeLabel(b.type)}`, 0.72, b.id));
    }
    return out;
  }

  /** Group members look after each other: share water and food. */
  private groupCare(s: Survivor) {
    for (const m of this.mates(s)) {
      if (Math.hypot(m.x - s.x, m.y - s.y) > 25 || m.convo || s.convo) continue;
      for (const [need, cat] of [[m.water < 30, 'drink'], [m.food < 25, 'food']] as [boolean, string][]) {
        if (!need || this.count(m, cat) > 0 || this.count(s, cat) < 1) continue;
        if (s.traits.generosity < 0.2 && this.count(s, cat) < 2) continue;
        const it = s.inv.find((i) => ITEM_BY_ID[i.id]?.cat === cat && !(ITEM_BY_ID[i.id]?.refillWater && i.cond <= 0));
        if (!it) continue;
        s.inv.splice(s.inv.indexOf(it), 1);
        m.inv.push(it);
        this.speak(s, line(this.rng, 'share'));
        this.personMem(m, s).trust = clamp(this.personMem(m, s).trust + 0.15, -1, 1);
        m.morale = clamp(m.morale + 0.1, 0, 1);
        this.addLog('event', [s.id, m.id], `${s.first} shares ${itemName(it.id)} with ${m.first}.`);
        scar(m, 'helped');
        return;
      }
    }
  }

  private formGroup(a: Survivor, b: Survivor) {
    let g = this.groupOf(a) ?? this.groupOf(b);
    if (!g) {
      // each team gets its own colour, different from every other team on the map
      const used = new Set([...this.groups.values()].map((q) => q.color));
      const color = TEAM_COLORS.find((c) => !used.has(c)) ?? TEAM_COLORS[this.nextGroup % TEAM_COLORS.length];
      g = { id: this.nextGroup++, members: [], leader: -1, since: this.gameTime, color };
      this.groups.set(g.id, g);
    }
    for (const x of [a, b]) {
      if (x.group && x.group !== g.id) this.leaveGroup(x, 'joined another group', true);
      if (!g.members.includes(x.id)) g.members.push(x.id);
      x.group = g.id;
    }
    // the bravest, best-equipped member leads
    g.leader = g.members.reduce((best, id) => {
      const x = this.survivors[id], y = this.survivors[best];
      return x.traits.bravery + this.gearScore(x) * 0.1 > y.traits.bravery + this.gearScore(y) * 0.1 ? id : best;
    }, g.members[0]);
    for (const id of g.members) this.survivors[id].morale = clamp(this.survivors[id].morale + 0.15, 0, 1);
    const names = g.members.map((id) => this.survivors[id].first);
    this.addLog('event', g.members.slice(), `${names.join(' and ')} decide to stick together (${this.survivors[g.leader].first} leads).`);
  }

  leaveGroup(s: Survivor, why: string, silent = false) {
    const g = this.groupOf(s);
    s.group = 0;
    if (!g) return;
    g.members = g.members.filter((id) => id !== s.id);
    if (!silent) this.addLog('event', [s.id, ...g.members], `${s.first} leaves the group (${why}).`);
    if (g.members.length <= 1) {
      for (const id of g.members) this.survivors[id].group = 0;
      this.groups.delete(g.id);
      return;
    }
    if (g.leader === s.id) {
      g.leader = g.members[0];
      this.think(this.survivors[g.leader], 'Looks like I\'m in charge now.');
    }
  }

  // ================================================================ the mind: mood, whims, betrayal plots

  /** The encounter dance: shout "Friendly?" from a distance and see how they take it. Returns true if the approach ended. */
  private callOut(s: Survivor, o: Survivor): boolean {
    if (o.convo || o.combat || s.convo) return false;
    const rng = this.rng;
    this.speak(s, rng.pick(['Friendly?', 'Hey! Friendly?', 'Friendly! Don\'t shoot!', 'Hello? I\'m friendly!', 'You friendly?']), true);
    o.aware[s.id] = Math.max(o.aware[s.id] ?? 0, 1);
    const mo = this.personMem(o, s);
    mo.lastEncounterReal = this.now;
    const T = o.traits;
    const ok = T.sociability * 0.6 + mo.trust * 0.7 - T.caution * 0.4 - this.visibleThreat(s) * 0.45 + (o.group ? 0.1 : 0) + rng.range(0, 0.55);
    if (ok > 0.2) {
      this.speak(o, rng.pick(['Friendly! Come on.', 'Yeah, friendly. Slowly.', 'Friendly. Keep your hands where I can see them.', 'Friendly! Over here.']));
      o.path = [];
      o.busyUntil = this.now + 7000;
      o.busyLabel = `Waiting for ${this.callName(o, s)}`;
      o.heading = Math.atan2(s.y - o.y, s.x - o.x);
      return false;
    }
    const armed = !!bestGun(o.inv, o.ammo);
    if (armed && T.caution + o.fear * 0.5 > 0.6) {
      this.speak(o, rng.pick(['Stay back! I\'m warning you!', 'Not one more step!', 'Turn around and walk away.', 'Don\'t come any closer!']), true);
      // brave or desperate people push their luck; most don't
      const push = s.traits.bravery * 0.6 - s.traits.caution * 0.4 + rng.range(0, 0.4) - this.visibleThreat(o) * 0.5;
      if (push > 0.45) { this.think(s, 'Easy… I just want to talk.'); return false; }
      this.think(s, 'Okay, okay. I\'m going.');
      const a = Math.atan2(s.y - o.y, s.x - o.x);
      const p = this.landNear(s.x + Math.cos(a) * 180, s.y + Math.sin(a) * 180);
      this.setGoal(s, 'avoid', p.x, p.y, `Backing off from ${this.callName(s, o)}`, 1.3, o.id);
      this.personMem(s, o).trust -= 0.1;
      return true;
    }
    // they just bolt
    this.speak(o, rng.pick(['…', 'No!', 'Leave me alone!']));
    const a = Math.atan2(o.y - s.y, o.x - s.x) + rng.range(-0.5, 0.5);
    const p = this.landNear(o.x + Math.cos(a) * 220, o.y + Math.sin(a) * 220);
    this.setGoal(o, 'avoid', p.x, p.y, `Running from ${this.callName(o, s)}`, 1.6, s.id);
    this.think(s, 'They ran. Fine.');
    s.goal = null;
    return true;
  }

  /** Re-evaluates who this person is right now: mood drifts, effective traits follow. */
  private refreshMind(s: Survivor) {
    const dtR = s.moodAt ? Math.min(10, (this.now - s.moodAt) / 1000) : 2;
    s.moodAt = this.now;
    const wasImpatient = s.mood.impatience > 0.65;
    updateMood(s, this.rng, dtR);
    s.gait = clamp(s.gait + this.rng.range(-0.03, 0.03), 0.86, 1.12);
    const desperate = (s.water < 25 && this.count(s, 'drink') === 0 ? 0.6 : 0) + (s.food < 20 && this.count(s, 'food') === 0 ? 0.4 : 0);
    s.traits = effectiveTraits(s, lifeValue(s, this.gearScore(s), this.gameTime), desperate, !!s.group);
    if (!wasImpatient && s.mood.impatience > 0.65 && s.goal && ['travel', 'loot', 'water'].includes(s.goal.kind)) {
      this.think(s, this.rng.pick(['Screw it. I\'m cutting straight across.', 'This is taking forever. Just go.', 'Enough creeping around.', 'I\'m wasting daylight. Move.']));
      s.needPath = true;
    }
  }

  /** Mood words for the survivor panel. */
  moodOf(s: Survivor) {
    return moodWords(s, lifeValue(s, this.gearScore(s), this.gameTime));
  }

  /** Out in the open with no cover close by. */
  private exposed(s: Survivor) {
    const i = tileIndexAt(s.x, s.y);
    const g = this.world.ground[i];
    if (this.world.road[i] || (g !== Ground.Field && g !== Ground.Grass && g !== Ground.Beach) || this.world.tree[i]) return false;
    for (const [dx, dy] of [[16, 0], [-16, 0], [0, 16], [0, -16]]) {
      const j = tileIndexAt(s.x + dx, s.y + dy);
      if (this.world.ground[j] === Ground.Forest || this.world.bmap[j] || this.world.tree[j]) return false;
    }
    return true;
  }

  /** Sometimes you just stop for a minute. */
  private whimBreather(s: Survivor) {
    const p = (s.energy < 55 ? 0.15 : 0.04) + s.mood.boredom * 0.08 - s.fear * 0.1;
    if (this.dark > 0.7 || !this.rng.chance(Math.max(0, p))) return false;
    s.busyUntil = this.now + this.rng.range(8000, 25000);
    s.busyLabel = this.rng.pick(['Taking a breather', 'Catching their breath', 'Sitting for a minute', 'Checking their gear']);
    s.energy = Math.min(100, s.energy + 4);
    if (this.rng.chance(0.4)) this.think(s, this.rng.pick(['Just a minute. Just one.', 'My legs are done.', 'Quiet out here. Almost nice.', 'What am I even doing…']));
    return true;
  }

  /** Something caught their eye: a lonely building, a wrecked car, a hilltop with a view. */
  private whim(s: Survivor, mk: (kind: GoalKind, x: number, y: number, label: string, score: number, target?: number) => Goal): Goal | null {
    const m = s.mood;
    const urge = 0.25 + m.curiosity * 0.55 + m.boredom * 0.4 + this.rng.range(0, 0.25) - s.traits.caution * 0.15;
    const options: Goal[] = [];
    // a hill with a view
    const h0 = heightAt(this.world, s.x, s.y);
    let hill: { x: number; y: number; h: number } | null = null;
    for (let k = 0; k < 10; k++) {
      const a = this.rng.range(0, Math.PI * 2), d = this.rng.range(80, 320);
      const x = s.x + Math.cos(a) * d, y = s.y + Math.sin(a) * d;
      const g = this.world.ground[tileIndexAt(x, y)];
      if (g === Ground.Sea || g === Ground.Lake || g === Ground.River || g === Ground.Rock) continue;
      const h = heightAt(this.world, x, y);
      if (h > h0 + 14 && (!hill || h > hill.h)) hill = { x, y, h };
    }
    if (hill) options.push(mk('investigate', hill.x, hill.y, 'Climbing up for a look around', urge + (s.ambition?.kind === 'watcher' ? 0.2 : 0)));
    // a lone building or a wreck that hasn't been checked
    let best: { x: number; y: number; d: number; what: string } | null = null;
    for (const b of this.world.buildings) {
      if (b.settlement >= 0) continue;
      const d = Math.hypot(b.x - s.x, b.y - s.y);
      if (d < 40 || d > 380 || (s.mem.buildings[b.id] ?? -1) >= 0) continue;
      if (!best || d < best.d) best = { x: b.x, y: b.y, d, what: 'a lone building' };
    }
    if (!best) {
      for (const p of this.world.props) {
        if (p.kind !== 'wreckCar' && p.kind !== 'wreckTruck') continue;
        const d = Math.hypot(p.x - s.x, p.y - s.y);
        if (d < 40 || d > 300) continue;
        if (!best || d < best.d) best = { x: p.x, y: p.y, d, what: p.kind === 'wreckCar' ? 'a wrecked car' : 'a wrecked truck' };
      }
    }
    if (best) options.push(mk('investigate', best.x, best.y, `Checking out ${best.what}`, urge + s.traits.greed * 0.2));
    if (!options.length) return null;
    return this.rng.pick(options);
  }

  /** After a friendly chat a crooked, armed person may decide the other's gear is worth a bullet in the back. */
  private considerBackstab(s: Survivor, o: Survivor) {
    if (!s.alive || !o.alive || (s.group && s.group === o.group)) return;
    const T = s.traits;
    const crooked = T.greed * (1 - T.honesty);
    const envy = clamp((this.gearScore(o) - this.gearScore(s)) / 6, 0, 1);
    const gun = !!bestGun(s.inv, s.ammo);
    if (!gun && bestMelee(s.inv).dmg < 22) return;
    const p = crooked * 0.55 + envy * 0.25 + (s.ambition?.kind === 'bandit' ? 0.2 : 0) - (this.visibleThreat(o) > 0.45 && !gun ? 0.3 : 0) - 0.12;
    if (this.rng.next() >= p) return;
    s.plot = { target: o.id, at: this.now + this.rng.range(1500, 4500), kind: 'shoot' };
  }

  /** A crooked group mate eyes the rare thing someone just found. */
  private mateCovets(finder: Survivor, item: string) {
    for (const m of this.mates(finder)) {
      if (m.plot || Math.hypot(m.x - finder.x, m.y - finder.y) > 50) continue;
      const crooked = m.traits.greed * (1 - m.traits.honesty);
      const armed = !!bestGun(m.inv, m.ammo) || bestMelee(m.inv).dmg >= 22;
      if (!armed || this.rng.next() >= crooked * 1.1 + (m.morale < 0.3 ? 0.1 : 0) - 0.08) continue;
      m.plot = { target: finder.id, at: this.now + this.rng.range(4000, 20000), kind: 'rob' };
      this.think(m, `${itemName(item)}… that should be mine.`);
      return;
    }
  }

  /** Carry out a betrayal that was decided earlier, once the moment is right. */
  private runPlot(s: Survivor): boolean {
    const p = s.plot;
    if (!p || this.now < p.at) return false;
    s.plot = undefined;
    const o = this.survivors[p.target];
    if (!o?.alive || o.convo || s.convo || s.combat) return false;
    const d = Math.hypot(o.x - s.x, o.y - s.y);
    if (d > (p.kind === 'shoot' ? 90 : 60) || (s.aware[o.id] ?? 0) < 0.3) return false;
    const where = this.placeName(s.x, s.y);
    const mo = this.personMem(o, s);
    mo.trust = -1;
    if (!o.grudges.includes(s.id)) o.grudges.push(s.id);
    scar(o, 'betrayed');
    this.personMem(s, o).trust = -0.6;
    if (p.kind === 'shoot') {
      mo.note = 'shot me in the back';
      this.think(s, this.rng.pick(['Nothing personal.', 'Sorry, friend.', 'Should have kept walking faster.', 'That gear is wasted on you.']));
      this.addLog('combat', [s.id, o.id], `${s.first} waits for ${o.first} to turn away after their friendly chat near ${where}, then attacks.`);
      this.startFight(s, o.id, false, 'betrayal');
    } else {
      mo.note = 'turned on me';
      if (s.group) this.leaveGroup(s, `turned on ${o.first}`, true);
      this.addLog('event', [s.id, o.id], `${s.first} turns on group mate ${o.first} near ${where}.`);
      this.startHoldup(s, o);
    }
    return true;
  }

  /** A greedy, dishonest member may rob a sleeping companion and vanish. */
  private maybeBetray(s: Survivor): boolean {
    const T = s.traits;
    if (!s.group) return false;
    // slow-burning envy: a crooked, armed member eyes a better-equipped mate and waits for a moment
    if (!s.plot && this.rng.chance(0.006)) {
      const crooked = T.greed * (1 - T.honesty);
      const armed = !!bestGun(s.inv, s.ammo) || bestMelee(s.inv).dmg >= 22;
      const rich = this.mates(s).find((m) => this.gearScore(m) > this.gearScore(s) + 2.5 && Math.hypot(m.x - s.x, m.y - s.y) < 60);
      if (armed && rich && this.rng.next() < crooked * 0.8 - 0.05) {
        s.plot = { target: rich.id, at: this.now + this.rng.range(5000, 40000), kind: 'rob' };
        this.think(s, `${rich.first} has all the good stuff. Why them?`);
      }
    }
    if (T.honesty > 0.5 || T.greed < 0.45 || !this.rng.chance(0.05)) return false;
    const desperate = (s.water < 25 && this.count(s, 'drink') === 0) || (s.food < 20 && this.count(s, 'food') === 0);
    const victim = this.mates(s).find((m) => this.now < m.busyUntil && Math.hypot(m.x - s.x, m.y - s.y) < 30
      && (m.busyLabel === 'Sleeping' || this.rng.chance(0.35)) && (this.gearScore(m) > this.gearScore(s) + 1 || desperate));
    if (!victim) return false;
    const asleep = victim.busyLabel === 'Sleeping';
    const pile = [...victim.inv];
    const taken = this.takeItems(s, pile).slice(0, 4);
    victim.inv = victim.inv.filter((it) => !s.inv.includes(it));
    if (!taken.length) return false;
    victim.betrayedBy = s.id;
    this.leaveGroup(s, 'slipped away in the night', true);
    const ang = this.rng.range(0, Math.PI * 2);
    const p = this.landNear(s.x + Math.cos(ang) * 450, s.y + Math.sin(ang) * 450);
    this.setGoal(s, 'avoid', p.x, p.y, 'Slipping away', 1.5, victim.id);
    this.think(s, `Sorry, ${victim.first}. It's every man for himself out here.`);
    this.personMem(s, victim).trust = -0.5;
    this.addLog('event', [s.id, victim.id], asleep
      ? `${s.first} quietly robs a sleeping ${victim.first} (${taken.map(itemName).join(', ')}) and slips away.`
      : `${s.first} grabs ${taken.map(itemName).join(', ')} from ${victim.first}'s pack while they're busy, and runs.`);
    if (!asleep) this.onWake(victim, true);
    return true;
  }

  private onWake(s: Survivor, awake = false) {
    if (s.betrayedBy < 0) return;
    const t = this.survivors[s.betrayedBy];
    s.betrayedBy = -1;
    const m = this.personMem(s, t);
    m.trust = -1;
    m.note = 'robbed me while I slept';
    if (!s.grudges.includes(t.id)) s.grudges.push(t.id);
    s.fear = clamp(s.fear + 0.2, 0, 1);
    s.morale = clamp(s.morale - 0.3, 0, 1);
    scar(s, 'betrayed');
    if (s.group) this.leaveGroup(s, 'the group fell apart', true);
    this.think(s, thought(this.rng, 'betrayed'));
    this.addLog('event', [s.id, t.id], awake ? `${s.first} turns round to see ${t.first} running off with their things.` : `${s.first} wakes to find their pack lighter and ${t.first} gone.`);
    s.nextAmbitionCheck = 0;
  }

  /** Armed hold-up: the robber demands the victim's gear; the victim complies, runs or stands their ground. */
  private startHoldup(a: Survivor, b: Survivor) {
    if (a.convo || b.convo || !b.alive) return;
    const rng = this.rng;
    const lines: ConvoLine[] = [];
    const revenge = a.ambition?.kind === 'revenge' && a.ambition.target === b.id;
    lines.push({ who: a.id, text: revenge ? line(rng, 'holdup_revenge', 'hostile', { name: b.first }) : line(rng, 'holdup') });
    b.aware[a.id] = 1;
    const mb = this.personMem(b, a), ma = this.personMem(a, b);
    const helpers = this.mates(b).filter((m) => Math.hypot(m.x - b.x, m.y - b.y) < 45 && this.hasWeapon(m)).length;
    const where = this.placeName(a.x, a.y);
    const hurt = () => {
      mb.trust = -1;
      mb.note = revenge ? 'got their revenge on me' : 'held me up';
      if (!b.grudges.includes(a.id)) b.grudges.push(a.id);
      b.fear = clamp(b.fear + 0.35, 0, 1);
      b.morale = clamp(b.morale - 0.25, 0, 1);
      b.mem.avoid.push({ x: b.x, y: b.y, r: 160, until: this.gameTime + 3600 * 8, why: `${a.first} robbed me here` });
      scar(b, 'robbed');
      b.nextAmbitionCheck = 0;
    };
    if (this.hasWeapon(b) || helpers > 0) {
      lines.push({ who: b.id, text: line(rng, 'standoff') });
      lines.push({
        who: a.id, text: line(rng, 'backoff'),
        fx: () => {
          ma.trust = -0.8; mb.trust = -1;
          if (!b.grudges.includes(a.id) && b.traits.bravery > 0.5) b.grudges.push(a.id);
          const pShoot = 0.22 + a.traits.greed * (1 - a.traits.honesty) * 0.6 + (b.fear > 0.6 ? 0.15 : 0) + (revenge ? 0.45 : 0);
          if (rng.next() < pShoot) {
            const [sh, tg] = rng.chance(0.55) ? [a, b] : [b, a];
            if (bestGun(sh.inv, sh.ammo)) {
              this.endConvo(a);
              this.addLog('combat', [a.id, b.id], `The standoff near ${where} turns into a firefight: ${sh.first} shoots first.`);
              this.startFight(sh, tg.id, false, 'standoff');
              return;
            }
          }
          this.addLog('event', [a.id, b.id], `Tense standoff near ${where}: ${a.first} tried to hold up ${b.first}${helpers ? ' and their group' : ''}, then backed off.`);
          this.endConvo(a);
          const ang = Math.atan2(a.y - b.y, a.x - b.x);
          const p = this.landNear(a.x + Math.cos(ang) * 220, a.y + Math.sin(ang) * 220);
          this.setGoal(a, 'avoid', p.x, p.y, `Backing away from ${this.callName(a, b)}`, 1.4, b.id);
          b.fear = clamp(b.fear + 0.2, 0, 1);
        },
      });
    } else {
      const TB = b.traits;
      const run = TB.bravery * 0.6 + (1 - TB.caution) * 0.3 + rng.range(0, 0.45) - b.fear * 0.3 - (b.health < 40 ? 0.3 : 0);
      const comply = TB.caution * 0.55 + b.fear * 0.5 + rng.range(0, 0.35);
      if (run > comply) {
        lines.push({
          who: b.id, text: line(rng, 'flee'),
          fx: () => {
            hurt();
            this.endConvo(b);
            const ang = Math.atan2(b.y - a.y, b.x - a.x) + rng.range(-0.5, 0.5);
            const p = this.landNear(b.x + Math.cos(ang) * 320, b.y + Math.sin(ang) * 320);
            this.setGoal(b, 'avoid', p.x, p.y, `Running from ${this.callName(b, a)}`, 1.8, a.id);
            b.pace = 'sprint';
            this.speak(a, line(rng, 'chase'), true);
            this.addLog('event', [a.id, b.id], `${a.first} tried to hold up ${b.first} near ${where}, but ${b.first} ran for it.`);
            const crookedA = a.traits.greed * (1 - a.traits.honesty);
            if ((bestGun(a.inv, a.ammo) || bestMelee(a.inv).dmg >= 30) && (revenge || rng.next() < crookedA * 1.4)) {
              this.endConvo(a);
              this.startFight(a, b.id, false, 'shooting a runner');
              this.addLog('combat', [a.id, b.id], bestGun(a.inv, a.ammo) ? `${a.first} opens fire on the fleeing ${b.first}.` : `${a.first} chases after the fleeing ${b.first} with a ${bestMelee(a.inv).name}.`);
            }
          },
        });
      } else {
        lines.push({ who: b.id, text: line(rng, 'comply'), fx: () => { b.fear = clamp(b.fear + 0.2, 0, 1); } });
        lines.push({ who: a.id, text: line(rng, 'demand') });
        lines.push({
          who: b.id, text: 'Here… take it.',
          fx: () => {
            const pile = [...b.inv].sort((x, y) => (ITEM_BY_ID[y.id]?.rarity ?? 0) - (ITEM_BY_ID[x.id]?.rarity ?? 0));
            const taken = this.takeItems(a, pile).slice(0, 5);
            b.inv = b.inv.filter((it) => !a.inv.includes(it));
            for (const [cal, n] of Object.entries(b.ammo)) { if (n > 0) { a.ammo[cal] = (a.ammo[cal] ?? 0) + n; taken.push(cal); } }
            b.ammo = {};
            hurt();
            a.morale = clamp(a.morale + 0.1, 0, 1);
            ma.note = 'robbed them';
            this.addLog('event', [a.id, b.id], taken.length
              ? `${a.first} held up ${b.first} ${bestGun(a.inv, a.ammo) || this.hasWeapon(a) ? 'at gunpoint' : `with a ${bestMelee(a.inv).name}`} near ${where} and took ${taken.map(itemName).join(', ')}.`
              : `${a.first} held up ${b.first} near ${where}, but they had nothing worth taking.`);
          },
        });
        lines.push({
          who: a.id, text: line(rng, 'dismiss'),
          fx: () => {
            this.endConvo(a);
            const ang = Math.atan2(b.y - a.y, b.x - a.x);
            const p = this.landNear(b.x + Math.cos(ang) * 250, b.y + Math.sin(ang) * 250);
            this.setGoal(b, 'avoid', p.x, p.y, `Getting away from ${this.callName(b, a)}`, 1.6, a.id);
            this.think(b, thought(rng, 'robbed'));
            if (revenge) {
              const i = a.grudges.indexOf(b.id);
              if (i >= 0) a.grudges.splice(i, 1);
              this.think(a, 'Now we\'re even.');
              a.nextAmbitionCheck = 0;
            }
          },
        });
      }
    }
    const c: Convo = { id: this.nextConvo++, a: a.id, b: b.id, lines, i: 0, nextAt: this.now };
    this.convos.set(c.id, c);
    a.convo = b.convo = c.id;
    a.goal = { kind: 'talk', x: a.x, y: a.y, label: `Holding up ${this.callName(a, b)}`, score: 2, target: b.id, since: this.gameTime };
    b.goal = { kind: 'talk', x: b.x, y: b.y, label: `Held up by ${this.callName(b, a)}`, score: 2, target: a.id, since: this.gameTime };
    a.path = [];
    b.path = [];
    b.busyUntil = 0;
    b.busyLabel = '';
  }

  // ---------------------------------------------------------------- save / load

  serialize() {
    return {
      v: 1,
      seed: this.world.seed,
      gameTime: this.gameTime,
      weather: this.weather,
      survivors: this.survivors.map((s) => ({ ...s, convo: 0, lines: [], path: [], needPath: !!s.goal })),
      bodies: this.bodies,
      buildings: this.world.buildings.map((b) => [b.loot, b.lastSearched, b.doorOpen, b.zone, b.tier, b.lootSpawnedAt]),
      log: this.log.slice(-600),
      nextBody: this.nextBody,
      now: this.now,
      groups: [...this.groups.values()],
      fires: this.fires,
      crashes: this.crashes,
      nextCrashAt: this.nextCrashAt,
      nextGroup: this.nextGroup,
      savedAt: Date.now(),
    };
  }

  load(data: ReturnType<Sim['serialize']>) {
    this.gameTime = data.gameTime;
    this.weather = data.weather;
    this.survivors = data.survivors.map((s) => ({
      ...s, convo: 0, nextThink: 0, nextPerceive: 0, busyUntil: 0, respawnAt: 0,
      goal: s.goal?.kind === 'talk' ? null : s.goal,
    }));
    // keep the simulation clock continuous so saved deadlines (goal.until, encounters) stay valid
    this.now = data.now ?? 0;
    this.bodies = data.bodies;
    data.buildings.forEach((row, i) => {
      const b = this.world.buildings[i];
      if (!b) return;
      [b.loot, b.lastSearched, b.doorOpen, b.zone, b.tier, b.lootSpawnedAt] = row as [LootItem[], number, boolean, Building['zone'], number, number];
    });
    this.log = data.log;
    this.nextBody = data.nextBody;
    this.groups = new Map((data.groups ?? []).map((g, k) => [g.id, { ...g, color: g.color ?? TEAM_COLORS[k % TEAM_COLORS.length] }]));
    this.nextGroup = data.nextGroup ?? 1;
    this.fires = data.fires ?? [];
    this.crashes = data.crashes ?? [];
    this.nextCrashAt = data.nextCrashAt ?? this.gameTime + 3600 * 2;
    for (const s of this.survivors) {
      s.warmth ??= 60; s.wet ??= 0; s.zSeen = []; s.replanAt = 0; s.mem.scouted ??= {}; if (s.goal?.kind === 'scout') s.goal = null;
      s.bleeding ??= 0; s.infection ??= 0; s.ammo ??= {}; s.kills ??= { z: 0, s: 0 }; s.combat = null; s.lastHurtBy ??= -1; s.lastHurtAt = 0;
      if (s.goal?.kind === 'fight') s.goal = null;
      s.fear ??= 0.25; s.morale ??= 0.5; s.ambition ??= null; s.group ??= 0; s.grudges ??= []; s.betrayedBy ??= -1; s.nextAmbitionCheck = 0;
      if (s.group && !this.groups.has(s.group)) s.group = 0;
      s.base ??= { ...s.traits }; s.mood ??= newMood(this.rng); s.gait ??= 1; s.moodAt = 0; s.whimAt = this.rng.range(10000, 60000); s.plot = undefined;
    }
  }
}

// ---------------------------------------------------------------- utils

export function angDiff(a: number, b: number) {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function compass(fromX: number, fromY: number, toX: number, toY: number) {
  const a = Math.atan2(toY - fromY, toX - fromX);
  const dirs = ['east', 'south-east', 'south', 'south-west', 'west', 'north-west', 'north', 'north-east'];
  return dirs[(Math.round(a / (Math.PI / 4)) + 8) % 8];
}

function compassWord(fx: number, fy: number, tx: number, ty: number) {
  const d = Math.hypot(tx - fx, ty - fy);
  return `${d < 30 ? 'close' : d < 80 ? 'not far' : 'far off'}, to the ${compass(fx, fy, tx, ty)}`;
}

export function typeLabel(t: string) {
  return ({
    house: 'house', woodHouse: 'wooden house', apartment: 'apartment block', shop: 'shop', police: 'police station',
    clinic: 'clinic', church: 'church', shed: 'shed', barn: 'barn', silo: 'silo', tractorShed: 'tractor shed',
    warehouse: 'warehouse', factory: 'factory', garage: 'garage', barracks: 'barracks', tent: 'military tent',
    watchtower: 'watchtower', hq: 'headquarters', huntingStand: 'hunting stand', huntingShack: 'hunting shack',
    fuelStation: 'fuel station', cowshed: 'cowshed', garageRow: 'row of garages', station: 'railway station', hospital: 'hospital', school: 'school',
    hangar: 'hangar', controlTower: 'control tower', radioMast: 'radio mast', bunker: 'bunker', castleKeep: 'ruined keep',
    castleTower: 'ruined tower', ship: 'shipwreck', busStop: 'bus stop',
  } as Record<string, string>)[t] ?? t;
}

export function aTypeLabel(t: string) {
  const l = typeLabel(t);
  return (/^[aeiou]/.test(l) ? 'an ' : 'a ') + l;
}

export function fmtDuration(gameSec: number) {
  const h = Math.floor(gameSec / 3600);
  const d = Math.floor(h / 24);
  if (d > 0) return `${d}d ${h % 24}h`;
  const m = Math.floor((gameSec % 3600) / 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}
