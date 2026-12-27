// Quest list (compact, like the in-game Quests screen) and one quest's wiki-like page.
import { store } from "../store.js";
import { tierDone, inMode, questStatus, scavOk, score, MODES } from "../../logic.js";
import { img, ibg, wfr, link, names, itemChip, trader, statusBadge, statusSelect, statusButton, objTick, filterBar, more, title, money, unTag } from "../ui.js";
import { progressBar, prepareRaid } from "./cartes.js";
import { photo } from "../ui.js";
import { BUILD_STATS } from "./autres.js";

const STEP = 80;

export function pageQuetes(main, arg, state) {
  const db = store.db;
  title(main, `Quêtes — ${MODES[store.settings.mode]}`, "Задания", "h1");
  const nCh = ((store.story || {}).chapitres || []).length;
  if (nCh) link(main, "/histoire", `Histoire : ${nCh} chapitres (${((store.story || {}).chapitres || []).filter((c) => store.chapter(c.id).st === "en cours").length} en cours) →`);
  const traders = [...new Set(Object.values(db.quests).map((q) => q.tr))].filter((t) => db.traders[t])
    .sort((a, b) => db.traders[a].n.localeCompare(db.traders[b].n));
  const tb = main.createDiv({ cls: "b-traders" });
  const drawTraders = () => {
    tb.empty();
    for (const t of ["tous", ...traders]) {
      const b = tb.createEl("button", { cls: "b-trbtn" + ((state.trader || "tous") === t ? " on" : "") });
      if (t === "tous") b.createDiv({ cls: "b-trall", text: "Tous" });
      else { img(b, db.traders[t].img, "md", db.traders[t].n); b.createDiv({ cls: "b-trname", text: db.traders[t].n }); }
      b.onclick = () => { state.trader = t; state.limit = 0; drawTraders(); draw(); };
    }
  };
  drawTraders();
  state.status = state.status || "en cours";
  filterBar(main, state, [
    { type: "search", key: "q", placeholder: "Rechercher une quête (FR ou EN)…" },
    { type: "select", key: "status", options: [["en cours", "En cours"], ["disponible", "Disponibles"], ["terminée", "Terminées"], ["pas commencée", "Bloquées"], ["échouée", "Échouées"], ["tous", "Tous les statuts"]] },
    { type: "select", key: "map", options: [["toutes", "Toutes les cartes"], ...Object.entries(db.maps).map(([k, m]) => [k, m.n])] },
    { type: "check", key: "kappa", label: "Kappa" },
    { type: "check", key: "scav", label: "Faisable en scav" },
    { type: "select", key: "vue", options: [["liste", "Vue : liste"], ["arbre", "Vue : arbre des quêtes"]] },
  ], () => draw());
  // my level: quests above it are not offered yet ("Bloquées")
  const lv = main.querySelector(".b-filters").createEl("label", { cls: "b-check" });
  lv.appendText("Mon niveau ");
  const lvi = lv.createEl("input", { type: "number", attr: { min: 1, max: 79, style: "width:56px" } });
  lvi.value = store.settings.niveau || "";
  lvi.onchange = () => store.setMyLevel(Number(lvi.value)).catch(() => {});
  const out = main.createDiv();
  const draw = () => {
    out.empty();
    const mode = store.settings.mode, st = store.st();
    if (state.vue === "arbre") return drawTree(out, state, mode, st);
    const list = [];
    for (const [id, q] of Object.entries(db.quests)) {
      if (!inMode(q, mode)) continue;
      const s = questStatus(db, st, id, mode);
      if (state.status !== "tous" && s !== state.status) continue;
      if (state.trader && state.trader !== "tous" && q.tr !== state.trader) continue;
      if (state.map && state.map !== "toutes" && !q.maps.includes(state.map)) continue;
      if (state.kappa && !q.kappa) continue;
      if (state.scav && !q.obj.some(scavOk)) continue;
      const sc = score([q.n, q.en], state.q);
      if (!sc) continue;
      list.push({ id, q, s, sc });
    }
    // QCM 21: by map (first map of the quest; "any location" last), then level
    const mapOf = (q) => (q.maps.length ? db.maps[q.maps[0]]?.n || q.maps[0] : "~");
    list.sort((a, b) => b.sc - a.sc || mapOf(a.q).localeCompare(mapOf(b.q), "fr") || a.q.lvl - b.q.lvl);
    const lim = state.limit || STEP;
    out.createDiv({ cls: "b-count", text: `${list.length} quête${list.length > 1 ? "s" : ""}` });
    const t = out.createEl("table", { cls: "b-table b-qtable" });
    const hr = t.createEl("thead").createEl("tr");
    ["Marchand", "Quête", "Zone", "Niv.", "Statut", "Objets FIR", ""].forEach((h) => hr.createEl("th", { text: h }));
    const body = t.createEl("tbody");
    for (const { id, q, s } of list.slice(0, lim)) {
      const r = body.createEl("tr", { cls: "b-row-" + s.replace(/\s/g, "-") });
      r.onclick = () => (location.hash = "#/quete/" + id);
      const c0 = r.createEl("td", { cls: "b-td-tr" });
      img(c0, db.traders[q.tr]?.img, "sm", db.traders[q.tr]?.n);
      const c1 = r.createEl("td");
      names(c1, q.n, q.en, "/quete/" + id, "b-qname");
      if (q.kappa) c1.createSpan({ cls: "b-tag kappa", text: "Kappa" });
      if (q.lk) c1.createSpan({ cls: "b-tag", text: "LK" });
      r.createEl("td", { cls: "b-muted", text: q.maps.map((k) => db.maps[k]?.n || k).join(", ") || (q.mx || []).join(", ") || "Toutes" });
      r.createEl("td", { text: String(q.lvl) });
      const c4 = r.createEl("td");
      statusBadge(c4, s);
      progressBar(c4, id);
      const c5 = r.createEl("td");
      const fir = q.obj.filter((o) => o.fir && o.i.length && o.k === "giveItem");
      if (fir.length) { const c = c5.createDiv({ cls: "b-chips" }); fir.slice(0, 3).forEach((o) => itemChip(c, o.i[0], o.n, { fir: true, short: true })); }
      statusSelect(r.createEl("td"), id);
    }
    more(out, state, Math.min(lim, list.length), list.length, STEP, draw);
  };
  draw();
  return { refresh: draw };
}

export function pageQuete(main, id) {
  const db = store.db, q = db.quests[id];
  if (!q) { main.createDiv({ cls: "b-empty", text: "Quête inconnue." }); return; }
  const mode = store.settings.mode, st = store.st();
  const s = questStatus(db, st, id, mode);
  const head = main.createDiv({ cls: "b-qhero" });
  img(head, q.img, "hero", q.n);
  const info = head.createDiv({ cls: "b-qhero-i" });
  const h = info.createEl("h1", { cls: "b-title" });
  h.createSpan({ text: q.n });
  if (q.en && q.en !== q.n) h.createSpan({ cls: "b-ru", text: q.en });
  const meta = info.createDiv({ cls: "b-meta" });
  trader(meta, q.tr);
  meta.createSpan({ text: `Niveau ${q.lvl}${q.eff && q.eff > q.lvl ? ` (conseillé ${q.eff})` : ""}` });
  meta.createSpan({ text: `${q.xp.toLocaleString("fr-FR")} XP` });
  meta.createSpan({ text: q.so ? "Saison" : { both: "PvP + PvE", pvp: "PvP", pve: "PvE" }[q.mode] });
  if (q.kappa) meta.createSpan({ cls: "b-tag kappa", text: "Kappa" });
  unTag(meta, q.n, ...q.obj.map((o) => o.t));
  if (q.lk) meta.createSpan({ cls: "b-tag", text: "Lightkeeper" });
  if (!q.maps.length && (q.mx || []).length) meta.createSpan({ cls: "b-tag", text: q.mx.join(", ") + " · pas de plan" });
  const sr = info.createDiv({ cls: "b-meta" });
  statusBadge(sr, s);
  statusSelect(sr, id);
  if (s === "disponible") statusButton(sr, id, "en cours", "Prise");
  if (s === "en cours") statusButton(sr, id, "terminée", "Rendue au marchand");
  if (q.wiki) sr.createEl("a", { cls: "b-link", text: "Page du wiki ↗", href: q.wiki, attr: { target: "_blank" } });
  if (q.maps.length) {
    const m = info.createDiv({ cls: "b-meta" });
    for (const k of q.maps) link(m, `/carte/${k}?quete=${id}`, "Voir sur " + (db.maps[k]?.n || k), "b-btn");
    // fewer clicks: tick it in that map's raid plan and open the Sortie page
    if (s === "en cours")
      for (const k of q.maps.filter((k) => k !== "night-factory" && k !== "ground-zero-21"))
        m.createEl("button", { cls: "b-btn b-btn-main", text: "Préparer un raid " + (db.maps[k]?.n || k) }).onclick = () => prepareRaid(k, id);
  }

  const cols = main.createDiv({ cols: "", cls: "b-cols" });
  const left = cols.createDiv(), right = cols.createDiv();
  title(left, "Objectifs", "Цели", "h2");
  const ul = left.createEl("ul", { cls: "b-objs big" });
  for (const o of q.obj) {
    const li = ul.createEl("li", { cls: o.o ? "opt" : "" });
    if ((store.objective(o.id) || [])[0]) li.classList.add("done");
    objTick(li, o);
    li.createSpan({ text: (o.o ? "(optionnel) " : "") + o.t });
    if (o.i.length) {
      const c = li.createDiv({ cls: "b-chips" });
      o.i.slice(0, o.k === "buildWeapon" ? 12 : 4).forEach((iid, i) => itemChip(c, iid, i === 0 && o.n > 1 ? o.n : 0, { fir: o.fir }));
    }
    if (o.build) li.createDiv({ cls: "b-muted", text: Object.entries(o.build).map(([k, [op, v]]) => { const [n, u] = BUILD_STATS[k] || [k, ""]; return `${n} ${op.replace(">=", "≥").replace("<=", "≤")} ${v}${u}`; }).join(" · ") });
    if (scavOk(o)) li.createSpan({ cls: "b-tag scav", text: "scav OK" });
  }
  if (q.keys.length) {
    title(left, "Clés", "Ключи", "h3");
    const c = left.createDiv({ cls: "b-chips" });
    q.keys.forEach((k) => itemChip(c, k));
  }
  const w = (store.wiki.quests || {})[id];
  if (w && (w.guide || []).length) {
    title(left, "Guide (wiki)", "Руководство", "h2");
    const g = left.createEl("ol", { cls: "b-guide" });
    w.guide.forEach((l) => g.createEl("li", { text: wfr(l) }));
  }
  if (w && (w.photos || []).length) {
    title(left, "Photos des emplacements", "Фото", "h2");
    const g = left.createDiv({ cls: "b-photos" });
    for (const p of w.photos) {
      const fig = g.createEl("figure");
      photo(fig, p);
      if (p.cap) fig.createEl("figcaption", { text: wfr(p.cap) });
    }
  } else if (!w) {
    left.createDiv({ cls: "b-muted", text: "Guide et photos du wiki : lancer python -I -X utf8 _outils/import_wiki.py" });
  }

  title(right, "Récompenses", "Награды", "h2");
  const rw = right.createDiv({ cls: "b-rewards" });
  for (const [iid, n] of q.rew || []) {
    const it = db.items[iid] || {};
    const a = rw.createEl("a", { cls: "b-reward", href: "#/objet/" + iid });
    img(a, it.img, "md" + ibg(it));
    a.createDiv({ text: (iid === "5449016a4bdc2d6f028b456f" ? money(n) : n > 1 ? n + "× " : "") + (iid === "5449016a4bdc2d6f028b456f" ? "" : it.s || it.n || "") });
    a.title = it.n || iid;
  }
  for (const [tr, v] of q.rep || []) {
    const d = rw.createDiv({ cls: "b-reward" });
    trader(d, tr, false);
    d.createDiv({ text: `réputation ${v > 0 ? "+" : ""}${v}` });
  }
  if (q.ll > 1 || q.nq) { // what the trader asks before offering it
    title(right, "Pour l'obtenir", null, "h2");
    const d = right.createDiv({ cls: "b-rrow" });
    trader(d, q.tr);
    const have = store.traderLevels()[q.tr], n = tierDone(db, st, q);
    d.createSpan({ cls: "b-tag" + (have && have < q.ll ? " b-alert" : ""), text: `fidélité ${q.ll || 1}` + (have ? ` (toi : ${have})` : "") });
    if (q.nq) d.createSpan({ cls: "b-tag" + (n < q.nq ? " b-alert" : ""), text: `quêtes de fidélité ${q.ll || 1} terminées : ${Math.min(n, q.nq)}/${q.nq}` });
  }
  title(right, "Arbre des prérequis", "Древо", "h2");
  const tree = right.createDiv({ cls: "b-tree" });
  const chain = (qid, depth, seen) => {
    for (const p of db.quests[qid]?.pre || []) {
      if (!db.quests[p] || seen.has(p)) continue;
      seen.add(p);
      chain(p, depth + 1, seen);
      treeRow(tree, p, depth, st, mode);
    }
  };
  chain(id, 1, new Set());
  const me = tree.createDiv({ cls: "b-tree-r me" });
  me.createSpan({ text: "▶ " + q.n });
  const next = Object.entries(db.quests).filter(([, x]) => (x.pre || []).includes(id) && inMode(x, mode));
  if (next.length) {
    right.createDiv({ cls: "b-muted", text: "Débloque :" });
    for (const [nid] of next) treeRow(right, nid, 0, st, mode);
  }
}

// QCM 13: every chain of a trader, each quest under the one that unlocks it (shown once, under its first parent);
// a branch whose quests are all done folds into one line
function drawTree(out, state, mode, st) {
  const db = store.db, qs = Object.entries(db.quests).filter(([, q]) => inMode(q, mode));
  const kids = {};
  for (const [id, q] of qs) for (const p of q.pre || []) (kids[p] = kids[p] || []).push(id);
  const byLvl = (a, b) => db.quests[a].lvl - db.quests[b].lvl;
  const traders = [...new Set(qs.map(([, q]) => q.tr))].filter((t) => db.traders[t] && (!state.trader || state.trader === "tous" || t === state.trader));
  out.createDiv({ cls: "b-muted", text: "Chaque quête est rangée sous celle qui la débloque. Les branches entièrement terminées sont repliées." });
  for (const tr of traders) {
    const mine = new Set(qs.filter(([, q]) => q.tr === tr).map(([id]) => id));
    const roots = [...mine].filter((id) => !(db.quests[id].pre || []).some((p) => mine.has(p))).sort(byLvl);
    const box = out.createEl("details", { cls: "b-sec b-fold", attr: state.trader === tr || traders.length === 1 ? { open: "" } : {} });
    const sm = box.createEl("summary");
    trader(sm, tr);
    const left = [...mine].filter((id) => questStatus(db, st, id, mode) !== "terminée").length;
    sm.createSpan({ cls: "b-muted", text: ` ${left} restante${left > 1 ? "s" : ""} / ${mine.size}` });
    const seen = new Set();
    const allDone = (id, s = new Set()) => { if (s.has(id)) return true; s.add(id); return questStatus(db, st, id, mode) === "terminée" && (kids[id] || []).filter((k) => mine.has(k)).every((k) => allDone(k, s)); };
    const walk = (id, depth, parent) => {
      if (seen.has(id)) return;
      seen.add(id);
      const sub = (kids[id] || []).filter((k) => mine.has(k) && !seen.has(k)).sort(byLvl);
      if (sub.length && allDone(id)) {
        const r = parent.createDiv({ cls: "b-tree-r done", attr: { style: `padding-left:${depth * 14}px` } });
        statusBadge(r, "terminée");
        link(r, "/quete/" + id, db.quests[id].n);
        r.createSpan({ cls: "b-muted", text: ` + ${countUnder(id, kids, mine)} terminée(s)` });
        markSeen(id, kids, mine, seen);
        return;
      }
      treeRow(parent, id, depth, st, mode);
      for (const k of sub) walk(k, depth + 1, parent);
    };
    for (const r of roots) walk(r, 0, box);
  }
}
function countUnder(id, kids, mine, s = new Set()) {
  for (const k of kids[id] || []) if (mine.has(k) && !s.has(k)) { s.add(k); countUnder(k, kids, mine, s); }
  return s.size;
}
function markSeen(id, kids, mine, seen) {
  for (const k of kids[id] || []) if (mine.has(k) && !seen.has(k)) { seen.add(k); markSeen(k, kids, mine, seen); }
}

// QCM 14: the four endings, decided in the last chapter "The Ticket" (summary of the wiki's Endings page, 2026-12;
// shortcut: hand-written, update it if the wiki's endings change)
const ENDINGS = [
  ["Sauveur", "Savior", "Accepter l'offre de Kerman, accepter de chercher les preuves contre TerraGroup et remettre toutes les preuves majeures.", "+320 000 XP · 40 000 $ en PvE · caisses et armes rares · décor de planque, brassard, plaque"],
  ["Débiteur", "Debtor", "Accepter l'offre de Kerman et chercher les preuves, mais refuser d’en remettre plus de 2.", "+224 000 XP · 30 000 € en PvE · caisses et armes rares · décor de planque, brassard, plaque"],
  ["Déchu", "Fallen", "Accepter l'offre de Kerman mais refuser de chercher les preuves contre TerraGroup.", "+272 000 XP · 3 M ₽ en PvE · caisse à argent · décor de planque, brassard, plaque"],
  ["Survivant", "Survivor", "Refuser l'offre de Kerman.", "+192 000 XP · décor de planque, brassard, plaque (pas d'argent ni d'armes)"],
];
function endings(main) {
  const d = main.createEl("details", { cls: "b-sec b-fold" });
  title(d.createEl("summary"), "Fins possibles", "Концовки", "h2");
  d.createDiv({ cls: "b-muted", text: "Le choix se fait dans le dernier chapitre, « Le Ticket ». Avant cela, donner ou garder la mallette blindée de Prapor (Tombé du ciel) change le chemin, et la preuve majeure du chapitre « Ils sont déjà là » change la branche des preuves. Les choix sont définitifs." });
  for (const [fr, en, how, rew] of ENDINGS) {
    const r = d.createDiv({ cls: "b-ending" });
    r.createSpan({ cls: "b-qname", text: fr });
    r.createSpan({ cls: "b-muted", text: " " + en });
    r.createDiv({ text: how });
    r.createDiv({ cls: "b-muted", text: rew });
  }
  d.createEl("a", { cls: "b-link", text: "Page Endings du wiki ↗", href: "https://escapefromtarkov.fandom.com/wiki/Endings", attr: { target: "_blank" } });
}

function treeRow(parent, qid, depth, st, mode) {
  const db = store.db;
  const r = parent.createDiv({ cls: "b-tree-r", attr: { style: `padding-left:${depth * 14}px` } });
  if (depth) r.createSpan({ cls: "b-tree-l", text: "└ " });
  if (store.settings.niveau && db.quests[qid].lvl > store.settings.niveau) r.createSpan({ cls: "b-tag", text: "niv. " + db.quests[qid].lvl });
  statusBadge(r, questStatus(db, st, qid, mode));
  link(r, "/quete/" + qid, db.quests[qid].n);
}

// ---------------------------------------------------------------- story chapters (wiki; progress ticked by hand)
const CH_ST = [["", "Pas commencé"], ["en cours", "En cours"], ["terminé", "Terminé"]];
export const chapterName = (c) => c.fr || wfr(c.en);

export function pageHistoire(main) {
  const chs = (store.story || {}).chapitres || [];
  title(main, `Histoire — ${MODES[store.settings.mode]}`, "Сюжет", "h1");
  main.createDiv({ cls: "b-muted", text: "Chapitres de l'histoire, tirés du wiki (ni tarkov.dev ni TarkovTracker ne les suivent) : coche ton avancement ici. Les objectifs liés à une carte apparaissent aussi sur la page Sortie de cette carte." });
  if (!chs.length) { main.createDiv({ cls: "b-empty", text: "Chapitres pas encore importés (import_histoire.py)." }); return; }
  endings(main);
  const order = { "en cours": 0, "": 1, "terminé": 2 };
  for (const c of [...chs].sort((a, b) => order[store.chapter(a.id).st] - order[store.chapter(b.id).st] || chapterName(a).localeCompare(chapterName(b)))) {
    const mine = store.chapter(c.id), main_ = c.objs.map((o, i) => [o, i]).filter(([o]) => !o.opt);
    const card = main.createDiv({ cls: "b-chapter" + (mine.st === "terminé" ? " done" : "") });
    const h = card.createDiv({ cls: "b-meta" });
    h.createSpan({ cls: "b-qname", text: chapterName(c) });
    if (chapterName(c) !== c.en) h.createSpan({ cls: "b-muted", text: c.en });
    const sel = h.createEl("select");
    CH_ST.forEach(([v, l]) => sel.createEl("option", { value: v, text: l }));
    sel.value = mine.st || "";
    sel.onchange = () => store.setChapter(c.id, { ...mine, st: sel.value });
    const n = main_.filter(([, i]) => mine.done.includes(i)).length;
    h.createSpan({ cls: "b-tag", text: `${n}/${main_.length} objectifs` });
    if (c.maps.length) {
      const m = card.createDiv({ cls: "b-chips" });
      c.maps.forEach((k) => link(m, "/carte/" + k, (store.db.maps[k] || {}).n || k));
    }
    if (c.desc) card.createDiv({ cls: "b-quote", text: wfr(c.desc) });
    if (c.req) card.createDiv({ cls: "b-muted", text: "Déblocage : " + wfr(c.req) });
    // QCM 14: the next objective to do, with its guide paragraph, on top of a chapter in progress
    const nextI = c.objs.findIndex((o, i) => !o.opt && !mine.done.includes(i));
    if (mine.st === "en cours" && nextI >= 0) {
      const o = c.objs[nextI], nx = card.createDiv({ cls: "b-story-next" });
      nx.createSpan({ cls: "m2-next-k", text: "Prochaine étape" });
      nx.appendText(" " + wfr(o.t));
      if (o.pos) link(nx, `/carte/${o.pos.map}?lieu=${o.pos.x.toFixed(4)},${o.pos.y.toFixed(4)}`, ` → ${store.db.maps[o.pos.map]?.n}, vers ${o.pos.near}`);
      if (o.g != null) c.guide[o.g].p.forEach((p) => nx.createEl("p", { text: wfr(p) }));
    }
    // objectives: open for a chapter in progress, folded for the others
    const od = card.createEl("details", { cls: "b-ll", attr: mine.st === "en cours" ? { open: "" } : {} });
    od.createEl("summary", { text: `Objectifs (${c.objs.length})` });
    const ul = od.createEl("ul", { cls: "b-objs b-story" });
    c.objs.forEach((o, i) => {
      const li = ul.createEl("li", { cls: (o.sub ? "sub " : "") + (o.opt ? "opt " : "") + (mine.done.includes(i) ? "done" : "") });
      const cb = li.createEl("input", { type: "checkbox" });
      cb.checked = mine.done.includes(i);
      cb.onchange = () => {
        const done = new Set(mine.done);
        cb.checked ? done.add(i) : done.delete(i);
        store.setChapter(c.id, { st: mine.st || "en cours", done: [...done] });
      };
      li.appendText(" " + wfr(o.t));
      // fewer clicks (QCM 39): tick this one and every main objective before it, the chapters being mostly in order
      if (!mine.done.includes(i) && i > 0 && c.objs.slice(0, i).some((x, j) => !x.opt && !mine.done.includes(j))) {
        const b = li.createEl("button", { cls: "b-mini", text: "✓ jusqu'ici", attr: { title: "Cocher cet objectif et tous les précédents" } });
        b.onclick = () => store.setChapter(c.id, { st: mine.st || "en cours", done: [...new Set([...mine.done, ...c.objs.map((x, j) => j).filter((j) => j <= i && (!c.objs[j].opt || j === i))])] });
      }
      if (o.opt) li.createSpan({ cls: "b-tag", text: "facultatif" });
      o.maps.forEach((k) => li.createSpan({ cls: "b-tag", text: (store.db.maps[k] || {}).n || k }));
      if (o.pos) link(li, `/carte/${o.pos.map}?lieu=${o.pos.x.toFixed(4)},${o.pos.y.toFixed(4)}`, "📍", "b-tag").title = `Environ : ${o.pos.near} (${store.db.maps[o.pos.map]?.n})`;
      if (o.g != null && c.guide[o.g].p.length) {
        const d = li.createEl("details", { cls: "b-obj-guide" });
        d.createEl("summary", { text: "comment faire" });
        c.guide[o.g].p.forEach((p) => d.createEl("p", { text: wfr(p) }));
      }
    });
    if (c.guide.length) {
      const d = card.createEl("details", { cls: "b-ll" });
      d.createEl("summary", { text: `Guide du wiki (${c.guide.length} étapes)` });
      for (const g of c.guide) {
        d.createEl("h4", { text: wfr(g.h) });
        g.p.forEach((p) => d.createEl("p", { text: wfr(p) }));
      }
      d.createEl("a", { cls: "b-link", text: "Page du wiki ↗", href: c.wiki, attr: { target: "_blank" } });
    }
  }
}
