// Sortie (raid planner), one map's page, and the list of maps. The 3D map fills the page; a side panel folds away.
import { store } from "../store.js";
import { KINDS, DEFAULT_KINDS, floorLabel, floorImage, planCss } from "../../plan.js";
// the 3D map and its library (three.js, most of the app's weight) load only the first time the 3D view is asked
let map3d = null;
const load3d = () => (map3d = map3d || import(location.pathname.replace(/[^/]*$/, "") + "map3d.js").then((m) => m.Map3D));
import { Map2D } from "../map2d.js";
import { bossChances, itemsToFind, scavOk, inMode, questStatus, norm, exitParts, pvpHelp, un, UN_PIN } from "../../logic.js";
import { img, ibg, wfr, link, names, itemChip, trader, statusBadge, statusSelect, statusButton, objTick, title, money, res, flea, seasonNote, unTag } from "../ui.js";
import { photo } from "../ui.js";
import { stuffCard, stuffRange } from "./autres.js";

// a missing file must say so, not "Unexpected token <" from an HTML error page
const okOrThrow = (r) => { if (!r.ok) throw new Error(r.status === 404 ? "fichier absent (relance l'import des données)" : "erreur " + r.status); return r; };
const get = async (p) => okOrThrow(await fetch(res(p), { cache: "no-store" })).json();
const questByName = () => {
  const out = {};
  for (const [id, q] of Object.entries(store.db.quests)) out[q.n] = id;
  return out;
};

export function pageSortie(main, arg, state) {
  const key = store.db.maps[store.settings.map] ? store.settings.map : Object.keys(store.db.maps)[0];
  return mapPage(main, key, state, true);
}

export function pageCarte(main, arg, state) {
  const [key, q] = arg.split("?");
  // "?lieu=x,y" (quick search: a place, a boss, a key spot): the map opens centred there
  if (q && q.startsWith("lieu=")) { const [x, y] = q.slice(5).split(",").map(Number); state.centre = { x, y }; }
  return mapPage(main, store.db.maps[key] ? key : "customs", state, false, q && q.startsWith("quete=") ? q.slice(6) : null);
}

// the quests whose points the map shows: mine; against players, with none taken yet, those I can take, so it is never empty
function helpQuests(key, here) {
  const db = store.db, mode = store.settings.mode;
  if (here.length || mode === "pve") return here;
  const st = store.st();
  return Object.keys(db.quests).filter((id) => db.quests[id].maps.includes(key) && inMode(db.quests[id], mode) && questStatus(db, st, id, mode) === "disponible");
}

function mapPage(main, key, state, raid, focusQuest) {
  const db = store.db, map = db.maps[key];
  let viewer = null, dead = false, data = null;
  const layout = main.createDiv({ cls: "b-mapview" + (store.settings.panel ? "" : " folded") });
  const stage = layout.createDiv({ cls: "b-stage" });
  const tools = stage.createDiv({ cls: "b-maptools" });
  const host = stage.createDiv({ cls: "b-maphost" });
  const panel = layout.createDiv({ cls: "b-panel" });
  const fold = stage.createEl("button", { cls: "b-fold", text: store.settings.panel ? "›" : "‹", title: "Replier / déplier le panneau" });
  fold.onclick = () => {
    const open = !layout.classList.toggle("folded");
    fold.setText(open ? "›" : "‹");
    store.settings.panel = open;
    store.save("reglages", store.settings).catch(() => {});
    setTimeout(() => viewer && viewer.resize(), 50);
  };

  // map choice
  const pick = tools.createEl("select", { cls: "b-mapsel" });
  const active = store.activeQuests();
  const counts = {};
  for (const id of active) for (const k of db.quests[id].maps) counts[k] = (counts[k] || 0) + 1;
  for (const [k, m] of Object.entries(db.maps)) pick.createEl("option", { value: k, text: m.n + (counts[k] ? ` — ${counts[k]} quête${counts[k] > 1 ? "s" : ""}` : "") });
  pick.value = key;
  pick.onchange = () => {
    // the page is built for one map: a settings change alone only refreshes its panel, so redraw it whole
    if (raid) store.setSetting("map", pick.value).then(() => window.dispatchEvent(new HashChangeEvent("hashchange")));
    else location.hash = "#/carte/" + pick.value;
  };

  let here = active.filter((id) => db.quests[id].maps.includes(key));
  let hereNames = new Set(helpQuests(key, here).map((id) => db.quests[id].n));
  const byName = questByName();
  state.mapKey = key;
  state.onlyMine = state.onlyMine ?? true;
  if (new URLSearchParams(location.search).get("itineraire")) state.route = true; // for checks
  const filter = (m) => {
    if (m.k !== "quest" || (focusQuest && m.q === db.quests[focusQuest]?.n) || m.q === state.focusQuest) return true;
    const ticked = (planOf(key).quests || []).concat(squadQuests(key));
    if (ticked.length) return ticked.some((id) => db.quests[id] && db.quests[id].n === m.q); // the raid's quests only
    return !state.onlyMine || hereNames.has(m.q);
  };
  const pins = () => (store.pins[key] || []).map((p, i) => ({ ...p, k: "pin", t: (p.ic || "📍") + " " + (p.t || "Épingle"), pin: i }));

  const showPanel = (selected) => drawPanel(panel, key, raid, here, selected, byName, data, () => viewer, state);
  showPanel(null);

  // every map gets the same map view (plan + RE3MR picture when there is one); the 3D plan is the alternative
  const cal = store.re3mr[key] || null;
  const use2d = (new URLSearchParams(location.search).get("vue") || store.settings.view) !== "3d"; // ?vue= overrides, for checks
  const views = tools.createDiv({ cls: "b-views" });
  for (const [v, label] of [["2d", "Carte"], ["3d", "3D"]]) {
    const b = views.createEl("button", { text: label, cls: (v === "2d") === use2d ? "on" : "" });
    // a settings change only repaints the panel: a new view needs the map page drawn again
    b.onclick = () => store.setSetting("view", v).then(() => window.dispatchEvent(new HashChangeEvent("hashchange")));
  }
  if (cal && use2d) { // a detailed render as background (RE3MR's art, or the map's own render): the plan is the alternative
    const on = store.settings.fond === "re3mr" || (cal.lettered === false && store.settings.fond !== "plan");
    const b = views.createEl("button", { text: "Fond détaillé", cls: on ? "on" : "" });
    b.title = cal.lettered === false ? "Rendu détaillé de la carte (sinon : plan tracé)" : "Remplacer le plan par le rendu de RE3MR (rez-de-chaussée)";
    b.onclick = () => store.setSetting("fond", on ? "plan" : "re3mr").then(() => window.dispatchEvent(new HashChangeEvent("hashchange")));
  }

  (async () => {
    data = await store.markers(key);
    const svg = await okOrThrow(await fetch(res(data.image), { cache: "no-cache" })).text(); // revalidated: a recoloured plan shows at once
    if (dead) return;
    const side = raidOn(key) ? store.raid.side : null;
    const kinds = side === "Scav" ? DEFAULT_KINDS.filter((k) => k !== "ex_pmc").concat(["ex_scav"]) : DEFAULT_KINDS;
    const o = {
      res, key, kinds, fond: store.settings.fond, bw: store.settings.mode === "pvp",
      filter, exag: store.settings.exag,
      focus: focusQuest ? db.quests[focusQuest]?.n : null,
      onPick: (m) => showPanel(m),
      onAddPin: (p) => pinForm(stage, async (t, ic) => {
        (store.pins[key] = store.pins[key] || []).push({ x: p.x, y: p.y, h: p.h, t, ic });
        await store.save("epingles", store.pins);
        viewer.setExtra(extra());
      }),
    };
    viewer = use2d ? new Map2D(host, data, svg, cal, o) : new (await load3d())(host, data, svg, o);
    if (dead) return;
    // story objectives still to do that have a spot on this map (one marker per spot, its objectives listed)
    const story = () => {
      const by = {};
      for (const ch of (store.story || {}).chapitres || []) {
        const me = store.chapter(ch.id);
        if (me.st !== "en cours") continue; // only the chapters I am playing: the others would crowd the map
        ch.objs.forEach((o, i) => {
          if (!o.pos || o.pos.map !== key || (me.done || []).includes(i)) return;
          const k = o.pos.x.toFixed(4) + "," + o.pos.y.toFixed(4);
          const s = (by[k] = by[k] || { x: o.pos.x, y: o.pos.y, h: null, k: "story", near: o.pos.near, objs: [], refs: [], fixed: o.pos.fixed });
          s.objs.push(`${ch.fr || ch.en} : ${wfr(o.t)}`); s.refs.push(ch.id + "|" + i);
        });
      }
      return Object.values(by).map((s) => ({ ...s, t: `📖 ${s.near} — ${s.objs.join(" · ")}` }));
    };
    const extra = () => pins().concat(story(), gpsOf(key).me ? [gpsOf(key).me] : []);
    state.repaint = () => viewer && viewer.setExtra(extra());
    drawTools(tools, viewer, data, state);
    await viewer.init();
    if (dead) { viewer.dispose(); return; } // left the page while the map was building: no timer, no drawing on it
    viewer.setExtra(extra());
    if (focusQuest && db.quests[focusQuest]) viewer.focusOn((m) => m.k === "quest" && m.q === db.quests[focusQuest].n); // from a quest page
    if (state.centre && viewer.centerAt) { viewer.centerAt(state.centre.x, state.centre.y); state.centre = null; }
    showPanel(null);
    if (planOf(key).set) state.route = true; // a plan made before the raid shows itself
    if (state.route) { drawRoute(viewer, data, key, state); tools.querySelector(".b-route-btn")?.classList.add("on"); }
  })().catch((e) => {
    console.error(e);
    host.createDiv({ cls: "b-empty", text: "Carte indisponible : " + e.message });
  });

  return {
    cleanup: () => { dead = true; viewer && viewer.dispose(); },
    // statuses changed while playing: repaint the panel and the quest markers, keep the camera
    // a finished quest leaves the route at once
    refresh: () => {
      // a quest taken or finished, or the other mode: the page's quest lists follow, the camera stays
      here = store.activeQuests().filter((id) => db.quests[id].maps.includes(key));
      hereNames = new Set(helpQuests(key, here).map((id) => db.quests[id].n));
      showPanel(null);
      viewer && viewer.refilter();
      if (viewer && data && state.route) { drawRoute(viewer, data, key, state); tools.querySelector(".b-route-btn")?.classList.add("on"); }
    },
  };
}

function drawTools(tools, viewer, data, state) {
  const row1 = tools.createDiv({ cls: "b-tools-row" });
  if (viewer.floors.length > 1) {
    const fl = row1.createDiv({ cls: "b-floors" });
    const btns = [];
    // short labels keep the toolbar on one line in half-screen; the full name is in the tooltip
    const short = (l) => ({ "Rez-de-chaussée": "RDC", "Sous-sol": "Sous-sol" }[l] || l.replace(/ étage$/, ""));
    for (const [label, i] of [["Tous", -1], ...viewer.floors.map((f, i) => [floorLabel(f.name), i])]) {
      const b = fl.createEl("button", { text: short(label), cls: i === -1 ? "on" : "", attr: { title: label } });
      btns.push(b);
      b.onclick = () => { btns.forEach((x) => x.removeClass("on")); b.addClass("on"); viewer.setFloor(i); };
    }
  }
  if (viewer && !(viewer instanceof Map2D)) { // height only means something on the 3D plan
    if (viewer.floors && viewer.floors.length > 1) {
      const ex3 = row1.createEl("button", { text: "Étages éclatés", cls: viewer.explode ? "on" : "", attr: { title: "Écarter les étages les uns des autres" } });
      ex3.onclick = () => { viewer.setExplode(!viewer.explode); ex3.classList.toggle("on", viewer.explode); };
    }
    row1.createEl("button", { text: "Vue de dessus", attr: { title: "Regarder la carte d'en haut, nord en haut" } }).onclick = () => viewer.topView();
    const h = row1.createDiv({ cls: "b-exag" });
    h.createSpan({ text: "Hauteur" });
    const ex = h.createEl("input", { type: "range", attr: { min: 1, max: 12, step: 1 } });
    ex.value = String(viewer.exag);
    ex.oninput = () => viewer.setExag(Number(ex.value));
    ex.onchange = () => store.setSetting("exag", Number(ex.value));
  }
  const reset = row1.createEl("button", { text: "Recentrer" });
  reset.onclick = () => viewer.resetView();
  // the map alone on the screen (second screen during a raid); Échap leaves, as the browser does
  const full = row1.createEl("button", { text: "⛶", attr: { title: "Carte en plein écran (F)", "aria-label": "Carte en plein écran" } });
  const stageEl = tools.parentElement;
  full.onclick = () => (document.fullscreenElement ? document.exitFullscreen() : stageEl.requestFullscreen()).catch(() => {});
  stageEl.addEventListener("keydown", (e) => { if ((e.key === "f" || e.key === "F") && !e.target.closest("input,select,textarea")) full.onclick(); });
  stageEl.addEventListener("fullscreenchange", () => setTimeout(() => viewer && viewer.resize && viewer.resize(), 60));
  // find a place, an extract, a boss or a lock on this map: Enter centres the map on it and shows its card
  const find = row1.createEl("input", { type: "search", cls: "b-mapfind", placeholder: "Chercher ici…", attr: { "aria-label": "Chercher un lieu, une sortie, un boss sur cette carte", list: "mf-" + state.mapKey } });
  const dl = row1.createEl("datalist", { attr: { id: "mf-" + state.mapKey } });
  const norm2 = (t) => (t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const spots = [...(data.labels || []).map((l) => ({ t: l.t, x: l.x, y: l.y, m: null })),
    ...data.markers.filter((m) => ["ex_pmc", "ex_shared", "ex_scav", "transit", "boss", "key"].includes(m.k)).map((m) => ({ t: (m.k === "key" ? "Serrure : " : "") + (EXITS.includes(m.k) ? exName(m) : m.t.replace(/^🔑 /, "")), x: m.x, y: m.y, m }))];
  for (const t of [...new Set(spots.map((p) => p.t))].sort((a, b) => a.localeCompare(b, "fr"))) dl.createEl("option", { value: t });
  find.onkeydown = (e) => {
    if (e.key !== "Enter") return;
    const q = norm2(find.value), hit = spots.find((p) => norm2(p.t) === q) || spots.find((p) => norm2(p.t).includes(q));
    if (!hit || !viewer.centerAt) return;
    viewer.centerAt(hit.x, hit.y);
    if (hit.m && viewer.opts && viewer.opts.onPick) viewer.opts.onPick(hit.m); // its card, as a click would
    if (viewer.focusOn && hit.m) viewer.focusOn((m) => m === hit.m);
  };
  const mine = row1.createEl("label", { cls: "b-check" });
  const c = mine.createEl("input", { type: "checkbox" });
  c.checked = state.onlyMine;
  mine.appendText(" mes quêtes");
  mine.title = "Ne montrer que les objectifs de mes quêtes en cours";
  c.onchange = () => { state.onlyMine = c.checked; viewer.refilter(); };
  const route = row1.createEl("button", { text: "Itinéraire", cls: "b-route-btn" + (state.route ? " on" : "") });
  route.title = "Ta position (ou une apparition) → les quêtes cochées et tes points → ton extraction (ou la plus proche). Se prépare dans le panneau.";
  route.onclick = () => {
    state.route = !state.route;
    route.classList.toggle("on", state.route);
    if (state.route) route.dispatchEvent(new CustomEvent("tk-route", { bubbles: true }));
    else viewer.drawRoute(null);
  };
  tools.addEventListener("tk-route", () => drawRoute(viewer, data, state.mapKey, state));
  // layers: a drop-down, so the map stays clear
  const layersBtn = row1.createEl("button", { text: "Calques ▾" });
  const kinds = tools.createDiv({ cls: "b-kinds b-layers" });
  kinds.style.display = "none";
  layersBtn.onclick = () => { const open = kinds.style.display === "none"; kinds.style.display = open ? "" : "none"; layersBtn.classList.toggle("on", open); };
  const count = {};
  for (const m of data.markers) count[m.k] = (count[m.k] || 0) + 1;
  for (const [k, d] of Object.entries(KINDS)) {
    if (!count[k] && k !== "pin" && k !== "story") continue;
    const b = kinds.createEl("button", { cls: "b-kind" + (viewer.kinds.has(k) ? " on" : "") });
    b.createSpan({ cls: "b-dot", attr: { style: `background:${d.color}` } });
    b.appendText(`${d.label}${count[k] ? ` ${count[k]}` : ""}`);
    b.onclick = () => { const on = !viewer.kinds.has(k); viewer.toggleKind(k, on); b.classList.toggle("on", on); legend(); };
  }
  // legend of the shown marker kinds, bottom left
  const leg = tools.parentElement.createDiv({ cls: "m2-legend" }); // tools sits in the map stage
  const legend = () => {
    leg.empty();
    for (const [k, d] of Object.entries(KINDS)) {
      if (!viewer.kinds.has(k) || (!count[k] && k !== "player" && k !== "story")) continue;
      const r = leg.createEl("button", { cls: "m2-leg-i", attr: { title: "Masquer : " + d.label } });
      r.createSpan({ cls: "b-dot", attr: { style: `background:${d.color}` } });
      r.appendText(d.label);
      // a click on a line hides that kind (Calques shows it again)
      r.onclick = () => { viewer.toggleKind(k, false); kinds.querySelectorAll(".b-kind").forEach((b) => { if (b.textContent.startsWith(d.label)) b.classList.remove("on"); }); legend(); };
    }
  };
  legend();
}

// ---- raid plan, per mode and map: the quests ticked for this raid (none until I pick), my own points, my extract
const planKey = (key) => `${store.settings.mode}|${key}`;
const near = (a, b) => a && b && Math.abs(a.x - b.x) < 1e-4 && Math.abs(a.y - b.y) < 1e-4;
function planOf(key) {
  const p = ((store.settings.plans || {})[planKey(key)]) || {};
  const act = p.quests && new Set(store.activeQuests());
  return { quests: p.quests ? p.quests.filter((id) => act.has(id)) : null, points: [...(p.points || [])], ex: p.ex || null, set: !!p.set, squad: !!p.squad };
}
// QCM 29: with the shared plan on, my teammates' active quests on this map join the route
function squadQuests(key) {
  const db = store.db, mine = new Set(store.activeQuests());
  if (!planOf(key).squad) return [];
  const mates = (store.team || {})[store.settings.mode] || [];
  return [...new Set(mates.flatMap((m) => m.active || []))].filter((id) => db.quests[id] && db.quests[id].maps.includes(key) && !mine.has(id));
}
// The raid prepared on the Sortie page (map chosen, quests ticked, way out), gathered for the preparation window:
// what to take, what to keep if found in raid, the bosses, what is left to do on this map, the story placed on it
export async function raidBrief() {
  const db = store.db, key = store.settings.map, map = db.maps[key];
  if (!map) return null;
  const plan = planOf(key), ids = (plan.quests || []).filter((id) => db.quests[id]);
  const keys = [...new Set(ids.flatMap((id) => db.quests[id].keys || []))].filter((k) => db.items[k]);
  const bring = {}, quests = [];
  for (const id of ids) {
    const left = [];
    for (const o of db.quests[id].obj) {
      const here = !o.m.length || o.m.includes(key);
      if (here && ["plantItem", "mark", "plantQuestItem", "useItem"].includes(o.k) && o.i.length) bring[o.i[0]] = (bring[o.i[0]] || 0) + (o.n || 1);
      const pr = store.objective(o.id) || [];
      if (here && !o.o && !pr[0]) left.push(o.t + (o.n > 1 && pr[1] ? ` (${pr[1]}/${o.n})` : ""));
    }
    quests.push({ id, n: db.quests[id].n, left });
  }
  const need = itemsToFind(db, ids.length ? ids : store.activeQuests(), (i) => store.objective(i));
  const fir = Object.entries(need).filter(([, e]) => e.fir).sort((a, b) => b[1].need - a[1].need); // all of them: the preparation window sorts them by map
  let bosses = [];
  try {
    const data = await store.markers(key);
    bosses = bossChances(data);
    plan.ex = freshExit(data, plan.ex);
  } catch (e) { /* markers unreadable: no boss list */ }
  const story = [];
  for (const ch of (store.story || {}).chapitres || []) {
    const me = store.chapter(ch.id);
    if (me.st !== "en cours") continue;
    ch.objs.forEach((o, i) => { if (o.pos && o.pos.map === key && !(me.done || []).includes(i)) story.push({ ch: ch.fr || ch.en, t: wfr(o.t), near: o.pos.near }); });
  }
  return { key, name: map.n, ids, quests, keys, bring: Object.entries(bring), fir, bosses, story,
    exit: plan.ex ? { name: exName(plan.ex), free: exFree(plan.ex), cond: exCond(plan.ex), ...exitNeeds(plan.ex) } : null };
}

// one click from a quest (its page, the dashboard): this map becomes the raid's, the quest is ticked in its plan
export async function prepareRaid(key, qid) {
  const plan = planOf(key), l = new Set(plan.quests || []);
  if (qid) l.add(qid);
  await store.setSetting("plans", { ...(store.settings.plans || {}), [planKey(key)]: { ...plan, quests: [...l], set: true } });
  await store.setSetting("map", key);
  location.hash = "#/sortie";
}
async function savePlan(key, plan) {
  await store.setSetting("plans", { ...(store.settings.plans || {}), [planKey(key)]: { ...plan, set: true } });
}
const stopOf = (m) => ({ x: m.x, y: m.y, h: m.h, k: m.k, t: m.t, q: m.q });
const EXITS = ["ex_pmc", "ex_shared", "ex_scav", "transit"]; // a transit can end the route too (Factory → The Lab)

// the raid on this map: where I said I am ("Je suis ici", or the last stop ticked) and stops done; out of raid, the plan's own
const gps = {};
const raidOn = (key) => store.raid.state === "raid" && store.raid.map === key;
function gpsOf(key) {
  const id = `${store.settings.mode}|${key}|${raidOn(key) ? store.raid.start : "plan"}`;
  return (gps[id] = gps[id] || { reached: new Set(), me: null });
}
// a saved way out keeps the text it had that day: the map's own marker knows today's condition
const freshExit = (data, ex) => (ex && data.markers.find((m) => m.k === ex.k && m.x === ex.x && m.y === ex.y)) || ex;
const exFree = (m) => m.k === "transit" || exitParts(m.t).free;
const exName = (m) => exitParts(m.t).name;
// what an exit (or a transit) asks you to bring: items to hand over or fire, or a note (money, a scav to coop with)
export function exitNeeds(ex) {
  const db = store.db, items = [], notes = [];
  if (!ex || !EXITS.includes(ex.k)) return { items, notes };
  const findItem = (name) => Object.keys(db.items).find((k) => db.items[k].n === name || db.items[k].en === name);
  const c = exCond(ex), give = /donner (\d+)× (.+)$/.exec(c);
  if (give) { const id = findItem(give[2]); if (id) items.push([id, Number(give[1])]); else notes.push(`Sortie : ${c}`); }
  else if (/payant/.test(c)) notes.push(`Sortie ${exName(ex)} : ${c.replace("payant", "payer")} sur toi`);
  else if (/fusée/.test(c)) {
    const fl = Object.keys(db.items).find((k) => /green/i.test(db.items[k].en || "") && /flare/i.test(db.items[k].en || ""));
    if (fl) items.push([fl, 1]); else notes.push(`Sortie ${exName(ex)} : fusée de détresse verte`);
  } else if (/coop/.test(c)) notes.push(`Sortie ${exName(ex)} : à faire avec un scav (coop)`);
  else if (c) notes.push(`Sortie ${exName(ex)} : ${c}`);
  if (ex.k === "transit" && /labo/i.test(ex.t)) items.push(["5c94bbff86f7747ee735c08f", 1]); // Labs access keycard
  return { items, notes };
}
const exCond = (m) => (exFree(m) ? "" : exitParts(m.t).cond);
// the floor a point is on: the narrowest height range of the map's floors that holds it ("" on the ground floor)
function floorOf(data, m) {
  if (m.h == null || !(data.floors || []).length || data.floors.length < 2) return "";
  const hit = data.floors.filter((f) => f.h && m.h >= f.h[0] && m.h < f.h[1]).sort((a, b) => (a.h[1] - a.h[0]) - (b.h[1] - b.h[0]))[0];
  return hit && !/rez-de-chauss|ground/i.test(hit.name) ? floorLabel(hit.name) : "";
}
// dangers met at a stop: bosses that can spawn within 60 m (best chance per boss), keys its quest asks for
function stopAlerts(data, m, aspect) {
  const out = [];
  if (data.frac_per_m) {
    const best = {};
    for (const b of data.markers.filter((x) => x.k === "boss")) {
      if (Math.hypot(b.x - m.x, (b.y - m.y) * aspect) / data.frac_per_m > 60) continue;
      const pc = Number((/(\d+)\s*%/.exec(b.t) || [])[1] || 0);
      best[b.n || b.t] = Math.max(best[b.n || b.t] || 0, pc);
    }
    for (const [n, pc] of Object.entries(best)) out.push({ cls: "b-alert", text: `⚠ ${n}${pc ? " " + pc + " %" : ""}`, title: "Zone d'apparition de boss à moins de 60 m" });
  }
  const q = m.k === "quest" ? store.db.quests[questByName()[m.q]] : null;
  if (q && (q.keys || []).length)
    out.push({ cls: "b-alert key", text: "🔑", title: "Clé demandée par la quête : " + q.keys.map((k) => store.db.items[k]?.n || k).join(", ") });
  return out;
}
const stopKey = (m) => (m.q || m.t) + "|" + Math.round(m.x * 200) + "|" + Math.round(m.y * 200);

// start (my position, else the spawn nearest the first stop) → planned stops, nearest first → my extract (else the nearest PMC one)
function planPath(data, key, state) {
  const db = store.db, plan = planOf(key);
  const mine = store.activeQuests().filter((id) => db.quests[id].maps.includes(key)), squad = squadQuests(key);
  const here = mine.concat(squad);
  const names = new Set(mine.filter((id) => (plan.quests || []).includes(id)).concat(squad).map((id) => db.quests[id].n));
  const byName = questByName(), theirs = new Set(squad.map((id) => db.quests[id].n));
  // an objective TarkovTracker has as done is no stop (the marker's text is "<quest> : <objective>");
  // a teammate's quest I do not have: my own progress says nothing about theirs
  const done = (m) => {
    if (theirs.has(m.q)) return false;
    const q = db.quests[byName[m.q]], txt = m.t.split(" : ").slice(1).join(" : ");
    const o = q && q.obj.find((x) => x.t === txt);
    return !!(o && (store.objective(o.id) || [])[0]);
  };
  const seen = new Set(), stops = [];
  const g = gpsOf(key);
  for (const m of data.markers.filter((m) => m.k === "quest" && names.has(m.q) && !done(m)).concat(plan.points)) {
    if (g.reached.has(stopKey(m))) continue;
    const k = (m.q || m.t) + "|" + Math.round(m.x * 200) + "|" + Math.round(m.y * 200);
    if (!seen.has(k)) { seen.add(k); stops.push(m); }
  }
  // in a raid: where I said I am; else the spawn nearest the first stop
  const me = g.me;
  if (!stops.length && !plan.ex && !me) return []; // with my position and nothing planned: the way to the nearest exit
  const d2 = (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
  const first = stops[0] || plan.ex || me;
  let cur = me || data.markers.filter((m) => m.k === "spawn").sort((a, b) => d2(a, first) - d2(b, first))[0] || first;
  // an objective with several possible places ("n'importe laquelle des caisses") needs only as many visits as it has
  // objectives of that text: the nearest ones, the others are dropped
  const need = {};
  for (const id of here) for (const o of db.quests[id].obj) { const g = db.quests[id].n + " : " + o.t; need[g] = (need[g] || 0) + 1; }
  const got = {};
  const path = [cur];
  let left = [...stops];
  while (left.length) {
    left.sort((a, b) => d2(a, cur) - d2(b, cur));
    cur = left.shift();
    path.push(cur);
    if (cur.k === "quest" && need[cur.t] && (got[cur.t] = (got[cur.t] || 0) + 1) >= need[cur.t]) left = left.filter((m) => m.t !== cur.t);
  }
  // my chosen way out, else the nearest PMC one.
  // Without a choice, an extract with a condition (item, fee, flare, co-op) is only taken when no free one is left
  const pool = data.markers.filter((m) => m.k === "ex_pmc" || m.k === "ex_shared");
  const free = pool.filter(exFree);
  const bosses = data.markers.filter((m) => m.k === "boss"), aspect = state.aspect || 1;
  const nearBoss = (m) => data.frac_per_m && bosses.some((b) => Math.hypot(b.x - m.x, (b.y - m.y) * aspect) / data.frac_per_m < 60);
  const cost = (m) => d2(m, cur) * (nearBoss(m) ? 9 : 1); // 3× the distance: a quiet exit a bit further wins
  const ex = freshExit(data, plan.ex) || (free.length ? free : pool).sort((a, b) => cost(a) - cost(b))[0];
  if (ex && ex !== path[path.length - 1]) path.push(ex);
  return path;
}

function drawRoute(viewer, data, key, state) {
  state.aspect = viewer.iw ? viewer.ih / viewer.iw : 1;
  const path = planPath(data, key, state);
  viewer.drawRoute(path.length > 1 ? path : null);
  stepsBox(viewer, path, data, state);
}

// metres between two map points, and a rough compass word (north is up on every plan)
// a wiki container name ("Sport bag", "Safes") → the map data's container (db.loot), aliases for the names that differ
export function lootOf(name) {
  const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const ALIAS = { "sport-bag": "duffle-bag", "weapon-crate": "weapon-box", "medbag-smu06": "medbag", "pc": "pc-block", "dead-pmc": "pmc-body" };
  const k = slug(name), k1 = k.replace(/s$/, ""), loot = store.db.loot || {};
  return loot[ALIAS[k] || k] || loot[ALIAS[k1] || k1];
}

function legOf(data, a, b, aspect) {
  if (!data.frac_per_m) return null;
  const dx = b.x - a.x, dy = (b.y - a.y) * aspect;
  const dirs = ["à l'est", "au sud-est", "au sud", "au sud-ouest", "à l'ouest", "au nord-ouest", "au nord", "au nord-est"];
  return { m: Math.round(Math.hypot(dx, dy) / data.frac_per_m), dir: dirs[(Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) + 8) % 8], ang: Math.atan2(dy, dx) };
}
// a straight leg that passes within 60 m of a boss spawn
function legBoss(data, a, b, aspect) {
  if (!data.frac_per_m) return null;
  for (const z of data.markers.filter((m) => m.k === "boss")) {
    const vx = b.x - a.x, vy = (b.y - a.y) * aspect, wx = z.x - a.x, wy = (z.y - a.y) * aspect;
    const t = Math.max(0, Math.min(1, (wx * vx + wy * vy) / (vx * vx + vy * vy || 1)));
    if (Math.hypot(wx - t * vx, wy - t * vy) / data.frac_per_m < 60) return z.n || z.t;
  }
  return null;
}

// QCM 3: on the half-screen layout (panel below the map), the numbered steps also sit beside the map
function stepsBox(viewer, path, data, state) {
  const stage = viewer.host && viewer.host.closest(".b-stage");
  if (!stage) return;
  let box = stage.querySelector(".m2-steps");
  if (path.length < 2) { box && box.remove(); return; }
  box = box || stage.createDiv({ cls: "m2-steps" });
  box.empty();
  // below the tool bar, whatever its number of rows (it wraps on a narrow window)
  const tb = stage.querySelector(".b-maptools");
  if (tb) box.style.top = tb.offsetTop + tb.offsetHeight + 6 + "px";
  // QCM 6: from where I am, the next stop with its distance and rough direction
  if (data && state && path[0].k === "player") {
    const n = path[1], leg = legOf(data, path[0], n, state.aspect || 1);
    const t = EXITS.includes(n.k) ? "Sortie : " + exName(n) : n.k === "quest" ? (n.t.split(" : ").slice(1).join(" : ") || n.t) : n.t;
    const nx = box.createDiv({ cls: "m2-next" });
    nx.createSpan({ cls: "m2-next-k", text: "Prochaine" });
    nx.appendText(` ${t}${leg ? ` — ${leg.m} m ${leg.dir}` : ""}`);
  }
  const ol = box.createEl("ol");
  path.forEach((m, i) => {
    if (i === 0) return;
    const t = EXITS.includes(m.k) ? "Sortie : " + exName(m) : m.k === "quest" ? `${m.q} — ${(m.t.split(" : ").slice(1).join(" : ") || m.t)}` : m.t;
    const li = ol.createEl("li", { text: t, attr: { value: String(i + 1), title: t } });
    const boss = data && legBoss(data, path[i - 1], m, (state && state.aspect) || 1);
    if (boss) li.createSpan({ cls: "b-tag b-alert", text: "⚠ " + boss, attr: { title: "Le trajet passe à moins de 60 m d'une apparition de boss" } });
  });
}

// everything this plan needs in the bag: items of the ticked quests here, their keys, what the way out asks
function packList(parent, key, path) {
  const db = store.db, plan = planOf(key), items = {}, notes = [];
  const add = (id, n, why) => { if (!db.items[id]) return; (items[id] = items[id] || { n: 0, why: new Set() }).n += n; items[id].why.add(why); };
  for (const id of plan.quests || []) {
    const q = db.quests[id];
    if (!q || !q.maps.includes(key)) continue;
    for (const o of q.obj) {
      if (!["plantItem", "mark", "plantQuestItem", "useItem"].includes(o.k) || !o.i.length || (o.m.length && !o.m.includes(key))) continue;
      const done = store.objective(o.id);
      if (done && done[0]) continue;
      add(o.i[0], (o.n || 1) - ((done && done[1]) || 0), q.n);
    }
    for (const k of q.keys || []) if (!items[k]) add(k, 1, q.n);
  }
  const ex = path[path.length - 1];
  const xn = exitNeeds(ex);
  xn.items.forEach(([id, n]) => add(id, n, ex.k === "transit" ? "transit " + exName(ex) : "sortie " + exName(ex)));
  notes.push(...xn.notes);
  if (!Object.keys(items).length && !notes.length) return;
  const box = parent.createDiv({ cls: "b-pack" });
  box.createDiv({ cls: "b-pack-h", text: "Paquetage pour ce plan" });
  const c = box.createDiv({ cls: "b-chips" });
  for (const [id, it] of Object.entries(items)) {
    const ch = itemChip(c, id, it.n > 1 ? it.n : 0, { short: true });
    ch.title += "\nPour : " + [...it.why].join(", ");
  }
  notes.forEach((t) => box.createDiv({ cls: "b-muted", text: "⚠ " + t }));
}

function planActions(key, state, data, getViewer) {
  const redo = () => {
    state.route = true;
    document.querySelector(".b-route-btn")?.classList.add("on");
    const v = getViewer();
    if (v && data) drawRoute(v, data, key, state);
  };
  const edit = async (fn) => { const p = planOf(key); fn(p); await savePlan(key, p); redo(); };
  return {
    redo,
    has: (m) => planOf(key).points.some((p) => near(p, m)),
    isEx: (m) => near(planOf(key).ex, m),
    toggle: (m) => edit((p) => { const i = p.points.findIndex((x) => near(x, m)); if (i >= 0) p.points.splice(i, 1); else p.points.push(stopOf(m)); }),
    setEx: (m) => edit((p) => { p.ex = near(p.ex, m) ? null : stopOf(m); }),
    quest: (id, on) => edit((p) => { const l = new Set(p.quests || []); on ? l.add(id) : l.delete(id); p.quests = [...l]; }),
    all: (ids) => edit((p) => { p.quests = [...ids]; }),
    // in a raid: this point is where I am, the route starts again from it
    here: raidOn(key) && ((m) => { gpsOf(key).me = { ...stopOf(m), k: "player", t: "Ma position" }; state.route = true; state.repaint?.(); store.emit(); }),
    reset: async () => { await store.setSetting("plans", { ...(store.settings.plans || {}), [planKey(key)]: undefined }); redo(); },
  };
}

const exitName = (t) => t.replace(/ \(.*$/, "").replace(" ✓ toujours ouverte", "");
function drawPanel(panel, key, raid, here, selected, byName, data, getViewer, state) {
  const db = store.db, map = db.maps[key];
  panel.empty();
  const act = planActions(key, state, data, getViewer);
  // some maps have little public data (Terminal: the story's last map): say it rather than look broken
  if (data && data.markers && !data.markers.some((m) => EXITS.includes(m.k)))
    panel.createDiv({ cls: "b-warn", text: "Peu de données publiques pour cette carte : pas d'extraction connue (sur le Terminal, la sortie est l'objectif final du chapitre « Le Ticket », voir la page Histoire)." });
  // the picked point's card floats on the map, next to what was clicked: the panel may be folded or below the map
  {
    const stage = getViewer()?.host?.closest(".b-stage");
    stage?.querySelector(".b-selected")?.remove();
    if (selected) selectedCard(stage || panel, selected, byName, key, getViewer, act);
    const tb = stage && stage.querySelector(".b-maptools"), card = stage && stage.querySelector(".b-selected");
    if (tb && card) card.style.top = tb.offsetTop + tb.offsetHeight + 6 + "px"; // below the tool bar, as the steps
  }
  const r = store.raid;
  if (["raid", "fin"].includes(r.state) && r.map === key) raidCard(panel, r, key, here, data);
  title(panel, raid ? `Sortie · ${map.n}` : map.n, raid ? "Вылазка" : "Карта", "h2");
  if (!raid) {
    const a = panel.createEl("button", { cls: "b-btn", text: "Préparer une sortie ici" });
    a.onclick = () => { store.setSetting("map", key); location.hash = "#/sortie"; };
  } else if (r.state !== "raid") {
    // the app does not see the game: I say when the raid starts (clock, warnings, outcome, statistics)
    const go = panel.createDiv({ cls: "b-plan-act" });
    const start = (side) => () => { prepWindow(false); store.startRaid(side).catch(() => {}); };
    go.createEl("button", { cls: "b-btn b-btn-main", text: "Je pars en raid" }).onclick = start("PMC");
    go.createEl("button", { cls: "b-btn", text: "En Scav" }).onclick = start("Scav");
    go.createEl("button", { cls: "b-btn", text: "Fenêtre de préparation", attr: { title: "L'ouvrir sur le deuxième écran" } }).onclick = () => prepWindow(true);
  }
  // QCM 9: only the route and my quests open; the rest folded (its state remembered), a lighter panel
  const sec = (t, ru, open) => {
    if (open) { const d = panel.createEl("section", { cls: "b-sec" }); title(d, t, ru, "h3"); return d; }
    const id = "pli:" + t.replace(/\s*\(.*$/, "");
    const d = panel.createEl("details", { cls: "b-sec b-fold", attr: localStorage.getItem(id) === "1" ? { open: "" } : {} });
    title(d.createEl("summary"), t, ru, "h3");
    d.ontoggle = () => localStorage.setItem(id, d.open ? "1" : "0");
    return d;
  };
  // against players (PvP and season): how exposed each quest's points are, always open
  if (store.settings.mode !== "pve" && data) {
    const s = sec("Aide PvP", "Против ЧВК", true), ids = helpQuests(key, here), rows = pvpHelp(data, ids.map((id) => db.quests[id].n));
    s.createDiv({ cls: "b-muted", text: !rows.length ? "Aucun point de quête à montrer sur cette carte."
      : `${here.length ? "Tes quêtes en cours" : "Aucune quête en cours ici : voici celles à prendre"}. Du point le plus exposé au plus calme, selon la distance aux apparitions PMC (à vol d'oiseau).` });
    if (rows.length) seasonNote(s, "les sorties changent (UNTAR, solo, tardives) : vérifie-les en raid.");
    for (const r of rows) {
      const b = s.createEl("button", { cls: "b-pvp-r " + r.risk, attr: { title: "Voir ses points sur la carte" } });
      b.createSpan({ cls: "b-qname", text: r.q });
      b.createSpan({ cls: "b-muted", text: [`${r.n} point${r.n > 1 ? "s" : ""}`, r.spawn != null && `apparition à ${r.spawn} m`, r.exit && `sortie à ${r.exit.m} m : ${exitName(r.exit.t)}`].filter(Boolean).join(" · ") });
      b.onclick = () => {
        const v = getViewer();
        if (!v) return;
        state.focusQuest = r.q;
        v.refilter();
        v.focusOn((m) => m.k === "quest" && m.q === r.q);
        if (window.innerWidth <= 1400) document.querySelector(".b-stage")?.scrollIntoView({ behavior: "auto", block: "start" });
      };
    }
  }
  // the raid plan: ordered stops of the route (the map draws it along roads)
  {
    const s = sec("Itinéraire du raid", "Маршрут", true);
    const path = data ? planPath(data, key, state) : [];
    s.createDiv({ cls: "b-muted", text: "Coche « itinéraire » sur les quêtes de ce raid, clique un point de la carte puis « Ajouter à l'itinéraire », et choisis ta sortie (clic sur une extraction → « Sortir par ici »). Les objectifs déjà faits sont sautés." });
    // QCM 24: a suggestion only (nothing ticked for me): the quests with the most stops left here, then the most XP
    let sug = [];
    if (data) {
      const left = (id) => data.markers.filter((m) => m.k === "quest" && m.q === db.quests[id].n).length;
      sug = here.map((id) => [id, left(id), db.quests[id].xp || 0]).filter(([, n]) => n > 0)
        .sort((a, b) => b[1] - a[1] || b[2] - a[2]).slice(0, 3);
      if (sug.length) s.createDiv({ cls: "b-muted b-sug", text: "Suggestion : " + sug.map(([id, n]) => `${db.quests[id].n} (${n} point${n > 1 ? "s" : ""})`).join(" · ") });
    }
    const pickRow = s.createDiv({ cls: "b-plan-act" });
    // one click to take the suggestion (QCM 39: fewer clicks); still nothing ticked until I press it
    if (sug.length && !(planOf(key).quests || []).length)
      pickRow.createEl("button", { cls: "b-btn b-btn-main", text: `Prendre la suggestion (${sug.length})` }).onclick = () => act.all(sug.map(([id]) => id));
    pickRow.createEl("button", { cls: "b-btn", text: `Tout cocher (${here.length})` }).onclick = () => act.all(here);
    if ((planOf(key).quests || []).length) pickRow.createEl("button", { cls: "b-btn", text: "Tout décocher" }).onclick = () => act.all([]);
    if (path.length > 1) {
      const ol = s.createEl("ol", { cls: "b-plan" });
      const label = (m, i) => i === 0 ? (m.k === "player" ? "Départ : ma position" : "Départ : apparition la plus proche")
        : EXITS.includes(m.k) ? `Sortie : ${exName(m)}${exCond(m) ? " ⚠ " + exCond(m) : ""}` : m.k === "quest" ? `${m.q} — ${(m.t.split(" : ").slice(1).join(" : ") || m.t)}` : m.t;
      path.forEach((m, i) => {
        const li = ol.createEl("li", { text: label(m, i) });
        const fl = i > 0 ? floorOf(data, m) : "";
        if (fl) li.createSpan({ cls: "b-tag", text: fl });
        const v = getViewer(), aspect = v && v.iw ? v.ih / v.iw : 1;
        if (i > 0 && !EXITS.includes(m.k)) for (const a of stopAlerts(data, m, aspect)) li.createSpan({ cls: "b-tag " + a.cls, text: a.text, attr: { title: a.title } });
        if (i > 0 && !EXITS.includes(m.k)) {
          const ok = li.createEl("button", { cls: "b-x-small", text: "✓", attr: { title: "Fait : l'enlever du trajet de ce raid" } });
          ok.onclick = () => {
            gpsOf(key).reached.add(stopKey(m));
            if (act.here) return act.here(m); // done there: the way goes on from this stop
            act.redo(); drawPanel(panel, key, raid, here, null, byName, data, getViewer, state);
          };
        }
        if (i > 0 && m.k !== "quest" && !EXITS.includes(m.k) && act.has(m)) {
          const x = li.createEl("button", { cls: "b-x-small", text: "✕", attr: { title: "Retirer ce point" } });
          x.onclick = () => act.toggle(m);
        }
      });
      packList(s, key, path);
      const row = s.createDiv({ cls: "b-plan-act" });
      row.createEl("button", { cls: "b-btn", text: "Voir sur la carte" }).onclick = () => act.redo();
      if (planOf(key).set) row.createEl("button", { cls: "b-btn", text: "Réinitialiser" }).onclick = () => act.reset();
      const nDone = gpsOf(key).reached.size;
      if (nDone) row.createEl("button", { cls: "b-btn", text: `Remettre les ${nDone} étape(s) faite(s)` }).onclick = () => { gpsOf(key).reached.clear(); act.redo(); drawPanel(panel, key, raid, here, null, byName, data, getViewer, state); };
    } else if (data) s.createDiv({ cls: "b-muted", text: "Aucune étape : coche une quête ou ajoute un point." });
    if (raidOn(key) && !gpsOf(key).me)
      s.createDiv({ cls: "b-warn", text: "Pour partir de ta vraie position : clique un point de la carte près de toi (apparition, extraction, objectif, épingle) puis « Je suis ici ». Ensuite, ✓ sur chaque étape faite recalcule le trajet." });
  }
  // quests here
  const qs = sec(`Mes quêtes ici (${here.length})`, "Задания", true);
  const pre = []; // before a raid, what to take and bring comes above the long quest list
  if (!here.length) qs.createDiv({ cls: "b-muted", text: "Aucune quête en cours sur cette carte." });
  const plan = planOf(key);
  for (const id of here) {
    const card = questMini(qs, id, key);
    // keep it in this raid's route, or leave it for another raid
    const pick = card.querySelector(".b-qmini-h").createEl("label", { cls: "b-check b-plan-q", attr: { title: "Inclure cette quête dans l'itinéraire de ce raid" } });
    const cb = pick.createEl("input", { type: "checkbox" });
    cb.checked = (plan.quests || []).includes(id);
    pick.appendText(" itinéraire");
    cb.onchange = () => act.quest(id, cb.checked);
    if (plan.quests && plan.quests.length && !cb.checked) card.classList.add("b-unplanned");
    const loc = card.querySelector(".b-qmini-h").createEl("button", { cls: "b-loc", text: "Localiser" });
    loc.title = "Centrer la carte sur les objectifs de cette quête";
    loc.onclick = () => {
      const v = getViewer();
      if (!v) return;
      const name = db.quests[id].n;
      state.focusQuest = name;
      v.refilter && v.refilter();
      const ok = v.focusOn((m) => m.k === "quest" && m.q === name);
      if (ok === false) loc.textContent = "Pas de point sur la carte";
      if (window.innerWidth <= 1400) document.querySelector(".b-stage")?.scrollIntoView({ behavior: "auto", block: "start" });
    };
  }
  // story chapters in progress: their objectives that name this map (ticked on the Histoire page)
  {
    const todo = [];
    for (const ch of (store.story || {}).chapitres || []) {
      const mine = store.chapter(ch.id);
      if (mine.st !== "en cours") continue;
      ch.objs.forEach((o, i) => { if ((o.maps.includes(key) || (o.pos && o.pos.map === key)) && !mine.done.includes(i)) todo.push([ch, o]); });
    }
    if (todo.length) {
      const sh = sec(`Histoire ici (${todo.length})`, "Сюжет");
      const ul = sh.createEl("ul", { cls: "b-objs" });
      for (const [ch, o] of todo.slice(0, 10)) {
        const li = ul.createEl("li", { cls: o.opt ? "opt" : "" });
        li.createSpan({ cls: "b-tag", text: ch.fr || wfr(ch.en) });
        li.appendText(" " + wfr(o.t));
        if (o.pos && o.pos.map === key) {
          // placed by the place it names (the wiki has no coordinates): approximate, hence "près de"
          const stop = { x: o.pos.x, y: o.pos.y, k: "story", t: `Histoire : ${wfr(o.t)} (≈ près de ${o.pos.near})` };
          const b = li.createEl("button", { cls: "b-x-small", text: act.has(stop) ? "✓ itinéraire" : "＋ itinéraire", attr: { title: `Position approximative : près de ${o.pos.near}` } });
          b.onclick = () => act.toggle(stop);
        }
      }
      link(sh, "/histoire", "Cocher mon avancement →");
    }
  }
  // quests a trader offers for this map that I have not taken yet: take them before leaving
  if (store.raid.state !== "raid") {
    const st = store.st(), mode = store.settings.mode;
    const offer = Object.keys(db.quests).filter((id) => db.quests[id].maps.includes(key) && questStatus(db, st, id, mode) === "disponible");
    if (offer.length) {
      const s0 = sec(`À prendre avant de partir (${offer.length})`, "Взять");
      pre.push(s0);
      for (const id of offer.sort((a, b) => db.quests[a].lvl - db.quests[b].lvl).slice(0, 12)) {
        const row = s0.createDiv({ cls: "b-offer" });
        trader(row, db.quests[id].tr);
        link(row, "/quete/" + id, db.quests[id].n);
        statusButton(row, id, "en cours", "Prise");
        if (db.quests[id].kappa) row.createSpan({ cls: "b-tag kappa", text: "Kappa" });
      }
    }
  }
  // bosses of this map, with their spawn chance
  if (data && data.markers) {
    const best = bossChances(data);
    if (best.length) {
      const s1 = sec("Boss", "Боссы");
      const c = s1.createDiv({ cls: "b-chips" });
      for (const [n, pct] of best) c.createSpan({ cls: "b-chip b-boss", text: `${n} · ${pct} %` });
    }
  }
  // items to bring back for every active quest
  const need = itemsToFind(db, store.activeQuests(), (i) => store.objective(i));
  const ids = Object.keys(need).sort((a, b) => need[b].fir - need[a].fir || need[b].need - need[a].need);
  const raidHere = store.raid.state === "raid" && store.raid.map === key;
  if (ids.length) {
    const s = sec(raidHere ? "À garder si tu les trouves (FIR d'abord)" : "À ramasser", "Добыча", raidHere);
    const g = s.createDiv({ cls: "b-loot" });
    for (const id of ids) {
      const e = need[id], it = db.items[id] || {};
      const t = g.createEl("a", { cls: "b-loot-i" + (e.fir ? " fir" : ""), href: "#/objet/" + id });
      img(t, it.img, "md" + ibg(it));
      t.createDiv({ cls: "b-loot-n", text: "×" + e.need });
      t.createDiv({ cls: "b-loot-s", text: it.s || it.n });
      t.title = `${it.n}${e.fir ? " — trouvé en raid" : ""}\n${e.quests.join(", ")}`;
    }
    // which containers to search here: the ones that hold the most of these items (their wiki pages), weighted by
    // how many this map has. Read when the list is shown (the server caches each page), not on every redraw.
    const hint = s.createDiv({ cls: "b-muted b-search-hint" });
    const run = async () => {
      if (hint.dataset.done) return;
      hint.dataset.done = "1";
      hint.setText("Conteneurs à fouiller ici : lecture du wiki…");
      const by = {};
      for (const id of ids.slice(0, 25)) {
        const it = db.items[id] || {}, t = it.wiki ? decodeURIComponent(it.wiki.split("/wiki/")[1] || "").replace(/_/g, " ") : "";
        if (!t) continue;
        if (!hint.isConnected) return; // the page was left: stop reading the wiki for it
        try {
          const w = await (await fetch("/api/lieux-objet?t=" + encodeURIComponent(t))).json();
          for (const n of w.conteneurs || []) { const e = lootOf(n); if (e && e.maps[key]) (by[e.n] = by[e.n] || { here: e.maps[key], items: new Set() }).items.add(it.s || it.n); }
        } catch (err) { /* wiki unreachable: skip this item */ }
      }
      const top = Object.entries(by).sort((a, b) => b[1].items.size * Math.log(1 + b[1].here) - a[1].items.size * Math.log(1 + a[1].here)).slice(0, 4);
      hint.setText(top.length ? "Conteneurs à fouiller ici : " + top.map(([n, e]) => `${n} (${e.here} ici : ${[...e.items].slice(0, 3).join(", ")}${e.items.size > 3 ? "…" : ""})`).join(" · ") : "");
    };
    if (s.tagName === "DETAILS") s.addEventListener("toggle", () => s.open && run()); 
    if (s.tagName !== "DETAILS" || s.open) run();
  }
  // items to bring INTO the raid for my quests here: markers to place, items to plant, flares to use
  const bring = {};
  for (const id of here) for (const o of db.quests[id].obj) {
    if (!["plantItem", "mark", "plantQuestItem", "useItem"].includes(o.k) || !o.i.length) continue;
    if (o.m.length && !o.m.includes(key)) continue;
    const k = o.i[0];
    (bring[k] = bring[k] || { n: 0, alt: o.i.slice(1), quests: new Set() }).n += o.n || 1;
    bring[k].quests.add(db.quests[id].n);
  }
  const inRaid = store.raid.state === "raid" && store.raid.map === key;
  if (Object.keys(bring).length && !inRaid) {
    const s2 = sec("À emporter dans le raid", "Взять с собой");
    pre.push(s2);
    link(s2, "/courses", "Liste de courses de toutes mes quêtes →");
    const c = s2.createDiv({ cls: "b-chips" });
    for (const [k, b] of Object.entries(bring)) {
      const ch = itemChip(c, k, b.n);
      ch.title += `\nPour : ${[...b.quests].join(", ")}${b.alt.length ? "\nOu : " + b.alt.map((a) => db.items[a]?.n || a).join(", ") : ""}`;
    }
  }
  // keys my quests here need
  const keys = [...new Set(here.flatMap((id) => db.quests[id].keys))];
  if (keys.length) {
    const s = sec("Clés à emporter", "Ключи");
    if (!inRaid) pre.push(s);
    const c = s.createDiv({ cls: "b-chips" });
    for (const k of keys) {
      const ch = itemChip(c, k);
      const it = db.items[k];
      if (it && (flea(it) || (it.buy && it.buy[1]))) ch.createSpan({ cls: "b-price", text: money(flea(it) || it.buy[1]) });
    }
  }
  if (!inRaid) for (const x of pre) qs.before(x);
  // kit for my level, the one meant for this map first
  if (store.raid.state !== "raid" && (db.stuffs || []).length) {
    const lvl = store.settings.niveau || 0, mapName = norm(map.n);
    const fit = db.stuffs.filter((k) => { const [lo, hi] = stuffRange(k); return lvl >= lo && lvl <= hi; });
    const forMap = fit.filter((k) => norm(k.situation).includes(mapName));
    const pick = (forMap.length ? forMap : fit.filter((k) => /polyvalent/i.test(k.situation))).slice(0, 1).concat(forMap.length ? [] : fit.slice(0, 0));
    if (pick.length) {
      const s3 = sec(`Stuff conseillé (niveau ${lvl})`, "Снаряжение");
      pick.forEach((k) => stuffCard(s3, k, true));
      link(s3, "/stuffs", "Tous les stuffs →");
    }
  }
  // ammo worth buying: best penetration available from traders (before the raid only)
  if (!inRaid) {
  const s = sec("Munitions conseillées (achetables)", "Патроны");
  const ammo = Object.entries(db.items).filter(([, i]) => i.am && i.buy && i.am.pen >= 35 && store.canBuy(i.buy[0], i.buy[2])).sort((a, b) => b[1].am.pen - a[1].am.pen).slice(0, 8);
  const ul = s.createDiv({ cls: "b-chips" });
  for (const [id, i] of ammo) {
    const ch = itemChip(ul, id, 0, { short: true });
    ch.createSpan({ cls: "b-price", text: `pén. ${i.am.pen} · ${db.traders[i.buy[0]]?.n || ""} ${i.buy[2] ? "LL" + i.buy[2] : ""}` });
  }
  link(s, "/munitions", "Toutes les munitions →");
  }
  // the squad: teammates' quests on this map, and the ones we share (TarkovTracker team)
  {
    const mates = (store.team || {})[store.settings.mode] || [];
    const sq = sec("Escouade", "Дружина");
    if (!mates.length) sq.createDiv({ cls: "b-muted", text: "Aucun coéquipier : invite-les dans ton équipe sur TarkovTracker (page Équipe) et leurs quêtes apparaîtront ici." });
    else {
      const lab = sq.createEl("label", { cls: "b-check" });
      const cb = lab.createEl("input", { type: "checkbox" });
      cb.checked = planOf(key).squad;
      lab.appendText(" Plan commun : ajouter leurs quêtes de cette carte à l'itinéraire");
      cb.onchange = () => savePlan(key, { ...planOf(key), squad: cb.checked });
      // QCM 29: who needs which item (quests of every map), mine marked
      const myNeed = itemsToFind(db, store.activeQuests(), (i) => store.objective(i)), share = {};
      for (const m of mates) for (const [id, e] of Object.entries(itemsToFind(db, (m.active || []).filter((q) => db.quests[q]))))
        (share[id] = share[id] || { who: [], fir: false }).who.push(`${m.name} ×${e.need}`), share[id].fir ||= e.fir;
      const ids = Object.keys(share).sort((a, b) => share[b].fir - share[a].fir || share[b].who.length - share[a].who.length);
      if (ids.length) {
        sq.createDiv({ cls: "b-sub", text: "Objets à trouver pour eux" });
        const g = sq.createDiv({ cls: "b-loot" });
        for (const id of ids.slice(0, 40)) {
          const it = db.items[id] || {}, e = share[id];
          const t = g.createEl("a", { cls: "b-loot-i" + (e.fir ? " fir" : "") + (myNeed[id] ? " b-shared" : ""), href: "#/objet/" + id });
          img(t, it.img, "md" + ibg(it));
          t.createDiv({ cls: "b-loot-s", text: it.s || it.n });
          t.title = `${it.n}${e.fir ? " — trouvé en raid" : ""}\n${e.who.join(", ")}${myNeed[id] ? "\nMoi aussi ×" + myNeed[id].need : ""}`;
        }
      }
    }
    const mine = new Set(here);
    for (const m of mates) {
      const theirs = m.active.filter((q) => db.quests[q] && db.quests[q].maps.includes(key));
      const shared = theirs.filter((q) => mine.has(q));
      const row = sq.createDiv({ cls: "b-mate" });
      row.createSpan({ cls: "b-qname", text: m.name });
      row.createSpan({ cls: "b-muted", text: ` · ${theirs.length} quête${theirs.length > 1 ? "s" : ""} ici${shared.length ? ` · ${shared.length} en commun` : ""}` });
      const c = row.createDiv({ cls: "b-chips" });
      for (const q of theirs.slice(0, 8)) { const a = link(c, "/quete/" + q, db.quests[q].n, "b-chip" + (mine.has(q) ? " b-shared" : "")); a.title = mine.has(q) ? "Quête en commun" : ""; }
    }
    if (mates.length) {
      // the map where the whole squad has the most to do
      const count = {};
      for (const q of [...store.activeQuests(), ...mates.flatMap((m) => m.active)]) for (const k of db.quests[q]?.maps || []) count[k] = (count[k] || 0) + 1;
      const best = Object.entries(count).sort((a, b) => b[1] - a[1])[0];
      if (best) sq.createDiv({ cls: "b-muted", text: `Carte conseillée pour l'escouade : ${db.maps[best[0]]?.n || best[0]} (${best[1]} quêtes en tout)` });
    }
  }
  // valuable loot grouped by the nearest named place: where to search
  if (data && data.markers && (data.labels || []).length) {
    const loot = data.markers.filter((m) => m.k === "loot");
    const zones = {};
    for (const m of loot) {
      let best = null, bd = Infinity;
      for (const l of data.labels) { const d2 = (l.x - m.x) ** 2 + (l.y - m.y) ** 2; if (d2 < bd) { bd = d2; best = l.t; } }
      const z = (zones[best] = zones[best] || { n: 0, kinds: {} });
      z.n++;
      const kind = m.t.replace(/^Arme fixe : .*/, "Arme fixe");
      z.kinds[kind] = (z.kinds[kind] || 0) + 1;
    }
    const top = Object.entries(zones).sort((a, b) => b[1].n - a[1].n).slice(0, 8);
    if (top.length) {
      const sz = sec("Butin par zone", "Добыча по зонам");
      for (const [zone, z] of top) {
        const row = sz.createDiv({ cls: "b-zone" });
        const b = row.createEl("button", { cls: "b-loc", text: zone });
        b.title = "Montrer ce butin sur la carte";
        b.onclick = () => {
          const v = getViewer();
          if (!v) return;
          if (!v.kinds.has("loot")) v.toggleKind("loot", true);
          v.focusOn((m) => m.k === "loot" && loot.includes(m) && zones[zone] && nearestLabel(data, m) === zone);
        };
        row.createSpan({ cls: "b-muted", text: Object.entries(z.kinds).sort((a, c) => c[1] - a[1]).map(([k, n]) => `${n}× ${k}`).join(" · ") });
      }
    }
  }
  // extracts with wiki photos when available
  const exw = (store.wiki.maps || {})[key];
  if (data && data.markers) {
    const list = data.markers.filter((m) => m.k.startsWith("ex_") || m.k === "transit");
    if (list.length) {
      const e = sec("Extractions", "Выходы");
      seasonNote(e, "certaines extractions sont tenues par l'UNTAR (fermées à ses ennemis), tardives, en solo, ou liées à une compétence ou à l'équipement ; véhicules en euros. Les conditions ci-dessous sont celles du PvP : vérifie tes sorties en raid (double O).");
      for (const m of list) {
        const row = e.createDiv({ cls: "b-ex b-ex-" + m.k });
        row.createSpan({ cls: "b-dot", attr: { style: `background:${KINDS[m.k].color}` } });
        row.createSpan({ text: m.t });
        unTag(row, m.t);
        const w = exw && exw.extracts && exw.extracts.find((x) => norm(x.n) === norm(m.en) || (m.en && norm(x.n).includes(norm(m.en)) ) || (m.en && norm(m.en).includes(norm(x.n))));
        if (w && w.txt) row.createDiv({ cls: "b-muted b-ex-txt", text: wfr(w.txt) });
        if (w && w.photos && w.photos[0]) photo(row, w.photos[0]);
      }
    }
  }
}

export function progressBar(parent, id) {
  const p = store.progress(id);
  if (!p) return;
  const b = parent.createDiv({ cls: "b-prog", attr: { title: "Objectifs principaux faits" } });
  b.createDiv({ cls: "b-prog-in", attr: { style: `width:${p}%` } });
  b.createSpan({ text: p + " %" });
}

// the preparation window: opened on the second screen, or closed (the server does it: a page cannot place a window)
const prepWindow = (ouvrir) => fetch("/api/preparation", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ouvrir }) })
  .then((r) => (r.ok ? r.json() : {})).then((r) => { if (!r.ok) store.notify("alerte", "Fenêtre de préparation : Edge n'a pas pu être lancé."); }).catch(() => {});

function nearestLabel(data, m) {
  let best = null, bd = Infinity;
  for (const l of data.labels || []) { const d2 = (l.x - m.x) ** 2 + (l.y - m.y) ** 2; if (d2 < bd) { bd = d2; best = l.t; } }
  return best;
}

const fmt = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;

// the raid I started (or just ended): what matters right now, first
// open objectives whose stops were ticked in this raid: [[objective, count it reaches, quest]]
function stepsDone(data, g) {
  const byName = questByName(), hit = new Map(), seen = new Set();
  for (const m of data.markers) {
    const key = stopKey(m), q = m.k === "quest" && g && g.reached.has(key) && store.db.quests[byName[m.q]];
    if (!q || seen.has(m.t + key)) continue;
    seen.add(m.t + key);
    const txt = m.t.split(" : ").slice(1).join(" : ");
    // the same text can stand for several objectives (one per crate): one stop fills one of them
    const o = q.obj.find((x) => x.t === txt && !(store.objective(x.id) || [])[0] && (!hit.has(x) || x.n > 1));
    if (o) hit.set(o, [o, Math.min(o.n || 1, (hit.has(o) ? hit.get(o)[1] : (store.objective(o.id) || [])[1] || 0) + 1), q]);
  }
  return [...hit.values()];
}

function outcomes(card, r, pick) {
  const out = card.createDiv({ cls: "b-issue" });
  for (const [v, label] of [["survécu", "Survécu"], ["mort", "Mort"], ["disparu", "Disparu (MIA)"]])
    out.createEl("button", { text: label, cls: store.issues[r.start] === v ? "on" : "" }).onclick = () => pick(v).catch(() => {});
  return out;
}

function raidCard(panel, r, key, here, data) {
  const db = store.db, map = db.maps[key] || {};
  const card = panel.createDiv({ cls: "b-raidcard st-" + r.state });
  if (r.state === "raid") {
    const h = card.createDiv({ cls: "b-raidcard-h" });
    h.createSpan({ text: `En raid — ${map.n} — ${r.side}` });
    h.createSpan({ cls: "b-raid-clock", attr: { "data-start": r.startEpoch || "", "data-dur": map.dur || "" } });
    if (r.side === "Scav") card.createDiv({ cls: "b-muted", text: "En scav, seules comptent les livraisons d'objets trouvés en raid : vise la liste « À ramasser »." });
    card.createDiv({ cls: "b-muted", text: "Raid terminé ? Clique le résultat :" });
    outcomes(card, r, (v) => store.endRaid(v)).createEl("button", { text: "Annuler", attr: { title: "Raid lancé par erreur : l'oublier" } }).onclick = () => store.endRaid(null).catch(() => {});
  } else {
    card.createDiv({ cls: "b-raidcard-h", text: `Raid terminé — ${map.n}${r.dur ? " — " + fmt(r.dur) : ""}` });
    outcomes(card, r, (v) => store.setIssue(r.start, v));
    const since = r.startEpoch || 0, st = store.st();
    const done = Object.entries(st).filter(([, v]) => v[0] === "terminée" && v[1] >= since).map(([q]) => q);
    if (done.length) {
      card.createDiv({ text: "Terminées depuis le début du raid :" });
      const ul = card.createEl("ul");
      done.forEach((q) => { const li = ul.createEl("li"); link(li, "/quete/" + q, db.quests[q]?.n || q); });
    } else card.createDiv({ cls: "b-muted", text: "Coche ce que tu as fait dans « Mes quêtes ici », juste en dessous." });
    // what this raid did: stops ticked, objectives that moved since the drop-in, what is left here
    const g = gps[`${store.settings.mode}|${key}|${r.start}`];
    // the stops I ticked on the way, still open objectives: confirmed in one click (dying can void some, so never by itself)
    const steps = data ? stepsDone(data, g) : [];
    if (steps.length) {
      card.createDiv({ text: "Étapes faites pendant ce raid, à valider si elles ont compté :" });
      const ul = card.createEl("ul", { cls: "b-objs" });
      for (const [o, c, q] of steps) { const li = ul.createEl("li"); objTick(li, o); li.createSpan({ text: `${q.n} — ${o.t}${o.n > 1 ? ` (→ ${c}/${o.n})` : ""}` }); }
      card.createEl("button", { cls: "b-btn b-btn-main", text: steps.length > 1 ? `Valider les ${steps.length}` : "Valider" }).onclick = () => store.setObjectives(steps).catch(() => {});
    }
    const snap = store.raidSnap && store.raidSnap.start === r.start ? store.raidSnap : null;
    if (snap) {
      const moved = [];
      for (const id of store.activeQuests().concat(done)) {
        const q = db.quests[id];
        if (!q || !q.maps.includes(key)) continue;
        for (const o of q.obj) {
          const was = store.objective(o.id, snap) || [false, 0], now = store.objective(o.id) || [false, 0];
          if ((now[0] && !was[0]) || (now[1] || 0) > (was[1] || 0)) moved.push(`${q.n} — ${o.t}${!now[0] && o.n > 1 ? ` (${now[1]}/${o.n})` : ""}`);
        }
      }
      if (moved.length) {
        card.createDiv({ text: "Objectifs avancés pendant ce raid :" });
        const ul = card.createEl("ul");
        moved.slice(0, 12).forEach((t) => ul.createEl("li", { text: t }));
      }
    }
    if (data) {
      const left = planPath(data, key, {}).slice(1).filter((m) => !EXITS.includes(m.k) && !(g && g.reached.has(stopKey(m))));
      if (left.length) card.createDiv({ cls: "b-muted", text: `Reste ${left.length} étape(s) de ton plan sur ${map.n} pour un prochain raid.` });
    }
    // next raid: the map where most of my quests wait
    const counts = {};
    for (const id of store.activeQuests()) for (const k of db.quests[id].maps) counts[k] = (counts[k] || 0) + 1;
    const best = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
    if (best) {
      const b = card.createEl("button", { cls: "b-btn", text: `Prochaine sortie conseillée : ${db.maps[best[0]]?.n || best[0]} (${best[1]} quêtes)` });
      b.onclick = () => store.setSetting("map", best[0]).then(() => window.dispatchEvent(new HashChangeEvent("hashchange")));
    }
  }
  // the extracts of my side, first thing to know in a raid
  if (data && data.markers && r.state !== "fin") {
    const mine = r.side === "Scav" ? ["ex_scav", "ex_shared"] : ["ex_pmc", "ex_shared"];
    const list = data.markers.filter((m) => mine.includes(m.k) || m.k === "transit");
    const seen = new Set();
    const ul = card.createEl("ul", { cls: "b-raid-ex" });
    for (const m of list) {
      const t = exFree(m) ? exName(m) + " ✓" : `${exName(m)} ⚠ ${exCond(m)}`; // same marks as the route steps
      if (seen.has(t)) continue;
      seen.add(t);
      const li = ul.createEl("li");
      li.createSpan({ cls: "b-dot", attr: { style: `background:${KINDS[m.k].color}` } });
      li.appendText(t);
    }
  }
}

function questMini(parent, id, key) {
  const db = store.db, q = db.quests[id];
  const card = parent.createDiv({ cls: "b-qmini" });
  const head = card.createDiv({ cls: "b-qmini-h" });
  img(head, q.img, "qimg");
  const t = head.createDiv();
  names(t, q.n, q.en, "/quete/" + id, "b-qname");
  const meta = t.createDiv({ cls: "b-muted" });
  trader(meta, q.tr);
  if (q.kappa) meta.createSpan({ cls: "b-tag kappa", text: "Kappa" });
  progressBar(t, id);
  // where it happens: the wiki's location pictures, large (a click enlarges one more)
  const w = (store.wiki.quests || {})[id];
  if (w && (w.photos || []).length) {
    const g = card.createDiv({ cls: "b-photos b-qphotos" });
    w.photos.slice(0, 4).forEach((p) => photo(g, p));
  }
  const ul = card.createEl("ul", { cls: "b-objs" });
  const made = [];
  for (const o of q.obj) {
    if (key && o.m.length && !o.m.includes(key)) continue;
    if ((store.objective(o.id) || [])[0]) { made.push(o); continue; } // QCM 15: what is done is folded below
    const li = ul.createEl("li", { cls: o.o ? "opt" : "" });
    objTick(li, o);
    li.createSpan({ text: o.t });
    if (o.i.length && o.k !== "buildWeapon") {
      const c = li.createDiv({ cls: "b-chips" });
      o.i.slice(0, 3).forEach((iid, i) => itemChip(c, iid, i === 0 && o.n > 1 ? o.n : 0, { fir: o.fir }));
    }
    if (scavOk(o)) li.createSpan({ cls: "b-tag scav", text: "scav OK" });
  }
  if (made.length) { // opened to take a wrong tick back
    const d = card.createEl("details", { cls: "b-muted b-done-n" });
    d.createEl("summary", { text: `✓ ${made.length} objectif${made.length > 1 ? "s" : ""} déjà fait${made.length > 1 ? "s" : ""}` });
    const l = d.createEl("ul", { cls: "b-objs" });
    for (const o of made) { const li = l.createEl("li"); objTick(li, o); li.createSpan({ text: o.t }); }
  }
  if (store.progress(id) === 100) statusButton(card, id, "terminée", "Rendue au marchand");
  return card;
}

// the wiki's photos of an objective, large over the map: ← → to browse, Échap or a click outside to close
// a new pin: its icon (QCM 2 n°38) and its name, in a small form on the map instead of the browser's prompt
const PIN_ICONS = [["📍", "Repère"], ["⚠", "Danger"], ["💰", "Butin"], ["🏠", "Planque"], ["🎯", "Spot"], ["🔑", "Clé"], ["⛺", "Campeur"], [UN_PIN, "UNTAR"]];
function pinForm(stage, done) {
  stage.querySelector(".b-pinform")?.remove();
  const f = stage.createDiv({ cls: "b-pinform", attr: { role: "dialog", "aria-label": "Nouvelle épingle" } });
  f.createDiv({ cls: "b-best-h", text: "Nouvelle épingle" });
  let ic = "📍";
  const row = f.createDiv({ cls: "b-pin-ics" });
  for (const [g, l] of PIN_ICONS) {
    const b = row.createEl("button", { text: g, cls: g === ic ? "on" : "", attr: { title: l, "aria-label": l } });
    b.onclick = () => { ic = g; row.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b)); };
  }
  const name = f.createEl("input", { type: "text", attr: { placeholder: "Nom (facultatif)", "aria-label": "Nom de l'épingle" } });
  const act = f.createDiv({ cls: "b-plan-act" });
  const ok = act.createEl("button", { cls: "b-btn b-btn-main", text: "Épingler" });
  act.createEl("button", { cls: "b-btn", text: "Annuler" }).onclick = () => f.remove();
  ok.onclick = () => { f.remove(); done(name.value.trim() || PIN_ICONS.find(([g]) => g === ic)[1], ic); };
  name.onkeydown = (e) => { if (e.key === "Enter") ok.onclick(); if (e.key === "Escape") f.remove(); };
  name.focus();
}

function lightbox(stage, photos, start) {
  if (!stage || !stage.classList || !stage.classList.contains("b-stage")) return;
  stage.querySelector(".b-lightbox")?.remove();
  let i = start;
  const lb = stage.createDiv({ cls: "b-lightbox", attr: { role: "dialog", "aria-label": "Photo de l'objectif" } });
  const fig = lb.createDiv({ cls: "b-lb-fig" });
  const im = fig.createEl("img");
  const cap = fig.createDiv({ cls: "b-lb-cap" });
  const nav = fig.createDiv({ cls: "b-lb-nav" });
  const prev = nav.createEl("button", { text: "←", attr: { "aria-label": "Photo précédente" } });
  const count = nav.createSpan();
  const next = nav.createEl("button", { text: "→", attr: { "aria-label": "Photo suivante" } });
  const close = nav.createEl("button", { text: "✕", attr: { "aria-label": "Fermer" } });
  const show = () => {
    const p = photos[i], full = p.img || p.url;
    im.src = res(full); im.alt = wfr(p.cap) || "";
    cap.setText(wfr(p.cap) || "");
    count.setText(`${i + 1} / ${photos.length}`);
    prev.disabled = photos.length < 2; next.disabled = photos.length < 2;
  };
  prev.onclick = (e) => { e.stopPropagation(); i = (i + photos.length - 1) % photos.length; show(); };
  next.onclick = (e) => { e.stopPropagation(); i = (i + 1) % photos.length; show(); };
  close.onclick = () => lb.remove();
  lb.onclick = (e) => { if (e.target === lb) lb.remove(); };
  lb.tabIndex = -1;
  lb.onkeydown = (e) => { if (e.key === "Escape") lb.remove(); if (e.key === "ArrowLeft") prev.onclick(e); if (e.key === "ArrowRight") next.onclick(e); };
  show();
  lb.focus();
}

function selectedCard(panel, m, byName, key, getViewer, act) {
  const db = store.db;
  const box = panel.createDiv({ cls: "b-selected" });
  const close = box.createEl("button", { cls: "b-x", text: "✕", title: "Fermer" });
  close.onclick = () => box.remove();
  close.setAttribute("aria-label", "Fermer la fiche");
  box.tabIndex = -1;
  box.onkeydown = (e) => { if (e.key === "Escape") box.remove(); };
  const d = KINDS[m.k] || {};
  box.createDiv({ cls: "b-sel-kind", text: d.label || m.k, attr: { style: `border-color:${d.color}` } });
  // into the raid plan: any point as a stop, an extract as the way out
  if (act && m.k !== "player") {
    const row = box.createDiv({ cls: "b-plan-act" });
    if (act.here) row.createEl("button", { cls: "b-btn", text: "Je suis ici" }).onclick = () => { box.remove(); act.here(m); };
    if (EXITS.includes(m.k)) {
      const b = row.createEl("button", { cls: "b-btn" + (act.isEx(m) ? " on" : ""), text: act.isEx(m) ? "✓ Ma sortie (retirer)" : "Sortir par ici" });
      b.onclick = () => act.setEx(m);
      // what the way out asks, who may use it, and how far it is from me (or the spawn)
      const info = box.createDiv({ cls: "b-ex-info" });
      info.createSpan({ cls: "b-tag " + (exFree(m) ? "b-ok" : "b-warn-t"), text: exFree(m) ? "✓ libre" : "⚠ " + exCond(m) });
      info.createSpan({ cls: "b-tag", text: { ex_pmc: "PMC", ex_shared: "PMC + Scav", ex_scav: "Scav", transit: "Transit" }[m.k] || m.k });
      const v = getViewer(), me = v && v.extra && v.extra.find((x) => x.k === "player");
      if (me && v.data && v.data.frac_per_m) {
        const d = Math.hypot(m.x - me.x, (m.y - me.y) * (v.ih / v.iw || 1)) / v.data.frac_per_m;
        info.createSpan({ cls: "b-tag", text: `${Math.round(d)} m de toi · ~${Math.max(1, Math.round(d / 3.5 / 60))} min` });
      }
    } else {
      const b = row.createEl("button", { cls: "b-btn" + (act.has(m) ? " on" : ""), text: act.has(m) ? "✓ Dans l'itinéraire (retirer)" : "Ajouter à l'itinéraire" });
      b.onclick = () => act.toggle(m);
    }
  }
  if (m.k === "quest" && byName[m.q]) {
    const id = byName[m.q], q = db.quests[id];
    const head = box.createDiv({ cls: "b-qmini-h" });
    img(head, q.img, "qimg");
    const t = head.createDiv();
    names(t, q.n, q.en, "/quete/" + id, "b-qname");
    trader(t.createDiv({ cls: "b-muted" }), q.tr);
    box.createDiv({ cls: "b-sel-obj", text: m.t.split(" : ").slice(1).join(" : ") || m.t });
    const w = (store.wiki.quests || {})[id];
    if (w && w.photos && w.photos.length) {
      const g = box.createDiv({ cls: "b-photos" });
      w.photos.slice(0, 6).forEach((p, i) => { photo(g, p).onclick = () => lightbox(panel, w.photos, i); });
      lightbox(panel, w.photos, 0); // QCM 2 n°12: a click on an objective shows its photo large at once
    }
    if (w && w.guide && w.guide.length) {
      const ul = box.createEl("ul", { cls: "b-guide" });
      w.guide.slice(0, 6).forEach((l) => ul.createEl("li", { text: wfr(l) }));
    }
  } else {
    box.createDiv({ cls: "b-sel-obj", text: m.t });
    // a story spot is a guess from the wiki's words: put it where it really is, with one click on the map
    if (m.k === "story" && m.refs) {
      box.createDiv({ cls: "b-muted", text: m.fixed ? "Position corrigée par toi." : "Position approximative (d'après le texte du wiki)." });
      const b = box.createEl("button", { cls: "b-btn", text: "📍 Corriger la position" });
      b.onclick = () => {
        const v = getViewer();
        if (!v || !v.box) return;
        b.setText("Clique l'endroit exact sur la carte…");
        v.box.classList.add("m2-picking");
        // then the map is drawn again: its story markers are built with the page
        v.pickOnce = (p) => store.setStoryPos(m.refs, { map: key, x: p.x, y: p.y, near: m.near })
          .then(() => window.dispatchEvent(new HashChangeEvent("hashchange"))).catch(() => {});
      };
    }
    if (m.k === "key" && m.n) {
      const id = Object.keys(db.items).find((i) => db.items[i].n === m.n);
      if (id) itemChip(box, id);
    }
    if (m.k === "boss") {
      // every spot of this boss on the map, and what is near this one
      const v = getViewer(), d0 = v && v.data, same = d0 ? d0.markers.filter((x) => x.k === "boss" && x.n === m.n) : [];
      const zones = [...new Set(same.map((x) => (x.t.split(" — ")[1] || "").replace(/ \(.*$/, "")).filter(Boolean))];
      if (zones.length > 1) box.createDiv({ cls: "b-muted", text: `Peut apparaître : ${zones.join(", ")}` });
      if (d0) { const lab = nearestLabel(d0, m); if (lab) box.createDiv({ cls: "b-muted", text: "Près de : " + lab }); }
    }
    if (m.k === "pin") {
      const del = box.createEl("button", { cls: "b-btn danger", text: "Supprimer l'épingle" });
      del.onclick = async () => {
        store.pins[key].splice(m.pin, 1);
        await store.save("epingles", store.pins);
        const v = getViewer();
        v && v.setExtra((store.pins[key] || []).map((p, i) => ({ ...p, k: "pin", t: (p.ic || "📍") + " " + (p.t || "Épingle"), pin: i })));
        box.remove();
      };
    }
  }
}

export function pageCartes(main) {
  const db = store.db;
  title(main, "Cartes", "Карты", "h1");
  const active = store.activeQuests();
  const grid = main.createDiv({ cls: "b-mapgrid" });
  const seen = new IntersectionObserver((es) => es.forEach((e) => {
    if (!e.isIntersecting) return;
    seen.unobserve(e.target);
    e.target._draw().catch(() => e.target.createDiv({ cls: "b-muted", text: "Plan indisponible" }));
  }), { rootMargin: "200px" });
  for (const [k, m] of Object.entries(db.maps)) {
    const card = grid.createEl("a", { cls: "b-mapcard", href: "#/carte/" + k });
    const pic = card.createDiv({ cls: "b-mappic" });
    // the plan in the app's colours (PLAN_CSS), drawn when the card comes into view: the raw SVG has tarkov.dev's
    seen.observe(pic);
    pic._draw = async () => {
      const d = await get(m.markers);
      const svg = await okOrThrow(await fetch(res(d.image))).text();
      const c = await floorImage(svg, d.floors || [{ svg: null }], 0, 640, planCss(k, store.settings.mode === "pvp"));
      c.className = "b-mapcanvas";
      pic.appendChild(c);
    };
    const body = card.createDiv({ cls: "b-mapbody" });
    body.createDiv({ cls: "b-mapname", text: m.n });
    const n = active.filter((id) => db.quests[id].maps.includes(k)).length;
    const all = Object.values(db.quests).filter((q) => q.maps.includes(k) && inMode(q, store.settings.mode)).length;
    body.createDiv({ cls: "b-muted", text: `${n} en cours · ${all} quêtes au total` });
  }
}

export { questStatus, statusBadge, statusSelect };
