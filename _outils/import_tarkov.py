"""Build the Tarkov Obsidian vault catalogue from tarkov.dev public data (French, PvP + PvE).

Usage (from the vault root):
    python -I -X utf8 _outils/import_tarkov.py --refresh   # download data, map images and missing pictures, then rebuild
    python -I -X utf8 _outils/import_tarkov.py             # rebuild offline from _data/cache/
    python -I -X utf8 _outils/import_tarkov.py --test      # self-check of the pure helpers

Sources: https://json.tarkov.dev/{regular,pve}/* (the JSON the tarkov.dev site itself loads; it keeps working when the
GraphQL API is down), map geometry from github.com/the-hideout/tarkov-dev (MIT), SVG maps from
github.com/the-hideout/tarkov-dev-svg-maps (CC BY-NC-SA 4.0), links to the EFT wiki (CC BY-NC-SA).
Personal, non-commercial vault: do not republish.

Writes Catalogue/, Stuffs/ and _data/. Never touches Mon profil/ or Mes notes/, except to save there a copy of a
generated note you edited by hand before it is overwritten (Mes notes/modifiées/).
"""
import base64
import hashlib
import json
import math
import re
import shutil
import sys
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / "_data" / "cache"
JSON_DIR = CACHE / "json"
IMAGES = ROOT / "_data" / "images"
MAPS_DIR = ROOT / "_data" / "cartes"
GENERATED = ROOT / "_data" / "generated.json"
DB = ROOT / "_data" / "db.json"  # compact catalogue read by the tarkov-db Obsidian plugin
KEPT = ROOT / "Mes notes" / "modifiées"
SPEC_STUFFS = ROOT / "_outils" / "stuffs.json"
SPEC_MAPS = ROOT / "_outils" / "conseils_cartes.json"
SPEC_TRAD = ROOT / "_outils" / "traductions_objectifs.json"  # {english objective text: French}, for texts the game ships untranslated
SPEC_QNAMES = ROOT / "_outils" / "traductions_quetes.json"  # {english quest title: French}
SPEC_WIKI_QUESTS = ROOT / "_outils" / "quetes_wiki.json"  # quests the wiki has before tarkov.dev; each one goes when tarkov.dev lists it
TIERS = ROOT / "_data" / "paliers.json"  # {quest id: [loyalty level, finished quests of that level]} (import_wiki.py)
SPEC_POINTS = ROOT / "_outils" / "points_quetes.json"  # {objective id: point} the wiki shows and tarkov.dev has not yet; world metres, "pres": spot known roughly
SPEC_EXITS = ROOT / "_outils" / "sorties_saison.json"  # {map: {exit id of the source: {c: what the season asks, s: 1 only there / 0 not there}}}
SPEC_SEASON = ROOT / "_outils" / "saison.json"  # current season: wiki page, French effects, suggested builds
SPEC_PATCHES = ROOT / "_outils" / "patchs.json"  # game patches summed up in French, newest first (app: Nouveautés)
SPEC_INAMES = ROOT / "_outils" / "traductions_objets.json"  # {english item name: French}
PROGRESSION = ROOT / "_data" / "progression.json"  # quest events collected before 2026-12-22, kept by sync_progression.py
UA = {"User-Agent": "druzhina-companion/1.0"}
SRC = "https://json.tarkov.dev/"
FILES = [f"regular/{n}" for n in ("maps", "maps_fr", "maps_en", "items", "items_fr", "items_en", "traders", "traders_fr",
                                  "traders_en", "tasks", "tasks_fr", "tasks_en", "barters", "hideout", "hideout_fr",
                                  "hideout_en", "crafts")] + ["pve/tasks", "pve/tasks_fr", "pve/tasks_en", "pve/items", "pve/maps"]
SEASON_FILES = [f"pvp-season/{n}" for n in ("maps", "tasks", "items", "barters")]  # optional: gone when no season runs
GEOMETRY_URL = "https://raw.githubusercontent.com/the-hideout/tarkov-dev/main/src/data/maps.json"
# maps shown in the vault (event, tutorial and duplicate variants are left out)
SKIP_MAPS = {"ground-zero-tutorial", "infected-lab", "infected-factory", "the-lab-dark", "icebreaker"}
BRACKETS = [(1, 5), (6, 10), (11, 15), (16, 20), (21, 30), (31, 40), (41, 99)]
# containers worth a detour; drawers, duffle bags, toolboxes and bodies are everywhere and would drown the map
VALUABLE_CONTAINERS = {"weapon-box", "grenade-box", "pc-block", "medcase", "safe", "bank-safe", "technical-supply-crate",
                       "medical-supply-crate", "ration-supply-crate", "wooden-ammo-box", "plastic-suitcase", "buried-barrel-cache",
                       "ground-cache", "shturmans-stash", "jacket"}


# ---------------------------------------------------------------- download
def fetch(url, timeout=120, tries=3):
    for attempt in range(tries):
        try:
            return urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=timeout).read()
        except Exception as e:  # short outages happen: retry, then fail loudly
            if attempt == tries - 1:
                raise RuntimeError(f"{url} : {e}")
            time.sleep(5)


def refresh():
    JSON_DIR.mkdir(parents=True, exist_ok=True)
    got = {}
    for f in FILES:
        got[f] = fetch(SRC + f)
        json.loads(got[f])  # refuse to cache a broken file
    got["geometry"] = fetch(GEOMETRY_URL)
    for f in SEASON_FILES:
        try:
            b = fetch(SRC + f, tries=1)
            json.loads(b)
            got[f] = b
        except Exception as e:  # between two seasons the last good copy stays
            print(f"Saison : {f} illisible ({e}), copie précédente gardée.")
    for f, b in got.items():  # write only once everything downloaded, so a failure leaves the old cache intact
        (CACHE / "maps_geometry.json" if f == "geometry" else JSON_DIR / (f.replace("/", "_").replace("regular_", "") + ".json")).write_bytes(b)
    print(f"Données mises à jour ({len(got)} fichiers).")


def download_missing(jobs):
    """jobs: {local Path: url}. Downloads only files not on disk; never deletes an image."""
    todo = {p: u for p, u in jobs.items() if not p.exists()}
    if not todo:
        return
    print(f"Téléchargement de {len(todo)} images…")

    def one(item):
        p, u = item
        try:
            data = fetch(u, timeout=60, tries=2)
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_bytes(data)
            return None
        except Exception as e:
            return f"{p.name}: {e}"

    with ThreadPoolExecutor(8) as ex:
        errors = [e for e in ex.map(one, todo.items()) if e]
    if errors:
        print(f"  {len(errors)} images indisponibles (ex. {errors[0]})")


# ---------------------------------------------------------------- pure helpers
def safe(name):
    return re.sub(r'[\\/:*?"<>|#^\[\]]', "-", name).strip(" .") or "sans-nom"


def link(name, alias=None):
    return f"[[{safe(name)}|{alias}]]" if alias else f"[[{safe(name)}]]"


def caliber(c):
    c = (c or "").removeprefix("Caliber")
    m = re.match(r"(\d+)x(\d+)(.*)", c)
    return f"{m.group(1)}x{m.group(2)}{(' ' + m.group(3)) if m.group(3) else ''}" if m else c


def armor_class(pen):
    # shortcut: community rule of thumb (pen ≈ 10 × class to go through reliably); check tarkov.dev/ammo for edge cases
    return max(0, min(6, int(pen or 0) // 10))


def rub(v):
    return f"{int(round(v)):,} ₽".replace(",", " ") if v else "—"


def frontmatter(props):
    lines = ["---"]
    for k, v in props.items():
        if v is None or v == "" or v == []:
            continue
        lines.append(f"{k}: {json.dumps(v, ensure_ascii=False)}")  # JSON scalars and lists are valid YAML
    return "\n".join(lines + ["---", ""])


def quest_progress():
    """{mode: {quest id: status}} saved by sync_progression.py, so a rebuild keeps the statut_* properties."""
    if not PROGRESSION.exists():
        return {}
    sys.path.insert(0, str(Path(__file__).parent))
    from sync_progression import current
    return current()


def bracket(level):
    for lo, hi in BRACKETS:
        if lo <= level <= hi:
            return f"{lo}–{hi}" if hi < 99 else f"{lo}+"
    return "?"


def project(geo, x, z):
    """Game position (x, z) -> pixel at zoom 0, exactly like tarkov.dev (Leaflet CRS.Simple + rotation + transform)."""
    th = math.radians(geo.get("coordinateRotation") or 0)
    rx, ry = x * math.cos(th) - z * math.sin(th), x * math.sin(th) + z * math.cos(th)
    a, b, c, d = geo["transform"]
    return a * rx + b, -c * ry + d


def overlay_rect(geo, bounds):
    """Pixel rectangle (zoom 0) covered by an overlay placed on game bounds [[x, z], [x, z]]."""
    pts = [project(geo, x, z) for x in (bounds[0][0], bounds[1][0]) for z in (bounds[0][1], bounds[1][1])]
    xs, ys = [p[0] for p in pts], [p[1] for p in pts]
    return min(xs), min(ys), max(xs), max(ys)


def svg_fraction(geo, view_w, view_h, x, z):
    """Fraction (0..1) of the SVG picture where a game position falls (SVG drawn with preserveAspectRatio 'meet')."""
    x0, y0, x1, y1 = overlay_rect(geo, geo.get("svgBounds") or geo["bounds"])
    w, h = x1 - x0, y1 - y0
    s = min(w / view_w, h / view_h)
    dw, dh = view_w * s, view_h * s
    px, py = project(geo, x, z)
    return (px - x0 - (w - dw) / 2) / dw, (py - y0 - (h - dh) / 2) / dh


def tile_plan(geo, target=1400):
    """Zoom and tile range covering the map bounds for maps without an SVG."""
    x0, y0, x1, y1 = overlay_rect(geo, geo["bounds"])
    z = max(0, min(geo.get("maxZoom") or 6, math.ceil(math.log2(target / max(x1 - x0, 1)))))
    ts = geo.get("tileSize") or 256
    k = 2 ** z
    return z, ts, range(int(x0 * k // ts), int(x1 * k // ts) + 1), range(int(y0 * k // ts), int(y1 * k // ts) + 1)


# ---------------------------------------------------------------- data access
class Data:
    def __init__(self):
        j = lambda n: json.loads((JSON_DIR / f"{n}.json").read_text(encoding="utf-8"))
        missing = [n for n in ("maps", "items", "traders", "tasks", "hideout", "barters", "pve_tasks") if not (JSON_DIR / f"{n}.json").exists()]
        if missing or not (CACHE / "maps_geometry.json").exists():
            raise SystemExit("Cache incomplet : lancer avec --refresh.")
        self.fr, self.en = {}, {}
        self.overrides = json.loads(SPEC_TRAD.read_text(encoding="utf-8")) if SPEC_TRAD.exists() else {}
        self.qnames = json.loads(SPEC_QNAMES.read_text(encoding="utf-8")) if SPEC_QNAMES.exists() else {}
        self.inames = json.loads(SPEC_INAMES.read_text(encoding="utf-8")) if SPEC_INAMES.exists() else {}
        self.task_ids, self.item_ids = set(), set()
        for n in ("maps", "items", "traders", "tasks", "hideout", "pve_tasks"):
            for lang, store in (("fr", self.fr), ("en", self.en)):
                p = JSON_DIR / f"{n}_{lang}.json"
                if p.exists():
                    store.update(j(f"{n}_{lang}")["data"])
        maps = j("maps")["data"]
        self.maps = maps["maps"]
        self.mobs = maps.get("mobs", {})
        items = j("items")["data"]
        self.items = items["items"]
        self.item_ids = set(self.items)
        self.levels = items.get("playerLevels", [])
        # flea prices of the PvE market (another economy); optional, the cache may predate it
        pve = j("pve_items")["data"]["items"] if (JSON_DIR / "pve_items.json").exists() else {}
        self.pve_prices = {k: v.get("avg24hPrice") or v.get("lastLowPrice") for k, v in pve.items()}
        # price trend over 48 h, in % (QCM 19)
        self.pve_trend = {k: v.get("changeLast48hPercent") for k, v in pve.items()}
        self.items_raw_categories = items.get("handbookCategories") or {}
        self.flea = items.get("fleaMarket", {})
        self.traders = j("traders")["data"]
        self.tasks = j("tasks")["data"]["tasks"]
        self.pve_tasks = j("pve_tasks")["data"]["tasks"]
        self.task_ids = set(self.tasks) | set(self.pve_tasks)
        self.quest_items = j("tasks")["data"].get("questItems", {})
        self.quest_items.update(j("pve_tasks")["data"].get("questItems", {}))
        self.hideout = j("hideout")["data"]
        self.barters = j("barters")["data"]
        self.barters_by_item = {}
        for b in self.barters:
            self.barters_by_item.setdefault(b["offeredItem"]["item"], []).append(b)
        self.crafts = j("crafts")["data"] if (JSON_DIR / "crafts.json").exists() else []
        tasks_raw = j("tasks")["data"]
        self.achievements = tasks_raw.get("achievements") or {}
        self.prestige = tasks_raw.get("prestige") or []
        self.skills = items.get("skills") or []
        self.mastering = items.get("mastering") or []
        self.containers = maps.get("lootContainers") or {}
        self.stationary = maps.get("stationaryWeapons") or {}
        self.noted = set()  # item ids that get their own note (filled by build) so links never point to nothing
        geo = json.loads((CACHE / "maps_geometry.json").read_text(encoding="utf-8"))
        self.geo = {}
        for grp in geo:
            for m in grp.get("maps", []):
                if m.get("projection") == "interactive":
                    for key in [m["key"], *(m.get("altMaps") or [])]:
                        self.geo.setdefault(key, m)
        self.by_en = {}
        for i in self.items.values():
            for k in (self.en_(i["name"]), self.en_(i["shortName"])):
                self.by_en.setdefault(k.lower(), i["id"])
        self.map_by_id = {m["id"]: m for m in self.maps.values()}
        self.add_wiki_quests(json.loads(SPEC_WIKI_QUESTS.read_text(encoding="utf-8")) if SPEC_WIKI_QUESTS.exists() else [])
        self.add_points(json.loads(SPEC_POINTS.read_text(encoding="utf-8")) if SPEC_POINTS.exists() else {})
        self.add_tiers(json.loads(TIERS.read_text(encoding="utf-8")) if TIERS.exists() else {})

    def add_tiers(self, tiers):
        """Since patch 1.4 most quests ask for a trader's loyalty and N finished quests of that level (wiki, _data/paliers.json):
        the source leaves the loyalty out and gives the count as an unnamed counter."""
        every = [*self.tasks.items(), *self.pve_tasks.items()]
        counters = lambda t: [r for r in t.get("otherRequirements") or [] if r.get("type") == "globalVariable"]
        of = {r["variableId"]: tiers[tid][0] for tid, t in every if tid in tiers for r in counters(t)}  # one counter = one trader's level
        for tid, t in every:
            ll, n = tiers.get(tid) or (next((of[r["variableId"]] for r in counters(t) if r["variableId"] in of), 0), 0)
            has = next((r for r in t.get("traderRequirements") or [] if r.get("requirementType") == "level" and r.get("trader") == t["trader"]), None)
            if ll and not has:
                t["traderRequirements"] = [*(t.get("traderRequirements") or []), {"requirementType": "level", "compareMethod": ">=", "value": ll, "trader": t["trader"]}]
            n = max([n, *(r.get("value") or 0 for r in counters(t))])
            t["tier"] = [(has or {}).get("value") or ll, n]

    def add_points(self, points):
        """Places the objectives tarkov.dev gives no position for; its own position wins as soon as it has one."""
        map_id = {m["normalizedName"]: m["id"] for m in self.maps.values()}
        for t in {id(t): t for t in [*self.tasks.values(), *self.pve_tasks.values()]}.values():
            for o in t.get("objectives") or []:
                p = points.get(o["id"])
                if p and not any(z.get("position") for z in o.get("zones") or []) and not o.get("possibleLocations"):
                    o["zones"] = [{"map": map_id[p["map"]], "position": {"x": p["x"], "y": p["y"], "z": p["z"], "pres": p.get("pres")}}]

    def add_wiki_quests(self, quests):
        """Quests known only to the wiki so far, in tarkov.dev's shape.
        shortcut: progress ticked on one is not carried to the real quest, add an id map if it ever holds many quests"""
        known = {self.en_(t["name"]) for t in [*self.tasks.values(), *self.pve_tasks.values()]}
        map_id = {m["normalizedName"]: m["id"] for m in self.maps.values()}
        for q in quests:
            if q["en"] in known:
                continue
            tid, objs = q["id"], []
            self.en[tid + " name"], self.fr[tid + " name"] = q["en"], q["fr"]
            for n, (en, fr, *where) in enumerate(q["obj"]):  # where: its own map, when the quest spans several; {item, n} to hand over; or {type, maps, ...} as the source writes it
                oid = f"{tid}-{n + 1}"
                self.en[oid], self.fr[oid] = en, fr
                if where and "type" in where[0]:
                    objs.append({"id": oid, "description": oid, "optional": False, **where[0], "maps": [map_id[m] for m in where[0].get("maps", [])]})
                    continue
                if where and isinstance(where[0], dict):
                    objs.append({"id": oid, "description": oid, "type": "giveItem", "optional": False, "maps": [],
                                 "items": [where[0]["item"]], "count": where[0]["n"], "foundInRaid": True})
                    continue
                objs.append({"id": oid, "description": oid, "type": "visit", "optional": False, "zones": [], "maps": [map_id[(where or [q["map"]])[0]]]})
            self.tasks[tid] = task = {
                "id": tid, "name": tid + " name", "normalizedName": tid, "trader": q["trader"], "wikiLink": q["wiki"], "minPlayerLevel": q["lvl"],
                "taskRequirements": [{"task": r, "status": ["complete"]} for r in q.get("apres", [])], "traderRequirements": [{"requirementType": "level", "compareMethod": ">=", "value": q["ll"], "trader": q["trader"]}],
                "objectives": objs, "experience": q["xp"], "factionName": "Any",
                "finishRewards": {"items": [{"item": i, "count": n} for i, n in (("5449016a4bdc2d6f028b456f", q.get("roubles")), ("569668774bdc2da2298b4568", q.get("euros"))) if n]}}
            if q.get("saison"):
                task["seasonOnly"] = True
            else:
                self.pve_tasks[tid] = task
            self.task_ids.add(tid)

    def t(self, key):
        fr, en = self.fr.get(key), self.en.get(key) or key
        if key.endswith(" name") and (not fr or fr == en) and en in self.qnames and key[:-5] in self.task_ids:
            return self.qnames[en]  # quest title the game leaves in English
        if key.endswith(" Name") and (not fr or fr == en) and en in self.inames and key[:-5] in self.item_ids:
            return self.inames[en]  # item name the game leaves in English
        base = (fr or "").removesuffix(" Par défaut")
        if key.endswith(" Name") and base in self.inames and key[:-5] in self.item_ids:
            return self.inames[base] + fr[len(base):]  # still English in the French file, under a newer name than the English file's
        if fr in self.overrides:  # the game's "French" text is sometimes English (e.g. "Streets of tarkov")
            return self.overrides[fr]
        if (not fr or fr == en) and en in self.overrides:  # our own translation when the game ships none
            return self.overrides[en]
        return fr or en

    def en_(self, key):
        return self.en.get(key) or key

    def iname(self, iid):
        i = self.items.get(iid)
        return self.t(i["name"]) if i else (self.t(self.quest_items[iid]["name"]) if iid in self.quest_items else iid)

    def trader_name(self, tid):
        tr = self.traders.get(tid)
        return self.t(f"{tid} Nickname") if tr else tid

    def task_name(self, tid):
        """Unique note name of a quest: its French title, plus (PvP)/(PvE) or the trader when several quests share it."""
        if not getattr(self, "_task_note", None):
            groups = {}
            for i in set(self.tasks) | set(self.pve_tasks):
                groups.setdefault(safe(self.t((self.tasks.get(i) or self.pve_tasks[i])["name"])).lower(), []).append(i)
            self._task_note = {}
            plevel = {p["id"]: p.get("prestigeLevel") for p in self.prestige}
            for ids in groups.values():
                xs = {i: self.tasks.get(i) or self.pve_tasks[i] for i in ids}
                factions = {x.get("factionName") for x in xs.values()}
                for i in sorted(ids):
                    x = xs[i]
                    base = self.t(x["name"])
                    if len(ids) > 1:
                        # most telling difference first: faction, prestige, game mode, trader
                        if len(factions) > 1 and x.get("factionName") not in (None, "Any"):
                            label = x["factionName"]
                        elif any(y.get("requiredPrestige") for y in xs.values()):
                            label = f"prestige {plevel.get(x['requiredPrestige'], '?')}" if x.get("requiredPrestige") else ""
                        else:
                            label = "PvP" if i not in self.pve_tasks else ("PvE" if i not in self.tasks else self.trader_name(x.get("trader")))
                        base += f" ({label})" if label else ""
                    n, k = base, 2
                    while n.lower() in {v.lower() for v in self._task_note.values()}:
                        n, k = f"{base} {k}", k + 1
                    self._task_note[i] = n
        return self._task_note.get(tid, tid)


# ---------------------------------------------------------------- writing
class Writer:
    def __init__(self):
        self.old = json.loads(GENERATED.read_text(encoding="utf-8")) if GENERATED.exists() else {}
        self.new = {}
        self.images = {}
        self.uids = {}  # game id -> note name, for the plugin (homonyms get a suffix)

    def write(self, rel, text, uid=None):
        if str(Path(rel).as_posix()).startswith(("Catalogue/", "Stuffs/")) and text.startswith("---\n") and "```tk-nav" not in text:
            end = text.index("\n---\n", 4) + 5  # navigation bar of the tarkov-db plugin, right under the properties
            text = text[:end] + "```tk-nav\n```\n" + text[end:]
        # inside a Markdown table a bare "|" in [[link|alias]] or ![[img|64]] starts a new column: escape it
        text = "\n".join(re.sub(r"(!?\[\[[^\]|]*)\|", r"\1\\|", ln) if ln.startswith("|") else ln for ln in text.split("\n"))
        path = ROOT / rel
        key = path.relative_to(ROOT).as_posix()
        if key in self.new:  # name collision inside one folder: keep both
            # same name for different game objects: suffix from the object id, stable from one rebuild to the next
            stem = path.stem + " (" + (uid[-4:] if uid else hashlib.sha1(text.encode()).hexdigest()[:4]) + ")"
            return self.write(Path(rel).with_name(stem + ".md"), text, uid)
        self.keep_if_edited(path, key)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(text.encode("utf-8"))  # bytes, so Windows newline translation cannot break the edit check
        self.new[key] = hashlib.sha1(text.encode()).hexdigest()
        if uid:
            self.uids.setdefault(uid, path.stem)
        return path.stem

    def keep_if_edited(self, path, key):
        if path.exists() and self.old.get(key) and self.old[key] != hashlib.sha1(path.read_bytes()).hexdigest():
            KEPT.mkdir(parents=True, exist_ok=True)
            shutil.copy2(path, KEPT / path.name)
            print(f"  note modifiée à la main, copiée dans Mes notes/modifiées : {path.name}")

    def img(self, url, sub, name=None, width=None):
        """Queue a picture for download and return its Obsidian embed."""
        if not url:
            return ""
        ext = Path(urllib.parse.urlparse(url).path).suffix or ".png"
        if ext not in (".webp", ".png", ".jpg", ".jpeg", ".gif"):
            ext = ".png"
        fname = safe(name or Path(urllib.parse.urlparse(url).path).stem) + ext
        local = IMAGES / sub / fname
        self.images[local] = url
        rel = local.relative_to(ROOT).as_posix()
        return f"![[{rel}|{width}]]" if width else f"![[{rel}]]"

    def save_partial(self):
        """After a crash: remember what was already rewritten, so the next run does not mistake it for a manual edit."""
        GENERATED.parent.mkdir(parents=True, exist_ok=True)
        GENERATED.write_text(json.dumps({**self.old, **self.new}, ensure_ascii=False, indent=0), encoding="utf-8")

    def finish(self):
        kept = {k.lower() for k in self.new}
        for key in set(self.old) - set(self.new):  # notes no longer in the game
            if key.lower() in kept:  # renamed only by case: on Windows it is the same file we just wrote
                continue
            path = ROOT / key
            self.keep_if_edited(path, key)
            path.unlink(missing_ok=True)
        GENERATED.parent.mkdir(parents=True, exist_ok=True)
        GENERATED.write_text(json.dumps(self.new, ensure_ascii=False, indent=0), encoding="utf-8")


# ---------------------------------------------------------------- builders
def ilink(d, iid):
    """Link to an item note when the vault has one, plain bold name otherwise (no dangling links)."""
    if isinstance(iid, dict):  # some source lists hold {"id": ...} objects instead of bare ids
        iid = iid.get("id") or iid.get("item")
    return link(d.iname(iid)) if iid in d.noted else f"**{d.iname(iid)}**"


def item_alias(d, iid):
    """The name the game client shows, kept as an Obsidian alias when our French name differs."""
    i = d.items.get(iid) or {}
    game = d.fr.get(i.get("name")) or d.en.get(i.get("name"))
    return [game] if game and game != d.iname(iid) else None


def fmt_count(c):
    return int(c) if float(c).is_integer() else c


def is_ammo_item(i):
    return (i.get("properties") or {}).get("propertiesType") == "ItemPropertiesAmmo" and "ammo" in i["types"]


def is_key_item(i):
    return (i.get("properties") or {}).get("propertiesType") == "ItemPropertiesKey"


def keep_ids(d, all_tasks):
    ids = {it if isinstance(it, str) else it.get("id") for t in all_tasks.values() for o in t.get("objectives") or []
           if o.get("type") in ("giveItem", "plantItem") for it in o.get("items") or []}
    ids |= {r["item"] for s in d.hideout.values() for lv in s["levels"] for r in lv.get("itemRequirements") or []}
    return {i for i in ids if i in d.items} - {"5449016a4bdc2d6f028b456f", "5696686a4bdc2da3298b456a", "569668774bdc2da2298b4568"}


def compute_noted(d, all_tasks):
    noted = set()
    for iid, i in d.items.items():
        if is_ammo_item(i) or is_key_item(i):
            noted.add(iid)
            continue
        cat, _ = gear_category(d, i)
        has_offer = any(d.trader_name(o["trader"]) != "Fence" for o in i.get("buyFromTrader") or []) or \
            any(d.trader_name(b["trader"]) != "Fence" for b in d.barters_by_item.get(iid, []))
        if cat and has_offer:
            noted.add(iid)
    return noted | keep_ids(d, all_tasks)


def item_icon(w, d, iid, width=48):
    i = d.items.get(iid)
    if not i:
        q = d.quest_items.get(iid)
        return w.img(q.get("iconLink"), "objets", iid + "-icon", width) if q else ""
    return w.img(i.get("gridImageLink") or i.get("iconLink"), "objets", iid + "-grid", width)


def offers(d, iid):
    """Cash offers (no Fence) and barters for an item: list of dicts sorted cheapest first."""
    i = d.items.get(iid) or {}
    out = []
    for o in i.get("buyFromTrader") or []:
        if d.trader_name(o["trader"]) == "Fence":
            continue
        out.append({"trader": d.trader_name(o["trader"]), "ll": o["minTraderLevel"], "price": o["priceRUB"],
                    "task": d.task_name(o["taskUnlock"]) if o.get("taskUnlock") else None, "barter": None})
    for b in d.barters_by_item.get(iid, []):
        if d.trader_name(b["trader"]) != "Fence":
            cost = sum((d.items.get(r["item"], {}).get("avg24hPrice") or d.items.get(r["item"], {}).get("basePrice") or 0) * r["count"]
                       for r in b["requiredItems"])
            out.append({"trader": d.trader_name(b["trader"]), "ll": b["minTraderLevel"], "price": cost,
                        "task": d.task_name(b["taskUnlock"]) if b.get("taskUnlock") else None,
                        "barter": ", ".join(f"{fmt_count(r['count'])}× {ilink(d, r['item'])}" for r in b["requiredItems"])})
    return sorted(out, key=lambda o: (o["barter"] is not None, o["ll"], o["price"]))


def offer_text(o):
    s = f"{o['trader']} LL{o['ll']}"
    if o["task"]:
        s += f" (après {link(o['task'])})"
    return s + (f" — troc : {o['barter']}" if o["barter"] else f" — {rub(o['price'])}")


def gear_category(d, i):
    p = i.get("properties") or {}
    pt = p.get("propertiesType")
    base = d.items.get(p.get("baseItem")) if pt == "ItemPropertiesPreset" else None
    if base:
        bt = (base.get("properties") or {}).get("propertiesType")
        if "gun" in base["types"]:
            return "Armes", base
        return {"ItemPropertiesArmor": "Armures", "ItemPropertiesChestRig": "Gilets pare-balles",
                "ItemPropertiesHelmet": "Casques"}.get(bt), base
    cls = p.get("class") or 0
    return {"ItemPropertiesArmor": "Armures" if cls else None,
            "ItemPropertiesChestRig": "Gilets pare-balles" if cls else "Gilets tactiques",
            "ItemPropertiesHelmet": "Casques", "ItemPropertiesHeadphone": "Casques audio",
            "ItemPropertiesBackpack": "Sacs à dos", "ItemPropertiesNightVision": "Vision nocturne",
            "ItemPropertiesMedKit": "Soins", "ItemPropertiesMedicalItem": "Soins", "ItemPropertiesPainkiller": "Soins",
            "ItemPropertiesSurgicalKit": "Soins", "ItemPropertiesStim": "Stimulants"}.get(pt), None


def task_maps(d, t):
    ids = {t["map"]} if t.get("map") else set()
    for o in t.get("objectives") or []:
        ids |= set(o.get("maps") or [])
        for z in o.get("zones") or []:
            ids.add(z.get("map"))
    return sorted({d.t(d.map_by_id[m]["name"]) for m in ids if m in d.map_by_id and d.map_by_id[m]["normalizedName"] not in SKIP_MAPS})


def ll_player_level(d, trader_id, ll):
    for lv in (d.traders.get(trader_id) or {}).get("levels") or []:
        if lv["level"] == ll:
            return max(1, lv["requiredPlayerLevel"])
    return 1


def image_link(embed):
    """'![[path|64]]' -> '[[path]]' (a link Bases can show as a card picture)."""
    return "[[" + embed[3:].split("|")[0].split("]]")[0] + "]]" if embed else None


def gated(t):
    """True when the source data says how the quest unlocks (level, loyalty or previous quest)."""
    return bool(t.get("minPlayerLevel") or t.get("taskRequirements")
                or any(r.get("requirementType") == "level" for r in t.get("traderRequirements") or []))


def effective_levels(d, tasks):
    memo = {}

    def lvl(tid, seen=()):
        if tid in memo:
            return memo[tid]
        t = tasks.get(tid)
        if not t or tid in seen:
            return 1
        gates = [ll_player_level(d, r["trader"], r.get("value") or r.get("level") or 1) for r in t.get("traderRequirements") or []
                 if r.get("requirementType") == "level" and r.get("trader")]
        v = max([t.get("minPlayerLevel") or 1] + gates + [lvl(r["task"], seen + (tid,)) for r in t.get("taskRequirements") or []
                                                          if r.get("task") in tasks])
        memo[tid] = v
        return v

    return {tid: lvl(tid) for tid in tasks}


def boss_zone(name):
    """A spawn zone's readable name, or "" for the game's internal ids ("1BD1PortAmbush1", "2VSRFPassMiddle15")."""
    return "" if re.fullmatch(r"\d?[A-Za-z]*[A-Z]{2,}\w*\d+|\w*(Spawn|Ambush|Snipe|Zone)\w*\d*", name or "") else name


# what an exit asks for, from the wiki's English text: tarkov.dev only knows payments and items to hand over
WIKI_EXIT = [
    (r"Green flares? = Open", "ouverte seulement si feu vert"),
    (r"Red Rebel", "piolet Red Rebel + paracorde, sans gilet pare-balles"),
    (r"No backpack", "sans sac à dos"),
    (r"Arrives between (\d+) and (\d+) minutes left", r"train : arrive entre \1 et \2 min restantes, repart 7 min après"),
    (r"Only available (\d+) min after", r"ouverte après \1 min de raid"),
    (r"Flush urinal", "activer : courant à la centrale, urinoir du Burger Spot, puis Carte d'accès -11SR"),
    (r"Activate lever in warehouse #4", "activer : levier de l'entrepôt 4, puis Clé ZB-1013"),
    (r"Activate the lever in the shack", "activer : levier de la cabane à l'ouest du pion blanc, ouverte 4 min"),
    (r"underground ?bunker system", "activer : courant du bunker, puis bouton près de la porte"),
    (r"Restore power in the basement, (?:room|opposite of room) (\w+)", r"activer : courant au sous-sol, vers la salle \1"),
    (r"Open the gate in (?:room|cabin) (\w+)", r"activer : portail depuis la salle \1"),
    (r"Sink the water", "activer : vidange de l'eau, salle B1"),
    (r"Used to open the door", "clé de la sortie de secours de l'usine"),
]


def wiki_exit(rows, name):
    """The condition the wiki gives a PMC exit ("" = none); an exit the wiki does not list is not called open."""
    norm = lambda s: re.sub(r"[^a-z0-9]", "", s.lower())
    if not rows:
        return ""
    row = next((r for r in rows if norm(r["n"]) == norm(name)), None)
    if row is None:
        return "à vérifier : le wiki ne connaît pas cette sortie"
    for pat, fr in WIKI_EXIT:
        hit = re.search(pat, row.get("txt") or "", re.I)
        if hit:
            return hit.expand(fr)
    return ""


def season_exit(d, e, conds, spec, there, fac):
    """(s, text) of an exit: s = 1 only in the season, 0 not in it, None in every mode; text = what the season asks, "" = same as the others.
    The source lists every exit in every mode: a car paid in one mode only belongs to that mode, our own list tells the rest."""
    if spec is None or fac == "scav":
        return None, ""
    own, pay, pay_s = spec.get(e["name"]) or {}, e.get("transferItem"), (there or {}).get("transferItem")
    only = own.get("s", 1 if pay_s and not pay else 0 if pay and not pay_s and there else None)
    text = own.get("c") or ""
    if pay_s and not pay:
        text = f"payant {pay_s['count']} €" + (f" ; {text}" if text else "")
    if not text and (only == 1 or not conds):
        text = "à vérifier : condition de la saison pas encore relevée"
    return only, text


def build_maps(w, d, tips):
    """Map notes + marker JSON for the interactive map plugin."""
    index = []
    spec_exits = json.loads(SPEC_EXITS.read_text(encoding="utf-8")) if SPEC_EXITS.exists() else {}
    f = JSON_DIR / "pvp-season_maps.json"
    season_maps = {m["normalizedName"]: m for m in json.loads(f.read_text(encoding="utf-8"))["data"]["maps"].values()} if f.exists() else {}
    wiki_file = ROOT / "_data" / "wiki.json"
    wiki_maps = json.loads(wiki_file.read_text(encoding="utf-8")).get("maps", {}) if wiki_file.exists() else {}
    for m in d.maps.values():
        key = m["normalizedName"]
        if key in SKIP_MAPS:
            continue
        name = d.t(m["name"])
        geo = d.geo.get(key)
        markers = []
        pic = MAPS_DIR / f"{geo['key']}.svg" if geo else None
        frac, meta = None, {}
        if pic and pic.exists():
            meta = json.loads((MAPS_DIR / f"{geo['key']}.json").read_text(encoding="utf-8"))
            frac = lambda x, z: meta_frac(geo, meta, x, z)
        extracts = []
        # the source sometimes links one switch to every extract of a map (Customs): only trust switches used by a few extracts
        sw_use = {}
        for e in m.get("extracts") or []:
            for sid in e.get("switches") or []:
                sw_use[sid] = sw_use.get(sid, 0) + 1
        trusted = {sid for sid, n in sw_use.items() if n <= max(2, len(m.get("extracts") or []) // 3)}
        for e in m.get("extracts") or []:
            fac = e.get("faction") or "shared"
            sw_names = []
            for sid in [x for x in e.get("switches") or [] if x in trusted]:
                s = next((x for x in m.get("switches") or [] if x.get("id") == sid), None)
                sw_names.append(d.t(s["name"]) if s and s.get("name") else "interrupteur / levier")
            paid = e.get("transferItem")
            conds = []
            if paid:
                conds.append(f"payant {rub(paid['count'])}" if paid["item"] == "5449016a4bdc2d6f028b456f"
                             else f"donner {paid['count']}× {d.iname(paid['item'])}")
            if sw_names:
                conds.append("activer : " + ", ".join(sorted(set(sw_names))))
            ename = d.t(e["name"])
            ename = PLACES_FR.get(ename, ename) if ename == d.en_(e["name"]) else ename  # no French name upstream
            if re.search(r"flare|fus[ée]e", e["name"] + " " + ename, re.I):
                conds.append("fusée de détresse verte (signal)")
            coop = "coop" in (e["name"] + ename).lower().replace("-", "")
            if coop:
                conds.append("coop PMC + Scav")
            if not conds and fac != "scav":
                conds += filter(None, [wiki_exit((wiki_maps.get(key) or {}).get("extracts"), d.en_(e["name"]))])
            only, tseason = season_exit(d, e, conds, spec_exits.get(key), next((x for x in (season_maps.get(key) or {}).get("extracts") or [] if x["name"] == e["name"]), None), fac)
            if only == 1:
                conds = [tseason]
            easy = fac in ("pmc", "shared") and not conds
            if only != 1:  # the notes describe the lasting modes
                extracts.append((fac, ename, conds, easy))
            if frac and e.get("position"):
                fx, fy = frac(e["position"]["x"], e["position"]["z"])
                markers.append({"x": fx, "y": fy, "h": round(e["position"].get("y") or 0, 1), "k": "ex_" + fac, "t": ename + (" (" + "; ".join(conds) + ")" if conds else " ✓ toujours ouverte"), "en": d.en_(e["name"]),
                                **({"s": only} if only is not None else {"ts": f"{ename} ({tseason})"} if tseason else {})})
        for tr in m.get("transits") or []:
            if frac and tr.get("position"):
                fx, fy = frac(tr["position"]["x"], tr["position"]["z"])
                dest = d.map_by_id.get(tr.get("map"))
                markers.append({"x": fx, "y": fy, "h": round(tr["position"].get("y") or 0, 1), "k": "transit", "t": "Transit → " + (d.t(dest["name"]) if dest else "?"),
                                "n": safe(d.t(dest["name"])) if dest else None})
        bosses, seen = [], set()  # seen: per map, the source lists a boss once per wave
        for b in m.get("bosses") or []:
            mob = d.mobs.get(b.get("mob")) or {}
            bname = d.t(mob.get("name") or b.get("mob") or "?")
            if not mob.get("normalizedName"):
                continue
            bosses.append((bname, b.get("spawnChance") or 0, mob))
            for loc in b.get("spawnLocations") or []:
                zone = boss_zone(d.t(loc["name"]))
                for p in (loc.get("positions") or [])[:3]:
                    if frac:
                        fx, fy = frac(p["x"], p["z"])
                        # one marker per boss and spot: the source repeats a spot once per follower or wave
                        spot = (bname, round(fx, 3), round(fy, 3))
                        if spot in seen:
                            continue
                        seen.add(spot)
                        # the boss's own chance to be in the raid (the spot's is often 100 %, which misleads)
                        pct = round((b.get("spawnChance") or loc.get("chance") or 0) * 100)
                        markers.append({"x": fx, "y": fy, "h": round(p.get("y") or 0, 1), "k": "boss",
                                        "t": f"{bname}{' — ' + zone if zone else ''} ({pct} %)", "n": safe(bname)})
        for t in list(d.tasks.values()) + [x for k, x in d.pve_tasks.items() if k not in d.tasks]:
            tname = d.task_name(t["id"])
            for o in t.get("objectives") or []:
                pts = [z["position"] for z in o.get("zones") or [] if z.get("map") == m["id"] and z.get("position")]
                for pl in o.get("possibleLocations") or []:
                    if pl.get("map") == m["id"]:
                        pts += pl.get("positions") or []
                for p in pts[:4]:
                    if frac:
                        fx, fy = frac(p["x"], p["z"])
                        markers.append({"x": fx, "y": fy, "h": round(p.get("y") or 0, 1), "k": "quest", "t": f"{tname} : {d.t(o.get('description') or '')}"[:140] + (" (endroit approximatif)" if p.get("pres") else ""),
                                        "n": safe(tname), "q": tname, "kappa": bool(t.get("kappaRequired"))})
        keys_here = {}
        for lk in m.get("locks") or []:
            if lk.get("key") and lk.get("position"):
                keys_here[lk["key"]] = keys_here.get(lk["key"], 0) + 1
                if frac:
                    fx, fy = frac(lk["position"]["x"], lk["position"]["z"])
                    markers.append({"x": fx, "y": fy, "h": round(lk["position"].get("y") or 0, 1), "k": "key", "t": "🔑 " + d.iname(lk["key"]) + (" (courant requis)" if lk.get("needsPower") else ""),
                                    "n": safe(d.iname(lk["key"])) if lk["key"] in d.noted else None})
        hazards = {}
        for hz in m.get("hazards") or []:
            label = {"minefield": "Champ de mines", "sniper": "Zone de tireur scav (sniper)"}.get(hz.get("hazardType"), "Zone dangereuse")
            hazards[label] = hazards.get(label, 0) + 1
            if frac and hz.get("position"):
                fx, fy = frac(hz["position"]["x"], hz["position"]["z"])
                markers.append({"x": fx, "y": fy, "h": round(hz["position"].get("y") or 0, 1), "k": "hazard", "t": "⚠ " + label})
        for sp in m.get("spawns") or []:
            if frac and "player" in (sp.get("categories") or []) and set(sp.get("sides") or []) & {"pmc", "all"}:
                fx, fy = frac(sp["position"]["x"], sp["position"]["z"])
                markers.append({"x": fx, "y": fy, "h": round(sp["position"].get("y") or 0, 1), "k": "spawn", "t": "Apparition PMC"})
        for c in m.get("lootContainers") or []:
            cdef = d.containers.get(c.get("lootContainer")) or {}
            if frac and cdef.get("normalizedName") in VALUABLE_CONTAINERS and c.get("position"):
                fx, fy = frac(c["position"]["x"], c["position"]["z"])
                markers.append({"x": fx, "y": fy, "h": round(c["position"].get("y") or 0, 1), "k": "loot", "t": d.t(cdef.get("name") or "")})
        for sw in m.get("stationaryWeapons") or []:
            sdef = d.stationary.get(sw.get("stationaryWeapon")) or {}
            if frac and sw.get("position"):
                fx, fy = frac(sw["position"]["x"], sw["position"]["z"])
                markers.append({"x": fx, "y": fy, "h": round(sw["position"].get("y") or 0, 1), "k": "loot", "t": "Arme fixe : " + d.t(sdef.get("name") or "")})
        markers = [mk for mk in markers if -0.05 <= mk["x"] <= 1.05 and -0.05 <= mk["y"] <= 1.05]
        if geo and frac:
            (MAPS_DIR / f"{key}.markers.json").write_text(json.dumps(
                {"name": name, "image": f"_data/cartes/{geo['key']}.svg", "w": meta.get("w"), "h": meta.get("h"),
                 **map_floors(geo, frac, key), "markers": markers}, ensure_ascii=False), encoding="utf-8")
            index.append({"key": key, "name": name})
        wiki = m.get("wiki")
        body = [f"# {name}", ""]
        desc = d.t(m.get("description") or "")
        if desc and desc != m.get("description"):
            body += [f"> {desc}", ""]
        info = [f"**Joueurs** {m.get('players') or '?'}", f"**Durée** {m.get('raidDuration') or '?'} min"]
        if m.get("minPlayerLevel"):
            info.append(f"**Niveau** {m['minPlayerLevel']}–{m.get('maxPlayerLevel') or '∞'}")
        if m.get("accessKeys"):
            info.append("**Accès** " + ", ".join(ilink(d, k) for k in m["accessKeys"]))
        body += [" · ".join(info), ""]
        tip = tips.get(key) or tips.get(m.get("nameId", ""))
        if tip:
            body += ["> [!tip] Conseils", *[f"> - {x}" for x in tip], ""]
        if geo and frac:
            body += ["## Carte 3D", "Clic gauche = tourner, clic droit = déplacer, molette = zoom ; étages à la vraie hauteur.", "",
                     f"```tk-carte3d\n{key}\n```", ""]
            body += ["## Carte interactive", "Molette = zoom, glisser = déplacer, clic sur un point = ouvrir la note.", "",
                     f"```tarkov-carte\n{key}\n```", ""]
        body += [f"Version en ligne (étages, butin, clés) : https://tarkov.dev/map/{key}", ""]
        if bosses:
            body += ["## Boss", ""]
            for bname, ch, mob in sorted(bosses, key=lambda x: -x[1]):
                port = w.img(mob.get("imagePortraitLink"), "boss", mob["normalizedName"] + "-portrait", 64)
                body.append(f"- {port} {link(bname)} — **{round(ch * 100)} %**")
            body.append("")
        body += ["## Extractions", "", "| | Extraction | Pour | Conditions |", "|---|---|---|---|"]
        lab = {"pmc": "PMC", "shared": "PMC + Scav", "scav": "Scav"}
        for fac, ename, conds, easy in sorted(extracts, key=lambda e: ({"pmc": 0, "shared": 1, "scav": 2}.get(e[0], 3), not e[3], e[1])):
            body.append(f"| {'✅' if easy else ''} | {ename} | {lab.get(fac, fac)} | {'; '.join(conds) or 'toujours ouverte'} |")
        body += ["", "✅ = extraction PMC sans condition connue : la plus sûre pour sortir. Les clés, leviers et conditions "
                 "d'ouverture ne sont pas toujours dans les données : vérifie sur la carte en ligne avant de compter dessus.", ""]
        if hazards:
            body += ["## Dangers", "", *[f"- {lab_} : {n}" for lab_, n in sorted(hazards.items())],
                     "", "Calque « Dangers » de la carte : chaque point est le centre d'une zone. Les champs de mines tuent sans prévenir.", ""]
        if keys_here:
            quest_keys = {k for t in d.tasks.values() for nk in t.get("neededKeys") or [] if nk.get("map") == m["id"] for k in nk.get("keys") or []}
            body += ["## Clés utiles sur cette carte", "", "| | Clé | Serrures | Prix marché | Quête |", "|---|---|---|---|---|"]
            for kid, n in sorted(keys_here.items(), key=lambda kv: (kv[0] not in quest_keys, -(d.items.get(kv[0], {}).get("avg24hPrice") or 0))):
                body.append(f"| {item_icon(w, d, kid, 32)} | {ilink(d, kid)} | {n} | {rub(d.items.get(kid, {}).get('avg24hPrice'))} | "
                            f"{'oui' if kid in quest_keys else ''} |")
            body += ["", "Calque « Clés » de la carte : chaque 🔑 est une porte ou un coffre verrouillé ; clic = fiche de la clé.", ""]
        body += ["## Quêtes sur cette carte", "![[Quêtes.base#Liées à cette page]]", ""]
        fm = frontmatter({"type": "carte", "joueurs": m.get("players"), "duree_min": m.get("raidDuration"),
                          "boss": [link(b[0]) for b in bosses], "extractions_faciles": sum(1 for e in extracts if e[3]),
                          "wiki": wiki, "tarkov_dev": f"https://tarkov.dev/map/{key}"})
        w.write(Path("Catalogue/Cartes") / f"{safe(name)}.md", fm + "\n".join(body))
    (MAPS_DIR / "index.json").write_text(json.dumps(index, ensure_ascii=False), encoding="utf-8")


def meta_frac(geo, meta, x, z):
    if meta["kind"] == "svg":
        return svg_fraction(geo, meta["w"], meta["h"], x, z)
    px, py = project(geo, x, z)
    k = 2 ** meta["zoom"]
    return (px * k - meta["ox"]) / meta["w"], (py * k - meta["oy"]) / meta["h"]


# French names of the place labels (translated once, _data/lieux-fr.json); English kept when missing
# handbook categories the French locale leaves in English
CAT_FR = {"Audio tapes": "Cassettes audio", "Battle Pass documents": "Documents du Battle Pass",
          "Sealed containers [!]": "Conteneurs scellés", "Secret extraction items": "Objets d'extraction secrète",
          "Armored rigs": "Gilets tactiques blindés", "Grenade rounds": "Grenades de lance-grenades", "Headwear": "Couvre-chefs",
          "Helmet components": "Composants de casque", "Armor plates": "Plaques de blindage", "Tarko figurines": "Figurines Tarko",
          "26×75mm flares": "Fusées éclairantes 26×75 mm", "Fusils de précison à verrou": "Fusils de précision à verrou",
          # keys are filed by map: the maps' French names
          "Factory": "Usine", "Customs": "Douanes", "Woods": "Bois", "Shoreline": "Littoral", "Interchange": "Échangeur",
          "The Lab": "Le labo", "Reserve": "Base militaire", "Lighthouse": "Phare", "Streets of Tarkov": "Rues de Tarkov",
          "Ground Zero": "Point zéro", "The Labyrinth": "Le labyrinthe"}
PLACES_FR = json.loads((ROOT / "_data" / "lieux-fr.json").read_text(encoding="utf-8")) if (ROOT / "_data" / "lieux-fr.json").exists() else {}


# tarkov.dev's names of the tiles levels, in French
LEVEL_FR = {"Second Level": "2e niveau", "Technical": "Niveau technique"}


def map_floors(geo, frac, key=None):
    """Height data for the 3D map: SVG layer of each floor with its height range, and SVG width per game metre."""
    (ax, ay), (bx, by) = frac(0, 0), frac(100, 0)
    tiles = bool(geo.get("tilePath") and not geo.get("svgPath"))
    floors = [{"name": "Rez-de-chaussée", "svg": geo.get("svgLayer") or ("Ground_Level" if tiles else None),
               "h": geo.get("heightRange") or [-10000, 10000]}]
    for layer in geo.get("layers") or []:
        hs = [e["height"] for e in layer.get("extents") or [] if not e.get("bounds")] or \
             [e["height"] for e in layer.get("extents") or []]
        svg = layer.get("svgLayer") or (layer_id(layer.get("name")) if tiles and layer.get("tilePath") else None)
        if svg and hs:
            floors.append({"name": LEVEL_FR.get(layer.get("name"), layer.get("name")), "svg": svg,
                           "h": [min(h[0] for h in hs), max(h[1] for h in hs)]})
    # place names of tarkov.dev (game x, z), with the height band where they apply (a floor name only shows on its floor)
    labels = []
    for lb in geo.get("labels") or []:
        lx, ly = frac(lb["position"][0], lb["position"][1])
        if -0.05 <= lx <= 1.05 and -0.05 <= ly <= 1.05:
            en = lb.get("text")
            labels.append({"x": lx, "y": ly, "t": PLACES_FR.get(en, en), "en": en, "s": lb.get("size") or 60, "r": lb.get("rotation") or 0,
                           "b": lb.get("bottom"), "top": lb.get("top")})
    # fraction per 100 m along x, as a share of the picture width, so heights can be drawn at the map's own scale
    # game (x, z) -> picture fraction is affine: fx = a + b*x + c*z (same for fy), used to place the player's position
    (cx, cy) = frac(0, 100)
    aff = [ax, (bx - ax) / 100, (cx - ax) / 100, ay, (by - ay) / 100, (cy - ay) / 100]
    return {"floors": floors, "labels": labels, "aff": aff, "frac_per_m": math.hypot(bx - ax, by - ay) / 100}


# picture-only maps (The Lab, The Labyrinth: no vector plan) are traced into a real vector plan: the walkable area
# becomes "building" shapes and the lighter rooms "floor" shapes, so map3d.js PLAN_CSS styles them exactly like the
# other maps (same fills, same sand outlines, crisp at any zoom). Same viewBox as the pictures: positions untouched.


def tiles_image(raw_svg):
    """The picture a tiles SVG shows (its PNG tiles pasted together), with its width and height."""
    import io
    from PIL import Image
    W, H = [int(float(v)) for v in re.search(r'viewBox="([^"]+)"', raw_svg).group(1).split()[2:]]
    full = Image.new("RGBA", (W, H), (17, 17, 17, 255))
    for x, y, b64 in re.findall(r'<image x="(\d+)" y="(\d+)" width="\d+" height="\d+" href="data:image/png;base64,([^"]+)"', raw_svg):
        t = Image.open(io.BytesIO(base64.b64decode(b64))).convert("RGBA")
        full.paste(t, (int(x), int(y)), t)
    return full, W, H


# the plans' palette (PLAN_CSS in plan.js), dark to light: a render's light is mapped onto it
TONE_STOPS = [(0.0, "0d100b"), (0.12, "1a1f15"), (0.30, "3a3729"), (0.50, "564f3c"), (0.70, "7f7458"), (0.88, "b3a57c"), (1.0, "e2d4a2")]


def toned(img):
    """A top-down render recoloured onto the plans' palette by its lightness (a gradient map), with a little of its own
    colour kept (water, markings): every detail stays, the look matches the drawn plans. PIL RGBA in, RGB out."""
    import cv2
    import numpy as np
    bgr = cv2.cvtColor(np.array(img.convert("RGB")), cv2.COLOR_RGB2BGR)
    bgr = cv2.bilateralFilter(bgr, 7, 40, 7)  # flattens texture noise, keeps walls
    light = cv2.cvtColor(bgr, cv2.COLOR_BGR2LAB)[:, :, 0]
    lut = np.zeros((256, 3), np.float32)
    for i in range(256):
        t = i / 255
        for (a, ca), (b, cb) in zip(TONE_STOPS, TONE_STOPS[1:]):
            if a <= t <= b:
                k = (t - a) / (b - a)
                lut[i] = [int(ca[4:6], 16) * (1 - k) + int(cb[4:6], 16) * k, int(ca[2:4], 16) * (1 - k) + int(cb[2:4], 16) * k,
                          int(ca[0:2], 16) * (1 - k) + int(cb[0:2], 16) * k]
                break
    out = cv2.addWeighted(lut[light].astype(np.uint8), 0.82, bgr, 0.18, 0)
    return cv2.cvtColor(out, cv2.COLOR_BGR2RGB)


def footprint(rgb):
    """Outline of what the render shows (not its black surround), as an SVG path: the plan's building stroke."""
    import cv2
    import numpy as np
    g = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
    m = ((g > 24) * 255).astype(np.uint8)
    m = cv2.morphologyEx(cv2.morphologyEx(m, cv2.MORPH_CLOSE, np.ones((9, 9), np.uint8)), cv2.MORPH_OPEN, np.ones((5, 5), np.uint8))
    cs, _ = cv2.findContours(m, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    return " ".join("M" + "L".join(f"{p[0][0]} {p[0][1]}" for p in cv2.approxPolyDP(c, 2.0, True)) + "Z"
                    for c in cs if cv2.contourArea(c) > 400)


def toned_plan(levels, vectors=None, matrix=None):
    """Picture maps (tiles) as plans: one <g> per level, the toned render and its outline; an upper level shows over the
    ground level dimmed, as tarkov.dev does. levels: [(group id, tiles SVG text)], ground level first."""
    import io
    from PIL import Image
    defs, groups, W, H = [], [], 0, 0
    for i, (gid, raw) in enumerate(levels):
        img, W, H = tiles_image(raw)
        rgb = toned(img)
        buf = io.BytesIO()
        Image.fromarray(rgb).save(buf, "WEBP", quality=78, method=6)
        href = "data:image/webp;base64," + base64.b64encode(buf.getvalue()).decode()
        outline = f'<path class="outline" d="{footprint(rgb)}"/>'
        # with a vector plan for this level: the render dimmed under it, so only what the plan lacks shows through
        vec = (vectors or {}).get(gid)
        over = f'<g transform="matrix({" ".join(str(v) for v in matrix)})">{vec}</g>' if vec else ""
        dim = ' opacity="0.45"' if vec else ""
        if i == 0:
            defs.append(f'<image id="base-img" width="{W}" height="{H}" href="{href}"/>')
            groups.append(f'<g id="{gid}"><use href="#base-img"{dim}/>{over}{outline}</g>')
        else:
            groups.append(f'<g id="{gid}"><use href="#base-img" opacity="0.3"/><image width="{W}" height="{H}" href="{href}"{dim}/>{over}{outline}</g>')
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}">'
            f'<defs>{"".join(defs)}</defs>{"".join(groups)}</svg>')


# Vector plans tarkov.dev publishes but does not use (its Lab plan predates the v4 tiles: new wings are missing). Drawn
# over the toned render, dimmed: Douanes's look where the plan exists, the render where it does not.
# matrix: SVG units -> tiles pixels, found by matching footprints (ECC affine, IoU 0.79, 2026-12-21);
# shortcut: fixed calibration, redo it if tarkov.dev changes Labs.svg or the Lab tiles.
VECTOR_OVERLAYS = {"the-lab": {"url": "https://assets.tarkov.dev/maps/svg/Labs.svg",
                               "matrix": [2.79826, -0.02033, -0.01837, 3.10134, 482.49492, 110.04996],
                               "levels": {"Ground_Level": "First_Level", "Second_Level": "Second_Level", "Technical": "Technical_Level"}}}
# its own colours -> the plans' palette (PLAN_CSS): greys to building tones, olive rooms, blue areas muted
VECTOR_COLOURS = {"#595959": "#4a4434", "#404040": "#3a3729", "#1a1a1a": "#151910", "#6b6348": "#5a5443", "#8c8573": "#6e6650",
                  "#435570": "#3b4650", "#337bcc": "#2e4a63", "#0d79f2": "#2e4a63", "#4b8edb": "#35546e", "#264a73": "#263b4f",
                  "#4da1b3": "#3f7f86", "#0dcaf2": "#3f7f86", "#0bb300": "#7da35f", "#2c8217": "#5f7f45", "#2f6020": "#4d6a37",
                  "#ccc": "#b8ad86", "#8c737c": "#8a7d55", "#4c3333": "#5c332d", "#6b4848": "#6e3f37", "#f30000": "#b0392b",
                  "#000": "#0b0d09", "#333": "#22261b"}


def vector_levels(key):
    """{our level id: that level's SVG markup, recoloured} of the vector plan laid over a picture map, or {}."""
    import xml.etree.ElementTree as ET
    ov = VECTOR_OVERLAYS.get(key)
    if not ov:
        return {}
    cache = MAPS_DIR / f"{key}.vector.svg"
    if not cache.exists():
        cache.write_bytes(fetch(ov["url"]))
    text = cache.read_text(encoding="utf-8")
    text = re.sub(r"<script.*?</script>", "", text, flags=re.S)
    for old, new in VECTOR_COLOURS.items():
        text = re.sub(re.escape(old) + r"(?![0-9a-fA-F])", new, text, flags=re.I)
    ET.register_namespace("", "http://www.w3.org/2000/svg")
    ET.register_namespace("xlink", "http://www.w3.org/1999/xlink")
    root = ET.fromstring(text)
    out = {}
    for g in root.iter("{http://www.w3.org/2000/svg}g"):
        for ours, theirs in ov["levels"].items():
            if g.get("id") == theirs and ours not in out:
                g.attrib.pop("class", None)  # its drop shadow
                g.set("id", ours + "-vec")
                out[ours] = ET.tostring(g, encoding="unicode")
    return out


FLAT_STYLE = 6  # bump to redraw every picture map after a style change (6: Lab vector plan over its toned render)


def restyle_map_pictures():
    """Tiles maps: original kept as <key>.tiles.svg, the app's <key>.svg redrawn (once per style, flagged in the meta)."""
    for meta_p in MAPS_DIR.glob("*.json"):
        meta = json.loads(meta_p.read_text(encoding="utf-8"))
        if not isinstance(meta, dict) or meta.get("kind") != "tiles" or meta.get("style") == FLAT_STYLE:  # index.json is a list
            continue
        svg_p, raw_p = meta_p.with_suffix(".svg"), meta_p.with_name(meta_p.stem + ".tiles.svg")
        if not raw_p.exists():
            shutil.copyfile(svg_p, raw_p)
        levels = [("Ground_Level", raw_p.read_text(encoding="utf-8"))]
        for lp in sorted(MAPS_DIR.glob(meta_p.stem + ".*.tiles.svg")):  # the other levels (The Lab)
            levels.append((lp.name[len(meta_p.stem) + 1:-len(".tiles.svg")], lp.read_text(encoding="utf-8")))
        ov = VECTOR_OVERLAYS.get(meta_p.stem, {})
        svg_p.write_text(toned_plan(levels, vector_levels(meta_p.stem), ov.get("matrix")), encoding="utf-8")
        meta["style"] = FLAT_STYLE
        meta_p.write_text(json.dumps(meta), encoding="utf-8")
        print(f"  carte {meta_p.stem} tracée en plan vectoriel")


def tiles_svg(path, z, ts, xs, ys):
    """Tiles of one zoom level packed into an SVG (one PNG per tile), with its width and height."""
    parts = []
    for tx in xs:
        for ty in ys:
            url = path.replace("{z}", str(z)).replace("{x}", str(tx)).replace("{y}", str(ty))
            try:
                b64 = base64.b64encode(fetch(url, tries=2)).decode()
            except Exception:
                continue
            parts.append(f'<image x="{(tx - xs.start) * ts}" y="{(ty - ys.start) * ts}" width="{ts}" height="{ts}" '
                         f'href="data:image/png;base64,{b64}"/>')
    W, H = len(xs) * ts, len(ys) * ts
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}">'
            f'<rect width="100%" height="100%" fill="#111"/>{"".join(parts)}</svg>'), W, H


def layer_id(name):
    """SVG group id of a tiles level ("Second Level" -> "Second_Level")."""
    return re.sub(r"\W+", "_", name or "").strip("_") or "Level"


def refresh_tile_layers(d):
    """The other levels of a tiles map (The Lab: second level, technical floor), downloaded once each, same grid."""
    for key, geo in d.geo.items():
        if not geo.get("tilePath") or geo.get("svgPath") or key in SKIP_MAPS or geo["key"] in SKIP_MAPS:
            continue
        z, ts, xs, ys = tile_plan(geo)
        for layer in geo.get("layers") or []:
            if not layer.get("tilePath"):
                continue
            out = MAPS_DIR / f"{geo['key']}.{layer_id(layer.get('name'))}.tiles.svg"
            if not out.exists():
                out.write_text(tiles_svg(layer["tilePath"], z, ts, xs, ys)[0], encoding="utf-8")


def refresh_map_images(d):
    """Download each map picture once: the SVG (base floor only) or, without SVG, tiles packed into one SVG."""
    MAPS_DIR.mkdir(parents=True, exist_ok=True)
    done = set()
    for key, geo in d.geo.items():
        if geo["key"] in done or key in SKIP_MAPS or geo["key"] in SKIP_MAPS:
            continue
        done.add(geo["key"])
        out, meta_p = MAPS_DIR / f"{geo['key']}.svg", MAPS_DIR / f"{geo['key']}.json"
        if out.exists() and meta_p.exists():
            continue
        try:
            if geo.get("svgPath"):
                svg = fetch(geo["svgPath"]).decode("utf-8")
                svg = re.sub(r"<script.*?</script>", "", svg, flags=re.S)
                svg = re.sub(r'\son\w+="[^"]*"', "", svg)
                vb = [float(v) for v in re.search(r'viewBox="([^"]+)"', svg).group(1).replace(",", " ").split()]
                base = geo.get("svgLayer")
                ids = set(re.findall(r'<g[^>]*\sid="([^"]+)"', svg))
                # other floors are hidden, like on tarkov.dev; only top-level layer groups named in the geometry are touched
                for layer in geo.get("layers") or []:
                    lid = layer.get("svgLayer")
                    if lid and lid != base and lid in ids:
                        svg = re.sub(rf'(<g[^>]*\sid="{re.escape(lid)}")', r'\1 style="display:none"', svg, count=1)
                out.write_text(svg, encoding="utf-8")
                meta_p.write_text(json.dumps({"kind": "svg", "w": vb[2], "h": vb[3]}), encoding="utf-8")
            elif geo.get("tilePath"):
                z, ts, xs, ys = tile_plan(geo)
                svg, W, H = tiles_svg(geo["tilePath"], z, ts, xs, ys)
                out.write_text(svg, encoding="utf-8")
                meta_p.write_text(json.dumps({"kind": "tiles", "zoom": z, "ox": xs.start * ts, "oy": ys.start * ts, "w": W, "h": H}),
                                  encoding="utf-8")
            print(f"  carte {geo['key']} OK")
        except Exception as e:
            print(f"  carte {geo['key']} indisponible : {e}")


def build_bosses(w, d):
    spots = {}
    for m in d.maps.values():
        if m["normalizedName"] in SKIP_MAPS:
            continue
        for b in m.get("bosses") or []:
            mob = d.mobs.get(b.get("mob")) or {}
            if mob.get("normalizedName"):
                spots.setdefault(b["mob"], []).append((m, b))
    in_pve = boss_chances(d, "pve")
    for mid, lst in spots.items():
        mob = d.mobs[mid]
        name = d.t(mob["name"])
        body = [f"# {name}", "", w.img(mob.get("imagePosterLink") or mob.get("imagePortraitLink"), "boss", mob["normalizedName"] + "-poster", 360), "",
                "## Où et quand", "", "| Carte | PvP | PvE | Zones |", "|---|---|---|---|"]
        for m, b in sorted(lst, key=lambda x: -(x[1].get("spawnChance") or 0)):
            zones = ", ".join(f"{d.t(l['name'])} {round(l['chance'] * 100)} %" for l in b.get("spawnLocations") or [])
            body.append(f"| {link(d.t(m['name']))} | {round((b.get('spawnChance') or 0) * 100)} % | {f'{pve} %' if (pve := in_pve.get(m['normalizedName'], {}).get(name)) is not None else '—'} | {zones} |")
        esc = sorted({d.t((d.mobs.get(e.get("mob")) or {}).get("name") or e.get("mob") or "") for b in [x[1] for x in lst]
                      for e in b.get("escorts") or [] if e.get("mob") != mid})
        if esc:
            body += ["", "**Escorte** : " + ", ".join(x for x in esc if x)]
        hp = mob.get("health") or []
        if hp:
            body += ["", "**Points de vie** : " + " · ".join(f"{d.t(h['bodyPart'])} {h['max']}" for h in hp if h.get("max"))]
        loot = {}
        for it in mob.get("items") or []:
            loot[it["id"]] = max(loot.get(it["id"], 0), (it.get("attributes") or {}).get("prevalence") or 0)
        top = [iid for iid, _ in sorted(loot.items(), key=lambda kv: -kv[1]) if iid in d.items][:20]
        if top:
            body += ["", "## Butin possible (les plus fréquents)", "", "| | Objet | Fréquence |", "|---|---|---|"]
            body += [f"| {item_icon(w, d, iid, 32)} | {ilink(d, iid)} | {round(loot[iid], 1)} % |" for iid in top]
        gear = []
        for e in mob.get("equipment") or []:
            if e.get("item") in d.items and e["item"] not in gear:
                gear.append(e["item"])
        if gear:
            body += ["", "## Équipement qu'il peut porter", "", ", ".join(ilink(d, g) for g in gear[:30])]
        body += ["", f"Fiche détaillée : https://tarkov.dev/boss/{mob['normalizedName']}"]
        fm = frontmatter({"type": "boss", "image": image_link(w.img(mob.get("imagePortraitLink"), "boss", mob["normalizedName"] + "-portrait", 64)), "cartes": [link(d.t(m["name"])) for m, _ in lst],
                          "chance_max": max(round((b.get("spawnChance") or 0) * 100) for _, b in lst)})
        w.write(Path("Catalogue/Boss") / f"{safe(name)}.md", fm + "\n".join(body) + "\n")


def build_traders(w, d, gear_by_trader):
    for tid, tr in d.traders.items():
        name = d.trader_name(tid)
        if not tr.get("levels"):
            continue
        body = [f"# {name}", "", w.img(tr.get("imageLink"), "marchands", tr["normalizedName"], 160), ""]
        desc = d.t(f"{tid} Description")
        if desc and desc != f"{tid} Description":
            body += [f"> {desc}", ""]
        body += ["## Niveaux de fidélité", "", "| LL | Niveau PMC | Réputation | Dépenses |", "|---|---|---|---|"]
        body += [f"| {l['level']} | {l['requiredPlayerLevel']} | {l['requiredReputation']} | {rub(l['requiredCommerce'])} |" for l in tr["levels"]]
        gear = gear_by_trader.get(name, [])
        if gear:
            body += ["", "## Ce qu'il vend d'utile", ""]
            for ll in sorted({g[0] for g in gear}):
                body += [f"### LL{ll}", "", "| | Objet | Catégorie | Prix |", "|---|---|---|---|"]
                for _, cat, nm, price, icon, task in sorted([g for g in gear if g[0] == ll], key=lambda g: (g[1], g[3])):
                    body.append(f"| {icon} | {link(nm)}{' 🔒 ' + link(task) if task else ''} | {cat} | {price} |")
                body.append("")
        barters = [b for b in d.barters if b["trader"] == tid]
        if barters:
            body += ["## Trocs", "", "Objets à échanger contre d'autres objets (souvent moins cher que le prix en roubles).", ""]
            for ll in sorted({b["minTraderLevel"] for b in barters}):
                body += [f"### Trocs LL{ll}", "", "| | Tu obtiens | Contre | Débloqué par |", "|---|---|---|---|"]
                for b in sorted([b for b in barters if b["minTraderLevel"] == ll], key=lambda b: d.iname(b["offeredItem"]["item"])):
                    oid = b["offeredItem"]["item"]
                    req = ", ".join(f"{fmt_count(r['count'])}× {ilink(d, r['item'])}" for r in b["requiredItems"])
                    body.append(f"| {item_icon(w, d, oid, 32)} | {ilink(d, oid)} | {req} | {link(d.task_name(b['taskUnlock'])) if b.get('taskUnlock') else ''} |")
                body.append("")
        body += ["## Quêtes", "![[Quêtes.base#Liées à cette page]]", ""]
        w.write(Path("Catalogue/Marchands") / f"{safe(name)}.md", frontmatter({"type": "marchand", "image": image_link(w.img(tr.get("imageLink"), "marchands", tr["normalizedName"], 160))}) + "\n".join(body))


def build_gear(w, d):
    """Trader-buyable equipment and ammo (the base for the Stuffs section)."""
    by_trader = {}
    for iid, i in d.items.items():
        cat, base = gear_category(d, i)
        is_ammo = (i.get("properties") or {}).get("propertiesType") == "ItemPropertiesAmmo" and "ammo" in i["types"]
        if not cat and not is_ammo:
            continue
        offs = offers(d, iid)
        if not offs and not is_ammo:
            continue
        name = d.t(i["name"])
        p = i.get("properties") or {}
        bp = (base or {}).get("properties") or {}
        cash = [o for o in offs if not o["barter"]]
        best = cash[0] if cash else (offs[0] if offs else None)
        icon = item_icon(w, d, iid, 64)
        body = [f"# {name}", "", item_icon(w, d, iid, 256), ""]
        if is_ammo:
            pen = p.get("penetrationPower") or 0
            dmg = (p.get("damage") or 0) * (p.get("projectileCount") or 1)
            body += [f"**Pénétration** {pen} · **Dégâts** {dmg} · **Dégâts armure** {p.get('armorDamage')} % · "
                     f"**Frag** {round((p.get('fragmentationChance') or 0) * 100)} % · **Vitesse** {p.get('initialSpeed')} m/s", ""]
        stats = {}
        if cat in ("Armures", "Gilets pare-balles", "Casques"):
            stats["classe"] = bp.get("class") or p.get("class")
        if cat == "Armes":
            stats.update({"calibre": caliber(bp.get("caliber")), "ergonomie": p.get("ergonomics"), "recul": p.get("recoilVertical"),
                          "cadence": bp.get("fireRate")})
        if cat in ("Sacs à dos", "Gilets tactiques") or (cat == "Gilets pare-balles" and p.get("capacity")):
            stats["places"] = p.get("capacity") or bp.get("capacity")
        if stats:
            body += [" · ".join(f"**{k.capitalize()}** {v}" for k, v in stats.items() if v not in (None, "")), ""]
        body += ["## Où l'acheter", ""] + [f"- {offer_text(o)}" for o in offs] if offs else ["## Où l'acheter", "", "- Pas en vente chez les marchands (butin, marché ou craft)."]
        if cat == "Armes":
            ammo = [a for a in (bp.get("allowedAmmo") or []) if a in d.items and is_ammo_item(d.items[a])]
            ammo.sort(key=lambda a: -((d.items[a].get("properties") or {}).get("penetrationPower") or 0))
            if ammo:
                body += ["", "## Munitions compatibles", "", "Classées de la plus perforante à la moins perforante.", "",
                         "| | Munition | Pén. | Dégâts | Où l'acheter |", "|---|---|---|---|---|"]
                for a in ammo[:20]:
                    ap = d.items[a].get("properties") or {}
                    ao = [o for o in offers(d, a) if not o["barter"]]
                    body.append(f"| {item_icon(w, d, a, 32)} | {ilink(d, a)} | {ap.get('penetrationPower')} | "
                                f"{(ap.get('damage') or 0) * (ap.get('projectileCount') or 1)} | "
                                f"{(ao[0]['trader'] + ' LL' + str(ao[0]['ll']) + ' — ' + rub(ao[0]['price'])) if ao else 'butin / craft'} |")
        crafted = [c for c in d.crafts if c.get("productItem", {}).get("item") == iid]
        if crafted:
            body += ["", "## Fabrication (planque)", ""] + [f"- {craft_text(d, c)}" for c in crafted]
        flea = i.get("avg24hPrice")
        body += ["", f"**Marché aux puces** : {rub(flea)} (moyenne 24 h){' · niveau ' + str(i['minLevelForFlea']) + ' requis' if i.get('minLevelForFlea') else ''}",
                 "", f"[tarkov.dev]({i.get('link')}) · [wiki]({i.get('wikiLink')})", ""]
        props = {"aliases": item_alias(d, iid), "type": "munition" if is_ammo else "équipement", "categorie": "Munitions" if is_ammo else cat,
                 "image": image_link(icon), "prix": best["price"] if best else None, "marchand": link(best["trader"]) if best else None,
                 "niveau_marchand": best["ll"] if best else None, "quete_requise": link(best["task"]) if best and best["task"] else None,
                 "troc": bool(best and best["barter"]), "prix_flea": flea or None, **stats}
        if is_ammo:
            pen = p.get("penetrationPower") or 0
            props.update({"calibre": caliber(p.get("caliber")), "penetration": pen, "perce_classe": armor_class(pen),
                          "degats": (p.get("damage") or 0) * (p.get("projectileCount") or 1), "degats_armure": p.get("armorDamage"),
                          "frag_pct": round((p.get("fragmentationChance") or 0) * 100), "vitesse": p.get("initialSpeed"),
                          "tracante": bool(p.get("tracer"))})
        folder = "Catalogue/Munitions" if is_ammo else f"Catalogue/Équipement/{cat}"
        note = w.write(Path(folder) / f"{safe(name)}.md", frontmatter(props) + "\n".join(body), uid=iid)
        for o in cash[:1]:
            by_trader.setdefault(o["trader"], []).append((o["ll"], "Munitions" if is_ammo else cat, note, rub(o["price"]), icon, o["task"]))
    return by_trader


def build_tasks(w, d):
    all_tasks = dict(d.tasks)
    for k, t in d.pve_tasks.items():
        all_tasks.setdefault(k, t)
    eff = effective_levels(d, all_tasks)
    unlocks = {}
    progress = quest_progress()
    for tid, t in all_tasks.items():
        for r in t.get("taskRequirements") or []:
            unlocks.setdefault(r.get("task"), []).append(tid)
    for tid, t in all_tasks.items():
        name = d.task_name(tid)
        mode = "PvP + PvE" if tid in d.tasks and tid in d.pve_tasks else ("PvP" if tid in d.tasks else "PvE")
        objs = []
        for o in t.get("objectives") or []:
            desc = d.t(o.get("description") or "")
            items = o.get("items") or ([o["questItem"]] if o.get("questItem") else [])
            extra = ""
            if items:
                ids = [x if isinstance(x, str) else x.get("id") for x in items]
                extra = " — " + f"{o.get('count') or 1}× " + ", ".join(f"{item_icon(w, d, i, 32)} {ilink(d, i)}" for i in ids[:3])
                if o.get("foundInRaid"):
                    extra += " **(FIR)**"
            objs.append(f"- [ ] {'*(optionnel)* ' if o.get('optional') else ''}{desc}{extra}")
        fr = t.get("finishRewards") or {}
        rewards = []
        for it in fr.get("items") or []:
            rewards.append(f"{rub(it['count'])}" if it["item"] == "5449016a4bdc2d6f028b456f" else f"{fmt_count(it['count'])}× {ilink(d, it['item'])}")
        for ou in fr.get("offerUnlock") or []:
            rewards.append(f"déblocage achat {ilink(d, ou['item'])} ({d.trader_name(ou['trader'])} LL{ou['level']})")
        for c in fr.get("craftUnlock") or []:
            cid = c if isinstance(c, str) else c.get("id")
            craft = next((x for x in d.crafts if x.get("id") == cid), None)
            if craft:
                rewards.append("déblocage fabrication : " + craft_text(d, craft))
        for ts in fr.get("traderStanding") or []:
            if ts.get("standing"):
                rewards.append(f"réputation {d.trader_name(ts.get('trader'))} {'+' if ts['standing'] > 0 else ''}{ts['standing']}")
        for tu in fr.get("traderUnlock") or []:
            rewards.append(f"**débloque le marchand {d.trader_name(tu if isinstance(tu, str) else tu.get('id'))}**")
        maps = task_maps(d, t)
        trader = d.trader_name(t["trader"]) if t.get("trader") else None
        body = [f"# {name}", ""]
        if t.get("taskImageLink"):
            body += [w.img(t["taskImageLink"], "quetes", tid, 420), ""]
        game_name = d.fr.get(t["name"]) or d.en.get(t["name"]) or name  # what the game client displays
        if game_name != name:
            body += [f"**Nom en jeu** : *{game_name}*", ""]
        lvl_txt = f"{t.get('minPlayerLevel') or 1} (conseillé {eff[tid]})" if gated(t) else "non renseigné dans les données"
        body += [f"**Marchand** {link(trader) if trader else '?'} · **Niveau** {lvl_txt} · "
                 f"**XP** {t.get('experience') or 0} · **Mode** {mode}"
                 + (" · ⭐ Kappa" if t.get("kappaRequired") else "") + (" · 💡 Lightkeeper" if t.get("lightkeeperRequired") else ""), ""]
        gates = [f"{d.trader_name(r['trader'])} LL{r.get('value') or r.get('level')}" for r in t.get("traderRequirements") or []
                 if r.get("requirementType") == "level" and r.get("trader")]
        if gates:
            n = (t.get("tier") or [0, 0])[1]
            body += ["**Fidélité requise** : " + ", ".join(gates) + (f" et {n} quête{'s' if n > 1 else ''} de ce niveau terminée{'s' if n > 1 else ''}" if n else ""), ""]
        pre = [link(d.task_name(r["task"])) for r in t.get("taskRequirements") or [] if r.get("task")]
        if pre:
            body += ["**Avant** : " + ", ".join(pre), ""]
        nxt = [link(d.task_name(x)) for x in unlocks.get(tid, [])]
        if nxt:
            body += ["**Débloque** : " + ", ".join(nxt), ""]
        body += ["## Objectifs", "", *(objs or ["- (voir wiki)"]), ""]
        steps = [(d.t(o.get("description") or ""), explain_objective(d, t, o)) for o in t.get("objectives") or []]
        steps = [(a, b) for a, b in steps if b]
        if steps:
            body += ["## Comment faire", ""]
            body += [f"{n}. {b}" for n, (_, b) in enumerate(steps, 1)]
            body.append("")
        keys = quest_keys(d, t)
        if keys:
            body += ["**Clés nécessaires** : " + ", ".join(f"{item_icon(w, d, k, 32)} {ilink(d, k)} ({rub(d.items[k].get('avg24hPrice'))})" for k in keys), ""]
        tips = quest_tips(d, t)
        if tips:
            body += ["> [!tip] Conseils", *[f"> - {x}" for x in tips], ""]
        map_ids = set()
        for o in t.get("objectives") or []:
            map_ids |= {z.get("map") for z in o.get("zones") or [] if z.get("position")}
            map_ids |= {pl.get("map") for pl in o.get("possibleLocations") or [] if pl.get("positions")}
        for mid in sorted(x for x in map_ids if x in d.map_by_id):
            mkey = d.map_by_id[mid]["normalizedName"]
            if (MAPS_DIR / f"{mkey}.markers.json").exists() and mkey not in SKIP_MAPS:
                body += [f"### Où sur {d.t(d.map_by_id[mid]['name'])}", "", f"```tarkov-carte\n{mkey}\nquete={name}\n```", ""]
        if rewards:
            body += ["## Récompenses", "", *[f"- {r}" for r in rewards], ""]
        body += [f"Points sur la carte : https://tarkov.dev/task/{t.get('normalizedName')} · [wiki]({t.get('wikiLink')})", ""]
        fm = frontmatter({
            "aliases": [game_name] if game_name != name else None,
            "type": "quête", "marchand": link(trader) if trader else None, "cartes": [link(x) for x in maps],
            "niveau_min": t.get("minPlayerLevel") or 1, "niveau_conseille": eff[tid] if gated(t) else None,
            "tranche": bracket(eff[tid]) if gated(t) else "non renseignée",
            "xp": t.get("experience") or 0, "kappa": bool(t.get("kappaRequired")), "lightkeeper": bool(t.get("lightkeeperRequired")),
            "mode": mode, "prerequis": pre, "debloque": nxt, "wiki": t.get("wikiLink"),
            **{f"statut_{m}": v.get(tid) for m, v in progress.items()}})
        w.write(Path("Catalogue/Quêtes") / f"{safe(name)}.md", fm + "\n".join(body))
    return all_tasks, eff


def build_roadmap(w, d, all_tasks, eff):
    body = ["# Roadmap des quêtes", "",
            "Ordre conseillé calculé depuis les données du jeu : chaque quête est placée au niveau où elle devient faisable "
            "(son niveau minimum, la fidélité marchand demandée et toutes les quêtes qui la précèdent). Dans une tranche, fais "
            "d'abord les quêtes ⭐ Kappa et celles qui **débloquent** beaucoup de suites. Regroupe-les par carte pour gagner du temps.", "",
            "Légende : ⭐ Kappa · 💡 Lightkeeper · 🔓 débloque N quêtes · (PvP) / (PvE) = un seul mode", "",
            "Voir aussi [[Progression XP (PvP & PvE)]] et [[Roadmap Kappa & Lightkeeper]].", ""]
    unlocks = {}
    for tid, t in all_tasks.items():
        for r in t.get("taskRequirements") or []:
            unlocks[r.get("task")] = unlocks.get(r.get("task"), 0) + 1
    for lo, hi in BRACKETS:
        ids = [k for k in all_tasks if lo <= eff[k] <= hi and gated(all_tasks[k])]
        if not ids:
            continue
        body += [f"## Niveaux {bracket(lo)}", ""]
        order = {n: i for i, n in enumerate(["Prapor", "La Toubib", "Skier", "Peacekeeper", "Le Mécano", "Ragman", "Jaeger", "Fence"])}
        for k in sorted(ids, key=lambda k: (eff[k], order.get(d.trader_name(all_tasks[k].get("trader")), 99), -unlocks.get(k, 0))):
            t = all_tasks[k]
            mode = "" if (k in d.tasks and k in d.pve_tasks) else (" (PvP)" if k in d.tasks else " (PvE)")
            maps = ", ".join(task_maps(d, t)) or "toutes cartes"
            flags = ("⭐" if t.get("kappaRequired") else "") + ("💡" if t.get("lightkeeperRequired") else "")
            body.append(f"- [ ] niv {eff[k]} · {link(d.task_name(k))}{mode} {flags} — {d.trader_name(t.get('trader'))} · {maps} · "
                        f"{t.get('experience') or 0} XP" + (f" · 🔓{unlocks[k]}" if unlocks.get(k) else ""))
        body.append("")
    free = [k for k in all_tasks if not gated(all_tasks[k])]
    body += ["## Sans condition renseignée", "",
             f"{len(free)} quêtes n'ont ni niveau, ni fidélité, ni quête préalable dans les données 1.x (elles se débloquent souvent "
             "par dialogue ou par l'histoire). Le marchand les propose quand elles deviennent disponibles : traite-les dans l'ordre "
             "où elles apparaissent en jeu. Classées par marchand, en commençant par celles qui ouvrent le plus de suites.", ""]
    for tr in sorted({d.trader_name(all_tasks[k].get("trader")) for k in free}):
        ks = sorted([k for k in free if d.trader_name(all_tasks[k].get("trader")) == tr], key=lambda k: (-unlocks.get(k, 0), d.task_name(k)))
        body += [f"### {tr}", ""]
        for k in ks:
            t = all_tasks[k]
            mode = "" if (k in d.tasks and k in d.pve_tasks) else (" (PvP)" if k in d.tasks else " (PvE)")
            flags = ("⭐" if t.get("kappaRequired") else "") + ("💡" if t.get("lightkeeperRequired") else "")
            body.append(f"- [ ] {link(d.task_name(k))}{mode} {flags} — {', '.join(task_maps(d, t)) or 'toutes cartes'} · "
                        f"{t.get('experience') or 0} XP" + (f" · 🔓{unlocks[k]}" if unlocks.get(k) else ""))
        body.append("")
    body += ["> Les cases se cochent ici mais seront réinitialisées à la prochaine actualisation : pour suivre ta progression "
             "durablement, copie cette note dans `Mon profil/` ou utilise Tarkov Tracker.", ""]
    w.write(Path("Catalogue") / "Roadmap des quêtes.md", frontmatter({"type": "guide"}) + "\n".join(body))


def build_xp(w, d, all_tasks, eff):
    lv = d.levels
    body = ["# Niveaux & XP", "", "Table officielle des niveaux (XP totale pour atteindre le niveau).", "",
            "| Niveau | XP totale | XP pour ce niveau | Badge |", "|---|---|---|---|"]
    for a, b in zip([{"exp": 0}] + lv, lv):
        body.append(f"| {b['level']} | {b['exp']:,} | {b['exp'] - a['exp']:,} | {w.img(b.get('levelBadgeImageLink'), 'niveaux', None, 32)} |".replace(",", " "))
    body += ["", "## Quêtes qui rapportent le plus d'XP, par tranche", "",
             "XP identique en PvP et en PvE (vérifié sur les données). Les quêtes notées (PvP)/(PvE) n'existent que dans un mode.", ""]
    for lo, hi in BRACKETS:
        ids = sorted([k for k in all_tasks if lo <= eff[k] <= hi and gated(all_tasks[k])], key=lambda k: -(all_tasks[k].get("experience") or 0))[:12]
        if not ids:
            continue
        body += [f"### Niveaux {bracket(lo)}", "", "| Quête | XP | Marchand | Cartes |", "|---|---|---|---|"]
        for k in ids:
            t = all_tasks[k]
            mode = "" if (k in d.tasks and k in d.pve_tasks) else (" (PvP)" if k in d.tasks else " (PvE)")
            body.append(f"| {link(d.task_name(k))}{mode} | {t.get('experience') or 0} | {d.trader_name(t.get('trader'))} | "
                        f"{', '.join(task_maps(d, t)) or '—'} |")
        body.append("")
    w.write(Path("Catalogue") / "Niveaux & XP.md", frontmatter({"type": "guide"}) + "\n".join(body))


def build_hideout(w, d):
    for sid, s in d.hideout.items():
        name = d.t(s["name"])
        body = [f"# {name}", "", w.img(s.get("imageLink"), "planque", s.get("normalizedName") or sid, 160)]
        for lv in s["levels"]:
            reqs = [f"{item_icon(w, d, r['item'], 32)} {rub(r['count']) if r['item'] == '5449016a4bdc2d6f028b456f' else str(r['count']) + '× ' + ilink(d, r['item'])}"
                    + (" **(FIR)**" if (r.get("attributes") or {}).get("foundInRaid") else "") for r in lv.get("itemRequirements") or []]
            reqs += [f"{d.t(d.hideout.get(x['station'], {}).get('name', x['station']))} niv. {x['level']}" for x in lv.get("stationLevelRequirements") or []]
            reqs += [f"{d.trader_name(x['trader'])} LL{x.get('value') or x.get('level')}" for x in lv.get("traderRequirements") or [] if x.get("trader")]
            hours = round((lv.get("constructionTime") or 0) / 3600, 1)
            body += ["", f"## Niveau {lv['level']} ({hours} h)", ""]
            desc = d.t(lv.get("description") or "")
            if desc and desc != lv.get("description"):
                body += [f"> {desc}", ""]
            body += ["**Pour construire** :", *[f"- {r}" for r in reqs or ["rien"]]]
            bonuses = [f"{d.t(b.get('name') or b.get('type') or '')}" + (f" : {b['value']}" if b.get("value") not in (None, 0) else "")
                       for b in lv.get("bonuses") or []]
            if bonuses:
                body += ["", "**Bonus** :", *[f"- {b}" for b in bonuses]]
            crafts = [c for c in d.crafts if c.get("station") == sid and c.get("level") == lv["level"]]
            if crafts:
                body += ["", "**Fabrications débloquées** :", *[f"- {craft_text(d, c)}" for c in crafts]]
        w.write(Path("Catalogue/Planque") / f"{safe(name)}.md", frontmatter({"type": "planque"}) + "\n".join(body) + "\n")


def build_keep(w, d, all_tasks):
    need = {}
    for tid, t in all_tasks.items():
        for o in t.get("objectives") or []:
            if o.get("type") not in ("giveItem", "plantItem"):
                continue
            for it in o.get("items") or []:
                iid = it if isinstance(it, str) else it.get("id")
                e = need.setdefault(iid, {"quests": [], "hideout": []})
                e["quests"].append((d.task_name(tid), o.get("count") or 1, bool(o.get("foundInRaid")), bool(t.get("kappaRequired"))))
    for s in d.hideout.values():
        for lv in s["levels"]:
            for r in lv.get("itemRequirements") or []:
                if r["item"] == "5449016a4bdc2d6f028b456f":
                    continue
                need.setdefault(r["item"], {"quests": [], "hideout": []})["hideout"].append((f"{d.t(s['name'])} niv. {lv['level']}", r["count"]))
    for iid, e in need.items():
        i = d.items.get(iid)
        if not i or iid in ("5696686a4bdc2da3298b456a", "569668774bdc2da2298b4568"):  # dollars, euros
            continue
        name = d.t(i["name"])
        best = max(i.get("sellToTrader") or [{"trader": "", "priceRUB": 0}], key=lambda s: s["priceRUB"] or 0)
        body = [f"# {name}", "", item_icon(w, d, iid, 128), "", "## Quêtes"]
        body += [f"- {link(t)} : {c}×{' **(FIR)**' if f else ''}{' ⭐' if k else ''}" for t, c, f, k in e["quests"]] or ["- aucune"]
        body += ["", "## Planque"] + ([f"- {s} : {c}×" for s, c in e["hideout"]] or ["- aucune"])
        body += ["", f"[tarkov.dev]({i.get('link')}) · [wiki]({i.get('wikiLink')})", ""]
        fm = frontmatter({
            "aliases": item_alias(d, iid), "type": "objet", "image": image_link(item_icon(w, d, iid, 48)), "pour_quetes": sum(c for _, c, _, _ in e["quests"]),
            "fir": any(f for _, _, f, _ in e["quests"]), "kappa": any(k for *_, k in e["quests"]),
            "pour_planque": sum(c for _, c in e["hideout"]), "prix_flea": i.get("avg24hPrice") or None,
            "meilleure_vente": d.trader_name(best["trader"]) if best["trader"] else None, "prix_vente": best["priceRUB"] or None})
        w.write(Path("Catalogue/Objets à garder") / f"{safe(name)}.md", fm + "\n".join(body), uid=iid)


def build_stuffs(w, d):
    """Kits from _outils/stuffs.json (English names, resolved against current data so prices and traders stay live)."""
    if not SPEC_STUFFS.exists():
        return
    spec = json.loads(SPEC_STUFFS.read_text(encoding="utf-8"))
    ll_level = {d.trader_name(tid): {l["level"]: l["requiredPlayerLevel"] for l in tr.get("levels") or []} for tid, tr in d.traders.items()}
    missing = []
    index_rows = []
    w.stuffs = []  # same kits for the app (db.json)
    for kit in spec["kits"]:
        rows, total, need_lvl = [], 0, 1
        app_items = []
        for role, en_name in kit["items"]:
            iid = d.by_en.get(en_name.lower())
            if not iid:
                missing.append(en_name)
                rows.append(f"| | {role} | {en_name} *(introuvable dans les données)* | | |")
                continue
            offs = offers(d, iid)
            cash = [o for o in offs if not o["barter"]]
            best = cash[0] if cash else (offs[0] if offs else None)
            price = best["price"] if best else (d.items[iid].get("avg24hPrice") or 0)
            qty = 60 if "ammo" in d.items[iid]["types"] and (d.items[iid].get("properties") or {}).get("propertiesType") == "ItemPropertiesAmmo" else 1
            total += price * qty
            where = offer_text(best) if best else "butin / marché"
            if best:
                need_lvl = max(need_lvl, ll_level.get(best["trader"], {}).get(best["ll"], 1))
            rows.append(f"| {item_icon(w, d, iid, 64)} | {role} | {link(d.iname(iid))}{' ×' + str(qty) if qty > 1 else ''} | {where} | {rub(price * qty)} |")
            app_items.append([role, iid, qty, where, round(price * qty)])
        body = [f"# {kit['titre']}", "", f"**Tranche** {kit['tranche']} · **Situation** {kit['situation']} · **Coût marchands** ≈ {rub(total)}"
                f" · **Niveau PMC requis pour tout acheter** ≈ {need_lvl}", "",
                f"> {kit['idee']}", "", "| | Rôle | Objet | Où l'acheter | Prix |", "|---|---|---|---|---|", *rows, ""]
        w.stuffs.append({"titre": kit["titre"], "tranche": kit["tranche"], "situation": kit["situation"], "idee": kit.get("idee"),
                         "cout": round(total), "niveau": need_lvl, "items": app_items, "conseils": kit.get("conseils") or []})
        if kit.get("conseils"):
            body += ["## Conseils", "", *[f"- {c}" for c in kit["conseils"]], ""]
        if kit.get("alternatives"):
            body += ["## Si tu n'as pas…", "", *[f"- {c}" for c in kit["alternatives"]], ""]
        body += ["Prix et marchands recalculés à chaque actualisation de la base. Munitions comptées pour 60 balles.", ""]
        first = d.by_en.get(kit["items"][0][1].lower())
        fm = frontmatter({"type": "stuff", "tranche": kit["tranche"], "situation": kit["situation"], "cout": round(total),
                          "niveau_pmc": need_lvl, "image": image_link(item_icon(w, d, first, 64)) if first else None})
        w.write(Path("Stuffs") / f"{safe(kit['titre'])}.md", fm + "\n".join(body))
    if missing:
        print("  stuffs : noms introuvables →", ", ".join(sorted(set(missing))))


def craft_text(d, c):
    req = ", ".join(f"{fmt_count(r['count'])}× {ilink(d, r['item'])}" + (" (outil)" if (r.get("attributes") or {}).get("tool") else "")
                    for r in c.get("requiredItems") or [])
    prod = c.get("productItem") or {}
    station = d.t((d.hideout.get(c.get("station")) or {}).get("name") or "")
    hours = round((c.get("duration") or 0) / 3600, 1)
    return f"{fmt_count(prod.get('count') or 1)}× {ilink(d, prod.get('item'))} ← {req} · {station} niv. {c.get('level')} · {hours} h"


BODY_PARTS = {"Head": "à la tête", "Chest": "au thorax", "Stomach": "au ventre", "LeftArm": "au bras gauche",
              "RightArm": "au bras droit", "LeftLeg": "à la jambe gauche", "RightLeg": "à la jambe droite"}
TARGETS = {"Any": "cibles (scavs, PMC ou boss)", "Savage": "scavs", "AnyPmc": "PMC (USEC ou BEAR)", "Usec": "PMC USEC",
           "Bear": "PMC BEAR", "Marksman": "scavs snipers", "assaultGroup": "scavs d'assaut", "PmcBot": "raiders",
           "ExUsec": "renégats (Rogues)", "exUsecFree": "renégats (Rogues)"}
EXIT_STATUS = {"Survived": "vivant", "Runner": "en « run-through »", "ExpBonusRunner": "en « run-through »",
               "ExpBonusSurvived": "vivant", "Transit": "par un transit", "Killed": "mort", "MissingInAction": "porté disparu"}


def map_names(d, ids):
    return ", ".join(sorted({d.t(d.map_by_id[m]["name"]) for m in ids or [] if m in d.map_by_id
                             and d.map_by_id[m]["normalizedName"] not in SKIP_MAPS}))


def explain_objective(d, t, o):
    """Plain-French 'how to' for one objective, built only from the structured data."""
    ty, n = o.get("type"), fmt_count(o.get("count") or 1)
    where = map_names(d, o.get("maps"))
    on = f" sur **{where}**" if where else " sur n'importe quelle carte"
    items = [x if isinstance(x, str) else x.get("id") for x in o.get("items") or []]
    names = lambda ids: ", ".join(ilink(d, i) for i in ids[:4]) + (f" (ou {len(ids) - 4} autres équivalents)" if len(ids) > 4 else "")
    if ty == "visit":
        return f"Va à l'endroit décrit{on}. Il suffit d'entrer dans la zone : la carte ci-dessous la montre en orange."
    if ty == "shoot":
        tg = ", ".join(dict.fromkeys(TARGETS.get(x, d.t(x)) for x in o.get("targetNames") or ["Any"]))
        verb = "Touche" if o.get("shotType") == "hit" else "Élimine"
        s = f"{verb} {n} {tg}{on}"
        parts = [BODY_PARTS.get(b.rsplit("/", 1)[-1], b.rsplit("/", 1)[-1]) for b in o.get("bodyParts") or []]
        if parts:
            s += " en visant " + " ou ".join(parts)
        dist = o.get("distance") or {}
        if dist.get("value"):
            s += f", à {'plus' if '>' in dist.get('compareMethod', '>') else 'moins'} de {dist['value']} m"
        if o.get("usingWeapon"):
            s += f", avec : {names(o['usingWeapon'])}"
        if o.get("usingWeaponMods"):
            mods = [m for grp in o["usingWeaponMods"] for m in (grp if isinstance(grp, list) else [grp])]
            s += f" équipée de : {names(mods)}"
        if o.get("wearing"):
            wear = [m for grp in o["wearing"] for m in (grp if isinstance(grp, list) else [grp])]
            s += f", en portant : {names(wear)}"
        if o.get("notWearing"):
            s += f", sans porter : {names(o['notWearing'])}"
        if o.get("timeFromHour") is not None and o.get("timeFromHour") != o.get("timeUntilHour"):  # 0–0 means "any time"
            s += f", entre {o['timeFromHour']} h et {o['timeUntilHour']} h (heure du raid)"
        if o.get("zoneNames"):
            s += " dans la zone indiquée"
        return s + ". Les éliminations se cumulent sur plusieurs raids, sauf mention contraire."
    if ty in ("giveItem", "findItem"):
        fir = o.get("foundInRaid")
        if ty == "findItem":
            return f"Trouve {n}× {names(items)}" + (" **en raid** (FIR)" if fir else "") + ". L'objectif se valide quand l'objet est dans ton inventaire en fin de raid."
        return (f"Remets {n}× {names(items)} au marchand." + (" Ils doivent être **trouvés en raid** (FIR) : ceux du marché ne comptent pas."
                if fir else " Pas besoin qu'ils soient FIR : tu peux les acheter."))
    if ty == "findQuestItem":
        qi = d.iname(o.get("questItem"))
        return (f"Récupère l'objet de quête **{qi}**{on}. Ses emplacements possibles sont en orange sur la carte. "
                "Il est perdu si tu meurs : extrais avec, il ne prend pas de place dans le conteneur sécurisé.")
    if ty == "giveQuestItem":
        return f"Une fois extrait avec **{d.iname(o.get('questItem'))}**, remets-le au marchand."
    if ty in ("plantItem", "plantQuestItem"):
        what = names(items) if items else f"**{d.iname(o.get('questItem'))}**"
        return f"Dépose {n}× {what} à l'endroit indiqué{on} (touche d'interaction, quelques secondes immobile). Le point est sur la carte."
    if ty == "mark":
        return (f"Marque l'endroit indiqué{on} avec {ilink(d, o.get('markerItem'))} (balise posée par interaction). "
                "Survis ensuite au raid pour valider.")
    if ty == "extract":
        st = " ou ".join(sorted({EXIT_STATUS.get(x, x) for x in o.get("exitStatus") or []}))
        ex = f" par l'extraction **{d.t(o['exitName'])}**" if o.get("exitName") else ""
        return f"Sors{on}{ex}" + (f" ({st})" if st else "") + (f", {n} fois" if n != 1 else "") + "."
    if ty == "experience":
        he = o.get("healthEffect") or {}
        eff = ", ".join(d.t(e) for e in he.get("effects") or o.get("effects") or [])
        tm = (he.get("time") or {}).get("value")
        return f"Reste sous l'effet **{eff}**" + (f" pendant {tm} s" if tm else "") + f"{on}."
    if ty == "skill":
        return f"Monte la compétence **{d.t(o.get('skill') or '')}** au niveau {o.get('level')} (voir [[Compétences]])."
    if ty == "traderLevel":
        return f"Atteins la fidélité **LL{o.get('level')}** chez {link(d.trader_name(o.get('trader')))}."
    if ty == "traderStanding":
        return f"Monte ta réputation chez {link(d.trader_name(o.get('trader')))} à {o.get('compareMethod', '>=')} {o.get('value')}."
    if ty == "buildWeapon":
        attrs = []
        for k, v in (o.get("buildAttributes") or {}).items():
            if isinstance(v, dict) and v.get("value"):
                attrs.append(f"{k} {v.get('compareMethod', '>=')} {v['value']}")
        return (f"Modifie {ilink(d, o.get('item'))} dans l'atelier d'armes" + (f" : {', '.join(attrs)}" if attrs else "") +
                ". Achète les pièces chez le Mécano, Skier ou Peacekeeper, puis remets l'arme montée.")
    if ty == "useItem":
        return f"Utilise {names(o.get('useAny') or [])}{on}, à l'endroit indiqué si la carte en montre un."
    if ty == "sellItem":
        return f"Vends {n} objets de la catégorie demandée au marchand ({names(items)})."
    if ty == "taskStatus":
        return f"Termine d'abord la quête {link(d.task_name(o.get('task')))}."
    if ty == "dialogue":
        return "Parle au marchand indiqué (onglet Marchands, dialogue de la quête)."
    if ty == "playerLevel":
        return f"Atteins le niveau PMC {o.get('playerLevel') or o.get('count')}."
    return ""


def quest_tips(d, t):
    tips, objs = [], t.get("objectives") or []
    targets = {x for o in objs if o.get("type") == "shoot" for x in o.get("targetNames") or []}
    if targets & {"AnyPmc", "Usec", "Bear"}:
        tips.append("Objectif PvP : en PvE, les PMC sont des bots, souvent plus faciles à trouver près des points chauds.")
    if any(o.get("foundInRaid") for o in objs):
        tips.append("Objets **FIR** demandés : garde ceux que tu trouves (voir [[Objets à garder.base|Objets à garder]]).")
    if any(o.get("type") in ("findQuestItem", "extract", "mark", "plantItem", "plantQuestItem") for o in objs):
        tips.append("L'objectif ne compte qu'en extrayant vivant : prends un stuff économique et repère tes extractions ✅ avant.")
    weapons = {(w_ if isinstance(w_, str) else w_.get("id")) for o in objs for w_ in o.get("usingWeapon") or []}
    if weapons:
        # cheapest trader-sold option (the gun itself or one of its ready-made presets)
        cands = []
        for wid in weapons:
            presets = [p_ for p_ in (((d.items.get(wid) or {}).get("properties") or {}).get("presets") or [])]
            for cid in [wid] + [p_ if isinstance(p_, str) else p_.get("id") for p_ in presets]:
                cash = [o for o in offers(d, cid) if not o["barter"]]
                if cash:
                    cands.append((cash[0]["price"], cid, cash[0]))
        if cands:
            _, cid, off = min(cands, key=lambda c: c[0])
            tips.append(f"Arme imposée, option la moins chère chez un marchand : {ilink(d, cid)} — {offer_text(off)}.")
        else:
            tips.append("Arme imposée : aucune n'est vendue par les marchands, cherche-la en raid ou au marché.")
    if any(o.get("timeFromHour") is not None and o.get("timeFromHour") != o.get("timeUntilHour") for o in objs):
        tips.append("Contrainte horaire : choisis l'heure de raid adaptée au lancement (jour ou nuit).")
    if any((o.get("distance") or {}).get("value", 0) >= 40 for o in objs):
        tips.append("Tir à distance : un fusil avec lunette aide, voir [[Niv 30-40 · Sniper (M700)]].")
    if any(o.get("bodyParts") and any("Head" in b for b in o["bodyParts"]) for o in objs):
        tips.append("Tirs à la tête : munitions rapides et à fort pouvoir perforant, vise les scavs sans casque.")
    marker = {o.get("markerItem") for o in objs if o.get("markerItem")}
    for mk in marker:
        offs = [o for o in offers(d, mk) if not o["barter"]]
        if offs:
            tips.append(f"Balise : {ilink(d, mk)} — {offer_text(offs[0])}.")
    return tips


def quest_keys(d, t):
    keys = {k for nk in t.get("neededKeys") or [] for k in nk.get("keys") or []}
    for o in t.get("objectives") or []:
        for grp in o.get("requiredKeys") or []:
            keys |= set(grp if isinstance(grp, list) else [grp])
    return sorted(k for k in keys if k in d.items)  # a set's order changes every run: notes would churn in git


def build_keys(w, d, all_tasks):
    locks, quests = {}, {}
    for m in d.maps.values():
        if m["normalizedName"] in SKIP_MAPS:
            continue
        for lk in m.get("locks") or []:
            if lk.get("key"):
                locks.setdefault(lk["key"], {}).setdefault(d.t(m["name"]), []).append(lk)
    for tid, t in all_tasks.items():
        for k in quest_keys(d, t):
            quests.setdefault(k, set()).add(d.task_name(tid))
    for iid, i in d.items.items():
        if not is_key_item(i):
            continue
        name = d.t(i["name"])
        offs = offers(d, iid)
        uses = (i.get("properties") or {}).get("uses")
        body = [f"# {name}", "", item_icon(w, d, iid, 128), "",
                f"**Utilisations** {uses or '∞'} · **Prix marché** {rub(i.get('avg24hPrice'))}"
                + (f" · **Niveau marché** {i['minLevelForFlea']}" if i.get("minLevelForFlea") else ""), ""]
        if locks.get(iid):
            body += ["## Ce qu'elle ouvre", ""]
            for mname, lst in sorted(locks[iid].items()):
                power = " (courant requis)" if any(x.get("needsPower") for x in lst) else ""
                body.append(f"- {link(mname)} : {len(lst)} serrure(s){power} — calque 🔑 « Clés » de la carte interactive")
            body.append("")
        if quests.get(iid):
            body += ["## Quêtes qui la demandent", "", *[f"- {link(q)}" for q in sorted(quests[iid])], ""]
        body += ["## Où l'obtenir", ""] + ([f"- {offer_text(o)}" for o in offs] or ["- Butin (bureaux, vestes, scavs) ou marché aux puces."])
        body += ["", f"[tarkov.dev]({i.get('link')}) · [wiki]({i.get('wikiLink')}) (emplacements où la trouver)", ""]
        fm = frontmatter({"aliases": item_alias(d, iid), "type": "clé", "image": image_link(item_icon(w, d, iid, 48)), "cartes": [link(x) for x in sorted(locks.get(iid, {}))],
                          "serrures": sum(len(v) for v in locks.get(iid, {}).values()), "quetes": len(quests.get(iid, [])),
                          "utilisations": uses, "prix_flea": i.get("avg24hPrice") or None})
        w.write(Path("Catalogue/Clés") / f"{safe(name)}.md", fm + "\n".join(body), uid=iid)


def build_reference(w, d):
    ach = sorted(d.achievements.values(), key=lambda a: -(a.get("playersCompletedPercent") or 0))
    if ach:
        body = ["# Succès", "", f"{len(ach)} succès du jeu, du plus courant au plus rare (% de joueurs qui l'ont).", "",
                "| | Succès | Comment l'obtenir | Rareté | Joueurs |", "|---|---|---|---|---|"]
        rar = {"common": "commun", "rare": "rare", "legendary": "légendaire"}
        for a in ach:
            desc = d.t(a.get("description") or "")
            body.append(f"| {w.img(a.get('imageLink'), 'succes', a.get('normalizedName') or a['id'], 40)} | **{d.t(a.get('name') or '')}**"
                        f"{' *(caché)*' if a.get('hidden') else ''} | {desc.replace('|', '/')} | {rar.get(a.get('normalizedRarity'), a.get('normalizedRarity') or '')} | "
                        f"{a.get('playersCompletedPercent') or 0} % |")
        w.write(Path("Catalogue") / "Succès.md", frontmatter({"type": "guide"}) + "\n".join(body) + "\n")
    if d.skills:
        body = ["# Compétences", "", "Les compétences montent en jouant (courir, viser, soigner…). Détail des effets sur le wiki.", "",
                "| | Compétence | Wiki |", "|---|---|---|"]
        for s in d.skills:
            body.append(f"| {w.img(s.get('imageLink'), 'competences', s['id'], 32)} | {d.t(s.get('name') or s['id'])} | [wiki]({s.get('wikiLink')}) |")
        if d.mastering:
            body += ["", "## Maîtrise des armes", "", "La maîtrise accélère le rechargement et le maniement d'une famille d'armes.", ""]
            for g in d.mastering:
                body.append(f"- **{g['id']}** : " + ", ".join(d.iname(x) for x in (g.get("weapons") or [])[:8] if x in d.items))
        w.write(Path("Catalogue") / "Compétences.md", frontmatter({"type": "guide"}) + "\n".join(body) + "\n")
    if d.prestige:
        body = ["# Prestige", "", "Le prestige remet ta progression à zéro contre des récompenses permanentes.", ""]
        for p in sorted(d.prestige, key=lambda p: p.get("prestigeLevel") or 0):
            body += [f"## Prestige {p.get('prestigeLevel')}", ""]
            for c in p.get("conditions") or []:
                body.append(f"- {d.t(c.get('description') or '')} " + (f"*(niveau {c['playerLevel']})*" if c.get("playerLevel") else ""))
            body.append("")
        w.write(Path("Catalogue") / "Prestige.md", frontmatter({"type": "guide"}) + "\n".join(body))


def img_path(embed):
    """'![[_data/images/x.webp|32]]' -> '_data/images/x.webp' (vault path the plugin turns into a resource URL)."""
    m = re.match(r"!\[\[([^|\]]+)", embed or "")
    return m.group(1) if m else None


def boss_chances(d, prefix):
    """{map: {boss: best %}} of a mode that has its own map file; PvE's PMC bots are left out, they are no bosses."""
    f = JSON_DIR / f"{prefix}_maps.json"
    maps = json.loads(f.read_text(encoding="utf-8"))["data"] if f.exists() else {"maps": {}}
    names = {m.get("normalizedName"): d.t(m["name"]) for m in d.mobs.values() if m.get("name")}
    out = {}
    for m in maps["maps"].values():
        best = out.setdefault(m["normalizedName"], {})
        for b in m.get("bosses") or []:
            n = names.get((maps["mobs"].get(b["mob"]) or {}).get("normalizedName"))
            if n and not b["mob"].startswith("pmc"):
                best[n] = max(best.get(n, 0), round((b.get("spawnChance") or 0) * 100))
    return out


def season_prices(sold, euro_offers):
    """{item id: roubles} of the season's market, {} while it is closed. The source shows a few lone offers before it opens,
    so it counts as open once hundreds of items have several; its prices are in euros, the season's only currency."""
    price = {i: p for i, x in sold.items() if (p := x.get("avg24hPrice") or x.get("lastLowPrice"))}
    if sum((sold[i].get("lastOfferCount") or 0) > 1 for i in price) < 300:  # unpriced items keep an old offer count
        return {}
    rate = min((o["priceRUB"] for o in euro_offers or [] if o.get("currency") == "RUB"), default=0)
    return {i: round(p * rate) for i, p in price.items()} if rate else {}


def season_of(d):
    """What the seasonal mode changes: {quests: absent ids, bosses: {map: {name: %}}, unsold: item ids, prices: {id: roubles}, barters: list | None}.
    Its trader prices are left out: the source gives them divided by 100 or 1000 while buy-back prices stay whole."""
    read = lambda n: json.loads(f.read_text(encoding="utf-8"))["data"] if (f := JSON_DIR / f"pvp-season_{n}.json").exists() else None
    tasks, items, barters = read("tasks"), read("items"), read("barters")
    sold = (items or {}).get("items", {})
    return {"quests": set(d.tasks) - set(tasks["tasks"]) if tasks else set(), "bosses": boss_chances(d, "pvp-season"),
            "unsold": {i for i, x in sold.items() if not x.get("buyFromTrader")},
            "prices": season_prices(sold, (d.items.get("569668774bdc2da2298b4568") or {}).get("buyFromTrader")), "barters": barters}


def barter_key(b):
    """Same trader, level, goods asked and given; amounts are left out (the season's are scaled, see season_of)."""
    return (b.get("trader"), b.get("minTraderLevel") or b.get("level"), tuple(sorted(r["item"] for r in b.get("requiredItems") or [])),
            (b.get("offeredItem") or {}).get("item"))


def best_offer(offers, pick):
    """Best trader offer [trader id, price in roubles] (max to sell, min to buy), or None."""
    xs = [o for o in offers or [] if o.get("priceRUB") and o.get("trader")]
    if not xs:
        return None
    o = pick(xs, key=lambda o: o["priceRUB"])
    return [o["trader"], o["priceRUB"], o.get("minTraderLevel")]


def ammo_stats(i):
    p = i.get("properties") or {}
    if p.get("propertiesType") != "ItemPropertiesAmmo" or p.get("ammoType") not in ("bullet", "buckshot"):
        return None
    return {"cal": caliber(p.get("caliber") or ""), "dmg": p.get("damage"), "pen": p.get("penetrationPower"),
            "ad": p.get("armorDamage"), "spd": p.get("initialSpeed"), "n": p.get("projectileCount") or 1,
            "frag": p.get("fragmentationChance"), "cls": armor_class(p.get("penetrationPower"))}


NEWS = ROOT / "_data" / "nouveautes.json"


def record_news(quests, items):
    """QCM 31: quests and items that appear between two imports, kept for the app's "Nouveautés" page (newest first,
    last 60 entries). The first run only records the baseline count."""
    if not DB.exists():
        return
    old = json.loads(DB.read_text(encoding="utf-8"))
    new_q = sorted(set(quests) - set(old.get("quests", {})))
    # one line per name (the game lists some cases dozens of times), what one looks for first on top
    rank = ["Armes", "Munitions", "Clés", "Cartes", "Équipement", "Pièces d'arme et accessoires"]
    fresh = {items[i]["en"]: i for i in sorted(set(items) - set(old.get("items", {}))) if not items[i].get("quest") and not items[i]["en"].endswith(" Default")}
    new_i = sorted(fresh.values(), key=lambda i: (rank.index(items[i]["c"]) if items[i]["c"] in rank else len(rank) + (not items[i]["c"]), items[i]["n"]))
    if not new_q and not new_i:
        return
    log = json.loads(NEWS.read_text(encoding="utf-8")) if NEWS.exists() else []
    log.insert(0, {"date": time.strftime("%Y-%m-%d"), "quests": new_q, "items": new_i[:300], "n_items": len(new_i)})
    NEWS.write_text(json.dumps(log[:60], ensure_ascii=False, indent=1), encoding="utf-8")


def build_db(w, d, all_tasks, eff):
    """One JSON for the tarkov-db plugin: quests, every item with its picture, traders, maps. Short keys keep it small."""
    tasks_pvp, tasks_pve = set(d.tasks), set(d.pve_tasks)
    index = json.loads((MAPS_DIR / "index.json").read_text(encoding="utf-8")) if (MAPS_DIR / "index.json").exists() else []
    drawn = {m["key"] for m in index}  # a place without a plan (Icebreaker, a new map) has no page to open
    map_key = {m["id"]: m["normalizedName"] for m in d.maps.values() if m["normalizedName"] in drawn}
    # an objective only there keeps the place's key: an empty list would mean "on any map"
    obj_maps = lambda ids: sorted({map_key[x] for x in ids if x in map_key} or {d.map_by_id[x]["normalizedName"] for x in ids if x in d.map_by_id})
    uses = {}
    quests = {}
    for tid, t in all_tasks.items():
        objs = []
        for o in t.get("objectives") or []:
            ids = [x if isinstance(x, str) else x.get("id") for x in (o.get("items") or ([o["questItem"]] if o.get("questItem") else []))]
            if o.get("type") == "useItem":  # any of these (flares…): it has to come with you into the raid
                ids = [x if isinstance(x, str) else x.get("id") for x in o.get("useAny") or []]
            if o.get("type") == "mark" and o.get("markerItem"):  # the beacon to place: some give it only here
                ids = [o["markerItem"]] + [i for i in ids if i != o["markerItem"]]
            if o.get("type") == "buildWeapon":  # the weapon, then every part the build must contain
                ids = [o.get("item")] + [x if isinstance(x, str) else x.get("id") for x in o.get("containsAll") or []]
            ids = [i for i in ids if i]
            for i in ids:
                item_icon(w, d, i)  # queue the picture
            if o.get("type") in ("giveItem", "findItem") and ids:
                for i in ids[:1] if o.get("type") == "findItem" else ids:
                    uses.setdefault(i, {})[tid] = [o.get("count") or 1, bool(o.get("foundInRaid"))]
            objs.append({"id": o.get("id"), "t": d.t(o.get("description") or ""), "te": d.en_(o.get("description") or ""),  # English: the game may show it
                         "k": o.get("type"), "o": bool(o.get("optional")),
                         "i": ids[:6], "n": o.get("count") or 1, "fir": bool(o.get("foundInRaid")),
                         "m": obj_maps(o.get("maps") or []),
                         **({"build": {k: [v["compareMethod"], v["value"]] for k, v in (o.get("buildAttributes") or {}).items()
                                       if v.get("value")}} if o.get("type") == "buildWeapon" else {})})
        ids_maps = {t["map"]} if t.get("map") else set()
        for o in t.get("objectives") or []:
            ids_maps |= set(o.get("maps") or []) | {z.get("map") for z in o.get("zones") or []}
        quests[tid] = {
            "n": d.task_name(tid), "en": d.en_(t["name"]), "tr": t.get("trader"),
            "img": img_path(w.img(t.get("taskImageLink"), "quetes", tid)) if t.get("taskImageLink") else None,
            "maps": sorted(map_key[x] for x in ids_maps if x in map_key),
            "mx": sorted({d.t(d.map_by_id[x]["name"]) for x in ids_maps if x in d.map_by_id and x not in map_key}), "lvl": t.get("minPlayerLevel") or 1,
            "eff": eff.get(tid), "xp": t.get("experience") or 0, "kappa": bool(t.get("kappaRequired")),
            "lk": bool(t.get("lightkeeperRequired")),
            "mode": "both" if tid in tasks_pvp and tid in tasks_pve else ("pvp" if tid in tasks_pvp else "pve"),
            "ll": (t.get("tier") or [0, 0])[0], "nq": (t.get("tier") or [0, 0])[1],
            "pre": [r.get("task") for r in t.get("taskRequirements") or [] if r.get("task")],
            "keys": quest_keys(d, t), "obj": objs, "wiki": t.get("wikiLink"),
            "rew": [[r["item"], r.get("count") or 1] for r in (t.get("finishRewards") or {}).get("items") or [] if r.get("item")],
            "rep": [[r.get("trader"), r.get("standing")] for r in (t.get("finishRewards") or {}).get("traderStanding") or [] if r.get("standing")]}
        for r in quests[tid]["rew"]:
            item_icon(w, d, r[0])
    for s_ in d.hideout.values():
        for lv in s_["levels"]:
            for r in lv.get("itemRequirements") or []:
                uses.setdefault(r["item"], {})["planque:" + d.t(s_["name"]) + " " + str(lv["level"])] = [r.get("count") or 1, False]
    season = season_of(d)
    for qid in {q for q in season["quests"] & set(quests) if not q.startswith("wiki-")}:  # wiki-…: the source does not know them in any mode
        quests[qid]["ns"] = 1
    for qid in (q for q, t in d.tasks.items() if t.get("seasonOnly") and q in quests):
        quests[qid]["so"] = 1
    cats = d.items_raw_categories if hasattr(d, "items_raw_categories") else {}
    def cat_name(cid):
        n = d.t(cats[cid]["name"]) if cid in cats else None
        return None if not n or re.fullmatch(r"[0-9a-f]{24}", n) else CAT_FR.get(n, n)

    def top(cid):  # handbook root ("Armes", "Équipement"…): a short list for the filter
        seen = set()
        while cid in cats and cats[cid].get("parent") and cid not in seen:
            seen.add(cid)
            cid = cats[cid]["parent"]
        return cid

    items = {}
    for iid, i in d.items.items():
        hb = (i.get("handbookCategories") or [None])[0]
        items[iid] = {"n": w.uids.get(iid) or d.iname(iid), "en": d.en_(i["name"]), "s": d.t(i["shortName"]),
                      "img": img_path(item_icon(w, d, iid)), "c": cat_name(top(hb)), "sc": cat_name(hb),
                      "bg": i.get("backgroundColor") if i.get("backgroundColor") != "default" else None,
                      "w": i.get("width"), "h": i.get("height"), "p": i.get("avg24hPrice") or i.get("lastLowPrice") or None,
                      "pp": d.pve_prices.get(iid),
                      "tr": i.get("changeLast48hPercent") or None, "tp": d.pve_trend.get(iid) or None,
                      "sell": best_offer(i.get("sellToTrader"), max), "buy": best_offer(i.get("buyFromTrader"), min),
                      "am": ammo_stats(i), **pack_stats(i),
                      **({"nb": 1} if iid in season["unsold"] and i.get("buyFromTrader") else {}),
                      **({"ps": season["prices"][iid]} if season["prices"].get(iid) else {}),
                      "note": iid in w.uids, "wiki": i.get("wikiLink"), "u": uses.get(iid)}
    for qid, q in d.quest_items.items():
        items.setdefault(qid, {"n": d.iname(qid), "en": d.en_(q["name"]), "s": d.iname(qid),
                               "img": img_path(item_icon(w, d, qid)), "c": "Objet de quête", "quest": True})
    # lv: per loyalty level, what it asks [player level, reputation, roubles spent] (QCM 22)
    traders = {tid: {"n": d.trader_name(tid), "img": img_path(w.img(tr.get("imageLink"), "marchands", tr["normalizedName"])),
                     "lv": [[l.get("requiredPlayerLevel") or 0, l.get("requiredReputation") or 0, l.get("requiredCommerce") or 0]
                            for l in sorted(tr.get("levels") or [], key=lambda l: l["level"])]}
               for tid, tr in d.traders.items()}
    pairs = lambda xs: [[x["item"], x.get("count") or 1] for x in xs or [] if x.get("item")]
    hideout = {sid: {"n": d.t(s_["name"]), "en": d.en_(s_["name"]), "img": img_path(w.img(s_.get("imageLink"), "planque", s_.get("normalizedName") or sid)),
                     "levels": [{"lv": lv["level"], "time": lv.get("constructionTime") or 0,
                                 "items": [[r["item"], r.get("count") or 1, bool((r.get("attributes") or {}).get("foundInRaid"))]
                                           for r in lv.get("itemRequirements") or []],
                                 "st": [[r["station"], r["level"]] for r in lv.get("stationLevelRequirements") or []],
                                 "tr": [[r.get("trader"), r.get("value") or r.get("level")] for r in lv.get("traderRequirements") or []]}
                                for lv in s_["levels"]]}
               for sid, s_ in d.hideout.items()}
    crafts = [{"st": c.get("station"), "lv": c.get("level"), "dur": c.get("duration"), "in": pairs(c.get("requiredItems")),
               "out": pairs([c["productItem"]] if c.get("productItem") else c.get("rewardItems"))} for c in d.crafts]
    # s: 0 = not in the season, 1 = only there. Ref's amounts are all scaled there, so its season-only barters are left out
    in_season, regular = {barter_key(b) for b in season["barters"] or d.barters}, {barter_key(b) for b in d.barters}
    only = [dict(b, s=1) for b in season["barters"] or [] if barter_key(b) not in regular and d.trader_name(b["trader"]) != "Ref"]
    barters = [{"tr": b.get("trader"), "ll": b.get("minTraderLevel") or b.get("level"), "in": pairs(b.get("requiredItems")),
                "out": pairs(b.get("rewardItems") or ([b["offeredItem"]] if b.get("offeredItem") else [])), "task": b.get("taskUnlock"),
                **({"s": b["s"]} if "s" in b else {} if barter_key(b) in in_season else {"s": 0})}
               for b in d.barters + only]
    for lst in [c["in"] + c["out"] for c in crafts] + [b["in"] + b["out"] for b in barters]:
        for iid, _ in lst:
            item_icon(w, d, iid)
    by_key = {m["normalizedName"]: m for m in d.maps.values()}
    maps = {m["key"]: {"n": m["name"], "markers": f"_data/cartes/{m['key']}.markers.json",
                       "dur": (by_key.get(m["key"]) or {}).get("raidDuration"), "players": (by_key.get(m["key"]) or {}).get("players")}
            for m in index}
    record_news(quests, items)
    # every loot container type, with how many of it each map has (the item page's "where to find it", QCM 36+)
    loot = {}
    for m in d.maps.values():
        for c in m.get("lootContainers") or []:
            cdef = d.containers.get(c.get("lootContainer")) or {}
            k = cdef.get("normalizedName")
            if not k:
                continue
            e = loot.setdefault(k, {"n": d.t(cdef.get("name") or ""), "en": d.en_(cdef.get("name") or ""), "maps": {}})
            e["maps"][m["normalizedName"]] = e["maps"].get(m["normalizedName"], 0) + 1
    DB.write_text(json.dumps({"date": time.strftime("%Y-%m-%d"), "quests": quests, "items": items, "traders": traders,
                              "maps": maps, "hideout": hideout, "crafts": crafts, "barters": barters,
                              "stuffs": getattr(w, "stuffs", []), "loot": loot,
                              "patchs": json.loads(SPEC_PATCHES.read_text(encoding="utf-8")) if SPEC_PATCHES.exists() else [],
                              "boss_pve": boss_chances(d, "pve"),
                              "saison": {**(json.loads(SPEC_SEASON.read_text(encoding="utf-8")) if SPEC_SEASON.exists() else {}),
                                         "boss": season["bosses"], "marche": any(season["prices"].values())}},
                             ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"  db.json : {len(quests)} quêtes, {len(items)} objets, {len(maps)} cartes")


def build(d):
    w = Writer()
    try:
        return build_all(w, d)
    except BaseException:
        w.save_partial()
        raise


def build_all(w, d):
    tips = json.loads(SPEC_MAPS.read_text(encoding="utf-8")) if SPEC_MAPS.exists() else {}
    all_tasks = dict(d.tasks)
    for k, t in d.pve_tasks.items():
        all_tasks.setdefault(k, t)
    d.noted = compute_noted(d, all_tasks)
    build_maps(w, d, tips)
    build_bosses(w, d)
    by_trader = build_gear(w, d)
    build_keys(w, d, all_tasks)
    build_traders(w, d, by_trader)
    all_tasks, eff = build_tasks(w, d)
    build_roadmap(w, d, all_tasks, eff)
    build_xp(w, d, all_tasks, eff)
    build_hideout(w, d)
    build_keep(w, d, all_tasks)
    build_stuffs(w, d)
    build_reference(w, d)
    build_db(w, d, all_tasks, eff)
    w.finish()
    print(f"Base reconstruite : {len(w.new)} notes, {len(w.images)} images référencées.")
    return w


def pack_stats(i):
    """What the PvP tips page ranks: a case's slots inside, a headset's gain in hearing distance and its distortion (%)."""
    p = i.get("properties") or {}
    if p.get("propertiesType") == "ItemPropertiesContainer" and (p.get("capacity") or 0) > (i.get("width") or 0) * (i.get("height") or 0):
        return {"cap": p["capacity"]}
    if p.get("distanceModifier"):
        return {"ear": [round((p["distanceModifier"] - 1) * 100, 1), round((p.get("distortion") or 0) * 100)]}
    return {}


def self_test():
    rows = [{"n": "D-2", "txt": "PMC"}, {"n": "Pier Boat", "txt": "PMC · Green flare = Open"}, {"n": "Armored Train", "txt": "Arrives between 20 and 15 minutes left"}]
    assert wiki_exit(rows, "D-2") == "" and wiki_exit([], "X") == "" and wiki_exit(rows, "Pier boat") == "ouverte seulement si feu vert"
    assert "entre 20 et 15" in wiki_exit(rows, "Armored Train") and wiki_exit(rows, "Hole").startswith("à vérifier")
    assert pack_stats({"width": 2, "height": 2, "properties": {"propertiesType": "ItemPropertiesContainer", "capacity": 49}}) == {"cap": 49}
    assert pack_stats({"properties": {"distanceModifier": 1.135, "distortion": 0.08}}) == {"ear": [13.5, 8]} and pack_stats({}) == {}
    d = object.__new__(Data)  # a wiki point fills a gap, never replaces tarkov.dev's own position
    d.maps, d.pve_tasks = {"m": {"normalizedName": "woods", "id": "m"}}, {}
    own = [{"map": "m", "position": {"x": 9}}]
    d.tasks = {"t": {"objectives": [{"id": "a", "zones": []}, {"id": "b", "zones": own}]}}
    d.add_points({k: {"map": "woods", "x": 1, "y": 2, "z": 3} for k in "ab"})
    assert d.tasks["t"]["objectives"][0]["zones"][0]["position"]["x"] == 1 and d.tasks["t"]["objectives"][1]["zones"] is own
    assert boss_zone("1BD1PortAmbush1") == "" and boss_zone("2VSRFPassMiddle15") == "" and boss_zone("Bâtiments K") == "Bâtiments K"
    assert caliber("Caliber556x45NATO") == "556x45 NATO"
    assert armor_class(47) == 4 and armor_class(75) == 6 and armor_class(None) == 0
    assert safe('M855A1 5.56x45: "x"') == "M855A1 5.56x45- -x-"
    assert frontmatter({"a": "x: y", "b": [], "c": True}) == '---\na: "x: y"\nc: true\n---\n'
    offer = [{"currency": "USD", "priceRUB": 9}, {"currency": "RUB", "priceRUB": 184}]
    lone, many = ({str(i): {"avg24hPrice": 10, "lastOfferCount": n} for i in range(400)} for n in (1, 5))
    lone.update({f"x{i}": {"lastOfferCount": 5} for i in range(400)})
    assert season_prices(lone, offer) == {} and season_prices(many, offer)["0"] == 1840 and season_prices(many, []) == {}
    assert bracket(1) == "1–5" and bracket(45) == "41+"
    w = Writer.__new__(Writer)
    w.old, w.new, w.images = {}, {}, {}
    sample = "| ![[a.webp|64]] | [[b|c]] |\n- ![[d.webp|32]]"
    fixed = "\n".join(re.sub(r"(!?\[\[[^\]|]*)\|", r"\1\\|", ln) if ln.startswith("|") else ln for ln in sample.split("\n"))
    assert fixed == "| ![[a.webp\\|64]] | [[b\\|c]] |\n- ![[d.webp|32]]", fixed
    # tarkov.dev reference values (Customs, rot 180): game (0,0) -> pixel (168.65, 136.35) at zoom 0
    customs = {"coordinateRotation": 180, "transform": [0.239, 168.65, 0.239, 136.35], "bounds": [[698, -307], [-372, 237]]}
    px, py = project(customs, 0, 0)
    assert abs(px - 168.65) < 1e-6 and abs(py - 136.35) < 1e-6
    px, py = project(customs, 100, -50)
    assert abs(px - 144.75) < 1e-6 and abs(py - 124.4) < 1e-6, (px, py)
    # with a picture of the same aspect as the bounds, the bounds corners land on the picture corners
    x0, y0, x1, y1 = overlay_rect(customs, customs["bounds"])
    vw, vh = (x1 - x0) * 10, (y1 - y0) * 10
    for gx, gz, want in ((698, -307, (0, 0)), (-372, 237, (1, 1))):
        fx, fy = svg_fraction(customs, vw, vh, gx, gz)
        assert abs(fx - want[0]) < 1e-9 and abs(fy - want[1]) < 1e-9, (gx, gz, fx, fy)
    # a wider picture is letterboxed: the centre of the bounds stays at the centre
    fx, fy = svg_fraction(customs, vw * 2, vh, (698 - 372) / 2, (-307 + 237) / 2)
    assert abs(fx - 0.5) < 1e-9 and abs(fy - 0.5) < 1e-9, (fx, fy)
    print("self-test OK")


if __name__ == "__main__":
    if "--test" in sys.argv:
        self_test()
        sys.exit()
    if "--refresh" in sys.argv:
        refresh()
    data = Data()
    if "--refresh" in sys.argv or not (MAPS_DIR / "index.json").exists():
        refresh_map_images(data)
    refresh_tile_layers(data)  # other levels of the picture maps, once
    restyle_map_pictures()  # flagged in each meta: only a new or re-downloaded picture map is recoloured
    writer = build(data)
    download_missing(writer.images)
