// The map view of every map, built the same way everywhere: the plan (tarkov.dev, Bogatyr colours, chosen floor)
// underneath, RE3MR's picture straightened into the same frame on top when there is one (reemr.se, CC BY-NC-SA 4.0,
// ground floor only), then the app's markers, extract and place names. Pan with the mouse, zoom with the wheel.
import { KINDS, DEFAULT_KINDS, floorImage, planCss } from "../plan.js";
const CLUSTER = new Set(["quest", "spawn", "loot", "key", "boss", "hazard"]); // kinds grouped when piled up
import { floorOf, un, UN_PIN } from "../logic.js";
import { ICONS } from "../icons.js";
import { buildGrid, route } from "../route.js";

const iconCache = {};
function iconUrl(kind) {
  if (iconCache[kind]) return iconCache[kind];
  const k = KINDS[kind] || { color: "#ccc", icon: "map-pin" };
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d");
  g.fillStyle = "rgba(0,0,0,0.6)"; g.beginPath(); g.arc(32, 33, 29, 0, Math.PI * 2); g.fill();
  g.fillStyle = k.color; g.strokeStyle = "#0b0b0b"; g.lineWidth = 3;
  g.beginPath(); g.arc(32, 31, 26, 0, Math.PI * 2); g.fill(); g.stroke();
  g.save(); g.translate(14, 13); g.scale(36 / 24, 36 / 24);
  g.strokeStyle = "#fff"; g.lineWidth = 2.2; g.lineCap = "round"; g.lineJoin = "round";
  for (const d of ICONS[k.icon] || []) g.stroke(new Path2D(d));
  g.restore();
  return (iconCache[kind] = c.toDataURL());
}

const FRAME = 3072; // longest side of the frame every layer is drawn in (memory: one canvas, drawn once)
const LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ"; // no I or O, as on military grids
// a way out's condition (its text, as the import writes it) as one glyph; free ones get none
export function exitGlyph(t) {
  if (!t || t.includes("✓")) return "";
  if (/payant|₽|roubles/i.test(t)) return "₽";
  if (/co-?op/i.test(t)) return "👥";
  if (/fusée|flare/i.test(t)) return "✦";
  if (/sac à dos|backpack/i.test(t)) return "🎒";
  if (/paracord|corde|armure|armor/i.test(t)) return "🧗";
  if (/interrupteur|levier|courant|alimentation|switch|bouton/i.test(t)) return "⚡";
  if (/clé|carte d.accès|key|badge/i.test(t)) return "🔑";
  if (/donner|objet|item/i.test(t)) return "📦";
  return "⚠";
}

// the maps' Russian names, for the sheet's title block
const RU_MAPS = { factory: "ЗАВОД", customs: "ТАМОЖНЯ", woods: "ЛЕС", shoreline: "БЕРЕГ", interchange: "РАЗВЯЗКА", reserve: "РЕЗЕРВ",
  lighthouse: "МАЯК", "streets-of-tarkov": "УЛИЦЫ ТАРКОВА", "night-factory": "ЗАВОД · НОЧЬ", "the-lab": "ЛАБОРАТОРИЯ",
  "ground-zero": "ЭПИЦЕНТР", "ground-zero-21": "ЭПИЦЕНТР 21+", terminal: "ТЕРМИНАЛ", "the-labyrinth": "ЛАБИРИНТ" };

export class Map2D {
  /** data: markers JSON; svgText: the plan; cal: {image} of the straightened RE3MR picture, or null */
  constructor(host, data, svgText, cal, opts = {}) {
    this.host = host; this.data = data; this.svgText = svgText; this.cal = cal; this.opts = opts;
    this.kinds = new Set(opts.kinds || DEFAULT_KINDS);
    this.floors = data.floors && data.floors.length ? data.floors : [{ name: "Carte", svg: null, h: [-10000, 10000] }];
    this.floor = -1;
    this.extra = []; this.routePts = null; this.planCache = {};
    this.s = 1; this.tx = 0; this.ty = 0;
    // the detailed background: when asked ("Fond détaillé"), and by default where the plan is only a tracing (The Lab)
    this.useArt = !!(cal && (opts.fond === "re3mr" || (cal.lettered === false && opts.fond !== "plan")));
    // grid square: 100 m on big maps, 50 m or 25 m on small ones, so every map has a readable grid
    const widthM = data.frac_per_m ? 1 / data.frac_per_m : 0;
    this.cellM = widthM > 700 ? 100 : widthM > 300 ? 50 : 25;
    const ar = data.w / data.h;
    [this.iw, this.ih] = ar >= 1 ? [FRAME, Math.round(FRAME / ar)] : [Math.round(FRAME * ar), FRAME];
  }

  el(tag, cls, parent = this.box) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    parent.appendChild(e);
    return e;
  }

  async init() {
    this.box = this.el("div", "m2-box", this.host);
    this.plan = this.el("canvas", "m2-plan");
    this.art = this.useArt ? this.el("img", "m2-img") : null;
    if (this.art) { this.art.draggable = false; this.art.src = this.opts.res(this.cal.image); }
    this.svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    this.svg.setAttribute("class", "m2-route");
    this.box.appendChild(this.svg);
    this.layer = this.el("div", "m2-layer");
    this.tip = this.el("div", "tk-3d-tip");
    this.status = this.el("div", "tk-3d-status");
    this.status.textContent = "Chargement de la carte…";
    const credit = this.el("a", "m2-credit");
    const re3mr = this.useArt && this.cal.lettered !== false;
    credit.textContent = re3mr ? "Fond © RE3MR — reemr.se — CC BY-NC-SA 4.0 · plan tarkov.dev" : this.useArt ? "Fond : " + this.cal.credit : "Plan tarkov.dev (CC BY-NC-SA 4.0)";
    credit.href = re3mr ? "https://reemr.se/" : "https://tarkov.dev/maps";
    this.scale = this.el("div", "m2-scale");
    this.scaleLab = this.el("div", "m2-scale-lab");
    // compass rose and the sheet's title block, as on a staff map
    const north = this.el("div", "m2-north");
    north.title = "Nord en haut";
    const sheet = this.el("div", "m2-sheet");
    const crest = document.createElement("img");
    crest.src = "icone-192.png"; crest.alt = "";
    const txt = document.createElement("div");
    for (const [tag, t] of [["b", (this.data.name || "").toUpperCase()],
      ["span", `${RU_MAPS[this.opts.key] || "КАРТА"} · ЛИСТ ${String(Object.keys(RU_MAPS).indexOf(this.opts.key) + 1).padStart(2, "0")}`],
      ["span", `ДРУЖИНА · ${new Date().toLocaleDateString("fr-FR")}`]]) { const e = document.createElement(tag); e.textContent = t; txt.appendChild(e); }
    sheet.append(crest, txt);
    credit.target = "_blank";
    await document.fonts.load('20px "Share Tech Mono"').catch(() => {}); // grid lettering is drawn into the picture
    await this.drawPlan(0);
    if (this.art) await this.art.decode().catch(() => {});
    this.status.remove();
    this.resetView();
    this.bind();
    this.buildMarkers();
  }

  async drawPlan(i) {
    if (!this.planCache[i]) {
      try {
        this.planCache[i] = await floorImage(this.svgText, this.floors, i, FRAME, planCss(this.opts.key, this.opts.bw));
      } catch (e) {
        if (i === 0) throw e;
        this.planCache[i] = this.planCache[0];
      }
    }
    const src = this.planCache[i];
    for (const k of Object.keys(this.planCache)) if (+k !== 0 && +k !== i) delete this.planCache[k]; // keep memory low
    this.plan.width = this.iw; this.plan.height = this.ih;
    const g = this.plan.getContext("2d");
    g.fillStyle = "#0b0c0d"; g.fillRect(0, 0, this.iw, this.ih);
    if (i > 0) { g.globalAlpha = 0.35; g.drawImage(this.planCache[0], 0, 0, this.iw, this.ih); g.globalAlpha = 1; }
    g.drawImage(src, 0, 0, this.iw, this.ih);
    this.drawGrid(g);
  }

  // military grid drawn once into the picture: columns A, B…, rows 1, 2…
  drawGrid(g) {
    if (!this.data.frac_per_m) return;
    const cell = this.cellM * this.data.frac_per_m * this.iw;
    if (cell < 8) return;
    this.cellPx = cell;
    g.save();
    g.strokeStyle = "rgba(214, 222, 200, 0.07)"; g.lineWidth = Math.max(1, cell / 110); // faint lines, the references stay
    g.beginPath();
    for (let x = 0; x <= this.iw; x += cell) { g.moveTo(x, 0); g.lineTo(x, this.ih); }
    for (let y = 0; y <= this.ih; y += cell) { g.moveTo(0, y); g.lineTo(this.iw, y); }
    g.stroke();
    g.fillStyle = "rgba(214, 222, 200, 0.5)";
    g.font = `${Math.round(cell / 7)}px "Share Tech Mono", monospace`;
    g.textBaseline = "top";
    const cols = Math.ceil(this.iw / cell), rows = Math.ceil(this.ih / cell);
    for (let c = 0; c < cols; c++) for (let r = 0; r < rows; r++) g.fillText(this.square((c + 0.5) * cell, (r + 0.5) * cell), c * cell + cell * 0.05, r * cell + cell * 0.04);
    g.restore();
  }

  square(u, v) {
    if (!this.cellPx) return "";
    const c = Math.floor(u / this.cellPx), r = Math.floor(v / this.cellPx);
    return (LETTERS[c] || "?") + (r + 1);
  }

  // zoom by a factor around a screen point (wheel, keys, a click on a group of markers)
  zoomAt(mx, my, k) {
    const s = Math.min(Math.max(this.s * k, this.fit * 0.7), 2.5);
    this.tx = mx - ((mx - this.tx) * s) / this.s; this.ty = my - ((my - this.ty) * s) / this.s; this.s = s;
    this.apply();
  }

  bind() {
    const box = this.box;
    box.addEventListener("wheel", (e) => {
      e.preventDefault();
      const r = box.getBoundingClientRect();
      this.zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * 0.0015));
    }, { passive: false });
    // keyboard: + / - zoom, arrows pan, 0 back to the whole map (the map takes the focus when clicked)
    box.tabIndex = 0;
    box.setAttribute("aria-label", "Carte : molette ou + et - pour zoomer, flèches pour déplacer, 0 pour tout voir, clic droit pour mesurer");
    box.addEventListener("keydown", (e) => {
      const r = box.getBoundingClientRect(), cx = r.width / 2, cy = r.height / 2, step = 80;
      const k = { "+": 1.25, "=": 1.25, "-": 0.8 }[e.key];
      if (k) this.zoomAt(cx, cy, k);
      else if (e.key === "ArrowLeft") { this.tx += step; this.apply(); }
      else if (e.key === "ArrowRight") { this.tx -= step; this.apply(); }
      else if (e.key === "ArrowUp") { this.ty += step; this.apply(); }
      else if (e.key === "ArrowDown") { this.ty -= step; this.apply(); }
      else if (e.key === "0") this.resetView();
      else if (e.key === "Escape") { this.measure = null; this.apply(); }
      else return;
      e.preventDefault();
    });
    // measure: right click a first point, then a second; the distance and the walk time show on the line
    box.addEventListener("contextmenu", (e) => {
      if (e.target.closest(".m2-mk")) return;
      e.preventDefault();
      const r = box.getBoundingClientRect();
      const p = { x: (e.clientX - r.left - this.tx) / this.s / this.iw, y: (e.clientY - r.top - this.ty) / this.s / this.ih };
      this.measure = !this.measure || this.measure.length === 2 ? [p] : [this.measure[0], p];
      this.apply();
    });
    let drag = null;
    box.addEventListener("pointerdown", (e) => {
      if (e.target.closest(".m2-mk")) return;
      drag = { x: e.clientX, y: e.clientY, tx: this.tx, ty: this.ty };
      box.setPointerCapture(e.pointerId);
    });
    box.addEventListener("pointermove", (e) => {
      if (!drag) return;
      this.tx = drag.tx + e.clientX - drag.x; this.ty = drag.ty + e.clientY - drag.y; this.apply();
    });
    box.addEventListener("pointerup", (e) => {
      // a plain click (no drag) while a spot is being asked for: that spot, as plan fractions
      const moved = drag && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 4;
      drag = null;
      if (this.pickOnce && !moved && !e.target.closest(".m2-mk")) {
        const r = box.getBoundingClientRect(), f = this.pickOnce;
        this.pickOnce = null; box.classList.remove("m2-picking");
        f({ x: (e.clientX - r.left - this.tx) / this.s / this.iw, y: (e.clientY - r.top - this.ty) / this.s / this.ih });
      }
    });
    box.addEventListener("dblclick", (e) => {
      if (!this.opts.onAddPin || e.target.closest(".m2-mk")) return;
      const r = box.getBoundingClientRect();
      this.opts.onAddPin({ x: (e.clientX - r.left - this.tx) / this.s / this.iw, y: (e.clientY - r.top - this.ty) / this.s / this.ih, h: null });
    });
  }

  buildMarkers() {
    this.layer.replaceChildren();
    this.els = []; this.badges = []; // the count badges lived in the layer just emptied
    for (const m of [...(this.data.markers || []), ...this.extra]) {
      const fl = m.h == null ? -1 : floorOf(this.floors, m.h);
      const el = document.createElement("img");
      el.className = "m2-mk m2-" + m.k;
      el.src = iconUrl(m.ic === UN_PIN ? "untar" : m.k);
      el.onmouseenter = (e) => { this.tip.textContent = `${m.t}  ·  ${this.square(m.x * this.iw, m.y * this.ih)}`; this.tip.style.display = "block"; this.moveTip(e); };
      el.onmousemove = (e) => this.moveTip(e);
      el.onmouseleave = () => { this.tip.style.display = "none"; };
      el.onclick = (e) => {
        e.stopPropagation();
        // a group of markers on top of each other: zoom in on it rather than open one of them at random
        if (Number(el.dataset.n) > 1) { const r = this.box.getBoundingClientRect(); return this.zoomAt(e.clientX - r.left, e.clientY - r.top, 2.2); }
        if (this.opts.onPick) this.opts.onPick(m, e);
      };
      this.layer.appendChild(el);
      // spawns and loot are many: smaller, so quests and extracts stay readable
      const size = { spawn: 15, loot: 17, key: 20, player: 32 }[m.k] || 26;
      el.style.width = el.style.height = size + "px";
      this.els.push({ el, m, fl, u: m.x * this.iw, v: m.y * this.ih, half: size / 2 });
      // what a way out asks, at a glance (QCM 2 n°23): ₽ paid, 🔑 key, ⚡ switch, 👥 co-op, ✦ flare, 🎒 no backpack…
      const g = m.k.startsWith("ex_") || m.k === "transit" ? exitGlyph(m.t) : m.k === "pin" && m.ic && m.ic !== "📍" && m.ic !== UN_PIN ? m.ic : "";
      if (g) {
        const b = document.createElement("div");
        b.className = "m2-exbadge"; b.textContent = g; b.title = m.t;
        this.layer.appendChild(b);
        this.els.push({ el: b, m, fl, u: m.x * this.iw, v: m.y * this.ih, half: 0, dx: size / 2 - 4, dy: -size / 2 - 6, badge: true });
      }
      // an objective on another floor: shown faint with ↑ or ↓ rather than hidden (QCM 2 n°16)
      if (m.k === "quest" && fl !== -1) {
        const a = document.createElement("div");
        a.className = "m2-floorarrow";
        this.layer.appendChild(a);
        el._arrow = a;
        this.els.push({ el: a, m, fl, u: m.x * this.iw, v: m.y * this.ih, half: 0, dx: -size / 2 - 2, dy: -size / 2 - 4, arrow: true });
      }
      if (m.k.startsWith("ex_") || m.k === "transit") {
        const lab = document.createElement("div");
        lab.className = "m2-lab tk-3d-" + m.k + un(m.t);
        lab.textContent = m.t.replace(/ \(.*$/, "").replace(" ✓ toujours ouverte", "");
        this.layer.appendChild(lab);
        this.els.push({ el: lab, m, fl, u: m.x * this.iw, v: m.y * this.ih, label: true });
      }
    }
    // place names come after the markers' names: when they collide, the extract's name wins
    // place names of tarkov.dev: always on the plan; on RE3MR's picture its own lettering already names them
    for (const l of this.data.labels || []) {
      const lab = document.createElement("div");
      lab.className = "m2-place";
      lab.textContent = l.t;
      if (l.en && l.en !== l.t) lab.title = l.en; // English name, for callouts with English-speaking teammates
      this.layer.appendChild(lab);
      const fl = l.b != null ? floorOf(this.floors, l.b + 0.5) : 0;
      this.els.push({ el: lab, m: { k: "place" }, fl, u: l.x * this.iw, v: l.y * this.ih, label: true, place: true });
    }
    this.layout();
  }

  moveTip(e) {
    const r = this.box.getBoundingClientRect();
    this.tip.style.left = `${Math.min(e.clientX - r.left + 14, r.width - 300)}px`;
    this.tip.style.top = `${e.clientY - r.top + 10}px`;
  }

  layout() {
    const filter = this.opts.filter || (() => true);
    // the background shows the ground floor; a level told apart only by height keeps the same picture (The Lab)
    const artOn = this.art && (this.floor <= 0 || !(this.floors[this.floor] || {}).svg);
    if (this.art) this.art.style.display = artOn ? "" : "none";
    for (const o of this.els || []) {
      const onFloor = this.floor === -1 || o.fl === -1 || o.fl === this.floor || (this.floor === 0 && o.fl === 0);
      let shown;
      if (o.place) shown = (!artOn || this.cal.lettered === false) && (this.floor === -1 ? o.fl === 0 : o.fl === this.floor);
      else {
        const wanted = this.kinds.has(o.m.k) && (o.m.k === "player" || o.m.k === "pin" || filter(o.m));
        // objectives of another floor stay, faint, their arrow saying which way; their badges and arrows follow them
        const other = o.m.k === "quest" && !onFloor && o.fl !== -1;
        if (o.arrow) {
          shown = wanted && other;
          if (shown) { const f = this.floors[this.floor] || { h: [0, 0] }; o.el.textContent = o.m.h >= f.h[1] ? "↑" : "↓"; }
        } else shown = wanted && (o.m.k === "player" || onFloor || other);
        if (!o.badge && !o.arrow) o.el.classList.toggle("m2-off", wanted && other);
      }
      o.el.style.display = shown ? "" : "none";
      o.shown = shown;
    }
    this.apply();
  }

  apply() {
    const t = `translate(${this.tx}px, ${this.ty}px) scale(${this.s})`;
    this.plan.style.transform = t;
    if (this.art) { this.art.style.transform = t; this.art.style.width = this.iw + "px"; this.art.style.height = this.ih + "px"; }
    const placed = []; // screen boxes of the names already drawn: a name that would overlap one is left for a closer zoom
    const fits = (x, y, w, h) => {
      for (const b of placed) if (x < b[0] + b[2] && b[0] < x + w && y < b[1] + b[3] && b[1] < y + h) return false;
      placed.push([x, y, w, h]);
      return true;
    };
    // markers of one kind piled up at this zoom show as one, with their number; a click zooms in on them
    const groups = new Map();
    for (const o of this.els || []) {
      if (!o.shown || o.label || o.badge || o.arrow || !CLUSTER.has(o.m.k)) continue;
      const x = o.u * this.s + this.tx, y = o.v * this.s + this.ty, g = `${o.m.k}:${Math.round(x / 18)}:${Math.round(y / 18)}`;
      (groups.get(g) || groups.set(g, []).get(g)).push(o);
    }
    this.badges = this.badges || [];
    let nb = 0;
    for (const list of groups.values()) {
      list.forEach((o, i) => {
        o.el.style.visibility = i ? "hidden" : ""; o.el.dataset.n = !i && list.length > 1 ? list.length : "";
        if (o.el._arrow) o.el._arrow.style.visibility = o.el.style.visibility; // a grouped marker's floor arrow goes with it
      });
      if (list.length < 2) continue;
      const o = list[0], b = this.badges[nb] || (this.badges[nb] = this.layer.appendChild(document.createElement("div")));
      b.className = "m2-count"; b.textContent = list.length; b.style.display = "";
      b.style.transform = `translate(${o.u * this.s + this.tx + o.half - 6}px, ${o.v * this.s + this.ty - o.half - 6}px)`;
      nb++;
    }
    for (let i = nb; i < this.badges.length; i++) this.badges[i].style.display = "none";
    for (const o of this.els || []) {
      if (!o.shown) continue;
      const x = o.u * this.s + this.tx, y = o.v * this.s + this.ty;
      if (o.label) {
        const w = (o.el.textContent.length * (o.place ? 8.5 : 6.5)) + 8, h = o.place ? 16 : 14;
        const ok = fits(o.place ? x - w / 2 : x - w / 2, o.place ? y - h / 2 : y + 14, w, h);
        o.el.style.visibility = ok ? "" : "hidden";
      }
      o.el.style.transform = o.place ? `translate(${x}px, ${y}px) translate(-50%, -50%)`
        : o.label ? `translate(${x}px, ${y + 14}px) translateX(-50%)` : `translate(${x - o.half + (o.dx || 0)}px, ${y - o.half + (o.dy || 0)}px)`;
    }
    if (this.routePts) {
      // shortcut: flat length at ~3.5 m/s (walk and sprint mixed), ignores stairs and heights
      this.routeM = this.data.frac_per_m ? this.routePts.reduce((m, p, i, a) => i ? m + Math.hypot(p.x - a[i - 1].x, (p.y - a[i - 1].y) * this.ih / this.iw) : 0, 0) / this.data.frac_per_m : 0;
      const pts = this.routePts.map((p) => `${p.x * this.iw * this.s + this.tx},${p.y * this.ih * this.s + this.ty}`).join(" ");
      const nums = (this.routeStops || []).map((p, i) => {
        const x = p.x * this.iw * this.s + this.tx, y = p.y * this.ih * this.s + this.ty;
        return `<g transform="translate(${x},${y - 22})"><circle r="9" fill="#d23a2a" stroke="#111" stroke-width="1.5"/><text y="4" text-anchor="middle" font-size="11" font-weight="700" fill="#fff">${i + 1}</text></g>`;
      }).join("");
      // QCM 10: arrows of direction, one every ~70 px along the line (a hidden polyline carries them as mid markers)
      const xy = this.routePts.map((p) => [p.x * this.iw * this.s + this.tx, p.y * this.ih * this.s + this.ty]);
      const marks = [xy[0]];
      let acc = 0;
      for (let i = 1; i < xy.length; i++) {
        acc += Math.hypot(xy[i][0] - xy[i - 1][0], xy[i][1] - xy[i - 1][1]);
        if (acc >= 70) { marks.push(xy[i]); acc = 0; }
      }
      marks.push(xy[xy.length - 1]);
      const arrows = `<defs><marker id="m2-arrow" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="9" markerHeight="9" orient="auto">`
        + `<path d="M1 1L9 5L1 9Z" fill="#e06a5a" stroke="#111" stroke-width="1"/></marker></defs>`
        + `<polyline points="${marks.map((p) => p.join(",")).join(" ")}" fill="none" stroke="none" marker-mid="url(#m2-arrow)"/>`;
      this.svg.innerHTML = this.measureSvg() + `${arrows}<polyline points="${pts}" fill="none" stroke="#d23a2a" stroke-width="3" stroke-dasharray="10 6"/>${nums}`;
    } else { this.svg.innerHTML = this.measureSvg(); this.routeM = 0; this.routeStops = null; }
    // scale bar: a round length that fits about 110 px at this zoom
    if (this.data.frac_per_m && this.scale) {
      const pxPerM = this.data.frac_per_m * this.iw * this.s;
      const len = [5, 10, 25, 50, 100, 200, 250, 500, 1000].find((m) => m * pxPerM >= 70) || 1000;
      this.scale.style.width = Math.round(len * pxPerM) + "px";
      const km = this.routeM ? ` · itinéraire ${this.routeM >= 1000 ? (this.routeM / 1000).toFixed(1).replace(".", ",") + " km" : Math.round(this.routeM / 10) * 10 + " m"}, ~${Math.max(1, Math.round(this.routeM / 3.5 / 60))} min` : "";
      this.scaleLab.textContent = `${len} m · carré ${this.cellM} m${km}`;
    }
  }

  // right-click ruler: a dashed line, its length in metres and the time on foot (~3.5 m/s, as the route)
  measureSvg() {
    if (!this.measure) return "";
    const xy = this.measure.map((p) => [p.x * this.iw * this.s + this.tx, p.y * this.ih * this.s + this.ty]);
    const dots = xy.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="4" fill="#ffd36a" stroke="#111" stroke-width="1.5"/>`).join("");
    if (xy.length < 2 || !this.data.frac_per_m) return dots;
    const [a, b] = this.measure, m = Math.hypot(b.x - a.x, (b.y - a.y) * this.ih / this.iw) / this.data.frac_per_m;
    const t = Math.max(1, Math.round(m / 3.5));
    const label = `${Math.round(m)} m · ${t >= 60 ? Math.floor(t / 60) + " min " + String(t % 60).padStart(2, "0") : t + " s"}`;
    const mx = (xy[0][0] + xy[1][0]) / 2, my = (xy[0][1] + xy[1][1]) / 2;
    return `<line x1="${xy[0][0]}" y1="${xy[0][1]}" x2="${xy[1][0]}" y2="${xy[1][1]}" stroke="#ffd36a" stroke-width="2" stroke-dasharray="6 4"/>${dots}`
      + `<g transform="translate(${mx},${my - 12})"><rect x="${-label.length * 3.6 - 6}" y="-11" width="${label.length * 7.2 + 12}" height="18" rx="3" fill="#111" stroke="#ffd36a"/>`
      + `<text text-anchor="middle" y="2" font-size="12" font-weight="700" fill="#ffd36a">${label}</text></g>`;
  }

  resetView() {
    const r = this.box.getBoundingClientRect();
    this.fit = Math.min(r.width / this.iw, r.height / this.ih) || 0.1;
    // the toolbar floats over the top of the map: fit the plan below it, with room for names on the plan's edges
    const tb = this.host.closest(".b-stage")?.querySelector(".b-maptools");
    const top = tb ? tb.offsetTop + tb.offsetHeight + 18 : 18, h = Math.max(100, r.height - top - 24);
    this.s = Math.max(this.fit * 0.5, Math.min(r.width * 0.97 / this.iw, h / this.ih));
    this.tx = (r.width - this.iw * this.s) / 2; this.ty = top + (h - this.ih * this.s) / 2;
    this.fit = Math.min(this.fit, this.s);  // the wheel's zoom-out limit stays below the start view
    this.apply();
  }

  async setFloor(i) {
    this.floor = i;
    await this.drawPlan(Math.max(0, i));
    this.layout();
  }
  setExag() {}
  toggleKind(k, on) { on ? this.kinds.add(k) : this.kinds.delete(k); this.layout(); }
  refilter() { this.layout(); }
  setExtra(list) { this.extra = list; this.buildMarkers(); }
  // stops -> path along roads and paths (grid built once per map, on the first request)
  async drawRoute(points) {
    this.routePts = points;
    this.routeStops = points; // numbered on the map: the road path below replaces routePts, not the stops
    this.apply();
    if (!points || points.length < 2) return;
    try {
      this.grid = this.grid || await buildGrid(this.svgText, this.floors);
      if (this.routePts === points) { this.routePts = route(this.grid, points); this.apply(); }
    } catch (e) { console.warn("itinéraire", e); }
  }
  // centre the view on a point of the plan (fractions), zoomed in enough to read the place
  centerAt(fx, fy) {
    const r = this.box.getBoundingClientRect();
    this.s = Math.min(2, Math.max(this.s, this.fit * 3));
    this.tx = r.width / 2 - fx * this.iw * this.s; this.ty = r.height / 2 - fy * this.ih * this.s;
    this.layout();
  }
  focusOn(pred) {
    const hits = (this.els || []).filter((o) => !o.label && pred(o.m));
    for (const o of this.els || []) o.el.classList.toggle("m2-focus", hits.includes(o));
    if (!hits.length) return false;
    const r = this.box.getBoundingClientRect();
    const us = hits.map((o) => o.u), vs = hits.map((o) => o.v);
    const x0 = Math.min(...us), x1 = Math.max(...us), y0 = Math.min(...vs), y1 = Math.max(...vs);
    const pad = this.cellPx || 80;
    this.s = Math.min(2, Math.max(this.fit, Math.min(r.width / (x1 - x0 + pad * 2), r.height / (y1 - y0 + pad * 2))));
    this.tx = r.width / 2 - ((x0 + x1) / 2) * this.s; this.ty = r.height / 2 - ((y0 + y1) / 2) * this.s;
    this.layout();
    return true;
  }
  resize() { this.apply(); }
  render() {}
  dispose() { this.box && this.box.remove(); }
}
