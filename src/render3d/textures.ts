// Small procedural textures: building facades, roofs and ground detail. All are drawn
// near-white/grey so per-building vertex colours can tint them.

import * as THREE from 'three';
import { mulberry32 } from '../rng';

const R = mulberry32(1234);

function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!] as const;
}

function grain(ctx: CanvasRenderingContext2D, w: number, h: number, amt: number, size = 1) {
  const img = ctx.getImageData(0, 0, w, h);
  for (let y = 0; y < h; y += size) for (let x = 0; x < w; x += size) {
    const v = (R() - 0.5) * amt;
    for (let yy = 0; yy < size; yy++) for (let xx = 0; xx < size; xx++) {
      const k = ((y + yy) * w + x + xx) * 4;
      img.data[k] += v; img.data[k + 1] += v; img.data[k + 2] += v;
    }
  }
  ctx.putImageData(img, 0, 0);
}

function tex(c: HTMLCanvasElement, srgb = true) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function grime(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const g = ctx.createLinearGradient(0, h * 0.6, 0, h);
  g.addColorStop(0, 'rgba(60,55,45,0)');
  g.addColorStop(1, 'rgba(60,55,45,0.35)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  for (let i = 0; i < 14; i++) {
    ctx.fillStyle = `rgba(70,62,50,${0.05 + R() * 0.1})`;
    const x = R() * w;
    ctx.fillRect(x, R() * h * 0.3, 2 + R() * 6, h * (0.2 + R() * 0.6));
  }
}

function window_(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, frame = '#d8d4c8') {
  ctx.fillStyle = frame;
  ctx.fillRect(x - 3, y - 3, w + 6, h + 6);
  const lit = R();
  ctx.fillStyle = lit < 0.15 ? '#20262a' : lit < 0.3 ? '#3a3f3c' : '#2b3338';
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = 'rgba(170,190,200,0.25)';
  ctx.fillRect(x, y, w, h * 0.35);
  ctx.fillStyle = frame;
  ctx.fillRect(x + w / 2 - 1.5, y, 3, h);
  if (R() < 0.25) { // boarded up
    ctx.fillStyle = '#6b5a44';
    ctx.save(); ctx.translate(x + w / 2, y + h / 2); ctx.rotate(-0.4 + R() * 0.8);
    ctx.fillRect(-w * 0.7, -5, w * 1.4, 10); ctx.restore();
  }
}

/** Plaster house wall: 6 m x 3 m per repeat, two windows. */
export function houseWall() {
  const [c, ctx] = canvas(256, 128);
  ctx.fillStyle = '#e6e1d6';
  ctx.fillRect(0, 0, 256, 128);
  grain(ctx, 256, 128, 22, 2);
  grime(ctx, 256, 128);
  window_(ctx, 46, 34, 44, 48);
  window_(ctx, 168, 34, 44, 48);
  ctx.fillStyle = 'rgba(80,74,64,0.5)';
  ctx.fillRect(0, 118, 256, 10);
  return tex(c);
}

/** Wooden plank wall: 6 m x 3 m. */
export function woodWall() {
  const [c, ctx] = canvas(256, 128);
  for (let y = 0; y < 128; y += 8) {
    const v = 190 + R() * 40;
    ctx.fillStyle = `rgb(${v},${v * 0.92},${v * 0.82})`;
    ctx.fillRect(0, y, 256, 8);
    ctx.fillStyle = 'rgba(40,30,20,0.35)';
    ctx.fillRect(0, y + 7, 256, 1);
  }
  grain(ctx, 256, 128, 26, 2);
  grime(ctx, 256, 128);
  window_(ctx, 100, 36, 40, 42, '#e8e2d2');
  return tex(c);
}

/** Soviet concrete panel block: 3.2 m x 2.8 m per cell (one window per floor per bay). */
export function panelWall() {
  const [c, ctx] = canvas(128, 112);
  ctx.fillStyle = '#d6d3cb';
  ctx.fillRect(0, 0, 128, 112);
  grain(ctx, 128, 112, 18, 2);
  ctx.strokeStyle = 'rgba(70,70,66,0.55)';
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, 126, 110);
  window_(ctx, 34, 30, 60, 50, '#cfccc2');
  ctx.fillStyle = 'rgba(80,74,60,0.25)';
  ctx.fillRect(34, 84, 60, 26);
  return tex(c);
}

/** Corrugated metal: 2 m x 2 m. */
export function metalWall() {
  const [c, ctx] = canvas(128, 128);
  for (let x = 0; x < 128; x += 8) {
    const g = ctx.createLinearGradient(x, 0, x + 8, 0);
    g.addColorStop(0, '#b8bab6'); g.addColorStop(0.5, '#e0e2de'); g.addColorStop(1, '#9fa29e');
    ctx.fillStyle = g;
    ctx.fillRect(x, 0, 8, 128);
  }
  grain(ctx, 128, 128, 20, 2);
  for (let i = 0; i < 6; i++) { // rust streaks
    ctx.fillStyle = `rgba(130,70,30,${0.12 + R() * 0.2})`;
    ctx.fillRect(R() * 128, R() * 40, 3 + R() * 5, 30 + R() * 90);
  }
  return tex(c);
}

/** Roof: corrugated sheets running down the slope, 2 m x 2 m. */
export function corrugatedRoof() {
  const [c, ctx] = canvas(128, 128);
  for (let y = 0; y < 128; y += 8) {
    const g = ctx.createLinearGradient(0, y, 0, y + 8);
    g.addColorStop(0, '#c9c9c4'); g.addColorStop(0.5, '#efefea'); g.addColorStop(1, '#a8a8a2');
    ctx.fillStyle = g;
    ctx.fillRect(0, y, 128, 8);
  }
  grain(ctx, 128, 128, 26, 2);
  for (let i = 0; i < 10; i++) {
    ctx.fillStyle = `rgba(120,60,30,${0.1 + R() * 0.25})`;
    ctx.beginPath(); ctx.arc(R() * 128, R() * 128, 4 + R() * 14, 0, Math.PI * 2); ctx.fill();
  }
  return tex(c);
}

/** Roof: clay/slate tiles, 2 m x 2 m. */
export function tileRoof() {
  const [c, ctx] = canvas(128, 128);
  ctx.fillStyle = '#d8d4cc';
  ctx.fillRect(0, 0, 128, 128);
  for (let y = 0; y < 128; y += 10) {
    const off = (y / 10) % 2 ? 8 : 0;
    for (let x = -16; x < 128; x += 16) {
      const v = 200 + R() * 50;
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      ctx.fillRect(x + off + 1, y + 1, 14, 9);
    }
    ctx.fillStyle = 'rgba(40,36,30,0.45)';
    ctx.fillRect(0, y + 9, 128, 1.5);
  }
  grain(ctx, 128, 128, 18, 2);
  for (let i = 0; i < 8; i++) { // moss
    ctx.fillStyle = `rgba(70,90,40,${0.15 + R() * 0.2})`;
    ctx.beginPath(); ctx.arc(R() * 128, R() * 128, 5 + R() * 12, 0, Math.PI * 2); ctx.fill();
  }
  return tex(c);
}

/** Flat roof: tar/gravel with patches, 8 m x 8 m. */
export function flatRoof() {
  const [c, ctx] = canvas(256, 256);
  ctx.fillStyle = '#b8b6ae';
  ctx.fillRect(0, 0, 256, 256);
  grain(ctx, 256, 256, 40, 1);
  for (let i = 0; i < 18; i++) {
    ctx.fillStyle = R() < 0.5 ? `rgba(60,58,54,${0.15 + R() * 0.2})` : `rgba(220,218,210,${0.1 + R() * 0.15})`;
    ctx.fillRect(R() * 256, R() * 256, 10 + R() * 60, 10 + R() * 60);
  }
  ctx.strokeStyle = 'rgba(40,40,40,0.4)';
  ctx.lineWidth = 2;
  for (let i = 0; i < 5; i++) { ctx.beginPath(); ctx.moveTo(R() * 256, R() * 256); ctx.lineTo(R() * 256, R() * 256); ctx.stroke(); }
  return tex(c);
}

/** Greyscale noise used to add fine ground detail when zoomed in. */
export function groundDetail() {
  const [c, ctx] = canvas(256, 256);
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 2600; i++) {
    const v = Math.floor(90 + R() * 80);
    ctx.fillStyle = `rgba(${v},${v},${v},0.35)`;
    const r = 1 + R() * 4;
    ctx.beginPath(); ctx.arc(R() * 256, R() * 256, r, 0, Math.PI * 2); ctx.fill();
  }
  grain(ctx, 256, 256, 40, 1);
  return tex(c, false);
}

/** Asphalt / dirt surface for road ribbons, 6 m x 6 m. */
export function roadSurface() {
  const [c, ctx] = canvas(128, 128);
  ctx.fillStyle = '#d0d0d0';
  ctx.fillRect(0, 0, 128, 128);
  grain(ctx, 128, 128, 50, 1);
  ctx.strokeStyle = 'rgba(40,40,40,0.35)';
  for (let i = 0; i < 6; i++) { // cracks
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    let x = R() * 128, y = R() * 128;
    ctx.moveTo(x, y);
    for (let k = 0; k < 5; k++) { x += (R() - 0.5) * 30; y += (R() - 0.5) * 30; ctx.lineTo(x, y); }
    ctx.stroke();
  }
  return tex(c);
}

/** Rough fieldstone masonry for the castle, 3 m x 3 m. */
export function stoneWall() {
  const [c, ctx] = canvas(128, 128);
  ctx.fillStyle = '#7a766e';
  ctx.fillRect(0, 0, 128, 128);
  for (let y = 0; y < 128; y += 14) {
    let x = -(R() * 20);
    while (x < 128) {
      const w = 14 + R() * 18;
      const v = 150 + R() * 70;
      ctx.fillStyle = `rgb(${v},${v * 0.97},${v * 0.9})`;
      ctx.fillRect(x + 1, y + 1, w - 2, 12);
      x += w;
    }
  }
  grain(ctx, 128, 128, 30, 2);
  for (let i = 0; i < 10; i++) {
    ctx.fillStyle = `rgba(60,80,40,${0.15 + R() * 0.2})`;
    ctx.beginPath(); ctx.arc(R() * 128, 90 + R() * 38, 6 + R() * 12, 0, Math.PI * 2); ctx.fill();
  }
  return tex(c);
}
