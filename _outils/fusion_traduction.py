"""Merges the French translations of the wiki texts (lots translated by sub-agents) into _data/wiki-fr.json.

Input: a folder with textes.json (list of English texts, the index is the id) and lotN.fr.json ({id: French}).
Map names are made uniform with the base's French names (agents left some in English, or took the quest
"Reserve" = "Garde-manger" for the map). Texts already in wiki-fr.json are kept unless retranslated.

    python -I -X utf8 _outils/fusion_traduction.py --manquants <folder>   (writes <folder>/textes.json: texts still in English)
    python -I -X utf8 _outils/fusion_traduction.py <folder>
    python -I -X utf8 _outils/fusion_traduction.py --test
"""
import glob, json, re, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "_data" / "wiki-fr.json"
# English or stray French map name -> the game's French name (as in db.json maps)
MAPS = [("Streets of Tarkov", "Rues de Tarkov"), ("Ground Zero", "Point zéro"), ("Customs", "Douanes"),
        ("Woods", "Bois"), ("Shoreline", "Littoral"), ("Interchange", "Échangeur"), ("Lighthouse", "Phare"),
        ("Factory", "Usine"), ("Reserve", "Base militaire"), ("Réserve", "Base militaire"),
        ("Garde-manger", "Base militaire"), ("The Lab", "Le labo"), ("Labs", "Le labo"), ("Laboratoire", "Le labo")]
PATS = [(re.compile(r"(?<![\w-])" + re.escape(en) + r"(?![\w-])"), fr) for en, fr in MAPS]


def fix_maps(fr, en):
    """Map names only, case-sensitive (lowercase "factory"/"lighthouse" are buildings, not the maps).
    "Garde-manger" is the quest named "Reserve": kept only when the English names that quest ("Reserve" in quotes)."""
    for pat, name in PATS:
        if pat.pattern.startswith("(?<![\\w-])Garde") and re.search(r"[\"“]Reserve[\"”]", en):
            continue
        fr = pat.sub(name, fr)
    return fr


def shown_texts(wiki):
    """Every wiki text the app passes through wfr(): quest guides, photo captions, extract notes."""
    t = []
    for q in (wiki.get("quests") or {}).values():
        t += list(q.get("guide") or []) + [p["cap"] for p in q.get("photos") or [] if p.get("cap")]
    for m in (wiki.get("maps") or {}).values():
        for e in m.get("extracts") or []:
            t += [e["txt"]] if e.get("txt") else []
            t += [p["cap"] for p in e.get("photos") or [] if p.get("cap")]
    return list(dict.fromkeys(x for x in t if x.strip()))


def story_texts(story):
    """Story chapters (import_histoire.py): description, unlock, objectives, guide."""
    t = []
    for c in story.get("chapitres") or []:
        t += [c.get("en") if not c.get("fr") else "", c.get("desc", ""), c.get("req", "")] + [o["t"] for o in c.get("objs") or []]
        t += [g["h"] for g in c.get("guide") or []] + [p for g in c.get("guide") or [] for p in g["p"]]
    return [x for x in t if x and x.strip()]


def item_place_texts():
    """Where-to-find sentences of the item pages opened in the app (serveur_app.item_locations cache)."""
    t = []
    for f in (ROOT / "_data" / "cache" / "wiki-objets").glob("*.json"):
        t += json.loads(f.read_text(encoding="utf-8")).get("texte") or []
    return t


def missing(folder):
    """Texts the daily wiki refresh added since the last translation: the list a translator fills in lot*.fr.json."""
    wiki = json.loads((ROOT / "_data" / "wiki.json").read_text(encoding="utf-8"))
    story = ROOT / "_data" / "histoire.json"
    texts = shown_texts(wiki) + (story_texts(json.loads(story.read_text(encoding="utf-8"))) if story.exists() else []) + item_place_texts()
    done = json.loads(OUT.read_text(encoding="utf-8")) if OUT.exists() else {}
    todo = [t for t in dict.fromkeys(texts) if t not in done]
    Path(folder).mkdir(parents=True, exist_ok=True)
    (Path(folder) / "textes.json").write_text(json.dumps(todo, ensure_ascii=False, indent=0), encoding="utf-8")
    return len(todo)


def merge(folder):
    texts = json.loads((Path(folder) / "textes.json").read_text(encoding="utf-8"))
    out = json.loads(OUT.read_text(encoding="utf-8")) if OUT.exists() else {}
    n = 0
    for f in sorted(glob.glob(str(Path(folder) / "lot*.fr.json"))):
        for i, fr in json.loads(Path(f).read_text(encoding="utf-8")).items():
            en = texts[int(i)]
            if fr and fr.strip():
                out[en] = fix_maps(fr.strip(), en)
                n += 1
    OUT.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    return n, len(texts)


def self_test():
    assert fix_maps("Allez à Customs puis Woods.", "") == "Allez à Douanes puis Bois."
    assert fix_maps("Sur la carte Garde-manger", "On Reserve") == "Sur la carte Base militaire"
    assert fix_maps("La quête Garde-manger", 'Complete the "Reserve" quest') == "La quête Garde-manger"
    assert fix_maps("passer de Douanes à Garde-manger", "In this quest you transit from Customs to Reserve") == "passer de Douanes à Base militaire"
    assert fix_maps("dans la factory", "") == "dans la factory"  # building, not the map
    assert fix_maps("Streets of Tarkov", "") == "Rues de Tarkov"
    w = {"quests": {"q": {"guide": ["A", " "], "photos": [{"cap": "B"}, {"cap": ""}]}}, "maps": {"m": {"extracts": [{"txt": "A", "photos": [{"cap": "C"}]}]}}}
    assert shown_texts(w) == ["A", "B", "C"], shown_texts(w)
    st = {"chapitres": [{"en": "The Ticket", "fr": None, "desc": "D", "req": "", "objs": [{"t": "O"}], "guide": [{"h": "H", "p": ["P"]}]},
                        {"en": "Tour", "fr": "Excursion", "desc": "", "req": "R", "objs": [], "guide": []}]}
    assert story_texts(st) == ["The Ticket", "D", "O", "H", "P", "R"], story_texts(st)
    print("fusion self-test OK")


if __name__ == "__main__":
    if "--test" in sys.argv:
        self_test()
    elif "--manquants" in sys.argv:
        print("%d texte(s) à traduire" % missing(sys.argv[-1]))
    else:
        print("%d traductions fusionnées pour %d textes" % merge(sys.argv[1]))
