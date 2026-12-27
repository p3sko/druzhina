// Home dashboard (QCM 33/34): a strip of key figures, then what to do next, most urgent first:
// quests to hand in, quests closest to done, the map worth a raid, the last raid, the story, the hideout, shopping.
import { store } from "../store.js";
import { questStatus, inMode, MODES, un } from "../../logic.js";
import { title, link, money, wfr, statusButton } from "../ui.js";
import { progressBar, prepareRaid } from "./cartes.js";
import { nextBuilds } from "./autres.js";
import { itemSource } from "./objets.js";

const SKIP_MAPS = new Set(["night-factory", "ground-zero-21"]); // same plans as Usine / Point zéro
const mapName = (k) => store.db.maps[k]?.n || k;

const doneShare = (id) => store.progress(id) / 100;

function raidLink(parent, k, qid, text = "préparer ce raid") {
  const a = parent.createEl("a", { cls: "b-link", text, href: "#/sortie" });
  a.onclick = (e) => { e.preventDefault(); prepareRaid(k, qid); };
  return a;
}

export function pageAccueil(main) {
  const db = store.db, mode = store.settings.mode, st = store.st();
  title(main, `Tableau de bord — ${MODES[mode]}`, "Главная", "h1");
  const fresh = (store.news || [])[0];
  const patch = (db.patchs || [])[0];
  if (patch && Date.now() - Date.parse(patch.date) < 14 * 864e5) link(main, "/nouveautes", `Patch ${patch.v} — ${patch.titre} : ce qui change →`, "b-news" + un(patch.titre));
  else if (fresh && (fresh.quests || []).length) link(main, "/nouveautes", `Nouveau : ${fresh.quests.length} quête(s) et ${fresh.n_items} objet(s) (${fresh.date}) →`, "b-news");
  if (mode === "saison") link(main, "/saison", "Perso saisonnier : choisir les modificateurs →", "b-news un");
  const active = store.activeQuests();
  const shares = Object.fromEntries(active.map((id) => [id, doneShare(id)]));
  const ready = active.filter((id) => shares[id] >= 1);
  const raids = store.allRaids().filter((r) => r.mode === mode && r.dropped).sort((a, b) => a.start.localeCompare(b.start));

  // ---- key figures
  // every status computed once for the whole page (the app must stay light)
  const all = Object.entries(db.quests).filter(([, q]) => inMode(q, mode));
  const S = Object.fromEntries(all.map(([id]) => [id, questStatus(db, st, id, mode)]));
  const done = all.filter(([id]) => S[id] === "terminée").length;
  const hist = (store.history || {})[mode] || {}, days = Object.keys(hist).sort();
  // against the last day before today that has a count (a week away is not "since yesterday")
  const day = (t) => new Date(t).toLocaleDateString("sv"), now = day(Date.now()), yest = day(Date.now() - 864e5);
  const prev = days.filter((d) => d < now && hist[d][1]).pop();
  const today = prev ? done - hist[prev][1] : 0;
  const since = prev === yest ? "depuis hier" : prev ? `depuis le ${prev.slice(8)}/${prev.slice(5, 7)}` : "";
  const kap = all.filter(([, q]) => q.kappa), kapDone = kap.filter(([id]) => S[id] === "terminée").length;
  const told = raids.slice(-10).filter((r) => store.issues[r.start]);
  const alive = told.filter((r) => store.issues[r.start] === "survécu").length;
  const chs = ((store.story || {}).chapitres || []).filter((c) => store.chapter(c.id).st === "en cours");
  const kpis = main.createDiv({ cls: "b-kpis" });
  const kpi = (v, l, href, tip, cls = "") => {
    const k = kpis.createEl(href ? "a" : "div", { cls: "b-kpi " + cls, attr: href ? { href: "#" + href } : {} });
    k.createDiv({ cls: "b-kpi-v", text: String(v) });
    k.createDiv({ cls: "b-kpi-l", text: l });
    if (tip) k.title = tip;
  };
  kpi(store.settings.niveau || "?", "niveau", null, "Ton niveau se change en haut de l'appli : clique sur NIV");
  kpi(active.length, "quêtes en cours", "/quetes");
  kpi(ready.length, "à rendre", null, "Tous les objectifs faits : va les rendre au marchand", ready.length ? "hot" : "");
  kpi(`${done}${today > 0 ? ` (+${today})` : ""}`, "terminées", "/stats", today > 0 ? `${today} ${since}` : "");
  // quests done per day, last 14 days: a tiny inline line, no chart library
  const pts = days.slice(-14).map((d) => hist[d][1] || 0);
  if (pts.length > 1) {
    const lo = Math.min(...pts), hi = Math.max(...pts), w = 90, h = 24;
    const xy = pts.map((v, i) => `${(i / (pts.length - 1)) * w},${h - 2 - ((v - lo) / (hi - lo || 1)) * (h - 4)}`).join(" ");
    kpis.lastChild.insertAdjacentHTML("beforeend", `<svg class="b-spark" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><polyline points="${xy}" fill="none" stroke="#9aab5c" stroke-width="1.5"/></svg>`);
  }
  if (kap.length) kpi(`${Math.round((kapDone / kap.length) * 100)} %`, "Kappa", "/kappa", `${kapDone} / ${kap.length} quêtes`);
  const bilan = (store.settings.bilan || {})[store.settings.mode]; // the game's own totals, as I gave them: they beat the few raids noted here
  if (bilan) kpi(`${Math.round((bilan.survecu / bilan.raids) * 100)} %`, `survie (${bilan.raids} raids)`, "/stats", `${bilan.survecu} survécus, ${bilan.mort} morts, ${bilan.kills} éliminations`);
  else kpi(told.length ? `${Math.round((alive / told.length) * 100)} %` : "—", "survie (10 raids)", "/stats",
    told.length ? `${alive} survécu(s) sur ${told.length} raids renseignés` : "Renseigne l'issue de tes raids (carte de fin de raid)");

  const grid = main.createDiv({ cls: "b-dash" });
  const card = (t, cls = "") => { const c = grid.createDiv({ cls: "b-dash-c " + cls }); c.createEl("h2", { cls: "b-dash-h", text: t }); return c; };

  // ---- against players: the maps where my quests are (or, none taken yet, those I can take), straight to their points
  if (mode !== "pve") {
    const mine = active.length > 0, n = {};
    for (const id of mine ? active : all.filter(([id]) => S[id] === "disponible").map(([id]) => id))
      for (const k of db.quests[id].maps) if (!SKIP_MAPS.has(k)) n[k] = (n[k] || 0) + 1;
    const top = Object.entries(n).sort((a, b) => b[1] - a[1]).slice(0, 6);
    if (top.length) {
      const c = card("Aide PvP : où aller");
      c.createDiv({ cls: "b-muted", text: `${mine ? "Quêtes en cours" : "Quêtes à prendre"} par carte. La carte montre leurs points, les apparitions PMC et la sortie la plus proche.` });
      const r = c.createDiv({ cls: "b-meta" });
      for (const [k, x] of top) link(r, "/carte/" + k, `${mapName(k)} (${x})`, "b-btn");
      link(c.createDiv(), "/astuces", "Astuces PvP : réglages, son, combat, stockage →");
    }
  }

  // ---- quests to hand in: every main objective done, only the trader visit left
  if (ready.length) {
    const c = card(`À rendre au marchand (${ready.length})`, "hot");
    const byTr = {};
    for (const id of ready) (byTr[db.quests[id].tr] = byTr[db.quests[id].tr] || []).push(id);
    for (const [tr, ids] of Object.entries(byTr)) {
      const r = c.createDiv({ cls: "b-dash-row" });
      r.createSpan({ cls: "b-qname", text: (db.traders[tr]?.n || "") + " : " });
      ids.forEach((id, i) => { if (i) r.appendText(", "); link(r, "/quete/" + id, db.quests[id].n); statusButton(r, id, "terminée", "Rendue"); });
    }
  }

  // ---- quests closest to done (not yet ready)
  const c1 = card("Prochaines quêtes à finir");
  // most done first; then the fewest main objectives left (a one-step quest is nearer than a ten-step one)
  const leftOf = (id) => (db.quests[id].obj || []).filter((o) => !o.o && !(store.objective(o.id) || [])[0]).length;
  const near = active.filter((id) => shares[id] < 1).sort((a, b) => shares[b] - shares[a] || leftOf(a) - leftOf(b) || db.quests[a].lvl - db.quests[b].lvl).slice(0, 6);
  if (!near.length) c1.createDiv({ cls: "b-muted", text: "Aucune quête en cours." });
  for (const id of near) {
    const r = c1.createDiv({ cls: "b-dash-q" });
    link(r, "/quete/" + id, db.quests[id].n, "b-qname");
    progressBar(r, id);
    const m = r.createDiv({ cls: "b-muted" });
    const n = leftOf(id);
    m.setText(`${n} objectif${n > 1 ? "s" : ""} · ` + (db.quests[id].maps.map(mapName).join(", ") || "n'importe quelle carte"));
    const k0 = db.quests[id].maps.find((k) => !SKIP_MAPS.has(k));
    if (k0) { m.appendText(" · "); raidLink(m, k0, id); }
  }

  // ---- quests to take at the traders (available, not started), by trader
  const avail = all.filter(([id]) => S[id] === "disponible");
  if (avail.length) {
    const c = card(`À prendre chez les marchands (${avail.length})`);
    const byTr = {};
    for (const [id, q] of avail) (byTr[q.tr] = byTr[q.tr] || []).push(id);
    for (const [tr, ids] of Object.entries(byTr).sort((a, b) => b[1].length - a[1].length).slice(0, 5)) {
      const r = c.createDiv({ cls: "b-dash-row" });
      r.createSpan({ cls: "b-qname", text: `${db.traders[tr]?.n || ""} (${ids.length}) : ` });
      ids.sort((a, b) => db.quests[a].lvl - db.quests[b].lvl).slice(0, 3).forEach((id, i) => { if (i) r.appendText(", "); link(r, "/quete/" + id, db.quests[id].n); statusButton(r, id, "en cours", "Prise"); });
      if (ids.length > 3) r.appendText(" …");
    }
  }
  // ---- what the next levels unlock: quests held back only by my level
  const lv = store.settings.niveau || 0;
  const soon = all.filter(([id, q]) => S[id] === "pas commencée" && q.lvl > lv && q.lvl <= lv + 2
    && (q.pre || []).every((p) => S[p] === "terminée" || !db.quests[p] || !inMode(db.quests[p], mode)));
  if (lv && soon.length) {
    const c = card("Au prochain niveau");
    for (const L of [lv + 1, lv + 2]) {
      const ids = soon.filter(([, q]) => q.lvl === L).map(([id]) => id);
      if (!ids.length) continue;
      const r = c.createDiv({ cls: "b-dash-row" });
      r.createSpan({ cls: "b-qname", text: `Niveau ${L} : ` });
      ids.slice(0, 4).forEach((id, i) => { if (i) r.appendText(", "); link(r, "/quete/" + id, db.quests[id].n); });
      if (ids.length > 4) r.appendText(` + ${ids.length - 4}`);
    }
  }

  // ---- map worth a raid: the most quests still to do there, then their XP
  const c2 = card("Carte conseillée");
  const per = {};
  for (const id of active) {
    if (shares[id] >= 1) continue;
    for (const k of db.quests[id].maps) {
      if (SKIP_MAPS.has(k)) continue;
      const e = (per[k] = per[k] || { n: 0, xp: 0, names: [] });
      e.n++; e.xp += db.quests[id].xp || 0; e.names.push(db.quests[id].n);
    }
  }
  const best = Object.entries(per).sort((a, b) => b[1].n - a[1].n || b[1].xp - a[1].xp).slice(0, 3);
  if (!best.length) c2.createDiv({ cls: "b-muted", text: "Aucune quête en cours sur une carte." });
  best.forEach(([k, e], i) => {
    const r = c2.createDiv({ cls: "b-dash-map" + (i ? " alt" : "") });
    r.createDiv({ cls: "b-dash-mapn", text: `${mapName(k)} — ${e.n} quête${e.n > 1 ? "s" : ""} · ${Math.round(e.xp / 1000)} k XP` });
    if (!i) r.createDiv({ cls: "b-muted", text: e.names.slice(0, 5).join(" · ") + (e.names.length > 5 ? " …" : "") });
    const b = r.createEl("button", { cls: "b-btn" + (i ? "" : " b-btn-main"), text: i ? "Préparer" : "Préparer la sortie" });
    b.onclick = () => store.setSetting("map", k).then(() => { location.hash = "#/sortie"; });
  });

  // ---- last raid: where, how long, how it ended (one click if not said yet), what it finished
  const last = raids[raids.length - 1];
  if (last) {
    const c = card("Dernier raid");
    const issue = store.issues[last.start];
    c.createDiv({ cls: "b-dash-mapn", text: `${mapName(last.map)} — ${last.side || "PMC"}` });
    c.createDiv({ cls: "b-muted", text: `${last.start.slice(8, 10)}/${last.start.slice(5, 7)} à ${last.start.slice(11, 16)} · ${last.dur ? Math.round(last.dur / 60) + " min" : "durée inconnue"}${issue ? " · " + issue : ""}` });
    if (!issue) {
      const row = c.createDiv({ cls: "b-issue" });
      for (const [v, l] of [["survécu", "Survécu"], ["mort", "Mort"], ["disparu", "Disparu"]])
        row.createEl("button", { text: l }).onclick = () => store.setIssue(last.start, v);
    }
    const since = Date.parse(last.start.replace(" ", "T")) / 1000 || 0;
    const fin = Object.entries(st).filter(([, v]) => v[0] === "terminée" && v[1] >= since).map(([q]) => q);
    if (fin.length) {
      const r = c.createDiv({ cls: "b-dash-row" });
      r.appendText("Terminées depuis : ");
      fin.slice(0, 4).forEach((q, i) => { if (i) r.appendText(", "); link(r, "/quete/" + q, db.quests[q]?.n || q); });
    }
    link(c, "/stats", "Tous mes raids →");
  }

  // ---- story: the next step of each chapter in progress
  if (chs.length) {
    const c = card(`Histoire (${chs.length} en cours)`);
    for (const ch of chs.slice(0, 3)) {
      const me = store.chapter(ch.id), dn = me.done || [], i = (ch.objs || []).findIndex((o, j) => !o.opt && !dn.includes(j));
      const r = c.createDiv({ cls: "b-dash-q" });
      r.createDiv({ cls: "b-qname", text: ch.fr || ch.en });
      if (i < 0) { r.createDiv({ cls: "b-muted", text: "Tous les objectifs cochés." }); continue; }
      const o = ch.objs[i], m = r.createDiv({ cls: "b-muted", text: wfr(o.t) });
      if (o.pos) { m.appendText(" · "); link(m, `/carte/${o.pos.map}?lieu=${o.pos.x.toFixed(4)},${o.pos.y.toFixed(4)}`, `${mapName(o.pos.map)}, vers ${o.pos.near}`); }
    }
    link(c, "/histoire", "Page Histoire →");
  }

  // ---- hideout: buildable now, in the advised order (what it unlocks first)
  const c3 = card("Planque : à construire");
  const can = nextBuilds();
  can.slice(0, 5).forEach((b) => c3.createDiv({ cls: "b-dash-row", text: `${b.n} → niveau ${b.lv} · ${b.opens.length ? "débloque " + b.opens.length + " · " : ""}${b.items ? `${b.items} objet${b.items > 1 ? "s" : ""}` : "seulement de l'argent"}` }));
  if (!can.length) c3.createDiv({ cls: "b-muted", text: "Rien de constructible pour l'instant." });
  link(c3, "/planque", "Liste d'achats de la planque →");

  // ---- shopping for the quests: what to buy (and its cost), what to find in raid
  {
    // distinct items, as on the shopping page
    const buy = new Set(), find = new Set();
    let cost = 0;
    for (const id of active) for (const o of db.quests[id].obj) {
      if (!["giveItem", "plantItem", "mark", "useItem"].includes(o.k) || !o.i.length) continue;
      const pr = store.objective(o.id), left = pr && pr[0] ? 0 : (o.n || 1) - ((pr && pr[1]) || 0);
      if (left <= 0) continue;
      if (o.fir) find.add(o.i[0]);
      else { buy.add(o.i[0]); cost += itemSource(o.i[0]).price * left; }
    }
    const nb = buy.size, nf = find.size;
    const c = card("Courses des quêtes");
    c.createDiv({ cls: "b-dash-row", text: nb ? `${nb} objet${nb > 1 ? "s" : ""} à acheter · ${money(cost)}` : "Rien à acheter." });
    c.createDiv({ cls: "b-dash-row", text: nf ? `${nf} objet${nf > 1 ? "s" : ""} à trouver en raid (FIR)` : "Rien à trouver en raid." });
    link(c, "/courses", "Liste de courses →");
  }
}
