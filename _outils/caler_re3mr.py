"""RE3MR's map renders (reemr.se, CC BY-NC-SA 4.0) turned into one consistent set of map pictures for the app.

Every picture is warped into the frame of the tarkov.dev plan the app already uses (fractions 0..1 of the plan): top-down,
north up, cropped to the playable area (RE3MR's titles and legends fall outside), same colour grading for all maps.
The app then places every marker the same way on every map.

Landmarks: an extract's (or a named place's) position on the plan (from <map>.markers.json) and the same spot picked by eye
on a 1400 px wide preview of RE3MR's picture. Top-down renders get an affine fit; renders drawn in perspective get a
homography (RANSAC drops a badly picked landmark).

    python -I -X utf8 _outils/caler_re3mr.py            # warp all, write _data/cartes/re3mr/<map>.webp + calage.json
    python -I -X utf8 _outils/caler_re3mr.py --apercu   # also _data/cartes/re3mr/controle-<map>.jpg with the extracts drawn
"""
import json, sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageEnhance

Image.MAX_IMAGE_PIXELS = None
ROOT = Path(__file__).resolve().parent.parent
DIR = ROOT / "_data" / "cartes" / "re3mr"
PREVIEW_W = 1400
OUT_MAX = 4096  # longest side of a warped picture

# map -> (file, method, {extract English name or "@place label": (x, y) on the 1400 px preview})
LANDMARKS = {
    "customs": ("customs.png", "affine", {
        "Administration Gate": (37, 410), "Crossroads": (1358, 401), "Dorms V-Ex": (688, 680), "Trailer Park": (1329, 236),
        "Railroad to Port": (1108, 519), "Smugglers' Boat": (966, 608), "Reserve Checkpoint": (84, 594),
        "Railroad to Tarkov": (1120, 251), "ZB-1011": (95, 296)}),
    "lighthouse": ("lighthouse.png", "affine", {
        "Northern Checkpoint": (805, 58), "Armored Train": (909, 131), "Industrial Zone Gates": (1052, 171),
        "Passage by the Lake": (1227, 292), "Scav Hideout at the Grotto": (735, 395), "Path to Shoreline": (1226, 637),
        "Mountain Pass": (1049, 698), "Hideout Under the Landing Stage": (805, 938), "Side Tunnel": (1011, 968),
        "Southern Road": (1148, 1041)}),
    "ground-zero": ("ground-zero.png", "affine", {
        "Emercom Checkpoint": (835, 150), "Scav Checkpoint (Co-op)": (1057, 172), "Police Cordon V-Ex": (1137, 540),
        "Nakatani Basement Stairs": (1125, 935)}),
    "interchange": ("interchange.jpg", "affine", {
        "Railway Exfil": (78, 115), "Power Station V-Ex": (653, 160), "Path to River (Flare)": (17, 508),
        "Emercom Checkpoint": (687, 654)}),
    # picked on the version with markers (same camera as the clean picture used here)
    "woods": ("woods.jpg", "homography", {
        "Scav Bunker": (425, 158), "Friendship Bridge (Co-Op)": (562, 80), "Bridge V-Ex": (1103, 253),
        "Mountain Stash": (851, 392), "Northern UN Roadblock": (1172, 465), "Eastern Rocks": (1147, 497), "ZB-016": (1020, 505),
        "Old Railway Depot": (1143, 575), "UN Roadblock": (1143, 636), "Scav House": (290, 621), "ZB-014": (250, 535),
        "Power Line Passage (Flare)": (197, 483), "Boat": (488, 615), "Dead Man's Place": (484, 630)}),
    "shoreline": ("shoreline.png", "homography", {
        "Climber's Trail": (676, 70), "Mountain Bunker": (812, 68), "Road to North V-Ex": (906, 62), "Smugglers' Path (Co-op)": (1033, 110),
        "Path to Lighthouse": (254, 150), "Admin Basement": (718, 148), "East Wing Gym Entrance": (749, 160),
        "Road to Customs": (1146, 232), "Tunnel": (230, 392), "Ruined Road": (237, 410), "Railway Bridge": (1303, 397),
        "Pier Boat": (793, 557), "Lighthouse": (886, 546)}),
    # Factory: RE3MR draws its four floors side by side; the ground floor panel is fitted, the others fall outside the frame
    "factory": ("factory.png", "affine", {
        "Gate 3": (693, 140), "Courtyard Gate": (683, 227), "Gate 0": (714, 452), "Med Tent Gate": (1007, 334), "Gate 2": (958, 153)}),
    # The Labyrinth: its two exits and four locks ("#…": a key marker's text, the lock it opens)
    "the-labyrinth": ("the-labyrinth.png", "affine", {
        "The Way Up": (1036, 527), "Ariadne's Path": (660, 778), "#Clé 01": (1222, 290), "#Clé 02": (322, 565),
        "#Clé de la salle des cadavres": (541, 683), "#Clé de la salle d'observation": (722, 686)}),
    # Reserve: drawn in a perspective too strong to straighten (tall buildings lean everywhere): the app uses the plan
    "streets-of-tarkov": ("streets-of-tarkov.png", "homography", {
        "Expo Checkpoint": (762, 183), "Cardinal Apartment Complex Parking": (918, 150), "Stylobate Building Elevator": (1069, 268),
        "Near Kamchatskaya Arch": (665, 320), "Smugglers' Basement": (897, 375), "Klimov Shopping Mall Exfil": (1214, 355),
        "Pinewood Basement (Co-Op)": (1145, 412), "Klimov Street (Flare)": (1270, 405), "Collapsed Crane": (673, 562),
        "Sewer Manhole": (591, 622), "Crash Site": (526, 685), "Sewer River": (1272, 588), "Damaged House": (1227, 715),
        "Ventilation Shaft": (1059, 780), "Primorsky Ave Taxi V-Ex": (885, 790), "Courtyard": (1082, 850)}),
}


# RE3MR legends and insets that fall inside the playable frame: painted over before warping (rectangles on the preview)
MASKS = {
    "shoreline": [(0, 468, 760, 788), (1088, 0, 1400, 236), (0, 0, 300, 112)],
    "streets-of-tarkov": [(0, 0, 292, 420), (290, 38, 418, 238), (0, 790, 300, 891)],
    "woods": [(0, 0, 210, 75)],
    "factory": [(720, 72, 925, 100)],  # the "GROUND FLOOR" title
    # the extract letter tiles around Lighthouse's border
    "lighthouse": [(660, 0, 765, 58), (855, 15, 905, 58), (1045, 15, 1095, 58), (1125, 15, 1220, 58), (660, 375, 708, 420),
                   (660, 625, 708, 672), (660, 935, 708, 985), (958, 1015, 1008, 1062), (1125, 1170, 1232, 1218), (1335, 295, 1385, 342)],
}
# variants drawn on the same plan picture share the warped map
SAME_AS = {"ground-zero-21": "ground-zero", "night-factory": "factory"}


def grade(im):
    """Same look for every map: a touch less saturation, a little contrast, slightly darker (labels stay readable)."""
    im = ImageEnhance.Color(im).enhance(0.82)
    im = ImageEnhance.Contrast(im).enhance(1.06)
    return ImageEnhance.Brightness(im).enhance(0.93)


def main():
    # --seule <map>: redo that map only, the others keep their calibration
    only = sys.argv[sys.argv.index("--seule") + 1] if "--seule" in sys.argv else None
    cal = DIR / "calage.json"
    out = json.loads(cal.read_text(encoding="utf-8")) if only and cal.exists() else {}
    for key, (fname, method, marks) in LANDMARKS.items():
        if only and key != only:
            continue
        meta = json.loads((ROOT / "_data" / "cartes" / f"{key}.markers.json").read_text(encoding="utf-8"))
        pos = {}
        for m in meta["markers"]:
            if m["k"].startswith("ex_") and m.get("en"):
                pos.setdefault(m["en"], (m["x"], m["y"]))
        for lb in meta.get("labels") or []:
            pos.setdefault("@" + lb["t"], (lb["x"], lb["y"]))
        for m in meta["markers"]:
            if m["k"] == "key":  # a lock: "#<the key's name>"
                pos.setdefault("#" + m["t"].replace("🔑", "").strip(), (m["x"], m["y"]))
        src = Image.open(DIR / "orig" / fname).convert("RGBA")
        W, H = src.size
        k = W / PREVIEW_W
        if key in MASKS:
            dr = ImageDraw.Draw(src)
            for x0, y0, x1, y1 in MASKS[key]:
                dr.rectangle([x0 * k, y0 * k, x1 * k, y1 * k], fill=(0, 0, 0, 0))  # see-through: the plan shows there
        names = [n for n in marks if n in pos]
        missing = [n for n in marks if n not in pos]
        if missing:
            print(f"  {key}: repères inconnus ignorés : {missing}")
        f = np.float32([pos[n] for n in names])  # plan fractions
        p = np.float32([[u * k, v * k] for u, v in (marks[n] for n in names)])  # source pixels
        if method == "affine":
            # plain least squares: with few landmarks every one should count
            X = np.hstack([f, np.ones((len(f), 1), np.float32)])
            A = np.linalg.lstsq(X, p, rcond=None)[0].T
            M = np.vstack([A, [0, 0, 1]])
        else:
            M, inl = cv2.findHomography(f, p, cv2.RANSAC, 0.012 * W)
            dropped = [n for n, ok in zip(names, inl.ravel()) if not ok]
            if dropped:
                print(f"  {key}: repères écartés : {dropped}")
        proj = cv2.perspectiveTransform(f.reshape(-1, 1, 2), M).reshape(-1, 2)
        err = np.abs(proj - p).max(axis=1) / k
        # output frame: the plan picture's own aspect, longest side OUT_MAX
        pw, ph = meta["w"], meta["h"]
        ow, oh = (OUT_MAX, round(OUT_MAX * ph / pw)) if pw >= ph else (round(OUT_MAX * pw / ph), OUT_MAX)
        S = np.array([[1 / ow, 0, 0], [0, 1 / oh, 0], [0, 0, 1]])  # output pixel -> plan fraction
        inv = M @ S  # output pixel -> source pixel
        img = cv2.warpPerspective(np.asarray(src), inv, (ow, oh), flags=cv2.INTER_AREA | cv2.WARP_INVERSE_MAP,
                                  borderMode=cv2.BORDER_CONSTANT, borderValue=(0, 0, 0, 0))
        rgba = Image.fromarray(img)
        pic = grade(rgba.convert("RGB"))
        pic.putalpha(rgba.getchannel("A"))  # outside RE3MR's picture: transparent, the app draws the plan underneath
        pic.save(DIR / f"{key}.webp", quality=86, method=6)
        out[key] = {"image": f"_data/cartes/re3mr/{key}.webp", "w": ow, "h": oh, "aff": [0, 1, 0, 0, 0, 1],
                    "methode": method, "ecart_max_px_apercu": round(float(err.max()), 1),
                    "credit": "RE3MR (reemr.se), CC BY-NC-SA 4.0 — redressée et recadrée"}
        print(f"{key}: {method}, {len(names)} repères, écart médian {np.median(err):.1f} px, max {err.max():.1f} px (aperçu 1400)")
        if "--apercu" in sys.argv:
            prev = Image.new("RGB", pic.size, (60, 30, 60))
            prev.paste(pic, (0, 0), pic)
            prev.thumbnail((1400, 1400))
            dr = ImageDraw.Draw(prev)
            for m in meta["markers"]:
                if m["k"].startswith("ex_") or m["k"] == "transit":
                    u, v = m["x"] * prev.width, m["y"] * prev.height
                    dr.ellipse([u - 6, v - 6, u + 6, v + 6], outline=(255, 50, 40), width=2)
            prev.save(DIR / f"controle-{key}.jpg", quality=80)
    for alias, key in SAME_AS.items():
        if key in out:
            out[alias] = out[key]
    (DIR / "calage.json").write_text(json.dumps(out, indent=1, ensure_ascii=False), encoding="utf-8")


if __name__ == "__main__":
    main()
