// Pure helpers of the tarkov-db plugin (no Obsidian, no DOM): unit-tested by test.js.

export const MODES = { pve: "PvE", pvp: "PvP", saison: "Saison" };
export const STATUS_LABEL = { "en cours": "En cours", "terminée": "Terminée", "échouée": "Échouée" };

// lower case, no accents, so "eclaireur" finds "Éclaireur"
export const norm = (s) => (s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

// Same rule as _outils/sync_progression.py: for each quest the most recent of log status and hand-set status wins;
// a hand-set null means "pas commencée".
export function mergeStatus(logs, manual) {
  const out = {};
  for (const mode of Object.keys(MODES)) {
    const st = { ...((logs || {})[mode] || {}) };
    for (const [qid, [s, dt]] of Object.entries((manual || {})[mode] || {})) {
      if (!st[qid] || dt >= st[qid][1]) {
        if (s) st[qid] = [s, dt];
        else delete st[qid];
      }
    }
    out[mode] = st;
  }
  return out;
}

// UNTAR's own look: the class to add when a text names them, and the pin that marks their posts
export const UN_PIN = "🔵";
export const un = (...t) => (/\b(UNTAR|ONU|UN)\b/.test(t.join(" ")) ? " un" : "");

// PvP help: for each quest, its points on the map, how close PMC spawns are to the most exposed one, and its nearest way out (metres)
export function pvpHelp(data, names) {
  if (!data || !data.frac_per_m) return [];
  const of = (...k) => data.markers.filter((m) => k.includes(m.k)), ratio = data.h / data.w;
  const near = (m, list) => list.reduce((best, x) => {
    const d = Math.round(Math.hypot(x.x - m.x, (x.y - m.y) * ratio) / data.frac_per_m);
    return !best || d < best.m ? { m: d, t: x.t } : best;
  }, null);
  const spawns = of("spawn"), exits = of("ex_pmc", "ex_shared"), out = [];
  for (const q of names) {
    const pts = of("quest").filter((m) => m.q === q).map((m) => ({ m, s: near(m, spawns) }));
    if (!pts.length) continue;
    const worst = pts.reduce((a, b) => (b.s && b.s.m < a.s.m ? b : a)), d = worst.s ? worst.s.m : null;
    out.push({ q, n: pts.length, spawn: d, exit: near(worst.m, exits), risk: d == null ? "" : d < 60 ? "hot" : d < 150 ? "mid" : "calm" });
  }
  return out.sort((a, b) => (a.spawn ?? 1e9) - (b.spawn ?? 1e9));
}

// lowest price among the flea market (as the mode sees it) and the traders; 0 when neither sells it
const cheapest = (it, flea) => Math.min(flea(it) || Infinity, (it.buy && it.buy[1]) || Infinity);
const priced = (it, flea) => { const p = cheapest(it, flea); return p === Infinity ? 0 : p; };
// cases one can get, by what each slot they free costs; those only bartered for come last
export function spaceGain(db, flea) {
  const bartered = new Set(db.barters.flatMap((b) => b.out.map(([id]) => id)));
  return Object.entries(db.items).filter(([, it]) => it.cap).map(([id, it]) => ({ id, took: it.w * it.h, cap: it.cap, gain: it.cap - it.w * it.h, price: priced(it, flea) }))
    .filter((r) => r.gain > 1 && (r.price || bartered.has(r.id))).sort((a, b) => (a.price ? a.price / a.gain : Infinity) - (b.price ? b.price / b.gain : Infinity) || b.gain - a.gain);
}
// headsets by hearing distance; a colour variant is the same headset: the cheapest one stands for it
export function headsets(db, flea) {
  const by = {};
  for (const [id, it] of Object.entries(db.items)) {
    if (!it.ear) continue;
    const r = { id, dist: it.ear[0], noise: it.ear[1], price: priced(it, flea) }, k = (it.en || it.n).replace(/ \(.*$/, "");
    if (!by[k] || (r.price && (!by[k].price || r.price < by[k].price))) by[k] = r;
  }
  return Object.values(by).sort((a, b) => b.dist - a.dist || a.noise - b.noise);
}

// quests of a mode: the season uses the PvP quest line
export const inMode = (q, mode) => !(mode === "saison" ? q.ns : q.so) && (q.mode === "both" || q.mode === (mode === "pve" ? "pve" : "pvp")); // ns: not in the season, so: only there

const bossName = (m) => m.t.replace(/ (— .*)?\(\d+ %\)$/, "").split(" — ")[0];
// the exits of a mode: s 1 = only in the season, 0 = not in it; ts = what the season asks for one that exists everywhere
export function modeExits(d, season) {
  if (!d.markers.some((m) => m.s != null || m.ts)) return d;
  return { ...d, markers: d.markers.filter((m) => m.s == null || !!m.s === season).map((m) => (season && m.ts ? { ...m, t: m.ts } : m)) };
}
// a map's markers with a mode's own boss chances; "bosses" keeps those the source gives no spot for
export function seasonMarkers(d, chances) {
  if (!chances || !Object.keys(chances).length) return d;
  const markers = d.markers.filter((m) => m.k !== "boss" || chances[bossName(m)])
    .map((m) => (m.k === "boss" ? { ...m, t: m.t.replace(/\d+ %\)$/, `${chances[bossName(m)]} %)`) } : m));
  const placed = new Set(markers.filter((m) => m.k === "boss").map(bossName));
  return { ...d, markers, bosses: Object.entries(chances).filter(([n]) => !placed.has(n)) };
}

// [[boss, best chance on this map in %]], likeliest first
export function bossChances(d) {
  const best = Object.fromEntries(d.bosses || []);
  for (const m of d.markers.filter((x) => x.k === "boss")) best[bossName(m)] = Math.max(best[bossName(m)] || 0, Number((/(\d+) %/.exec(m.t) || [])[1] || 0));
  return Object.entries(best).sort((a, b) => b[1] - a[1]);
}

// player level, set by the app from its settings: a trader does not offer a quest above it
let playerLevel = Infinity;
export function setLevel(n) { playerLevel = Number(n) > 0 ? Number(n) : Infinity; }

// extract marker text -> its name, whether it is free, else what it asks. The condition starts with one of the importer's
// wordings; a name can have its own parentheses: "Bunker (ZB-1012) (donner 1× …)", "Camp scav (Co-op) (coop PMC + Scav)"
export function exitParts(t = "") {
  if (t.includes("✓")) return { name: t.split(/\s+✓/)[0].trim(), free: true, cond: "" };
  const m = /^(.*?) \(((?:donner|coop|payant|activer :|fusée de détresse|ouverte|piolet|sans|train :|clé|à vérifier :|GPS|solo,?|neutre|niveau) .*)\)$/.exec(t);
  // the tag that only repeats the condition goes
  return { name: (m ? m[1] : t).replace(/ \((?:co-op|fusée détresse)\)$/i, "").trim(), free: false, cond: m ? m[2] : "" };
}

// my loyalty at each trader, given by the app: () => {trader id: level}, or null when unknown (then it hides no quest)
let loyalty = () => null;
export function setLoyalty(fn) { loyalty = fn; }

// how many quests of this one's trader and loyalty level are finished
const tiers = new WeakMap(); // statuses -> counts: a new object at each change, so never stale
export function tierDone(db, st, q) {
  let c = tiers.get(st);
  if (!c) {
    tiers.set(st, c = {});
    for (const [id, v] of Object.entries(st)) {
      const x = v[0] === "terminée" && db.quests[id];
      if (x && x.ll) c[x.tr + x.ll] = (c[x.tr + x.ll] || 0) + 1;
    }
  }
  return c[q.tr + q.ll] || 0;
}

// Not started, level and loyalty reached, enough quests of that loyalty level and every prerequisite done: the trader offers it.
export function available(db, st, qid, mode) {
  const q = db.quests[qid];
  if (!q || !inMode(q, mode) || st[qid] || (q.lvl || 1) > playerLevel) return false;
  const mine = q.ll > 1 && loyalty();
  if (mine && (mine[q.tr] || 1) < q.ll) return false;
  if (q.nq && tierDone(db, st, q) < q.nq) return false;
  return (q.pre || []).every((p) => (st[p] || [])[0] === "terminée" || !db.quests[p] || !inMode(db.quests[p], mode));
}

export function questStatus(db, st, qid, mode) {
  if (st[qid]) return st[qid][0];
  return available(db, st, qid, mode) ? "disponible" : "pas commencée";
}

// A scav raid feeds hand-ins of found-in-raid items, never kills, visits, marks or quest items
export const scavOk = (o) => o.fir && (o.k === "giveItem" || o.k === "findItem");

// Items to bring back for the given quests: {item id: {need, quests: [names], fir}} (find+give of one item counted once).
// prog(objective id) -> [done, count] (TarkovTracker, screen): what is already handed over is not asked again
export function itemsToFind(db, qids, prog = () => null) {
  const out = {};
  for (const qid of qids) {
    const q = db.quests[qid];
    if (!q) continue;
    const seen = new Set();
    const objs = (q.obj || []).filter((o) => ["giveItem", "findItem"].includes(o.k) && o.i.length);
    for (const o of objs) {
      const id = o.i[0];
      if (seen.has(id)) continue;  // "find 3 X in raid" then "hand over 3 X" is one need, not two
      seen.add(id);
      // the hand-over tells what is left (found but not given yet: still to keep)
      const give = objs.find((x) => x.k === "giveItem" && x.i[0] === id) || o;
      const p = (give.id && prog(give.id)) || [];
      const left = p[0] ? 0 : (give.n || 1) - (p[1] || 0);
      if (left <= 0) continue;
      const e = (out[id] = out[id] || { need: 0, quests: [], fir: false, alt: o.i.slice(1) });
      e.need += left;
      e.fir = e.fir || o.fir || give.fir;
      e.quests.push(q.n);
    }
  }
  return out;
}

// Search ranking: exact > prefix > contains, on any of the given labels
export function score(labels, query) {
  const q = norm(query).trim();
  if (!q) return 1;
  let best = 0;
  for (const l of labels) {
    const n = norm(l);
    if (n === q) return 3;
    if (n.startsWith(q)) best = Math.max(best, 2);
    else if (n.includes(q)) best = Math.max(best, 1);
  }
  return best;
}

export const rub = (v) => (v == null ? "" : Math.round(v).toLocaleString("fr-FR").replace(/ /g, " ") + " ₽");

// Game height of a floor plane: lower bound, or just under the upper bound when the range is open (±10000)
export function floorBase(h) {
  if (h[0] > -1000) return h[0];
  return h[1] < 1000 ? h[1] - 4 : 0;
}

// Floor a marker height belongs to: the narrowest range that contains it (ground is the widest)
export function floorOf(floors, height) {
  let best = 0, span = Infinity;
  floors.forEach((f, i) => {
    if (height >= f.h[0] && height < f.h[1] && f.h[1] - f.h[0] < span) { best = i; span = f.h[1] - f.h[0]; }
  });
  return best;
}
