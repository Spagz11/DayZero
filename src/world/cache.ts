// Caches the generated world in IndexedDB so the 20 km map only has to be generated once per device.

import type { WorldData } from './types';

const DB = 'dayzero-world';
const STORE = 'worlds';
const SAVES = 'saves';
export const WORLD_VERSION = 6;

function open(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 2);
    r.onupgradeneeded = () => {
      if (!r.result.objectStoreNames.contains(STORE)) r.result.createObjectStore(STORE);
      if (!r.result.objectStoreNames.contains(SAVES)) r.result.createObjectStore(SAVES);
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

export async function loadWorld(seed: number): Promise<WorldData | null> {
  try {
    const db = await open();
    return await new Promise((res) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(`v${WORLD_VERSION}-${seed}`);
      req.onsuccess = () => res((req.result as WorldData) ?? null);
      req.onerror = () => res(null);
    });
  } catch {
    return null;
  }
}

export async function saveWorld(w: WorldData): Promise<void> {
  try {
    const db = await open();
    await new Promise<void>((res) => {
      const tx = db.transaction(STORE, 'readwrite');
      const st = tx.objectStore(STORE);
      st.clear();
      // buildings carry live loot state; store a clean copy
      st.put({ ...w, buildings: w.buildings.map((b) => ({ ...b, loot: [], lastSearched: -1, doorOpen: false })) }, `v${WORLD_VERSION}-${w.seed}`);
      tx.oncomplete = () => res();
      tx.onerror = () => res();
    });
  } catch {
    /* storage unavailable: just regenerate next time */
  }
}

/** Game saves live in IndexedDB too: a 60-survivor world outgrows localStorage's ~5 MB. Returns false on failure. */
export async function saveGame(key: string, data: unknown): Promise<boolean> {
  try {
    const db = await open();
    return await new Promise<boolean>((res) => {
      const tx = db.transaction(SAVES, 'readwrite');
      tx.objectStore(SAVES).put(data, key);
      tx.oncomplete = () => res(true);
      tx.onerror = () => res(false);
      tx.onabort = () => res(false);
    });
  } catch {
    return false;
  }
}

export async function loadGame<T>(key: string): Promise<T | null> {
  try {
    const db = await open();
    return await new Promise((res) => {
      const req = db.transaction(SAVES, 'readonly').objectStore(SAVES).get(key);
      req.onsuccess = () => res((req.result as T) ?? null);
      req.onerror = () => res(null);
    });
  } catch {
    return null;
  }
}

export async function deleteGame(key: string) {
  try {
    const db = await open();
    db.transaction(SAVES, 'readwrite').objectStore(SAVES).delete(key);
  } catch { /* ignore */ }
}
