// Hideout, ammo, gunsmith builds, profitable crafts, barters, my raids, Kappa / Lightkeeper progress.
import { store } from "../store.js";
import { inMode, questStatus, score, MODES, un } from "../../logic.js";
import { img, link, names, itemChip, trader, statusBadge, filterBar, more, title, money, table, dur, flea, fleaOpen, seasonNote, market, buyCell } from "../ui.js";
import { craftRow, barterRow, stillNeeded, itemSource } from "./objets.js";

// what an item is worth for a craft's or a barter's gain: its market price (a measure of value even while the flea
// is locked for me), else a trader's price
const value = (id) => { const it = store.db.items[id] || {}; return market(it) || (it.buy && it.buy[1]) || (it.sell && it.sell[1]) || 0; };
const sum = (pairs) => pairs.reduce((a, [i, n]) => a + value(i) * n, 0);

// ---------------------------------------------------------------- trader loyalty (LL), shared by several pages
export function llBar(main) {
  const db = store.db, L = store.traderLevels(), mine = (store.settings.ll || {})[store.settings.mode] || {};
  const tt = (store.ttTraders || {})[store.settings.mode] || {};
  const ids = [...new Set([...db.barters.filter((b) => b.ll > 1).map((b) => b.tr),
    ...Object.values(db.items).filter((i) => i.buy && i.buy[2] > 1).map((i) => i.buy[0])])]
    .filter((t) => db.traders[t]).sort((a, b) => db.traders[a].n.localeCompare(db.traders[b].n));
  const d = main.createEl("details", { cls: "b-ll" });
  d.createEl("summary", { text: Object.keys(L).length ? "Ma fidélité (estimée d'après mon niveau et mes quêtes, corrige-la ici) : " + ids.map((t) => `${db.traders[t].n} ${L[t] || 1}`).join(" · ")
    : "Ma fidélité chez les marchands : non renseignée, tout est compté achetable — clique pour la régler" });
  const row = d.createDiv({ cls: "b-ll-row" });
  for (const t of ids) {
    const c = row.createDiv({ cls: "b-ll-i" });
    trader(c, t);
    const sel = c.createEl("select");
    sel.createEl("option", { value: "", text: L[t] && mine[t] == null ? `LL${L[t]} (${tt[t] ? "TarkovTracker" : "estimé"})` : "?" });
    for (let i = 1; i <= 4; i++) sel.createEl("option", { value: String(i), text: "LL" + i });
    sel.value = mine[t] != null ? String(mine[t]) : "";
    sel.onchange = () => store.setTraderLevel(t, Number(sel.value) || 0);
  }
}

// ---------------------------------------------------------------- Planque
// next hideout levels I can build now (other modules and loyalty met), the ones that unlock the most first:
// other modules' levels waiting on it, then crafts, then the fewest items to bring
export function nextBuilds() {
  const db = store.db, lv = store.levels(), out = [];
  for (const [sid, s] of Object.entries(db.hideout)) {
    const next = s.levels.find((l) => l.lv === (lv[sid] || 0) + 1);
    if (!next || !next.st.every(([o, n]) => (lv[o] || 0) >= n) || !next.tr.every(([t, n]) => store.canBuy(t, n))) continue;
    const opens = Object.entries(db.hideout).filter(([h]) => h !== sid).flatMap(([, h]) => h.levels.filter((l) => l.st.some(([o, n]) => o === sid && n === next.lv)).map((l) => `${h.n} ${l.lv}`));
    const crafts = db.crafts.filter((c) => c.st === sid && c.lv === next.lv).length;
    const items = next.items.filter(([i]) => i !== "5449016a4bdc2d6f028b456f").length;
    out.push({ sid, n: s.n, lv: next.lv, opens, crafts, items });
  }
  return out.sort((a, b) => b.opens.length - a.opens.length || b.crafts - a.crafts || a.items - b.items);
}

export function pagePlanque(main) {
  const db = store.db, mode = store.settings.mode;
  title(main, `Planque — ${MODES[mode]}`, "Убежище", "h1");
  {
    const nb = nextBuilds().slice(0, 6);
    if (nb.length) {
      const d = main.createEl("details", { cls: "b-sec b-fold", attr: { open: "" } });
      title(d.createEl("summary"), "Ordre conseillé", "Порядок", "h2");
      const ol = d.createEl("ol");
      for (const b of nb) {
        const li = ol.createEl("li");
        li.createSpan({ cls: "b-qname", text: `${b.n} → niveau ${b.lv}` });
        const why = [b.opens.length ? `débloque ${b.opens.slice(0, 4).join(", ")}${b.opens.length > 4 ? "…" : ""}` : "", b.crafts ? `${b.crafts} craft${b.crafts > 1 ? "s" : ""}` : "", b.items ? `${b.items} objet${b.items > 1 ? "s" : ""} à apporter` : "seulement de l'argent"].filter(Boolean);
        li.createSpan({ cls: "b-muted", text: " — " + why.join(" · ") });
      }
    }
    // QCM 21: what the running modules burn, and where to get it
    const lv = store.levels(), CONS = [["5d3b396e33c48f02b81cd9f3", ["Metal fuel tank", "Expeditionary fuel tank"], "Générateur (carburant)"],
      ["5d484fc8654e760065037abf", ["Water filter"], "Récupérateur d'eau (filtre)"], ["5d494a315b56502f18c98a0a", ["FP-100 filter absorber"], "Filtration d'air (filtre)"]];
    const byEn = {};
    for (const [id, it] of Object.entries(db.items)) if (it.en) byEn[it.en] = id;
    const rowsC = CONS.filter(([sid]) => (lv[sid] || 0) > 0).flatMap(([, ens, label]) => ens.map((en) => [label, byEn[en]])).filter(([, id]) => id);
    if (rowsC.length) {
      const d = main.createEl("details", { cls: "b-sec b-fold" });
      title(d.createEl("summary"), "Consommables : carburant et filtres", "Расходники", "h2");
      d.createDiv({ cls: "b-muted", text: "Un module qui tourne à vide s'arrête : garde un jerrican et un filtre d'avance." });
      table(d, ["Pour", "Objet", "Achat", "Craft"], rowsC.map(([label, id]) => {
        const it = db.items[id], cr = db.crafts.find((c) => c.out.some(([o]) => o === id));
        return [label, (td) => itemChip(td, id), (td) => it.buy ? buyCell(td, it) : td.createSpan({ cls: "b-muted", text: fleaOpen() ? "marché / troc" : "troc ou butin" }),
          cr ? `${db.hideout[cr.st]?.n || ""} niv. ${cr.lv}` : ""];
      }));
    }
  }
  main.createDiv({ cls: "b-muted", text: "Niveaux lus sur TarkovTracker (toutes les 5 min) ou réglés ici : le plus récent gagne." });
  const levels = (store.planque[mode] = store.planque[mode] || {});
  const known = store.levelSources();
  const save = () => store.save("planque", store.planque).then(() => store.emit());
  const toKeep = {};
  // an empty hideout inflates "to keep": say where to fix it
  // TarkovTracker gives the stash level by default: one built module or less means nothing was entered
  const lvOf = (sid) => (known[sid] || [0])[0];
  // items already put into a module's next level (noted before 2026-12-22: "2/10")
  const deposits = (((store.ocr || {}).planque_depots || {})[mode]) || {};
  const left = (sid, lv, id, n) => { const d = deposits[sid]; return Math.max(0, n - (d && d.lv === lv ? d.items[id] || 0 : 0)); };
  if (Object.keys(db.hideout).filter((k) => lvOf(k) > 0).length <= 1)
    main.createDiv({ cls: "b-warn", text: "Aucun module construit connu : règle tes niveaux ci-dessous. Sinon la liste « à garder » compte tout." });
  // 0 buildable now, 1 waiting on another module, 2 maxed: what to build next comes first
  const rank = (sid, s) => {
    const next = s.levels.find((l) => l.lv === lvOf(sid) + 1);
    return !next ? 2 : next.st.every(([st, lv]) => lvOf(st) >= lv) && next.tr.every(([tr, lv]) => store.canBuy(tr, lv)) ? 0 : 1;
  };
  const list = Object.entries(db.hideout).map(([sid, s]) => [sid, s, rank(sid, s)]).sort((a, b) => a[2] - b[2] || a[1].n.localeCompare(b[1].n));
  const count = (r) => list.filter((x) => x[2] === r).length;
  const llKnown = Object.keys(store.traderLevels()).length > 0;
  main.createDiv({ cls: "b-muted", text: `${count(0)} constructibles maintenant · ${count(1)} en attente d'un autre module${llKnown ? " ou d'une fidélité" : ""} · ${count(2)} au maximum${llKnown ? "" : " (fidélité des marchands non renseignée)"}` });
  llBar(main);
  // quick entry: each click builds every module that can be built now, one level up (a module unlocked by it waits for the next click)
  if (count(0)) {
    const b = main.createEl("button", { cls: "b-btn", text: `Marquer les ${count(0)} constructibles comme construits` });
    b.title = "Monte d'un niveau chaque module constructible maintenant. Re-clique pour ceux que ça débloque ; corrige ensuite à la main.";
    b.onclick = () => {
      const now = Date.now() / 1000;
      for (const [sid, , r] of list) if (r === 0) levels[sid] = [lvOf(sid) + 1, now];
      save();
    };
  }
  // QCM 26: the shopping list first — what the modules buildable now still need, cheapest source, total
  {
    const need = {};
    for (const [sid, s, r] of list) {
      if (r !== 0) continue;
      const next = s.levels.find((l) => l.lv === lvOf(sid) + 1);
      for (const [i, n, fir] of next ? next.items : []) {
        const k = left(sid, next.lv, i, n);
        if (!k) continue;
        const e = (need[i] = need[i] || { n: 0, fir: false, mods: new Set() });
        e.n += k; e.fir = e.fir || fir; e.mods.add(s.n);
      }
    }
    const ids = Object.keys(need);
    if (ids.length) {
      const src = (id) => (id === "5449016a4bdc2d6f028b456f" ? { price: 1, text: "roubles" } : itemSource(id));
      const total = ids.reduce((a, id) => a + src(id).price * need[id].n, 0);
      const later = ids.filter((id) => need[id].fir || src(id).later).length;
      title(main, `Liste d'achats des constructibles · ${money(total)}${later ? ` · ${later} à ramasser en raid` : ""}`, "Покупки", "h2");
      table(main, ["Objet", "Pour", "Où", "Coût"], ids.sort((a, b) => src(b).price * need[b].n - src(a).price * need[a].n).map((id) => {
        const e = need[id], sr = src(id);
        return [(td) => itemChip(td, id, e.n, { fir: e.fir }), [...e.mods].join(", "), e.fir ? "à trouver en raid" : sr.text, sr.price ? money(sr.price * e.n) : "—"];
      }));
    }
  }
  const grid = main.createDiv({ cls: "b-hideout" });
  for (const [sid, s, r] of list) {
    const cur = lvOf(sid), max = s.levels.length;
    const card = grid.createDiv({ cls: "b-station" + (r === 2 ? " done" : r === 0 ? " ready" : "") });
    const h = card.createDiv({ cls: "b-station-h" });
    img(h, s.img, "md", s.n);
    const t = h.createDiv();
    t.createDiv({ cls: "b-station-n", text: s.n });
    const sel = t.createEl("select");
    for (let i = 0; i <= max; i++) sel.createEl("option", { value: String(i), text: i === 0 ? "non construit" : `niveau ${i}` });
    sel.value = String(cur);
    sel.onchange = () => { levels[sid] = [Number(sel.value), Date.now() / 1000]; save(); };
    const src = (known[sid] || [])[1];
    if (src === "tt" || src === "capture") t.createSpan({ cls: "b-tag", text: src === "tt" ? "TarkovTracker" : "ancien relevé" });
    if (r === 0) t.createSpan({ cls: "b-tag ready", text: "Constructible" });
    const next = s.levels.find((l) => l.lv === cur + 1);
    if (!next) { card.createDiv({ cls: "b-muted", text: "Niveau maximum" }); continue; }
    card.createDiv({ cls: "b-muted", text: `Niveau ${next.lv}` + (next.time ? ` · ${dur(next.time)}` : "") });
    const c = card.createDiv({ cls: "b-chips" });
    for (const [i, n, fir] of next.items) {
      const k = left(sid, next.lv, i, n);
      const ch = itemChip(c, i, k, { fir, short: true });
      if (k < n) { ch.title += `\nDéjà déposé : ${n - k}/${n} (ancien relevé)`; if (!k) ch.classList.add("b-chip-done"); }
      if (i !== "5449016a4bdc2d6f028b456f" && k) toKeep[i] = (toKeep[i] || 0) + k; // what is still to bring
    }
    const reqs = [...next.st.map(([st, lv]) => `${db.hideout[st]?.n || st} ${lv}`), ...next.tr.map(([tr, lv]) => `${db.traders[tr]?.n || tr} LL${lv}`)];
    if (reqs.length) card.createDiv({ cls: "b-muted", text: "Requis : " + reqs.join(", ") });
    card.createEl("button", { cls: "b-btn" + (r === 0 ? " b-btn-main" : ""), text: `Niveau ${next.lv} construit`, attr: { "aria-label": `${s.n} : niveau ${next.lv} construit` } }).onclick =
      () => { levels[sid] = [next.lv, Date.now() / 1000]; save(); };
  }
  const ids = Object.keys(toKeep);
  if (ids.length) {
    title(main, "À garder pour les prochains niveaux", "Сохранить", "h2");
    const c = main.createDiv({ cls: "b-chips" });
    ids.sort((a, b) => toKeep[b] - toKeep[a]).forEach((i) => itemChip(c, i, toKeep[i]));
  }
}

// ---------------------------------------------------------------- Munitions
export function pageMunitions(main, arg, state) {
  const db = store.db;
  title(main, "Munitions", "Патроны", "h1");
  const ammo = Object.entries(db.items).filter(([, i]) => i.am);
  const cals = [...new Set(ammo.map(([, i]) => i.am.cal))].sort();
  filterBar(main, state, [
    { type: "select", key: "cal", options: [["tous", "Tous les calibres"], ...cals.map((c) => [c, c])] },
    { type: "select", key: "min", options: [["0", "Toute pénétration"], ["30", "Classe 3+ (pén. ≥ 30)"], ["40", "Classe 4+ (≥ 40)"], ["50", "Classe 5+ (≥ 50)"]] },
    { type: "check", key: "buy", label: "Achetable (à ma fidélité)" },
  ], () => draw());
  llBar(main);
  // QCM 24: per calibre, the best round I can buy now and the next better one with the loyalty it needs.
  // Ammo cannot be sold on the flea market, so traders are the only shop, flea unlocked or not.
  const best = main.createEl("details", { cls: "b-sec b-fold", attr: { open: "" } });
  title(best.createEl("summary"), "Meilleure balle achetable par calibre", "Лучшие патроны", "h2");
  const byCal = {};
  for (const [id, i] of ammo) if (i.buy) (byCal[i.am.cal] = byCal[i.am.cal] || []).push([id, i]);
  const bestRows = Object.keys(byCal).sort().map((cal) => {
    const list = byCal[cal].sort((a, b) => b[1].am.pen - a[1].am.pen || b[1].am.dmg - a[1].am.dmg);
    const now = list.find(([, i]) => store.canBuy(i.buy[0], i.buy[2]));
    const next = list.find(([, i]) => !store.canBuy(i.buy[0], i.buy[2]) && (!now || i.am.pen > now[1].am.pen));
    return [cal, now, next];
  }).filter(([, now, next]) => now || next);
  table(best, ["Calibre", "Maintenant", "Pén.", "Mieux plus tard", "Pén.", "Il faut"], bestRows.map(([cal, now, next]) => [
    cal,
    (td) => now ? itemChip(td, now[0]) : td.createSpan({ cls: "b-muted", text: "rien d'achetable" }),
    (td) => now && td.createSpan({ cls: "b-pen p" + Math.min(6, now[1].am.cls), text: String(now[1].am.pen) }),
    (td) => next && itemChip(td, next[0]),
    (td) => next && td.createSpan({ cls: "b-pen p" + Math.min(6, next[1].am.cls), text: String(next[1].am.pen) }),
    (td) => next && td.appendText(`${store.db.traders[next[1].buy[0]]?.n || ""} LL${next[1].buy[2]}`),
  ]), "b-ammo");
  const out = main.createDiv();
  const draw = () => {
    out.empty();
    const rows = ammo.filter(([, i]) => (state.cal === "tous" || i.am.cal === state.cal) && i.am.pen >= Number(state.min) && (!state.buy || (i.buy && store.canBuy(i.buy[0], i.buy[2]))))
      .sort((a, b) => b[1].am.pen - a[1].am.pen);
    table(out, ["Munition", "Calibre", "Dégâts", "Pén.", "Dégâts armure", "Vitesse", "Achat", "Marché"], rows.map(([id, i]) => [
      (td) => itemChip(td, id), i.am.cal, i.am.dmg * i.am.n, (td) => td.createSpan({ cls: "b-pen p" + Math.min(6, i.am.cls), text: String(i.am.pen) }),
      i.am.ad, i.am.spd, (td) => buyCell(td, i),
      // no flea price: ammo is banned from the flea market in this game version
      (td) => flea(i) ? td.appendText(money(flea(i))) : td.createSpan({ cls: "b-muted", text: fleaOpen() ? "interdit" : "verrouillé" })]), "b-ammo");
  };
  draw();
}

// ---------------------------------------------------------------- Armurier
export const BUILD_STATS = { ergonomics: ["ergonomie", ""], recoil: ["recul", ""], durability: ["durabilité", " %"], weight: ["poids", " kg"],
  magazineCapacity: ["chargeur", " balles"], effectiveDistance: ["portée", " m"], accuracy: ["précision", ""], muzzleVelocity: ["vitesse bouche", " m/s"],
  width: ["largeur", " case"], height: ["hauteur", " case"] };

export function pageArmurier(main) {
  const db = store.db, mode = store.settings.mode, st = store.st();
  title(main, "Armurier", "Оружейник", "h1");
  const builds = Object.entries(db.quests).filter(([, q]) => inMode(q, mode) && q.obj.some((o) => o.k === "buildWeapon"))
    .sort((a, b) => a[1].lvl - b[1].lvl);
  for (const [id, q] of builds) {
    const s = questStatus(db, st, id, mode);
    const card = main.createDiv({ cls: "b-build " + (s === "terminée" ? "done" : "") });
    const h = card.createDiv({ cls: "b-meta" });
    statusBadge(h, s);
    names(h, q.n, q.en, "/quete/" + id, "b-qname");
    trader(h, q.tr);
    for (const o of q.obj.filter((x) => x.k === "buildWeapon")) {
      const c = card.createDiv({ cls: "b-chips" });
      o.i.forEach((i, n) => itemChip(c, i, 0, { short: n > 0 }));
      if (o.build) card.createDiv({ cls: "b-muted", text: Object.entries(o.build).map(([k, [op, v]]) => {
        const [label, unit] = BUILD_STATS[k] || [k, ""];
        return `${label} ${({ ">=": "≥", "<=": "≤" })[op] || op} ${v}${unit}${unit === " case" && v > 1 ? "s" : ""}`;
      }).join(" · ") });
    }
  }
}

// ---------------------------------------------------------------- Crafts rentables
export function pageCrafts(main, arg, state) {
  const db = store.db;
  title(main, "Crafts rentables", "Ремесло", "h1");
  if (!(db.saison || {}).marche) seasonNote(main, "les gains sont calculés avec les prix du PvP, le marché de la saison n'en a pas encore.");
  main.createDiv({ cls: "b-muted", text: "Gain = valeur du produit au marché − coût des ingrédients (marché ou marchand). Indicatif : les prix bougent." });
  const stations = [...new Set(db.crafts.map((c) => c.st))].filter((s) => db.hideout[s]);
  filterBar(main, state, [{ type: "select", key: "st", options: [["tous", "Tous les modules"], ...stations.map((s) => [s, db.hideout[s].n])] },
    { type: "check", key: "mine", label: "Faisables avec ma planque" },
    // QCM 20: what a craft makes counts as found in raid, so a needed item is worth crafting even at a loss
    { type: "check", key: "need", label: "Produit utile (quêtes / planque)" }], () => draw());
  const out = main.createDiv();
  const draw = () => {
    out.empty();
    // levels unknown (stash only): grey nothing rather than everything
    const lv = store.levels(), known = Object.values(lv).filter((v) => v > 0).length > 1;
    const can = (c) => !known || (lv[c.st] || 0) >= c.lv;
    const useOf = (c) => stillNeeded(c.out[0][0]);
    const rows = db.crafts.filter((c) => c.out.length && (state.st === "tous" || c.st === state.st) && (!state.mine || can(c)) && (!state.need || useOf(c).length)).map((c) => {
      const gain = sum(c.out) - sum(c.in.filter(([i]) => !/toolset|tool/i.test((db.items[i] || {}).en || "")));
      return { c, gain, ph: c.dur ? gain / (c.dur / 3600) : 0 };
    }).sort((a, b) => b.ph - a.ph).slice(0, 80);
    for (const { c, gain, ph } of rows) {
      const box = out.createDiv({ cls: "b-craft" + (can(c) ? "" : " off") });
      craftRow(box, c);
      if (!can(c)) box.title = "Module pas encore à ce niveau dans ta planque";
      box.createDiv({ cls: gain > 0 ? "b-gain" : "b-loss", text: `${money(gain)} · ${money(ph)}/h · ${dur(c.dur)}` });
      const use = useOf(c);
      if (use.length) box.createDiv({ cls: "b-tag b-craft-use", text: "Utile (compte FIR) : " + [...new Set(use.map((u) => u.label))].slice(0, 3).join(", "), attr: { title: "Un objet fabriqué compte comme trouvé en raid" } });
    }
  };
  draw();
}

// ---------------------------------------------------------------- Trocs
export function pageTrocs(main, arg, state) {
  const db = store.db;
  title(main, "Trocs", "Бартер", "h1");
  if (!(db.saison || {}).marche) seasonNote(main, "les gains sont calculés avec les prix du PvP, le marché de la saison n'en a pas encore.");
  const traders = [...new Set(db.barters.map((b) => b.tr))].filter((t) => db.traders[t]);
  state.mine = state.mine ?? true; // what I can do now first; untick to see the rest
  filterBar(main, state, [
    { type: "search", key: "q", placeholder: "Objet obtenu ou demandé…" },
    { type: "select", key: "tr", options: [["tous", "Tous les marchands"], ...traders.map((t) => [t, db.traders[t].n])] },
    { type: "check", key: "mine", label: "À ma fidélité" },
    { type: "check", key: "need", label: "Donne un objet utile (quêtes / planque)" },
  ], () => draw());
  llBar(main);
  const out = main.createDiv();
  const draw = () => {
    out.empty();
    const rows = db.barters.filter((b) => (state.tr === "tous" || b.tr === state.tr) && (!state.mine || store.canBuy(b.tr, b.ll)) &&
      (!state.need || stillNeeded(b.out[0][0]).length) &&
      (!state.q || [...b.in, ...b.out].some(([i]) => score([db.items[i]?.n, db.items[i]?.en, db.items[i]?.s], state.q))))
      .filter((b, i, all) => all.findIndex((x) => JSON.stringify([x.tr, x.ll, x.in, x.out]) === JSON.stringify([b.tr, b.ll, b.in, b.out])) === i) // the data lists some twice
      .map((b) => ({ b, gain: sum(b.out) - sum(b.in) })).sort((a, b) => b.gain - a.gain);
    const lim = state.limit || 60;
    out.createDiv({ cls: "b-count", text: `${rows.length} trocs, triés par gain` });
    for (const { b, gain } of rows.slice(0, lim)) {
      const box = out.createDiv({ cls: "b-craft" + (store.canBuy(b.tr, b.ll) ? "" : " off") });
      barterRow(box, b);
      box.createDiv({ cls: gain > 0 ? "b-gain" : "b-loss", text: money(gain) });
      const use = stillNeeded(b.out[0][0]);
      if (use.length) box.createDiv({ cls: "b-tag b-craft-use", text: "Utile : " + [...new Set(use.map((u) => u.label))].slice(0, 3).join(", ") });
    }
    more(out, state, Math.min(lim, rows.length), rows.length, 60, draw);
  };
  draw();
}

// ---------------------------------------------------------------- Raids (the ones I start and end in the app, and the ones known before)
// one day per step from the first point to today: level (step line), quests done (line), raids that day (bars)
function progressChart(parent, mode) {
  const h = (store.history || {})[mode] || {}, raids = store.allRaids().filter((r) => r.mode === mode);
  const perDay = {};
  for (const r of raids) { const d = String(r.start || "").slice(0, 10); if (d) perDay[d] = (perDay[d] || 0) + 1; }
  const known = [...Object.keys(h), ...Object.keys(perDay)].sort();
  if (!known.length) return;
  const days = [], end = new Date(new Date().toISOString().slice(0, 10));
  for (let d = new Date(known[0]); d <= end && days.length < 400; d.setDate(d.getDate() + 1)) days.push(d.toISOString().slice(0, 10));
  let lv = null, q = null;
  const pts = days.map((d) => { if (h[d]) { lv = h[d][0] ?? lv; q = h[d][1] ?? q; } return { d, lv, q, r: perDay[d] || 0, snap: !!h[d] }; });
  const W = 640, H = 150, L = 36, R = 36, T = 12, B = 22, iw = W - L - R, ih = H - T - B;
  const x = (i) => L + (days.length > 1 ? (i / (days.length - 1)) * iw : iw / 2);
  const qMax = Math.max(1, ...pts.map((p) => p.q || 0)), lMax = Math.max(1, ...pts.map((p) => p.lv || 0)), rMax = Math.max(1, ...pts.map((p) => p.r));
  const yq = (v) => T + ih - (v / qMax) * ih, yl = (v) => T + ih - (v / lMax) * ih;
  const line = (key, y) => pts.map((p, i) => (p[key] == null ? "" : `${x(i)},${y(p[key])}`)).filter(Boolean).join(" ");
  const bw = Math.max(2, Math.min(14, iw / days.length - 2));
  const bars = pts.map((p, i) => p.r ? `<rect x="${x(i) - bw / 2}" y="${T + ih - (p.r / rMax) * ih * 0.35}" width="${bw}" height="${(p.r / rMax) * ih * 0.35}" fill="#3a4250"><title>${p.d} : ${p.r} raid(s)</title></rect>` : "").join("");
  const last = pts[pts.length - 1];
  // a dot on each day actually read: with one reading the lines alone would draw nothing
  const dots = pts.map((p, i) => !p.snap ? "" : (p.q != null ? `<circle cx="${x(i)}" cy="${yq(p.q)}" r="3.5" fill="#9aab5c"><title>${p.d} : ${p.q} quêtes terminées</title></circle>` : "")
    + (p.lv != null ? `<circle cx="${x(i)}" cy="${yl(p.lv)}" r="3.5" fill="#7aa6c8"><title>${p.d} : niveau ${p.lv}</title></circle>` : "")).join("");
  const hasQ = pts.some((p) => p.q != null), hasL = pts.some((p) => p.lv != null);
  const box = parent.createDiv({ cls: "b-chart" });
  box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Progression ${MODES[mode]}">
    <line x1="${L}" y1="${T + ih}" x2="${W - R}" y2="${T + ih}" stroke="#2e353b"/>
    ${bars}
    <polyline points="${line("q", yq)}" fill="none" stroke="#9aab5c" stroke-width="2"/>
    <polyline points="${line("lv", yl)}" fill="none" stroke="#7aa6c8" stroke-width="2" stroke-dasharray="4 3"/>
    ${dots}
    ${hasQ ? `<text x="${L - 6}" y="${T + 8}" text-anchor="end" fill="#9aab5c" font-size="11">${qMax}</text>` : ""}
    ${hasL ? `<text x="${W - R + 6}" y="${T + 8}" fill="#7aa6c8" font-size="11">niv ${lMax}</text>` : ""}
    <text x="${L}" y="${H - 6}" fill="#7d868e" font-size="11">${days[0]}</text>
    <text x="${W - R}" y="${H - 6}" text-anchor="end" fill="#7d868e" font-size="11">${days[days.length - 1]}</text></svg>`;
  box.createDiv({ cls: "b-chart-k", text: `— quêtes terminées : ${last.q ?? "pas encore relevé"}   - - niveau : ${last.lv ?? "pas encore relevé"}   ▮ raids par jour` });
}

// ---------------------------------------------------------------- settings (QCM 32)
export function pageReglages(main) {
  const st = store.settings;
  title(main, "Réglages", "Настройки", "h1");
  const row = (label, el) => { const r = main.createDiv({ cls: "b-set-r" }); r.createSpan({ text: label }); r.appendChild(el); return r; };
  const mk = (tag, cls) => { const e = document.createElement(tag); if (cls) e.className = cls; return e; };
  const check = (checked, on) => { const l = mk("label", "b-check"); const c = l.createEl("input", { type: "checkbox" }); c.checked = checked; c.onchange = () => on(c.checked); return l; };
  title(main, "Marché", null, "h2");
  row("Marché aux puces débloqué (sinon : prix et achats chez les marchands)", check(!!st.flea, (v) => store.setSetting("flea", v)));
  title(main, "Son", null, "h2");
  row("Son à la fin d'une quête", check(st.son !== false, (v) => store.setSetting("son", v)));
  title(main, "Fidélité chez les marchands", null, "h2");
  llBar(main);
  const lvNow = store.traderLevels ? store.traderLevels() : {};
  // Fence, Ref and the Lightkeeper have their own loyalty systems: shown only once a level is known
  const rows = Object.entries(store.db.traders).filter(([id, t]) => (t.lv || []).length > 1 && (lvNow[id] || !/fence|ref|lightkeeper/i.test(t.n))).map(([id, t]) => {
    const cur = lvNow[id] || 0, nx = t.lv[cur]; // lv[i] = what level i+1 asks
    return [id, t, cur, nx];
  });
  table(main, ["Marchand", "Ma fidélité", "Prochain niveau demande"], rows.map(([id, t, cur, nx]) => [
    (td) => trader(td, id),
    cur ? "LL" + cur : "?",
    (td) => {
      if (!cur) return td.createSpan({ cls: "b-muted", text: "règle ta fidélité ci-dessus" });
      if (!nx) return td.appendText("niveau max");
      const lv = store.settings.niveau || 0;
      td.createSpan({ cls: lv >= nx[0] ? "b-ok" : "b-warn-t", text: `niveau ${nx[0]}${lv >= nx[0] ? " ✓" : ` (toi : ${lv})`}` });
      const rep = ((store.estimatedLL(), store._ll.rep)[id] || 0).toFixed(2).replace(".", ",");
      if (nx[1]) td.appendText(` · réputation ${String(nx[1]).replace(".", ",")} (toi ≈ ${rep} d'après tes quêtes)`);
      if (nx[2]) td.appendText(` · ${money(nx[2])} dépensés chez lui`);
    }]));
  title(main, "Cartes", null, "h2");
  const sel = mk("select");
  [["2d", "Carte (2D)"], ["3d", "3D"]].forEach(([v, l]) => sel.createEl("option", { value: v, text: l }));
  sel.value = st.view === "3d" ? "3d" : "2d";
  sel.onchange = () => store.setSetting("view", sel.value);
  row("Vue par défaut", sel);
  title(main, "Zéro contact avec le jeu", null, "h2");
  main.createDiv({ cls: "b-muted", text: "Druzhina ne lit aucun fichier du jeu (ni logs, ni captures), ne regarde pas s'il tourne et n'affiche rien par-dessus. Ce qui change vient de toi (boutons de la page Sortie, statut des quêtes) ou de TarkovTracker." });
}

export function pageNouveautes(main) {
  const db = store.db, news = store.news || [];
  title(main, "Nouveautés du jeu", "Новое", "h1");
  main.createDiv({ cls: "b-muted", text: `Quêtes et objets apparus entre deux mises à jour des données (chaque jour). Données du ${db.date}.` });
  for (const [i, p] of (db.patchs || []).entries()) { // the latest patch open, older ones folded
    const d = main.createEl("details", { cls: "b-sec" });
    d.open = i === 0;
    d.createEl("summary", { cls: "b-sub" + (un(p.titre) && " b-un-h"), text: `Patch ${p.v} (${p.date}) — ${p.titre}` });
    for (const [t, lines] of p.blocs) {
      d.createDiv({ cls: "b-sub", text: t });
      const ul = d.createEl("ul");
      for (const l of lines) ul.createEl("li", { cls: un(t, l), text: l });
    }
    if (p.releve) d.createDiv({ cls: "b-muted", text: `Relevés des joueurs recoupés le ${p.releve.split("-").reverse().join("/")} : vérifie en raid, le jeu bouge vite.` });
    const src = d.createDiv({ cls: "b-muted" });
    [["Notes officielles (en anglais)", p.url], ...(p.sources || [])].forEach(([t, url], j) => {
      if (j) src.createSpan({ text: " · " });
      src.createEl("a", { href: url, text: t, attr: { target: "_blank", rel: "noopener" } });
    });
  }
  if (!news.length) { main.createDiv({ cls: "b-empty", text: "Rien de nouveau depuis le début du suivi." }); return; }
  for (const e of news) {
    const d = main.createDiv({ cls: "b-sec" });
    title(d, e.date, null, "h2");
    if (e.quests.length) {
      d.createDiv({ cls: "b-sub", text: `${e.quests.length} nouvelle${e.quests.length > 1 ? "s" : ""} quête${e.quests.length > 1 ? "s" : ""}` });
      const ul = d.createEl("ul");
      for (const q of e.quests.filter((q) => db.quests[q])) {
        const li = ul.createEl("li");
        link(li, "/quete/" + q, db.quests[q].n);
        li.createSpan({ cls: "b-muted", text: ` — ${db.traders[db.quests[q].tr]?.n || ""}, niveau ${db.quests[q].lvl}` });
      }
    }
    if (e.n_items) {
      d.createDiv({ cls: "b-sub", text: `${e.n_items} nouvel${e.n_items > 1 ? "s" : ""} objet${e.n_items > 1 ? "s" : ""}` });
      const ids = e.items.filter((i) => db.items[i]), c = d.createDiv({ cls: "b-chips" });
      for (const i of ids.slice(0, 60)) itemChip(c, i);
      if (ids.length > 60) {
        const more = d.createEl("button", { cls: "b-btn", text: `Voir les ${ids.length - 60} autres` });
        more.onclick = () => { more.remove(); for (const i of ids.slice(60)) itemChip(c, i); };
      }
    }
  }
}

// ---------------------------------------------------------------- season character: personal modifiers and their points
export function pageSaison(main) {
  const cfg = store.db.saison || {}, fr = cfg.fr || {};
  const mods = ((store.story || {}).mods || []).map(([n, p, en]) => ({ n, p, t: fr[n] && fr[n][0] === en ? fr[n][1] : en })); // changed on the wiki: its own text
  title(main, "Perso saisonnier", "Сезон", "h1");
  main.createDiv({ cls: "b-muted", text: `${cfg.nom || "Saison"}${cfg.fin ? `, jusqu'au ${cfg.fin.split("-").reverse().join("/")}` : ""}. Clique tes modificateurs : les malus paient les bonus. Points lus sur le wiki, relus chaque jour.` });
  if ((cfg.regles || []).length) {
    title(main, "Règles de la saison", null, "h2").classList.add("b-un-h");
    const ul = main.createEl("ul", { cls: "b-list" });
    for (const r of cfg.regles) ul.createEl("li", { cls: un(r), text: r });
    title(main, "Mes modificateurs", null, "h2");
  }
  if (!mods.length) { main.createDiv({ cls: "b-empty", text: "Liste des modificateurs pas encore lue sur le wiki." }); return; }
  const on = new Set(store.settings.mods || []), mine = mods.filter((m) => on.has(m.n));
  const keep = (names) => store.setSetting("mods", names).catch(() => {});
  const spent = -mine.filter((m) => m.p < 0).reduce((a, m) => a + m.p, 0), won = mine.filter((m) => m.p > 0).reduce((a, m) => a + m.p, 0);
  const bar = main.createDiv({ cls: "b-mod-bar", attr: { role: "status" } });
  bar.createSpan({ text: `Bonus ${spent}` });
  bar.createSpan({ text: `Malus ${won}` });
  bar.createEl("b", { cls: spent > won ? "b-loss" : "b-gain", text: spent > won ? `Il manque ${spent - won} point${spent - won > 1 ? "s" : ""}` : won > spent ? `${won - spent} point${won - spent > 1 ? "s" : ""} à dépenser` : "Équilibré" });
  if (mine.length) main.createDiv({ text: "À cocher dans le jeu : " + mine.map((m) => m.n).join(", ") });
  for (const [a, b] of (cfg.contraires || []).filter(([a, b]) => on.has(a) && on.has(b))) main.createDiv({ cls: "b-warn", text: `${a} et ${b} se contrarient.` });
  const pre = main.createDiv({ cls: "b-meta" });
  pre.createSpan({ cls: "b-muted", text: "Builds conseillés :" });
  for (const [t, names] of cfg.conseils || []) pre.createEl("button", { cls: "b-btn" + (names.length === on.size && names.every((n) => on.has(n)) ? " b-btn-main" : ""), text: t }).onclick = () => keep(names);
  if (on.size) pre.createEl("button", { cls: "b-btn", text: "Tout enlever" }).onclick = () => keep([]);
  const cols = main.createDiv({ cls: "b-mods" });
  for (const [label, list] of [["Bonus", mods.filter((m) => m.p < 0)], ["Malus", mods.filter((m) => m.p > 0)]]) {
    const c = cols.createDiv();
    title(c, label, null, "h2");
    for (const m of list.sort((a, b) => Math.abs(b.p) - Math.abs(a.p) || a.n.localeCompare(b.n))) {
      const b = c.createEl("button", { cls: "b-mod" + (on.has(m.n) ? " on" : ""), attr: { "aria-pressed": String(on.has(m.n)) } });
      b.createEl("b", { text: (m.p > 0 ? "+" : "") + m.p });
      const t = b.createSpan();
      t.createSpan({ cls: "b-mod-n", text: m.n });
      t.createSpan({ cls: "b-muted", text: m.t });
      b.onclick = () => keep(on.has(m.n) ? [...on].filter((n) => n !== m.n) : [...on, m.n]);
    }
  }
}

export function pageStats(main) {
  const db = store.db, raids = store.allRaids();
  title(main, "Mes raids", "Рейды", "h1");
  main.createDiv({ cls: "b-muted", text: "Tes raids notés avec « Je pars en raid » puis Survécu / Mort sur la page Sortie. L'issue se corrige aussi dans le tableau ci-dessous. Courbes : un relevé par jour (niveau et quêtes terminées, lus sur TarkovTracker)." });
  if (!raids.length && !Object.keys(store.history || {}).length) { main.createDiv({ cls: "b-empty", text: "Aucun raid enregistré pour l'instant." }); return; }
  for (const mode of Object.keys(MODES)) {
    const rs = raids.filter((r) => r.mode === mode);
    if (!rs.length && !(store.history || {})[mode]) continue;
    title(main, MODES[mode], null, "h2");
    progressChart(main, mode);
    const b = (store.settings.bilan || {})[mode];
    if (b) main.createDiv({ text: `Bilan du jeu au ${b.date.split("-").reverse().join("/")} : ${b.raids} raids, ${b.survecu} survécus (${Math.round((b.survecu / b.raids) * 100)} %), ${b.mort} morts${b.touriste ? `, ${b.touriste} en touriste` : ""}, ${b.kills} éliminations (${(b.kills / b.raids).toFixed(1).replace(".", ",")} par raid)${b.serie ? `, ${b.serie} survies d'affilée` : ""}` });
    if (!rs.length) continue;
    const by = {};
    for (const r of rs) (by[r.map] = by[r.map] || []).push(r);
    // QCM 2 n°31/33: the best map for me now = half my survival there (said outcomes; a neutral 50 % until 3 raids),
    // half how much of my current quests it holds
    if (mode === store.settings.mode) {
      const active = store.activeQuests(), maps = Object.keys(db.maps).filter((k) => k !== "night-factory" && k !== "ground-zero-21");
      const qs = Object.fromEntries(maps.map((k) => [k, active.filter((id) => db.quests[id].maps.includes(k)).length]));
      const qmax = Math.max(1, ...Object.values(qs));
      const rows = maps.map((k) => {
        const told = (by[k] || []).filter((x) => store.issues[x.start]), alive = told.filter((x) => store.issues[x.start] === "survécu").length;
        const surv = told.length >= 3 ? alive / told.length : 0.5;
        return { k, surv, told: told.length, q: qs[k], score: 0.5 * surv + 0.5 * qs[k] / qmax };
      }).filter((r) => r.q || r.told).sort((a, b) => b.score - a.score).slice(0, 3);
      if (rows.length) {
        const box = main.createDiv({ cls: "b-best" });
        box.createDiv({ cls: "b-best-h", text: "Meilleure carte pour toi maintenant" });
        rows.forEach((r, i) => {
          const line = box.createDiv({ cls: "b-best-r" + (i ? " alt" : "") });
          line.createSpan({ cls: "b-qname", text: `${i + 1}. ${db.maps[r.k]?.n || r.k}` });
          line.createSpan({ cls: "b-muted", text: ` — ${r.q} quête${r.q > 1 ? "s" : ""} en cours · survie ${r.told >= 3 ? Math.round(r.surv * 100) + " %" : "pas assez de raids notés"}` });
        });
      }
    }
    table(main, ["Carte", "Raids", "Survie", "PMC / scav", "Durée moyenne", "File moyenne"], Object.entries(by).sort((a, b) => b[1].length - a[1].length).map(([k, xs]) => {
      const d = xs.filter((x) => x.dur), q = xs.filter((x) => x.queue);
      const told = xs.filter((x) => store.issues[x.start]), alive = told.filter((x) => store.issues[x.start] === "survécu");
      return [db.maps[k]?.n || k, xs.length, told.length ? `${Math.round((alive.length / told.length) * 100)} % (${alive.length}/${told.length})` : "—",
        `${xs.filter((x) => x.side !== "Scav" && x.side !== "scav").length} / ${xs.filter((x) => x.side === "Scav" || x.side === "scav").length}`,
        d.length ? dur(d.reduce((a, x) => a + x.dur, 0) / d.length) : "", q.length ? Math.round(q.reduce((a, x) => a + x.queue, 0) / q.length) + " s" : ""];
    }));
  }
  title(main, "Derniers raids", null, "h2");
  table(main, ["Date", "Mode", "Carte", "Côté", "Durée", "File", "Issue"], raids.sort((a, b) => String(b.start).localeCompare(String(a.start))).slice(0, 30)
    .map((r) => [String(r.start || "").replace("T", " ").slice(0, 16), MODES[r.mode] || r.mode, db.maps[r.map]?.n || r.map, r.side, dur(r.dur), r.queue ? Math.round(r.queue) + " s" : "",
      (td) => {
        const sel = td.createEl("select");
        for (const [v, l] of [["", "—"], ["survécu", "Survécu"], ["mort", "Mort"], ["disparu", "Disparu"]]) sel.createEl("option", { value: v, text: l });
        sel.value = store.issues[r.start] || "";
        sel.onchange = () => store.setIssue(r.start, sel.value || undefined);
      }]));
}

// ---------------------------------------------------------------- Kappa / Lightkeeper
export function pageKappa(main) {
  const db = store.db, mode = store.settings.mode, st = store.st();
  title(main, `Kappa et Lightkeeper — ${MODES[mode]}`, "Каппа", "h1");
  // QCM 16: the Collector's items (found in raid, kept for Fence), handed ones struck out
  const col = Object.entries(db.quests).find(([, q]) => q.en === "Collector" && inMode(q, mode));
  if (col) {
    const objs = col[1].obj.filter((o) => o.k === "giveItem" && o.i.length);
    const handed = objs.filter((o) => (store.objective(o.id) || [])[0]);
    title(main, `Objets du Collectionneur : ${handed.length} / ${objs.length} remis`, "Коллекционер", "h2");
    main.createDiv({ cls: "b-muted", text: `Tous à trouver en raid (FIR), à remettre à Fence. Quête ${questStatus(db, st, col[0], mode)}.` });
    const g = main.createDiv({ cls: "b-loot" });
    for (const o of objs.sort((x, y) => !!(store.objective(x.id) || [])[0] - !!(store.objective(y.id) || [])[0])) {
      const id = o.i[0], it = db.items[id] || {}, done = (store.objective(o.id) || [])[0];
      const t = g.createEl("a", { cls: "b-loot-i fir" + (done ? " b-chip-done" : ""), href: "#/objet/" + id });
      img(t, it.img, "md");
      t.createDiv({ cls: "b-loot-s", text: it.s || it.n });
      t.title = it.n + (done ? " — remis" : " — à garder si trouvé en raid");
    }
  }
  for (const [flag, label] of [["kappa", "Conteneur Kappa"], ["lk", "Lightkeeper"]]) {
    const qs = Object.entries(db.quests).filter(([, q]) => q[flag] && inMode(q, mode));
    if (!qs.length) continue;  // tarkov.dev marks no quest for it (Lightkeeper today)
    const done = qs.filter(([id]) => questStatus(db, st, id, mode) === "terminée");
    const pct = qs.length ? Math.round((done.length / qs.length) * 100) : 0;
    title(main, `${label} : ${done.length} / ${qs.length}`, null, "h2");
    const bar = main.createDiv({ cls: "b-bar" });
    bar.createDiv({ cls: "b-bar-in", attr: { style: `width:${pct}%` } });
    bar.createSpan({ text: pct + " %" });
    const left = qs.filter(([id]) => questStatus(db, st, id, mode) !== "terminée");
    const by = {};
    for (const [id, q] of left) (by[q.tr] = by[q.tr] || []).push(id);
    const grid = main.createDiv({ cls: "b-kgrid" });
    for (const [tr, ids] of Object.entries(by).sort((a, b) => b[1].length - a[1].length)) {
      const col = grid.createDiv({ cls: "b-kcol" });
      const h = col.createDiv({ cls: "b-meta" });
      trader(h, tr);
      h.createSpan({ cls: "b-muted", text: `${ids.length} restante${ids.length > 1 ? "s" : ""}` });
      for (const id of ids.sort((a, b) => db.quests[a].lvl - db.quests[b].lvl)) {
        const r = col.createDiv({ cls: "b-tree-r" });
        statusBadge(r, questStatus(db, st, id, mode));
        link(r, "/quete/" + id, db.quests[id].n);
      }
    }
  }
}

// ---------------------------------------------------------------- Stuffs (kits by level, live trader prices)
export function stuffRange(k) {
  const m = /(\d+)\D+(\d+)/.exec(k.tranche) || /(\d+)\+/.exec(k.tranche);
  if (!m) return [0, 99];
  return [Number(m[1]), m[2] ? Number(m[2]) : 99];
}

export function stuffCard(parent, k, compact) {
  const card = parent.createDiv({ cls: "b-stuff" });
  const h = card.createDiv({ cls: "b-stuff-h" });
  h.createSpan({ cls: "b-qname", text: k.titre });
  h.createSpan({ cls: "b-price", text: money(k.cout) });
  card.createDiv({ cls: "b-muted", text: `${k.situation} · tout achetable dès le niveau ${k.niveau}` });
  const locked = k.items.map(([, iid]) => store.db.items[iid]).filter((it) => it && it.buy && !store.canBuy(it.buy[0], it.buy[2]));
  if (locked.length) card.createDiv({ cls: "b-warn", text: "Fidélité manquante : " + [...new Set(locked.map((it) => `${store.db.traders[it.buy[0]]?.n} LL${it.buy[2]} (${it.s || it.n})`))].join(", ") });
  const c = card.createDiv({ cls: "b-chips" });
  for (const [role, iid, qty] of k.items) { const ch = itemChip(c, iid, qty > 1 ? qty : 0, { short: true }); ch.title = role + " — " + ch.title; }
  if (!compact) {
    if (k.idee) card.createDiv({ cls: "b-muted", text: k.idee });
    if (k.conseils.length) { const ul = card.createEl("ul"); k.conseils.forEach((x) => ul.createEl("li", { text: x })); }
  }
  return card;
}

export function pageStuffs(main, arg, state) {
  const db = store.db, lvl = store.settings.niveau || 0;
  title(main, "Stuffs", "Снаряжение", "h1");
  main.createDiv({ cls: "b-muted", text: "Kits par tranche de niveau, prix des marchands mis à jour chaque jour. Ta tranche est en premier." });
  // QCM 23: by budget and by map (a kit names its maps in its "situation"; "Polyvalent" fits them all)
  const mapNames = Object.entries(db.maps).filter(([k]) => k !== "night-factory" && k !== "ground-zero-21");
  filterBar(main, state, [
    { type: "select", key: "budget", options: [["0", "Tout budget"], ["150000", "≤ 150 k ₽"], ["300000", "≤ 300 k ₽"], ["500000", "≤ 500 k ₽"], ["1000000", "≤ 1 M ₽"]] },
    { type: "select", key: "carte", options: [["toutes", "Toutes les cartes"], ...mapNames.map(([k, m]) => [k, m.n])] },
  ], () => { box.empty(); draw(); });
  const box = main.createDiv();
  const draw = () => {
  const fits = (k) => {
    if (Number(state.budget) && (k.cout || 0) > Number(state.budget)) return false;
    if (state.carte === "toutes") return true;
    const sit = (k.situation || "").toLowerCase(), n = (db.maps[state.carte]?.n || "").toLowerCase();
    return sit.includes(n) || /polyvalent|toutes/.test(sit) || !/(douanes|bois|littoral|échangeur|usine|phare|base|rues|labo|point zéro|terminal|labyrinthe)/.test(sit);
  };
  const kits = [...(db.stuffs || [])].filter(fits).sort((a, b) => {
    const ina = (([lo, hi]) => lvl >= lo && lvl <= hi)(stuffRange(a)), inb = (([lo, hi]) => lvl >= lo && lvl <= hi)(stuffRange(b));
    const w = (k) => stuffRange(k)[1] - stuffRange(k)[0];  // "tous niveaux" also matches: the narrower, truer range first
    return inb - ina || (ina && w(a) - w(b)) || stuffRange(a)[0] - stuffRange(b)[0];
  });
  let tr = null;
  if (!kits.length) box.createDiv({ cls: "b-empty", text: "Aucun kit pour ce budget et cette carte." });
  for (const k of kits) {
    if (k.tranche !== tr) { tr = k.tranche; title(box, "Tranche " + tr, null, "h2"); }
    stuffCard(box, k, false);
  }
  };
  draw();
}
