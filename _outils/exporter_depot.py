"""Copies Druzhina's code (not the vault's personal data) into a separate git repository, anonymised.
The vault stays the source of truth; this writes a clean tree the public/private repo can commit.
    python -I -X utf8 _outils/exporter_depot.py <repo folder>
    python -I -X utf8 _outils/exporter_depot.py --test
Refuses to export when a copied file holds something that names the user on this machine (Windows account,
home folder, git e-mail): those values are read here at run time, never written in the code."""
import json, os, re, shutil, subprocess, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
# what the repo carries: the app's code and sources, its built page, hand-made translations and fonts
KEEP = ["_outils/*.py", "_outils/requirements.txt", "_outils/blason/blason.svg", "_outils/*.ps1", "_outils/*.json", "_outils/tarkov-db/src", "_outils/tarkov-db/*.mjs",
        "_outils/tarkov-db/package.json", "_outils/tarkov-db/package-lock.json", "_app",
        "_data/wiki-fr.json", "_data/lieux-fr.json", "_data/polices"]
# the vault's icons are the game's Bogatyr patch: the repo gets Druzhina's own crest under the same names
CREST = {"_app/icone-192.png", "_app/icone-512.png", "_app/bogatyr.ico"}
SKIP = re.compile(r"__pycache__|node_modules|\.pyc$|^_app/icones/")  # icones: cut from the game's pictures, no longer used


def personal_strings():
    """What would name the user, read from this machine (lower-case, 4 characters or more)."""
    found = {os.environ.get("USERNAME", ""), Path.home().name, str(Path.home()), str(Path.home()).replace("\\", "/")}
    try:
        mail = subprocess.run(["git", "config", "user.email"], capture_output=True, text=True, cwd=ROOT).stdout.strip()
        found |= {mail, mail.split("@")[0]}
    except OSError:
        pass
    return sorted({s.lower() for s in found if len(s) >= 4})


def files():
    for pat in KEEP:
        for p in ROOT.glob(pat):
            for f in ([p] if p.is_file() else sorted(p.rglob("*"))):
                if f.is_file() and not SKIP.search(f.relative_to(ROOT).as_posix()):
                    yield f


def source(f):
    return ROOT / "_outils" / "blason" / f.name if f.relative_to(ROOT).as_posix() in CREST else f


def leaks(text, bad):
    low = text.lower()
    return [b for b in bad if b in low]


def export(dest):
    sys.path.insert(0, str(Path(__file__).resolve().parent))  # python -I leaves the script's folder out
    import zero_contact
    touch = zero_contact.problems(zero_contact.sources())
    if touch:
        sys.exit("Publication refusée, le jeu serait touché :\n" + "\n".join(touch))
    dest = Path(dest)
    bad, problems, n = personal_strings(), [], 0
    for f in files():
        rel = f.relative_to(ROOT)
        data = source(f).read_bytes()
        if f.suffix in {".py", ".ps1", ".json", ".js", ".mjs", ".css", ".html", ".md", ".svg", ".txt"}:
            hit = leaks(data.decode("utf-8", "replace"), bad)
            if hit:
                problems.append(f"{rel}: {len(hit)} mention(s) personnelle(s)")
                continue
        out = dest / rel
        out.parent.mkdir(parents=True, exist_ok=True)
        if not out.exists() or out.read_bytes() != data:
            out.write_bytes(data)
        n += 1
    # files the vault no longer has are dropped from the repo copy (only inside the exported folders)
    kept = {f.relative_to(ROOT).as_posix() for f in files()}
    for top in ("_outils", "_app", "_data"):
        for f in (dest / top).rglob("*") if (dest / top).exists() else []:
            if f.is_file() and f.relative_to(dest).as_posix() not in kept:
                f.unlink()
    return n, problems


def self_test():
    assert leaks("path C:\\Users\\Someone\\x", ["c:\\users\\someone"]) == ["c:\\users\\someone"]
    assert leaks("nothing here", ["someone"]) == []
    assert all(len(s) >= 4 for s in personal_strings())
    names = {f.relative_to(ROOT).as_posix() for f in files()}
    assert not any(n.startswith(("Mon profil", "Catalogue", "_data/cache")) or n.endswith(".token") for n in names)
    assert "_outils/serveur_app.py" in names and "_app/index.html" in names
    assert CREST <= names and all(source(ROOT / c).read_bytes() != (ROOT / c).read_bytes() for c in CREST)  # never the game's art
    print("export self-test OK")


if __name__ == "__main__":
    if "--test" in sys.argv:
        self_test()
    else:
        n, problems = export(sys.argv[1])
        print(f"{n} fichiers exportés")
        if problems:
            print("Non exportés (à anonymiser d'abord) :\n  " + "\n  ".join(problems))
            sys.exit(1)
