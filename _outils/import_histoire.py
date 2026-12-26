"""Story chapters (1.0 storyline) from the EFT wiki: tarkov.dev and TarkovTracker do not have them.

Writes _data/histoire.json: per chapter its description, how it unlocks, objectives (main, sub, optional, maps) and
guide. English texts: the app shows them through _data/wiki-fr.json like the other wiki texts (fusion_traduction.py).
Source: escapefromtarkov.fandom.com (MediaWiki API, wikitext), CC BY-SA 3.0, personal offline use.

    python -I -X utf8 _outils/import_histoire.py [--refresh]
    python -I -X utf8 _outils/import_histoire.py --test
"""
import json, re, sys, time, urllib.parse
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from import_wiki import CACHE, changed, polite_get  # same polite client and cache as the quest guides

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "_data" / "histoire.json"
SEASON = ROOT / "_outils" / "saison.json"  # current season: wiki page, French effects, suggested builds
API = "https://escapefromtarkov.fandom.com/api.php?action=parse&page={}&prop=wikitext|links&format=json&redirects=1"
INDEX = "Story_chapters"
NOT_CHAPTERS = {"Endings", "Escape from Tarkov"}
# the game's French chapter names (seen on the player's pictures); the others go through the translation
FR = {"Tour": "Excursion", "Falling Skies": "Tombé du ciel", "Blue Fire": "Flammes bleues",
      "Accidental Witness": "Témoin accidentel", "Batya": "Batya", "Boreas": "Boreas"}
MAPS = {"Customs": "customs", "Woods": "woods", "Shoreline": "shoreline", "Interchange": "interchange",
        "Lighthouse": "lighthouse", "Factory": "factory", "Reserve": "reserve", "Streets of Tarkov": "streets-of-tarkov",
        "Ground Zero": "ground-zero", "The Lab": "the-lab", "The Labyrinth": "the-labyrinth", "Terminal": "terminal"}


def cache_file(title):
    return CACHE / ("histoire_" + re.sub(r"[^\w.-]", "_", title) + ".json")


def wikitext(title, refresh):
    f = cache_file(title)
    if f.exists() and not refresh:
        return json.loads(f.read_text(encoding="utf-8"))
    d = json.loads(polite_get(API.format(urllib.parse.quote(title)))).get("parse") or {}
    out = {"text": (d.get("wikitext") or {}).get("*", ""), "links": [l["*"] for l in d.get("links") or [] if l.get("ns") == 0]}
    CACHE.mkdir(parents=True, exist_ok=True)
    f.write_text(json.dumps(out, ensure_ascii=False), encoding="utf-8")
    return out


def clean(s):
    """Wiki markup → plain text."""
    s = re.sub(r"<ref[^>]*>.*?</ref>|<ref[^>]*/>", "", s, flags=re.S)
    s = re.sub(r"\[\[(?:[^|\]]*\|)?([^\]]*)\]\]", r"\1", s)  # [[page|text]] → text
    s = re.sub(r"\{\{[^{}]*\}\}", "", s)
    s = re.sub(r"<[^>]+>", "", s)
    s = s.replace("'''", "").replace("''", "")
    return re.sub(r"\s+", " ", s).strip()


def section(text, name, level=2):
    eq = "=" * level
    m = re.search(rf"^{eq}\s*{re.escape(name)}\s*{eq}\s*$(.*?)(?=^{eq}[^=]|\Z)", text, re.M | re.S)
    return m.group(1) if m else ""


def maps_in(raw):
    """Maps an objective names: linked ([[Customs]]) or plain ("on Customs"), case-sensitive (a "factory" is a building)."""
    return sorted({MAPS[n] for n in MAPS if re.search(r"\[\[" + re.escape(n) + r"(\||\]\])|(?<![\w-])" + re.escape(n) + r"(?![\w-])", raw)})


def req_text(raw):
    """How the chapter unlocks: plain lines and bullets, without the picture galleries."""
    raw = re.sub(r"<gallery.*?</gallery>", "", raw, flags=re.S)
    lines = [clean(re.sub(r"^\*+\s*", "", l)) for l in raw.splitlines() if l.strip() and not re.match(r"\s*(File:|<li|</li|\{\||\||!)", l)]
    return " ; ".join(l for l in lines if l)[:600]


def parse_chapter(title, text):
    desc = re.search(r"\{\{quote\|(.*?)\}\}", section(text, "Description"), re.S)
    objs = []
    for line in section(text, "Objectives").splitlines():
        m = re.match(r"^(\*+)\s*(.*)", line)
        if not m:
            continue
        raw = m.group(2)
        opt = bool(re.match(r"\(\s*''Optional''\s*\)|\(Optional\)", raw))
        t = clean(re.sub(r"^\(\s*(?:'')?Optional(?:'')?\s*\)\s*", "", raw))
        if t:
            objs.append({"t": t, "sub": len(m.group(1)) > 1, "opt": opt, "maps": maps_in(raw)})
    guide = []
    for m in re.finditer(r"^===\s*(.*?)\s*===\s*$(.*?)(?=^==|\Z)", section(text, "Guide"), re.M | re.S):
        paras = [clean(p) for p in m.group(2).split("\n")
                 if p.strip() and not re.match(r"\s*(\{\||\||!|<li|<gallery|</|File:|\*|\{\{)", p)]
        paras = [p for p in paras if len(p) > 20][:4]
        if paras:
            guide.append({"h": clean(m.group(1)).strip("= "), "p": paras})  # "====Sub====" headings keep extra "="
    return {"id": re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-"), "en": re.sub(r"\s*\(story chapter\)$", "", title),
            "fr": FR.get(title), "desc": clean(desc.group(1)) if desc else "",
            "req": req_text(section(text, "Requirements")),
            "objs": objs, "guide": guide, "maps": sorted({k for o in objs for k in o["maps"]} | set(maps_in(section(text, "Guide")))),
            "wiki": "https://escapefromtarkov.fandom.com/wiki/" + urllib.parse.quote(title.replace(" ", "_"))}


def norm(s):
    return re.sub(r"[^a-z0-9]+", " ", (s or "").lower()).strip()


TALK = re.compile(r"(talk|tell|ask|report|return|wait|contact|hand over|bring|give|pay|reach loyalty|obtain .* level)\b", re.I)
TRADERS = {"mechanic", "prapor", "therapist", "skier", "peacekeeper", "ragman", "jaeger", "fence", "lightkeeper", "ref"}


def guide_of(chapter, obj):
    """Index of the guide section about this objective: its heading is the objective, or lists it among
    "A/B" headings; else a heading that starts with the objective's words."""
    t = norm(obj["t"])
    if not t:
        return None
    for i, g in enumerate(chapter["guide"]):
        if t in {norm(x) for x in g["h"].split("/")}:
            return i
    for i, g in enumerate(chapter["guide"]):
        if len(t) > 12 and norm(g["h"]).startswith(t):
            return i
    return None


def place_objectives(chapters):
    """An objective (or its guide paragraph) naming a place of its map gets that place's position, marked approximate:
    the wiki gives no coordinates. The longest name wins ("Post Office" over "Office"); Cyrillic-only names are skipped."""
    labels = {}
    for k in set(MAPS.values()):
        f = ROOT / "_data" / "cartes" / f"{k}.markers.json"
        if f.exists():
            labels[k] = [l for l in json.loads(f.read_text(encoding="utf-8")).get("labels") or []
                         if len(norm(l.get("en"))) >= 4 and norm(l.get("en")) not in TRADERS]
    n = 0
    for c in chapters:
        for o in c["objs"]:
            g = guide_of(c, o)
            if g is not None:
                o["g"] = g  # the app shows this guide section under the objective (QCM 14)
            if TALK.match(o["t"]):
                continue  # a talk with a trader happens in the menu, not on a map
            text = o["t"] + " " + (" ".join(c["guide"][g]["p"]) if g is not None else "")
            # the chapter's maps too: a place name found in the guide is specific enough
            # a map the objective itself names wins ("… marked … on Woods"); else the guide's or the chapter's maps
            own = set(o["maps"]) | set(maps_in(o["t"]))
            maps = sorted(own or (set(maps_in(text)) | (set(c.get("maps") or []) if g is not None else set())))
            found = [(len(norm(l["en"])), k, l) for k in maps for l in labels.get(k, [])
                     if re.search(r"(?<![a-z0-9])" + re.escape(norm(l["en"])) + r"(?![a-z0-9])", norm(text))]
            if found:
                _, k, l = max(found, key=lambda x: x[0])
                o["pos"] = {"map": k, "x": l["x"], "y": l["y"], "near": l.get("t") or l["en"]}
                n += 1
    return n


# spots the wiki describes without a place name the maps know: (map, marker text on that map, what to show)
KNOWN_SPOTS = {
    # Tour: the intercom at the watchtower in front of the Terminal, Shoreline's south-east corner, by the Terminal transit
    "Locate the entrance to the port Terminal": ("shoreline", "Transit → Terminal", "interphone devant le Terminal"),
    "Find a way to contact the soldiers at the Terminal": ("shoreline", "Transit → Terminal", "interphone devant le Terminal"),
    "Use the intercom to contact the port garrison": ("shoreline", "Transit → Terminal", "interphone devant le Terminal"),
}


def place_known(chapters):
    """Objectives of KNOWN_SPOTS get the position of their map marker (they win over a guessed place)."""
    n = 0
    for c in chapters:
        for o in c["objs"]:
            spot = KNOWN_SPOTS.get(o["t"])
            if not spot:
                continue
            f = ROOT / "_data" / "cartes" / f"{spot[0]}.markers.json"
            if not f.exists():
                continue
            m = next((m for m in json.loads(f.read_text(encoding="utf-8"))["markers"] if m["t"] == spot[1]), None)
            if m:
                o["pos"] = {"map": spot[0], "x": m["x"], "y": m["y"], "near": spot[2]}
                n += 1
    return n


def season_mods(text):
    """Personal modifiers of a season page: [name, points, English effect]; bonuses cost points (< 0), penalties give some."""
    rows = re.findall(r"\n\|\[\[File:[^\n]*\n\|([^\n]+)\n\|((?:(?!\n\|).)*)\n\|<font[^>]*>([+-]\d+)</font>", text, re.S)
    return [[clean(n).strip(), int(p), " / ".join(clean(x) for x in e.split("\n") if x.strip())] for n, e, p in rows]


def main(refresh):
    titles = [t for t in wikitext(INDEX, refresh or bool(changed([INDEX], cache_file)))["links"] if t not in NOT_CHAPTERS]
    stale = set() if refresh else changed(titles, cache_file)
    chapters = []
    for t in titles:
        page = wikitext(t, refresh or t in stale)
        if "story chapter" in page["text"] or "Story chapters" in page["text"]:
            chapters.append(parse_chapter(t, page["text"]))
    if not chapters:
        raise SystemExit("aucun chapitre lu : le wiki a changé ?")
    place_objectives(chapters)
    place_known(chapters)
    # the points may move with a hotfix: read again when the page is edited; an unreadable page keeps the last good list
    season = json.loads(SEASON.read_text(encoding="utf-8"))["page"]
    mods = season_mods(wikitext(season, refresh or bool(changed([season], cache_file)))["text"])
    if not mods and OUT.exists():
        mods = json.loads(OUT.read_text(encoding="utf-8")).get("mods") or []
    OUT.write_text(json.dumps({"date": time.strftime("%Y-%m-%d"), "chapitres": chapters, "mods": mods}, ensure_ascii=False, indent=1), encoding="utf-8")
    return len(chapters), sum(len(c["objs"]) for c in chapters)


def self_test():
    row = '|-\n|[[File:A.png|60x60px]]\n|Heavy\n|Slower by 5%\nCarries [[Weight|more]]\n|<font color="red">-2</font>\n|\n'
    assert season_mods(row + "|-\n|[[File:B.png]]\n|Global\n|No points\n" + row.replace("Heavy", "Bad").replace("-2", "+3")) == \
        [["Heavy", -2, "Slower by 5% / Carries more"], ["Bad", 3, "Slower by 5% / Carries more"]]
    ch = {"guide": [{"h": "Figure out where Kozlov lived/Read the note on Kozlov's door", "p": ["x"]}, {"h": "Ask the traders about Anastasia", "p": []}]}
    assert guide_of(ch, {"t": "Read the note on Kozlov's door"}) == 0 and guide_of(ch, {"t": "Ask the traders about Anastasia"}) == 1
    assert guide_of(ch, {"t": "Something else"}) is None
    assert clean("Hand over [[Dogtag|PMC dogtag]]s to [[Prapor]] <font color=\"red\">x</font>") == "Hand over PMC dogtags to Prapor x"
    text = """==Description==
{{quote|I got left on my own.}}
==Requirements==
Added on start.
==Objectives==
* Escape [[Ground Zero]]
** (''Optional'') Collect 250,000 [[Roubles]] on [[Streets of Tarkov|the streets]]
==Guide==
===Escape Ground Zero===
Finish the tutorial raid by extracting via Klimov Street.
{|class="wikitable"
|cell
"""
    c = parse_chapter("Tour", text)
    assert req_text("Visit one of:\n* Mattress on [[Customs]]\n<gallery>\nFile:A.png|map\n</gallery>\n* Radome") == "Visit one of: ; Mattress on Customs ; Radome"
    assert c["fr"] == "Excursion" and c["desc"] == "I got left on my own." and c["req"] == "Added on start."
    assert c["objs"] == [{"t": "Escape Ground Zero", "sub": False, "opt": False, "maps": ["ground-zero"]},
                         {"t": "Collect 250,000 Roubles on the streets", "sub": True, "opt": True, "maps": ["streets-of-tarkov"]}], c["objs"]
    assert c["guide"] == [{"h": "Escape Ground Zero", "p": ["Finish the tutorial raid by extracting via Klimov Street."]}]
    assert c["maps"] == ["ground-zero", "streets-of-tarkov"]
    assert maps_in("Find Kozlov's room on Customs") == ["customs"] and maps_in("the old factory building") == []
    assert norm("Post Office!") == "post office" and norm("ТАРЗДРАВ") == ""
    print("histoire self-test OK")


if __name__ == "__main__":
    if "--test" in sys.argv:
        self_test()
    else:
        print("%d chapitres, %d objectifs" % main("--refresh" in sys.argv))
