// Hidden admin console: loot zone overlay, zone painting, loot table editor, world controls.

import { TILE, ZONE_CELL, ZONE_GRID } from '../config';
import { ITEMS, ITEM_BY_ID } from '../loot/items';
import { spawnAllLoot } from '../loot/spawn';
import {
  AdminConfig, DEFAULT_TABLES, ZONES, ZONE_IDS, ZoneId, cloneTables, saveAdmin, zoneIndex,
} from '../loot/zones';
import type { Sim } from '../sim/sim';
import { esc } from './ui';

const $ = (id: string) => document.getElementById(id)!;
type Tab = 'zones' | 'loot' | 'world';

export class Admin {
  open = false;
  tab: Tab = 'zones';
  zoneOverlay = false;
  tierOverlay = false;
  paintMode = false;
  paintPan = false;
  paintZone: ZoneId = 'military';
  brush = 1;
  editZone: ZoneId = 'industrial';
  onZonesChanged?: () => void;
  onNewWorld?: () => void;

  constructor(private sim: Sim, private cfg: AdminConfig) {
    $('admin-close').onclick = () => this.hide();
    $('admin').addEventListener('click', (e) => this.onClick(e));
    $('admin').addEventListener('change', (e) => this.onChange(e));
    $('paint-bar').addEventListener('click', (e) => this.onClick(e));
  }

  show() {
    this.open = true;
    this.paintMode = false;
    $('paint-bar').classList.add('hidden');
    $('admin').classList.remove('hidden');
    this.render();
  }

  hide() {
    this.open = false;
    $('admin').classList.add('hidden');
  }

  private swatch(z: ZoneId) {
    const c = ZONES[z].color;
    return `<span class="zone-swatch" style="background:rgb(${c.join(',')})"></span>`;
  }

  render() {
    $('admin-tabs').innerHTML = (['zones', 'loot', 'world'] as Tab[])
      .map((t) => `<button class="chip ${this.tab === t ? 'on' : ''}" data-a="tab" data-v="${t}">${t === 'zones' ? 'Loot Zones' : t === 'loot' ? 'Loot Tables' : 'World'}</button>`).join('');
    const body = $('admin-body');
    const st = body.scrollTop;
    body.innerHTML = this.tab === 'zones' ? this.zonesHtml() : this.tab === 'loot' ? this.lootHtml() : this.worldHtml();
    body.scrollTop = st;
  }

  private sw(on: boolean, a: string) {
    return `<button class="switch ${on ? 'on' : ''}" data-a="${a}" aria-pressed="${on}"></button>`;
  }

  private zonesHtml() {
    const legend = ZONE_IDS.map((z) => `<div class="row"><span>${this.swatch(z)}${ZONES[z].name}</span><span class="sub">${Object.keys(this.cfg.tables[z].items).length} item types</span></div>`).join('');
    return `
      <div class="card">
        <h3>Map overlays</h3>
        <div class="toggle"><span>Show loot zones<br><span class="sub">Each zone in its colour, blending at the borders</span></span>${this.sw(this.zoneOverlay, 'zoneOverlay')}</div>
        <div class="toggle"><span>Show loot tier gradient<br><span class="sub">Blue = poor (coast) → red = rich (north-west)</span></span>${this.sw(this.tierOverlay, 'tierOverlay')}</div>
      </div>
      <div class="card">
        <h3>Paint zones</h3>
        <div class="sub">Paint loot zones straight onto the map with your finger. Buildings use the zone they stand in the next time their loot spawns.</div>
        <div class="btn-row"><button class="btn primary" data-a="startPaint">Start painting</button><button class="btn danger" data-a="resetZones">Reset zones to default</button></div>
      </div>
      <div class="card"><h3>Legend</h3>${legend}
        <div class="sub" style="margin-top:8px">Police stations, clinics, military buildings and hunting stands always use their own zone.</div>
      </div>`;
  }

  paintBarHtml() {
    const chips = ZONE_IDS.map((z) => `<button class="chip ${this.paintZone === z ? 'sel' : ''}" data-a="pz" data-v="${z}">${this.swatch(z)}${ZONES[z].name}</button>`).join('');
    return `<div class="zone-chips">${chips}</div>
      <div class="btn-row" style="margin-top:0">
        <button class="chip ${!this.paintPan ? 'on' : ''}" data-a="paintTool" data-v="paint">Paint</button>
        <button class="chip ${this.paintPan ? 'on' : ''}" data-a="paintTool" data-v="pan">Move map</button>
        <button class="chip" data-a="brush">Brush ${this.brush}</button>
        <button class="chip on" data-a="donePaint" style="margin-left:auto">Done</button>
      </div>`;
  }

  private lootHtml() {
    const z = this.editZone;
    const t = this.cfg.tables[z];
    const total = Object.values(t.items).reduce((a, b) => a + Math.max(0, b), 0) || 1;
    const chips = ZONE_IDS.map((k) => `<button class="chip ${k === z ? 'on' : ''}" data-a="ez" data-v="${k}">${this.swatch(k)}${ZONES[k].name}</button>`).join('');
    const rows = Object.entries(t.items)
      .sort((a, b) => b[1] - a[1])
      .map(([id, w]) => `<div class="item-row">
          <span>${esc(ITEM_BY_ID[id]?.name ?? id)}<br><span class="sub">${ITEM_BY_ID[id]?.cat ?? ''}${ITEM_BY_ID[id]?.rarity ? ' · rarity ' + ITEM_BY_ID[id].rarity : ''}</span></span>
          <button class="step" data-a="w-" data-v="${id}">−</button>
          <input type="number" min="0" step="0.5" value="${w}" data-a="w" data-v="${id}" inputmode="decimal" />
          <button class="step" data-a="w+" data-v="${id}">+</button>
          <span class="pct">${((Math.max(0, w) / total) * 100).toFixed(0)}%</span>
        </div>`).join('');
    const missing = ITEMS.filter((i) => !(i.id in t.items)).map((i) => `<option value="${i.id}">${esc(i.name)} (${i.cat})</option>`).join('');
    return `
      <div class="card"><div class="zone-chips">${chips}</div></div>
      <div class="card">
        <h3>${this.swatch(z)}${ZONES[z].name} spawns</h3>
        <div class="num"><label>Items per building (min)</label><input type="number" min="0" max="20" value="${t.min}" data-a="min" inputmode="numeric" /></div>
        <div class="num" style="margin-top:6px"><label>Items per building (max)</label><input type="number" min="0" max="20" value="${t.max}" data-a="max" inputmode="numeric" /></div>
        <div class="sub" style="margin-top:6px">Weight = how often an item is picked. % is its share in this zone before the tier bonus (rarer items get more common towards the north-west).</div>
        <div style="margin-top:8px">${rows || '<div class="sub">No items. Add some below.</div>'}</div>
        <div class="btn-row"><select data-a="add"><option value="">+ Add item to ${ZONES[z].name}…</option>${missing}</select></div>
        <div class="btn-row"><button class="btn" data-a="removeZero">Remove 0-weight items</button><button class="btn danger" data-a="resetZone">Reset this zone</button></div>
      </div>
      <div class="card"><div class="sub">Changes apply as loot respawns. To apply everything right now:</div>
        <div class="btn-row"><button class="btn primary" data-a="respawn">Respawn all loot now</button></div></div>`;
  }

  private worldHtml() {
    const c = this.cfg;
    const items = this.sim.world.buildings.reduce((a, b) => a + b.loot.length, 0);
    return `
      <div class="card"><h3>Loot amount</h3>
        <div class="toggle"><span>Infected population</span><b>${(c.zombieMultiplier ?? 1).toFixed(1)}× · ${this.sim.horde.alive()} alive</b></div>
        <input type="range" min="0" max="3" step="0.1" value="${c.zombieMultiplier ?? 1}" data-a="zmult" />
        <div class="toggle"><span>Global loot multiplier</span><b>${c.lootMultiplier.toFixed(1)}×</b></div>
        <input type="range" min="0" max="3" step="0.1" value="${c.lootMultiplier}" data-a="mult" />
        <div class="toggle"><span>Loot respawn time (real minutes)</span><b>${c.respawnMinutes}</b></div>
        <input type="range" min="2" max="120" step="1" value="${c.respawnMinutes}" data-a="respawnMin" />
        <div class="sub">${items} items currently lying in ${this.sim.world.buildings.length} buildings.</div>
        <div class="btn-row"><button class="btn primary" data-a="respawn">Respawn all loot now</button><button class="btn" data-a="clear">Clear all loot</button></div>
      </div>
      <div class="card"><h3>Server restart</h3>
        <div class="sub">Wipe the server like a DayZ restart: every base and car is removed, all loot respawns fresh and every survivor
        wakes up on the coast as a fresh spawn. Survivors keep their personalities and remember the people they've met.</div>
        <div class="sub">${this.sim.bases.length} bases · ${this.sim.vehicles.length} cars on the map.</div>
        <div class="btn-row"><button class="btn danger" data-a="wipe">Wipe server</button></div>
      </div>
      <div class="card"><h3>World</h3>
        <div class="sub">Seed ${this.sim.world.seed}. Generating a new world wipes all survivors' memories and starts over.</div>
        <div class="btn-row"><button class="btn danger" data-a="newWorld">Generate new world</button><button class="btn danger" data-a="resetAll">Reset admin settings</button></div>
      </div>`;
  }

  private persist() {
    saveAdmin(this.cfg);
  }

  private onChange(e: Event) {
    const el = e.target as HTMLInputElement;
    const a = el.dataset.a;
    const t = this.cfg.tables[this.editZone];
    if (a === 'w') t.items[el.dataset.v!] = Math.max(0, parseFloat(el.value) || 0);
    else if (a === 'min') t.min = Math.max(0, parseInt(el.value) || 0);
    else if (a === 'max') t.max = Math.max(t.min, parseInt(el.value) || 0);
    else if (a === 'add' && el.value) t.items[el.value] = 3;
    else if (a === 'mult') this.cfg.lootMultiplier = parseFloat(el.value);
    else if (a === 'respawnMin') this.cfg.respawnMinutes = parseInt(el.value);
    else if (a === 'zmult') { this.cfg.zombieMultiplier = parseFloat(el.value); this.sim.horde.populate(this.cfg.zombieMultiplier); }
    else return;
    this.persist();
    this.render();
  }

  private onClick(e: Event) {
    const el = (e.target as HTMLElement).closest('[data-a]') as HTMLElement | null;
    if (!el || el.tagName === 'SELECT' || el.tagName === 'INPUT') return;
    const a = el.dataset.a!, v = el.dataset.v!;
    const t = this.cfg.tables[this.editZone];
    switch (a) {
      case 'tab': this.tab = v as Tab; break;
      case 'zoneOverlay': this.zoneOverlay = !this.zoneOverlay; break;
      case 'tierOverlay': this.tierOverlay = !this.tierOverlay; break;
      case 'ez': this.editZone = v as ZoneId; break;
      case 'w-': t.items[v] = Math.max(0, (t.items[v] ?? 0) - 1); this.persist(); break;
      case 'w+': t.items[v] = (t.items[v] ?? 0) + 1; this.persist(); break;
      case 'removeZero':
        for (const k of Object.keys(t.items)) if (t.items[k] <= 0) delete t.items[k];
        this.persist();
        break;
      case 'resetZone':
        this.cfg.tables[this.editZone] = cloneTables(DEFAULT_TABLES)[this.editZone];
        this.persist();
        break;
      case 'respawn':
        spawnAllLoot(this.sim.world, this.cfg, (Math.random() * 1e9) | 0, this.sim.gameTime);
        for (const b of this.sim.world.buildings) { b.lastSearched = -1; b.doorOpen = false; }
        this.flash('All loot respawned with the current rules.');
        break;
      case 'clear':
        for (const b of this.sim.world.buildings) b.loot = [];
        this.flash('All loot cleared.');
        break;
      case 'startPaint':
        this.paintMode = true;
        this.zoneOverlay = true;
        this.paintPan = false;
        $('admin').classList.add('hidden');
        this.open = false;
        $('paint-bar').classList.remove('hidden');
        $('paint-bar').innerHTML = this.paintBarHtml();
        return;
      case 'pz': this.paintZone = v as ZoneId; $('paint-bar').innerHTML = this.paintBarHtml(); return;
      case 'paintTool': this.paintPan = v === 'pan'; $('paint-bar').innerHTML = this.paintBarHtml(); return;
      case 'brush': this.brush = this.brush % 3 + 1; $('paint-bar').innerHTML = this.paintBarHtml(); return;
      case 'donePaint':
        this.paintMode = false;
        $('paint-bar').classList.add('hidden');
        this.show();
        return;
      case 'resetZones':
        this.sim.world.zones.set(this.sim.world.zonesDefault);
        this.cfg.zoneGrid = null;
        this.persist();
        this.onZonesChanged?.();
        break;
      case 'wipe':
        if (confirm('Wipe the server? All bases and cars are removed, loot respawns, and everyone starts again as a fresh spawn.')) {
          this.sim.wipe();
          this.flash('Server wiped. Everyone is back on the coast.');
        }
        break;
      case 'newWorld':
        if (confirm('Generate a brand new world? Everything in the current one is lost.')) this.onNewWorld?.();
        return;
      case 'resetAll':
        if (confirm('Reset all loot tables, zones and settings to default?')) {
          const d = { tables: cloneTables(DEFAULT_TABLES), zoneGrid: null, lootMultiplier: 1, respawnMinutes: 45, zombieMultiplier: 1 };
          Object.assign(this.cfg, d);
          this.sim.world.zones.set(this.sim.world.zonesDefault);
          this.persist();
          this.onZonesChanged?.();
        }
        break;
      default: return;
    }
    this.render();
  }

  private flash(msg: string) {
    const t = document.getElementById('toast')!;
    t.textContent = msg;
    t.classList.remove('hidden');
    setTimeout(() => t.classList.add('hidden'), 2500);
  }

  /** Paint at a world position (metres). */
  paintAt(x: number, y: number) {
    const cx = Math.floor(x / TILE / ZONE_CELL), cy = Math.floor(y / TILE / ZONE_CELL);
    const r = this.brush - 1;
    let changed = false;
    for (let oy = -r; oy <= r; oy++) for (let ox = -r; ox <= r; ox++) {
      const zx = cx + ox, zy = cy + oy;
      if (zx < 0 || zy < 0 || zx >= ZONE_GRID || zy >= ZONE_GRID) continue;
      const i = zy * ZONE_GRID + zx;
      const v = zoneIndex(this.paintZone);
      if (this.sim.world.zones[i] !== v) { this.sim.world.zones[i] = v; changed = true; }
    }
    if (changed) {
      this.cfg.zoneGrid = Array.from(this.sim.world.zones);
      this.persist();
      this.onZonesChanged?.();
    }
  }
}

