import './style.css';
import { SAVE_KEY } from './config';
import { spawnAllLoot } from './loot/spawn';
import { loadAdmin } from './loot/zones';
import { Overlay } from './render3d/overlay';
import { World3D } from './render3d/world3d';
import { Sim } from './sim/sim';
import { dayOf, clockString } from './sim/time';
import { Admin } from './ui/admin';
import { UI, esc } from './ui/ui';
import { deleteGame, loadGame, loadWorld, saveGame, saveWorld } from './world/cache';
import { generateWorld } from './world/gen';

const loadMsg = (m: string) => { document.getElementById('load-msg')!.textContent = m; };
const nextFrame = () => new Promise((r) => setTimeout(r, 16));

async function boot() {
  // saves live in IndexedDB; fall back to an older localStorage save if there is one
  let save: any = await loadGame(SAVE_KEY);
  if (!save) {
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (raw) save = JSON.parse(raw);
    } catch { save = null; }
  }

  const seed: number = save?.seed ?? ((Math.random() * 1e9) | 0);
  loadMsg('Generating Kostrova Oblast…');
  await nextFrame();
  let world = await loadWorld(seed);
  if (world) loadMsg('Loading Kostrova Oblast…');
  else {
    world = generateWorld(seed, loadMsg);
    loadMsg('Saving the map for next time…');
    await nextFrame();
    await saveWorld(world);
  }
  await nextFrame();
  const admin = loadAdmin();
  if (admin.zoneGrid && admin.zoneGrid.length === world.zones.length) world.zones.set(admin.zoneGrid);

  const sim = new Sim(world, admin);
  let summary: string | null = null;
  if (save && save.v === 1) {
    sim.load(save);
    // Catch up on time passed while the game was closed (up to 30 real minutes for now).
    const awayFull = (Date.now() - (save.savedAt ?? Date.now())) / 1000;
    const away = Math.min(awayFull, 20 * 60);
    if (away > 20) {
      loadMsg(`Catching up on ${Math.round(away / 60)} minutes you were away…`);
      await nextFrame();
      const startLog = sim.log.length;
      const t0 = sim.gameTime;
      let left = away;
      while (left > 0) {
        const chunk = Math.min(left, 30);
        for (let k = 0; k < chunk / 0.5; k++) sim.update(0.5, true);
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
  const overlayCanvas = document.getElementById('overlay') as HTMLCanvasElement;
  loadMsg('Painting the land…');
  await nextFrame();
  const view = new World3D(canvas, sim, loadMsg);
  const overlay = new Overlay(overlayCanvas, sim, view);
  const rig = view.rig;
  const ui = new UI(sim);
  const adm = new Admin(sim, admin);
  adm.onZonesChanged = () => view.terrain.refreshZones();
  adm.onNewWorld = () => {
    try { localStorage.removeItem(SAVE_KEY); } catch { /* ignore */ }
    saveDisabled = true;
    deleteGame(SAVE_KEY).finally(() => location.reload());
  };
  const onResize = () => { view.resize(); overlay.resize(); };
  onResize();
  window.addEventListener('resize', onResize);

  // Start looking at a survivor on the coast
  const first = sim.survivors.find((s) => s.alive);
  if (first) { rig.target.x = first.x; rig.target.z = first.y; }
  rig.dist = 1500;

  ui.onSelect = (id) => {
    if (id >= 0 && rig.dist > 260) { rig.dist = 150; rig.pitch = Math.max(rig.pitch, 1.05); }
  };

  // ---------------- input
  // 1 finger: pan · pinch: zoom · twist: rotate · 2 fingers up/down: tilt
  const pointers = new Map<number, { x: number; y: number }>();
  let downAt = { x: 0, y: 0, t: 0 };
  let moved = false;
  let two: { d: number; a: number; cy: number; cx: number } | null = null;
  const painting = () => adm.paintMode && !adm.paintPan && pointers.size === 1;
  const paintAt = (sx: number, sy: number) => {
    const p = view.pick(sx, sy);
    if (p) adm.paintAt(p.x, p.y);
  };
  const twoState = () => {
    const [a, b] = [...pointers.values()];
    return { d: Math.hypot(a.x - b.x, a.y - b.y), a: Math.atan2(b.y - a.y, b.x - a.x), cy: (a.y + b.y) / 2, cx: (a.x + b.x) / 2 };
  };
  let mouseOrbit = false;

  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    mouseOrbit = e.pointerType === 'mouse' && (e.button === 2 || e.ctrlKey || e.shiftKey);
    if (pointers.size === 1) {
      downAt = { x: e.clientX, y: e.clientY, t: performance.now() };
      moved = false;
      if (painting()) paintAt(e.clientX, e.clientY);
    } else if (pointers.size === 2) {
      two = twoState();
      moved = true;
    }
  });
  canvas.addEventListener('pointermove', (e) => {
    const prev = pointers.get(e.pointerId);
    if (!prev) return;
    const cur = { x: e.clientX, y: e.clientY };
    pointers.set(e.pointerId, cur);
    if (Math.hypot(cur.x - downAt.x, cur.y - downAt.y) > 14) moved = true;
    if (pointers.size === 1) {
      if (painting()) { paintAt(cur.x, cur.y); return; }
      if (!moved) return;
      if (mouseOrbit) {
        rig.yaw -= (cur.x - prev.x) * 0.006;
        rig.pitch += (cur.y - prev.y) * 0.004;
      } else {
        rig.pan(cur.x - prev.x, cur.y - prev.y, view.h);
        ui.follow = false;
      }
    } else if (pointers.size === 2 && two) {
      const n = twoState();
      rig.dist *= two.d / Math.max(10, n.d);
      let da = n.a - two.a;
      if (da > Math.PI) da -= Math.PI * 2;
      if (da < -Math.PI) da += Math.PI * 2;
      rig.yaw -= da;
      // fingers moving together vertically tilts; otherwise they pan
      const dy = n.cy - two.cy;
      if (Math.abs(n.d - two.d) < 4 && Math.abs(da) < 0.02) rig.pitch += dy * 0.006;
      else rig.pan(n.cx - two.cx, 0, view.h);
      two = n;
    }
  });
  const up = (e: PointerEvent) => {
    const had = pointers.has(e.pointerId);
    pointers.delete(e.pointerId);
    if (pointers.size < 2) two = null;
    if (!had || pointers.size > 0) return;
    if (!moved && performance.now() - downAt.t < 700 && !adm.paintMode) {
      // tap: measured against where everyone is *right now* (feet to name label), with a generous finger-sized target
      let best = -1, bd = 46;
      for (const sv of sim.survivors) {
        if (!sv.alive) continue;
        const gy = view.groundAt(sv.x, sv.y);
        const feet = view.project(sv.x, gy, sv.y);
        if (feet.behind) continue;
        const head = view.project(sv.x, gy + 2.1, sv.y);
        const label = { x: head.x, y: head.y - 22 };
        const d = distToSegment(e.clientX, e.clientY, feet.x, feet.y, label.x, label.y);
        if (d < bd) { bd = d; best = sv.id; }
      }
      if (best < 0) best = overlay.hitTest(e.clientX, e.clientY);
      if (best >= 0) ui.select(best);
      else if (ui.mode === 'survivor') ui.close();
    }
  };
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    rig.dist *= Math.exp(e.deltaY * 0.0012);
  }, { passive: false });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'q') rig.yaw += 0.1;
    if (e.key === 'e') rig.yaw -= 0.1;
    if (e.key === 'r') rig.pitch += 0.05;
    if (e.key === 'f') rig.pitch -= 0.05;
  });

  // compass: shows north, tap to snap back to north-up; double-tap for straight-down
  const compass = document.getElementById('compass')!;
  const needle = document.getElementById('compass-needle')!;
  let lastTap = 0;
  compass.addEventListener('click', () => {
    const now = performance.now();
    if (now - lastTap < 350) rig.pitch = Math.PI / 2;
    rig.yaw = 0;
    lastTap = now;
  });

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
  let saveWarned = false;
  let saving = false;
  const doSave = () => {
    if (saveDisabled || saving) return;
    saving = true;
    // JSON round-trip gives a plain snapshot that IndexedDB can clone
    saveGame(SAVE_KEY, JSON.parse(JSON.stringify(sim.serialize()))).then((ok) => {
      saving = false;
      if (ok) { try { localStorage.removeItem(SAVE_KEY); } catch { /* ignore */ } return; }
      if (!saveWarned) { saveWarned = true; ui.toast('<b>Couldn\'t save the world.</b> Your browser refused the storage; progress may be lost.', 8000); }
    });
  };
  setInterval(doSave, 15000);
  document.addEventListener('visibilitychange', () => { if (document.hidden) doSave(); });
  window.addEventListener('pagehide', doSave);

  (window as any).dz = { sim, rig, ui, adm, view };

  // ---------------- loop
  document.getElementById('loading')!.remove();
  if (summary) ui.toast(summary, 14000);
  else if (!save) ui.toast(`<b>Day ${dayOf(sim.gameTime)}, ${clockString(sim.gameTime)}.</b> ${sim.survivors.length} survivors have washed up on the coast. Tap one to follow them.`, 7000);

  let last = performance.now();
  let uiT = 0;
  const frame = (t: number) => {
    const dt = Math.max(0, Math.min(0.1, (t - last) / 1000));
    last = t;
    sim.update(dt);
    if (ui.selected >= 0 && ui.follow) {
      const s = sim.survivors[ui.selected];
      if (s?.alive) {
        const k = Math.min(1, dt * 4);
        // keep the followed survivor in the visible area above the info panel
        const sheet = document.getElementById('sheet')!;
        const covered = ui.mode !== 'none' ? sheet.getBoundingClientRect().height : 0;
        const off = covered * 0.5 * rig.mpp(view.h) / Math.max(0.35, Math.sin(rig.pitch));
        const tx = s.x - Math.sin(rig.yaw) * off, tz = s.y - Math.cos(rig.yaw) * off;
        rig.target.x += (tx - rig.target.x) * k;
        rig.target.z += (tz - rig.target.z) * k;
      }
    }
    const u = view.terrain.uniforms;
    u.zoneMix.value = adm.zoneOverlay || adm.paintMode ? 0.5 : 0;
    u.tierMix.value = adm.tierOverlay ? (adm.zoneOverlay ? 0.3 : 0.5) : 0;
    u.gridMix.value = adm.paintMode ? 0.25 : 0;
    view.update(dt, ui.selected);
    view.render();
    overlay.draw(dt, ui.selected);
    needle.style.transform = `rotate(${rig.yaw}rad)`;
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

function distToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax, dy = by - ay;
  const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
  return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
}
