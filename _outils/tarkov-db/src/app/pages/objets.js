// Items as an inventory grid (each item takes its real number of cells) and one item's page: keep or sell, where used.
import { store } from "../store.js";
import { lootOf } from "./cartes.js";
import { score, questStatus, inMode, MODES } from "../../logic.js";
import { img, ibg, link, names, itemChip, trader, statusBadge, filterBar, more, title, money, table, flea, fleaOpen, worth, trendTag, buyCell, wfr, unTag } from "../ui.js";

const STEP = 300;

// What the item is still needed for in the current mode: unfinished quests and hideout levels not built yet
export function stillNeeded(id) {
  const db = store.db, it = db.items[id], mode = store.settings.mode, st = store.st();
  const out = [];
  for (const [use, [n, fir]] of Object.entries((it && it.u) || {})) {
    if (use.startsWith("planque:")) {
      const [, rest] = use.split(":");
      const lv = Number(rest.split(" ").pop()), name = rest.slice(0, rest.lastIndexOf(" "));
      const sid = Object.keys(db.hideout).find((k) => db.hideout[k].n === name);
      const built = (store.levels()[sid] || 0) >= lv;
      if (!built) out.push({ kind: "planque", label: `Planque : ${name} niv. ${lv}`, n, fir, sid });
    } else {
      const q = db.quests[use];
      if (!q || !inMode(q, mode)) continue;
      const s = questStatus(db, st, use, mode);
      if (s === "terminée") continue;
      // part of it may already be handed over
      const give = (q.obj || []).find((o) => o.k === "giveItem" && o.i[0] === id), p = (give && store.objective(give.id)) || [];
      const left = p[0] ? 0 : n - (p[1] || 0);
      if (left > 0) out.push({ kind: "quete", label: q.n, n: left, fir, qid: use, status: s });
    }
  }
  return out;
}

export function verdict(id) {
  const it = store.db.items[id];
  const need = stillNeeded(id);
  const quests = need.filter((x) => x.kind === "quete"), hideout = need.filter((x) => x.kind === "planque");
  const sum = (xs) => xs.reduce((a, x) => a + x.n, 0);
  if (quests.length) {
    const fir = quests.some((x) => x.fir);
    return { keep: true, text: `Garder : ${sum(quests)} pour ${quests.length > 1 ? quests.length + " quêtes" : "une quête"}${fir ? " — seulement s'il est trouvé en raid" : ""}` };
  }
  if (hideout.length) {
    // without my hideout levels, a planque need may already be built: say it instead of a firm "keep"
    const known = Object.keys(store.levels()).length > 1; // more than the stash every account starts with
    return { keep: true, text: known ? `Garder : ${sum(hideout)} pour la planque` : `Planque : ${sum(hideout)} demandé(s) — saisis tes niveaux dans Planque` };
  }
  const fp = flea(it), tr = it.sell ? it.sell[1] : 0;
  if (!fp && !tr) return { keep: false, text: "Aucun prix connu" };
  return fp > tr * 1.15
    ? { keep: false, text: `Vendre au marché ~${money(fp)}` }
    : { keep: false, text: `Vendre à ${store.db.traders[it.sell[0]]?.n || "un marchand"} ${money(tr)}` };
}

export function pageObjets(main, arg, state) {
  const db = store.db;
  title(main, "Objets", "Предметы", "h1");
  link(main, "/courses", "Liste de courses de mes quêtes en cours →");
  const cats = [...new Set(Object.values(db.items).filter((i) => !i.quest).map((i) => i.c).filter(Boolean))].sort((a, b) => a.localeCompare(b, "fr"));
  state.use = state.use || "mes";
  state.sort = state.sort || "case"; // QCM 17: most valuable per stash slot first
  filterBar(main, state, [
    { type: "search", key: "q", placeholder: "Nom FR, EN ou abrégé…" },
    { type: "select", key: "cat", options: [["toutes", "Toutes catégories"], ...cats.map((c) => [c, c])] },
    { type: "select", key: "use", options: [["mes", "Encore utiles (quêtes / planque)"], ["quetes", "Demandés par une quête"], ["fir", "Demandés FIR"], ["planque", "Demandés par la planque"], ["tous", "Tous"]] },
    { type: "select", key: "sort", options: [["case", "Tri : valeur par case"], ["prix", "Tri : valeur"], ["nom", "Tri : nom"]] },
  ], () => draw());
  const out = main.createDiv();
  const draw = () => {
    out.empty();
    const list = [];
    for (const [id, it] of Object.entries(db.items)) {
      if (it.quest) continue;
      if (state.cat !== "toutes" && it.c !== state.cat) continue;
      const uses = Object.entries(it.u || {});
      if (state.use === "mes" && !stillNeeded(id).length) continue;
      if (state.use === "quetes" && !uses.some(([u]) => !u.startsWith("planque:"))) continue;
      if (state.use === "fir" && !uses.some(([, x]) => x[1])) continue;
      if (state.use === "planque" && !uses.some(([u]) => u.startsWith("planque:"))) continue;
      const sc = score([it.n, it.en, it.s, it.sc], state.q);
      if (!sc) continue;
      const cells = (it.w || 1) * (it.h || 1);
      list.push({ id, it, sc, key: state.sort === "prix" ? -worth(it) : state.sort === "case" ? -(worth(it) / cells) : 0 });
    }
    list.sort((a, b) => b.sc - a.sc || a.key - b.key || a.it.n.localeCompare(b.it.n));
    const lim = state.limit || STEP;
    out.createDiv({ cls: "b-count", text: `${list.length} objet${list.length > 1 ? "s" : ""}` });
    const grid = out.createDiv({ cls: "b-inv" });
    for (const { id, it } of list.slice(0, lim)) {
      const w = Math.min(it.w || 1, 6), h = Math.min(it.h || 1, 6);
      const t = grid.createEl("a", { cls: "b-cell", href: "#/objet/" + id, attr: { style: `grid-column:span ${w};grid-row:span ${h}` } });
      img(t, it.img, "inv" + ibg(it));
      // the tarkov.dev grid picture already carries the short name, like the game's stash
      if (worth(it)) t.createSpan({ cls: "b-cell-p", text: money(state.sort === "case" ? worth(it) / ((it.w || 1) * (it.h || 1)) : worth(it)) + (state.sort === "case" && (it.w || 1) * (it.h || 1) > 1 ? "/c" : "") });
      const need = stillNeeded(id);
      if (need.length) t.createSpan({ cls: "b-cell-k" + (need.some((x) => x.fir) ? " fir" : ""), text: "✓" });
      t.title = `${it.n}${it.en !== it.n ? " — " + it.en : ""}\n${verdict(id).text}`;
    }
    more(out, state, Math.min(lim, list.length), list.length, STEP, draw);
  };
  draw();
  return { refresh: draw };
}

export function pageObjet(main, id) {
  const db = store.db, it = db.items[id];
  if (!it) { main.createDiv({ cls: "b-empty", text: "Objet inconnu." }); return; }
  const head = main.createDiv({ cls: "b-ihero" });
  img(head, it.img, "hero-item" + ibg(it), it.n);
  const info = head.createDiv();
  const h = info.createEl("h1", { cls: "b-title" });
  h.createSpan({ text: it.n });
  if (it.en && it.en !== it.n) h.createSpan({ cls: "b-ru", text: it.en });
  info.createDiv({ cls: "b-muted", text: [it.c, it.sc].filter(Boolean).join(" › ") + (it.w ? ` · ${it.w}×${it.h} cases` : "") });
  unTag(info, it.n, it.en);
  const v = verdict(id);
  info.createDiv({ cls: "b-verdict " + (v.keep ? "keep" : "sell"), text: v.text });
  const prices = info.createDiv({ cls: "b-meta" });
  if (flea(it)) { const m = prices.createSpan({ text: `Marché ${MODES[store.settings.mode]} (moy. 24 h) ` + money(flea(it)) + " " }); trendTag(m, it, 1); }
  else if (!fleaOpen() && (it.p || it.pp)) prices.createSpan({ cls: "b-muted", text: store.settings.flea ? "Marché de la saison : pas encore de prix" : "Marché verrouillé" });
  if (it.sell) { const s = prices.createSpan({ text: "Rachat " }); trader(s, it.sell[0]); s.appendText(" " + money(it.sell[1])); }
  if (it.buy) { const s = prices.createSpan({ text: "Achat " }); trader(s, it.buy[0]); s.appendText(` ${money(it.buy[1])}${it.buy[2] ? " (LL" + it.buy[2] + ")" : ""}`); }
  if (it.nb && store.settings.mode === "saison") prices.createSpan({ cls: "b-muted", text: "Pas vendu par les marchands en saison" });
  if (it.wiki) info.createEl("a", { cls: "b-link", text: "Page du wiki ↗", href: it.wiki, attr: { target: "_blank" } });
  if (it.am) {
    title(main, "Balistique", "Баллистика", "h2");
    table(main, ["Calibre", "Dégâts", "Pénétration", "Dégâts armure", "Vitesse", "Classe percée"], [[it.am.cal, it.am.dmg * it.am.n, it.am.pen, it.am.ad, it.am.spd + " m/s", it.am.cls ? "≥ " + it.am.cls : "—"]]);
    // the other rounds of this caliber: what to look for or buy instead
    const same = Object.entries(db.items).filter(([k, x]) => x.am && x.am.cal === it.am.cal && k !== id).sort((a, b) => b[1].am.pen - a[1].am.pen);
    if (same.length) {
      title(main, "Même calibre", "Тот же калибр", "h2");
      table(main, ["Munition", "Dégâts", "Pén.", "Achat"], same.map(([k, x]) => [(td) => itemChip(td, k), x.am.dmg * x.am.n,
        (td) => td.createSpan({ cls: "b-pen p" + Math.min(6, x.am.cls), text: String(x.am.pen) }),
        (td) => buyCell(td, x)]), "b-ammo");
    }
  }
  const need = stillNeeded(id);
  title(main, "Utilisé pour", "Применение", "h2");
  const uses = Object.entries(it.u || {});
  if (!uses.length) main.createDiv({ cls: "b-muted", text: "Aucune quête ni amélioration de planque ne le demande." });
  else {
    const ul = main.createEl("ul", { cls: "b-uses" });
    for (const [u, [n, fir]] of uses) {
      const li = ul.createEl("li");
      if (u.startsWith("planque:")) { li.createSpan({ text: `Planque — ${u.slice(8)} : ${n}${fir ? " FIR" : ""}` }); continue; }
      const q = db.quests[u];
      if (!q) continue;
      statusBadge(li, questStatus(db, store.st(), u, store.settings.mode));
      link(li, "/quete/" + u, q.n);
      li.appendText(` : ${n}${fir ? " trouvé(s) en raid" : ""}`);
    }
    if (need.length) main.createDiv({ cls: "b-muted", text: `Encore utile : ${need.map((x) => x.label).join(", ")}` });
  }
  const crafts = db.crafts.filter((c) => c.in.some(([i]) => i === id) || c.out.some(([i]) => i === id));
  if (crafts.length) {
    title(main, "Crafts", "Ремесло", "h2");
    for (const c of crafts.slice(0, 12)) craftRow(main, c);
  }
  const barters = db.barters.filter((b) => b.in.some(([i]) => i === id) || b.out.some(([i]) => i === id));
  if (barters.length) {
    title(main, "Trocs", "Бартер", "h2");
    for (const b of barters.slice(0, 12)) barterRow(main, b);
  }
  // a key: the locks it opens, from the maps (each one opens the map centred on it)
  if (/^Clé|key|keycard/i.test(it.n + " " + (it.en || ""))) {
    const box = main.createDiv();
    store.loadPlaces().then((places) => {
      const locks = places.filter((p) => p.k === "key" && (p.n === it.n || p.t === it.n));
      if (!locks.length) return;
      title(box, "Ce qu'elle ouvre", "Что открывает", "h2");
      const ul = box.createEl("ul");
      for (const p of locks) link(ul.createEl("li"), `/carte/${p.map}?lieu=${p.x.toFixed(4)},${p.y.toFixed(4)}`, `Serrure sur ${db.maps[p.map]?.n || p.map} (voir sur la carte)`);
    });
  }
  title(main, "Où le trouver", "Где найти", "h2");
  if (!it.quest) {
    const s = itemSource(id);
    main.createDiv({ cls: "b-src", text: "Le plus simple pour toi maintenant : " + s.text + (s.price ? ` (${money(s.price)})` : "") });
  }
  const rewards = Object.entries(db.quests).filter(([, q]) => (q.rew || []).some(([i]) => i === id));
  if (rewards.length) {
    const r = main.createDiv({ cls: "b-src" });
    r.appendText("Récompense de : ");
    rewards.slice(0, 6).forEach(([qid, q], i) => { if (i) r.appendText(", "); link(r, "/quete/" + qid, q.n); });
  }
  // spawn places: the containers its wiki page lists, with how many each map has (read once, then cached)
  const where = main.createDiv({ cls: "b-muted", text: "Lecture du wiki…" });
  const title_ = it.wiki ? decodeURIComponent(it.wiki.split("/wiki/")[1] || "").replace(/_/g, " ") : "";
  if (!title_) { where.setText("Pas de page wiki connue pour cet objet."); return; }
  fetch("/api/lieux-objet?t=" + encodeURIComponent(title_)).then((r) => r.json()).then((w) => {
    where.empty(); where.className = "";
    const known = (w.conteneurs || []).map((n) => [n, lootOf(n)]);
    if (known.length) {
      where.createDiv({ cls: "b-muted", text: "Apparaît dans ces conteneurs (wiki), avec leur nombre par carte :" });
      const ul = where.createEl("ul", { cls: "b-loc" });
      for (const [n, e] of known) {
        const li = ul.createEl("li");
        li.createSpan({ cls: "b-qname", text: e ? e.n : n });
        if (e) Object.entries(e.maps).filter(([k]) => db.maps[k] && k !== "night-factory" && k !== "ground-zero-21").sort((a, b) => b[1] - a[1]).slice(0, 5)
          .forEach(([k, c]) => { li.appendText(" · "); link(li, "/carte/" + k, `${db.maps[k].n} ${c}`); });
      }
    }
    if ((w.texte || []).length) {
      // translated by the weekly translation task (fusion_traduction reads these cached texts); English until then
      where.createDiv({ cls: "b-muted", text: "D'après le wiki :" });
      const ul = where.createEl("ul");
      w.texte.forEach((t) => ul.createEl("li", { text: wfr(t) }));
    }
    if (!known.length && !(w.texte || []).length) where.createDiv({ cls: "b-muted", text: w.erreur ? "Wiki injoignable pour l'instant." : "Le wiki ne donne pas d'emplacement pour cet objet." });
  }).catch(() => where.setText("Serveur injoignable."));
}

export function craftRow(parent, c) {
  const db = store.db;
  const r = parent.createDiv({ cls: "b-recipe" });
  const ins = r.createDiv({ cls: "b-chips" });
  c.in.forEach(([i, n]) => itemChip(ins, i, n, { short: true }));
  r.createSpan({ cls: "b-arrow", text: "→" });
  const outs = r.createDiv({ cls: "b-chips" });
  c.out.forEach(([i, n]) => itemChip(outs, i, n, { short: true }));
  r.createSpan({ cls: "b-muted", text: `${db.hideout[c.st]?.n || ""} niv. ${c.lv}` });
}

export function barterRow(parent, b) {
  const r = parent.createDiv({ cls: "b-recipe" });
  trader(r, b.tr);
  r.createSpan({ cls: "b-muted", text: "LL" + (b.ll || 1) });
  const ins = r.createDiv({ cls: "b-chips" });
  b.in.forEach(([i, n]) => itemChip(ins, i, n, { short: true }));
  r.createSpan({ cls: "b-arrow", text: "→" });
  const outs = r.createDiv({ cls: "b-chips" });
  b.out.forEach(([i, n]) => itemChip(outs, i, n, { short: true }));
}

// ---------------------------------------------------------------- shopping list: what my quests in progress still need
// cheapest way to get an item now: a trader I have the loyalty for, else the flea, else a barter or a craft
// (shared by the quest shopping list and the hideout one)
export function itemSource(id) {
  const db = store.db;
  const it = db.items[id] || {}, f = flea(it);
  const t = it.buy && store.canBuy(it.buy[0], it.buy[2]) ? it.buy : null;
  if (t && (!f || t[1] <= f)) return { price: t[1], text: `${db.traders[t[0]]?.n || ""}${t[2] ? " LL" + t[2] : ""}` };
  if (f) return { price: f, text: "marché" };
  // not for sale to me: a barter at my loyalty, else a hideout craft (both give the item)
  const b = db.barters.find((x) => x.out.some(([o]) => o === id) && store.canBuy(x.tr, x.ll));
  if (b) return { price: b.in.reduce((a, [i, n]) => a + worth(db.items[i] || {}) * n, 0), text: `troc ${db.traders[b.tr]?.n || ""} LL${b.ll} : ${b.in.map(([i, n]) => `${n}× ${db.items[i]?.s || db.items[i]?.n || i}`).join(" + ")}`, barter: true };
  const lv = store.levels(), c = db.crafts.find((x) => x.out.some(([o]) => o === id) && (lv[x.st] || 0) >= x.lv);
  if (c) return { price: 0, text: `craft ${db.hideout[c.st]?.n || ""} niv. ${c.lv}` };
  return { price: 0, later: true, text: it.buy ? `${db.traders[it.buy[0]]?.n || ""} LL${it.buy[2]} requis — en attendant, à ramasser en raid` : `pas en vente${store.settings.flea ? "" : " (marché verrouillé)"} — à ramasser en raid` };
}

export function pageCourses(main) {
  const db = store.db, mode = store.settings.mode, st = store.st();
  title(main, "Liste de courses", "Покупки", "h1");
  main.createDiv({ cls: "b-muted", text: "Objets à livrer, déposer ou marquer pour tes quêtes en cours. Ce que TarkovTracker compte déjà comme fait est déduit." });
  const buy = {}, find = {};
  for (const [qid, q] of Object.entries(db.quests)) {
    if (!inMode(q, mode) || questStatus(db, st, qid, mode) !== "en cours") continue;
    for (const o of q.obj) {
      if (!["giveItem", "plantItem", "mark", "useItem"].includes(o.k) || !o.i.length) continue;
      const done = store.objective(o.id);
      const left = done && done[0] ? 0 : (o.n || 1) - ((done && done[1]) || 0);
      if (left <= 0) continue;
      const bag = o.fir ? find : buy, e = (bag[o.i[0]] = bag[o.i[0]] || { n: 0, alt: o.i.slice(1), quests: new Set() });
      e.n += left;
      e.quests.add(q.n);
    }
  }
  // to buy: grouped by where (one visit per trader), then by name
  const list = (bag, withPrice) => Object.entries(bag).sort((a, b) => (withPrice ? (!!itemSource(a[0]).later - !!itemSource(b[0]).later) || itemSource(a[0]).text.localeCompare(itemSource(b[0]).text) : 0) || (db.items[a[0]]?.n || "").localeCompare(db.items[b[0]]?.n || ""))
    .map(([id, e]) => {
      const s = withPrice ? itemSource(id) : null;
      return [(td) => { const ch = itemChip(td, id, e.n); if (e.alt.length) ch.title += "\nOu : " + e.alt.map((a) => db.items[a]?.n || a).join(", "); },
        [...e.quests].join(", "), ...(withPrice ? [s.text, s.price ? money(s.price * e.n) : "—"] : [])];
    });
  const nb = Object.keys(buy).length, nf = Object.keys(find).length;
  if (!nb && !nf) { main.createDiv({ cls: "b-empty", text: "Rien à acheter ni à trouver pour tes quêtes en cours." }); return; }
  if (nb) {
    const total = Object.entries(buy).reduce((a, [id, e]) => a + itemSource(id).price * e.n, 0);
    title(main, `À acheter (${nb}) · ${money(total)}`, "Купить", "h2");
    table(main, ["Objet", "Pour", "Où", "Coût"], list(buy, true));
  }
  if (nf) {
    title(main, `À trouver en raid (${nf})`, "Найти в рейде", "h2");
    main.createDiv({ cls: "b-muted", text: "Trouvés en raid (FIR) : un objet acheté ne compte pas." });
    table(main, ["Objet", "Pour"], list(find, false));
  }
}
