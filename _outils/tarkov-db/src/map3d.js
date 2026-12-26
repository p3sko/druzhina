// 3D map: the tarkov.dev SVG plan recoloured, its buildings extruded storey by storey at their real height, markers at
// their game height, place and extract names. Renders only when something changes (no animation loop): no cost in game.
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { SVGLoader } from "three/examples/jsm/loaders/SVGLoader.js";
import { CSS2DRenderer, CSS2DObject } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { floorBase, floorOf, un, UN_PIN } from "./logic.js";
import { ICONS } from "./icons.js";
import { KINDS, DEFAULT_KINDS, PLAN_CSS, floorLabel, viewBox, floorImage, planCss } from "./plan.js";
export { KINDS, DEFAULT_KINDS, floorLabel, floorImage }; // older imports (the vault plugin) still find them here


const W = 1000; // world width of every map, in scene units
const STOREY = 3.2; // metres per extruded storey


const texCache = {};
function markerTexture(kind) {
  if (texCache[kind]) return texCache[kind];
  const k = KINDS[kind] || { color: "#ccc", icon: "map-pin" };
  const c = document.createElement("canvas");
  c.width = c.height = 96;
  const g = c.getContext("2d");
  g.fillStyle = "rgba(0,0,0,0.55)";
  g.beginPath(); g.arc(48, 50, 42, 0, Math.PI * 2); g.fill();
  g.fillStyle = k.color;
  g.strokeStyle = "#111"; g.lineWidth = 4;
  g.beginPath(); g.arc(48, 46, 38, 0, Math.PI * 2); g.fill(); g.stroke();
  g.save();
  g.translate(48 - 26, 46 - 26); g.scale(52 / 24, 52 / 24);
  g.strokeStyle = "#fff"; g.lineWidth = 2.3; g.lineCap = "round"; g.lineJoin = "round";
  for (const d of ICONS[k.icon] || []) g.stroke(new Path2D(d));
  g.restore();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return (texCache[kind] = t);
}


export class Map3D {
  /** host: element; data: markers JSON; svgText: map SVG;
   *  opts: {filter(m), focus, onOpen(name, e), onPick(m), onAddPin({x,y,h}), kinds: [...], exag} */
  constructor(host, data, svgText, opts = {}) {
    this.host = host; this.data = data; this.svgText = svgText; this.opts = opts;
    this.exag = opts.exag || 5; this.floor = -1;
    this.kinds = new Set(opts.kinds || DEFAULT_KINDS);
    this.floors = data.floors && data.floors.length ? data.floors : [{ name: "Carte", svg: null, h: [-10000, 10000] }];
    this.H = (W * data.h) / data.w;
    this.upm = (data.frac_per_m || 0.001) * W;
    const heights = (data.markers || []).map((m) => m.h).filter((h) => h != null).sort((a, b) => a - b);
    const g0 = floorBase(this.floors[0].h);
    this.h0 = g0 > -1000 ? g0 : (heights[Math.floor(heights.length / 2)] || 0);
    this.extra = []; // pins, player
    this.route = null;
  }

  async init() {
    const box = this.host;
    box.classList.add("tk-3d");
    this.canvasBox = document.createElement("div");
    this.canvasBox.className = "tk-3d-canvas";
    box.appendChild(this.canvasBox);
    this.tip = document.createElement("div"); this.tip.className = "tk-3d-tip"; this.canvasBox.appendChild(this.tip);
    this.status = document.createElement("div"); this.status.className = "tk-3d-status"; this.status.textContent = "Chargement de la carte…";
    this.canvasBox.appendChild(this.status);
    const r = (this.renderer = new THREE.WebGLRenderer({ antialias: true }));
    r.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    r.setClearColor(0x0b0b0c);
    this.canvasBox.appendChild(r.domElement);
    this.labels = new CSS2DRenderer();
    this.labels.domElement.className = "tk-3d-labels";
    this.canvasBox.appendChild(this.labels.domElement);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(40, 1, 1, 20000);
    this.controls = new OrbitControls(this.camera, this.labels.domElement);
    this.controls.maxPolarAngle = Math.PI * 0.47;
    this.controls.rotateSpeed = 0.5;
    this.controls.screenSpacePanning = false;
    this.controls.addEventListener("change", () => this.render());
    this.scene.add(new THREE.HemisphereLight(0xdfe6ee, 0x1a1a16, 1.1));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(-0.6, 1, 0.4);
    this.scene.add(sun);
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(this.canvasBox);
    const ev = this.labels.domElement;
    ev.addEventListener("pointermove", (e) => this.hover(e));
    ev.addEventListener("click", (e) => this.click(e));
    ev.addEventListener("dblclick", (e) => this.dblclick(e));
    this.resize();
    this.resetView(false);
    await this.buildFloors();
    this.buildVolumes();
    this.buildMarkers();
    this.buildLabels();
    this.status.remove();
    if (this.opts.focus) this.focusOn((m) => m.q === this.opts.focus);
    this.layout();
  }

  y(height) { return (height - this.h0) * this.upm * this.exag; }
  // exploded view (QCM 2 n°22): each floor lifted (or sunk) by its rank from the ground, so floors stand apart
  lift(fi) {
    if (!this.explode || fi == null || fi < 0) return 0;
    const base = (i) => (i === 0 ? this.h0 : floorBase(this.floors[i].h));
    const order = this.floors.map((f, i) => i).sort((a, b) => base(a) - base(b));
    return (order.indexOf(fi) - order.indexOf(0)) * this.storey() * 4;
  }
  setExplode(on) { this.explode = on; this.layout(); }
  topView() {
    const span = Math.max(W, this.H);
    this.controls.target.set(0, 0, 0);
    this.camera.position.set(0, span * 1.15, 0.01); // straight down, north up
    this.controls.update();
    this.render();
  }
  storey() { return STOREY * this.upm * this.exag; }
  toWorld(fx, fy) { return [(fx - 0.5) * W, (fy - 0.5) * this.H]; }

  async buildFloors() {
    this.planes = [];
    const size = this.svgText.length > 3e6 ? 2048 : 4096;
    for (let i = 0; i < this.floors.length; i++) {
      let canvas;
      try {
        canvas = await floorImage(this.svgText, this.floors, i, Math.min(size, this.renderer.capabilities.maxTextureSize), planCss(this.opts.key, this.opts.bw));
      } catch (e) {
        if (i === 0) throw e;
        continue;
      }
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
      const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: i > 0, side: THREE.DoubleSide, depthWrite: i === 0 });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(W, this.H), mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.renderOrder = i;
      mesh.userData.base = i === 0 ? this.h0 : floorBase(this.floors[i].h);
      this.scene.add(mesh);
      this.planes[i] = mesh;
    }
  }

  // Buildings: the plan's "building" shapes (ground) and each floor's "floor"/"locked" shapes, extruded one storey
  buildVolumes() {
    this.volumes = [];
    if (this.data.kind === "tiles" || this.svgText.length > 3e6) return; // packed tile pictures have no shapes
    let data;
    try {
      // floors are hidden with display:none in the file; the loader must see them
      data = new SVGLoader().parse(this.svgText.replace(/style="display:none"/g, ""));
    } catch (e) { console.warn("volumes", e); return; }
    const vb = viewBox(this.svgText);
    const sx = W / vb[2], sz = this.H / vb[3];
    const toWorld = new THREE.Matrix4().set(sx, 0, 0, -W / 2, 0, 0, 1, 0, 0, sz, 0, -this.H / 2, 0, 0, 0, 1);
    const ids = this.floors.map((f) => f.svg);
    const buckets = {}; // "floorIndex|kind" -> geometries
    for (const p of data.paths) {
      const node = p.userData && p.userData.node;
      if (!node || !node.closest) continue;
      const cls = node.closest(".building, .floor, .locked");
      if (!cls) continue;
      const kind = cls.classList.contains("locked") ? "locked" : cls.classList.contains("building") ? "building" : "floor";
      const layer = node.closest("g[id]") && [...ancestors(node)].find((a) => ids.includes(a.id) || a.getAttribute && a.getAttribute("data-keep-with-group"));
      let fi = 0;
      if (layer) {
        const keep = layer.getAttribute("data-keep-with-group");
        fi = ids.includes(layer.id) ? ids.indexOf(layer.id) : Math.max(0, ids.indexOf(keep));
      }
      if (fi === 0 && kind === "floor") continue; // ground-floor rooms are already drawn by the building block
      for (const shape of SVGLoader.createShapes(p)) {
        try {
          const geo = new THREE.ExtrudeGeometry(shape, { depth: 1, bevelEnabled: false, curveSegments: 2 });
          geo.applyMatrix4(toWorld);
          (buckets[fi + "|" + kind] = buckets[fi + "|" + kind] || []).push(geo);
        } catch (e) { /* a degenerate path: skip it */ }
      }
    }
    const colors = { building: 0x8b9096, floor: 0x9aa1a8, locked: 0x8c3b33 };
    for (const [key, geos] of Object.entries(buckets)) {
      const [fi, kind] = key.split("|");
      const merged = mergeGeometries(geos.map((g) => g.index ? g.toNonIndexed() : g), false);
      geos.forEach((g) => g.dispose());
      if (!merged) continue;
      merged.computeVertexNormals();
      const mat = new THREE.MeshLambertMaterial({ color: colors[kind], side: THREE.DoubleSide, transparent: true, opacity: 0.92 });
      const mesh = new THREE.Mesh(merged, mat);
      mesh.userData = { floor: Number(fi), base: Number(fi) === 0 ? this.h0 : floorBase(this.floors[fi].h) };
      this.scene.add(mesh);
      this.volumes.push(mesh);
    }
  }

  buildMarkers() {
    this.group = new THREE.Group();
    this.scene.add(this.group);
    this.sprites = [];
    for (const m of this.data.markers || []) this.addSprite(m);
    this.pinGeo = new THREE.BufferGeometry();
    this.pins = new THREE.LineSegments(this.pinGeo, new THREE.LineBasicMaterial({ color: 0xbfc5cc, transparent: true, opacity: 0.4 }));
    this.scene.add(this.pins);
  }

  addSprite(m) {
    const big = m.k === "player";
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: markerTexture(m.ic === UN_PIN ? "untar" : m.k), sizeAttenuation: false, depthTest: false, transparent: true }));
    const sz = big ? 0.05 : m.k === "quest" ? 0.04 : 0.032;
    s.scale.set(sz, sz, 1);
    s.renderOrder = big ? 200 : 100;
    s.userData = { m, floor: floorOf(this.floors, m.h ?? this.h0) };
    this.group.add(s);
    this.sprites.push(s);
    if (m.k.startsWith("ex_") || m.k === "transit") {
      const div = document.createElement("div");
      div.className = "tk-3d-exlabel tk-3d-" + m.k + un(m.t);
      div.textContent = m.t.replace(/ \(.*$/, "").replace(" ✓ toujours ouverte", "");
      const lab = new CSS2DObject(div);
      lab.center.set(0.5, -0.6);
      s.add(lab);
      s.userData.label = lab;
    }
    return s;
  }

  buildLabels() {
    this.placeLabels = [];
    for (const l of this.data.labels || []) {
      const div = document.createElement("div");
      div.className = "tk-3d-place";
      div.textContent = l.t;
      div.style.fontSize = `${Math.round(9 + (l.s || 60) / 40)}px`; // QCM 29: smaller, like the 2D map's discreet names
      div.dataset.prio = String(l.s || 60);
      if (l.r) div.style.transform = `rotate(${l.r}deg)`;
      const o = new CSS2DObject(div);
      const [x, z] = this.toWorld(l.x, l.y);
      o.userData = { x, z, floor: l.b != null && l.b > this.h0 + 2 ? floorOf(this.floors, l.b + 0.5) : 0 };
      this.scene.add(o);
      this.placeLabels.push(o);
    }
  }

  // positions + visibility; called again when height, floor or filters change
  layout() {
    const focus = this.floor;
    const fade = (fi) => focus === -1 || fi === focus ? 1 : fi < focus ? 0.35 : 0.06;
    for (let i = 0; i < this.planes.length; i++) {
      const p = this.planes[i];
      if (!p) continue;
      p.position.y = (i === 0 ? this.y(this.h0) - 0.2 : this.y(p.userData.base) + this.storey() + 0.3) + this.lift(i);
      p.visible = i === 0 || focus === i || (this.explode && focus === -1); // exploded: every floor's plan at once
      p.material.opacity = i === 0 ? 1 : 0.97;
      if (i === 0) { p.material.transparent = focus !== -1 && focus !== 0 && this.floors[focus] && this.floors[focus].h[1] <= this.h0 + 1; p.material.opacity = p.material.transparent ? 0.35 : 1; }
    }
    for (const v of this.volumes) {
      v.position.y = this.y(v.userData.base) + this.lift(v.userData.floor);
      v.scale.y = this.storey();
      v.material.opacity = 0.92 * fade(v.userData.floor);
      v.visible = v.material.opacity > 0.05;
    }
    const pts = [];
    const filter = this.opts.filter || (() => true);
    for (const s of this.sprites) {
      const { m, floor } = s.userData;
      const [x, z] = this.toWorld(m.x, m.y);
      const y = this.y(m.h ?? this.h0) + 3 + this.lift(floor);
      s.position.set(x, y, z);
      const shown = this.kinds.has(m.k) && (m.k === "player" || m.k === "pin" || filter(m)) && (focus === -1 || focus === floor || m.k === "player");
      s.visible = shown;
      if (s.userData.label) s.userData.label.visible = shown;
      const ground = this.y(this.h0) + this.lift(floor); // its own floor's slab in the exploded view
      if (shown && Math.abs(y - ground) > 4) pts.push(x, y, z, x, ground, z);
    }
    this.pinGeo.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
    for (const o of this.placeLabels) {
      o.position.set(o.userData.x, this.y(this.h0) + this.storey() * 1.2 + this.lift(o.userData.floor), o.userData.z);
      o.visible = focus === -1 ? (this.explode || o.userData.floor === 0) : o.userData.floor === focus;
    }
    if (this.route) this.drawRoute(this.routePts);
    this.render();
  }

  setExag(v) { this.exag = v; this.layout(); }
  setFloor(i) { this.floor = i; this.layout(); }
  toggleKind(k, on) { on ? this.kinds.add(k) : this.kinds.delete(k); this.layout(); }
  refilter() { this.layout(); }

  // markers added at run time: my pins and my position (fractions + game height)
  setExtra(list) {
    for (const s of this.extra) { this.group.remove(s); this.sprites.splice(this.sprites.indexOf(s), 1); }
    this.extra = list.map((m) => this.addSprite(m));
    this.layout();
  }

  // route through points [{x, y, h}] (fractions): straight legs, it shows the order, not a walkable path
  drawRoute(points) {
    this.routePts = points;
    if (this.route) { this.scene.remove(this.route); this.route.geometry.dispose(); this.route = null; }
    if (!points || points.length < 2) { this.render(); return; }
    const v = points.map((p) => { const [x, z] = this.toWorld(p.x, p.y); return new THREE.Vector3(x, this.y(p.h ?? this.h0) + 6, z); });
    const geo = new THREE.BufferGeometry().setFromPoints(v);
    this.route = new THREE.Line(geo, new THREE.LineDashedMaterial({ color: 0xd23a2a, dashSize: 8, gapSize: 5, depthTest: false, transparent: true }));
    this.route.computeLineDistances();
    this.route.renderOrder = 150;
    this.scene.add(this.route);
    this.render();
  }

  focusOn(pred) {
    const hits = this.sprites.filter((s) => pred(s.userData.m));
    if (!hits.length) return;
    const c = new THREE.Vector3();
    hits.forEach((s) => c.add(s.position));
    c.divideScalar(hits.length);
    this.controls.target.copy(c);
    this.camera.position.set(c.x, c.y + 220, c.z + 200);
    this.controls.update();
  }

  resetView(render = true) {
    const span = Math.max(W, this.H);
    this.controls.target.set(0, 0, 0);
    this.camera.position.set(0, span * 0.62, span * 0.72); // tilted enough to see the buildings stand
    this.controls.update();
    if (render) this.render();
  }

  ray(e) {
    const r = this.renderer.domElement.getBoundingClientRect();
    const v = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(v, this.camera);
    return ray;
  }

  pick(e) {
    const hit = this.ray(e).intersectObjects(this.sprites.filter((s) => s.visible), false)[0];
    return hit ? hit.object.userData.m : null;
  }

  hover(e) {
    const m = this.pick(e);
    this.labels.domElement.style.cursor = m ? "pointer" : "";
    if (!m) { this.tip.style.display = "none"; return; }
    const r = this.canvasBox.getBoundingClientRect();
    const where = m.h == null ? "" : m.h > this.h0 + 2.5 ? ` · étage (${Math.round(m.h)} m)` : m.h < this.h0 - 2.5 ? ` · sous-sol (${Math.round(m.h)} m)` : "";
    this.tip.textContent = m.t + where;
    this.tip.style.display = "block";
    this.tip.style.left = `${Math.min(e.clientX - r.left + 14, r.width - 300)}px`;
    this.tip.style.top = `${e.clientY - r.top + 10}px`;
  }

  click(e) {
    const m = this.pick(e);
    if (!m) return;
    if (this.opts.onPick) this.opts.onPick(m, e);
    else if (m.n && this.opts.onOpen) this.opts.onOpen(m.n, e);
  }

  // double click on the ground: a new pin there
  dblclick(e) {
    if (!this.opts.onAddPin || this.pick(e)) return;
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -this.y(this.h0));
    const p = new THREE.Vector3();
    if (!this.ray(e).ray.intersectPlane(plane, p)) return;
    this.opts.onAddPin({ x: p.x / W + 0.5, y: p.z / this.H + 0.5, h: this.h0 });
  }

  resize() {
    const w = this.canvasBox.clientWidth || 600, h = this.canvasBox.clientHeight || 400;
    this.renderer.setSize(w, h, false);
    this.labels.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.render();
  }

  render() {
    if (!this.renderer || !this.scene) return;
    this.renderer.render(this.scene, this.camera);
    this.labels.render(this.scene, this.camera);
    this.declutter();
  }

  // QCM 29: a place name that would cover another one waits for a closer zoom (big places first), like on the 2D map
  declutter() {
    const els = (this.placeLabels || []).map((o) => o.element).filter((e) => e.style.display !== "none");
    els.sort((a, b) => Number(b.dataset.prio) - Number(a.dataset.prio));
    const kept = [];
    for (const e of els) {
      e.style.visibility = "";
      const r = e.getBoundingClientRect();
      if (kept.some((k) => r.left < k.right && k.left < r.right && r.top < k.bottom && k.top < r.bottom)) e.style.visibility = "hidden";
      else kept.push(r);
    }
  }

  dispose() {
    this.ro && this.ro.disconnect();
    this.controls && this.controls.dispose();
    this.scene && this.scene.traverse((o) => {
      o.geometry && o.geometry.dispose();
      if (o.material) { o.material.map && !Object.values(texCache).includes(o.material.map) && o.material.map.dispose(); o.material.dispose(); }
    });
    this.renderer && (this.renderer.dispose(), this.renderer.forceContextLoss());
    this.labels && this.labels.domElement.remove();
  }
}

function* ancestors(node) {
  for (let n = node.parentNode; n && n.nodeType === 1; n = n.parentNode) yield n;
}
