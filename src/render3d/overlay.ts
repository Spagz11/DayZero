// 2D overlay drawn over the 3D view: place names, survivor names & speech, far-zoom markers, rain.

import { clamp } from '../rng';
import type { Sim } from '../sim/sim';
import type { World3D } from './world3d';

interface Drop { x: number; y: number; l: number; s: number }

export class Overlay {
  ctx: CanvasRenderingContext2D;
  private drops: Drop[] = [];
  /** screen rectangles that select a survivor when tapped (figure, marker, name label) */
  hits: { id: number; x0: number; y0: number; x1: number; y1: number }[] = [];

  hitTest(x: number, y: number): number {
    let best = -1, bd = Infinity;
    for (const h of this.hits) {
      if (x < h.x0 || x > h.x1 || y < h.y0 || y > h.y1) continue;
      const d = Math.hypot(x - (h.x0 + h.x1) / 2, y - (h.y0 + h.y1) / 2);
      if (d < bd) { bd = d; best = h.id; }
    }
    return best;
  }
  private dpr = 1;
  private w = 0;
  private h = 0;

  constructor(private canvas: HTMLCanvasElement, private sim: Sim, private view: World3D) {
    this.ctx = canvas.getContext('2d')!;
  }

  resize() {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = window.innerWidth;
    this.h = window.innerHeight;
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
  }

  draw(dt: number, selected: number) {
    const { ctx, sim, view } = this;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.w, this.h);
    const dist = view.rig.dist;

    // place names
    if (dist > 700) {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const s of sim.world.settlements) {
        const p = view.project(s.x, view.groundAt(s.x, s.y) + 5, s.y);
        if (p.behind || p.x < -100 || p.y < -50 || p.x > this.w + 100 || p.y > this.h + 50) continue;
        const big = s.kind === 'city' || s.kind === 'town' || s.kind === 'military' || s.kind === 'airfield';
        if (!big && dist > 5000) continue;
        if (s.kind === 'hunting' && dist > 2500) continue;
        ctx.font = `${big ? 600 : 500} ${s.kind === 'city' ? 18 : big ? 15 : 12}px "Oswald", system-ui, sans-serif`;
        ctx.shadowColor = 'rgba(0,0,0,0.85)';
        ctx.shadowBlur = 6;
        ctx.fillStyle = 'rgba(244,240,228,0.95)';
        ctx.fillText(s.name, p.x, p.y);
        ctx.shadowBlur = 0;
      }
    }

    // the infected, as small markers when zoomed out
    if (dist >= 900) {
      for (const z of sim.horde.zombies) {
        if (z.state === 'dead') continue;
        const g = view.project(z.x, view.groundAt(z.x, z.y), z.y);
        if (g.behind || g.x < 0 || g.y < 0 || g.x > this.w || g.y > this.h) continue;
        ctx.fillStyle = z.kind === 'wolf' ? (z.state === 'chase' ? 'rgba(230,230,230,0.95)' : 'rgba(150,150,150,0.8)') : z.state === 'chase' ? 'rgba(220,60,40,0.95)' : 'rgba(120,30,24,0.7)';
        ctx.fillRect(g.x - 1.5, g.y - 1.5, 3, 3);
      }
    }

    // cars and bases, as small symbols when zoomed out
    if (dist >= 700) {
      ctx.lineWidth = 1.5;
      for (const v of sim.vehicles) {
        const g = view.project(v.x, view.groundAt(v.x, v.y), v.y);
        if (g.behind || g.x < 0 || g.y < 0 || g.x > this.w || g.y > this.h) continue;
        ctx.fillStyle = v.ruined ? 'rgba(90,70,50,0.8)' : v.driver >= 0 ? 'rgba(255,220,120,0.95)' : 'rgba(210,200,170,0.85)';
        ctx.strokeStyle = 'rgba(0,0,0,0.7)';
        ctx.beginPath(); ctx.roundRect(g.x - 5, g.y - 3, 10, 6, 2); ctx.fill(); ctx.stroke();
      }
      for (const b of sim.bases) {
        const g = view.project(b.x, view.groundAt(b.x, b.y), b.y);
        if (g.behind || g.x < 0 || g.y < 0 || g.x > this.w || g.y > this.h) continue;
        const col = sim.groupOf(sim.survivors[b.owner])?.color;
        ctx.fillStyle = b.breached ? 'rgba(160,60,40,0.9)' : col ?? 'rgba(190,150,90,0.95)';
        ctx.strokeStyle = 'rgba(0,0,0,0.7)';
        ctx.beginPath(); ctx.moveTo(g.x, g.y - 7); ctx.lineTo(g.x + 6, g.y - 1); ctx.lineTo(g.x + 4, g.y + 5); ctx.lineTo(g.x - 4, g.y + 5); ctx.lineTo(g.x - 6, g.y - 1); ctx.closePath(); ctx.fill(); ctx.stroke();
      }
    }

    // survivors
    this.hits = [];
    const now = sim.now;
    const far = dist >= 900;
    for (const s of sim.survivors) {
      if (!s.alive) continue;
      const sel = s.id === selected;
      const team = sim.groupOf(s)?.color;
      const gy = view.groundAt(s.x, s.y);
      const p = view.project(s.x, gy + 2.1, s.y);
      if (p.behind || p.x < -150 || p.y < -150 || p.x > this.w + 150 || p.y > this.h + 60) continue;
      {
        const g = view.project(s.x, gy, s.y);
        const pad = 22;
        this.hits.push({ id: s.id, x0: Math.min(g.x, p.x) - pad, y0: Math.min(g.y, p.y) - pad, x1: Math.max(g.x, p.x) + pad, y1: Math.max(g.y, p.y) + pad });
      }
      if (far) {
        const g = view.project(s.x, gy, s.y);
        ctx.fillStyle = sel ? '#ffd76a' : team ?? 'rgba(240,236,222,0.95)';
        ctx.strokeStyle = 'rgba(0,0,0,0.75)';
        ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(g.x, g.y, sel ? 5 : 3.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      }
      if (sel && !far) {
        const g = view.project(s.x, gy, s.y);
        ctx.strokeStyle = 'rgba(255,215,110,0.9)';
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.ellipse(g.x, g.y, 12, 12 * Math.max(0.35, Math.sin(view.rig.pitch)), 0, 0, Math.PI * 2); ctx.stroke();
      }
      const showName = sel || dist < 700;
      const recent = s.lines.filter((l) => now - l.at < 14000);
      if (!showName && !recent.length) continue;
      let y = far ? view.project(s.x, gy, s.y).y - 10 : p.y - 6;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.font = `600 ${sel ? 13 : 12}px "Oswald", system-ui, sans-serif`;
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(0,0,0,0.75)';
      ctx.strokeText(s.first, p.x, y);
      ctx.fillStyle = sel ? '#ffe08a' : team ?? '#f0ead8';
      ctx.fillText(s.first, p.x, y);
      const nw = ctx.measureText(s.first).width;
      this.hits.push({ id: s.id, x0: p.x - nw / 2 - 12, y0: y - 26, x1: p.x + nw / 2 + 12, y1: y + 8 });
      y -= 16;
      // newest line sits just above the name; older lines float up and fade
      for (let k = recent.length - 1; k >= 0; k--) {
        const l = recent[k];
        const age = (now - l.at) / 1000;
        const newest = k === recent.length - 1;
        let alpha = newest && (s.convo || age < 8) ? 1 : clamp(1 - (age - (newest ? 8 : 2)) / 5, 0, 1);
        if (!newest) alpha *= 0.75;
        if (alpha <= 0.02) continue;
        const rise = newest ? 0 : Math.min(age, 6) * 2;
        ctx.font = `${newest ? 13 : 12}px "IBM Plex Sans", system-ui, sans-serif`;
        const lines = wrap(ctx, l.text, 210);
        for (let j = lines.length - 1; j >= 0; j--) {
          const tw = ctx.measureText(lines[j]).width;
          const yy = y - rise;
          ctx.globalAlpha = alpha;
          ctx.fillStyle = 'rgba(16,18,16,0.74)';
          roundRect(ctx, p.x - tw / 2 - 6, yy - 17, tw + 12, 18, 4);
          ctx.fill();
          ctx.fillStyle = newest ? '#f4efe0' : '#cfc9b8';
          ctx.fillText(lines[j], p.x, yy - 2);
          y -= 19;
        }
        y -= 3;
      }
      ctx.globalAlpha = 1;
    }

    this.rain(dt, sim.weather.rain, sim.weather.wind);
  }

  private rain(dt: number, rain: number, wind: number) {
    const ctx = this.ctx;
    const want = Math.floor(rain * 420 * (this.w * this.h) / (400 * 800));
    while (this.drops.length < want) this.drops.push({ x: Math.random() * this.w, y: Math.random() * this.h, l: 8 + Math.random() * 14, s: 700 + Math.random() * 500 });
    if (this.drops.length > want) this.drops.length = want;
    if (!want) return;
    const slant = 0.15 + wind * 0.5;
    ctx.strokeStyle = 'rgba(200,210,220,0.32)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const d of this.drops) {
      d.y += d.s * dt;
      d.x += d.s * slant * dt;
      if (d.y > this.h) { d.y = -d.l; d.x = Math.random() * this.w * 1.2 - this.w * 0.2; }
      if (d.x > this.w) d.x -= this.w;
      ctx.moveTo(d.x, d.y);
      ctx.lineTo(d.x - d.l * slant, d.y - d.l);
    }
    ctx.stroke();
  }
}

function wrap(ctx: CanvasRenderingContext2D, text: string, max: number): string[] {
  const words = text.split(' ');
  const out: string[] = [];
  let cur = '';
  for (const w of words) {
    const t = cur ? cur + ' ' + w : w;
    if (ctx.measureText(t).width > max && cur) { out.push(cur); cur = w; } else cur = t;
  }
  if (cur) out.push(cur);
  return out;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
