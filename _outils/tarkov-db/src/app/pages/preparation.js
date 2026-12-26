// The preparation window (opened on screen 2 by its button on the Sortie page; closed when I start the raid):
// read-only, minimal — the checklist first, then what to keep, the bosses, the quests left here and the story.
import { store } from "../store.js";
import { title, link, itemChip, money } from "../ui.js";
import { raidBrief, lootOf } from "./cartes.js";
import { itemSource } from "./objets.js";

export function pagePreparation(main) {
  const box = main.createDiv({ cls: "b-prep" });
  raidBrief().then((b) => draw(box, b)).catch(() => box.createDiv({ cls: "b-empty", text: "Préparation indisponible." }));
}

// where each FIR item spawns, by item: the server keeps the wiki's answer 30 days, this keeps it for the window's life
const spots = new Map();
function spotsOf(id) {
  if (!spots.has(id)) {
    const it = store.db.items[id] || {};
    const t = it.wiki ? decodeURIComponent(it.wiki.split("/wiki/")[1] || "").replace(/_/g, " ") : "";
    spots.set(id, t ? fetch("/api/lieux-objet?t=" + encodeURIComponent(t)).then((r) => (r.ok ? r.json() : {})).catch(() => ({})) : Promise.resolve({}));
  }
  return spots.get(id);
}
// [found on this map, most containers first] and [the rest]; a key belongs to the map it opens
export async function firHere(b) {
  const scored = [];
  for (const [id, e] of b.fir) {
    const it = store.db.items[id] || {};
    let n = 0;
    if (it.c === "Clés" && it.sc) n = it.sc === b.name ? 1 : 0;
    else for (const c of (await spotsOf(id)).conteneurs || []) n += ((lootOf(c) || {}).maps || {})[b.key] || 0;
    scored.push([id, e, n]);
  }
  const h = scored.filter((x) => x[2] > 0).sort((x, y) => y[2] - x[2]);
  return [h, scored.filter((x) => !x[2])];
}

function draw(box, b) {
  box.empty();
  if (!b) { box.createDiv({ cls: "b-empty", text: "Choisis une carte sur la page Sortie." }); return; }
  title(box, "Préparation — " + b.name, "Подготовка", "h1");
  if (!b.ids.length) {
    box.createDiv({ cls: "b-warn", text: `Aucune quête cochée pour ${b.name}. Prépare le raid sur la page Sortie.` });
  }
  // the checklist: ticked boxes are forgotten at the next raid (key: the last raid's start)
  const cycle = "prep:" + (store.raid.start || "debut");
  const ticked = new Set(JSON.parse(localStorage.getItem(cycle) || "[]"));
  const sec = (t) => { box.createEl("h2", { cls: "b-prep-h", text: t }); return box.createDiv({ cls: "b-prep-s" }); };
  const s1 = sec("À emporter");
  const row = (id, label, item, n) => {
    const l = s1.createEl("label", { cls: "b-prep-row" + (ticked.has(id) ? " done" : "") });
    const c = l.createEl("input", { type: "checkbox" });
    c.checked = ticked.has(id);
    c.onchange = () => {
      c.checked ? ticked.add(id) : ticked.delete(id);
      l.classList.toggle("done", c.checked);
      localStorage.setItem(cycle, JSON.stringify([...ticked]));
    };
    if (!item) { l.createSpan({ text: label }); return; }
    itemChip(l, item, n || 0);
    // where to get it before the raid (quest items come from the raid itself)
    if (!(store.db.items[item] || {}).quest) {
      const src = itemSource(item);
      l.createSpan({ cls: "b-prep-src" + (src.later ? " later" : ""), text: src.text + (src.price ? ` · ${money(src.price * (n || 1))}` : "") });
    }
  };
  b.keys.forEach((k) => row("k" + k, null, k));
  b.bring.forEach(([i, n]) => row("i" + i, null, i, n));
  if (b.exit) {
    if (store.settings.mode === "saison") row("exs", "Saison : vérifie la sortie en raid (double O), l'accès est limité");
    row("ex", `Sortie : ${b.exit.name}${b.exit.free ? " (libre)" : " — " + b.exit.cond}`);
    b.exit.items.filter(([i]) => !b.bring.some(([j]) => j === i)).forEach(([i, n]) => row("x" + i, null, i, n));
    b.exit.notes.forEach((t, k) => row("xn" + k, t));
  }
  else s1.createDiv({ cls: "b-muted", text: "Pas de sortie choisie : la plus proche sera proposée en raid." });
  if (!b.keys.length && !b.bring.length) s1.createDiv({ cls: "b-muted", text: "Ni clé ni objet demandé par les quêtes cochées." });

  if (b.fir.length) {
    const s = sec("À garder si trouvé en raid");
    const note = s.createDiv({ cls: "b-muted", text: "Tri selon les conteneurs de cette carte…" });
    const here = s.createDiv({ cls: "b-chips" }), awayT = s.createDiv({ cls: "b-muted" }), away = s.createDiv({ cls: "b-chips b-prep-away" });
    const show = (g, list, max) => { g.empty(); list.slice(0, max).forEach(([id, e]) => itemChip(g, id, e.need, { fir: true })); };
    show(here, b.fir, 12); // until the wiki answers: the biggest needs
    firHere(b).then(([h, a]) => {
      note.setText(h.length ? `Trouvables sur ${b.name} (conteneurs d'après le wiki) :` : `Aucun n'est connu sur ${b.name} : garde-les si tu tombes dessus.`);
      show(here, h, 12);
      awayT.setText(a.length ? "Plutôt ailleurs, ou lieu inconnu :" : "");
      show(away, a, 8);
    });
  }
  if (b.bosses.length) sec("Boss possibles").createDiv({ text: b.bosses.map(([n, pc]) => `${n} ${pc} %`).join(" · ") });
  if (b.quests.length) {
    const s = sec("Quêtes du raid");
    for (const q of b.quests) {
      const d = s.createDiv({ cls: "b-prep-q" });
      link(d, "/quete/" + q.id, q.n, "b-qname");
      if (!q.left.length) d.createDiv({ cls: "b-muted", text: "Rien à faire sur cette carte (déjà fait ou ailleurs)." });
      const ul = d.createEl("ul");
      q.left.slice(0, 6).forEach((t) => ul.createEl("li", { text: t }));
    }
  }
  if (b.story.length) {
    const s = sec("Histoire sur cette carte");
    const ul = s.createEl("ul");
    b.story.forEach((o) => ul.createEl("li", { text: `${o.ch} : ${o.t} (≈ ${o.near})` }));
  }
}
