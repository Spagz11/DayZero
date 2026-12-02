// Clock and weather.

import { DAY_START_H, NIGHT_START_H } from '../config';
import { Rng, clamp, smoothstep } from '../rng';

export const GAME_DAY = 24 * 3600;

export function hourOf(gameTime: number) {
  return ((gameTime % GAME_DAY) + GAME_DAY) % GAME_DAY / 3600;
}
export function dayOf(gameTime: number) {
  return Math.floor(gameTime / GAME_DAY) + 1;
}
export function clockString(gameTime: number) {
  const h = hourOf(gameTime);
  const hh = Math.floor(h), mm = Math.floor((h - hh) * 60);
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

/** 0 = full daylight, 1 = darkest night. Dusk 20:30→22:00, dawn 04:00→05:30. */
export function darkness(gameTime: number) {
  const h = hourOf(gameTime);
  if (h >= NIGHT_START_H || h < DAY_START_H) return 1;
  if (h >= NIGHT_START_H - 1.5) return smoothstep(NIGHT_START_H - 1.5, NIGHT_START_H, h);
  if (h < DAY_START_H + 1.5) return 1 - smoothstep(DAY_START_H, DAY_START_H + 1.5, h);
  return 0;
}

/** Moon brightness 0..1 by day (8-day cycle). */
export function moonLight(gameTime: number) {
  const phase = (dayOf(gameTime) % 8) / 8;
  return 0.5 - 0.5 * Math.cos(phase * Math.PI * 2);
}

export type WeatherKind = 'clear' | 'overcast' | 'fog' | 'rain' | 'storm';

export interface WeatherState {
  kind: WeatherKind;
  /** game seconds until next change */
  remaining: number;
  // smoothed values 0..1
  cloud: number;
  rain: number;
  fog: number;
  wind: number;
  lightning: number;
}

const TARGET: Record<WeatherKind, { cloud: number; rain: number; fog: number; wind: number }> = {
  clear: { cloud: 0.1, rain: 0, fog: 0, wind: 0.2 },
  overcast: { cloud: 0.7, rain: 0, fog: 0.05, wind: 0.4 },
  fog: { cloud: 0.6, rain: 0, fog: 0.85, wind: 0.05 },
  rain: { cloud: 0.85, rain: 0.6, fog: 0.15, wind: 0.5 },
  storm: { cloud: 1, rain: 1, fog: 0.2, wind: 0.95 },
};

const NEXT: Record<WeatherKind, { w: number; v: WeatherKind }[]> = {
  clear: [{ w: 3, v: 'clear' }, { w: 4, v: 'overcast' }, { w: 1, v: 'fog' }],
  overcast: [{ w: 2, v: 'clear' }, { w: 2, v: 'overcast' }, { w: 3, v: 'rain' }, { w: 1, v: 'fog' }],
  fog: [{ w: 3, v: 'overcast' }, { w: 1, v: 'clear' }],
  rain: [{ w: 3, v: 'overcast' }, { w: 1, v: 'rain' }, { w: 1, v: 'storm' }],
  storm: [{ w: 3, v: 'rain' }, { w: 1, v: 'overcast' }],
};

export function newWeather(): WeatherState {
  return { kind: 'overcast', remaining: 3 * 3600, cloud: 0.6, rain: 0, fog: 0.05, wind: 0.4, lightning: 0 };
}

export function updateWeather(w: WeatherState, dtGame: number, rng: Rng) {
  w.remaining -= dtGame;
  if (w.remaining <= 0) {
    w.kind = rng.weighted(NEXT[w.kind]) ?? 'clear';
    w.remaining = rng.range(1.5, 5) * 3600;
  }
  const t = TARGET[w.kind];
  const k = clamp(dtGame / 1800, 0, 1); // ~30 game-minute transitions
  w.cloud += (t.cloud - w.cloud) * k;
  w.rain += (t.rain - w.rain) * k;
  w.fog += (t.fog - w.fog) * k;
  w.wind += (t.wind - w.wind) * k;
  w.lightning = Math.max(0, w.lightning - dtGame / 20);
  if (w.kind === 'storm' && rng.chance(dtGame / 400)) w.lightning = 1;
}

export function weatherLabel(w: WeatherState) {
  return { clear: 'Clear', overcast: 'Overcast', fog: 'Fog', rain: 'Rain', storm: 'Thunderstorm' }[w.kind];
}
