// The flat plan's shared pieces (marker kinds, plan colours, floor names and pictures), with no 3D library:
// the 2D map and the route use them, and the 3D map (three.js, loaded only when asked) reuses them.

export const KINDS = {
  quest: { label: "Quêtes", color: "#e8a531", icon: "exclamation-mark" },
  ex_pmc: { label: "Extractions PMC", color: "#4caf50", icon: "door-exit" },
  ex_shared: { label: "Extractions PMC + Scav", color: "#c9b03a", icon: "door-exit" },
  ex_scav: { label: "Extractions Scav", color: "#3fa7b5", icon: "door-exit" },
  transit: { label: "Transits", color: "#9b6fd6", icon: "arrows-exchange" },
  boss: { label: "Boss", color: "#c0392b", icon: "skull" },
  key: { label: "Serrures", color: "#b8912f", icon: "key" },
  loot: { label: "Butin de valeur", color: "#d9d4c4", icon: "diamond" },
  hazard: { label: "Dangers", color: "#e2632b", icon: "alert-triangle" },
  spawn: { label: "Apparitions PMC", color: "#b9c2ca", icon: "crosshair" },
  pin: { label: "Mes épingles", color: "#d14a8a", icon: "map-pin" },
  untar: { label: "UNTAR", color: "#5b92e5", icon: "shield" }, // my pins on their posts: no source gives positions yet
  story: { label: "Histoire", color: "#b98cf0", icon: "flag" },
  player: { label: "Ma position", color: "#25c6da", icon: "current-location" },
};
export const DEFAULT_KINDS = ["quest", "ex_pmc", "ex_shared", "spawn", "pin", "player", "story"];

// Bogatyr palette for the tarkov.dev SVG classes (their teal/blue default is hard to read next to the app)
export const PLAN_CSS = `
.land{fill:#22271b!important}.trees{fill:#18221a!important}.water{fill:#142637!important}.rock{fill:#3a382e!important}
.gravel{fill:#373224!important}.wood{fill:#382d20!important}.cement{fill:#3c3e3a!important}.tarmac{fill:#30322c!important}
.road_tarmac{stroke:#8f7547!important}.road_gravel{stroke:#6b5838!important}
.building{fill:#4a4434!important;stroke:#cdbd8c!important;stroke-width:1.2px!important;vector-effect:non-scaling-stroke}
.floor{fill:#5a5443!important;stroke:#a99a6e!important;stroke-width:.8px!important;vector-effect:non-scaling-stroke}
.wall,.building.wall{fill:#1a1d14!important;stroke:#0b0d09!important;stroke-width:.5px!important;vector-effect:non-scaling-stroke}
.locked{fill:#5c332d!important}#Unacessible{fill:#151910!important;opacity:1!important}.danger{fill:none!important;stroke:#a8473a!important;stroke-dasharray:6 4!important;stroke-width:1.5!important}.stairs{fill:#8a7d55!important}
.map_border{stroke:#000!important}.shadow{filter:none!important}
.outline{fill:none!important;stroke:#cdbd8c!important;stroke-width:1.5px!important;vector-effect:non-scaling-stroke}
.fence{stroke:#6e6a5c!important}.railroad{stroke:#6b6253!important}.powerline{stroke:#55524a!important}`;

// per map additions: Factory is all indoors and tiny, so the building outline (crates, machines) would swamp it
export const MAP_CSS = {
  factory: ".building{stroke:#6e6650!important;stroke-width:.6px!important}.floor{stroke:#6e6650!important;stroke-width:.6px!important}",
};
MAP_CSS["night-factory"] = MAP_CSS.factory;
// bw: the PvP look, every colour turned into its grey once, in the text (a CSS filter would cost at each frame)
const grey = (h) => { const n = parseInt(h.slice(1), 16), v = Math.round(0.3 * (n >> 16) + 0.59 * ((n >> 8) & 255) + 0.11 * (n & 255)).toString(16).padStart(2, "0"); return "#" + v + v + v; };
export const planCss = (key, bw) => { const css = PLAN_CSS + (MAP_CSS[key] || ""); return bw ? css.replace(/#[0-9a-f]{6}\b/gi, grey) : css; };

export function floorLabel(name) {
  const m = /^(\d+)(st|nd|rd|th) Floor$/.exec(name || "");
  if (m) return m[1] === "1" ? "1er étage" : `${m[1]}e étage`;
  return { Underground: "Sous-sol", Basement: "Sous-sol", "Ground Floor": "Rez-de-chaussée", Floor: "Étage", Roof: "Toit" }[name] || name;
}

export function viewBox(svgText) {
  const m = /viewBox="([^"]+)"/.exec(svgText);
  return m ? m[1].split(/[\s,]+/).map(Number) : [0, 0, 1000, 1000];
}

// Picture of one floor: the plan with only that floor's layer shown, recoloured
export async function floorImage(svgText, floors, index, maxSize, css = PLAN_CSS) {
  if (!floors[index].svg) index = 0; // a level told apart only by height (The Lab): same picture, markers filtered
  const doc = new DOMParser().parseFromString(svgText, "image/svg+xml");
  const svg = doc.documentElement;
  const st = doc.createElementNS("http://www.w3.org/2000/svg", "style");
  st.textContent = css;
  svg.insertBefore(st, svg.firstChild);
  const ids = new Set(floors.map((f) => f.svg).filter(Boolean));
  const own = floors[index].svg;
  for (const g of svg.querySelectorAll("g[id]")) {
    if (!ids.has(g.id)) continue;
    const show = index === 0 ? (g.id === own || g.getAttribute("data-keep-with-group") === own) : g.id === own;
    g.setAttribute("style", show ? "" : "display:none");
  }
  if (index > 0) {
    for (const el of [...svg.children]) {
      if (el.tagName === "g" && el.id && !ids.has(el.id) && el.getAttribute("data-keep-with-group") !== own) el.setAttribute("style", "display:none");
      if (el.tagName === "rect") el.setAttribute("style", "display:none");
    }
  }
  const vb = viewBox(svgText);
  const scale = maxSize / Math.max(vb[2], vb[3]);
  svg.setAttribute("width", Math.round(vb[2] * scale));
  svg.setAttribute("height", Math.round(vb[3] * scale));
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)], { type: "image/svg+xml" }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.width; c.height = img.height;
    c.getContext("2d").drawImage(img, 0, 0);
    return c;
  } finally {
    URL.revokeObjectURL(url);
  }
}
