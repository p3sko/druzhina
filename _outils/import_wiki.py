"""Quest guides, location photos and extraction photos from the Escape from Tarkov wiki, for the vault app.

Usage (from the vault root):
    python -I -X utf8 _outils/import_wiki.py             # from _data/cache/wiki/ (fetches pages not cached yet or edited since)
    python -I -X utf8 _outils/import_wiki.py --refresh   # fetch every page again
    python -I -X utf8 _outils/import_wiki.py --test      # self-check of the HTML parsing, offline

Reads _data/db.json (quest wiki links) and _data/cache/json/maps.json (map wiki links); writes _data/wiki.json and the
pictures under _data/images/wiki/ (only missing ones are downloaded).
Source: escapefromtarkov.fandom.com through its MediaWiki API. Content CC BY-SA 3.0, used here for a personal,
non-commercial vault: do not republish.
"""
import calendar
import json
import re
import sys
import threading
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / "_data" / "cache" / "wiki"
IMAGES = ROOT / "_data" / "images" / "wiki"
OUT = ROOT / "_data" / "wiki.json"
API = "https://escapefromtarkov.fandom.com/api.php?action=parse&page={}&prop=text&format=json&redirects=1"
UA = {"User-Agent": "druzhina-companion/1.0 (python-urllib)"}
MAX_LINES = 12
MAX_PX = 1600

_lock = threading.Lock()
_last = [0.0]


def polite_get(url, tries=3):
    """GET with at least 0.3 s between calls across threads, a few retries on network errors."""
    for k in range(tries):
        with _lock:
            wait = _last[0] + 0.3 - time.time()
            if wait > 0:
                time.sleep(wait)
            _last[0] = time.time()
        try:
            return urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60).read()
        except urllib.error.HTTPError as e:
            if e.code in (403, 404, 429) or k == tries - 1:
                raise
        except Exception:
            if k == tries - 1:
                raise
        time.sleep(2 * (k + 1))


def image_url(raw):
    """Wiki image link -> original picture, scaled down to MAX_PX when bigger (the CDN never scales up)."""
    base = raw.split("/revision/")[0]
    cb = re.search(r"cb=(\d+)", raw)
    return f"{base}/revision/latest/scale-to-width-down/{MAX_PX}" + (f"?cb={cb.group(1)}" if cb else "")


class Page(HTMLParser):
    """One pass over a wiki page: guide text and photos, and the rows of the extraction table."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.section = None       # id of the current h2
        self.in_h2 = False
        self.skip = 0             # depth inside edit links, references, scripts, styles
        self.stack = []           # open tags we track: (tag, flags)
        self.table = 0            # nesting depth of tables
        self.guide, self.photos = [], []
        self.buf = None           # text of the <p>/<li> being read in the guide
        self.caption = None       # gallery caption being read
        self.rows, self.row, self.cell = [], None, None
        self.extract_table = False

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        cls = a.get("class") or ""
        skip = ("mw-editsection" in cls or "reference" in cls or tag in ("script", "style", "sup"))
        self.stack.append((tag, skip))
        if skip:
            self.skip += 1
            return
        if tag == "h2":
            self.in_h2, self.section = True, None
        elif tag == "span" and "mw-headline" in cls and self.in_h2:
            self.section = a.get("id")
        elif tag == "table":
            self.table += 1
            if self.section == "Extractions" and self.table == 1 and "wikitable" in cls:
                self.extract_table = True
        elif tag == "tr" and self.extract_table and self.table == 1:
            self.row = []
        elif tag in ("td", "th") and self.row is not None and self.table == 1:
            self.cell = {"text": "", "imgs": []}
        elif tag in ("p", "li") and self.section == "Guide" and not self.table and "gallerybox" not in cls:
            if self.buf is None and not self._in_gallery():
                self.buf = ""
        elif tag == "div" and "gallerytext" in cls:
            self.caption = ""
        elif tag == "img":
            self._img(a)
        if tag == "ul" and "gallery" in cls:
            self.stack[-1] = ("ul-gallery", False)

    def _in_gallery(self):
        return any(t == "ul-gallery" for t, _ in self.stack)

    def _img(self, a):
        src = a.get("data-src") or a.get("src") or ""
        if not src.startswith("http"):
            return
        w = int(a.get("width") or 0)
        if self.cell is not None:
            self.cell["imgs"].append(image_url(src))
        elif self.section == "Guide" and not self.table and (w == 0 or w >= 100):
            self.photos.append({"url": image_url(src), "cap": ""})

    def handle_endtag(self, tag):
        # pop to the matching tag (wiki HTML is mostly well formed; unmatched end tags are ignored)
        names = [("ul" if t == "ul-gallery" else t) for t, _ in self.stack]
        if tag not in names:
            return
        while self.stack:
            t, skip = self.stack.pop()
            if skip:
                self.skip -= 1
            if (t == "ul-gallery" and tag == "ul") or t == tag:
                break
        if tag == "h2":
            self.in_h2 = False
        elif tag == "table":
            self.table -= 1
            if self.table == 0:
                self.extract_table = False
        elif tag in ("td", "th") and self.cell is not None and self.row is not None:
            self.row.append({"text": " ".join(self.cell["text"].split()), "imgs": self.cell["imgs"]})
            self.cell = None
        elif tag == "tr" and self.row is not None:
            self.rows.append(self.row)
            self.row = None
        elif tag in ("p", "li") and self.buf is not None and not any(t in ("p", "li") for t, _ in self.stack):
            line = " ".join(self.buf.split())
            if line and len(self.guide) < MAX_LINES:
                self.guide.append(line)
            self.buf = None
        elif tag == "div" and self.caption is not None:
            if self.photos and not self.photos[-1]["cap"]:
                self.photos[-1]["cap"] = " ".join(self.caption.split())
            self.caption = None

    def handle_data(self, data):
        if self.skip:
            return
        if self.cell is not None:
            self.cell["text"] += data
        if self.caption is not None:
            self.caption += data
        elif self.buf is not None:
            self.buf += data

    def extracts(self):
        """Rows of the extraction table as {n, txt, photos}, columns found by their header names."""
        head = next((r for r in self.rows if r and all(not c["imgs"] for c in r) and any(c["text"] == "Name" for c in r)), None)
        if not head:
            return []
        col = {c["text"]: i for i, c in enumerate(head)}
        out = []
        for r in self.rows:
            if r is head or len(r) < len(head):
                continue
            name = r[col["Name"]]["text"]
            if not name:
                continue
            txt = [r[col[k]]["text"] for k in ("Faction", "Requirements", "Notes") if k in col and r[col[k]]["text"] not in ("", "-")]
            out.append({"n": name, "txt": " · ".join(txt)[:240], "urls": [u for c in r for u in c["imgs"]]})
        return out


def parse(html):
    p = Page()
    p.feed(html)
    p.close()
    return p


def cache_file(title):
    return CACHE / (re.sub(r"[^\w.-]", "_", title) + ".json")


def edited(answer, copies):
    """Titles edited after their cached copy. answer: the API's "query" object; copies: {title: epoch of the copy}."""
    step = {x["from"]: x["to"] for k in ("normalized", "redirects") for x in answer.get(k) or []}
    stamp = {p["title"]: calendar.timegm(time.strptime(p["revisions"][0]["timestamp"], "%Y-%m-%dT%H:%M:%SZ"))
             for p in (answer.get("pages") or {}).values() if p.get("revisions")}
    final = lambda t: step.get(step.get(t, t), step.get(t, t))
    return {t for t, when in copies.items() if stamp.get(final(t), 0) > when}


def changed(titles, file_of=cache_file):
    """Cached pages the wiki has edited since: after a patch, a known page must not stay frozen. 50 titles per request."""
    copies = {t: file_of(t).stat().st_mtime for t in titles if file_of(t).exists()}
    todo, out = sorted(copies), set()
    for i in range(0, len(todo), 50):
        part = todo[i:i + 50]
        url = "https://escapefromtarkov.fandom.com/api.php?action=query&prop=revisions&rvprop=timestamp&redirects=1&format=json&titles="
        try:
            answer = json.loads(polite_get(url + urllib.parse.quote("|".join(part)))).get("query") or {}
        except Exception as e:
            print(f"Pages modifiées : vérification impossible ({e}), copies gardées.")
            break
        out |= edited(answer, {t: copies[t] for t in part})
    return out


def fetch_page(title, refresh):
    """Parsed HTML of a wiki page, from the cache when possible; None when the page does not exist."""
    f = cache_file(title)
    if f.exists() and not refresh:
        return json.loads(f.read_text(encoding="utf-8")).get("html")
    try:
        d = json.loads(polite_get(API.format(urllib.parse.quote(title))))
        html = (d.get("parse") or {}).get("text", {}).get("*")
    except urllib.error.HTTPError as e:
        if e.code == 403:
            raise
        html = None
    except Exception:
        if f.exists():  # a network cut must not lose the copy we have
            return json.loads(f.read_text(encoding="utf-8")).get("html")
        raise
    f.write_text(json.dumps({"title": title, "html": html}, ensure_ascii=False), encoding="utf-8")
    return html


def title_of(url):
    return urllib.parse.unquote(url.rstrip("/").split("/wiki/")[-1]) if url and "/wiki/" in url else None


def ext_of(url):
    m = re.search(r"\.(png|jpe?g|gif|webp)(?=/|$|\?)", url.split("/revision/")[0], re.I)
    return (m.group(1).lower() if m else "png").replace("jpeg", "jpg")


def slug(s):
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")[:40] or "x"


def tier(html):
    """[loyalty level, quests of that level already completed] a trader asks before offering a quest (infobox), or None.
    The game's data only holds the count, on an unnamed counter."""
    ll = re.search(r'title="[^"]*"[^>]*>Loyalty level</td>.*?va-infobox-content[^>]*>\s*(?:<[^>]+>\s*)*(\d)', html, re.S)
    n = re.search(r'>LL(\d) quests completed</td>.*?va-infobox-content[^>]*>\s*(?:<[^>]+>\s*)*(\d+)', html, re.S)
    return [int(ll.group(1)), int(n.group(2)) if n else 0] if ll else [int(n.group(1)), int(n.group(2))] if n else None


def main(refresh):
    CACHE.mkdir(parents=True, exist_ok=True)
    db = json.loads((ROOT / "_data" / "db.json").read_text(encoding="utf-8"))
    maps_raw = json.loads((ROOT / "_data" / "cache" / "json" / "maps.json").read_text(encoding="utf-8"))["data"]["maps"]
    map_wiki = {m["normalizedName"]: m.get("wiki") for m in maps_raw.values()}
    # stop at once if the wiki refuses automated requests: no workaround
    try:
        polite_get(API.format("Escape_from_Tarkov_Wiki"))
    except urllib.error.HTTPError as e:
        raise SystemExit(f"Wiki inaccessible ({e.code}) : arrêt, rien n'est contourné.")
    quest_titles = {qid: title_of(q.get("wiki")) for qid, q in db["quests"].items()}
    map_titles = {k: title_of(map_wiki.get(k)) for k in db["maps"]}
    titles = sorted({t for t in list(quest_titles.values()) + list(map_titles.values()) if t})
    pages, tiers, failures = {}, {}, []
    stale = set() if refresh else changed(titles)
    print(f"{len(stale)} pages modifiées sur le wiki depuis la dernière fois")

    def one(t):
        try:
            return t, fetch_page(t, refresh or t in stale)
        except Exception as e:
            failures.append(f"{t}: {e}")
            return t, None

    with ThreadPoolExecutor(4) as ex:
        for t, html in ex.map(one, titles):
            pages[t] = parse(html) if html else None
            tiers[t] = tier(html) if html else None

    downloads = {}  # url -> vault-relative path (first owner names the file; twins share it)

    def local(url, path):
        return downloads.setdefault(url, path)

    (ROOT / "_data" / "paliers.json").write_text(json.dumps({q: tiers[t] for q, t in quest_titles.items() if tiers.get(t)}, separators=(",", ":")), encoding="utf-8")
    quests = {}
    for qid, t in quest_titles.items():
        p = pages.get(t)
        if not p:
            continue
        photos = []
        for i, ph in enumerate(p.photos[:12]):
            photos.append({"img": local(ph["url"], f"_data/images/wiki/quetes/{qid}-{i + 1}.{ext_of(ph['url'])}"), "url": ph["url"], "cap": ph["cap"]})
        if p.guide or photos:
            quests[qid] = {"guide": p.guide, "photos": photos}
    maps = {}
    for key, t in map_titles.items():
        p = pages.get(t)
        if not p:
            continue
        ex_list = []
        for e in p.extracts():
            ph = [{"img": local(u, f"_data/images/wiki/cartes/{key}-{slug(e['n'])}-{i + 1}.{ext_of(u)}"), "url": u, "cap": ""}
                  for i, u in enumerate(e["urls"][:3])]
            ex_list.append({"n": e["n"], "txt": e["txt"], "photos": ph})
        if ex_list:
            maps[key] = {"extracts": ex_list}

    # the wiki's picture server refuses automated downloads (403): only try when asked; the app shows the remote picture
    # in your browser otherwise, like the wiki page itself does
    todo = {u: ROOT / p for u, p in downloads.items() if not (ROOT / p).exists()} if "--images" in sys.argv else {}
    print(f"{len(todo)} images à télécharger…")

    def dl(item):
        u, path = item
        try:
            data = polite_get(u)
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)
        except Exception as e:
            failures.append(f"{path.name}: {e}")

    with ThreadPoolExecutor(4) as ex:
        list(ex.map(dl, todo.items()))
    # a local copy only when it exists; otherwise the app uses "url"
    for ph in [ph for q in quests.values() for ph in q["photos"]] + [ph for m in maps.values() for e in m["extracts"] for ph in e["photos"]]:
        if not (ROOT / ph["img"]).exists():
            del ph["img"]
    OUT.write_text(json.dumps({"date": time.strftime("%Y-%m-%d"), "quests": quests, "maps": maps},
                              ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    nq = len(db["quests"])
    print(f"Quêtes : {sum(1 for q in quests.values() if q['guide'])}/{nq} avec guide, "
          f"{sum(1 for q in quests.values() if q['photos'])}/{nq} avec photos ; "
          f"cartes : {len(maps)}/{len(db['maps'])} avec extractions ({sum(len(m['extracts']) for m in maps.values())} extractions) ; "
          f"{len(downloads)} images référencées ; {len(failures)} échecs" + (f" (ex. {failures[0]})" if failures else ""))


def self_test():
    cell = lambda k, v: f'<td class="va-infobox-label" title="" style="">{k}</td><td></td><td class="va-infobox-content" style="">{v}</td>'
    assert tier(cell("Given by", "Skier") + cell("Loyalty level", "3") + cell("LL3 quests completed", " 5")) == [3, 5]
    assert tier(cell("Loyalty level", "<b>1</b>")) == [1, 0] and tier(cell("Given by", "Skier")) is None
    sample = """
<h2><span class="mw-headline" id="Objectives">Objectives</span></h2><p>Not this.</p>
<h2><span class="mw-headline" id="Guide">Guide</span><span class="mw-editsection">[<a>edit</a>]</span></h2>
<table class="wikitable"><tr><th><img width="64" data-src="https://x/images/a/ab/Icon.png/revision/latest?cb=1"></th></tr></table>
<p>Go to the <a>dorms</a> room 114.<sup class="reference">[1]</sup></p>
<ul><li>Use the key.</li></ul>
<ul class="gallery mw-gallery-packed"><li class="gallerybox"><div class="thumb"><img width="300"
 src="data:image/gif;base64,R0" data-src="https://x/images/a/ab/Spot.png/revision/latest/scale-to-width-down/300?cb=42"></div>
<div class="gallerytext">The safe</div></li></ul>
<h2><span class="mw-headline" id="Extractions">Extractions</span></h2>
<table class="wikitable sortable"><tbody><tr><th>Extraction</th><th>Name</th><th>Faction</th><th>Requirements</th><th>Notes</th></tr>
<tr><th><img width="240" data-src="https://x/images/8/82/Gate.png/revision/latest/scale-to-width-down/240?cb=7"></th>
<th>Administration Gate</th><td>Scav</td><td>-</td><td>Near the gate</td></tr></tbody></table>
<h2><span class="mw-headline" id="Trivia">Trivia</span></h2><p>Nope.</p>"""
    p = parse(sample)
    assert p.guide == ["Go to the dorms room 114.", "Use the key."], p.guide
    assert p.photos == [{"url": "https://x/images/a/ab/Spot.png/revision/latest/scale-to-width-down/1600?cb=42", "cap": "The safe"}], p.photos
    ex = p.extracts()
    assert ex == [{"n": "Administration Gate", "txt": "Scav · Near the gate",
                   "urls": ["https://x/images/8/82/Gate.png/revision/latest/scale-to-width-down/1600?cb=7"]}], ex
    assert ext_of("https://x/images/8/82/Gate.png/revision/latest?cb=7") == "png"
    assert title_of("https://escapefromtarkov.fandom.com/wiki/Postman_Pat_-_Part_1") == "Postman_Pat_-_Part_1"
    ans = {"normalized": [{"from": "A_B", "to": "A B"}], "redirects": [{"from": "A B", "to": "C"}],
           "pages": {"1": {"title": "C", "revisions": [{"timestamp": "1970-01-01T00:01:40Z"}]}, "2": {"title": "D"}}}
    assert edited(ans, {"A_B": 50, "D": 50}) == {"A_B"} and edited(ans, {"A_B": 100}) == set()
    print("self-test OK")


if __name__ == "__main__":
    if "--test" in sys.argv:
        self_test()
    else:
        main("--refresh" in sys.argv)
