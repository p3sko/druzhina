// PvP tips gathered from the community (astuces.json, loaded only when the page opens), and two rankings from the game's own numbers.
import { store } from "../store.js";
import { spaceGain, headsets } from "../../logic.js";
import { title, itemChip, money, table, flea, fleaOpen } from "../ui.js";

const TRUST = { data: ["Données du jeu", "ready"], sur: ["Recoupé", "scav"], partage: ["Avis partagés", "warn"], avis: ["Un seul avis", ""] };
let cache = null;

export function pageAstuces(main) {
  const db = store.db;
  title(main, "Astuces PvP", "Советы", "h1");
  const box = main.createDiv();
  const draw = (d) => {
    box.createDiv({ cls: "b-muted", text: `Conseils de la communauté relevés le ${d.maj}, résumés et recoupés. « Recoupé » : plusieurs sources ou une annonce des développeurs. Les numéros renvoient aux sources en bas.` });
    const grid = box.createDiv({ cls: "b-tips" });
    for (const s of d.sections) {
      const c = grid.createEl("section", { cls: "b-dash-c" });
      c.createEl("h2", { cls: "b-dash-h", text: s.t });
      const ul = c.createEl("ul", { cls: "b-tips-l" });
      for (const [t, k, src] of s.tips) {
        const li = ul.createEl("li", { text: t });
        li.createSpan({ cls: "b-tag " + TRUST[k][1], text: TRUST[k][0] });
        if (src.length) li.createSpan({ cls: "b-tips-s", text: src.map((i) => i + 1).join(", "), attr: { title: src.map((i) => d.sources[i][0]).join("\n") } });
      }
    }
    // what each case really brings, cheapest per slot first
    title(box, "Caisses : la place gagnée", null, "h2");
    box.createDiv({ cls: "b-muted", text: "Cases gagnées = cases dedans moins cases prises dans la réserve. " + (fleaOpen() ? "Prix le plus bas entre marché et marchands" : "Prix des marchands (marché verrouillé)") + " ; « troc » : voir la fiche de l'objet. Une caisse spécialisée ne prend que son type d'objet : elle n'est rentable que si tu as de quoi la remplir. La Lucky Scav prend les objets de troc." });
    table(box, ["Caisse", "Prend", "Contient", "Gagne", "Prix", "Par case gagnée"], spaceGain(db, flea).map((r) =>
      [(td) => itemChip(td, r.id), r.took, r.cap, "+" + r.gain, r.price ? money(r.price) : "troc", r.price ? money(Math.round(r.price / r.gain)) : ""]));
    title(box, "Casques : qui entend le plus loin", null, "h2");
    box.createDiv({ cls: "b-muted", text: "Chiffres du jeu : distance d'écoute en plus, et distorsion (plus c'est bas, plus le son est net)." });
    table(box, ["Casque", "Distance", "Distorsion", "Prix"], headsets(db, flea).map((r) => [(td) => itemChip(td, r.id), `+${r.dist} %`, r.noise + " %", r.price ? money(r.price) : "butin ou troc"]));
    title(box, "Sources", null, "h2");
    const ol = box.createEl("ol", { cls: "b-muted" });
    for (const [n, u] of d.sources) { const li = ol.createEl("li"); if (u) li.createEl("a", { text: n, href: u, attr: { target: "_blank", rel: "noopener" } }); else li.setText(n); }
  };
  if (cache) return draw(cache);
  fetch("astuces.json").then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); })
    .then((d) => draw((cache = d))).catch((e) => box.createDiv({ cls: "b-empty", text: "Astuces indisponibles : " + e.message }));
}
