// node _outils/tarkov-db/test-route.mjs — A* of the route: goes round a wall, prefers the road
import assert from "node:assert/strict";
import { astar, costOf } from "./src/route.js";

const w = 9, h = 9, cost = new Uint8Array(w * h).fill(2);
for (let y = 0; y < 8; y++) cost[y * w + 4] = 0; // wall at x = 4, open at the bottom row
const p = astar({ w, h, cost }, [0, 0], [8, 0]);
assert.ok(p && p.length > 9, "a path exists round the wall");
assert.ok(p.some(([x, y]) => x === 4 && y === 8), "it passes through the gap");
assert.ok(!p.some(([x, y]) => x === 4 && y < 8), "never through the wall");
const road = new Uint8Array(w * h).fill(8);
for (let x = 0; x < w; x++) road[4 * w + x] = 1; // a road along y = 4
const q = astar({ w, h, cost: road }, [0, 3], [8, 3]);
assert.ok(q.filter(([, y]) => y === 4).length >= 5, "the road is taken when it is cheaper");
assert.equal(costOf(255, 0), 0); assert.equal(costOf(10, 255), 0); assert.equal(costOf(255, 255), 1); assert.equal(costOf(128, 255), 2);
console.log("route OK");
