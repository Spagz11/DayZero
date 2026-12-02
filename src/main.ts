import './style.css';
import { MAP_METERS, SAVE_KEY } from './config';
import { spawnAllLoot } from './loot/spawn';
import { loadAdmin } from './loot/zones';
import { Camera, Renderer } from './render/renderer';
import { Sim } from './sim/sim';
import { dayOf, clockString } from './sim/time';
import { Admin } from './ui/admin';
import { UI, esc } from './ui/ui';
import { generateWorld } from './world/gen';

const loadMsg = (m: string) => { document.getElementById('load-msg')!.textContent = m; };
const nextFrame = () => new Promise((r) => setTimeout(r, 16));

async function boot() {
  let save: any = null;
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (raw) save = JSON.parse(raw);
  } catch { save = null; }

  const seed: number = save?.seed ?? ((Math.random() * 1e9) | 0);
  loadMsg('Generating Kostrova Oblast…');
  await nextFrame();
  const world = generateWorld(seed, loadMsg);
  await nextFrame();
  const admin = loadAdmin();
  if (admin.zoneGrid && admin.zoneGrid.length === world.zones.length) world.zones.set(admin.zoneGrid);

  const sim = new Sim(world, admin);
  let summary: string | null = null;
  if (save && save.v === 1) {
    sim.load(save);
    // Catch up on time passed while the game was closed (up to 30 real minutes for now).
    const away = Math.min((Date.now() - (save.savedAt ?? Date.now())) / 1000, 30 * 60);
    if (away > 20) {
      loadMsg(`Catching up on ${Math.round(away / 60)} minutes you were away…`);
      await nextFrame();
      const startLog = sim.log.length;
      const t0 = sim.gameTime;
      let left = away;
      while (left > 0) {
        const chunk = Math.min(left, 30);
        for (let k = 0; k < chunk / 0.25; k++) sim.update(0.25);
        left -= chunk;
        loadMsg(`Catching up… ${Math.round(((away - left) / away) * 100)}%`);
        await nextFrame();
      }
      const happened = sim.log.slice(startLog).filter((e) => e.kind === 'death' || e.kind === 'event');
      const lines = happened.filter((e) => !/sets off/.test(e.text)).slice(-10).map((e) => `<li>${esc(e.text)}</li>`).join('');
      summary = `<b>While you were gone…</b> <span class="sub">(${Math.round((sim.gameTime - t0) / 3600)} in-game hours)</span>${lines ? `<ul class="summary-list">${lines}</ul>` : '<div class="sub">Quiet. Nobody met anybody.</div>'}`;
    }
  } else {
    spawnAllLoot(world, admin, seed, sim.gameTime);
    sim.populate();
  }

  const canvas = document.getElementById('view') as HTMLCanvasElement;
  const renderer = new Renderer(canvas, sim);
  const ui = new UI(sim);
  const adm = new Admin(sim, admin);
  adm.onZonesChanged = () => renderer.refreshZones();
  adm.onNewWorld = () => {
    try { localStorage.removeItem(SAVE_KEY); } catch { /* ignore */ }
    saveDisabled = true;
    location.reload();
  };
  renderer.resize();
  window.addEventListener('resize', () => renderer.resize());

  // Camera: start zoomed on the coast, near the survivors
  const fit = Math.min(renderer.w, renderer.h) / MAP_METERS;
  const cam: Camera = { x: MAP_METERS * 0.55, y: MAP_METERS * 0.72, scale: Math.max(fit * 2.2, 0.2) };
  const MIN_SCALE = fit * 0.9, MAX_SCALE = 7;

  ui.onSelect = (id) => {
    if (id >= 0 && cam.scale < 1.2) cam.scale = 2.2;
  };

  // ---------------- input
  const pointers = new Map<number, { x: number; y: number }>();
  let downAt = { x: 0, y: 0, t: 0 };
  let moved = false;
  let pinch: { d: number; scale: number; cx: number; cy: number } | null = null;
  const zoomAt = (sx: number, sy: number, newScale: number) => {
    newScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, newScale));
    const before = renderer.screenToWorld(cam, sx, sy);
    cam.scale = newScale;
    const after = renderer.screenToWorld(cam, sx, sy);
    cam.x += before.x - after.x;
    cam.y += before.y - after.y;
  };
  const painting = () => adm.paintMode && !adm.paintPan && pointers.size === 1;

  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) {
      downAt = { x: e.clientX, y: e.clientY, t: performance.now() };
      moved = false;
      if (painting()) {
        const p = renderer.screenToWorld(cam, e.clientX, e.clientY);
        adm.paintAt(p.x, p.y);
      }
    } else if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), scale: cam.scale, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
      moved = true;
    }
  });
  canvas.addEventListener('pointermove', (e) => {
    const prev = pointers.get(e.pointerId);
    if (!prev) return;
    const cur = { x: e.clientX, y: e.clientY };
    pointers.set(e.pointerId, cur);
    if (Math.hypot(cur.x - downAt.x, cur.y - downAt.y) > 6) moved = true;
    if (pointers.size === 1) {
      if (painting()) {
        const p = renderer.screenToWorld(cam, cur.x, cur.y);
        adm.paintAt(p.x, p.y);
        return;
      }
      if (moved) {
        cam.x -= (cur.x - prev.x) / cam.scale;
        cam.y -= (cur.y - prev.y) / cam.scale;
        ui.follow = false;
      }
    } else if (pointers.size === 2 && pinch) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
      cam.x -= (cx - pinch.cx) / cam.scale;
      cam.y -= (cy - pinch.cy) / cam.scale;
      pinch.cx = cx;
      pinch.cy = cy;
      zoomAt(cx, cy, pinch.scale * (d / pinch.d));
      ui.follow = false;
    }
  });
  const up = (e: PointerEvent) => {
    const had = pointers.has(e.pointerId);
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
    if (!had || pointers.size > 0) return;
    if (!moved && performance.now() - downAt.t < 400 && !adm.paintMode) {
      // tap: select nearest survivor
      let best = -1, bd = 26;
      for (const s of sim.survivors) {
        if (!s.alive) continue;
        const p = renderer.worldToScreen(cam, s.x, s.y);
        const d = Math.hypot(p.x - e.clientX, p.y - e.clientY);
        if (d < bd) { bd = d; best = s.id; }
      }
      if (best >= 0) ui.select(best);
      else if (ui.mode === 'survivor') ui.close();
    }
  };
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    zoomAt(e.clientX, e.clientY, cam.scale * Math.exp(-e.deltaY * 0.0015));
  }, { passive: false });

  // Hidden admin: long-press the clock, or press ` on a keyboard
  const clock = document.getElementById('clock')!;
  let lp = 0;
  clock.addEventListener('pointerdown', () => { lp = window.setTimeout(() => adm.show(), 800); });
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) clock.addEventListener(ev, () => clearTimeout(lp));
  clock.addEventListener('contextmenu', (e) => e.preventDefault());
  window.addEventListener('keydown', (e) => {
    if (e.key === '`') (adm.open ? adm.hide() : adm.show());
  });

  // ---------------- save
  let saveDisabled = false;
  const doSave = () => {
    if (saveDisabled) return;
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(sim.serialize())); } catch { /* storage full or blocked */ }
  };
  setInterval(doSave, 15000);
  document.addEventListener('visibilitychange', () => { if (document.hidden) doSave(); });
  window.addEventListener('pagehide', doSave);

  (window as any).dz = { sim, cam, ui, adm, renderer };

  // ---------------- loop
  document.getElementById('loading')!.remove();
  if (summary) ui.toast(summary, 14000);
  else if (!save) ui.toast(`<b>Day ${dayOf(sim.gameTime)}, ${clockString(sim.gameTime)}.</b> ${sim.survivors.length} survivors have washed up on the coast. Tap one to follow them.`, 7000);

  let last = performance.now();
  let uiT = 0;
  const frame = (t: number) => {
    const dt = Math.min(0.1, (t - last) / 1000);
    last = t;
    sim.update(dt);
    if (ui.selected >= 0 && ui.follow) {
      const s = sim.survivors[ui.selected];
      if (s?.alive) {
        const k = Math.min(1, dt * 4);
        // keep the followed survivor in the visible area above the info panel
        const sheet = document.getElementById('sheet')!;
        const covered = ui.mode !== 'none' ? sheet.getBoundingClientRect().height : 0;
        const ty = s.y + (covered * 0.5) / cam.scale;
        cam.x += (s.x - cam.x) * k;
        cam.y += (ty - cam.y) * k;
      }
    }
    cam.x = Math.max(0, Math.min(MAP_METERS, cam.x));
    cam.y = Math.max(0, Math.min(MAP_METERS, cam.y));
    renderer.draw(cam, {
      zoneOverlay: adm.zoneOverlay || adm.paintMode, tierOverlay: adm.tierOverlay, selected: ui.selected, paintMode: adm.paintMode,
    }, dt);
    uiT += dt;
    if (uiT > 0.4) {
      uiT = 0;
      ui.hud();
      if (ui.mode !== 'none') ui.render();
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);

  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

boot().catch((err) => {
  console.error(err);
  loadMsg('Something went wrong: ' + (err?.message ?? err));
});
