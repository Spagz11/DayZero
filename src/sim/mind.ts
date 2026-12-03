// The mind layer between personality and action.
//
// A survivor's archetype only sets their *baseline* temperament. What they actually do each moment
// comes from their effective traits: the baseline pushed around by fear, adrenaline, impatience,
// boredom, curiosity, desperation, how much gear they stand to lose, and a slowly drifting mood
// of their own. So a coward can get fed up and jog across a field, and a hardened bandit can
// hear a shot close by and dive for cover. Experiences also leave scars that shift the baseline.

import { Rng, clamp } from '../rng';
import type { Survivor, Traits } from './survivor';

export interface Mood {
  /** fed up with waiting / sneaking: pushes towards risky shortcuts (0..1) */
  impatience: number;
  /** something caught their eye (0..1) */
  curiosity: number;
  /** nothing has happened for a while (0..1) */
  boredom: number;
  /** a slow random walk: some days you feel brave, some days jumpy (-1..1) */
  nerve: number;
  /** spike after danger, fades in a minute or two (0..1) */
  adrenaline: number;
}

export function newMood(rng: Rng): Mood {
  return { impatience: rng.range(0, 0.3), curiosity: rng.range(0, 0.4), boredom: 0, nerve: rng.range(-0.4, 0.4), adrenaline: 0 };
}

/** How much this person stands to lose: good gear and a long life make people careful. 0..1 */
export function lifeValue(s: Survivor, gear: number, gameTime: number) {
  return clamp(gear / 10, 0, 1) * 0.75 + clamp((gameTime - s.lifeStart) / (3600 * 24), 0, 1) * 0.25;
}

const WAITING = new Set(['scout', 'hide', 'overwatch', 'ambush', 'holdout', 'follow']);

/** Called every think (~2 s of real time). */
export function updateMood(s: Survivor, rng: Rng, dtReal: number) {
  const m = s.mood;
  const k = dtReal / 2;
  m.nerve = clamp(m.nerve * (1 - 0.02 * k) + rng.range(-0.09, 0.09) * Math.sqrt(k), -1, 1);
  const waiting = s.goal && WAITING.has(s.goal.kind);
  const sneaking = s.pace === 'crouch' || s.pace === 'walk';
  m.impatience = clamp(m.impatience + (waiting || sneaking ? 0.018 : -0.03) * k + rng.range(-0.01, 0.02) * k, 0, 1);
  m.boredom = clamp(m.boredom + 0.006 * k, 0, 1);
  m.curiosity = clamp(m.curiosity * (1 - 0.04 * k) + (rng.chance(0.03 * k) ? rng.range(0.2, 0.6) : 0), 0, 1);
  m.adrenaline = clamp(m.adrenaline - 0.025 * k, 0, 1);
}

/** Something happened (a find, an encounter, a fight): no longer bored, maybe wired. */
export function excite(s: Survivor, amount: number, adrenaline = 0) {
  s.mood.boredom = clamp(s.mood.boredom - amount, 0, 1);
  s.mood.adrenaline = clamp(s.mood.adrenaline + adrenaline, 0, 1);
  if (adrenaline > 0.2) s.mood.impatience = clamp(s.mood.impatience - 0.3, 0, 1);
}

/** The traits that actually drive decisions right now. */
export function effectiveTraits(s: Survivor, lv: number, desperate: number, grouped: boolean): Traits {
  const b = s.base, m = s.mood, f = s.fear;
  return {
    caution: clamp(b.caution + f * 0.45 + m.adrenaline * 0.12 + lv * 0.3 - m.impatience * 0.42 - m.boredom * 0.18 + m.nerve * 0.15 - desperate * 0.3 - (grouped ? 0.08 : 0), 0, 1),
    bravery: clamp(b.bravery - f * 0.45 + lv * 0.12 + m.adrenaline * 0.1 - m.nerve * 0.12 + m.boredom * 0.1 + (grouped ? 0.12 : 0), 0, 1),
    sociability: clamp(b.sociability - lv * 0.3 - f * 0.15 + m.boredom * 0.15 + (grouped ? 0 : 0.05), 0, 1),
    greed: clamp(b.greed + m.boredom * 0.15 + (lv < 0.15 ? 0.12 : 0) + desperate * 0.2, 0, 1),
    honesty: clamp(b.honesty - desperate * 0.25 + m.nerve * 0.05, 0, 1),
    generosity: clamp(b.generosity - lv * 0.15 - desperate * 0.35, 0, 1),
  };
}

export type Scar = 'robbed' | 'betrayed' | 'helped' | 'shotAt' | 'killed';

/** Experiences permanently reshape who someone is: robbed people turn mean, helped people soften. */
export function scar(s: Survivor, what: Scar) {
  const b = s.base;
  const d = (k: keyof Traits, v: number) => { b[k] = clamp(b[k] + v, 0.02, 0.98); };
  switch (what) {
    case 'robbed': d('honesty', -0.07); d('caution', 0.04); d('sociability', -0.05); d('greed', 0.03); break;
    case 'betrayed': d('sociability', -0.12); d('honesty', -0.05); d('caution', 0.06); d('generosity', -0.05); break;
    case 'helped': d('generosity', 0.04); d('sociability', 0.03); d('honesty', 0.02); break;
    case 'shotAt': d('caution', 0.03); d('bravery', 0.01); break;
    case 'killed': d('greed', 0.04); d('honesty', -0.03); d('bravery', 0.03); break;
  }
}

/** A short description of how someone is feeling right now, for the survivor panel. */
export function moodWords(s: Survivor, lv: number): string[] {
  const m = s.mood, out: string[] = [];
  if (s.fear > 0.6 || m.adrenaline > 0.5) out.push('on edge');
  if (m.impatience > 0.6) out.push('impatient');
  if (m.boredom > 0.6) out.push('bored');
  if (m.curiosity > 0.5) out.push('curious');
  if (m.nerve > 0.5) out.push('feeling bold');
  if (m.nerve < -0.5) out.push('jumpy');
  if (lv > 0.6) out.push('a lot to lose');
  else if (lv < 0.15) out.push('nothing to lose');
  return out;
}
