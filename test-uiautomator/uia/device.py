"""The phone, seen through adb: read the screen, touch it, type, capture.

Every call is a separate ``adb`` process. Reading the screen costs one
``uiautomator dump`` (about 1 to 2 s, the screen must be idle) plus one
``exec-out cat``; wait_for polls with that cost, so a timeout of 15 s
means about ten reads, not a hundred.
"""

from __future__ import annotations

import re
import shlex
import subprocess
import time
from pathlib import Path

from .errors import AdbError, UiError, UiTimeout
from .nodes import Node, describe, find_all, parse_dump
from .textinput import escape_input_text

PACKAGE = "ca.erplibre.home"
ACTIVITY = f"{PACKAGE}/.MainActivity"
OUT_DIR = Path(__file__).resolve().parents[1] / "out"
DUMP_ON_PHONE = "/sdcard/uia_dump.xml"

KEYCODE_BACK = 4
KEYCODE_WAKEUP = 224
KEYCODE_ENTER = 66


class Device:
    """One phone, by adb serial (None: the only one plugged).

    ``last_xml`` holds the latest dump read, so a failure can be saved with
    the screen it was judged on.
    """

    def __init__(self, serial: str | None = None, adb: str = "adb", out_dir: Path = OUT_DIR):
        self.serial = serial
        self.adb_path = adb
        self.out_dir = Path(out_dir)
        self.last_xml = ""
        self.verbose = False

    # ── adb ───────────────────────────────────────────────────────────────

    def adb(self, *args: str, timeout: float = 30, check: bool = True) -> bytes:
        """Runs ``adb [-s serial] args`` and returns its stdout as bytes.

        Raises AdbError on a non-zero exit (when check) or a timeout.
        """
        cmd = [self.adb_path] + (["-s", self.serial] if self.serial else []) + list(args)
        if self.verbose:
            print("    $ " + " ".join(shlex.quote(c) for c in cmd))
        try:
            proc = subprocess.run(cmd, capture_output=True, timeout=timeout)
        except subprocess.TimeoutExpired as exc:
            raise AdbError(f"adb trop long / timed out ({timeout}s): {' '.join(args)}") from exc
        except FileNotFoundError as exc:
            raise AdbError("adb introuvable dans le PATH / adb not found in PATH") from exc
        if check and proc.returncode != 0:
            err = (proc.stderr or proc.stdout).decode("utf-8", "replace").strip()
            raise AdbError(f"adb {' '.join(args)} → {proc.returncode}: {err}")
        return proc.stdout

    def shell(self, *args: str, timeout: float = 30, check: bool = True) -> str:
        """``adb shell args``, stdout decoded. Arguments are joined by adb, see textinput."""
        return self.adb("shell", *args, timeout=timeout, check=check).decode("utf-8", "replace")

    def ensure_connected(self) -> str:
        """The serial of the phone in use; raises AdbError when none or several are ready."""
        out = subprocess.run([self.adb_path, "devices"], capture_output=True, text=True).stdout
        ready = [line.split()[0] for line in out.splitlines()[1:] if line.strip().endswith("\tdevice")]
        if self.serial:
            if self.serial not in ready:
                raise AdbError(f"téléphone {self.serial} absent / not connected: {ready}")
            return self.serial
        if len(ready) != 1:
            raise AdbError(
                f"{len(ready)} téléphone(s) prêt(s), --serial requis / phones ready, --serial needed: {ready}"
            )
        self.serial = ready[0]
        return self.serial

    @property
    def is_tcp(self) -> bool:
        """Whether adb reaches the phone over the network (``host:port`` serial)."""
        return bool(self.serial and ":" in self.serial)

    # ── reading the screen ────────────────────────────────────────────────

    def dump(self, retries: int = 3) -> list[Node]:
        """The nodes of the current screen, in document order.

        ``uiautomator dump`` fails while the screen animates ("could not get
        idle state"): each failure is retried after half a second.
        """
        last_error = ""
        for _ in range(retries):
            out = self.shell("uiautomator", "dump", DUMP_ON_PHONE, check=False, timeout=30)
            if "dumped to" in out:
                xml = self.adb("exec-out", "cat", DUMP_ON_PHONE).decode("utf-8", "replace")
                self.last_xml = xml
                return parse_dump(xml)
            last_error = out.strip()
            time.sleep(0.5)
        raise AdbError(f"uiautomator dump: {last_error}")

    def find_all(self, nodes: list[Node] | None = None, **criteria) -> list[Node]:
        """Nodes meeting the criteria (see nodes.matches), from nodes or a fresh dump."""
        return find_all(self.dump() if nodes is None else nodes, **criteria)

    def find(self, nodes: list[Node] | None = None, **criteria) -> Node | None:
        """The first node meeting the criteria, or None."""
        found = self.find_all(nodes, **criteria)
        return found[0] if found else None

    def wait_for(self, timeout: float = 15, **criteria) -> Node:
        """Dumps until a node meets the criteria; returns the first.

        Raises UiTimeout naming the criteria once timeout seconds have passed
        since the call (the last dump may finish slightly after).
        """
        deadline = time.monotonic() + timeout
        while True:
            node = self.find(**criteria)
            if node is not None:
                return node
            if time.monotonic() >= deadline:
                raise UiTimeout(f"introuvable après / not found after {timeout:.0f}s: {describe(criteria)}")
            time.sleep(0.3)

    def wait_any(self, choices: dict[str, dict], timeout: float = 15) -> tuple[str, Node]:
        """Dumps until one of several criteria sets matches.

        choices maps a name to the criteria of matches(); returns the name
        and node of the first set that matches, checked in the dict's order.
        """
        deadline = time.monotonic() + timeout
        while True:
            nodes = self.dump()
            for name, criteria in choices.items():
                found = find_all(nodes, **criteria)
                if found:
                    return name, found[0]
            if time.monotonic() >= deadline:
                wanted = " | ".join(f"{k}: {describe(v)}" for k, v in choices.items())
                raise UiTimeout(f"aucun après / none after {timeout:.0f}s: {wanted}")
            time.sleep(0.3)

    def wait_gone(self, timeout: float = 15, **criteria) -> None:
        """Dumps until no node meets the criteria; raises UiTimeout otherwise."""
        deadline = time.monotonic() + timeout
        while True:
            if self.find(**criteria) is None:
                return
            if time.monotonic() >= deadline:
                raise UiTimeout(f"toujours présent après / still shown after {timeout:.0f}s: {describe(criteria)}")
            time.sleep(0.3)

    def require(self, nodes: list[Node] | None = None, **criteria) -> Node:
        """find(), raising UiError instead of returning None."""
        node = self.find(nodes, **criteria)
        if node is None:
            raise UiError(f"introuvable / not found: {describe(criteria)}")
        return node

    # ── acting ────────────────────────────────────────────────────────────

    def tap(self, target: Node | tuple[int, int]) -> None:
        """Touches the centre of a node, or a point (x, y)."""
        x, y = target.center if isinstance(target, Node) else target
        self.shell("input", "tap", str(x), str(y))

    def long_press(self, target: Node | tuple[int, int], ms: int = 1500) -> None:
        """Holds a touch for ms milliseconds (a swipe that does not move)."""
        x, y = target.center if isinstance(target, Node) else target
        self.shell("input", "swipe", str(x), str(y), str(x), str(y), str(ms))

    def swipe_up(self, ms: int = 300) -> None:
        """Scrolls the content one page down: a swipe from 70 % to 30 % of the height."""
        width, height = self.screen_size()
        x = width // 2
        self.shell("input", "swipe", str(x), str(height * 7 // 10), str(x), str(height * 3 // 10), str(ms))

    def scroll_to(self, max_swipes: int = 8, **criteria) -> Node:
        """Swipes up until a node meets the criteria; raises UiError after max_swipes."""
        for _ in range(max_swipes + 1):
            node = self.find(**criteria)
            if node is not None:
                return node
            self.swipe_up()
            time.sleep(0.4)
        raise UiError(f"introuvable même en défilant / not found while scrolling: {describe(criteria)}")

    def type_text(self, text: str) -> None:
        """Types text into the focused field (ASCII only, see textinput)."""
        self.shell("input", "text", escape_input_text(text))

    def keyevent(self, code: int) -> None:
        """Sends one key code (``input keyevent``)."""
        self.shell("input", "keyevent", str(code))

    def back(self) -> None:
        """The Android back key."""
        self.keyevent(KEYCODE_BACK)

    def keyboard_shown(self) -> bool:
        """Whether the soft keyboard is up (``dumpsys input_method``)."""
        out = self.shell("dumpsys", "input_method", check=False)
        return "mInputShown=true" in out

    def hide_keyboard(self) -> None:
        """Closes the soft keyboard with back, only when it is shown.

        Back with no keyboard up would leave the screen instead.
        """
        if self.keyboard_shown():
            self.back()
            time.sleep(0.4)

    def screen_state(self) -> tuple[bool, bool]:
        """(awake, locked): the power state is Awake, the keyguard (lock screen) is up."""
        power = self.shell("dumpsys", "power", check=False)
        window = self.shell("dumpsys", "window", check=False)
        awake = "mWakefulness=Awake" in power
        locked = "isKeyguardShowing=true" in window or "mDreamingLockscreen=true" in window
        return awake, locked

    def wake_and_unlock(self, wait: float = 2.0) -> bool:
        """Wakes the screen and asks to dismiss the lock screen; returns whether it is usable.

        Only a lock screen without PIN, pattern or password goes away: a
        secure one stays, and the person unlocks the phone.
        """
        awake, locked = self.screen_state()
        if awake and not locked:
            return True
        self.keyevent(KEYCODE_WAKEUP)
        self.shell("wm", "dismiss-keyguard", check=False)
        time.sleep(wait)
        awake, locked = self.screen_state()
        return awake and not locked

    # ── the app ───────────────────────────────────────────────────────────

    def launch(self) -> None:
        """Brings the app to the front (starts it when it is not running)."""
        self.shell("am", "start", "-n", ACTIVITY)

    def force_stop(self) -> None:
        """Stops the app's process. Its data stays: this is not ``pm clear``."""
        self.shell("am", "force-stop", PACKAGE)

    def foreground_package(self) -> str:
        """The package of the focused window, or "" when unknown."""
        out = self.shell("dumpsys", "window", check=False)
        m = re.search(r"mCurrentFocus=Window\{[^ ]+ [^ ]+ ([^/}\s]+)", out)
        return m.group(1) if m else ""

    def app_version(self) -> tuple[str, str]:
        """(versionName, versionCode) of the installed app; raises UiError when absent."""
        out = self.shell("dumpsys", "package", PACKAGE)
        name = re.search(r"versionName=(\S+)", out)
        code = re.search(r"versionCode=(\d+)", out)
        if not name or not code:
            raise UiError(f"{PACKAGE} n'est pas installé / is not installed")
        return name.group(1), code.group(1)

    def screen_size(self) -> tuple[int, int]:
        """Width and height in pixels (``wm size``, the override when set)."""
        out = self.shell("wm", "size")
        sizes = re.findall(r"(\d+)x(\d+)", out)
        if not sizes:
            raise AdbError(f"wm size illisible / unreadable: {out!r}")
        w, h = sizes[-1]
        return int(w), int(h)

    def set_airplane_mode(self, enabled: bool) -> None:
        """Turns airplane mode on or off (``cmd connectivity``, Android 11 and later).

        Over adb tcp this would cut adb itself: callers check is_tcp first.
        """
        self.shell("cmd", "connectivity", "airplane-mode", "enable" if enabled else "disable")

    def airplane_mode(self) -> bool:
        """Whether airplane mode is on."""
        out = self.shell("cmd", "connectivity", "airplane-mode", check=False).strip()
        return out == "enabled"

    def default_network(self) -> str:
        """The phone's default network id (``dumpsys connectivity``), "none" when offline."""
        out = self.shell("dumpsys", "connectivity", check=False)
        m = re.search(r"Active default network: (\S+)", out)
        return m.group(1) if m else ""

    # ── evidence ──────────────────────────────────────────────────────────

    def screenshot(self, path: Path) -> Path:
        """Writes a PNG of the screen to path and returns it."""
        path = Path(path)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(self.adb("exec-out", "screencap", "-p", timeout=30))
        return path

    def save_failure(self, name: str) -> list[Path]:
        """Saves the screen as PNG and a fresh dump (else the last one) under out_dir.

        Returns the files written; a capture that fails is skipped, so the
        original failure stays the one reported.
        """
        stamp = time.strftime("%Y%m%d-%H%M%S")
        base = self.out_dir / f"{stamp}_{re.sub(r'[^A-Za-z0-9_.-]+', '_', name)}"
        written: list[Path] = []
        try:
            written.append(self.screenshot(base.with_suffix(".png")))
        except Exception:  # noqa: BLE001 — evidence is best effort
            pass
        try:
            self.dump()
        except Exception:  # noqa: BLE001
            pass
        if self.last_xml:
            xml_path = base.with_suffix(".xml")
            xml_path.parent.mkdir(parents=True, exist_ok=True)
            xml_path.write_text(self.last_xml, encoding="utf-8")
            written.append(xml_path)
        return written
