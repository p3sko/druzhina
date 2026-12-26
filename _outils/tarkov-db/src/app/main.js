// Druzhina: the Tarkov companion app of the Bogatyr squad (served by _outils/serveur_app.py, built with `npm run build:app`).
import { store } from "./store.js";
import { MODES } from "../logic.js";
import { img, title, ibg } from "./ui.js";
import { verdict, stillNeeded } from "./pages/objets.js";
import { score } from "../logic.js";
import { pageSortie, pageCarte, pageCartes } from "./pages/cartes.js";
import { pagePreparation } from "./pages/preparation.js";
import { pageQuetes, pageQuete, pageHistoire } from "./pages/quetes.js";
import { pageObjets, pageObjet, pageCourses } from "./pages/objets.js";
import { pageAccueil } from "./pages/accueil.js";
import { pagePlanque, pageMunitions, pageArmurier, pageCrafts, pageTrocs, pageStats, pageKappa, pageStuffs, pageReglages, pageSaison, pageNouveautes } from "./pages/autres.js";
import { pageAstuces } from "./pages/astuces.js";

const NAV = [
  // key, French, Russian; the tab's icon is pictos/<key>.svg
  ["accueil", "Accueil", "Главная"],
  ["sortie", "Sortie", "Вылазка"],
  ["quetes", "Quêtes", "Задания"],
  ["kappa", "Kappa", "Каппа"],
  ["objets", "Objets", "Предметы"],
  ["cartes", "Cartes", "Карты"],
  ["planque", "Planque", "Убежище"],
  ["stuffs", "Stuffs", "Снаряжение"],
  ["munitions", "Munitions", "Патроны"],
  ["armurier", "Armurier", "Оружейник"],
  ["nouveautes", "Nouveautés", "Новое"],
  ["saison", "Perso saisonnier", "Сезон"],
  ["astuces", "Astuces PvP", "Советы"],
  ["crafts", "Crafts", "Ремесло"],
  ["trocs", "Trocs", "Бартер"],
  ["stats", "Raids", "Рейды"],
];
// QCM 4/5: the least used pages go under "Plus" (a lighter menu)
const MORE = new Set(["kappa", "stuffs", "munitions", "armurier", "nouveautes", "saison", "astuces"]);
const PAGES = {
  sortie: pageSortie, carte: pageCarte, cartes: pageCartes, quetes: pageQuetes, quete: pageQuete, objets: pageObjets,
  objet: pageObjet, planque: pagePlanque, munitions: pageMunitions, armurier: pageArmurier, crafts: pageCrafts,
  astuces: pageAstuces, trocs: pageTrocs, stats: pageStats, kappa: pageKappa, stuffs: pageStuffs, courses: pageCourses, histoire: pageHistoire, accueil: pageAccueil, reglages: pageReglages, nouveautes: pageNouveautes, saison: pageSaison, preparation: pagePreparation,
};

let current = { cleanup: null, key: "" };
const states = {}; // filters of each page survive navigation

function shell() {
  document.body.empty();
  const head = document.body.createDiv({ cls: "b-head" });
  const brand = head.createEl("a", { cls: "b-brand", href: "#/accueil" });
  img(brand, "_app/icone-192.png", "b-badge");
  const bt = brand.createDiv({ cls: "b-brand-t" });
  bt.createDiv({ cls: "b-brand-ru", text: "ДРУЖИНА" });
  bt.createDiv({ cls: "b-brand-fr", text: "Druzhina · Bogatyr" });
  const nav = head.createEl("nav", { cls: "b-nav" });
  for (const [k, fr, ru] of NAV.filter(([k]) => !MORE.has(k))) {
    const a = nav.createEl("a", { href: "#/" + k, cls: "b-nav-i", attr: { "data-k": k, title: fr } });
    a.createSpan({ cls: "b-nav-ico", attr: { style: `--ico:url("pictos/${k}.svg")` } });
    a.createSpan({ cls: "b-nav-fr", text: fr });
    a.createSpan({ cls: "b-nav-ru", text: ru });
  }
  const more = nav.createDiv({ cls: "b-nav-i b-more", attr: { "data-k": "plus", title: "Plus : Kappa, Stuffs, Munitions, Armurier, Nouveautés, Perso saisonnier, Astuces PvP" } });
  more.createSpan({ cls: "b-nav-ico", attr: { style: `--ico:url("pictos/plus.svg")` } });
  more.createSpan({ cls: "b-nav-fr b-more-t", text: "Plus ▾" });
  const menu = more.createDiv({ cls: "b-more-menu" });
  for (const [k, fr] of NAV.filter(([k]) => MORE.has(k))) {
    const a = menu.createEl("a", { href: "#/" + k, cls: "b-more-i", attr: { "data-k": k } });
    a.createSpan({ cls: "b-nav-ico", attr: { style: `--ico:url("pictos/${k}.svg")` } });
    a.createSpan({ text: fr });
  }
  more.setAttribute("role", "button"); more.tabIndex = 0; more.setAttribute("aria-haspopup", "menu"); more.setAttribute("aria-expanded", "false");
  // the nav bar scrolls sideways, which clips anything hanging below it: the menu is placed on the screen instead
  const toggleMore = (open) => {
    more.classList.toggle("open", open);
    more.setAttribute("aria-expanded", String(open));
    if (open) { const r = more.getBoundingClientRect(); menu.style.left = r.left + "px"; menu.style.top = r.bottom + "px"; }
  };
  more.onclick = (e) => { if (!e.target.closest("a")) toggleMore(!more.classList.contains("open")); };
  more.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggleMore(!more.classList.contains("open")); menu.querySelector("a")?.focus(); } if (e.key === "Escape") toggleMore(false); };
  document.addEventListener("click", (e) => { if (!e.target.closest(".b-more")) toggleMore(false); });
  menu.onclick = () => toggleMore(false);
  // quick search: "keep or sell?" for the item in your hands, from any page
  const qs = head.createDiv({ cls: "b-qs" });
  const qi = qs.createEl("input", { type: "search", placeholder: "Objet, quête, carte…  ( / )", attr: { id: "qs", "aria-label": "Recherche rapide : objet, quête, carte, lieu" } });
  const qr = qs.createDiv({ cls: "b-qs-res", attr: { role: "listbox" } });
  qr.onmousedown = (e) => e.preventDefault(); // a click on a result must not blur the box first (it would empty it)
  qr.onclick = (e) => { if (e.target.closest("a")) { qr.empty(); qi.blur(); } };
  let timer = null;
  qi.oninput = () => { clearTimeout(timer); timer = setTimeout(() => { quickSearch(qi.value, qr); store.loadPlaces().then(() => quickSearch(qi.value, qr)); }, 120); };
  qi.onkeydown = (e) => {
    const rows = [...qr.querySelectorAll("a")], cur = rows.findIndex((a) => a.classList.contains("sel"));
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!rows.length) return;
      const next = (cur + (e.key === "ArrowDown" ? 1 : rows.length - 1 + (cur < 0 ? 1 : 0))) % rows.length;
      rows.forEach((a, i) => a.classList.toggle("sel", i === next));
    }
    if (e.key === "Enter") { const a = rows[Math.max(0, cur)]; if (a) { location.hash = a.getAttribute("href"); qi.blur(); } }
    if (e.key === "Escape") { qi.value = ""; qr.empty(); qi.blur(); }
  };
  qi.onblur = () => qr.empty();
  document.addEventListener("keydown", (e) => {
    const a = document.activeElement;
    if (e.key === "/" && !["INPUT", "TEXTAREA", "SELECT"].includes(a.tagName) && !a.isContentEditable) { e.preventDefault(); qi.focus(); }
  });
  head.createEl("a", { cls: "b-raid", href: "#/sortie", attr: { id: "raid" } });
  const hud = head.createDiv({ cls: "b-hud" });
  hud.createSpan({ attr: { id: "clock" } });
  // my level in this mode: a click to type it, "+1" when I level up
  const lvb = hud.createEl("button", { cls: "b-lv", attr: { id: "lv", title: "Changer mon niveau" } });
  lvb.onclick = () => {
    const i = document.createElement("input");
    Object.assign(i, { type: "number", min: 1, max: 79, className: "b-lv-in", value: store.settings.niveau || "" });
    i.setAttribute("aria-label", "Mon niveau");
    let gone = false;
    const end = (ok) => {
      if (gone) return;
      gone = true;
      i.replaceWith(lvb);
      if (ok && Number(i.value) > 0 && Number(i.value) !== store.settings.niveau) store.setMyLevel(Number(i.value)).catch(() => {});
    };
    i.onkeydown = (e) => { if (e.key === "Enter") end(true); if (e.key === "Escape") end(false); };
    i.onblur = () => end(true);
    lvb.replaceWith(i);
    i.select();
  };
  hud.createEl("button", { cls: "b-x-small b-lv-up", text: "+1", attr: { id: "lvup", title: "Niveau gagné", "aria-label": "Niveau gagné : plus un" } }).onclick = () => store.setMyLevel((store.settings.niveau || 0) + 1).catch(() => {});
  head.createEl("a", { cls: "b-hdr-btn", href: "#/reglages", text: "⚙", attr: { title: "Réglages", "aria-label": "Réglages" } });
  // sync light (QCM 37): green = the background sync is alive, orange = recent error, red = not running
  const light = head.createSpan({ cls: "b-sync", attr: { title: "Synchro" } });
  const pollSync = async () => {
    try {
      const e = await (await fetch("/api/etat", { cache: "no-store" })).json();
      light.className = "b-sync " + (!e.vivant ? "off" : e.erreur ? "warn" : "ok");
      light.title = !e.vivant ? "Synchro arrêtée : relance Druzhina (raccourci du bureau)" : e.erreur ? "Synchro : " + e.erreur : `Synchro active (il y a ${e.age} s)`;
    } catch (err) { light.className = "b-sync off"; light.title = "Serveur injoignable"; }
  };
  pollSync();
  setInterval(() => { if (!document.hidden) pollSync(); }, 30000);
  const modes = head.createDiv({ cls: "b-modes" });
  for (const [k, l] of Object.entries(MODES)) {
    const b = modes.createEl("button", { text: l, attr: { "data-mode": k } });
    b.onclick = () => store.setSetting("mode", k);
  }
  document.body.createEl("main", { cls: "b-main", attr: { id: "page" } });
  document.body.createDiv({ cls: "b-toasts", attr: { id: "toasts", role: "status", "aria-live": "polite" } });
  // shown while the local server does not answer: without it nothing loads or saves, and nothing else would say so
  document.body.createDiv({ cls: "b-offline", attr: { id: "offline", role: "alert" }, text: "Serveur Druzhina injoignable : tes changements ne sont pas enregistrés. Relance Druzhina avec le raccourci du bureau." });
  const up = document.body.createDiv({ cls: "b-update", attr: { id: "update", role: "status" } });
  up.createSpan({ text: "Nouvelle version de Druzhina prête." });
  up.createEl("button", { cls: "b-btn b-btn-main", text: "Recharger" }).onclick = () => location.reload();
  up.createEl("button", { cls: "b-btn", text: "Plus tard" }).onclick = () => { store.needReload = false; up.classList.remove("on"); };
}


function quickSearch(q, box) {
  box.empty();
  if (!q || q.trim().length < 2) return;
  const db = store.db, items = [], quests = [];
  for (const [id, it] of Object.entries(db.items)) {
    if (it.quest) continue;
    const sc = score([it.n, it.en, it.s], q);
    if (sc) items.push([sc, -(Object.keys(it.u || {}).length), it.n, id]);
  }
  for (const [id, x] of Object.entries(db.quests)) {
    const sc = score([x.n, x.en], q);
    if (sc) quests.push([sc, x.n, id]);
  }
  items.sort((a, b) => b[0] - a[0] || a[1] - b[1] || String(a[2] || "").localeCompare(String(b[2] || "")));
  quests.sort((a, b) => b[0] - a[0] || String(a[1] || "").localeCompare(String(b[1] || "")));
  // a map name first: "douanes" most likely means the map
  for (const [k, m] of Object.entries(db.maps)) {
    if (score([m.n, k.replace(/-/g, " ")], q)) box.createEl("a", { cls: "b-qs-row", href: "#/carte/" + k }).createDiv({ cls: "b-qs-n", text: "Carte : " + m.n });
  }
  for (const [, , , id] of items.slice(0, 6)) {
    const it = db.items[id], v = verdict(id);
    const a = box.createEl("a", { cls: "b-qs-row", href: "#/objet/" + id });
    img(a, it.img, "sm" + ibg(it));
    const t = a.createDiv();
    t.createDiv({ cls: "b-qs-n", text: it.n });
    t.createDiv({ cls: "b-qs-v " + (v.keep ? "keep" : "sell"), text: v.text + (v.keep ? " — " + stillNeeded(id).map((x) => x.label).slice(0, 2).join(", ") : "") });
  }
  for (const [, , id] of quests.slice(0, 4)) {
    const a = box.createEl("a", { cls: "b-qs-row", href: "#/quete/" + id });
    img(a, db.quests[id].img, "sm");
    a.createDiv({ cls: "b-qs-n", text: "Quête : " + db.quests[id].n });
  }
  // story chapters, places, bosses, where a key is found
  for (const c of ((store.story || {}).chapitres || []).filter((c) => score([c.fr, c.en], q)).slice(0, 3)) {
    box.createEl("a", { cls: "b-qs-row", href: "#/histoire" }).createDiv({ cls: "b-qs-n", text: "Histoire : " + (c.fr || c.en) });
  }
  const places = store.places;
  if (places) {
    const seen = new Set();
    const hits = places.filter((p) => score([p.t, p.en, p.n], q)).sort((a, b) => (a.k === "lieu" ? 0 : 1) - (b.k === "lieu" ? 0 : 1));
    for (const p of hits) {
      const label = p.k === "lieu" ? `Lieu : ${p.t} — ${db.maps[p.map]?.n}` : p.k === "boss" ? `Boss : ${p.t} — ${db.maps[p.map]?.n}` : `Serrure de la ${String(p.t || "").replace(/^Clé /, "clé ")} — ${db.maps[p.map]?.n}`;
      if (seen.has(label) || seen.size >= 5) continue;
      seen.add(label);
      box.createEl("a", { cls: "b-qs-row", href: `#/carte/${p.map}?lieu=${p.x.toFixed(4)},${p.y.toFixed(4)}` }).createDiv({ cls: "b-qs-n", text: label });
    }
  }
  if (!box.firstChild) box.createDiv({ cls: "b-qs-none", text: places ? "Rien trouvé" : "Recherche…" });
}

// warnings before the raid timer runs out (once each per raid)
const alerted = new Set();
function raidAlerts() {
  const r = store.raid, map = store.db.maps[r.map] || {};
  if (r.state !== "raid" || !r.startEpoch || !map.dur) return;
  const left = map.dur * 60 - (Date.now() / 1000 - r.startEpoch);
  for (const m of [10, 5, 2]) {
    const k = r.start + "|" + m;
    if (left <= m * 60 && left > (m - 1) * 60 && !alerted.has(k)) { alerted.add(k); store.notify("alerte", `${m} min avant la fin du raid — pense à l'extraction`); }
  }
}

const clock = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;

// header banner: the raid I started, with its clock, or just ended
function raidBanner() {
  const el = document.getElementById("raid");
  if (!el) return;
  const r = store.raid, map = (store.db.maps[r.map] || {});
  el.className = "b-raid st-" + r.state;
  const now = new Date(), hhmm = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  const put = (id, v) => { const e = document.getElementById(id); if (e && e.textContent !== v) e.textContent = v; }; // touch the DOM once a minute, not every second
  put("clock", hhmm);
  put("lv", "NIV " + (store.settings.niveau || "?"));
  if (r.state === "raid") {
    const t = r.startEpoch ? Date.now() / 1000 - r.startEpoch : 0;
    const left = map.dur ? map.dur * 60 - t : null;
    el.textContent = `En raid · ${left != null ? `reste ~${clock(Math.max(0, left))}` : clock(t)} · ${map.n || r.map} · ${r.side}`;
  } else if (r.state === "fin") el.textContent = `Raid terminé · ${map.n || r.map}${r.dur ? " · " + clock(r.dur) : ""}`;
  else el.textContent = "";
  for (const c of document.querySelectorAll(".b-raid-clock")) {
    const t = Date.now() / 1000 - Number(c.dataset.start || 0), d = Number(c.dataset.dur || 0) * 60;
    c.textContent = c.dataset.start ? `${clock(t)}${d ? " · reste ~" + clock(Math.max(0, d - t)) : ""}` : "";
  }
}

function toasts() {
  const box = document.getElementById("toasts");
  while (store.events.length) {
    const e = store.events.shift();
    const t = box.createDiv({ cls: "b-toast k-" + e.kind, text: e.text });
    setTimeout(() => t.classList.add("out"), 7000);
    setTimeout(() => t.remove(), 7600);
  }
}

function route() {
  const [, name = "accueil", arg = ""] = location.hash.split("/"); // QCM 33: the app opens on the dashboard
  if (!PAGES[name]) { location.hash = "#/accueil"; return; } // an old or mistyped link: home, with the nav in step
  const page = PAGES[name];
  const main = document.getElementById("page");
  if (current.cleanup) { try { current.cleanup(); } catch (e) { console.warn(e); } }
  main.empty();
  main.className = "b-main b-page-" + name;
  // the preparation window has no menus: an item or quest opened from it needs a way back
  if (SOLO && name !== "preparation") main.createEl("a", { cls: "b-btn b-solo-back", text: "← Préparation", attr: { href: "#/preparation" } });
  document.querySelectorAll(".b-nav-i").forEach((a) => a.classList.toggle("on", a.dataset.k === name || (name === "quete" && a.dataset.k === "quetes") || (name === "objet" && a.dataset.k === "objets") || (name === "carte" && a.dataset.k === "cartes") || (a.dataset.k === "plus" && MORE.has(name))));
  theme();
  const state = (states[name] = states[name] || {});
  current = { key: location.hash, cleanup: null, refresh: null };
  try {
    const r = page(main, decodeURIComponent(location.hash.split("/").slice(2).join("/") || arg), state);
    current = { key: location.hash, cleanup: typeof r === "function" ? r : r && r.cleanup, refresh: r && r.refresh };
  } catch (e) {
    console.error(e);
    main.createDiv({ cls: "b-empty", text: "Erreur d'affichage : " + e.message });
  }
  if (current.key !== lastKey) main.scrollTop = 0; // a new page starts at its top; a data refresh keeps your place
  lastKey = current.key;
}
let lastKey = "";

// the mode's look (colours in app.css); true when the maps must be drawn again: their plan is grey in PvP
function theme() {
  const root = document.documentElement, was = root.dataset.mode, m = (root.dataset.mode = store.settings.mode);
  document.querySelectorAll(".b-modes button").forEach((b) => b.classList.toggle("on", b.dataset.mode === m));
  return !!was && (was === "pvp") !== (m === "pvp");
}

// the preparation window (?prep): the app without its header and menus, on the preparation page only
const PREP_ID = new URLSearchParams(location.search).get("prep"), SOLO = PREP_ID !== null;

async function start() {
  if (SOLO) { store.quiet = true; document.body.classList.add("b-solo"); if (!location.hash.startsWith("#/preparation")) location.replace("#/preparation"); }
  document.body.createDiv({ cls: "b-loading", text: "Дружина — chargement…" });
  try {
    await store.load();
  } catch (e) {
    document.body.empty();
    const d = document.body.createDiv({ cls: "b-empty" });
    title(d, "Base introuvable", "Ошибка");
    d.createDiv({ text: "Première fois : double-clique « Installer.bat » dans le dossier de Druzhina, puis recharge cette page. Déjà installée : relance-la avec le raccourci « Druzhina » du bureau." });
    return;
  }
  shell();
  window.addEventListener("hashchange", route);
  // a change of data (quest finished, settings) repaints the page, except the 3D map which updates itself
  store.on((what) => {
    if (what === "toast") return toasts();
    const swap = theme();
    raidBanner(); // the level follows the mode at once
    if (what === "raid") {
      // the preparation window has done its job once the raid starts
      if (SOLO && store.raid.state === "raid") { window.close(); return; }
      raidBanner();
      if (location.hash.startsWith("#/sortie")) route();
      return;
    }
    if (current.refresh && !swap) current.refresh(); else route();
  });
  setInterval(() => { if (!document.hidden) raidBanner(); }, 1000); // the clock only ticks when it can be seen

  route();
  // 4 s while you look at it or a raid is on, 12 s when the window is hidden
  const loop = async () => {
    let busy = true;
    try {
      await store.poll().catch(() => {});
      if (SOLO && store.versions.prep && String(store.versions.prep) !== PREP_ID) { window.close(); return; } // closed or replaced from the app
      document.getElementById("offline").classList.toggle("on", !!store.offline);
      raidAlerts();
      // new version of the app (QCM 2 n°28): asked, not imposed — a bar with a button
      document.getElementById("update").classList.toggle("on", !!store.needReload);
      busy = !document.hidden || store.raid.state === "raid";
    } catch (e) {
      console.warn(e); // one bad round must not stop the polling for good
    } finally {
      setTimeout(loop, busy ? 4000 : 12000);
    }
  };
  setTimeout(loop, 4000);
}

start();
