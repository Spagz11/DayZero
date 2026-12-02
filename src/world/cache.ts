// Caches the generated world in IndexedDB so the 20 km map only has to be generated once per device.

import type { WorldData } from './types';

const DB = 'dayzero-world';
const STORE = 'worlds';
export const WORLD_VERSION = 6;

function open(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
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
