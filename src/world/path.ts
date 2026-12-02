// Generic grid A* with a binary heap. Used for road building during generation and for
// survivor navigation at runtime (on the NAV grid).

export class GridAStar {
  private g: Float32Array;
  private parent: Int32Array;
  private seen: Uint32Array;
  private closed: Uint32Array;
  private gen = 1;
  private heap: Int32Array;
  private hf: Float32Array;
  private hsize = 0;

  constructor(public w: number, public h: number) {
    const n = w * h;
    this.g = new Float32Array(n);
    this.parent = new Int32Array(n);
    this.seen = new Uint32Array(n);
    this.closed = new Uint32Array(n);
    this.heap = new Int32Array(n);
    this.hf = new Float32Array(n);
  }

  private push(i: number, f: number) {
    let k = this.hsize++;
    const heap = this.heap, hf = this.hf;
    while (k > 0) {
      const p = (k - 1) >> 1;
      if (hf[p] <= f) break;
      heap[k] = heap[p];
      hf[k] = hf[p];
      k = p;
    }
    heap[k] = i;
    hf[k] = f;
  }

  private pop(): number {
    const heap = this.heap, hf = this.hf;
    const top = heap[0];
    const last = heap[--this.hsize];
    const lf = hf[this.hsize];
    let k = 0;
    const n = this.hsize;
    while (true) {
      let c = 2 * k + 1;
      if (c >= n) break;
      if (c + 1 < n && hf[c + 1] < hf[c]) c++;
      if (hf[c] >= lf) break;
      heap[k] = heap[c];
      hf[k] = hf[c];
      k = c;
    }
    heap[k] = last;
    hf[k] = lf;
    return top;
  }

  /**
   * cost(fromIdx, toIdx) returns movement cost multiplier (>= minCost) or Infinity if blocked.
   * Returns list of cell indices from start to goal, or null.
   */
  find(
    sx: number, sy: number, gx: number, gy: number,
    cost: (x: number, y: number, px: number, py: number) => number,
    maxExpand = 60000, minCost = 1,
  ): number[] | null {
    const w = this.w, h = this.h;
    if (sx < 0 || sy < 0 || gx < 0 || gy < 0 || sx >= w || sy >= h || gx >= w || gy >= h) return null;
    const gen = ++this.gen;
    this.hsize = 0;
    const start = sy * w + sx, goal = gy * w + gx;
    this.g[start] = 0;
    this.parent[start] = -1;
    this.seen[start] = gen;
    const heur = (x: number, y: number) => {
      const dx = Math.abs(x - gx), dy = Math.abs(y - gy);
      return minCost * (Math.max(dx, dy) + 0.4142 * Math.min(dx, dy));
    };
    this.push(start, heur(sx, sy));
    let expanded = 0;
    let best = start, bestH = heur(sx, sy);
    while (this.hsize > 0) {
      const cur = this.pop();
      if (this.closed[cur] === gen) continue;
      this.closed[cur] = gen;
      if (cur === goal) return this.trace(goal);
      if (++expanded > maxExpand) break;
      const cx = cur % w, cy = (cur / w) | 0;
      const hc = heur(cx, cy);
      if (hc < bestH) { bestH = hc; best = cur; }
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const nx = cx + dx, ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const ni = ny * w + nx;
          if (this.closed[ni] === gen) continue;
          const c = cost(nx, ny, cx, cy);
          if (!isFinite(c)) continue;
          // no diagonal corner cutting through blocked cells
          if (dx && dy) {
            if (!isFinite(cost(cx + dx, cy, cx, cy)) || !isFinite(cost(cx, cy + dy, cx, cy))) continue;
          }
          const ng = this.g[cur] + c * (dx && dy ? 1.4142 : 1);
          if (this.seen[ni] !== gen || ng < this.g[ni]) {
            this.seen[ni] = gen;
            this.g[ni] = ng;
            this.parent[ni] = cur;
            this.push(ni, ng + heur(nx, ny));
          }
        }
      }
    }
    // Could not reach: return partial path toward the closest point found.
    return best !== start ? this.trace(best) : null;
  }

  private trace(i: number): number[] {
    const out: number[] = [];
    while (i !== -1) {
      out.push(i);
      i = this.parent[i];
    }
    return out.reverse();
  }
}
