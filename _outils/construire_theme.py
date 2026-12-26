"""Build .obsidian/themes/Tarkov/theme.css = source.css + embedded fonts (Barlow, Rajdhani: SIL OFL 1.1).

    python -I -X utf8 _outils/construire_theme.py
Fonts are read from _data/polices/*.woff2 (downloaded once from Google Fonts, latin subset).
"""
import base64
from pathlib import Path

VAULT = Path(__file__).resolve().parents[1]
THEME = VAULT / ".obsidian" / "themes" / "Tarkov"
FONTS = VAULT / "_data" / "polices"
# file stem -> (family, weight)
FACES = {"barlow-400": ("Barlow", 400), "barlow-600": ("Barlow", 600), "barlow-700": ("Barlow", 700),
         "rajdhani-500": ("Rajdhani", 500), "rajdhani-600": ("Rajdhani", 600), "rajdhani-700": ("Rajdhani", 700)}


def main():
    faces = []
    for stem, (family, weight) in FACES.items():
        data = base64.b64encode((FONTS / f"{stem}.woff2").read_bytes()).decode()
        faces.append(f'@font-face {{ font-family: "{family}"; font-weight: {weight}; font-style: normal; font-display: swap; '
                     f'src: url(data:font/woff2;base64,{data}) format("woff2"); }}')
    css = "\n".join(faces) + "\n\n" + (THEME / "source.css").read_text("utf-8")
    (THEME / "theme.css").write_text(css, "utf-8")
    (THEME / "manifest.json").write_text('{\n  "name": "Tarkov",\n  "version": "1.0.0",\n  "minAppVersion": "1.5.0",\n'
                                         '  "author": "Coffre Tarkov (local)"\n}\n', "utf-8")
    print(f"theme.css : {len(css) // 1024} Ko ({len(faces)} polices)")


if __name__ == "__main__":
    main()
