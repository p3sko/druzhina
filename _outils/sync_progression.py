"""Quest progress kept apart for PvE, PvP and the PvP season, from TarkovTracker.org and what I set by hand in the app.

ZERO CONTACT with the game: none of its files, windows, settings or processes is read or touched, ever
(zero_contact.py checks it). _data/progression.json keeps the quest events collected before 2026-12-22; it no longer grows.
Everything is written to:
  - _data/statuts.json, read live by the app
  - Mon profil/Progression PvE.md, Progression PvP.md, Progression Saison.md (rewritten when something changes)
  - the statut_pve / statut_pvp / statut_saison properties of each quest note (used by Catalogue/Quêtes.base)

Run once:   python _outils/sync_progression.py
Keep alive: pythonw _outils/sync_progression.py --watch   (started at Windows logon by the Startup shortcut)
"""
import glob, hashlib, json, re, sys, time
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
STATE = ROOT / "_data" / "progression.json"
STATUS_OUT = ROOT / "_data" / "statuts.json"  # {mode: {quest id: [status, epoch]}} read live by the tarkov-db plugin
MANUAL = ROOT / "Mon profil" / "statuts-manuels.json"  # same shape, written by the plugin when you set a status by hand
TT_OUT = ROOT / "_data" / "statuts-tarkovtracker.json"  # completions read from your TarkovTracker.org account
TT_TOKENS = ROOT / "Mon profil"  # tarkovtracker-pve.token / -pvp / -saison: one read token per mode (never committed)
TT_API = "https://api.tarkovtracker.org/progress"
HISTORY = ROOT / "_data" / "historique.json"  # {mode: {"YYYY-MM-DD": [level, quests done]}}: one point a day, for the app's chart
TT_TRADERS = ROOT / "_data" / "marchands-tarkovtracker.json"  # {mode: {trader id: loyalty level}} read from TarkovTracker
TT_HIDEOUT = ROOT / "_data" / "planque-tarkovtracker.json"  # {mode: {station id: level built}} read from TarkovTracker
TT_TEAM = ROOT / "_data" / "equipe-tarkovtracker.json"  # {mode: [{name, active: [quest ids]}]} my teammates (not me)
TT_OBJ = ROOT / "_data" / "objectifs-tarkovtracker.json"  # {mode: {objective id: [done, count]}} ticked on TarkovTracker
MY_OBJ = ROOT / "Mon profil" / "objectifs-manuels.json"  # {mode: {objective id: [done, count, epoch, undo]}} ticked in the app
GENERATED = ROOT / "_data" / "generated.json"
QUESTS = ROOT / "Catalogue" / "Quêtes"
PROFILE = ROOT / "Mon profil"

TITLES = {"pve": "PvE", "pvp": "PvP", "saison": "Saison"}
STATUS = {10: "en cours", 11: "échouée", 12: "terminée"}
def quest_notes():
    """Quest id -> note path; the quest picture embedded in each note carries the id."""
    notes = {}
    for p in QUESTS.glob("*.md"):
        m = re.search(r"_data/images/quetes/([0-9a-f]{24})", p.read_text(encoding="utf-8"))
        if m:
            notes[m.group(1)] = p
    return notes


def statuses(events, manual=None):
    """{mode: {quest id: [status, epoch]}}: the latest of the kept events and hand-set statuses wins for each quest."""
    st = {m: {} for m in TITLES}
    for mode, dt, typ, qid in sorted(events.values(), key=lambda e: e[1]):
        st[mode][qid] = [STATUS[typ], dt]  # a failed quest can be restarted: keep the latest
    for mode, qs in (manual or {}).items():
        for qid, (s, dt) in qs.items():
            if mode in st and (qid not in st[mode] or dt >= st[mode][qid][1]):
                if s:
                    st[mode][qid] = [s, dt]
                else:  # "pas commencée" set by hand: forget it
                    st[mode].pop(qid, None)
    return st


def tarkovtracker():
    """Completed / failed quests of each mode from TarkovTracker.org (read-only), if you saved a token for it.
    Returns {mode: {quest id: [status, epoch]}}; a mode without token, or an API error, keeps its last saved value."""
    import urllib.request
    saved = json.loads(TT_OUT.read_text(encoding="utf-8")) if TT_OUT.exists() else {}
    for mode in TITLES:
        tok = TT_TOKENS / f"tarkovtracker-{mode}.token"
        if not tok.exists():
            continue
        req = urllib.request.Request(TT_API, headers={"Authorization": "Bearer " + tok.read_text(encoding="utf-8").strip(),
                                                      "User-Agent": "druzhina-companion/1.0"})
        try:
            body = json.loads(urllib.request.urlopen(req, timeout=20).read().decode("utf-8"))
        except Exception as e:
            (ROOT / "_data" / "sync_progression.err").write_text(f"TarkovTracker {mode}: {e!r}", encoding="utf-8")
            continue
        saved[mode] = tt_statuses(body, int(time.time()), saved.get(mode, {}))
        record_history(mode, body.get("data", body).get("playerLevel"), sum(1 for v in saved[mode].values() if v[0] == "terminée"))
        hide = json.loads(TT_HIDEOUT.read_text(encoding="utf-8")) if TT_HIDEOUT.exists() else {}
        hide[mode] = tt_hideout(body)
        TT_HIDEOUT.write_text(json.dumps(hide, separators=(",", ":")), encoding="utf-8")
        trs = json.loads(TT_TRADERS.read_text(encoding="utf-8")) if TT_TRADERS.exists() else {}
        trs[mode] = tt_traders(body)
        TT_TRADERS.write_text(json.dumps(trs, separators=(",", ":")), encoding="utf-8")
        tarkovtracker_team(mode, tok.read_text(encoding="utf-8").strip(), body.get("data", body).get("userId"))
        objs = json.loads(TT_OBJ.read_text(encoding="utf-8")) if TT_OBJ.exists() else {}
        objs[mode] = {o["id"]: [bool(o.get("complete")), o.get("count") or 0]
                      for o in (body.get("data", body).get("taskObjectivesProgress") or []) if o.get("id")}
        TT_OBJ.write_text(json.dumps(objs, separators=(",", ":")), encoding="utf-8")
        TT_RAW[mode] = (tok.read_text(encoding="utf-8").strip(), tt_states(body))
        TT_LEVEL[mode] = body.get("data", body).get("playerLevel")
    if saved:
        TT_OUT.write_text(json.dumps(saved, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    return saved


TT_LEVEL = {}  # mode -> level on TarkovTracker at the last read
TT_RAW = {}  # mode -> (token, {quest id: state on TarkovTracker}) of the last read, for tarkovtracker_push()
TT_SENT = ROOT / "_data" / "statuts-tarkovtracker-envoyes.json"  # {mode: {quest id: state}} already sent: sent once only
TT_STATE = {"terminée": "completed", "échouée": "failed", "en cours": "active"}


def tt_states(body):
    data = body.get("data", body)
    return {t["id"]: "completed" if t.get("complete") else "failed" if t.get("failed") else "active" if t.get("active") else "uncompleted"
            for t in data.get("tasksProgress") or [] if t.get("id")}


def tarkovtracker_team(mode, token, me):
    """Teammates' active quests (token with "read team progress"), to plan raids together."""
    import urllib.request
    try:
        r = json.loads(urllib.request.urlopen(urllib.request.Request(TT_API.replace("/progress", "/team/progress"),
                       headers={"Authorization": "Bearer " + token, "User-Agent": "druzhina-companion/1.0"}), timeout=20).read())
    except Exception:
        return  # no team permission or no team: nothing to show
    team = json.loads(TT_TEAM.read_text(encoding="utf-8")) if TT_TEAM.exists() else {}
    team[mode] = [{"name": m.get("displayName") or "Coéquipier", "active": [t["id"] for t in m.get("tasksProgress") or [] if t.get("active")]}
                  for m in (r.get("data", r) or []) if isinstance(m, dict) and m.get("userId") != me]
    TT_TEAM.write_text(json.dumps(team, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


def tt_hideout(body):
    """hideoutModulesProgress ids are "<station id>-<level>": the highest completed level of each station."""
    data = body.get("data", body)
    out = {}
    for m in data.get("hideoutModulesProgress") or []:
        sid, _, lv = (m.get("id") or "").rpartition("-")
        if m.get("complete") and sid and lv.isdigit():
            out[sid] = max(out.get(sid, 0), int(lv))
    return out


def record_history(mode, level, done, day=None, path=None):
    """Today's level and number of quests done; the file only changes when a figure does."""
    path = path or HISTORY
    day = day or time.strftime("%Y-%m-%d")
    hist = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    point = [level if isinstance(level, int) and 1 <= level <= 79 else None, done]
    if hist.get(mode, {}).get(day) == point:
        return
    hist.setdefault(mode, {})[day] = point
    path.write_text(json.dumps(hist, separators=(",", ":")), encoding="utf-8")


def tt_traders(body):
    """tradersProgress: loyalty level per trader (empty until set on tarkovtracker.org)."""
    out = {}
    for t in body.get("data", body).get("tradersProgress") or []:
        tid, lv = t.get("id") or t.get("traderId"), t.get("level") or t.get("loyaltyLevel")
        if tid and isinstance(lv, int) and 1 <= lv <= 4:
            out[tid] = lv
    return out


def tt_diff(mine, theirs):
    """Batch for POST /progress/tasks: my statuses TarkovTracker does not have yet (never clears a quest there)."""
    return [{"id": q, "state": TT_STATE[s]} for q, s in sorted(mine.items()) if s in TT_STATE and theirs.get(q) != TT_STATE[s]]


def tarkovtracker_push(full):
    """Sends my log-based statuses to TarkovTracker (token with "update personal progress"), so its site, team view
    and tools see the same progress. One batched write per mode, only when something differs."""
    import urllib.request
    db = ROOT / "_data" / "db.json"
    quests = json.loads(db.read_text(encoding="utf-8"))["quests"] if db.exists() else {}
    for mode, (tok, theirs) in list(TT_RAW.items()):
        # TarkovTracker rejects a whole batch for one quest unknown in the token's mode (PvP-only, story…)
        known = {q for q, x in quests.items() if x.get("mode") in ("both", "pve" if mode == "pve" else "pvp") and not q.startswith("wiki-")}
        sent = json.loads(TT_SENT.read_text(encoding="utf-8")) if TT_SENT.exists() else {}
        # what I already sent counts as known there, so the daily write quota is never spent twice on one status
        batch = tt_diff({q: v[0] for q, v in full.get(mode, {}).items() if q in known}, {**theirs, **sent.get(mode, {})})
        if not batch:
            continue
        for i in range(0, len(batch), 25):  # the API refuses big batches
            part = batch[i:i + 25]
            req = urllib.request.Request(TT_API + "/tasks", data=json.dumps(part).encode("utf-8"), method="POST",
                                         headers={"Authorization": "Bearer " + tok, "Content-Type": "application/json",
                                                  "User-Agent": "druzhina-companion/1.0"})
            try:
                urllib.request.urlopen(req, timeout=30).read()
                theirs = {**theirs, **{b["id"]: b["state"] for b in part}}
                sent.setdefault(mode, {}).update({b["id"]: b["state"] for b in part})
                TT_SENT.write_text(json.dumps(sent, separators=(",", ":")), encoding="utf-8")
            except Exception as e:
                detail = e.read()[:300].decode("utf-8", "replace") if hasattr(e, "read") else ""
                (ROOT / "_data" / "sync_progression.err").write_text(f"TarkovTracker envoi {mode}: {e!r} {detail}", encoding="utf-8")
        TT_RAW[mode] = (tok, theirs)


def tt_objective_body(mine, theirs):
    """What to send for one objective ticked in the app ([done, count, epoch, undo]), None when TarkovTracker ([done, count])
    already says so or says more; less is only sent when I took a tick back in the app."""
    done, count = mine[0], mine[1] or 0
    t_done, t_count = (theirs or [False, 0])[:2]
    if len(mine) > 3 and mine[3]:
        return {"state": "uncompleted", "count": count} if t_done or t_count > count else None
    if t_done:
        return None
    if done:
        return {"state": "completed"}
    return {"count": count} if count > (t_count or 0) else None


def tt_objectives_push(post=None):
    """Objectives ticked in the app -> TarkovTracker, each value once (sent values are remembered: the write quota is daily)."""
    import urllib.error, urllib.request
    post = post or (lambda req: urllib.request.urlopen(req, timeout=20).read())
    mine = json.loads(MY_OBJ.read_text(encoding="utf-8")) if MY_OBJ.exists() else {}
    theirs = json.loads(TT_OBJ.read_text(encoding="utf-8")) if TT_OBJ.exists() else {}
    for mode, (tok, _) in list(TT_RAW.items()):
        sent = json.loads(TT_SENT.read_text(encoding="utf-8")) if TT_SENT.exists() else {}
        done = sent.setdefault("_obj", {}).setdefault(mode, {})
        for oid, v in (mine.get(mode) or {}).items():
            body = tt_objective_body(v, theirs.get(mode, {}).get(oid))
            if not body or done.get(oid) == v[:2] or not re.fullmatch(r"[0-9a-f]{24}", oid):
                continue
            req = urllib.request.Request(f"{TT_API}/task/objective/{oid}", data=json.dumps(body).encode(), method="POST",
                                         headers={"Authorization": "Bearer " + tok, "Content-Type": "application/json",
                                                  "User-Agent": "druzhina-companion/1.0"})
            try:
                post(req)
            except Exception as e:
                (ROOT / "_data" / "sync_progression.err").write_text(f"TarkovTracker objectif: {e!r}", encoding="utf-8")
                if getattr(e, "code", 0) not in (400, 404, 422):
                    break  # quota, token or network: the next pass tries again
            done[oid] = v[:2]  # an objective TarkovTracker does not know is not asked again either
            TT_SENT.write_text(json.dumps(sent, separators=(",", ":")), encoding="utf-8")


def tt_level_to_send(level, theirs, sent):
    """My level typed in the app, when TarkovTracker has another one and this value was not sent yet; else None."""
    return level if isinstance(level, int) and 1 <= level <= 79 and level not in (theirs, sent) else None


def tt_level_push():
    import urllib.request
    f = ROOT / "Mon profil" / "reglages-app.json"
    levels = (json.loads(f.read_text(encoding="utf-8")).get("niveaux") or {}) if f.exists() else {}
    for mode, (tok, _) in list(TT_RAW.items()):
        sent = json.loads(TT_SENT.read_text(encoding="utf-8")) if TT_SENT.exists() else {}
        lv = tt_level_to_send(levels.get(mode), TT_LEVEL.get(mode), sent.get("_niveau", {}).get(mode))
        if lv is None:
            continue
        req = urllib.request.Request(f"{TT_API}/level/{lv}", data=b"{}", method="POST",
                                     headers={"Authorization": "Bearer " + tok, "Content-Type": "application/json",
                                              "User-Agent": "druzhina-companion/1.0"})
        try:
            urllib.request.urlopen(req, timeout=20).read()
            sent.setdefault("_niveau", {})[mode] = lv
            TT_SENT.write_text(json.dumps(sent, separators=(",", ":")), encoding="utf-8")
        except Exception as e:
            (ROOT / "_data" / "sync_progression.err").write_text(f"TarkovTracker niveau: {e!r}", encoding="utf-8")


def tt_statuses(body, now, before):
    """API answer -> {quest id: [status, epoch]}; a status keeps the epoch it was first seen with."""
    data = body.get("data", body)
    out = {}
    for t in data.get("tasksProgress") or data.get("tasks") or []:
        qid = t.get("id") or t.get("taskId")
        s = "terminée" if t.get("complete") or t.get("state") == "completed" else "échouée" if t.get("failed") or t.get("state") == "failed" else None
        if qid and s:
            out[qid] = [s, before[qid][1] if qid in before and before[qid][0] == s else now]
    return out


def full_statuses():
    """{mode: {quest id: [status, epoch]}} as written to statuts.json."""
    return json.loads(STATUS_OUT.read_text(encoding="utf-8")) if STATUS_OUT.exists() else {}


def merge_newer(a, b):
    """{mode: {qid: [status, epoch]}} of a and b, the newer entry winning (TarkovTracker then hand-set statuses)."""
    out = {m: dict(qs) for m, qs in (a or {}).items()}
    for m, qs in (b or {}).items():
        for q, v in qs.items():
            if q not in out.setdefault(m, {}) or v[1] >= out[m][q][1]:
                out[m][q] = v
    return out


def this_season(st):
    """The seasonal character is wiped at each season: what the previous one did does not count (kept in the saved events)."""
    f = ROOT / "_outils" / "saison.json"
    start = datetime.strptime(json.loads(f.read_text(encoding="utf-8"))["debut"], "%Y-%m-%d").timestamp() if f.exists() else 0
    return {m: {q: v for q, v in qs.items() if v[1] >= start} if m == "saison" else qs for m, qs in st.items()}


def current():
    """{mode: {quest id: status}} from the saved events, TarkovTracker and hand-set statuses (also used by the importer)."""
    events = json.loads(STATE.read_text(encoding="utf-8"))["events"] if STATE.exists() else {}
    manual = json.loads(MANUAL.read_text(encoding="utf-8")) if MANUAL.exists() else {}
    tt = json.loads(TT_OUT.read_text(encoding="utf-8")) if TT_OUT.exists() else {}
    return {m: {q: v[0] for q, v in qs.items()} for m, qs in this_season(statuses(events, merge_newer(tt, manual))).items()}


def set_note_status(path, props, generated):
    text = path.read_text(encoding="utf-8")
    if not text.startswith("---\n"):
        return False
    end = text.index("\n---\n", 4)
    lines = [ln for ln in text[4:end].split("\n") if not ln.startswith("statut_")]
    lines += [f"statut_{m}: {json.dumps(v, ensure_ascii=False)}" for m, v in props.items() if v]
    new = "---\n" + "\n".join(lines) + text[end:]
    if new == text:
        return False
    key = path.relative_to(ROOT).as_posix()
    untouched = generated.get(key) == hashlib.sha1(text.encode()).hexdigest()
    path.write_bytes(new.encode("utf-8"))
    if untouched:  # keep the importer from mistaking our change for a manual edit
        generated[key] = hashlib.sha1(new.encode()).hexdigest()
    return True


def front(text, key):
    m = re.search(rf"^{key}: (.*)$", text, re.M)
    return json.loads(m.group(1)) if m else None


def scav_lines(text):
    """Objectives a scav raid can feed: found-in-raid items to find or hand over."""
    obj = re.search(r"## Objectifs\n\n(.*?)\n\n", text, re.S)
    lines = obj.group(1).split("\n") if obj else []
    keep = [ln for ln in lines if "(FIR)" in ln or "trouvé en raid" in ln or "trouvés en raid" in ln]
    return [re.sub(r"!\[\[[^\]]*\]\] ?", "", ln).replace("- [ ] ", "", 1) for ln in keep]


def write_mode_note(mode, st, notes, synced):
    by_map, done, failed = {}, [], []
    for qid, s in st.items():
        p = notes.get(qid)
        name = f"[[{p.stem}]]" if p else f"quête inconnue {qid}"
        if s == "terminée":
            done.append(name)
        elif s == "échouée":
            failed.append(name)
        else:
            text = p.read_text(encoding="utf-8") if p else ""
            maps = [c.strip("[]") for c in (front(text, "cartes") or [])] or ["Toutes cartes"]
            by_map.setdefault(maps[0], []).append((name, scav_lines(text), maps[1:]))
    body = [f"# Progression {TITLES[mode]}", "",
            f"> Généré par `_outils/sync_progression.py` depuis TarkovTracker et tes statuts réglés dans Druzhina (synchro {synced}).",
            "> Ne pas modifier : la note est réécrite à chaque synchro. Tes notes perso vont dans [[Ma progression]].", "",
            "Druzhina ne lit rien du jeu : mets une quête à jour dans l'appli ou sur TarkovTracker.", "",
            f"## En cours ({sum(len(v) for v in by_map.values())})", ""]
    for mp in sorted(by_map, key=lambda x: (x == "Toutes cartes", x)):
        body += [f"### {mp if mp == 'Toutes cartes' else '[[' + mp + ']]'}", ""]
        for name, scav, other in sorted(by_map[mp]):
            body.append(f"- {name}" + (f" · aussi {', '.join('[[' + o + ']]' for o in other)}" if other else ""))
            body += [f"  - 🎒 scav possible : {ln}" for ln in scav]
        body.append("")
    body += [f"## Terminées ({len(done)})", "", ", ".join(sorted(done)) or "Aucune connue.", ""]
    if failed:
        body += [f"## Échouées ({len(failed)})", "", ", ".join(sorted(failed)), ""]
    PROFILE.mkdir(exist_ok=True)  # not there yet on a new installation
    path = PROFILE / f"Progression {TITLES[mode]}.md"
    new = "\n".join(body)
    def bare(s): return re.sub(r"\(synchro [^)]*\)", "", s)
    if not path.exists() or bare(path.read_text(encoding="utf-8")) != bare(new):  # no rewrite for a new timestamp only
        path.write_text(new, encoding="utf-8")


def sync():
    state = json.loads(STATE.read_text(encoding="utf-8")) if STATE.exists() else {"events": {}}
    manual = json.loads(MANUAL.read_text(encoding="utf-8")) if MANUAL.exists() else {}
    tt = json.loads(TT_OUT.read_text(encoding="utf-8")) if TT_OUT.exists() else {}
    full = this_season(statuses(state["events"], merge_newer(tt, manual)))
    out = json.dumps(full, ensure_ascii=False, separators=(",", ":"))
    if not STATUS_OUT.exists() or STATUS_OUT.read_text(encoding="utf-8") != out:
        STATUS_OUT.write_text(out, encoding="utf-8")
    st, notes = {m: {q: v[0] for q, v in qs.items()} for m, qs in full.items()}, quest_notes()
    generated = json.loads(GENERATED.read_text(encoding="utf-8")) if GENERATED.exists() else {}
    changed = sum(set_note_status(p, {m: st[m].get(qid) for m in TITLES}, generated) for qid, p in notes.items())
    if changed:
        GENERATED.write_text(json.dumps(generated, ensure_ascii=False, indent=0), encoding="utf-8")
    synced = datetime.now().strftime("%Y-%m-%d %H:%M")
    for mode in TITLES:
        write_mode_note(mode, st[mode], notes, synced)
    return {TITLES[m]: len(v) for m, v in st.items()}, changed


def ensure_app_server():
    """The app's local server, always ready (33 MB, idle): started here at low priority when it is not answering."""
    import socket, subprocess
    try:
        socket.create_connection(("127.0.0.1", 8787), timeout=1).close()
        return
    except OSError:
        pass
    pyw = Path(sys.executable).with_name("pythonw.exe")
    flags = getattr(subprocess, "BELOW_NORMAL_PRIORITY_CLASS", 0) | getattr(subprocess, "CREATE_NO_WINDOW", 0) | \
        getattr(subprocess, "DETACHED_PROCESS", 0)
    subprocess.Popen([str(pyw if pyw.exists() else sys.executable), str(ROOT / "_outils" / "serveur_app.py")], cwd=ROOT,
                     creationflags=flags)


def daily_refresh_due():
    items = ROOT / "_data" / "cache" / "json" / "items.json"
    return not items.exists() or time.time() - items.stat().st_mtime > 20 * 3600


def daily_refresh():
    """Prices and game data (tarkov.dev, wiki) once a day. Idle priority: the script cannot know whether the game runs."""
    import subprocess
    flags = getattr(subprocess, "IDLE_PRIORITY_CLASS", 0) | getattr(subprocess, "CREATE_NO_WINDOW", 0)
    log = (ROOT / "_data" / "actualisation.log").open("w", encoding="utf-8")
    run = lambda *a: subprocess.run([sys.executable, "-I", "-X", "utf8", *a], cwd=ROOT, stdout=log, stderr=log, creationflags=flags)
    if run(str(ROOT / "_outils" / "import_tarkov.py"), "--refresh").returncode == 0 and (ROOT / "_outils" / "import_wiki.py").exists():
        run(str(ROOT / "_outils" / "import_wiki.py"))  # new quests get their guide; known pages come from the cache
        run(str(ROOT / "_outils" / "import_histoire.py"))  # story chapters (wiki; the cache keeps known pages)
    log.close()


def self_test():
    assert this_season({"pve": {"a": ["en cours", 1]}, "saison": {"a": ["en cours", 1], "b": ["en cours", 4e9]}}) == \
        {"pve": {"a": ["en cours", 1]}, "saison": {"b": ["en cours", 4e9]}}
    body = {"data": {"tasksProgress": [{"id": "a", "complete": True}, {"id": "b", "failed": True}, {"id": "c", "complete": False}]}}
    assert tt_statuses(body, 100, {}) == {"a": ["terminée", 100], "b": ["échouée", 100]}
    assert tt_statuses(body, 200, {"a": ["terminée", 100]})["a"] == ["terminée", 100], "first-seen epoch is kept"
    m = merge_newer({"pve": {"a": ["terminée", 100]}}, {"pve": {"a": ["en cours", 50], "b": ["en cours", 60]}})
    assert m == {"pve": {"a": ["terminée", 100], "b": ["en cours", 60]}}
    st = statuses({"1": ["pve", 150, 10, "a"]}, {"pve": {"a": ["terminée", 100]}})
    assert st["pve"]["a"] == ["en cours", 150], "a newer event wins over an older completion"
    assert tt_diff({"a": "terminée", "b": "en cours", "c": "échouée"}, {"a": "completed", "b": "uncompleted"}) == \
        [{"id": "b", "state": "active"}, {"id": "c", "state": "failed"}]
    import tempfile
    h = Path(tempfile.mkdtemp()) / "h.json"
    record_history("pve", 17, 40, "2026-12-20", h); record_history("pve", 18, 42, "2026-12-21", h); record_history("pve", 99, 43, "2026-12-21", h)
    assert json.loads(h.read_text(encoding="utf-8")) == {"pve": {"2026-12-20": [17, 40], "2026-12-21": [None, 43]}}
    h.unlink(); h.parent.rmdir()
    assert tt_traders({"data": {"tradersProgress": [{"id": "p", "level": 3}, {"id": "x", "level": 9}, {"level": 2}]}}) == {"p": 3}
    assert tt_hideout({"data": {"hideoutModulesProgress": [{"id": "abc-1", "complete": True}, {"id": "abc-2", "complete": True},
                                                            {"id": "abc-3", "complete": False}, {"id": "def-1", "complete": True}]}}) == {"abc": 2, "def": 1}
    assert tt_objective_body([True, 1, 9, 0], [False, 0]) == {"state": "completed"} and tt_objective_body([True, 1, 9, 0], [True, 1]) is None
    assert tt_objective_body([False, 2, 9, 0], None) == {"count": 2} and tt_objective_body([False, 1, 9, 0], [False, 2]) is None
    assert tt_objective_body([False, 0, 9, 1], [True, 1]) == {"state": "uncompleted", "count": 0} and tt_objective_body([False, 0, 9, 1], [False, 0]) is None
    assert tt_level_to_send(18, 17, 17) == 18 and tt_level_to_send(17, 17, None) is None and tt_level_to_send(18, 17, 18) is None
    assert tt_level_to_send(None, 17, None) is None and tt_level_to_send(99, 17, None) is None
    # each value is sent once; an unknown objective (404) does not block the others, a quota error (429) stops the pass
    import urllib.error
    d, g, a, b, c = Path(tempfile.mkdtemp()), globals(), "a" * 24, "b" * 24, "c" * 24
    keep = {k: g[k] for k in ("MY_OBJ", "TT_OBJ", "TT_SENT", "TT_RAW", "ROOT")}
    g.update(MY_OBJ=d / "m.json", TT_OBJ=d / "t.json", TT_SENT=d / "s.json", TT_RAW={"pve": ("tok", {})}, ROOT=d)
    (d / "_data").mkdir()
    MY_OBJ.write_text(json.dumps({"pve": {a: [True, 1, 1, 0], b: [False, 3, 1, 0], c: [True, 1, 1, 0]}}), encoding="utf-8")
    asked, codes = [], {a: 404, c: 429}
    def post(req):
        oid = req.full_url.rsplit("/", 1)[1]; asked.append(oid)
        if codes.get(oid): raise urllib.error.HTTPError(req.full_url, codes[oid], "x", {}, None)
    tt_objectives_push(post); codes.clear(); tt_objectives_push(post); tt_objectives_push(post)
    assert asked == [a, b, c, c], asked
    g.update(keep)
    import shutil
    shutil.rmtree(d)
    print("sync self-test OK")


if __name__ == "__main__":
    if "--test" in sys.argv:
        self_test()
        sys.exit()
    if "--watch" in sys.argv:
        import socket
        lock = socket.socket()
        try:  # one watcher only: the port is held for as long as this process lives
            lock.bind(("127.0.0.1", 47851))
        except OSError:
            sys.exit(0)
        if sys.platform == "win32":  # below normal, whoever started it (Startup shortcut, launcher): the game keeps the CPU
            import ctypes
            k32 = ctypes.windll.kernel32
            k32.GetCurrentProcess.restype = ctypes.c_void_p  # 64-bit handle: the default int return silently broke the call
            k32.SetPriorityClass.argtypes = [ctypes.c_void_p, ctypes.c_uint32]
            k32.SetPriorityClass(k32.GetCurrentProcess(), 0x4000)
        seen, tried, tt_last = None, 0, 0
        while True:  # cheap: only re-reads when a status was set by hand
            try:
                mt = MANUAL.stat().st_mtime if MANUAL.exists() else 0
                if mt != seen:
                    sync()
                    seen = mt
                ensure_app_server()
                if any(TT_TOKENS.glob("tarkovtracker-*.token")) and time.time() - tt_last > 300:
                    tt_last = time.time()
                    tarkovtracker()
                    sync()
                    tarkovtracker_push(full_statuses())
                    tt_objectives_push()
                    tt_level_push()
                if time.time() - tried > 3 * 3600 and daily_refresh_due():
                    tried = time.time()
                    daily_refresh()
            except Exception as e:  # one bad round must not kill the watcher
                (ROOT / "_data" / "sync_progression.err").write_text(repr(e), encoding="utf-8")
            (ROOT / "_data" / "sync.battement").write_text(str(int(time.time())), encoding="utf-8")  # the app's sync light
            time.sleep(60)
    else:
        print(sync())
