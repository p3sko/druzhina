"""Local server of Druzhina (the Tarkov companion app): serves the vault read-only on 127.0.0.1, plus a tiny JSON API.

    pythonw _outils/serveur_app.py          (started by the "Druzhina" shortcut or the sync watcher; one instance only)

GET  /                     -> the app (_app/index.html)
GET  /api/version          -> modification times of the data files (the app reloads what changed)
POST /api/save?f=<name>    -> writes one of the whitelisted profile files (JSON body, checked, max 2 MB)
GET  /api/etat             -> is the sync alive, its last error
GET  /api/lieux-objet?t=   -> where an item spawns (its wiki page, kept 30 days)
POST /api/preparation      -> {ouvrir: true|false}: opens the preparation window on screen 2, or closes it
Nothing listens outside this computer. ZERO CONTACT with the game: none of its files, windows, settings or processes is
read or touched, ever (zero_contact.py checks it).
"""
import http.server, json, os, re, socketserver, sys, time
from pathlib import Path
from urllib.parse import urlparse, parse_qs, unquote

ROOT = Path(__file__).resolve().parent.parent
PORT = int(os.environ.get("DRUZHINA_PORT") or 8787)  # another port: a trial copy next to the real one
SAVABLE = {  # the only files the app may write
    "manuels": ROOT / "Mon profil" / "statuts-manuels.json",
    "epingles": ROOT / "Mon profil" / "epingles.json",
    "planque": ROOT / "Mon profil" / "planque.json",
    "reglages": ROOT / "Mon profil" / "reglages-app.json",
    "issues": ROOT / "Mon profil" / "issues-raids.json",
    "histoire": ROOT / "Mon profil" / "histoire.json",
    "raids": ROOT / "Mon profil" / "raids-manuels.json",
    "objectifs": ROOT / "Mon profil" / "objectifs-manuels.json",
}
WATCHED = ["_data/db.json", "_data/statuts.json", "_data/wiki.json", "_data/raids.json",
           "Mon profil/statuts-manuels.json", "Mon profil/epingles.json", "Mon profil/planque.json",
           "_data/planque-tarkovtracker.json", "_data/marchands-tarkovtracker.json", "_data/objectifs-tarkovtracker.json", "_app/app.js", "_app/app.css", "_data/ocr-ecran.json", "_data/equipe-tarkovtracker.json", "_data/wiki-fr.json",
           "Mon profil/issues-raids.json", "_data/historique.json", "_data/histoire.json", "Mon profil/histoire.json",
           "Mon profil/reglages-app.json", "Mon profil/raids-manuels.json", "Mon profil/objectifs-manuels.json"]
WIKI_ITEMS = ROOT / "_data" / "cache" / "wiki-objets"
WIKI_PARSE = "https://escapefromtarkov.fandom.com/api.php?action=parse&page={}&prop=wikitext&format=json&redirects=1"


def wiki_locations(text):
    """The "Location" section of an item's wiki page: container names ([[Safe]] bullets) and, for keys, the prose."""
    m = re.search(r"^==\s*(?:Key )?Locations?\s*==\s*$(.*?)(?=^==[^=]|\Z)", text, re.M | re.S)
    sec = m.group(1) if m else ""
    names = [n.strip() for n in re.findall(r"^\*\s*\[\[(?:[^|\]]*\|)?([^\]]+)\]\]", sec, re.M)]
    prose = re.sub(r"\[\[File:[^\]]*\]\]|<[^>]+>|\{\{[^{}]*\}\}", "", sec)
    prose = re.sub(r"\[\[(?:[^|\]]*\|)?([^\]]*)\]\]", r"\1", prose).replace("''", "")
    # gallery lines "File:x.png|caption": keep a caption that says something, drop the bare file names
    lines = [l.split("|")[-1] if l.startswith("File:") else l for l in (x.strip(" *=:'") for x in prose.splitlines())]
    lines = [l for l in lines if l and not l.startswith("File:") and not re.search(r"\.(png|jpe?g|gif)$", l, re.I) and len(l) > 12]
    return {"conteneurs": names, "texte": [] if names else lines[:12]}


def item_locations(title):
    """Where an item spawns, read once from its wiki page and kept 30 days (the open data has no spawn places)."""
    title = title.strip()[:120]
    if not re.fullmatch(r"[\w .,'()&+#:-]+", title) or ".." in title:  # a wiki title, nothing that walks paths
        return {"conteneurs": [], "texte": []}
    f = WIKI_ITEMS / (re.sub(r"[^\w.-]", "_", title) + ".json")
    if f.exists() and time.time() - f.stat().st_mtime < 30 * 86400:
        return json.loads(f.read_text(encoding="utf-8"))
    from urllib.parse import quote
    from import_wiki import polite_get
    d = json.loads(polite_get(WIKI_PARSE.format(quote(title)))).get("parse") or {}
    out = wiki_locations((d.get("wikitext") or {}).get("*", ""))
    WIKI_ITEMS.mkdir(parents=True, exist_ok=True)
    f.write_text(json.dumps(out, ensure_ascii=False), encoding="utf-8")
    return out


def sync_state():
    """The header light: is the sync watcher alive (heartbeat younger than 3 min), and its last error if recent."""
    beat, err = ROOT / "_data" / "sync.battement", ROOT / "_data" / "sync_progression.err"
    age = time.time() - beat.stat().st_mtime if beat.exists() else None
    e = err.read_text(encoding="utf-8", errors="replace")[:200] if err.exists() and time.time() - err.stat().st_mtime < 600 else ""
    return {"vivant": age is not None and age < 180, "age": round(age) if age is not None else None, "erreur": e}


# ---- the preparation window: opened by its button (on the second screen), closed when I start a raid in the app
PREP_URL = f"http://127.0.0.1:{PORT}/_app/index.html?prep=%d#/preparation"
prep_id = 0  # the preparation window allowed to stay open; 0 = not known (server just started)
PREP_PROFILE = Path(os.environ.get("LOCALAPPDATA", str(ROOT))) / "Bogatyr-Preparation"  # its own Edge: size and place obeyed
PREP_W, PREP_H = 600, 800


def second_screen():
    """Work area (left, top, right, bottom) of a screen that is not the primary one (the game's), else the primary."""
    import ctypes
    from ctypes import wintypes
    user32 = ctypes.windll.user32
    areas = []

    class MONITORINFO(ctypes.Structure):
        _fields_ = [("cbSize", wintypes.DWORD), ("rcMonitor", wintypes.RECT), ("rcWork", wintypes.RECT), ("dwFlags", wintypes.DWORD)]

    @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HMONITOR, wintypes.HDC, ctypes.POINTER(wintypes.RECT), wintypes.LPARAM)
    def each(h, _dc, _r, _l):
        mi = MONITORINFO()
        mi.cbSize = ctypes.sizeof(mi)
        user32.GetMonitorInfoW(h, ctypes.byref(mi))
        w = mi.rcWork
        areas.append((mi.dwFlags & 1, (w.left, w.top, w.right, w.bottom)))
        return True

    user32.EnumDisplayMonitors(None, None, each, 0)
    others = [a for primary, a in areas if not primary]
    return (others or [a for _, a in areas] or [(0, 0, 1920, 1080)])[0]


def prep_position(area, w=PREP_W, h=PREP_H):
    """Centred on that screen, a little below its top."""
    left, top, right, bottom = area
    return left + max(0, (right - left - w) // 2), top + max(0, min(60, bottom - top - h))


def open_prep():
    import subprocess
    edge = next((p for p in (Path(os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)")) / "Microsoft/Edge/Application/msedge.exe",
                             Path(os.environ.get("ProgramFiles", r"C:\Program Files")) / "Microsoft/Edge/Application/msedge.exe")
                 if p.exists()), None)
    if not edge:
        return None
    x, y = prep_position(second_screen())
    return subprocess.Popen([str(edge), f"--app={PREP_URL % prep_id}", f"--user-data-dir={PREP_PROFILE}", f"--window-size={PREP_W},{PREP_H}",
                             f"--window-position={x},{y}", "--disable-extensions", "--disable-sync", "--disable-background-networking",
                             "--no-first-run", "--disable-component-update", "--disable-default-apps", "--renderer-process-limit=1",
                             "--disable-features=msEdgeShopping,msShoppingTrigger,EdgeCollections,msEdgeSidebarV2,msHubApps,Translate"],
                            creationflags=getattr(subprocess, "BELOW_NORMAL_PRIORITY_CLASS", 0))


def close_prep():
    """The window reads this number in /api/version and closes itself when it is no longer its own. No list of the running
    programs is ever asked for: the game may be one of them."""
    global prep_id
    prep_id = int(time.time() * 1000)


SERVED = {".html", ".js", ".css", ".json", ".webp", ".png", ".jpg", ".svg", ".ico", ".woff2"}


def servable(rel):
    """Only what the app shows: its own files, the game data, my profile's JSON. Never the TarkovTracker token, a script,
    a log or a folder listing. (The suffix test also stops Windows' aliases of a name: "x.token ", "x.token.", "x::$DATA".)"""
    parts = rel.split("/")
    if "\\" in rel or ":" in rel or ".." in parts or Path(rel).suffix.lower() not in SERVED:
        return False
    return parts[0] in ("_app", "_data") or (parts[0] == "Mon profil" and rel.lower().endswith(".json"))


class Handler(http.server.SimpleHTTPRequestHandler):
    def parse_request(self):
        # a web page whose name is re-pointed at 127.0.0.1 (DNS rebinding) keeps its own Host: refused, for every method
        if not super().parse_request():
            return False
        if self.headers.get("Host") not in (f"127.0.0.1:{PORT}", f"localhost:{PORT}"):
            self.send_error(403)
            return False
        return True

    def send_head(self):  # GET and HEAD of files
        if not servable(unquote(urlparse(self.path).path.lstrip("/"))):
            self.send_error(404)
            return None
        return super().send_head()

    def __init__(self, *a, **k):
        super().__init__(*a, directory=str(ROOT), **k)

    def log_message(self, *a):
        pass

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")  # data files change while you play
        super().end_headers()

    def send_json(self, obj, code=200):
        data = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        u = urlparse(self.path)
        if u.path == "/":
            self.send_response(302)
            self.send_header("Location", "/_app/index.html")
            self.end_headers()
            return
        if u.path == "/api/version":
            out = {}
            for rel in WATCHED:
                p = ROOT / rel
                out[rel] = p.stat().st_mtime if p.exists() else 0
            return self.send_json({**out, "prep": prep_id})
        if u.path == "/api/lieux-objet":
            try:
                return self.send_json(item_locations((parse_qs(u.query).get("t") or [""])[0]))
            except Exception as e:  # wiki down or page missing: the app says so
                return self.send_json({"conteneurs": [], "texte": [], "erreur": str(e)[:120]})
        if u.path == "/api/etat":
            return self.send_json(sync_state())
        # a personal file not created yet (pins, hideout levels…): an empty object, not a 404 in the console
        rel = unquote(u.path.lstrip("/"))
        if rel.startswith(("Mon profil/", "_data/")) and rel.endswith(".json") and not (ROOT / rel).exists():
            return self.send_json({})
        return super().do_GET()

    def do_POST(self):
        u = urlparse(self.path)
        if u.path == "/api/preparation":
            return self.preparation()
        name = (parse_qs(u.query).get("f") or [""])[0]
        if u.path != "/api/save" or name not in SAVABLE:
            return self.send_error(404)
        if self.headers.get("Origin") not in (None, f"http://127.0.0.1:{PORT}", f"http://localhost:{PORT}"):
            return self.send_error(403)  # another web page must not write your files
        n = int(self.headers.get("Content-Length") or 0)
        if n > 2_000_000:
            return self.send_error(413)
        try:
            data = json.loads(self.rfile.read(n).decode("utf-8"))
        except ValueError:
            return self.send_error(400)
        if not isinstance(data, dict):
            return self.send_error(400)
        path = SAVABLE[name]
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
        os.replace(tmp, path)  # atomic: a crash never leaves half a file
        self.send_json({"ok": True})


def _preparation(self):
    if self.headers.get("Origin") not in (None, f"http://127.0.0.1:{PORT}", f"http://localhost:{PORT}"):
        return self.send_error(403)
    try:
        data = json.loads(self.rfile.read(min(int(self.headers.get("Content-Length") or 0), 200)).decode("utf-8"))
    except ValueError:
        return self.send_error(400)
    if not isinstance(data, dict) or not isinstance(data.get("ouvrir"), bool):
        return self.send_error(400)
    close_prep()  # opening again starts from a fresh window, on the right screen
    self.send_json({"ok": not data["ouvrir"] or open_prep() is not None})


Handler.preparation = _preparation


class Server(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = False  # a second instance must fail to bind and exit
    request_queue_size = 128  # default 5: a page loading hundreds of item pictures got connections refused


if __name__ == "__main__":
    if "--test" in sys.argv:
        w = wiki_locations("==Location==\n*[[Safe]]\n* [[Sport bag|Sport bags]]\n\n==Trading==\n*[[Prapor]]")
        assert w == {"conteneurs": ["Safe", "Sport bags"], "texte": []}, w
        assert wiki_locations("==Key Location==\nOn the table in [[Dorms]].\nFile:a.png\nFile:b.png|Key next to the mattress")["texte"] == ["On the table in Dorms.", "Key next to the mattress"]
        assert item_locations("../etc") == {"conteneurs": [], "texte": []}
        assert all(servable(x) for x in ("_app/index.html", "_app/map3d.js", "_data/db.json", "_data/images/a b/é.webp", "Mon profil/histoire.json"))
        assert not any(servable(x) for x in ("Mon profil/tarkovtracker-pve.token", "Mon profil/tarkovtracker-pve.token ", "mon profil/X.TOKEN",
                                             "Mon profil/tarkovtracker-pve.token::$DATA", "Mon profil/x.token:a.json", "Mon profil/", "Mon profil/Progression PvE.md",
                                             "_outils/serveur_app.py", ".git/config", "_data/../Mon profil/a.json", "_data\\..\\x.json", "_data/actualisation.log", ""))
        close_prep()
        assert prep_id and f"prep={prep_id}#" in PREP_URL % prep_id
        assert prep_position((1920, 0, 3840, 1040)) == (2580, 60)
        print("serveur self-test OK")
        sys.exit()
    try:
        srv = Server(("127.0.0.1", PORT), Handler)
    except OSError:
        sys.exit(0)  # already running
    if sys.platform == "win32":  # below normal, whoever started it (Startup shortcut, launcher): the game keeps the CPU
        import ctypes
        k32 = ctypes.windll.kernel32
        k32.GetCurrentProcess.restype = ctypes.c_void_p  # 64-bit handle: the default int return silently broke the call
        k32.SetPriorityClass.argtypes = [ctypes.c_void_p, ctypes.c_uint32]
        k32.SetPriorityClass(k32.GetCurrentProcess(), 0x4000)
    srv.serve_forever()
