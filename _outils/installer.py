"""First installation of Druzhina, started by Installer.bat: Python modules, game data, desktop shortcut, then the app.
Safe to run again: it only downloads what is missing or new, and never touches "Mon profil" (my settings and progress).

    python _outils/installer.py            (--essai: no shortcut, no window)
"""
import subprocess, sys, time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TOOLS = ROOT / "_outils"
SHORTCUT = """$s = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path ([Environment]::GetFolderPath('Desktop')) 'Druzhina.lnk'))
$s.TargetPath = $args[0]; $s.Arguments = '"' + $args[1] + '"'; $s.WorkingDirectory = $args[2]; $s.IconLocation = $args[3]; $s.Save()"""


def steps(py=sys.executable):
    """(what is shown, command, needed): a needed step that fails stops the installation."""
    tool = lambda name, *a: [py, "-I", "-X", "utf8", str(TOOLS / name), *a]
    return [("Modules Python", [py, "-m", "pip", "install", "--quiet", "--disable-pip-version-check", "-r", str(TOOLS / "requirements.txt")], True),
            ("Données du jeu et images (tarkov.dev), le plus long", tool("import_tarkov.py", "--refresh"), True),
            ("Guides des quêtes (wiki)", tool("import_wiki.py"), False),
            ("Histoire et modificateurs de saison (wiki)", tool("import_histoire.py"), False),
            ("Assemblage", tool("import_tarkov.py"), True)]  # again, offline: the quests' loyalty levels come from the wiki


def shortcut(pyw):
    ps = f"& {{ {SHORTCUT} }} " + " ".join("'" + str(a).replace("'", "''") + "'" for a in (pyw, TOOLS / "lancer_app.py", ROOT, ROOT / "_app" / "bogatyr.ico"))
    return subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command", ps]).returncode == 0


def main(trial):
    if sys.version_info < (3, 11):
        return "Python 3.11 ou plus récent est nécessaire : https://www.python.org/downloads/"
    (ROOT / "Mon profil").mkdir(exist_ok=True)
    todo = steps()
    for n, (label, cmd, needed) in enumerate(todo, 1):
        print(f"\n[{n}/{len(todo)}] {label}…", flush=True)
        t = time.time()
        if subprocess.run(cmd, cwd=ROOT).returncode:
            if needed:
                return f"Échec : {label}. Vérifie ta connexion puis relance Installer.bat, il reprendra où il en était."
            print("  Étape sautée (site injoignable ?) : l'appli réessaiera toute seule chaque jour.")
        print(f"  {time.time() - t:.0f} s", flush=True)
    if trial:
        return None
    pyw = Path(sys.executable).with_name("pythonw.exe")
    pyw = pyw if pyw.exists() else Path(sys.executable)
    print("\nRaccourci « Druzhina » posé sur le bureau." if shortcut(pyw) else "\nRaccourci non créé : lance _outils/lancer_app.py.")
    subprocess.Popen([str(pyw), str(TOOLS / "lancer_app.py")], cwd=ROOT)


if __name__ == "__main__":
    if "--test" in sys.argv:
        s = steps("py")
        assert [c[0] for _, c, _ in s] == ["py"] * len(s) and all(Path(p).exists() for _, c, _ in s for p in c if p.endswith((".py", ".txt")))
        print("installer self-test OK")
        sys.exit()
    error = main("--essai" in sys.argv)
    print(f"\n{error}" if error else "\nInstallation terminée.")
    sys.exit(bool(error))
