// Frame renderer: terrain, loot-zone overlays, survivors, night lighting, weather and labels.

import { MAP_METERS, MAP_TILES, TILE, ZONE_GRID } from '../config';
import { tierAt } from '../loot/spawn';
import { ZONES, zoneAt } from '../loot/zones';
import { clamp } from '../rng';
import type { Sim } from '../sim/sim';
import type { Survivor } from '../sim/survivor';
import { moonLight } from '../sim/time';
import { CHUNK_TILES, PPM, TerrainRenderer } from './terrain';

export interface Camera {
  x: number; // centre, metres
  y: number;
  scale: number; // px per metre (CSS px)
}

export interface ViewOptions {
  zoneOverlay: boolean;
  tierOverlay: boolean;
  selected: number;
  paintMode: boolean;
}

interface Drop { x: number; y: number; l: number; s: number }

export class Renderer {
  ctx: CanvasRenderingContext2D;
  terrain: TerrainRenderer;
  private dark: HTMLCanvasElement;
  private dctx: CanvasRenderingContext2D;
  private zoneCanvas: HTMLCanvasElement;
  private tierCanvas: HTMLCanvasElement;
  private drops: Drop[] = [];
  dpr = 1;
  w = 0;
  h = 0;

  constructor(public canvas: HTMLCanvasElement, private sim: Sim) {
    this.ctx = canvas.getContext('2d')!;
    this.terrain = new TerrainRenderer(sim.world);
    this.dark = document.createElement('canvas');
    this.dctx = this.dark.getContext('2d')!;
    this.zoneCanvas = document.createElement('canvas');
    this.zoneCanvas.width = this.zoneCanvas.height = ZONE_GRID;
    this.tierCanvas = document.createElement('canvas');
    this.tierCanvas.width = this.tierCanvas.height = ZONE_GRID;
    this.refreshZones();
    this.buildTier();
  }

  resize() {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = window.innerWidth;
    this.h = window.innerHeight;
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    this.dark.width = this.canvas.width;
    this.dark.height = this.canvas.height;
  }

  refreshZones() {
    const ctx = this.zoneCanvas.getContext('2d')!;
    const img = ctx.createImageData(ZONE_GRID, ZONE_GRID);
    const z = this.sim.world.zones;
    for (let i = 0; i < z.length; i++) {
      const c = ZONES[zoneAt(z[i])].color;
      img.data[i * 4] = c[0]; img.data[i * 4 + 1] = c[1]; img.data[i * 4 + 2] = c[2]; img.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  }

  private buildTier() {
    const ctx = this.tierCanvas.getContext('2d')!;
    const img = ctx.createImageData(ZONE_GRID, ZONE_GRID);
    const cell = MAP_TILES / ZONE_GRID;
    for (let y = 0; y < ZONE_GRID; y++) for (let x = 0; x < ZONE_GRID; x++) {
      const t = (tierAt((x + 0.5) * cell, (y + 0.5) * cell) - 0.6) / 1.2;
      const i = (y * ZONE_GRID + x) * 4;
      // blue (poor) -> yellow -> red (rich)
      img.data[i] = 255 * clamp(t * 2, 0, 1);
      img.data[i + 1] = 255 * clamp(t < 0.5 ? 0.4 + t * 1.2 : 1.6 - t * 1.4, 0, 1);
      img.data[i + 2] = 255 * clamp(1 - t * 2, 0, 1);
      img.data[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  }

  worldToScreen(cam: Camera, x: number, y: number) {
    return { x: (x - cam.x) * cam.scale + this.w / 2, y: (y - cam.y) * cam.scale + this.h / 2 };
  }
  screenToWorld(cam: Camera, sx: number, sy: number) {
    return { x: (sx - this.w / 2) / cam.scale + cam.x, y: (sy - this.h / 2) / cam.scale + cam.y };
  }

  draw(cam: Camera, opt: ViewOptions, frameDt: number) {
    const { ctx, sim } = this;
    const dpr = this.dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#2a3a44';
    ctx.fillRect(0, 0, this.w, this.h);

    // world transform
    ctx.save();
    ctx.translate(this.w / 2, this.h / 2);
    ctx.scale(cam.scale, cam.scale);
    ctx.translate(-cam.x, -cam.y);

    // terrain
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.terrain.overview, 0, 0, MAP_METERS, MAP_METERS);
    if (cam.scale > 0.5) {
      const tl = this.screenToWorld(cam, 0, 0), br = this.screenToWorld(cam, this.w, this.h);
      const cs = CHUNK_TILES * TILE;
      const c0x = clamp(Math.floor(tl.x / cs), 0, MAP_TILES / CHUNK_TILES - 1), c1x = clamp(Math.floor(br.x / cs), 0, MAP_TILES / CHUNK_TILES - 1);
      const c0y = clamp(Math.floor(tl.y / cs), 0, MAP_TILES / CHUNK_TILES - 1), c1y = clamp(Math.floor(br.y / cs), 0, MAP_TILES / CHUNK_TILES - 1);
      let budget = 1;
      const ccx = cam.x / cs, ccy = cam.y / cs;
      const list: [number, number][] = [];
      for (let cy = c0y; cy <= c1y; cy++) for (let cx = c0x; cx <= c1x; cx++) list.push([cx, cy]);
      list.sort((a, b) => Math.hypot(a[0] + 0.5 - ccx, a[1] + 0.5 - ccy) - Math.hypot(b[0] + 0.5 - ccx, b[1] + 0.5 - ccy));
      for (const [cx, cy] of list) {
        const ch = this.terrain.chunk(cx, cy, budget > 0);
        if (!ch) continue;
        budget--;
        ctx.drawImage(ch, cx * cs, cy * cs, cs + 0.05 / PPM, cs + 0.05 / PPM);
      }
    }

    // overlays
    if (opt.zoneOverlay || opt.tierOverlay) {
      ctx.imageSmoothingEnabled = true;
      ctx.globalAlpha = opt.tierOverlay && opt.zoneOverlay ? 0.3 : 0.45;
      if (opt.zoneOverlay) ctx.drawImage(this.zoneCanvas, 0, 0, MAP_METERS, MAP_METERS);
      if (opt.tierOverlay) ctx.drawImage(this.tierCanvas, 0, 0, MAP_METERS, MAP_METERS);
      ctx.globalAlpha = 1;
      if (opt.paintMode) {
        ctx.strokeStyle = 'rgba(255,255,255,0.15)';
        ctx.lineWidth = 1 / cam.scale;
        const cell = MAP_METERS / ZONE_GRID;
        ctx.beginPath();
        for (let k = 0; k <= ZONE_GRID; k++) {
          ctx.moveTo(k * cell, 0); ctx.lineTo(k * cell, MAP_METERS);
          ctx.moveTo(0, k * cell); ctx.lineTo(MAP_METERS, k * cell);
        }
        ctx.stroke();
      }
    }

    // bodies
    for (const b of sim.bodies) {
      const r = Math.max(0.9, 3 / cam.scale);
      ctx.fillStyle = 'rgba(70,20,18,0.85)';
      ctx.beginPath(); ctx.ellipse(b.x, b.y, r * 1.3, r * 0.7, 0.6, 0, Math.PI * 2); ctx.fill();
    }

    // survivors
    const sel = opt.selected;
    for (const s of sim.survivors) {
      if (!s.alive) continue;
      this.drawSurvivor(ctx, s, cam, s.id === sel);
    }
    ctx.restore();

    // atmosphere: clouds dim, fog, night
    const wth = sim.weather;
    const dark = sim.dark;
    if (wth.cloud > 0.05) {
      ctx.fillStyle = `rgba(55,60,66,${wth.cloud * 0.18})`;
      ctx.fillRect(0, 0, this.w, this.h);
    }
    if (dark > 0.01) this.drawNight(cam, dark);
    if (wth.fog > 0.03) {
      const g = ctx.createRadialGradient(this.w / 2, this.h / 2, Math.min(this.w, this.h) * 0.1, this.w / 2, this.h / 2, Math.max(this.w, this.h) * 0.75);
      const fogC = dark > 0.5 ? '40,44,52' : '196,200,204';
      g.addColorStop(0, `rgba(${fogC},${wth.fog * 0.25})`);
      g.addColorStop(1, `rgba(${fogC},${wth.fog * 0.7})`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, this.w, this.h);
    }
    this.drawRain(frameDt, wth.rain, wth.wind);
    if (wth.lightning > 0.6) {
      ctx.fillStyle = `rgba(230,235,255,${(wth.lightning - 0.6) * 0.9})`;
      ctx.fillRect(0, 0, this.w, this.h);
    }

    // labels on top (always readable)
    this.drawLabels(cam, opt);
  }

  private drawSurvivor(ctx: CanvasRenderingContext2D, s: Survivor, cam: Camera, selected: boolean) {
    const minPx = 4.5;
    const r = Math.max(0.55, minPx / cam.scale);
    const crouch = s.pace === 'crouch' || (s.goal?.kind === 'hide');
    if (selected) {
      ctx.strokeStyle = 'rgba(255,230,140,0.9)';
      ctx.lineWidth = 2 / cam.scale;
      ctx.beginPath(); ctx.arc(s.x, s.y, r * 2.2, 0, Math.PI * 2); ctx.stroke();
    }
    // shadow
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.beginPath(); ctx.arc(s.x + r * 0.25, s.y + r * 0.35, r, 0, Math.PI * 2); ctx.fill();
    // body
    const hasWeapon = s.inv.some((i) => ['makarov', 'shotgun', 'mosin', 'sks', 'akm', 'svd'].includes(i.id));
    ctx.fillStyle = crouch ? '#a8a28c' : hasWeapon ? '#d6c9a0' : '#e8e2d0';
    ctx.beginPath(); ctx.arc(s.x, s.y, crouch ? r * 0.85 : r, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(20,20,20,0.9)';
    ctx.lineWidth = Math.max(0.15, 1 / cam.scale);
    ctx.stroke();
    // facing
    ctx.strokeStyle = 'rgba(25,25,25,0.95)';
    ctx.lineWidth = Math.max(0.2, 1.6 / cam.scale);
    ctx.beginPath();
    ctx.moveTo(s.x, s.y);
    ctx.lineTo(s.x + Math.cos(s.heading) * r * 1.6, s.y + Math.sin(s.heading) * r * 1.6);
    ctx.stroke();
  }

  private drawNight(cam: Camera, dark: number) {
    const d = this.dctx;
    const dpr = this.dpr;
    const moon = moonLight(this.sim.gameTime);
    d.setTransform(1, 0, 0, 1, 0, 0);
    d.globalCompositeOperation = 'source-over';
    d.clearRect(0, 0, this.dark.width, this.dark.height);
    d.fillStyle = `rgba(6,10,22,${dark * (0.86 - moon * 0.16)})`;
    d.fillRect(0, 0, this.dark.width, this.dark.height);
    d.globalCompositeOperation = 'destination-out';
    for (const s of this.sim.survivors) {
      if (!s.alive || !s.light) continue;
      const p = this.worldToScreen(cam, s.x, s.y);
      const len = 32 * cam.scale * dpr;
      const px = p.x * dpr, py = p.y * dpr;
      const g = d.createRadialGradient(px, py, 0, px, py, len);
      g.addColorStop(0, 'rgba(0,0,0,0.95)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      d.fillStyle = g;
      d.beginPath();
      d.moveTo(px, py);
      d.arc(px, py, len, s.heading - 0.42, s.heading + 0.42);
      d.closePath();
      d.fill();
      const g2 = d.createRadialGradient(px, py, 0, px, py, 5 * cam.scale * dpr + 6);
      g2.addColorStop(0, 'rgba(0,0,0,0.6)');
      g2.addColorStop(1, 'rgba(0,0,0,0)');
      d.fillStyle = g2;
      d.beginPath(); d.arc(px, py, 5 * cam.scale * dpr + 6, 0, Math.PI * 2); d.fill();
    }
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.drawImage(this.dark, 0, 0);
    // warm tint inside flashlight cones
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.ctx.globalCompositeOperation = 'lighter';
    for (const s of this.sim.survivors) {
      if (!s.alive || !s.light) continue;
      const p = this.worldToScreen(cam, s.x, s.y);
      const len = 32 * cam.scale;
      const g = this.ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, len);
      g.addColorStop(0, `rgba(80,70,40,${0.25 * dark})`);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      this.ctx.fillStyle = g;
      this.ctx.beginPath();
      this.ctx.moveTo(p.x, p.y);
      this.ctx.arc(p.x, p.y, len, s.heading - 0.42, s.heading + 0.42);
      this.ctx.closePath();
      this.ctx.fill();
    }
    this.ctx.globalCompositeOperation = 'source-over';
  }

  private drawRain(dt: number, rain: number, wind: number) {
    const ctx = this.ctx;
    const want = Math.floor(rain * 500 * (this.w * this.h) / (400 * 800));
    while (this.drops.length < want) this.drops.push({ x: Math.random() * this.w, y: Math.random() * this.h, l: 8 + Math.random() * 14, s: 700 + Math.random() * 500 });
    if (this.drops.length > want) this.drops.length = want;
    if (!want) return;
    const slant = 0.15 + wind * 0.5;
    ctx.strokeStyle = 'rgba(190,200,215,0.35)';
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

  private drawLabels(cam: Camera, opt: ViewOptions) {
    const ctx = this.ctx;
    const sim = this.sim;
    // settlement names when zoomed out
    if (cam.scale < 1.6) {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const s of sim.world.settlements) {
        const p = this.worldToScreen(cam, s.x, s.y);
        if (p.x < -100 || p.y < -50 || p.x > this.w + 100 || p.y > this.h + 50) continue;
        const big = s.kind === 'town' || s.kind === 'military' || s.kind === 'industrial';
        if (!big && cam.scale < 0.12) continue;
        ctx.font = `${big ? 600 : 500} ${big ? 13 : 11}px "Oswald", system-ui, sans-serif`;
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(10,12,10,0.75)';
        ctx.strokeText(s.name.toUpperCase(), p.x, p.y);
        ctx.fillStyle = 'rgba(232,226,208,0.92)';
        ctx.fillText(s.name.toUpperCase(), p.x, p.y);
      }
    }
    // survivor names + speech
    const now = sim.now;
    for (const s of sim.survivors) {
      if (!s.alive) continue;
      const sel = s.id === opt.selected;
      const p = this.worldToScreen(cam, s.x, s.y);
      if (p.x < -150 || p.y < -150 || p.x > this.w + 150 || p.y > this.h + 50) continue;
      const showName = sel || cam.scale > 0.35;
      const talking = !!s.convo;
      const recent = s.lines.filter((l) => now - l.at < 14000);
      if (!showName && !recent.length) continue;
      const r = Math.max(4.5, 0.55 * cam.scale);
      let y = p.y - r - 8;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      if (showName || recent.length) {
        ctx.font = `600 ${sel ? 12 : 11}px "Oswald", system-ui, sans-serif`;
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(0,0,0,0.7)';
        ctx.strokeText(s.first, p.x, y);
        ctx.fillStyle = sel ? '#ffe08a' : '#ece6d4';
        ctx.fillText(s.first, p.x, y);
        y -= 15;
      }
      // newest line sits just above the name; older ones float up and fade
      for (let k = recent.length - 1; k >= 0; k--) {
        const l = recent[k];
        const age = (now - l.at) / 1000;
        const newest = k === recent.length - 1;
        let alpha = newest && (talking || age < 8) ? 1 : clamp(1 - (age - (newest ? 8 : 2)) / 5, 0, 1);
        if (!newest) alpha *= 0.75;
        if (alpha <= 0.02) continue;
        const rise = newest ? 0 : Math.min(age, 6) * 2;
        ctx.font = `${newest ? 13 : 12}px "IBM Plex Sans", system-ui, sans-serif`;
        const text = wrap(ctx, l.text, 200);
        for (let j = text.length - 1; j >= 0; j--) {
          const tw = ctx.measureText(text[j]).width;
          const yy = y - rise;
          ctx.globalAlpha = alpha;
          ctx.fillStyle = 'rgba(16,18,16,0.72)';
          roundRect(ctx, p.x - tw / 2 - 6, yy - 17, tw + 12, 18, 4);
          ctx.fill();
          ctx.fillStyle = newest ? '#f4efe0' : '#cfc9b8';
          ctx.fillText(text[j], p.x, yy - 2);
          y -= 19;
        }
        y -= 3;
      }
      ctx.globalAlpha = 1;
    }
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
