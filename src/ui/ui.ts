// HUD, survivor panel, survivor list, event log.

import { ITEM_BY_ID, itemName } from '../loot/items';
import { GUNS, bestGun, bestMelee } from '../sim/weapons';
import { capacity, used, worn } from '../sim/inventory';
import { CAR_MODELS, missing, partName } from '../sim/vehicles';
import { progress as baseProgress, locked as baseLocked } from '../sim/bases';
import type { LogEntry, Sim } from '../sim/sim';
import { fmtDuration } from '../sim/sim';
import { archetypeDesc, fullName, Survivor } from '../sim/survivor';
import { clockString, dayOf, weatherLabel } from '../sim/time';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

export type SheetMode = 'none' | 'survivor' | 'list' | 'log';

export class UI {
  mode: SheetMode = 'none';
  selected = -1;
  follow = true;
  logFilter: LogEntry['kind'] | 'all' = 'all';
  logOnlySelected = false;
  onSelect?: (id: number) => void;
  private lastSheet = '';

  constructor(private sim: Sim) {
    $('sheet-close').onclick = () => this.close();
    $('btn-survivors').onclick = () => this.open(this.mode === 'list' ? 'none' : 'list');
    $('btn-log').onclick = () => this.open(this.mode === 'log' ? 'none' : 'log');
    $('speed').onclick = () => {
      const speeds = [1, 2, 4, 8];
      sim.speed = speeds[(speeds.indexOf(sim.speed) + 1) % speeds.length];
      $('speed').textContent = `${sim.speed}×`;
      $('speed').classList.toggle('on', sim.speed > 1);
    };
    $('sheet-body').addEventListener('click', (e) => {
      const t = (e.target as HTMLElement).closest('[data-act]') as HTMLElement | null;
      if (!t) return;
      const act = t.dataset.act!;
      if (act === 'select') this.select(+t.dataset.id!);
      if (act === 'filter') { this.logFilter = t.dataset.f as typeof this.logFilter; this.render(true); }
      if (act === 'only') { this.logOnlySelected = !this.logOnlySelected; this.render(true); }
      if (act === 'logfor') { this.logOnlySelected = true; this.open('log'); }
      if (act === 'back') this.open('survivor');
    });
  }

  select(id: number) {
    this.selected = id;
    this.follow = true;
    this.onSelect?.(id);
    this.open(id >= 0 ? 'survivor' : 'none');
  }

  open(mode: SheetMode) {
    this.mode = mode;
    $('sheet').classList.toggle('hidden', mode === 'none');
    this.lastSheet = '';
    this.render(true);
    if (mode === 'log') $('sheet-body').scrollTop = 0;
  }

  close() {
    if (this.mode === 'survivor') this.selected = -1;
    this.open('none');
  }

  toast(html: string, ms = 5000) {
    const t = $('toast');
    t.innerHTML = html;
    t.classList.remove('hidden');
    clearTimeout((t as any)._h);
    (t as any)._h = setTimeout(() => t.classList.add('hidden'), ms);
  }

  hud() {
    const sim = this.sim;
    $('clock-time').textContent = `DAY ${dayOf(sim.gameTime)} · ${clockString(sim.gameTime)}`;
    const dark = sim.dark;
    const phase = dark > 0.95 ? 'Night' : dark > 0.05 ? (clockString(sim.gameTime) < '12' ? 'Dawn' : 'Dusk') : 'Day';
    $('clock-weather').textContent = `${phase} · ${weatherLabel(sim.weather)}`;
    $('alive').textContent = `${sim.survivors.filter((s) => s.alive).length} alive · ${sim.horde.alive()} infected`;
  }

  render(force = false) {
    const body = $('sheet-body');
    let title = '', html = '';
    if (this.mode === 'survivor') {
      const s = this.sim.survivors[this.selected];
      if (!s) { this.open('none'); return; }
      title = fullName(s);
      html = this.survivorHtml(s);
    } else if (this.mode === 'list') {
      title = 'Survivors';
      html = this.listHtml();
    } else if (this.mode === 'log') {
      title = 'Admin Log';
      html = this.logHtml();
    }
    if (!force && html === this.lastSheet) return;
    this.lastSheet = html;
    $('sheet-title').textContent = title;
    const st = body.scrollTop;
    body.innerHTML = html;
    body.scrollTop = st;
  }

  private survivorHtml(s: Survivor) {
    const sim = this.sim;
    const bar = (label: string, v: number, color: string) =>
      `<span>${label}</span><div class="bar"><i style="width:${Math.max(0, Math.min(100, v))}%;background:${color}"></i></div><span>${Math.round(v)}</span>`;
    const activity = !s.alive ? 'Dead. Waiting to wash up on the coast…' : s.busyLabel && sim.now < s.busyUntil ? s.busyLabel : s.goal?.label ?? 'Standing still';
    const inv = new Map<string, number>();
    for (const it of s.inv) inv.set(it.id, (inv.get(it.id) ?? 0) + 1);
    const gun = bestGun(s.inv, s.ammo);
    const guns = s.inv.filter((i) => GUNS[i.id]).map((i) => GUNS[i.id]);
    const armed = [
      ...guns.map((g) => `<span class="tag ${g === gun ? 'good' : ''}">${itemName(g.id)} · ${s.ammo[g.cal] ?? 0} rounds</span>`),
      `<span class="tag">${bestMelee(s.inv).name === 'fists' ? 'Bare fists' : itemName(bestMelee(s.inv).id)}</span>`,
    ].join('');
    const status = [
      s.bleeding > 0 ? `<span class="tag bad">Bleeding${s.bleeding > 0.6 ? ' heavily' : ''}</span>` : '',
      s.infection > 0 ? `<span class="tag bad">Infected (${Math.round(s.infection * 100)}%)</span>` : '',
      s.combat ? `<span class="tag bad">In combat</span>` : '',
      s.warmth < 25 ? `<span class="tag bad">Freezing</span>` : s.warmth < 40 ? `<span class="tag">Cold</span>` : '',
      s.wet > 0.6 ? `<span class="tag">Soaked</span>` : '',
      s.health < 40 ? `<span class="tag bad">Badly hurt</span>` : '',
      s.loner ? `<span class="tag">Lone wolf</span>` : '',
      s.inCar >= 0 ? `<span class="tag good">In a car</span>` : '',
    ].join('');
    const wornSet = worn(s.inv);
    const wornHtml = [...wornSet].map((i) => `<span class="tag">${itemName(i.id)}</span>`).join('') || '<span class="sub">Rags</span>';
    inv.clear();
    for (const it of s.inv) if (!wornSet.has(it)) inv.set(it.id, (inv.get(it.id) ?? 0) + 1);
    const car = s.car >= 0 ? sim.vehicles.find((v) => v.id === s.car) : null;
    const carHtml = car ? `<div class="section"><h4>Car</h4><div><b>${CAR_MODELS[car.model].name}</b>${s.inCar === car.id ? ' · driving' : ` · parked near ${sim.placeName(car.x, car.y)}`}</div>
      <div class="sub">Fuel ${Math.round(car.fuel)} L · radiator ${Math.round(car.coolant * 100)}% · engine ${Math.round(car.engine)}%${missing(car).length ? ` · needs ${missing(car).map(partName).join(', ')}` : ''}</div></div>` : '';
    const home = s.home >= 0 ? sim.bases.find((b) => b.id === s.home) : null;
    const baseHtml = home ? `<div class="section"><h4>Base</h4><div><b>${home.name[0].toUpperCase() + home.name.slice(1)}</b> near ${sim.placeName(home.x, home.y)}${home.breached ? ' · <span class="tag bad">broken into</span>' : baseLocked(home) ? ` · locked (code ${home.code})` : ''}</div>
      <div class="sub">${Math.round(baseProgress(home) * 100)}% built · ${home.logs} logs and ${home.planks} plank bundles on site · stash: ${home.stash.length ? home.stash.map((i) => itemName(i.id)).join(', ') : 'empty'}</div></div>` : '';
    const invHtml = [...inv.entries()]
      .sort((a, b) => (ITEM_BY_ID[b[0]]?.rarity ?? 0) - (ITEM_BY_ID[a[0]]?.rarity ?? 0))
      .map(([id, n]) => `<span class="tag">${itemName(id)}${n > 1 ? ` ×${n}` : ''}</span>`).join('') || '<span class="sub">Nothing</span>';
    const T = s.base;
    const moodTags = sim.moodOf(s).map((w) => `<span class="tag">${w}</span>`).join('');
    const traits = [
      ['Cautious', T.caution], ['Social', T.sociability], ['Greedy', T.greed], ['Brave', T.bravery], ['Honest', T.honesty], ['Generous', T.generosity],
    ].map(([n, v]) => bar(n as string, (v as number) * 100, '#8b8670')).join('');
    const people = Object.entries(s.mem.people)
      .sort((a, b) => b[1].lastT - a[1].lastT)
      .slice(0, 8)
      .map(([id, m]) => {
        const o = sim.survivors[+id];
        const name = m.knowsName ? o.first : `Stranger <span class="sub">(${o.first})</span>`;
        const cls = m.trust > 0.25 ? 'good' : m.trust < -0.2 ? 'bad' : '';
        const rel = s.grudges.includes(o.id) ? 'wants revenge' : m.note ? m.note : m.trust > 0.5 ? 'trusts' : m.trust > 0.15 ? 'likes' : m.trust < -0.35 ? 'hates' : m.trust < -0.1 ? 'distrusts' : m.met ? 'met' : 'has seen';
        return `<div class="row tap" data-act="select" data-id="${o.id}"><span>${name}</span><span class="tag ${cls}">${rel}</span></div>`;
      }).join('') || '<span class="sub">Nobody yet.</span>';
    const searched = Object.values(s.mem.buildings).filter((v) => v >= 0).length;
    const known = Object.keys(s.mem.buildings).length;
    const deaths = s.mem.deaths.slice(-4).reverse().map((d) => `<div class="row"><span>${d.cause}</span><span class="sub">${sim.placeName(d.x, d.y)}</span></div>`).join('');
    const avoid = s.mem.avoid.filter((a) => a.until > sim.gameTime).map((a) => `<span class="tag bad">${sim.placeName(a.x, a.y)}: ${a.why}</span>`).join('');
    const alive = s.alive ? fmtDuration(sim.gameTime - s.lifeStart) : '—';
    const steps = sim.ambitionSteps(s);
    const aim = s.ambition ? `<div class="section"><h4>Aim</h4><div><b>${esc(s.ambition.label)}</b></div>
      ${s.onHold ? `<div class="tag bad">On hold: needs ${({ food: 'food', water: 'water', bandage: 'a bandage', warmth: 'warmth', sleep: 'sleep' } as Record<string, string>)[s.onHold]}</div>` : ''}
      <div class="steps">${(() => { const nowI = steps.findIndex((x) => !x.done); return steps.map((st, i) => `<div class="step-row ${st.done ? 'done' : ''}">${st.done ? '✓' : i === nowI ? '▶' : '○'} ${i === nowI ? `<b>${esc(st.text)}</b>` : esc(st.text)}</div>`).join(''); })()}</div>
      ${(() => { const w = sim.currentWant(s); return w ? `<div class="sub">Looking for: ${esc(w.text)}</div>` : ''; })()}</div>` : '';
    const grp = sim.groupOf(s);
    const group = grp ? `<div class="section"><h4>Group</h4><div class="tags">${grp.members.map((id) => {
      const m = sim.survivors[id];
      return `<span class="tag tap ${id === grp.leader ? 'good' : ''}" data-act="select" data-id="${id}">${esc(m.first)}${id === grp.leader ? ' (leader)' : ''}</span>`;
    }).join('')}</div></div>` : '';
    return `
      <div class="kicker">${s.archetype} · Life #${s.lives}</div>
      <div class="sub">${archetypeDesc(s.archetype)}</div>
      <div class="activity">${esc(activity)}</div>
      ${status ? `<div class="tags" style="margin-top:6px">${status}</div>` : ''}
      ${s.thought ? `<div class="thought">“${esc(s.thought)}”</div>` : ''}
      ${aim}
      ${group}
      <div class="section"><h4>Condition</h4><div class="bars">
        ${bar('Health', s.health, '#b3412f')}${bar('Water', s.water, '#5a86a8')}${bar('Food', s.food, '#b08a3e')}${bar('Energy', s.energy, '#7f9a52')}
        ${bar('Warmth', s.warmth, s.warmth < 30 ? '#6aa8d8' : '#d88a4a')}${bar('Wet', s.wet * 100, '#5a86a8')}
        ${bar('Fear', s.fear * 100, '#8a6aa8')}${bar('Morale', s.morale * 100, '#c8a24a')}
      </div><div class="sub" style="margin-top:6px">Alive for ${alive} · ${s.pace} · ${s.light ? 'flashlight on' : 'no light'}</div></div>
      <div class="section"><h4>Armed with</h4><div class="tags">${armed}</div>
        <div class="sub" style="margin-top:6px">Kills: ${s.kills.z} infected · ${s.kills.s} survivors</div></div>
      <div class="section"><h4>Wearing</h4><div class="tags">${wornHtml}</div></div>
      <div class="section"><h4>Inventory · ${used(s.inv)}/${capacity(s.inv)} slots</h4><div class="tags">${invHtml}</div></div>
      ${carHtml}${baseHtml}
      <div class="section"><h4>People</h4>${people}</div>
      <div class="section"><h4>What they know</h4>
        <div class="sub">${known} buildings spotted, ${searched} searched · ${s.mem.water.length} water pumps/wells known · ${Object.keys(s.mem.settlements).length} places visited</div>
        ${avoid ? `<div class="tags" style="margin-top:6px">${avoid}</div>` : ''}
      </div>
      ${deaths ? `<div class="section"><h4>Past deaths</h4>${deaths}</div>` : ''}
      <div class="section"><h4>Personality</h4><div class="bars">${traits}</div>
        ${moodTags ? `<div class="tags" style="margin-top:6px">${moodTags}</div>` : ''}</div>
      <div class="btn-row"><button class="btn" data-act="logfor">Show ${esc(s.first)}'s log</button></div>`;
  }

  private listHtml() {
    const sim = this.sim;
    const list = [...sim.survivors].sort((a, b) => Number(b.alive) - Number(a.alive) || (a.lifeStart - b.lifeStart));
    return list.map((s) => {
      const act = s.alive ? (s.busyLabel && sim.now < s.busyUntil ? s.busyLabel : s.goal?.label ?? 'Idle') : 'Dead';
      return `<div class="row tap ${s.alive ? '' : 'dead'}" data-act="select" data-id="${s.id}">
        <div><div><b>${esc(fullName(s))}</b> <span class="sub">${s.archetype}</span></div><div class="sub">${esc(act)}</div>${s.ambition ? `<div class="sub">Aim: ${esc(s.ambition.label)}${s.group ? ' · in a group' : ''}</div>` : ''}</div>
        <div class="sub" style="text-align:right">${s.alive ? fmtDuration(sim.gameTime - s.lifeStart) : '—'}<br>life #${s.lives}</div>
      </div>`;
    }).join('');
  }

  private logHtml() {
    const sim = this.sim;
    const sel = this.selected >= 0 ? sim.survivors[this.selected] : null;
    const f = this.logFilter;
    const chips = (['all', 'talk', 'event', 'combat', 'loot', 'death'] as const)
      .map((k) => `<button class="chip ${f === k ? 'on' : ''}" data-act="filter" data-f="${k}">${k === 'all' ? 'All' : k === 'talk' ? 'Talk' : k === 'event' ? 'Events' : k === 'combat' ? 'Combat' : k === 'loot' ? 'Loot' : 'Deaths'}</button>`).join('');
    const only = sel ? `<button class="chip ${this.logOnlySelected ? 'on' : ''}" data-act="only">Only ${esc(sel.first)}</button>` : '';
    const out: string[] = [];
    for (let i = sim.log.length - 1; i >= 0 && out.length < 250; i--) {
      const e = sim.log[i];
      if (f !== 'all' && e.kind !== f && !(f === 'event' && e.kind === 'system')) continue;
      if (sel && this.logOnlySelected && !e.who.includes(sel.id)) continue;
      out.push(`<div class="log-entry ${e.kind}"><span class="t">D${dayOf(e.t)} ${clockString(e.t)}</span>${esc(e.text)}</div>`);
    }
    return `<div class="log-filters">${chips}${only}</div>${out.join('') || '<div class="sub">Nothing yet.</div>'}`;
  }
}

export function esc(s: string) {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
}
