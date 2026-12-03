// Survivor data model. Everything a survivor "knows" lives in `mem`; they never read the
// true world state directly except through perception (see sim.ts).

import type { LootItem } from '../world/types';
import { Rng, clamp } from '../rng';
import type { Mood } from './mind';

export interface Traits {
  caution: number;
  sociability: number;
  greed: number;
  bravery: number;
  honesty: number;
  generosity: number;
}

export type Archetype =
  | 'Woodsman' | 'Scavenger' | 'Hermit' | 'Good Samaritan' | 'Paranoid' | 'Opportunist' | 'Wanderer' | 'Daredevil';

export interface RouteStyle {
  road: number;
  open: number;
  forest: number;
}

const ARCH: Record<Archetype, { t: Traits; route: RouteStyle; desc: string }> = {
  Woodsman: { t: { caution: 0.6, sociability: 0.3, greed: 0.3, bravery: 0.6, honesty: 0.7, generosity: 0.5 }, route: { road: 1.2, open: 1.4, forest: 0.8 }, desc: 'At home in the forest. Avoids towns whenever possible.' },
  Scavenger: { t: { caution: 0.45, sociability: 0.5, greed: 0.75, bravery: 0.5, honesty: 0.5, generosity: 0.3 }, route: { road: 0.8, open: 1, forest: 1.1 }, desc: 'Lives to loot. Checks every drawer.' },
  Hermit: { t: { caution: 0.85, sociability: 0.1, greed: 0.3, bravery: 0.3, honesty: 0.6, generosity: 0.3 }, route: { road: 2, open: 1.8, forest: 0.8 }, desc: 'Wants nothing to do with anyone.' },
  'Good Samaritan': { t: { caution: 0.35, sociability: 0.9, greed: 0.2, bravery: 0.6, honesty: 0.95, generosity: 0.9 }, route: { road: 0.9, open: 1, forest: 1.1 }, desc: 'Still believes people are good.' },
  Paranoid: { t: { caution: 0.95, sociability: 0.15, greed: 0.5, bravery: 0.35, honesty: 0.3, generosity: 0.1 }, route: { road: 1.8, open: 1.6, forest: 0.85 }, desc: 'Trusts nobody. Sees threats everywhere.' },
  Opportunist: { t: { caution: 0.5, sociability: 0.6, greed: 0.9, bravery: 0.65, honesty: 0.15, generosity: 0.1 }, route: { road: 0.9, open: 1.1, forest: 1 }, desc: 'Friendly face, sharp eyes on your backpack.' },
  Wanderer: { t: { caution: 0.4, sociability: 0.6, greed: 0.4, bravery: 0.5, honesty: 0.7, generosity: 0.6 }, route: { road: 0.85, open: 1, forest: 1 }, desc: 'Drifts from town to town, curious about everyone.' },
  Daredevil: { t: { caution: 0.15, sociability: 0.5, greed: 0.7, bravery: 0.95, honesty: 0.5, generosity: 0.4 }, route: { road: 0.7, open: 0.9, forest: 1.2 }, desc: 'Runs straight for the good stuff.' },
};

export const ARCHETYPES = Object.keys(ARCH) as Archetype[];
export const archetypeDesc = (a: Archetype) => ARCH[a].desc;

export interface PersonMemory {
  trust: number; // -1..1
  met: number; // conversations
  seen: number;
  lastX: number;
  lastY: number;
  lastT: number; // game time
  knowsName: boolean;
  lastEncounterReal: number; // ms timestamp of last social decision
  note: string;
  /** real ms when I last stopped to watch them before deciding */
  observed?: number;
}

export interface Belief {
  kind: 'heard' | 'saw' | 'body';
  x: number;
  y: number;
  t: number; // game time
  what: string;
}

export interface Memory {
  /** building id -> game time last searched by me (-1 = seen, never searched) */
  buildings: Record<number, number>;
  /** settlement index -> last visit game time */
  settlements: Record<number, number>;
  /** known water source POI ids */
  water: number[];
  natural: { x: number; y: number }[];
  people: Record<number, PersonMemory>;
  deaths: { x: number; y: number; t: number; cause: string; settlement: number }[];
  avoid: { x: number; y: number; r: number; until: number; why: string }[];
  beliefs: Belief[];
  /** told-about loot tips: settlement index -> game time */
  tips: Record<number, number>;
  /** settlement index -> game time last scouted from outside */
  scouted: Record<number, number>;
  /** cars I've seen: where, when, and what it was missing when I last looked (null = not inspected) */
  cars: Record<number, { x: number; y: number; t: number; miss: string[] | null }>;
  /** other people's bases I know about */
  bases: Record<number, { x: number; y: number; t: number; raidedAt?: number }>;
}

export type GoalKind =
  | 'travel' | 'loot' | 'water' | 'rest' | 'approach' | 'talk' | 'avoid' | 'hide' | 'follow'
  | 'investigate' | 'lootBody' | 'wander' | 'idle'
  | 'overwatch' | 'ambush' | 'escort' | 'holdup' | 'holdout' | 'hunt'
  | 'fight' | 'flee' | 'crash' | 'scout' | 'forage'
  | 'drive' | 'repair' | 'refuel' | 'work' | 'raid';

export interface Combat {
  target: number; // survivor id or zombie id
  zombie: boolean;
  since: number; // real ms
  lastSeen: number; // real ms
  lastX: number;
  lastY: number;
  nextAttack: number; // real ms
  reason: string;
}

export type AmbitionKind =
  | 'gearUp' | 'military' | 'bandit' | 'watcher' | 'revenge' | 'company' | 'woodsman' | 'settle' | 'samaritan'
  | 'mechanic' | 'builder';

export interface Ambition {
  kind: AmbitionKind;
  label: string;
  /** survivor id (revenge), settlement index (watcher / military) or building id (settle) */
  target: number;
  since: number; // game time
}

export interface Goal {
  kind: GoalKind;
  x: number;
  y: number;
  target?: number; // building / poi / survivor / settlement / body id
  label: string;
  since: number; // game time
  until?: number; // real ms
  score: number;
  /** reached the spot (overwatch, ambush, holdout) */
  arrived?: boolean;
  /** base work: chop, haul, saw, build, stash, take */
  task?: string;
  /** final destination when the goal has a first leg (walk to the car, then drive) */
  dx?: number;
  dy?: number;
}

export interface SpeechLine {
  text: string;
  at: number; // real ms
}

export interface Survivor {
  id: number;
  first: string;
  last: string;
  archetype: Archetype;
  /** baseline personality (archetype + life experience); drifts slowly with scars */
  base: Traits;
  /** effective traits right now: base pushed around by mood, fear, gear and need. Recomputed every think. */
  traits: Traits;
  mood: Mood;
  /** stride variation: people don't all move like metronomes (0.85..1.12) */
  gait: number;
  /** real ms of the last mood update */
  moodAt: number;
  /** real ms before which no new whim is considered */
  whimAt: number;
  route: RouteStyle;
  alive: boolean;
  respawnAt: number; // real ms
  x: number;
  y: number;
  heading: number;
  speed: number;
  pace: 'still' | 'crouch' | 'walk' | 'jog' | 'sprint';
  health: number;
  food: number;
  water: number;
  energy: number;
  inv: LootItem[];
  goal: Goal | null;
  path: { x: number; y: number }[];
  pathI: number;
  busyUntil: number; // real ms
  busyLabel: string;
  thought: string;
  thoughtAt: number;
  lines: SpeechLine[];
  mem: Memory;
  aware: Record<number, number>;
  convo: number;
  lives: number;
  lifeStart: number; // game time
  totalTime: number; // game seconds survived across lives
  light: boolean;
  nextThink: number; // real ms
  nextPerceive: number;
  stuck: number;
  lastX: number;
  lastY: number;
  needPath: boolean;
  lastDest?: number;
  // ---- Phase 2
  fear: number; // 0..1
  morale: number; // 0..1
  ambition: Ambition | null;
  group: number; // 0 = alone
  grudges: number[];
  /** set when robbed while asleep; discovered on waking */
  betrayedBy: number;
  nextAmbitionCheck: number; // real ms
  /** an urgent need that has put the plan on hold */
  onHold?: 'food' | 'water' | 'bandage' | 'warmth' | 'sleep';
  /** something found by luck that might change their plans */
  lucky?: string;
  // ---- Stage 3
  bleeding: number; // health lost per second
  infection: number; // 0..1
  ammo: Record<string, number>;
  kills: { z: number; s: number };
  combat: Combat | null;
  lastHurtBy: number; // survivor id, -2 infected, -1 none
  lastHurtAt: number; // real ms
  // ---- Stage 5
  warmth: number; // 0 hypothermic .. 100 hot
  wet: number; // 0..1
  /** infected seen recently (routes go round them) */
  zSeen: { id: number; x: number; y: number; at: number }[];
  replanAt: number; // real ms of the last forced replan
  /** goal to go back to after a short interruption (scouting) */
  resume?: Goal | null;
  /** a betrayal decided earlier, carried out when the moment comes */
  plot?: { target: number; at: number; kind: 'shoot' | 'rob' };
  /** a lone wolf: rarely teams up */
  loner: boolean;
  /** vehicle I drive (-1 none) */
  car: number;
  /** vehicle I'm sitting in (-1 on foot) */
  inCar: number;
  /** base I'm building or living in (-1 none) */
  home: number;
  /** dragging a log */
  hauling: boolean;
  /** real ms of the last group check-in (splitting up) */
  groupSince: number;
}

export function makeTraits(rng: Rng, a: Archetype): Traits {
  const b = ARCH[a].t;
  const j = (v: number) => clamp(v + rng.range(-0.15, 0.15), 0, 1);
  return {
    caution: j(b.caution), sociability: j(b.sociability), greed: j(b.greed),
    bravery: j(b.bravery), honesty: j(b.honesty), generosity: j(b.generosity),
  };
}

export function routeFor(a: Archetype): RouteStyle {
  return { ...ARCH[a].route };
}

export function emptyMemory(): Memory {
  return { buildings: {}, settlements: {}, water: [], natural: [], people: {}, deaths: [], avoid: [], beliefs: [], tips: {}, scouted: {}, cars: {}, bases: {} };
}

export function fullName(s: Survivor) {
  return `${s.first} ${s.last}`;
}
