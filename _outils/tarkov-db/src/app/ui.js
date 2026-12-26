// Small DOM toolkit of the app (same helper names as Obsidian's, so map3d.js runs in both) + shared widgets.
import { store } from "./store.js";
import { STATUS_LABEL, norm, rub, un } from "../logic.js";

const P = HTMLElement.prototype;
if (!P.createEl) {
  P.createEl = function (tag, o = {}) {
    const e = document.createElement(tag);
    if (o.cls) e.className = o.cls.trim();
    if (o.text != null) e.textContent = o.text;
    for (const k of ["href", "type", "placeholder", "value", "title"]) if (o[k] != null) e[k] = o[k];
    for (const [k, v] of Object.entries(o.attr || {})) e.setAttribute(k, v);
    this.appendChild(e);
    return e;
  };
  P.createDiv = function (o) { return this.createEl("div", o); };
  P.createSpan = function (o) { return this.createEl("span", o); };
  P.empty = function () { this.replaceChildren(); };
  P.addClass = function (c) { this.classList.add(...c.split(" ").filter(Boolean)); };
  P.removeClass = function (c) { this.classList.remove(c); };
  P.setText = function (t) { this.textContent = t; };
  P.appendText = function (t) { this.appendChild(document.createTextNode(t)); };
}

export const res = (path) => (!path ? "" : /^https?:/.test(path) ? path : "/" + path.split("/").map(encodeURIComponent).join("/"));
export const go = (hash) => { location.hash = hash; };

// wiki text in French when translated (_data/wiki-fr.json), else the English original
export const wfr = (t) => (t && store.wikiFr && store.wikiFr[t]) || t;

export function img(parent, path, cls = "", title = "") {
  const box = parent.createDiv({ cls: "b-img " + cls });
  if (path) box.createEl("img", { attr: { src: res(path), loading: "lazy", alt: title || "" } });
  if (title) box.title = title;
  return box;
}

// a wiki photo: small picture first (the wiki scales it for us), full size on click
export function photo(parent, ph, cls = "photo") {
  const full = ph.img || ph.url;
  const small = ph.img ? full : full.replace(/scale-to-width-down\/\d+/, "scale-to-width-down/360");
  const box = img(parent, small, cls, wfr(ph.cap) || "");
  box.onclick = () => {
    const big = box.classList.toggle("big");
    box.setAttribute("aria-expanded", String(big));
    box.querySelector("img").src = res(big ? full : small);
  };
  // keyboard: a photo is a button that enlarges it
  box.tabIndex = 0; box.setAttribute("role", "button"); box.setAttribute("aria-expanded", "false");
  box.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); box.onclick(); } };
  return box;
}

export function link(parent, hash, text, cls = "") {
  const a = parent.createEl("a", { cls: "b-link " + cls, text, href: "#" + hash });
  return a;
}

// FR name with the English one beside it (the user reads both, and the wiki/videos are English)
export const unTag = (parent, ...texts) => { if (un(...texts)) parent.createSpan({ cls: "b-tag un", text: "UNTAR" }); };

export function names(parent, fr, en, hash, cls = "") {
  const box = parent.createSpan({ cls: "b-names " + cls });
  if (hash) link(box, hash, fr); else box.createSpan({ text: fr });
  if (en && norm(en) !== norm(fr)) box.createSpan({ cls: "b-en", text: en });
  unTag(box, fr, en);
  return box;
}

// item picture classes: an inventory cell tinted with the game's background colour
export const ibg = (it) => " ibg" + (it && it.bg ? " ibg-" + it.bg : "");

export function itemChip(parent, id, count, opts = {}) {
  const it = store.db.items[id];
  const box = parent.createEl("a", { cls: "b-chip" + (opts.fir ? " b-fir" : "") + (it ? un(it.n, it.en) : ""), href: "#/objet/" + id });
  img(box, it && it.img, "xs" + ibg(it));
  box.createSpan({ text: (count ? count + "× " : "") + (it ? (opts.short ? it.s : it.n) : id) });
  if (it) box.title = it.n + (it.en && it.en !== it.n ? " — " + it.en : "") + (opts.fir ? " (trouvé en raid)" : "");
  return box;
}

export function trader(parent, tid, withName = true) {
  const t = store.db.traders[tid];
  if (!t) return null;
  const box = parent.createSpan({ cls: "b-trader" });
  img(box, t.img, "xs round", t.n);
  if (withName) box.createSpan({ text: t.n });
  return box;
}

export function statusBadge(parent, status) {
  return parent.createSpan({ cls: "b-st b-st-" + norm(status).replace(/\s/g, "-"), text: STATUS_LABEL[status] || status });
}

export function statusSelect(parent, qid) {
  const s = parent.createEl("select", { cls: "b-st-select" });
  const manual = (store.manual[store.settings.mode] || {})[qid];
  for (const [val, lab] of [["auto", "auto"], ["pas commencée", "pas commencée"], ["en cours", "en cours"], ["terminée", "terminée"], ["échouée", "échouée"]]) {
    s.createEl("option", { value: val, text: lab });
  }
  s.value = manual ? (manual[0] || "pas commencée") : "auto";
  s.title = "Corriger le statut (le plus récent entre TarkovTracker et ton choix l'emporte)";
  s.onclick = (e) => e.stopPropagation();
  s.onchange = () => store.setManual(qid, s.value);
  return s;
}

// one click for the usual next step of a quest: taken at the trader, or handed in
export function statusButton(parent, qid, status, label) {
  const b = parent.createEl("button", { cls: "b-x-small", text: label, attr: { "aria-label": `${label} : ${(store.db.quests[qid] || {}).n || qid}` } });
  b.onclick = (e) => { e.preventDefault(); b.disabled = true; store.setManual(qid, status).catch(() => { b.disabled = false; }); };
  return b;
}

// tick an objective, or count it up ("3 / 10"); to be put before the objective's text
export function objTick(parent, o) {
  const n = o.n || 1, [done, count] = store.objective(o.id) || [false, 0];
  const set = (c) => store.setObjectives([[o, c]]).catch(() => {});
  const box = parent.createEl("input", { cls: "b-obj-ck", type: "checkbox", attr: { "aria-label": "Fait : " + o.t } });
  box.checked = !!done;
  box.onchange = () => set(box.checked ? n : 0);
  if (n < 2 || done) return;
  const num = parent.createEl("input", { cls: "b-obj-n", type: "number", attr: { min: 0, max: n, "aria-label": `Combien sur ${n} : ${o.t}` } });
  num.value = count || 0;
  num.onchange = () => set(Number(num.value));
  parent.createSpan({ cls: "b-muted", text: `/ ${n} ` });
  parent.createEl("button", { cls: "b-x-small b-obj-plus", text: "+1", attr: { "aria-label": "Un de plus : " + o.t } }).onclick = () => set((count || 0) + 1);
}

// search + selects + checkboxes; state lives in `state`, redraw() repaints the results only (keeps focus)
export function filterBar(parent, state, fields, redraw) {
  const bar = parent.createDiv({ cls: "b-filters" });
  for (const f of fields) {
    if (f.type === "search") {
      const i = bar.createEl("input", { type: "search", placeholder: f.placeholder, value: state[f.key] || "" });
      i.oninput = () => { state[f.key] = i.value; state.limit = 0; redraw(); };
    } else if (f.type === "select") {
      const s = bar.createEl("select");
      for (const [val, lab] of f.options) s.createEl("option", { value: val, text: lab });
      s.value = state[f.key] ?? f.options[0][0];
      state[f.key] = s.value;
      s.onchange = () => { state[f.key] = s.value; state.limit = 0; redraw(); };
    } else if (f.type === "check") {
      const l = bar.createEl("label", { cls: "b-check" });
      const c = l.createEl("input", { type: "checkbox" });
      c.checked = !!state[f.key];
      l.appendText(" " + f.label);
      c.onchange = () => { state[f.key] = c.checked; state.limit = 0; redraw(); };
    }
  }
  return bar;
}

export function more(parent, state, shown, total, step, redraw) {
  if (shown >= total) return;
  const b = parent.createEl("button", { cls: "b-showmore", text: `Afficher plus (${total - shown} restants)` });
  b.onclick = () => { state.limit = (state.limit || step) + step; redraw(); };
}

// a section title with its Cyrillic echo, Bogatyr style
export function title(parent, fr, ru, tag = "h2") {
  const h = parent.createEl(tag, { cls: "b-title" });
  h.createSpan({ text: fr });
  if (ru) h.createSpan({ cls: "b-ru", text: ru });
  return h;
}

// QCM 27: rounded prices ("45 k ₽", "1,2 M ₽"); small sums stay exact
export const money = (v) => {
  if (v == null || isNaN(v)) return "";
  const a = Math.abs(v);
  if (a >= 1e6) return (v / 1e6).toFixed(1).replace(".", ",").replace(/,0$/, "") + " M ₽";
  if (a >= 1e4) return Math.round(v / 1000) + " k ₽";
  return rub(v);
};
// flea price of the market of the current mode (PvE has its own economy)
// flea price of the market of the current mode (PvE has its own economy); 0 while the flea is locked for me
// (QCM 25: not unlocked yet → every price and purchase goes through the traders)
// what an item is worth to me: the market price, else the best trader's buy-back (flea locked)
export const worth = (it) => flea(it) || (it && it.sell && it.sell[1]) || 0;
// market trend over 48 h in % for the current mode (QCM 19), shown only when it moves enough to matter
export const trend = (it) => (it && (store.settings.mode === "pve" ? it.tp : it.tr)) || 0;
export function trendTag(parent, it, min = 5) {
  const t = trend(it);
  if (Math.abs(t) < min) return;
  parent.createSpan({ cls: "b-trend " + (t > 0 ? "up" : "down"), text: `${t > 0 ? "▲" : "▼"} ${Math.abs(Math.round(t))} %`, attr: { title: "Marché sur 48 h" } });
}
// the season's flea market starts closed: open once the source has prices for it
export const fleaOpen = () => store.settings.flea && (store.settings.mode !== "saison" || !!(store.db.saison || {}).marche);
export const flea = (it) => (fleaOpen() ? market(it) : 0);
export const seasonNote = (el, text) => { if (store.settings.mode === "saison") el.createDiv({ cls: "b-warn" + un(text), text: "Saison : " + text }); };
// the market price as a measure of what an item is worth, flea unlocked or not (gains of crafts and barters)
export const market = (it) => ((store.settings.mode === "pve" && it && it.pp != null ? it.pp : store.settings.mode === "saison" && it && it.ps ? it.ps : it && it.p) || 0);

// trader price of an item, greyed with a lock when my loyalty is too low
export function buyCell(td, it) {
  if (!it.buy) return;
  trader(td, it.buy[0], false);
  td.appendText(` ${money(it.buy[1])}${it.buy[2] ? " LL" + it.buy[2] : ""}`);
  if (!store.canBuy(it.buy[0], it.buy[2])) { td.classList.add("b-locked"); td.title = "Fidélité trop basse chez ce marchand"; }
}

export function table(parent, headers, rows, cls = "") {
  const t = parent.createEl("table", { cls: "b-table " + cls });
  const tr = t.createEl("thead").createEl("tr");
  headers.forEach((h) => tr.createEl("th", { text: h }));
  const body = t.createEl("tbody");
  for (const r of rows) {
    const row = body.createEl("tr");
    for (const c of r) {
      const td = row.createEl("td");
      if (typeof c === "function") c(td); else td.setText(c == null ? "" : String(c));
    }
  }
  return t;
}

export function dur(sec) {
  if (!sec) return "";
  const h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60);
  return h ? `${h} h ${String(m).padStart(2, "0")}` : `${m} min`;
}
