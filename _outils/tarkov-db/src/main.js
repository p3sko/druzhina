// tarkov-db: the Tarkov vault as an in-game companion. Built from _outils/tarkov-db (npm run build); edit there.
// Data: _data/db.json (catalogue, written by import_tarkov.py), _data/statuts.json (quest statuses: TarkovTracker and set by hand,
// written live by sync_progression.py), Mon profil/statuts-manuels.json (statuses set by hand in these pages).
const { Plugin, MarkdownRenderChild, Notice } = require("obsidian");
import { MODES, STATUS_LABEL, norm, mergeStatus, inMode, questStatus, scavOk, itemsToFind, score, rub } from "./logic.js";
import { Map3D, KINDS, floorLabel } from "./map3d.js";

const DB = "_data/db.json";
const STATUS = "_data/statuts.json";
const MANUAL = "Mon profil/statuts-manuels.json";
const PAGES = [
  ["Prochaine sortie", "🎯 Prochaine sortie"],
  ["Toutes les quêtes", "📜 Quêtes"],
  ["Tous les objets", "📦 Objets"],
  ["Toutes les cartes", "🗺️ Cartes"],
  ["Accueil", "🏠 Accueil"],
];
const PAGE = 60;

class View extends MarkdownRenderChild {
  constructor(plugin, el, draw) { super(el); this.plugin = plugin; this.draw = draw; this.state = {}; }
  onload() { this.plugin.views.add(this); this.redraw(); }
  onunload() { this.plugin.views.delete(this); this.cleanup && this.cleanup(); }
  redraw() {
    this.cleanup && this.cleanup();
    this.cleanup = null;
    this.containerEl.empty();
    if (!this.plugin.db) {
      this.containerEl.createDiv({ cls: "tk-empty", text: this.plugin.error || "Chargement de la base…" });
      return;
    }
    try { this.draw(this, this.containerEl); } catch (e) {
      console.error("tarkov-db", e);
      this.containerEl.createDiv({ cls: "tk-empty", text: "Erreur d'affichage : " + e.message });
    }
  }
}

export default class TarkovDb extends Plugin {
  async onload() {
    this.views = new Set();
    this.settings = Object.assign({ mode: "pve", map: "customs" }, await this.loadData());
    const block = (name, fn) => this.registerMarkdownCodeBlockProcessor(name, (src, el, ctx) => {
      el.addClass("tk-root");
      ctx.addChild(new View(this, el, (v, root) => fn.call(this, v, root, src.trim())));
    });
    block("tk-nav", (v, root) => this.nav(root));
    block("tk-sortie", this.viewSortie);
    block("tk-quetes", this.viewQuetes);
    block("tk-objets", this.viewObjets);
    block("tk-cartes", this.viewCartes);
    block("tk-carte3d", (v, root, src) => { this.nav(root, true); this.map3d(v, root, src); });
    this.addCommand({ id: "ouvrir-sortie", name: "Ouvrir la prochaine sortie", callback: () => this.open("Prochaine sortie") });
    this.addRibbonIcon("crosshair", "Tarkov : prochaine sortie", () => this.open("Prochaine sortie"));
    this.app.workspace.onLayoutReady(() => this.load());
    // the sync script rewrites statuts.json while you play: pages follow without a click
    this.registerEvent(this.app.vault.on("modify", (f) => {
      if ([DB, STATUS, MANUAL].includes(f.path)) this.load();
    }));
  }

  async readJson(path, fallback) {
    try { return JSON.parse(await this.app.vault.adapter.read(path)); } catch (e) {
      if (fallback !== undefined) return fallback;
      throw e;
    }
  }

  async load() {
    try {
      this.db = await this.readJson(DB);
      this.logs = await this.readJson(STATUS, {});
      this.manual = await this.readJson(MANUAL, {});
      this.status = mergeStatus(this.logs, this.manual);
      this.error = null;
    } catch (e) {
      this.db = null;
      this.error = "Base absente : lancer python -I -X utf8 _outils/import_tarkov.py";
    }
    this.redraw();
  }

  redraw() { for (const v of this.views) v.redraw(); }
  async saveSettings() { await this.saveData(this.settings); }
  st() { return this.status[this.settings.mode] || {}; }
  res(path) { return path ? this.app.vault.adapter.getResourcePath(path) : ""; }
  open(name, e) { this.app.workspace.openLinkText(name, "", !!(e && (e.ctrlKey || e.metaKey))); }

  async setManual(qid, status) {
    const mode = this.settings.mode;
    const m = (this.manual[mode] = this.manual[mode] || {});
    if (status === "auto") delete m[qid];
    else m[qid] = [status === "pas commencée" ? null : status, Math.floor(Date.now() / 1000)];
    await this.app.vault.adapter.write(MANUAL, JSON.stringify(this.manual, null, 1));
    this.status = mergeStatus(this.logs, this.manual);
    this.redraw();
  }

  // ------------------------------------------------------------------ small UI helpers
  link(parent, name, text, cls) {
    const a = parent.createEl("a", { cls: "tk-link " + (cls || ""), text: text || name, href: "#" });
    a.onclick = (e) => { e.preventDefault(); this.open(name, e); };
    return a;
  }

  img(parent, path, cls, title) {
    const box = parent.createDiv({ cls: "tk-img " + (cls || "") });
    if (path) box.createEl("img", { attr: { src: this.res(path), loading: "lazy", alt: title || "" } });
    if (title) box.title = title;
    return box;
  }

  item(parent, id, count) {
    const it = this.db.items[id];
    const box = parent.createDiv({ cls: "tk-chip" });
    this.img(box, it && it.img, "xs");
    const label = (count ? count + "× " : "") + (it ? it.n : id);
    if (it && it.note) this.link(box, it.n, label);
    else if (it && it.wiki) box.createEl("a", { text: label, href: it.wiki });
    else box.createSpan({ text: label });
    return box;
  }

  questName(parent, qid) {
    const q = this.db.quests[qid];
    return this.link(parent, q.n, q.n, "tk-qname");
  }

  nav(root, compact) {
    const bar = root.createDiv({ cls: "tk-nav" + (compact ? " tk-nav-compact" : "") });
    const here = this.app.workspace.getActiveFile();
    for (const [page, label] of PAGES) {
      this.link(bar, page, label, here && here.basename === page ? "tk-nav-on" : "");
    }
    const modes = bar.createDiv({ cls: "tk-modes" });
    for (const [k, l] of Object.entries(MODES)) {
      const b = modes.createEl("button", { text: l, cls: this.settings.mode === k ? "tk-on" : "" });
      b.onclick = async () => { this.settings.mode = k; await this.saveSettings(); this.redraw(); };
    }
  }

  filterBar(v, parent, fields, onChange) {
    const bar = parent.createDiv({ cls: "tk-filters" });
    for (const f of fields) {
      if (f.type === "search") {
        const i = bar.createEl("input", { type: "search", placeholder: f.placeholder, value: v.state[f.key] || "" });
        i.oninput = () => { v.state[f.key] = i.value; v.state.limit = PAGE; onChange(); };
        if (v.state.focus === f.key) setTimeout(() => i.focus(), 0);
        i.onfocus = () => (v.state.focus = f.key);
      } else if (f.type === "select") {
        const s = bar.createEl("select");
        for (const [val, lab] of f.options) s.createEl("option", { value: val, text: lab });
        s.value = v.state[f.key] ?? f.options[0][0];
        s.onchange = () => { v.state[f.key] = s.value; v.state.limit = PAGE; onChange(); };
      } else if (f.type === "check") {
        const l = bar.createEl("label", { cls: "tk-check" });
        const c = l.createEl("input", { type: "checkbox" });
        c.checked = !!v.state[f.key];
        l.appendText(" " + f.label);
        c.onchange = () => { v.state[f.key] = c.checked; v.state.limit = PAGE; onChange(); };
      }
    }
    return bar;
  }

  more(v, parent, shown, total, redraw) {
    if (shown >= total) return;
    const b = parent.createEl("button", { cls: "tk-more", text: `Afficher plus (${total - shown} restants)` });
    b.onclick = () => { v.state.limit = (v.state.limit || PAGE) + PAGE; redraw(); };
  }

  statusBadge(parent, status) {
    return parent.createSpan({ cls: "tk-st tk-st-" + norm(status).replace(/\s/g, "-"), text: STATUS_LABEL[status] || status });
  }

  statusSelect(parent, qid) {
    const s = parent.createEl("select", { cls: "tk-st-select" });
    const manual = ((this.manual[this.settings.mode] || {})[qid]);
    for (const [val, lab] of [["auto", "auto (logs)"], ["pas commencée", "pas commencée"], ["en cours", "en cours"], ["terminée", "terminée"], ["échouée", "échouée"]]) {
      s.createEl("option", { value: val, text: lab });
    }
    s.value = manual ? (manual[0] || "pas commencée") : "auto";
    s.title = "Corriger le statut à la main (le plus récent entre les logs et ta correction l'emporte)";
    s.onchange = () => this.setManual(qid, s.value);
    return s;
  }

  // ------------------------------------------------------------------ quest card (raid page and quest list)
  questCard(parent, qid, opts = {}) {
    const db = this.db, q = db.quests[qid], tr = db.traders[q.tr] || {};
    const status = questStatus(db, this.st(), qid, this.settings.mode);
    const card = parent.createDiv({ cls: "tk-qcard" });
    const head = card.createDiv({ cls: "tk-qhead" });
    this.img(head, q.img, "md tk-qimg", q.n);
    const info = head.createDiv({ cls: "tk-qinfo" });
    const t = info.createDiv({ cls: "tk-qtitle" });
    this.questName(t, qid);
    if (q.kappa) t.createSpan({ cls: "tk-tag tk-kappa", text: "⭐ Kappa" });
    if (q.lk) t.createSpan({ cls: "tk-tag", text: "💡 Lightkeeper" });
    const meta = info.createDiv({ cls: "tk-qmeta" });
    const trb = meta.createDiv({ cls: "tk-trader" });
    this.img(trb, tr.img, "xs round");
    if (tr.n) this.link(trb, tr.n);
    meta.createSpan({ text: `niv. ${q.lvl}${q.eff && q.eff > q.lvl ? ` (conseillé ${q.eff})` : ""} · ${q.xp.toLocaleString("fr-FR")} XP` });
    if (q.maps.length) {
      const mp = meta.createSpan({ cls: "tk-maps" });
      q.maps.forEach((k, i) => { if (i) mp.appendText(", "); this.link(mp, db.maps[k] ? db.maps[k].n : k); });
    }
    const right = head.createDiv({ cls: "tk-qright" });
    this.statusBadge(right, status);
    this.statusSelect(right, qid);
    if (q.wiki) right.createEl("a", { cls: "tk-wiki", text: "wiki", href: q.wiki });
    if (opts.objectives !== false) {
      const ul = card.createEl("ul", { cls: "tk-objs" });
      for (const o of q.obj) {
        if (opts.map && o.m.length && !o.m.includes(opts.map)) continue;
        const li = ul.createEl("li", { cls: o.o ? "tk-opt" : "" });
        li.createSpan({ text: (o.o ? "(optionnel) " : "") + o.t });
        if (o.i.length) {
          const its = li.createDiv({ cls: "tk-chips" });
          o.i.slice(0, 3).forEach((id, i) => this.item(its, id, i === 0 && o.n > 1 ? o.n : 0));
          if (o.fir) its.createSpan({ cls: "tk-tag tk-fir", text: "FIR" });
        }
        if (scavOk(o)) li.createSpan({ cls: "tk-tag tk-scav", text: "🎒 scav OK", attr: { title: "Les objets ramenés d'un raid scav sont trouvés en raid" } });
      }
      if (q.keys.length) {
        const k = card.createDiv({ cls: "tk-chips tk-keys" });
        k.createSpan({ text: "🔑 Clés :" });
        q.keys.forEach((id) => this.item(k, id));
      }
    }
    return card;
  }

  activeQuests() {
    const st = this.st();
    return Object.keys(this.db.quests).filter((id) => (st[id] || [])[0] === "en cours" && inMode(this.db.quests[id], this.settings.mode));
  }

  // ------------------------------------------------------------------ 🎯 Prochaine sortie
  viewSortie(v, root) {
    const db = this.db;
    this.nav(root);
    const mode = MODES[this.settings.mode];
    root.createEl("h1", { cls: "tk-h1", text: `Prochaine sortie — ${mode}` });
    const active = this.activeQuests();
    if (!active.length) root.createDiv({ cls: "tk-note", text: `Aucune quête en cours en ${mode} d'après les logs. Joue une session (la synchro tourne en fond) ou corrige un statut dans 📜 Quêtes.` });
    // map picker: count of my active quests per map
    const counts = {};
    for (const id of active) for (const k of db.quests[id].maps) counts[k] = (counts[k] || 0) + 1;
    const picker = root.createDiv({ cls: "tk-mappick" });
    for (const [k, m] of Object.entries(db.maps)) {
      const b = picker.createDiv({ cls: "tk-mapbtn" + (this.settings.map === k ? " tk-on" : "") });
      b.createDiv({ cls: "tk-mapbtn-name", text: m.n });
      if (counts[k]) b.createDiv({ cls: "tk-mapbtn-count", text: `${counts[k]} quête${counts[k] > 1 ? "s" : ""}` });
      b.onclick = async () => { this.settings.map = k; await this.saveSettings(); this.redraw(); };
    }
    const key = this.settings.map in db.maps ? this.settings.map : Object.keys(db.maps)[0];
    const map = db.maps[key];
    const here = active.filter((id) => db.quests[id].maps.includes(key));
    const anywhere = active.filter((id) => !db.quests[id].maps.length);
    const grid = root.createDiv({ cls: "tk-sortie" });
    const left = grid.createDiv({ cls: "tk-sortie-map" });
    const t = left.createDiv({ cls: "tk-h2" });
    this.link(t, map.n, "🗺️ " + map.n);
    const activeNames = new Set(here.map((id) => db.quests[id].n));
    v.state.onlyMine = v.state.onlyMine ?? true;
    this.map3d(v, left, key, (m) => m.k !== "quest" || !v.state.onlyMine || activeNames.has(m.q), (bar, viewer) => {
      const l = bar.createEl("label", { cls: "tk-check" });
      const c = l.createEl("input", { type: "checkbox" });
      c.checked = v.state.onlyMine;
      l.appendText(" seulement mes quêtes en cours");
      c.onchange = () => { v.state.onlyMine = c.checked; viewer.refilter(); };
    });
    const right = grid.createDiv({ cls: "tk-sortie-side" });
    right.createDiv({ cls: "tk-h2", text: `📜 Mes quêtes sur ${map.n} (${here.length})` });
    if (!here.length) right.createDiv({ cls: "tk-note", text: "Aucune quête en cours sur cette carte." });
    here.forEach((id) => this.questCard(right, id, { map: key }));
    // items: what every active quest still asks you to bring back (a scav run can get the found-in-raid ones)
    const need = itemsToFind(db, active);
    const ids = Object.keys(need);
    if (ids.length) {
      right.createDiv({ cls: "tk-h2", text: "🎒 À ramasser (toutes cartes)" });
      const g = right.createDiv({ cls: "tk-loot" });
      for (const id of ids.sort((a, b) => need[b].need - need[a].need)) {
        const e = need[id], it = db.items[id] || {};
        const tile = g.createDiv({ cls: "tk-tile" + (e.fir ? " tk-tile-fir" : "") });
        this.img(tile, it.img, "md", it.n);
        tile.createDiv({ cls: "tk-tile-count", text: "×" + e.need });
        tile.createDiv({ cls: "tk-tile-name", text: it.s || it.n || id });
        tile.title = `${it.n}${e.fir ? " — trouvé en raid (FIR)" : ""}\nPour : ${e.quests.join(", ")}`;
        tile.onclick = (ev) => (it.note ? this.open(it.n, ev) : it.wiki && window.open(it.wiki));
      }
    }
    if (anywhere.length) {
      right.createDiv({ cls: "tk-h2", text: `🌍 Quêtes en cours sans carte précise (${anywhere.length})` });
      anywhere.forEach((id) => this.questCard(right, id));
    }
    // extracts of the chosen map, read from its marker file
    const ex = right.createDiv();
    this.readJson(map.markers, null).then((data) => {
      if (!data) return;
      const list = data.markers.filter((m) => m.k.startsWith("ex_") || m.k === "transit");
      if (!list.length) return;
      ex.createDiv({ cls: "tk-h2", text: "🚪 Extractions" });
      const ul = ex.createEl("ul", { cls: "tk-extracts" });
      for (const m of list) ul.createEl("li", { cls: "tk-ex-" + m.k, text: m.t });
    });
  }

  // ------------------------------------------------------------------ 📜 Quêtes
  viewQuetes(v, root) {
    const db = this.db;
    this.nav(root);
    root.createEl("h1", { cls: "tk-h1", text: `Quêtes — ${MODES[this.settings.mode]}` });
    const traders = [...new Set(Object.values(db.quests).map((q) => q.tr))].filter((t) => db.traders[t]).sort((a, b) => db.traders[a].n.localeCompare(db.traders[b].n));
    const results = () => {
      out.empty();
      const mode = this.settings.mode, st = this.st();
      const list = [];
      for (const [id, q] of Object.entries(db.quests)) {
        if (!inMode(q, mode)) continue;
        const s = questStatus(db, st, id, mode);
        if (v.state.status && v.state.status !== "tous" && s !== v.state.status) continue;
        if (v.state.trader && v.state.trader !== "tous" && q.tr !== v.state.trader) continue;
        if (v.state.map && v.state.map !== "toutes" && !q.maps.includes(v.state.map)) continue;
        if (v.state.kappa && !q.kappa) continue;
        if (v.state.scav && !q.obj.some(scavOk)) continue;
        const sc = score([q.n, q.en], v.state.q);
        if (!sc) continue;
        list.push([sc, q.lvl, q.n, id]);
      }
      list.sort((a, b) => b[0] - a[0] || a[1] - b[1] || a[2].localeCompare(b[2]));
      const lim = v.state.limit || PAGE;
      out.createDiv({ cls: "tk-count", text: `${list.length} quête${list.length > 1 ? "s" : ""}` });
      list.slice(0, lim).forEach(([, , , id]) => this.questCard(out, id, { objectives: !!v.state.details || !!v.state.q }));
      this.more(v, out, Math.min(lim, list.length), list.length, results);
    };
    v.state.status = v.state.status || "en cours";
    // trader portraits as filter buttons, like the in-game trader screen
    const tb = root.createDiv({ cls: "tk-traders" });
    for (const t of ["tous", ...traders]) {
      const b = tb.createDiv({ cls: "tk-trbtn" + ((v.state.trader || "tous") === t ? " tk-on" : "") });
      if (t === "tous") b.createDiv({ cls: "tk-trall", text: "Tous" });
      else { this.img(b, db.traders[t].img, "md", db.traders[t].n); b.createDiv({ cls: "tk-trname", text: db.traders[t].n }); }
      b.onclick = () => { v.state.trader = t; v.state.limit = PAGE; v.redraw(); };
    }
    this.filterBar(v, root, [
      { type: "search", key: "q", placeholder: "Rechercher une quête (FR ou EN)…" },
      { type: "select", key: "status", options: [["en cours", "En cours"], ["disponible", "Disponibles"], ["terminée", "Terminées"], ["pas commencée", "Bloquées / pas commencées"], ["échouée", "Échouées"], ["tous", "Tous les statuts"]] },
      { type: "select", key: "map", options: [["toutes", "Toutes les cartes"], ...Object.entries(db.maps).map(([k, m]) => [k, m.n])] },
      { type: "check", key: "kappa", label: "⭐ Kappa" },
      { type: "check", key: "scav", label: "🎒 faisable en scav" },
      { type: "check", key: "details", label: "objectifs" },
    ], results);
    const out = root.createDiv({ cls: "tk-list" });
    results();
  }

  // ------------------------------------------------------------------ 📦 Objets
  viewObjets(v, root) {
    const db = this.db;
    this.nav(root);
    root.createEl("h1", { cls: "tk-h1", text: "Objets" });
    const cats = [...new Set(Object.values(db.items).map((i) => i.c).filter(Boolean))].sort();
    const activeSet = new Set(this.activeQuests());
    v.state.use = v.state.use || (activeSet.size ? "mes" : "tous"); // while playing, what my quests ask for comes first
    const results = () => {
      out.empty();
      const list = [];
      for (const [id, it] of Object.entries(db.items)) {
        if (v.state.cat && v.state.cat !== "toutes" && it.c !== v.state.cat) continue;
        const uses = Object.keys(it.u || {});
        if (v.state.use === "quetes" && !uses.some((u) => !u.startsWith("planque:"))) continue;
        if (v.state.use === "mes" && !uses.some((u) => activeSet.has(u))) continue;
        if (v.state.use === "planque" && !uses.some((u) => u.startsWith("planque:"))) continue;
        if (v.state.use === "fir" && !Object.values(it.u || {}).some((x) => x[1])) continue;
        const sc = score([it.n, it.en, it.s, it.sc], v.state.q);
        if (!sc) continue;
        list.push([sc, it.n, id]);
      }
      list.sort((a, b) => b[0] - a[0] || a[1].localeCompare(b[1]));
      const lim = (v.state.limit || PAGE) * 2;
      out.createDiv({ cls: "tk-count", text: `${list.length} objet${list.length > 1 ? "s" : ""}` });
      const grid = out.createDiv({ cls: "tk-grid" });
      for (const [, , id] of list.slice(0, lim)) this.itemTile(grid, id, activeSet);
      this.more(v, out, Math.min(lim, list.length), list.length, results);
    };
    this.filterBar(v, root, [
      { type: "search", key: "q", placeholder: "Rechercher un objet (nom FR, EN ou abrégé)…" },
      { type: "select", key: "cat", options: [["toutes", "Toutes les catégories"], ...cats.map((c) => [c, c])] },
      { type: "select", key: "use", options: [["tous", "Tous"], ["mes", "Utiles à mes quêtes en cours"], ["quetes", "Demandés par une quête"], ["fir", "Demandés FIR"], ["planque", "Demandés par la planque"]] },
    ], results);
    const out = root.createDiv({ cls: "tk-list" });
    results();
  }

  itemTile(parent, id, activeSet) {
    const db = this.db, it = db.items[id];
    const tile = parent.createDiv({ cls: "tk-tile tk-tile-item" });
    this.img(tile, it.img, "lg");
    tile.createDiv({ cls: "tk-tile-short", text: it.s || "" });
    tile.createDiv({ cls: "tk-tile-name", text: it.n });
    if (it.p) tile.createDiv({ cls: "tk-tile-price", text: rub(it.p) });
    const uses = Object.entries(it.u || {});
    if (uses.length) {
      const mine = uses.some(([u]) => activeSet.has(u));
      const fir = uses.some(([, x]) => x[1]);
      tile.createDiv({ cls: "tk-tile-use" + (mine ? " tk-mine" : ""), text: (mine ? "★ " : "") + `${uses.length} usage${uses.length > 1 ? "s" : ""}${fir ? " · FIR" : ""}` });
    }
    tile.title = [it.n, it.en !== it.n ? `(${it.en})` : "", [it.c, it.sc].filter(Boolean).join(" › "),
      ...uses.map(([u, [n, fir]]) => `• ${u.startsWith("planque:") ? "Planque " + u.slice(8) : (db.quests[u] || {}).n || u} : ${n}${fir ? " FIR" : ""}`)].filter(Boolean).join("\n");
    tile.onclick = (e) => (it.note ? this.open(it.n, e) : it.wiki && window.open(it.wiki));
  }

  // ------------------------------------------------------------------ 🗺️ Cartes
  viewCartes(v, root) {
    const db = this.db;
    this.nav(root);
    root.createEl("h1", { cls: "tk-h1", text: "Cartes" });
    const active = this.activeQuests();
    const grid = root.createDiv({ cls: "tk-mapgrid" });
    for (const [k, m] of Object.entries(db.maps)) {
      const card = grid.createDiv({ cls: "tk-mapcard" });
      const pic = card.createDiv({ cls: "tk-mappic" });
      this.readJson(m.markers, null).then((d) => { if (d) pic.createEl("img", { attr: { src: this.res(d.image), loading: "lazy" } }); });
      const body = card.createDiv({ cls: "tk-mapbody" });
      this.link(body, m.n, m.n, "tk-mapname");
      const n = active.filter((id) => db.quests[id].maps.includes(k)).length;
      const all = Object.values(db.quests).filter((q) => q.maps.includes(k) && inMode(q, this.settings.mode)).length;
      body.createDiv({ cls: "tk-qmeta", text: `${n} quête${n > 1 ? "s" : ""} en cours · ${all} au total` });
      const go = body.createEl("button", { text: "🎯 Préparer une sortie ici" });
      go.onclick = async () => { this.settings.map = k; await this.saveSettings(); this.open("Prochaine sortie"); };
      pic.onclick = (e) => this.open(m.n, e);
    }
  }

  // ------------------------------------------------------------------ 3D map block / panel
  map3d(v, root, src, filter, extraControls) {
    const [key, ...args] = src.split("\n").map((s) => s.trim());
    const focus = (args.find((a) => a.startsWith("quete=")) || "").slice(6) || null;
    const map = this.db.maps[key];
    if (!map) { root.createDiv({ cls: "tk-empty", text: "Carte inconnue : " + key }); return; }
    const box = root.createDiv({ cls: "tk-3d-wrap" });
    const bar = box.createDiv({ cls: "tk-3d-bar" });
    const host = box.createDiv();
    let viewer = null, dead = false;
    v.cleanup = () => { dead = true; viewer && viewer.dispose(); };
    (async () => {
      const data = await this.readJson(map.markers);
      const svgText = await this.app.vault.adapter.read(data.image);
      if (dead) return;
      viewer = new Map3D(host, data, svgText, {
        focus,
        filter: filter || (focus ? (m) => m.k !== "quest" || m.q === focus : null),
        onOpen: (name, e) => this.open(name, e),
      });
      // floors
      const fl = bar.createDiv({ cls: "tk-3d-floors" });
      const floors = viewer.floors.length > 1 ? [["Tous les étages", -1], ...viewer.floors.map((f, i) => [floorLabel(f.name) || `Étage ${i}`, i])] : [];
      const fbtn = [];
      for (const [label, i] of floors) {
        const b = fl.createEl("button", { text: label, cls: i === -1 ? "tk-on" : "" });
        fbtn.push(b);
        b.onclick = () => { fbtn.forEach((x) => x.removeClass("tk-on")); b.addClass("tk-on"); viewer.setFloor(i); };
      }
      // marker kinds with counts
      const kinds = bar.createDiv({ cls: "tk-3d-kinds" });
      const count = {};
      for (const m of data.markers) count[m.k] = (count[m.k] || 0) + 1;
      for (const [k, d] of Object.entries(KINDS)) {
        if (!count[k]) continue;
        const l = kinds.createEl("label", { cls: "tk-kind" });
        const c = l.createEl("input", { type: "checkbox" });
        c.checked = viewer.kinds.has(k);
        l.createSpan({ cls: "tk-dot", attr: { style: `background:${d.color}` } });
        l.appendText(`${d.label} (${count[k]})`);
        c.onchange = () => viewer.toggleKind(k, c.checked);
      }
      const tools = bar.createDiv({ cls: "tk-3d-tools" });
      tools.createSpan({ text: "Hauteur ×" });
      const ex = tools.createEl("input", { type: "range", attr: { min: 1, max: 10, step: 1 } });
      ex.value = String(viewer.exag);
      ex.oninput = () => viewer.setExag(Number(ex.value));
      const reset = tools.createEl("button", { text: "Recentrer" });
      reset.onclick = () => viewer.resetView();
      if (extraControls) extraControls(tools, viewer);
      await viewer.init();
    })().catch((e) => {
      console.error("tarkov-db 3D", e);
      host.createDiv({ cls: "tk-empty", text: "Carte 3D indisponible : " + e.message });
    });
  }
}
