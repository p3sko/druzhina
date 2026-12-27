// Data of the app: catalogue + statuses + my profile files, served by _outils/serveur_app.py. Polls for changes.
import { setLoyalty, modeExits, seasonMarkers, mergeStatus, inMode, setLevel, questStatus } from "../logic.js";

// personal files whose last read failed (server hiccup, half-written file): saving one of them now would replace the
// real data with the empty fallback, so saves wait until a read succeeds again
const unread = new Set();
const get = async (path, fallback) => {
  try {
    const r = await fetch("/" + path.split("/").map(encodeURIComponent).join("/"), { cache: "no-store" });
    if (!r.ok) throw new Error(r.status);
    const v = await r.json();
    unread.delete(path);
    return v;
  } catch (e) {
    if (path.startsWith("Mon profil/")) unread.add(path);
    if (fallback !== undefined) return fallback;
    throw e;
  }
};

// two short rising notes, made on the spot (no sound file), quiet
function chime() {
  try {
    const ac = new (window.AudioContext || window.webkitAudioContext)();
    [[660, 0], [990, 0.13]].forEach(([f, t]) => {
      const o = ac.createOscillator(), g = ac.createGain();
      o.type = "triangle"; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, ac.currentTime + t);
      g.gain.exponentialRampToValueAtTime(0.12, ac.currentTime + t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + t + 0.22);
      o.connect(g).connect(ac.destination); o.start(ac.currentTime + t); o.stop(ac.currentTime + t + 0.25);
    });
    setTimeout(() => ac.close(), 800);
  } catch (e) { /* no audio: silent */ }
}

const DEFAULTS = { mode: "pve", map: "customs", panel: true, exag: 5, view: "2d", niveau: 17 };

// the furthest of several [done, count] (missing ones skipped)
const furthest = (l) => { const b = l.filter(Boolean).sort((x, y) => !!y[0] - !!x[0] || (y[1] || 0) - (x[1] || 0))[0]; return b && [b[0], b[1]]; };

export const store = {
  db: null, logs: {}, manual: {}, wiki: {}, raids: {}, myRaids: {}, myObj: {}, pins: {}, planque: {}, settings: {}, status: {}, versions: {}, re3mr: {},
  raid: { state: "menu" }, events: [], // events: [{kind, text, t}] shown as toasts (quest finished, end of the raid timer…)
  listeners: new Set(),

  async load() {
    setLoyalty(() => this.questLoyalty());
    [this.db, this.logs, this.manual, this.wiki, this.raids, this.pins, this.planque, this.settings] = await Promise.all([
      get("_data/db.json"), get("_data/statuts.json", {}), get("Mon profil/statuts-manuels.json", {}), get("_data/wiki.json", {}),
      get("_data/raids.json", {}), get("Mon profil/epingles.json", {}), get("Mon profil/planque.json", {}),
      get("Mon profil/reglages-app.json", {})]);
    this.re3mr = await get("_data/cartes/re3mr/calage.json", {}); // RE3MR's detailed art for the outdoor maps
    this.planqueTT = await get("_data/planque-tarkovtracker.json", {});
    this.ttTraders = await get("_data/marchands-tarkovtracker.json", {});
    this.history = await get("_data/historique.json", {}); // {mode: {day: [level, quests done]}}
    this.objTT = await get("_data/objectifs-tarkovtracker.json", {});
    this.issues = await get("Mon profil/issues-raids.json", {}); // {raid start: "survécu" | "mort" | "disparu"}
    this.myRaids = await get("Mon profil/raids-manuels.json", {}); // {start: raid}: the raids I start and end with a button
    this.myObj = await get("Mon profil/objectifs-manuels.json", {}); // {mode: {objective id: [done, count, epoch, undo]}} ticked in the app
    this.story = await get("_data/histoire.json", {}); // story chapters from the wiki (import_histoire.py)
    this.storyMine = await get("Mon profil/histoire.json", {}); // {mode: {chapter id: {st, done: [objective index]}}, positions}
    this.applyStoryPos();
    this.wikiFr = await get("_data/wiki-fr.json", {}); // English wiki text -> French translation
    this.ocr = await get("_data/ocr-ecran.json", {}); // hideout and objectives noted before 2026-12-22; nothing adds to it any more
    this.team = await get("_data/equipe-tarkovtracker.json", {}); // teammates' active quests (TarkovTracker)
    const news = await get("_data/nouveautes.json", []); // quests / items new between two imports (import_tarkov.py)
    this.news = Array.isArray(news) ? news : [];
    this.settings = Object.assign({}, DEFAULTS, this.settings);
    this.settings.niveaux = this.settings.niveaux || { pve: this.settings.niveau }; // before 2026-12-22 one level stood for all modes
    this.applyLevel();
    this.status = mergeStatus(this.logs, this.manual);
    this.raid = this.currentRaid();
    this.versions = await get("api/version", {});
  },

  // ZERO CONTACT: the app never looks at the game. A raid is what I say it is: started and ended by a button (Sortie page)
  allRaids() { return Object.values((this.raids || {}).raids || {}).concat(Object.values(this.myRaids || {})); },
  // states: raid = started, not ended (forgotten ones lapse 15 min after the map's timer); fin = ended less than 20 min ago
  currentRaid() {
    const r = this.allRaids().sort((a, b) => a.start.localeCompare(b.start)).pop();
    if (!r) return { state: "menu" };
    const now = Date.now() / 1000, at = (x) => Date.parse(x.replace(" ", "T")) / 1000;
    const dur = ((this.db.maps[r.map] || {}).dur || 45) * 60;
    const state = r.end ? (now - at(r.end) < 20 * 60 ? "fin" : "menu") : this.myRaids[r.start] && now - at(r.start) < dur + 15 * 60 ? "raid" : "menu";
    return { ...r, state, startEpoch: at(r.start) };
  },
  tickRaid() {
    const key = (x) => [x.state, x.map, x.start].join("|"), prev = this.raid;
    this.raid = this.currentRaid();
    if (key(prev) !== key(this.raid)) this.emit("raid");
  },
  async startRaid(side) {
    const d = new Date(), start = new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 19).replace("T", " ");
    this.myRaids[start] = { start, map: this.settings.map, mode: this.settings.mode, side, dropped: true };
    this.raidSnap = { start, map: this.settings.map, ...this.snapObjectives() };
    await this.save("raids", this.myRaids);
    this.tickRaid();
  },
  // outcome null: started by mistake, forget it
  async endRaid(outcome) {
    const r = this.myRaids[this.raid.start];
    if (!r) return;
    if (outcome) {
      const d = new Date();
      r.end = new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 19).replace("T", " ");
      r.dur = Math.round(d / 1000 - this.raid.startEpoch);
    } else delete this.myRaids[r.start];
    await this.save("raids", this.myRaids);
    if (outcome) await this.setIssue(r.start, outcome);
    this.tickRaid();
  },

  // places, bosses and locks of every map, read once when first asked (quick search, key pages)
  loadPlaces() {
    if (this.places) return Promise.resolve(this.places);
    this._placesLoading = this._placesLoading || (async () => {
      const out = [];
      for (const [k, m] of Object.entries(this.db.maps)) {
        if (k === "night-factory" || k === "ground-zero-21") continue; // same plan as Usine / Point zéro
        try {
          const d = await (await fetch("/" + m.markers.split("/").map(encodeURIComponent).join("/"))).json();
          for (const l of d.labels || []) out.push({ k: "lieu", map: k, t: l.t, en: l.en, x: l.x, y: l.y });
          for (const b of (d.markers || []).filter((x) => x.k === "boss" || x.k === "key"))
            out.push({ k: b.k, map: k, t: b.k === "key" ? b.n : b.t, n: b.n, x: b.x, y: b.y });
        } catch (e) { /* a map without markers: skip */ }
      }
      this.places = out;
      return out;
    })();
    return this._placesLoading;
  },

  notify(kind, text) {
    if (this.quiet) return; // the preparation window: the main window already rings
    this.events.push({ kind, text, t: Date.now() });
    if (kind === "quete" && this.settings.son !== false) chime(); // QCM 2 n°32: a quest done, heard even behind the game
    this.emit("toast");
  },

  // the sync script rewrites statuts.json while you play: reload only what changed, every few seconds
  async poll() {
    this.tickRaid();
    const v = await get("api/version", null);
    this.offline = !v;
    if (!v) return;
    const changed = Object.keys(v).filter((k) => v[k] !== this.versions[k]);
    if (changed.some((k) => k.startsWith("_app/")) && this.versions["_app/app.js"]) this.needReload = true; // a new build
    this.versions = v;
    if (!changed.length) return;
    const map = { "_data/statuts.json": "logs", "_data/db.json": "db", "_data/wiki.json": "wiki", "_data/raids.json": "raids",
      "Mon profil/statuts-manuels.json": "manual", "Mon profil/epingles.json": "pins", "Mon profil/planque.json": "planque",
      "_data/planque-tarkovtracker.json": "planqueTT", "_data/marchands-tarkovtracker.json": "ttTraders", "_data/objectifs-tarkovtracker.json": "objTT", "_data/ocr-ecran.json": "ocr", "_data/wiki-fr.json": "wikiFr", "_data/equipe-tarkovtracker.json": "team",
      "Mon profil/issues-raids.json": "issues", "Mon profil/raids-manuels.json": "myRaids", "Mon profil/objectifs-manuels.json": "myObj", "_data/historique.json": "history",
      "_data/histoire.json": "story", "Mon profil/histoire.json": "storyMine",
      "Mon profil/reglages-app.json": "settings" }; // settings too: a plan written elsewhere (other window, Claude) shows here
    for (const k of changed) {
      if (!map[k]) continue;
      const v2 = await get(k, undefined).catch(() => undefined);
      if (v2 === undefined) { delete this.versions[k]; continue; } // read failed: keep what we have, retry next poll
      this[map[k]] = k === "Mon profil/reglages-app.json" ? Object.assign({}, DEFAULTS, v2) : v2;
      if (k === "Mon profil/reglages-app.json") { this.settings.niveaux = this.settings.niveaux || { pve: this.settings.niveau }; this.applyLevel(); }
    }
    if (changed.includes("_data/db.json")) this.applySeason();
    if (changed.includes("_data/histoire.json") || changed.includes("Mon profil/histoire.json")) this.applyStoryPos();
    const before = this.st();
    this.status = mergeStatus(this.logs, this.manual);
    // quests that just changed status (TarkovTracker)
    const after = this.st();
    for (const [q, v] of Object.entries(after)) {
      const was = (before[q] || [])[0];
      const name = (this.db.quests[q] || {}).n || q;
      if (v[0] === "terminée" && was !== "terminée") this.notify("quete", `Quête terminée : ${name}`);
      else if (v[0] === "en cours" && !was) this.notify("info", `Nouvelle quête : ${name}`);
      else if (v[0] === "échouée" && was !== "échouée") this.notify("alerte", `Quête échouée : ${name}`);
    }
    this.emit();
  },

  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); },
  emit(what = "data") { this._lv = this._obj = null; for (const fn of this.listeners) fn(what); },

  async save(name, data) {
    if (unread.size) {
      this.notify("alerte", "Tes données n'ont pas pu être relues : rien n'est enregistré pour ne pas les écraser. Appuie sur F5.");
      throw new Error("lecture ratée : " + [...unread].join(", "));
    }
    // every caller gets the same visible failure (many only chain .then): the change stays on screen, not on disk
    let r = null;
    try { r = await fetch("/api/save?f=" + name, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }); } catch (e) { /* server down */ }
    if (!r || !r.ok) {
      this.notify("alerte", r ? `Enregistrement refusé (${r.status}) : réessaie.` : "Serveur injoignable : ton changement n'est pas enregistré.");
      throw new Error("save " + name + " failed");
    }
  },

  // the season sells and swaps other things: "buy" and "barters" are what the pages read, "_…" keeps the full data
  applySeason() {
    const db = this.db, on = this.settings.mode === "saison";
    db._barters = db._barters || db.barters;
    db.barters = db._barters.filter((b) => b.s == null || !!b.s === on);
    for (const it of Object.values(db.items)) if (it.nb) { it._buy = it._buy || it.buy; it.buy = on ? null : it._buy; }
  },
  // a map's markers, with the exits and boss chances of the mode on show
  async markers(key) {
    const mode = this.settings.mode, d = modeExits(await get(this.db.maps[key].markers), mode === "saison");
    const boss = mode === "saison" ? (this.db.saison || {}).boss : mode === "pve" ? this.db.boss_pve : null;
    return boss ? seasonMarkers(d, boss[key]) : d;
  },

  // the level of the mode on show ("niveau" is what the pages read); an unknown one hides no quest
  applyLevel() { this.applySeason(); this.settings.niveau = this.settings.niveaux[this.settings.mode] || null; setLevel(this.settings.niveau); },
  // my level in this mode, and the quests it opens at the traders
  async setMyLevel(n) {
    const mode = this.settings.mode, st = this.st(), was = this.settings.niveau;
    const open = () => Object.keys(this.db.quests).filter((id) => questStatus(this.db, st, id, mode) === "disponible");
    const before = new Set(open());
    this.settings.niveaux[mode] = Math.max(1, Math.min(79, Math.round(n))) || null;
    this.applyLevel();
    await this.save("reglages", this.settings);
    const fresh = was && this.settings.niveau > was ? open().filter((id) => !before.has(id)).map((id) => this.db.quests[id].n) : [];
    if (fresh.length) this.notify("info", `Niveau ${this.settings.niveau} : ${fresh.length} quête${fresh.length > 1 ? "s" : ""} à prendre — ${fresh.slice(0, 4).join(", ")}${fresh.length > 4 ? "…" : ""}`);
    this.emit();
  },

  async setSetting(k, v) { this.settings[k] = v; if (k === "mode") this.applyLevel(); await this.save("reglages", this.settings); this.emit(); },

  st() { return this.status[this.settings.mode] || {}; },

  // share of a quest's main objectives done, in percent
  progress(qid) {
    const objs = (this.db.quests[qid].obj || []).filter((o) => !o.o);
    return objs.length ? Math.round(objs.filter((o) => (this.objective(o.id) || [])[0]).length / objs.length * 100) : 0;
  },

  // objective progress, [done, count] or undefined: the furthest of my ticks in the app, TarkovTracker's, and what was
  // noted before 2026-12-22. A tick I took back wins over the others (the sync tells TarkovTracker).
  objective(id, snap) {
    const src = snap || (this._obj = this._obj && this._obj.m === this.settings.mode ? this._obj : { m: this.settings.mode, ...this.snapObjectives() }), my = src.my[id];
    return my && my[3] ? [my[0], my[1]] : furthest([my, src.tt[id], src.oc[id]]);
  },
  snapObjectives() {
    const m = this.settings.mode;
    return { tt: { ...((this.objTT || {})[m] || {}) }, oc: { ...(((this.ocr || {}).objectifs || {})[m] || {}) }, my: { ...(this.myObj[m] || {}) } };
  },
  // list: [[objective, count]]; the count reaching what the objective asks makes it done
  async setObjectives(list) {
    const m = this.settings.mode, mine = (this.myObj[m] = this.myObj[m] || {}), src = this.snapObjectives();
    for (const [o, count] of list) {
      const n = o.n || 1, c = Math.max(0, Math.min(n, Math.round(count) || 0)), v = [c >= n, c];
      const other = furthest([src.tt[o.id], src.oc[o.id]]);
      mine[o.id] = [...v, Math.floor(Date.now() / 1000), other && (other[0] ? !v[0] : other[1] > c) ? 1 : 0];
    }
    await this.save("objectifs", this.myObj);
    this.emit();
  },

  async setIssue(start, outcome) { this.issues[start] = outcome; await this.save("issues", this.issues); this.emit(); },

  // hideout levels of the current mode, {station id: [level, source]}: the newest of TarkovTracker (oldest by rule),
  // a level noted before 2026-12-22, and my choice in the app ([level, time]; a bare number is an old entry: always wins)
  levelSources() {
    const m = this.settings.mode;
    // asked once per item on the Objets page: computed once per data change (emit clears it)
    if (this._lv && this._lv.m === m) return this._lv.src;
    const out = {}, when = {};
    const put = (src, all) => Object.entries(all || {}).forEach(([sid, v]) => {
      const [lv, t] = Array.isArray(v) ? v : [v, src === "tt" ? 0 : Infinity];
      if (!(sid in when) || t >= when[sid]) { out[sid] = [lv, src]; when[sid] = t; }
    });
    put("tt", (this.planqueTT || {})[m]);
    put("capture", ((this.ocr || {}).planque || {})[m]);
    put("app", (this.planque || {})[m]);
    this._lv = { m, src: out, lv: Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v[0]])) };
    return out;
  },
  levels() { this.levelSources(); return this._lv.lv; },

  // my story progress in the current mode (set by hand: no source tracks the chapters)
  // positions I corrected on the map ("chapter id|objective index" -> {map, x, y}) win over the guessed ones
  applyStoryPos() {
    const fix = (this.storyMine || {}).positions || {};
    for (const ch of (this.story || {}).chapitres || []) ch.objs.forEach((o, i) => {
      const f = fix[ch.id + "|" + i];
      if (f) o.pos = { map: f.map, x: f.x, y: f.y, near: f.near || (o.pos && o.pos.map === f.map && o.pos.near) || "position corrigée", fixed: true };
    });
  },
  async setStoryPos(refs, pos) {
    const positions = { ...((this.storyMine || {}).positions || {}) };
    for (const r of refs) positions[r] = pos;
    this.storyMine = { ...(this.storyMine || {}), positions };
    await this.save("histoire", this.storyMine);
    this.applyStoryPos();
    this.emit();
  },
  chapter(id) { return ((this.storyMine || {})[this.settings.mode] || {})[id] || { st: "", done: [] }; },
  async setChapter(id, ch) {
    const m = this.settings.mode;
    this.storyMine = { ...(this.storyMine || {}), [m]: { ...((this.storyMine || {})[m] || {}), [id]: ch } };
    await this.save("histoire", this.storyMine);
    this.emit();
  },

  // trader loyalty of the current mode: my estimate, then TarkovTracker's, then mine set in the app on top
  // loyalty for the list of quests to take; null (hides nothing) while my level is unknown
  questLoyalty() {
    if (!this.settings.niveau) return null;
    const k = [this.settings, this.status, this.ttTraders, this.settings.mode, this.settings.niveau, this.settings.ll];
    if (!this._ql || k.some((x, i) => x !== this._ql.k[i])) this._ql = { k, v: this.traderLevels() };
    return this._ql.v;
  },
  traderLevels() {
    const m = this.settings.mode;
    return { ...this.estimatedLL(), ...((this.ttTraders || {})[m] || {}), ...(((this.settings.ll || {})[m]) || {}) };
  },
  // loyalty estimated from my level and the reputation my finished quests gave; roubles spent are not known,
  // so a level that also asks for them may be one too high: the settings can correct it
  estimatedLL() {
    const db = this.db, m = this.settings.mode, lvl = this.settings.niveau || 0, st = this.st();
    const key = [m, lvl, this.status].join("|");
    if (this._ll && this._ll.key === key && this._ll.st === this.status) return this._ll.v;
    const rep = {}, taken = {}; // a quest I have proves the loyalty it asked for
    for (const [id, v] of Object.entries(st)) { const q = db.quests[id]; if (q && v[0]) taken[q.tr] = Math.max(taken[q.tr] || 1, q.ll || 1); }
    for (const [id, q] of Object.entries(db.quests))
      if (inMode(q, m) && (st[id] || [])[0] === "terminée") for (const [t, v] of q.rep || []) rep[t] = (rep[t] || 0) + v;
    const v = {};
    for (const [t, tr] of Object.entries(db.traders)) {
      if (!(tr.lv || []).length || /fence|lightkeeper|ref/i.test(tr.n)) continue; // other loyalty systems
      let n = Math.min(taken[t] || 1, tr.lv.length);
      while (n < tr.lv.length && lvl >= tr.lv[n][0] && (rep[t] || 0) + 1e-9 >= tr.lv[n][1]) n++;
      v[t] = n;
    }
    this._ll = { key, st: this.status, v, rep };
    return v;
  },
  // without any level known, everything stays "buyable" (as before) rather than locked
  canBuy(tr, ll) {
    const L = this.traderLevels();
    return !Object.keys(L).length || (L[tr] || 1) >= (ll || 1);
  },
  async setTraderLevel(tr, lv) {
    const ll = { ...(this.settings.ll || {}) }, m = this.settings.mode;
    ll[m] = { ...(ll[m] || {}) };
    if (lv) ll[m][tr] = lv; else delete ll[m][tr];
    await this.setSetting("ll", ll);
  },

  async setManual(qid, status) {
    const mode = this.settings.mode;
    const m = (this.manual[mode] = this.manual[mode] || {});
    if (status === "auto") delete m[qid];
    else m[qid] = [status === "pas commencée" ? null : status, Math.floor(Date.now() / 1000)];
    await this.save("manuels", this.manual);
    this.status = mergeStatus(this.logs, this.manual);
    this.emit();
  },

  activeQuests() {
    const st = this.st(), mode = this.settings.mode;
    return Object.keys(this.db.quests).filter((id) => (st[id] || [])[0] === "en cours" && inMode(this.db.quests[id], mode));
  },
};
