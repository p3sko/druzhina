"""Opens Druzhina, the Tarkov companion app: starts the local server if needed, then an Edge window in app mode (own icon, no tabs).

Desktop shortcut "Druzhina": pythonw.exe _outils/lancer_app.py (no console window). Needs nothing else running:
it starts the sync watcher and the server itself (both also start at Windows login from the Startup folder).
"""
import os, subprocess, sys, time, urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
URL = "http://127.0.0.1:8787/_app/index.html"
EDGE = [Path(os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)")) / "Microsoft/Edge/Application/msedge.exe",
        Path(os.environ.get("ProgramFiles", r"C:\Program Files")) / "Microsoft/Edge/Application/msedge.exe"]


def up():
    try:
        urllib.request.urlopen("http://127.0.0.1:8787/api/version", timeout=1)
        return True
    except OSError:
        return False


pyw = Path(sys.executable).with_name("pythonw.exe")
BG = getattr(subprocess, "DETACHED_PROCESS", 0) | getattr(subprocess, "CREATE_NO_WINDOW", 0) | getattr(subprocess, "BELOW_NORMAL_PRIORITY_CLASS", 0)
# the sync watcher too (progress, raids, prices): it quits by itself when one already runs (port lock), so always start it
subprocess.Popen([str(pyw if pyw.exists() else sys.executable), str(ROOT / "_outils" / "sync_progression.py"), "--watch"], cwd=ROOT,
                 creationflags=BG)
if not up():
    subprocess.Popen([str(pyw if pyw.exists() else sys.executable), str(ROOT / "_outils" / "serveur_app.py")], cwd=ROOT,
                     creationflags=BG)
    for _ in range(50):
        if up():
            break
        time.sleep(0.1)
edge = next((p for p in EDGE if p.exists()), None)
profile = Path(os.environ.get("LOCALAPPDATA", ROOT)) / "Bogatyr-Tarkov"  # its own window, remembers its size and place
if edge:
    # a lean window: no extensions, sync, background services or shopping/AI side features of Edge
    subprocess.Popen([str(edge), f"--app={URL}", f"--user-data-dir={profile}", "--window-size=980,1040",
                      "--disable-extensions", "--disable-sync", "--disable-background-networking", "--no-first-run",
                      "--disable-component-update", "--disable-default-apps", "--renderer-process-limit=2",
                      "--disable-features=msEdgeShopping,msShoppingTrigger,EdgeCollections,msEdgeSidebarV2,msHubApps,Translate,msUndersideButton"])
else:
    import webbrowser
    webbrowser.open(URL)
