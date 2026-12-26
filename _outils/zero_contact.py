"""ZERO CONTACT with the game, checked: no script of Druzhina may name the game's folders, its launcher, its process or its
settings, list the running programs, look at the screen, send a key, or talk to a site that is not on the list below.
exporter_depot.py refuses to publish and the git hook refuses to commit when this fails.

    python _outils/zero_contact.py          (prints what breaks the rule; exit code 1)
"""
import re, sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
BANNED = re.compile(r"Escape from Tarkov(?:[\\/]|[\"']\s*/)|(?-i:EscapeFromTarkov)(?!\w)|escapefromtarkov\.exe|BattlEye|Battlestate Games|BsgLauncher|Software\\Battlestate|Screenshots"  # its files, launcher, settings
                    r"|\bwinreg\b|HKCU:|HKLM:|HKEY_|\breg(?:\.exe)? (?:add|query|delete)\b"  # the registry, where its settings live
                    r"|push-notifications|network-connection|application\*?\.log"  # its logs
                    r"|\btasklist\b|\btaskkill\b|\bwmic\b|psutil|Get-Process\b|Stop-Process\b|Win32_Process\b|EnumProcess|Toolhelp32|ProcessMemory|OpenProcess\b|frida|pymem"  # processes, memory
                    r"|EnumWindows|FindWindow|GetForegroundWindow|GetWindowText|SetWindowsHook|pygetwindow|win32gui"  # other programs' windows
                    r"|ImageGrab|BitBlt|\bmss\b|dxcam|getDisplayMedia|pyautogui|pydirectinput|SendInput|SendKeys|keybd_event|mouse_event|GetAsyncKeyState|\bpynput\b|import keyboard|-topmost|always.?on.?top"  # screen, input, overlay
                    r"|scapy|pcap|pydivert|SOCK_RAW", re.I)  # network capture
# the only Windows functions allowed: my own priority, and the size of the screens
WINAPI = re.compile(r"\b(?:user32|k32|kernel32|ntdll|gdi32|windll\.\w+)\.(?!GetCurrentProcess\b|SetPriorityClass\b|EnumDisplayMonitors\b|GetMonitorInfoW\b|dll\b)(\w+)")
# the only sites a script may name: community data, my TarkovTracker, this computer ("x" and "h" are test names)
SITES = {"127.0.0.1", "localhost", "x", "h", "www.w3.org", "escapefromtarkov.fandom.com", "tarkov.dev", "json.tarkov.dev", "assets.tarkov.dev",
         "raw.githubusercontent.com", "api.tarkovtracker.org", "reemr.se", "www.python.org"}
URL = re.compile(r"(?:https?|wss?)://([\w.-]+)")


def broken(line, code=True):
    """What breaks the rule in this line, or None. code=False: a built file, where libraries bring their own links."""
    if m := BANNED.search(line) or (code and WINAPI.search(line)):
        return m.group(0)
    return next((h for h in URL.findall(line) if h.lower() not in SITES), None) if code else None


def problems(files):
    return [f"{f.name}:{n}: {b}" for f in files for n, line in enumerate(f.read_text(encoding="utf-8").splitlines(), 1)
            if (b := broken(line, f.parent == HERE or "src" in f.parts))]


def sources():
    me, root = Path(__file__).resolve(), HERE.parent
    own = [f for pat in ("*.py", "*.ps1", "*.bat", "*.cmd", "*.vbs", "*.ahk", "tarkov-db/src/**/*.js", "tarkov-db/src/**/*.html") for f in HERE.glob(pat)]
    built = [*root.glob("_app/*.js"), *root.glob("_app/*.html"), *root.glob(".obsidian/plugins/*/main.js")]  # what really runs
    return [f for f in own + built if f.resolve() != me]


if __name__ == "__main__":
    for bad in (r'LOGS = Path(r"C:\Battlestate Games\Escape from Tarkov\Logs")', "EscapeFromTarkov.exe", "Get-Process | Sort-Object", "Win32_Process -Filter",
                "user32.GetForegroundWindow()", "k32.VirtualAllocEx(h)", "import winreg", 'get("https://prod.escapefromtarkov.com/x")'):
        assert broken(bad), bad
    for ok in ("https://escapefromtarkov.fandom.com/api.php", "k32.SetPriorityClass(k32.GetCurrentProcess(), 0x4000)", "user32.EnumDisplayMonitors(None)"):
        assert not broken(ok), ok
    bad = problems(sources())
    print("\n".join(bad) or f"zéro contact : OK ({len(sources())} fichiers)")
    sys.exit(bool(bad))
