// Route along roads and paths: the plan drawn small as a cost grid (roads cheap, ground normal, buildings slow,
// minefields very slow, water and off-map impassable), then A* between consecutive stops. Computed only when asked.
import { floorImage } from "./plan.js";

const ROUTE_CSS = `
svg *{fill:#808080!important;stroke:none!important}
.water,.water *{fill:#000!important}
.building,.building *,.floor,.floor *,.locked,.locked *{fill:#5a5a5a!important}
.danger,.danger *{fill:#2a2a2a!important}
.tarmac,.tarmac *,.cement,.cement *{fill:#fff!important}
.road_tarmac,.road_tarmac *,.road_gravel,.road_gravel *{fill:none!important;stroke:#fff!important}`;

export const SIZE = 420; // longest side of the grid, in cells

// cost of a cell from its grey level: 0 = impassable
export function costOf(lum, alpha) {
  if (alpha < 128 || lum < 25) return 0;
  if (lum > 225) return 1; // road
  if (lum < 55) return 8; // minefield
  if (lum < 110) return 3; // building
  return 2; // open ground
}

export async function buildGrid(svgText, floors) {
  const canvas = await floorImage(svgText, floors, 0, SIZE, ROUTE_CSS);
  const w = canvas.width, h = canvas.height;
  const px = canvas.getContext("2d").getImageData(0, 0, w, h).data;
  const cost = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) cost[i] = costOf((px[i * 4] + px[i * 4 + 1] + px[i * 4 + 2]) / 3, px[i * 4 + 3]);
  return { w, h, cost };
}

// nearest passable cell (a stop can sit inside a wall drawing)
function snap(g, x, y) {
  if (g.cost[y * g.w + x]) return [x, y];
  for (let r = 1; r < 15; r++)
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      const nx = x + dx, ny = y + dy;
      if (nx >= 0 && ny >= 0 && nx < g.w && ny < g.h && g.cost[ny * g.w + nx]) return [nx, ny];
    }
  return null;
}

// A* on 8 neighbours; returns cells [[x, y]…] or null
export function astar(g, a, b) {
  const s = snap(g, ...a), t = snap(g, ...b);
  if (!s || !t) return null;
  const { w, h, cost } = g, N = w * h, start = s[1] * w + s[0], goal = t[1] * w + t[0];
  const gs = new Float32Array(N).fill(Infinity), from = new Int32Array(N).fill(-1), done = new Uint8Array(N);
  const heap = [[0, start]];
  gs[start] = 0;
  const hx = (i) => Math.hypot((i % w) - t[0], Math.floor(i / w) - t[1]);
  const push = (f, i) => { heap.push([f, i]); let k = heap.length - 1; while (k > 0) { const p = (k - 1) >> 1; if (heap[p][0] <= heap[k][0]) break; [heap[p], heap[k]] = [heap[k], heap[p]]; k = p; } };
  const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let k = 0; for (;;) { const l = 2 * k + 1, r = l + 1; let m = k; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === k) break; [heap[m], heap[k]] = [heap[k], heap[m]]; k = m; } } return top; };
  while (heap.length) {
    const [, i] = pop();
    if (done[i]) continue;
    if (i === goal) break;
    done[i] = 1;
    const x = i % w, y = (i / w) | 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const j = ny * w + nx, c = cost[j];
      if (!c || done[j]) continue;
      const ng = gs[i] + c * (dx && dy ? 1.414 : 1);
      if (ng < gs[j]) { gs[j] = ng; from[j] = i; push(ng + hx(j), j); }
    }
  }
  if (from[goal] < 0 && goal !== start) return null;
  const path = [];
  for (let i = goal; i >= 0; i = from[i]) { path.push([i % w, (i / w) | 0]); if (i === start) break; }
  return path.reverse();
}

// stops in plan fractions -> routed polyline in plan fractions (straight leg where no way is found)
export function route(g, stops) {
  const out = [];
  for (let k = 0; k + 1 < stops.length; k++) {
    const a = [Math.round(stops[k].x * (g.w - 1)), Math.round(stops[k].y * (g.h - 1))];
    const b = [Math.round(stops[k + 1].x * (g.w - 1)), Math.round(stops[k + 1].y * (g.h - 1))];
    const p = astar(g, a, b);
    const leg = p ? p.filter((_, i) => i % 2 === 0 || i === p.length - 1).map(([x, y]) => ({ x: x / (g.w - 1), y: y / (g.h - 1) }))
      : [stops[k], stops[k + 1]];
    out.push(...(k ? leg.slice(1) : leg));
  }
  return out;
}
