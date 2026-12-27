// node _outils/tarkov-db/test.mjs  — checks the pure logic of the plugin, plus the real db.json shape
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setLoyalty, inMode, modeExits, seasonMarkers, bossChances, mergeStatus, available, questStatus, itemsToFind, score, floorBase, floorOf, scavOk, setLevel, exitParts, pvpHelp, un, spaceGain, headsets } from "./src/logic.js";

// manual beats an older log event, a newer log event beats manual, manual null = not started
const logs = { pve: { a: ["en cours", 100], b: ["en cours", 300] } };
const manual = { pve: { a: ["terminée", 200], b: ["terminée", 200], c: ["en cours", 50], d: [null, 400] }, pvp: {} };
const st = mergeStatus(logs, manual);
assert.deepEqual(exitParts("Camp scav (Co-op) (coop PMC + Scav)"), { name: "Camp scav", free: false, cond: "coop PMC + Scav" });
assert.deepEqual(exitParts("Sentier vers la rivière (fusée détresse) (fusée de détresse verte (signal))"), { name: "Sentier vers la rivière", free: false, cond: "fusée de détresse verte (signal)" });
assert.deepEqual(exitParts("Bunker des contrebandiers (ZB-1012) (donner 1× Note)"), { name: "Bunker des contrebandiers (ZB-1012)", free: false, cond: "donner 1× Note" });
assert.deepEqual(exitParts("Passage côté lac (donner 1× Carte des champs de mines (phare))"), { name: "Passage côté lac", free: false, cond: "donner 1× Carte des champs de mines (phare)" });
assert.equal(exitParts("ZB-013 (activer : levier (sous-sol))").name, "ZB-013");
assert.deepEqual(exitParts("D-2 (activer : courant du bunker)"), { name: "D-2", free: false, cond: "activer : courant du bunker" });
assert.deepEqual(exitParts("Bouche d'égout (sans sac à dos)"), { name: "Bouche d'égout", free: false, cond: "sans sac à dos" });
assert.equal(exitParts("Trou (à vérifier : le wiki)").free, false);
for (const c of ["GPS en emplacement spécial", "solo, sans sac à dos", "neutre avec l'UNTAR", "niveau 7 d'Intellect", "payant 150 € ; neutre avec l'UNTAR"]) assert.deepEqual(exitParts(`UN Dorms V-Ex (${c})`), { name: "UN Dorms V-Ex", free: false, cond: c });
{ // exits per mode: the season's own ones stay out of PvE and PvP, its conditions replace the usual text
  const d = { markers: [{ k: "ex_pmc", t: "A ✓", ts: "A (GPS)" }, { k: "ex_pmc", t: "B", s: 1 }, { k: "ex_pmc", t: "C", s: 0 }] }, on = (s) => modeExits(d, s).markers.map((m) => m.t);
  assert.deepEqual(on(false), ["A ✓", "C"]); assert.deepEqual(on(true), ["A (GPS)", "B"]); }
assert.ok(inMode({ mode: "pvp", so: 1 }, "saison") && !inMode({ mode: "pvp", so: 1 }, "pvp") && !inMode({ mode: "both", ns: 1 }, "saison"));
assert.deepEqual(exitParts("Go Kart ✓ toujours ouverte"), { name: "Go Kart", free: true, cond: "" });
assert.equal(exitParts("Transit → Le labo (Dark)").name, "Transit → Le labo (Dark)");
assert.deepEqual(st.pve.a, ["terminée", 200]);
assert.deepEqual(st.pve.b, ["en cours", 300]);
assert.deepEqual(st.pve.c, ["en cours", 50]);
assert.equal(st.pve.d, undefined);
assert.deepEqual(st.saison, {});

const db = { quests: {
  q1: { n: "Un", mode: "both", pre: [], obj: [] },
  q2: { n: "Deux", mode: "both", pre: ["q1"], obj: [
    { k: "findItem", i: ["x"], n: 3, fir: true }, { id: "g2x", k: "giveItem", i: ["x"], n: 3, fir: true }, { k: "giveItem", i: ["y"], n: 1, fir: false }] },
  q3: { n: "Trois", mode: "pvp", pre: [], obj: [{ k: "giveItem", i: ["x"], n: 2, fir: true }] },
} };
assert.equal(available(db, {}, "q1", "pve"), true);
assert.equal(available(db, {}, "q2", "pve"), false);
assert.equal(available(db, { q1: ["terminée", 1] }, "q2", "pve"), true);
{ const t = { quests: { a: { mode: "both", tr: "T", ll: 2 }, b: { mode: "both", tr: "T", ll: 2, nq: 1 }, c: { mode: "both", tr: "U", ll: 2 } } };
  assert.equal(available(t, {}, "a", "pve"), true, "loyalty unknown: nothing hidden");
  setLoyalty(() => ({ T: 2 }));
  assert.deepEqual(["a", "b", "c"].map((q) => available(t, {}, q, "pve")), [true, false, false]);
  assert.equal(available(t, { a: ["terminée", 1] }, "b", "pve"), true, "one LL2 quest of that trader done");
  setLoyalty(() => null); }
assert.equal(available(db, {}, "q3", "pve"), false, "PvP-only quest is not offered in PvE");
assert.equal(available(db, {}, "q3", "saison"), true, "the season uses PvP quests");
assert.equal(inMode({ mode: "both", ns: 1 }, "saison"), false, "a quest left out of the season"); assert.equal(inMode({ mode: "both", ns: 1 }, "pvp"), true);
{ const d = { markers: [{ k: "boss", t: "Killa — Mall (60 %)" }, { k: "boss", t: "Raider (35 %)" }, { k: "key", t: "x" }] };
  assert.deepEqual(bossChances(d), [["Killa", 60], ["Raider", 35]]);
  const s = seasonMarkers(d, { Killa: 100, "Black Div.": 40 });
  assert.deepEqual([s.markers.map((m) => m.t), bossChances(s)], [["Killa — Mall (100 %)", "x"], [["Killa", 100], ["Black Div.", 40]]]);
  assert.equal(seasonMarkers(d, undefined), d); }
assert.equal(questStatus(db, { q1: ["en cours", 1] }, "q1", "pve"), "en cours");
db.quests.q4 = { n: "Quatre", mode: "both", pre: [], lvl: 20, obj: [] };
setLevel(17);
assert.equal(available(db, {}, "q4", "pve"), false, "a quest above my level is not offered");
setLevel(25);
assert.equal(available(db, {}, "q4", "pve"), true);
setLevel(null);
const need = itemsToFind(db, ["q2", "q3"]);
assert.equal(need.x.need, 5, "find+give of the same item in one quest counts once");
assert.equal(need.x.fir, true);
assert.equal(need.y.need, 1);
const prog = (id) => ({ g2x: [false, 2] })[id];
assert.equal(itemsToFind(db, ["q2", "q3"], prog).x.need, 3, "2 of 3 already handed over: 1 + 2 left");
assert.equal(itemsToFind(db, ["q2"], () => [true, 3]).x, undefined, "a hand-over done asks for nothing");
assert.ok(scavOk({ k: "giveItem", fir: true }) && !scavOk({ k: "giveItem", fir: false }) && !scavOk({ k: "shoot", fir: true }));

assert.equal(score(["Éclaireur"], "eclai"), 2);
assert.equal(score(["Club privé"], "club privé"), 3);
assert.equal(score(["Club privé"], "zzz"), 0);

const floors = [{ h: [-1000, 1000] }, { h: [2.7, 1000] }, { h: [5.7, 1000] }, { h: [-1000, 0.5] }];
assert.equal(floorBase(floors[0].h), 0);
assert.equal(floorBase(floors[3].h), 0.5 - 4);
assert.equal(floorOf(floors, 1), 0);
assert.equal(floorOf(floors, 3), 1);
assert.equal(floorOf(floors, 8), 2);
assert.equal(floorOf(floors, -2), 3);

// the real catalogue has what the pages read
const real = JSON.parse(readFileSync(new URL("../../_data/db.json", import.meta.url), "utf8"));
{ // PvP help: distances in metres (the map's height scaled), the most exposed point counts, exposed quests first
  const mk = (k, x, y, q) => ({ k, x, y, q, t: k }), d = { w: 100, h: 50, frac_per_m: 0.001, markers: [mk("spawn", 0, 0), mk("ex_pmc", 0.3, 0), mk("ex_scav", 0.1, 0),
    mk("quest", 0.1, 0, "A"), mk("quest", 0.9, 0, "A"), mk("quest", 0, 0.1, "B"), mk("quest", 0.5, 0, "C")] };
  const r = pvpHelp(d, ["A", "B", "C", "none"]);
  assert.deepEqual(r.map((x) => [x.q, x.n, x.spawn, x.risk]), [["B", 1, 50, "hot"], ["A", 2, 100, "mid"], ["C", 1, 500, "calm"]]);
  assert.equal(r[1].exit.m, 200); assert.deepEqual(pvpHelp(null, ["A"]), []);
  assert.equal(un("Casque UNTAR"), " un"); assert.equal(un("Un casque", "Run"), "");
}
{ // tips page rankings: cheapest freed slot first, barter-only cases last, unobtainable ones out; one line per headset
  const db = { barters: [{ out: [["thicc", 1]] }], items: { a: { w: 2, h: 2, cap: 14, buy: ["t", 100, 1] }, b: { w: 1, h: 1, cap: 11, p: 50 }, thicc: { w: 5, h: 3, cap: 196 }, event: { w: 1, h: 1, cap: 99 },
    h1: { n: "X (noir)", ear: [10, 5] }, h2: { n: "X (vert)", ear: [10, 5], p: 7 }, h3: { n: "Y", ear: [13.5, 8] } } }, f = (it) => it.p || 0;
  assert.deepEqual(spaceGain(db, f).map((r) => [r.id, r.gain, r.price]), [["b", 10, 50], ["a", 10, 100], ["thicc", 181, 0]]);
  assert.deepEqual(headsets(db, f).map((r) => r.id), ["h3", "h2"]);
}
const tips = JSON.parse(readFileSync(new URL("./src/app/astuces.json", import.meta.url), "utf8"));
assert.ok(tips.sections.every((s) => s.tips.every(([t, k, src]) => t && ["data", "sur", "partage", "avis"].includes(k) && src.every((i) => tips.sources[i]))));
const q = Object.values(real.quests);
assert.ok(q.length > 400 && q.every((x) => x.n && Array.isArray(x.obj) && Array.isArray(x.maps)));
assert.ok(Object.values(real.items).filter((i) => i.img).length / Object.keys(real.items).length > 0.95);
assert.ok(Object.keys(real.maps).includes("customs"));
console.log("tarkov-db logic OK");
