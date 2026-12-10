"""The phone, seen through adb: read the screen, touch it, type, capture.

Every call is a separate ``adb`` process. Reading the screen costs one
``uiautomator dump`` (about 1 to 2 s, the screen must be idle) plus one
``exec-out cat``; wait_for polls with that cost, so a timeout of 15 s
means about ten reads, not a hundred. With fast_dump on (run.py turns it
on unless UIA_FAST_DUMP reads as off), dump reads the app's page from its DOM
instead, over one DevTools websocket kept open (see domdump), in about a
tenth of a second; whatever the page cannot show (a native dialog,
another app, the lock screen, a screen still moving) still goes through
uiautomator.

Secrets (a password, the ntfy setup link) are typed with
``type_text(..., secret=True)`` or registered with ``redactor.add``: the
command lines printed by verbose, the messages of AdbError and UiError and
the dumps save_failure writes all carry MASK in their place (see redact).
A secret is never a search criterion: a criterion is named in the timeout
message, and a criterion masked there tells nothing anyway.

Every adb command and every DOM read is timed into ``profile`` (see
profile), which the runner prints per check.
"""

from __future__ import annotations

import contextlib
import re
import shlex
import subprocess
import time
from pathlib import Path
from typing import Callable, Iterator

from .errors import AdbError, UiError, UiTimeout
from .lang import tr
from .nodes import Node, describe, find_all, parse_dump
from .profile import Profile
from .redact import MASK, Redactor, mask_fields
from .textinput import UnsupportedText, escape_input_text

PACKAGE = "ca.erplibre.home"
ACTIVITY = f"{PACKAGE}/.MainActivity"
OUT_DIR = Path(__file__).resolve().parents[1] / "out"
DUMP_ON_PHONE = "/sdcard/uia_dump.xml"
# Suffix of the dump a failing step read last, kept when the fresh capture differs (save_failure)
LAST_SEEN_SUFFIX = "_derniere_lecture.xml"

KEYCODE_HOME = 3
KEYCODE_BACK = 4
KEYCODE_WAKEUP = 224
KEYCODE_ENTER = 66
KEYCODE_A = 29
KEYCODE_DEL = 67
KEYCODE_FORWARD_DEL = 112
KEYCODE_CTRL_LEFT = 113
KEYCODE_MOVE_END = 123

# The soft keyboard opens after the tap that focuses a field; the keys
# ``input text`` sends meanwhile are lost, whatever their number.
IME_WAIT = 3.0  # seconds to wait for the keyboard before typing
IME_SETTLE = 0.5  # once it shows, before the first key
TYPE_ATTEMPTS = 3
# ``input keycombination`` (keys held together, as CTRL+END) exists from
# Android 12, API 31; ``input keyevent`` sends no modifier.
KEYCOMBINATION_SDK = 31
CLEAR_MARGIN = 4  # deletions beyond the characters read, in case the dump lags a key
CLEAR_SETTLE = 2.0  # seconds a cleared field is polled until it reads empty
# A dump taken while the app re-renders a field lacks it; the field is
# searched this long before a retry gives up on it.
FIND_AGAIN = 3.0
# A tap may open a native dialog or start a transition that the page does
# not show yet: a DOM read waits this long after the latest ``input``
# command. Past DOM_FAILURES_MAX failures in a row of the DOM read itself
# (an exception, not a page that cannot answer), fast_dump turns off.
INPUT_SETTLE = 0.5
DOM_FAILURES_MAX = 3
# The focused window and the type of every window, in one adb command of
# about a tenth of a second. A native dialog of the app (an AlertDialog,
# Capacitor's Dialog) is a window of its own, titled like the activity
# but of type APPLICATION: the page under it keeps document.hasFocus().
WINDOW_FOCUS_COMMAND = 'dumpsys window | grep -E "mCurrentFocus=|Window #[0-9]+ Window[{]|mAttrs="'
BASE_WINDOW_TYPE = "BASE_APPLICATION"

# What ``uiautomator dump`` answers, on stdout or stderr depending on the
# Android version, when the accessibility service sees no window: a
# locked or sleeping screen, or a foreground window it cannot read.
NULL_ROOT = "null root node"
NOT_IDLE = "could not get idle state"

# A window left unreadable (null root node) by the app started from the
# task of an activity-alias reads again once HOME is pressed and the app
# is reopened from its launcher icon, which brings back the same task and
# screen. Seconds after HOME, then after the relaunch.
RECOVER_HOME_WAIT = 1.5
RECOVER_SETTLE = 2.0
LAUNCHER_CATEGORY = "android.intent.category.LAUNCHER"
# Reads dump takes again, at most, after on_dump has acted on the screen;
# on_dump acting once more on the last of them raises UiError.
ON_DUMP_ROUNDS = 4


def explain_dump_failure(answer: str) -> str:
    """The message of a failed ``uiautomator dump``: what it means, then Android's own answer.

    answer is the dump's stdout and stderr; it ends the message, quoted,
    or is replaced by a note when Android printed nothing.
    """
    answer = answer.strip()
    lowered = answer.lower()
    if NULL_ROOT in lowered:
        meaning = tr(
            "Android n'a renvoyé aucune fenêtre lisible (null root node) : l'écran est peut-être verrouillé, "
            "en veille, ou la fenêtre au premier plan n'est pas accessible ; essayez de déverrouiller et de "
            "revenir à l'accueil",
            "Android returned no readable window (null root node): the screen may be locked or asleep, or "
            "the foreground window is not accessible; try unlocking the phone and going back to the home screen",
        )
    elif NOT_IDLE in lowered:
        meaning = tr(
            "l'écran ne se stabilise pas (animation ou vidéo en cours) : uiautomator ne peut pas le lire",
            "the screen never settles (an animation or a video is playing): uiautomator cannot read it",
        )
    else:
        meaning = tr("l'écran n'a pas pu être lu", "the screen could not be read")
    shown = f"« {answer} »" if answer else tr("(réponse vide)", "(empty answer)")
    return tr(f"uiautomator dump : {meaning}. Android : {shown}", f"uiautomator dump: {meaning}. Android: {shown}")


class Device:
    """One phone, by adb serial (None: the only one plugged).

    ``last_xml`` holds the latest dump read, so a failure can be saved with
    the screen it was judged on. ``redactor`` holds the secrets of the run;
    ``secret_typed`` turns true once a secret is typed and stays so until
    the caller clears it (the runner does, at the start of each check).

    ``recover_unreadable`` lets dump answer a window that stays unreadable
    with one round trip by the home screen (recover_window); code that must
    not bring the app to the front turns it off. ``recoveries_left`` bounds
    those round trips over a span of calls (see recoveries), None meaning
    one per dump call. ``chooser_dismissals_left`` bounds the backs that
    android.dismiss_app_chooser presses (see android.dismissals), None
    meaning no bound. ``report`` prints a progress line of the device,
    secrets masked, indented under the scenario.

    ``fast_dump`` lets dump read the screen from the page's DOM when it
    can (see dump). The constructor leaves it off, so a Device built by a
    test never opens a DevTools connection; run.py turns it on unless
    UIA_FAST_DUMP reads as off (see config.fast_dump_enabled). close()
    removes the adb forward that reading keeps open. ``last_from_dom``
    tells whether last_xml was built from the DOM.

    ``on_dump``, when set, sees every screen dump reads and returns
    whether it acted on the phone (see dump); android.watch_chooser sets
    it. ``profile`` times the adb commands and the DOM reads (see
    profile).
    """

    def __init__(self, serial: str | None = None, adb: str = "adb", out_dir: Path = OUT_DIR, fast_dump: bool = False):
        self.serial = serial
        self.adb_path = adb
        self.out_dir = Path(out_dir)
        self.last_xml = ""
        self.verbose = False
        self.redactor = Redactor()
        self.secret_typed = False
        self.recover_unreadable = True
        self.recoveries_left: int | None = None
        self.chooser_dismissals_left: int | None = None
        self.report: Callable[[str], None] = self._print_line
        self._recovering = False
        self._sdk: int | None = None
        self.fast_dump = fast_dump
        self._dom = None  # domdump.DomReader, made by the first DOM read
        self._uiautomator_only = 0
        self._input_at = 0.0  # time.monotonic() at the end of the latest ``input`` command
        self._dom_failures = 0
        self.on_dump: Callable[[list[Node]], bool] | None = None
        self._in_on_dump = False
        self._screen_size: tuple[int, int] | None = None
        self.profile = Profile()

    def _print_line(self, message: str) -> None:
        """Prints message as a progress line, indented, secrets masked."""
        print(f"    {self.redact(message)}", flush=True)

    def redact(self, text: str) -> str:
        """text with every registered secret masked (see redact.Redactor)."""
        return self.redactor.redact(text)

    # ── adb ───────────────────────────────────────────────────────────────

    def adb(self, *args: str, timeout: float = 30, check: bool = True) -> bytes:
        """Runs ``adb [-s serial] args`` and returns its stdout as bytes.

        Raises AdbError on a non-zero exit (when check) or a timeout. The
        verbose line and the error message show an argument that holds a
        registered secret as MASK, and the error's stderr masked. Its time
        goes to profile, under the kind of args (profile.classify).
        """
        cmd = [self.adb_path] + (["-s", self.serial] if self.serial else []) + list(args)
        shown = " ".join(MASK if self.redactor.holds(a) else a for a in args)
        if self.verbose:
            print("    $ " + " ".join(MASK if self.redactor.holds(c) else shlex.quote(c) for c in cmd))
        started = self.profile.clock()
        try:
            proc = subprocess.run(cmd, capture_output=True, timeout=timeout)
        except subprocess.TimeoutExpired:
            raise AdbError(
                tr(f"adb trop long ({timeout}s) : {shown}", f"adb timed out ({timeout}s): {shown}")
            ) from None
        except FileNotFoundError as exc:
            raise AdbError(tr("adb introuvable dans le PATH", "adb not found in PATH")) from exc
        finally:
            self.profile.record(args, self.profile.clock() - started)
        if check and proc.returncode != 0:
            err = self.redact((proc.stderr or proc.stdout).decode("utf-8", "replace").strip())
            raise AdbError(f"adb {shown} → {proc.returncode}: {err}")
        return proc.stdout

    def shell(self, *args: str, timeout: float = 30, check: bool = True) -> str:
        """``adb shell args``, stdout decoded. Arguments are joined by adb, see textinput.

        An ``input`` command (tap, swipe, key, text) stamps its end for
        the DOM read (see INPUT_SETTLE).
        """
        try:
            return self.adb("shell", *args, timeout=timeout, check=check).decode("utf-8", "replace")
        finally:
            if args and args[0] == "input":
                self._input_at = time.monotonic()

    def ensure_connected(self) -> str:
        """The serial of the phone in use; raises AdbError when none or several are ready."""
        out = subprocess.run([self.adb_path, "devices"], capture_output=True, text=True).stdout
        ready = [line.split()[0] for line in out.splitlines()[1:] if line.strip().endswith("\tdevice")]
        if self.serial:
            if self.serial not in ready:
                raise AdbError(
                    tr(f"téléphone {self.serial} absent : {ready}", f"phone {self.serial} not connected: {ready}")
                )
            return self.serial
        if len(ready) != 1:
            raise AdbError(
                tr(
                    f"{len(ready)} téléphone(s) prêt(s), --serial requis : {ready}",
                    f"{len(ready)} phone(s) ready, --serial needed: {ready}",
                )
            )
        self.serial = ready[0]
        return self.serial

    @property
    def is_tcp(self) -> bool:
        """Whether adb reaches the phone over the network (``host:port`` serial)."""
        return bool(self.serial and ":" in self.serial)

    # ── reading the screen ────────────────────────────────────────────────

    def dump(self, retries: int = 3) -> list[Node]:
        """The nodes of the current screen, in document order (read_screen), once on_dump is done with them.

        When on_dump is set, it sees the nodes read; when it returns True
        (it acted on the phone, as dismissing a dialog), the screen is
        read again and shown to it again, ON_DUMP_ROUNDS times at most:
        the nodes returned are the first read on_dump leaves alone. Every
        read returned has been shown to on_dump: when it acts on the read
        after its ON_DUMP_ROUNDS rounds, UiError, whatever bound on_dump
        keeps itself. on_dump does not run for the reads it makes itself,
        nor when the caller reads the screen with read_screen.
        """
        nodes = self.read_screen(retries)
        hook = self.on_dump
        if hook is None or self._in_on_dump:
            return nodes
        self._in_on_dump = True
        try:
            for _ in range(ON_DUMP_ROUNDS):
                if not hook(nodes):
                    return nodes
                nodes = self.read_screen(retries)
            if hook(nodes):
                raise UiError(
                    tr(
                        f"l'écran reste couvert après {ON_DUMP_ROUNDS + 1} actions sur ce qui le couvre",
                        f"the screen stays covered after {ON_DUMP_ROUNDS + 1} actions on what covers it",
                    )
                )
        finally:
            self._in_on_dump = False
        return nodes

    def read_screen(self, retries: int = 3) -> list[Node]:
        """The nodes of the current screen, in document order, on_dump left out.

        With fast_dump on, outside uiautomator_only and a round trip by the
        home screen, the page's DOM answers first (domdump.DomReader.read),
        INPUT_SETTLE seconds after the latest input at the earliest: only
        while the app's page is visible, still and its window holds the
        focus, and only once a recent uiautomator dump has given the
        WebView's place on the screen. Any other case takes
        uiautomator_dump, silently (an app without DevTools, a release
        build, is said once in verbose mode: see domdump.DomReader); a
        failure of the DOM read itself too, until DOM_FAILURES_MAX in a
        row turn fast_dump off for the run, said once.
        """
        if self.fast_dump and not self._uiautomator_only and not self._recovering:
            nodes = self._dom_dump(retries)
            if nodes is not None:
                return nodes
        return self.uiautomator_dump(retries)

    def _dom_dump(self, retries: int) -> list[Node] | None:
        """The nodes the DOM gives, last_xml set; a uiautomator dump when the origin is needed; None otherwise."""
        from . import domdump

        reader = self.dom_reader()
        if not reader.may_answer():
            return None
        wait = INPUT_SETTLE - (time.monotonic() - self._input_at)
        if wait > 0:
            time.sleep(wait)
        phone_before, started = self.profile.phone_seconds, self.profile.clock()
        result = None
        try:
            result = reader.read()
        except Exception as exc:  # noqa: BLE001 — any failure of the fast read falls back to uiautomator
            self._dom_failures += 1
            if self._dom_failures >= DOM_FAILURES_MAX:
                self.fast_dump = False
                self.report(
                    tr(
                        f"⚠ lecture DOM en échec {self._dom_failures} fois de suite, uiautomator seul "
                        f"désormais : {type(exc).__name__}: {exc}",
                        f"⚠ DOM read failed {self._dom_failures} times in a row, uiautomator only from now "
                        f"on: {type(exc).__name__}: {exc}",
                    )
                )
            return None
        finally:
            # The adb commands of a connection are filed already, under their own kind. Only a
            # dump built from the DOM counts as a DOM read; a refusal, a failure or a request for
            # the origin adds its seconds alone, the uiautomator read that follows counting itself.
            spent = self.profile.clock() - started - (self.profile.phone_seconds - phone_before)
            built = result is not None and result is not domdump.NEED_ORIGIN
            self.profile.add("dom", spent, 1 if built else 0)
        self._dom_failures = 0
        if result is domdump.NEED_ORIGIN:
            return self.uiautomator_dump(retries)
        if result is None:
            return None
        self.last_xml, nodes = result
        return nodes

    @property
    def last_from_dom(self) -> bool:
        """Whether last_xml was built from the DOM (domdump.from_dom), not dumped by uiautomator."""
        from . import domdump

        return domdump.from_dom(self.last_xml)

    def dom_reader(self):
        """The DOM reader of this device (domdump.DomReader), made on first use."""
        from . import domdump

        if self._dom is None:
            self._dom = domdump.DomReader(self)
        return self._dom

    def devtools_reply(self, expression: str, timeout: float = 5.0) -> dict | None:
        """The raw reply to one Runtime.evaluate over the DOM reader's open websocket; None when none is open.

        webview reads through it while it is open: a page that already has
        a DevTools client lists no websocket for a second one.
        """
        if self._dom is None or not self._dom.connected:
            return None
        return self._dom.evaluate(expression, timeout)

    @contextlib.contextmanager
    def uiautomator_only(self) -> Iterator[None]:
        """Within the block, dump reads the screen with uiautomator only, never from the DOM."""
        self._uiautomator_only += 1
        try:
            yield
        finally:
            self._uiautomator_only -= 1

    def close(self) -> None:
        """Closes the DOM reader's websocket and removes its adb forward, when one is open."""
        if self._dom is not None:
            self._dom.close()

    def uiautomator_dump(self, retries: int = 3) -> list[Node]:
        """The nodes of the current screen as ``uiautomator dump`` reads them, in document order.

        ``uiautomator dump`` fails while the screen animates ("could not get
        idle state"): each failure is retried after half a second. The
        command ends with ``2>&1``, run by the phone's shell, so its stderr
        comes back on stdout: Android prints its errors (« null root node »)
        on one or the other depending on the version.

        When every try answers « null root node », one round trip by the
        home screen (recover_window) is made, then the dump is tried again
        with as many retries: one round trip per call at most, none when
        recover_unreadable is off, during a round trip, or once
        recoveries_left reaches 0. The last answer ends the AdbError
        (explain_dump_failure).
        """
        xml, answer = self._read_dump(retries)
        if xml is None and NULL_ROOT in answer.lower() and self._may_recover():
            self.recover_window()
            xml, answer = self._read_dump(retries)
        if xml is None:
            raise AdbError(self.redact(explain_dump_failure(answer)))
        self.last_xml = xml
        nodes = parse_dump(xml)
        if self._dom is not None:
            self._dom.note_uiautomator(xml, nodes)
        return nodes

    def _read_dump(self, retries: int) -> tuple[str | None, str]:
        """(xml, "") from the first of retries dumps that succeeds, else (None, the last answer)."""
        answer = ""
        for _ in range(retries):
            out = self.shell("uiautomator", "dump", DUMP_ON_PHONE, "2>&1", check=False, timeout=30)
            if "dumped to" in out:
                return self.adb("exec-out", "cat", DUMP_ON_PHONE).decode("utf-8", "replace"), ""
            answer = out.strip()
            time.sleep(0.5)
        return None, answer

    def _may_recover(self) -> bool:
        """Whether dump may make a round trip now, taking one from recoveries_left when bounded."""
        if not self.recover_unreadable or self._recovering:
            return False
        if self.recoveries_left is None:
            return True
        if self.recoveries_left <= 0:
            return False
        self.recoveries_left -= 1
        return True

    def recover_window(self) -> None:
        """HOME, then the app reopened from its launcher icon: a window left unreadable reads again.

        Reports the round trip once (report). The relaunch is the launcher
        intent (launch_from_icon), which brings back the app's existing
        task, screen included; launch names MainActivity instead, not the
        task an activity-alias started. Dumps nothing itself.
        """
        self._recovering = True
        try:
            self.report(
                tr(
                    "🔄 fenêtre illisible (null root node) : aller-retour par l'accueil",
                    "🔄 unreadable window (null root node): round trip by the home screen",
                )
            )
            self.keyevent(KEYCODE_HOME)
            time.sleep(RECOVER_HOME_WAIT)
            self.launch_from_icon()
            time.sleep(RECOVER_SETTLE)
        finally:
            self._recovering = False

    @contextlib.contextmanager
    def recoveries(self, count: int) -> Iterator[None]:
        """Within the block, dump makes at most count round trips in all.

        An enclosing bound still holds: the block gets the lesser of the
        two, and the round trips made in it count against the enclosing
        one after the block.
        """
        previous = self.recoveries_left
        granted = count if previous is None else min(count, previous)
        self.recoveries_left = granted
        try:
            yield
        finally:
            used = granted - max(0, self.recoveries_left or 0)
            self.recoveries_left = None if previous is None else previous - used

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
        return find_all(self.wait_dump(timeout, **criteria), **criteria)[0]

    def wait_dump(self, timeout: float = 15, **criteria) -> list[Node]:
        """Dumps until a node meets the criteria; returns that whole dump, as wait_for raises.

        The caller looks for what else it needs in the same dump, instead
        of reading the same screen again.
        """
        deadline = time.monotonic() + timeout
        while True:
            nodes = self.dump()
            if find_all(nodes, **criteria):
                return nodes
            if time.monotonic() >= deadline:
                wanted = describe(criteria)
                raise UiTimeout(
                    self.redact(
                        tr(f"introuvable après {timeout:.0f}s : {wanted}", f"not found after {timeout:.0f}s: {wanted}")
                    )
                )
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
                raise UiTimeout(
                    self.redact(tr(f"aucun après {timeout:.0f}s : {wanted}", f"none after {timeout:.0f}s: {wanted}"))
                )
            time.sleep(0.3)

    def wait_gone(self, timeout: float = 15, **criteria) -> None:
        """Dumps until no node meets the criteria; raises UiTimeout otherwise."""
        deadline = time.monotonic() + timeout
        while True:
            if self.find(**criteria) is None:
                return
            if time.monotonic() >= deadline:
                raise UiTimeout(
                    self.redact(
                        tr(
                            f"toujours présent après {timeout:.0f}s : {describe(criteria)}",
                            f"still shown after {timeout:.0f}s: {describe(criteria)}",
                        )
                    )
                )
            time.sleep(0.3)

    def require(self, nodes: list[Node] | None = None, **criteria) -> Node:
        """find(), raising UiError instead of returning None."""
        node = self.find(nodes, **criteria)
        if node is None:
            raise UiError(self.redact(tr(f"introuvable : {describe(criteria)}", f"not found: {describe(criteria)}")))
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
        raise UiError(
            self.redact(
                tr(
                    f"introuvable même en défilant : {describe(criteria)}",
                    f"not found while scrolling: {describe(criteria)}",
                )
            )
        )

    def type_text(self, text: str, secret: bool = False) -> None:
        """Types text into the focused field (ASCII only, see textinput).

        With secret, text is registered with the redactor before anything
        runs, secret_typed turns true, and an untypable text raises
        UnsupportedText naming no character of it. The caller reads back
        no secret field by its text: a field is found by its id or place.
        """
        if not secret:
            self.shell("input", "text", escape_input_text(text))
            return
        self.redactor.add(text)
        self.secret_typed = True
        try:
            arg = escape_input_text(text, secret=True)
        except UnsupportedText as exc:
            raise UnsupportedText(self.redact(str(exc))) from None
        self.shell("input", "text", arg)

    def type_checked(
        self,
        text: str,
        field: dict | Callable[[list[Node]], Node | None],
        expected: str | None = None,
        secret: bool = False,
        attempts: int = TYPE_ATTEMPTS,
        settle: float = 5.0,
    ) -> None:
        """Types text into the focused field and reads the field back until it holds expected.

        field finds the field in a dump: criteria of nodes.matches, or a
        function of the dump's nodes returning the node or None. It never
        names the text, so a secret stays out of every criterion. expected
        is the whole text the field must read once typed (text, for a field
        that was empty). Before the first attempt the soft keyboard is
        awaited (wait_keyboard); each read polls up to settle seconds.

        A field reading anything else is found again in a fresh dump and
        touched at the end of its text (tap_end), since the app may
        re-render it on the first key and drop its focus; once the keyboard
        shows, the field is emptied (empty_field) and expected is typed
        whole, up to attempts tries in all. A dump lacking the field is
        polled through: raises UiError when no dump holds it within settle
        seconds of the keys, or within FIND_AGAIN seconds before a retry,
        and when it still reads something else: the message gives
        the expected length and the text read, only both lengths when
        secret. A field the accessibility tree masks (a password) reads
        dots and cannot be checked this way.
        """
        expected = text if expected is None else expected
        self.wait_keyboard()
        read = ""
        for attempt in range(attempts):
            if attempt:
                node = self._wait_field(field, FIND_AGAIN)
                if node is None:
                    raise UiError(
                        self.redact(
                            tr("champ introuvable pour le retaper : ", "field not found again to retype: ")
                            + self._field_name(field)
                        )
                    )
                self.tap_end(node)
                self.wait_keyboard()
                self.empty_field(field, node.text, min(settle, CLEAR_SETTLE))
            self.type_text(text if attempt == 0 else expected, secret=secret)
            found = self._read_field(field, expected, settle)
            if found is None:
                raise UiError(
                    self.redact(
                        tr("champ introuvable après la frappe : ", "field not found after typing: ")
                        + self._field_name(field)
                    )
                )
            read = found
            if read == expected:
                return
        if secret:
            shown = tr(
                f"{len(read)} caractère(s) lu(s) pour {len(expected)}", f"{len(read)} chars read for {len(expected)}"
            )
        else:
            shown = tr(
                f"attendu {expected!r} ({len(expected)}), lu {read!r} ({len(read)})",
                f"expected {expected!r} ({len(expected)}), read {read!r} ({len(read)})",
            )
        raise UiError(
            self.redact(
                tr(
                    f"texte mal reçu après {attempts} essais : {shown}",
                    f"typed text garbled after {attempts} tries: {shown}",
                )
            )
        )

    def _locate(self, field, nodes: list[Node] | None = None) -> Node | None:
        """The node field finds in nodes, or in a fresh dump; None when absent."""
        nodes = self.dump() if nodes is None else nodes
        return field(nodes) if callable(field) else self.find(nodes, **field)

    def _wait_field(self, field, timeout: float) -> Node | None:
        """The node field finds, dumping until one holds it; None once timeout seconds pass."""
        deadline = time.monotonic() + timeout
        while True:
            node = self._locate(field)
            if node is not None or time.monotonic() >= deadline:
                return node
            time.sleep(0.3)

    @staticmethod
    def _field_name(field) -> str:
        """field for an error message: its criteria, or the name of its function."""
        return describe(field) if isinstance(field, dict) else getattr(field, "__name__", repr(field))

    def _read_field(self, field, expected: str, settle: float) -> str | None:
        """The text of field, polled until it reads expected or settle seconds pass.

        A dump lacking the field, as one taken while the app re-renders it,
        is polled through like a wrong text. Returns the text of the last
        dump that held the field; None when no dump held it within settle
        seconds.
        """
        deadline = time.monotonic() + settle
        text = None
        while True:
            node = self._locate(field)
            if node is not None:
                text = node.text
                if text == expected:
                    return text
            if time.monotonic() >= deadline:
                return text
            time.sleep(0.3)

    def tap_end(self, node: Node) -> None:
        """Touches node just inside its bottom-right corner.

        In a text field that point lies past the last character of the
        last line, where the cursor then goes, wrapped lines included;
        the centre of a wrapped field puts it in the middle of the text.
        """
        x1, y1, x2, y2 = node.bounds
        x = x2 - max(1, min(16, (x2 - x1) // 4))
        y = y2 - max(1, min(16, (y2 - y1) // 4))
        self.tap((x, y))

    def sdk(self) -> int:
        """The phone's API level (``ro.build.version.sdk``), read once; 0 when unreadable."""
        if self._sdk is None:
            out = self.shell("getprop", "ro.build.version.sdk", check=False).strip()
            self._sdk = int(out) if out.isdigit() else 0
        return self._sdk

    def move_to_end(self) -> None:
        """Puts the cursor of the focused field after its last character.

        MOVE_END alone reaches the end of the current visual line only, so
        a wrapped text keeps its following lines after the cursor. From API
        31, CTRL+MOVE_END (``input keycombination``) reaches the end of the
        text; before, only MOVE_END is sent, and the caller touches the
        field with tap_end first so the cursor is already on its last line.
        """
        if self.sdk() >= KEYCOMBINATION_SDK:
            self.shell("input", "keycombination", str(KEYCODE_CTRL_LEFT), str(KEYCODE_MOVE_END), check=False)
        else:
            self.keyevent(KEYCODE_MOVE_END)

    def clear_focused(self, length: int) -> None:
        """Erases the focused field, holding about length characters, wherever its cursor is.

        The cursor goes to the end of the text (CTRL+MOVE_END from API 31,
        MOVE_END before), then length + CLEAR_MARGIN deletions erase what
        lies before it and as many forward deletions what lies after, for
        the case the cursor stopped at the end of a wrapped line. All keys
        go in one ``input keyevent``; a deletion past either end of the
        field does nothing.
        """
        count = max(0, length) + CLEAR_MARGIN
        keys = [str(KEYCODE_DEL)] * count + [str(KEYCODE_FORWARD_DEL)] * count
        if self.sdk() >= KEYCOMBINATION_SDK:
            self.shell("input", "keycombination", str(KEYCODE_CTRL_LEFT), str(KEYCODE_MOVE_END), check=False)
        else:
            keys.insert(0, str(KEYCODE_MOVE_END))
        self.shell("input", "keyevent", *keys)

    def empty_field(self, field, text: str, settle: float = CLEAR_SETTLE) -> None:
        """Clears the focused field, which read text, and reads it back.

        clear_focused deletes len(text) characters plus a margin; a field
        that still reads something after settle seconds gets select-all
        (CTRL+A, from API 31) and one deletion. A field showing its hint
        once empty reads the hint, and select-all then deletes nothing.
        The caller's read-back of the typed text stays the final judge, so
        a field left non-empty raises nothing here.
        """
        self.clear_focused(len(text))
        left = self._read_field(field, "", settle)
        if left and self.sdk() >= KEYCOMBINATION_SDK:
            self.shell("input", "keycombination", str(KEYCODE_CTRL_LEFT), str(KEYCODE_A), check=False)
            self.keyevent(KEYCODE_DEL)

    def wait_keyboard(self, timeout: float = IME_WAIT) -> bool:
        """Waits until the soft keyboard shows, then IME_SETTLE seconds; returns whether it showed.

        A field typed without the keyboard (a hardware keyboard, a field
        that opens none) costs timeout seconds and is typed anyway.
        """
        deadline = time.monotonic() + timeout
        while not self.keyboard_shown():
            if time.monotonic() >= deadline:
                return False
            time.sleep(0.3)
        time.sleep(IME_SETTLE)
        return True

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

    def launch_from_icon(self) -> None:
        """Opens the app as its launcher icon does: its existing task comes back as it was."""
        self.shell("monkey", "-p", PACKAGE, "-c", LAUNCHER_CATEGORY, "1", check=False)

    def force_stop(self) -> None:
        """Stops the app's process. Its data stays: this is not ``pm clear``."""
        self.shell("am", "force-stop", PACKAGE)

    def app_window_focused(self) -> bool:
        """Whether the focused window is the app's activity window, where its WebView draws (base_window_focused)."""
        return base_window_focused(self.shell(WINDOW_FOCUS_COMMAND, check=False), PACKAGE)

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
            raise UiError(tr(f"{PACKAGE} n'est pas installé", f"{PACKAGE} is not installed"))
        return name.group(1), code.group(1)

    def screen_size(self) -> tuple[int, int]:
        """Width and height in pixels (``wm size``, the override when set), read once.

        ``wm size`` gives the display's natural size, whatever the
        rotation, so one read serves the whole run.
        """
        if self._screen_size is None:
            out = self.shell("wm", "size")
            sizes = re.findall(r"(\d+)x(\d+)", out)
            if not sizes:
                raise AdbError(tr(f"wm size illisible : {out!r}", f"wm size unreadable: {out!r}"))
            w, h = sizes[-1]
            self._screen_size = int(w), int(h)
        return self._screen_size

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
        """Saves a fresh dump (else the last one) and the screen as PNG under out_dir.

        The dump the step read last, when it differs from the fresh one, is
        saved too, under LAST_SEEN_SUFFIX: it is what the failing check saw,
        and the screen may have changed in between. A dump built from the
        DOM says so on its ``<hierarchy>`` (``source="dom"``).

        The fresh dump makes no round trip by the home screen and is not
        shown to on_dump: the evidence is the screen the failure left. It
        is a real ``uiautomator dump`` (uiautomator_only), never the DOM
        read: the evidence is what Android's accessibility shows, the ground truth
        the DOM read imitates. When it fails, the last dump stands in for
        it under the main name only when uiautomator gave it; one built
        from the DOM keeps LAST_SEEN_SUFFIX, so the main name is never a
        DOM read.

        The dump is written with the registered secrets and the patterns
        of one masked (see redact); once a secret was typed (secret_typed),
        the text of every editable field is masked too, since a field may
        hold the secret misspelled. A PNG cannot be masked, so none is
        taken once a secret was typed or while the dump shows one: the
        dump stays the evidence. Returns the files written; a capture that
        fails is skipped, so the original failure stays the one reported.
        """
        stamp = time.strftime("%Y%m%d-%H%M%S")
        base = self.out_dir / f"{stamp}_{re.sub(r'[^A-Za-z0-9_.-]+', '_', name)}"
        written: list[Path] = []
        seen = self.last_xml
        recover, self.recover_unreadable = self.recover_unreadable, False
        hook, self.on_dump = self.on_dump, None
        try:
            with self.uiautomator_only():
                self.dump()
        except Exception:  # noqa: BLE001 — evidence is best effort
            pass
        finally:
            self.recover_unreadable = recover
            self.on_dump = hook
        if not self.secret_typed and not self.redactor.holds(self.last_xml):
            try:
                written.append(self.screenshot(base.with_suffix(".png")))
            except Exception:  # noqa: BLE001
                pass
        fresh = "" if self.last_from_dom else self.last_xml
        dumps = [(base.with_suffix(".xml"), fresh)]
        if seen and seen != fresh:
            dumps.append((base.with_name(base.name + LAST_SEEN_SUFFIX), seen))
        for xml_path, xml in dumps:
            if not xml:
                continue
            xml_path.parent.mkdir(parents=True, exist_ok=True)
            xml = mask_fields(xml) if self.secret_typed else xml
            xml_path.write_text(self.redact(xml), encoding="utf-8")
            written.append(xml_path)
        return written


def base_window_focused(out: str, package: str) -> bool:
    """Whether out (WINDOW_FOCUS_COMMAND) names a focused window of package whose type is BASE_APPLICATION.

    The type is read from the first ``mAttrs`` line after the window's
    ``Window #N Window{id …}`` line. A dialog of the app, its own window
    of type APPLICATION, another package, no focus (``mCurrentFocus=null``)
    or an output that does not parse all read False.
    """
    focus = re.search(r"mCurrentFocus=Window\{(\S+) \S+ ([^}\s]+)", out)
    if not focus or not focus.group(2).startswith(package + "/"):
        return False
    types: dict[str, str] = {}
    current = None
    for line in out.splitlines():
        window = re.search(r"Window #\d+ Window\{(\S+) ", line)
        if window:
            current = window.group(1)
            continue
        kind = re.search(r"mAttrs=.*\bty=(\w+)", line)
        if kind and current is not None and current not in types:
            types[current] = kind.group(1)
    return types.get(focus.group(1)) == BASE_WINDOW_TYPE
