// Global constants for DayZero.

/** Metres per tile. */
export const TILE = 8;
/** Map size in tiles: 2560 x 8 m = 20.48 km, the full Kostrova Oblast. */
export const MAP_TILES = 2560;
export const MAP_METERS = MAP_TILES * TILE;

/** Loot zone grid: one zone cell = ZONE_CELL tiles. */
export const ZONE_CELL = 16;
export const ZONE_GRID = MAP_TILES / ZONE_CELL;

/** Navigation grid: one nav cell = NAV_CELL tiles. */
export const NAV_CELL = 2;
export const NAV_GRID = MAP_TILES / NAV_CELL;

/** 2 real hours = 24 game hours. */
export const TIME_SCALE = 12;
/** Day runs 04:00 → 22:00 (1.5 real h), night 22:00 → 04:00 (0.5 real h). */
export const DAY_START_H = 4;
export const NIGHT_START_H = 22;

export const SURVIVOR_COUNT = 60;

export const SAVE_KEY = 'dayzero.save.v5';
export const ADMIN_KEY = 'dayzero.admin.v2';
