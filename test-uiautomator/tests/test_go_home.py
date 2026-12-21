"""Offline tests of reset_to_home, the step every scenario starts with: no phone, no adb.

PhoneApp plays the app as a small state machine: a screen, the soft
keyboard over the bottom of it, back and the « Accueil » tab moving
between screens. The screens are invented, shaped like the app's dumps.
"""

from __future__ import annotations

import contextlib
import io
import itertools
import os
import sys
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
# The messages these tests read are the French ones, whatever UIA_LANG the shell exports.
os.environ["UIA_LANG"] = "fr"

from test_bench_setup import dump, node  # noqa: E402

import run  # noqa: E402
from uia import app, device  # noqa: E402
from uia.device import KEYCODE_BACK, Device  # noqa: E402
from uia.errors import UiTimeout  # noqa: E402
from uia.nodes import parse_dump  # noqa: E402

NAV = (
    node(rid=app.NAV_ID, cls="com.google.android.material.navigation.NavigationView", bounds="[0,2400][1440,2700]"),
    node(app.NAV_HOME, cls="android.widget.TextView", bounds="[190,2500][370,2600]"),
    node(app.NAV_OPTIONS, cls="android.widget.TextView", bounds="[1050,2500][1260,2600]"),
)
CONTENT = node(rid=app.CONTENT_ID, bounds="[0,100][1440,2400]")
TITLE = node("uia-invented", rid=app.NOTE_TITLE_ID, cls="android.widget.EditText", bounds="[80,750][1360,860]")

SCREENS = {
    "editor": dump(CONTENT, TITLE, *NAV),
    "editor_no_nav": dump(CONTENT, TITLE),
    "list": dump(CONTENT, node("Notes", cls="android.widget.TextView"), node(rid=app.NOTES_ADD_ID), *NAV),
    "home": dump(CONTENT, node(rid=app.HOME_ID), node("NOTES", cls="android.widget.TextView"), *NAV),
    "modal": dump(CONTENT, node("Une fenêtre", cls="android.widget.TextView"), *NAV),
    "boot": dump(node("Vérification migrations…", rid=app.BOOT_SCREEN_ID, bounds="[0,0][1440,2700]")),
    "launcher": dump(node("Horloge", pkg="com.example.launcher")),
    "permission": dump(node("Refuser", pkg="com.google.android.permissioncontroller")),
}
# Where back leads from each screen; the home screen's back leaves the app
BACK = {
    "editor": "list",
    "editor_no_nav": "list",
    "list": "home",
    "modal": "editor",
    "home": "launcher",
    "permission": "list",
}
KEYBOARD_TOP = 1600  # the soft keyboard covers y >= this


@contextlib.contextmanager
def no_wait():
    """Sleeps return at once and the clock jumps one second per read."""
    clock = itertools.count()
    with (
        mock.patch.object(device.time, "sleep", lambda s: None),
        mock.patch.object(device.time, "monotonic", lambda: float(next(clock))),
    ):
        yield


class PhoneApp(Device):
    """The app on a fake phone; events records what reached it, in order.

    A tap under KEYBOARD_TOP while the keyboard shows lands on a key and is
    recorded as "typed". A tap on « Accueil » opens the home screen, except
    on the "modal" screen, which swallows it. boot_dumps dumps show the boot
    screen before the first screen; the launch_misses first launches leave
    another app in front.
    """

    def __init__(self, screen: str, keyboard: bool = False, boot_dumps: int = 0, launch_misses: int = 0):
        super().__init__(serial="FAKE")
        self.launch_misses = launch_misses
        self.screen = screen
        self.keyboard = keyboard
        self.boot_dumps = boot_dumps
        self.events: list[str] = []
        self.commands: list[tuple[str, ...]] = []

    def adb(self, *args, timeout=30, check=True):
        self.commands.append(args)
        shell = args[1:] if args[:1] == ("shell",) else ()
        if shell[:2] == ("dumpsys", "input_method"):
            return f"mInputShown={'true' if self.keyboard else 'false'}".encode()
        if shell[:2] == ("input", "keyevent") and shell[2] == str(KEYCODE_BACK):
            if self.keyboard:
                self.keyboard = False
                self.events.append("back:keyboard")
            else:
                self.events.append(f"back:{self.screen}")
                self.screen = BACK.get(self.screen, self.screen)
        elif shell[:2] == ("input", "tap"):
            x, y = int(shell[2]), int(shell[3])
            if self.keyboard and y >= KEYBOARD_TOP:
                self.events.append("typed")
            elif 2500 <= y <= 2600 and 190 <= x <= 370:
                self.events.append(f"accueil:{self.screen}")
                if self.screen != "modal":
                    self.screen = "home"
        elif shell[:2] == ("am", "start"):
            self.events.append("launch")
            if self.launch_misses:
                self.launch_misses -= 1
            elif self.screen == "launcher":
                self.screen = "home"
        return b""

    def dump(self, retries=3):
        if self.boot_dumps:
            self.boot_dumps -= 1
            self.last_xml = SCREENS["boot"]
        else:
            self.last_xml = SCREENS[self.screen]
        return parse_dump(self.last_xml)

    def screen_size(self):
        return 1440, 2712


class ResetToHomeTest(unittest.TestCase):
    def go(self, d: PhoneApp, **kw) -> None:
        with no_wait():
            app.reset_to_home(d, **kw)

    def assert_never_destructive(self, d: PhoneApp) -> None:
        joined = [" ".join(c) for c in d.commands]
        self.assertFalse([c for c in joined if "force-stop" in c or "pm clear" in c])

    def test_editor_with_keyboard_hides_it_before_tapping_accueil(self):
        d = PhoneApp("editor", keyboard=True)
        self.go(d)
        self.assertEqual(d.screen, "home")
        self.assertEqual(d.events, ["launch", "back:keyboard", "accueil:editor"])
        self.assertNotIn("typed", d.events)
        self.assert_never_destructive(d)

    def test_editor_without_navigation_is_backed_out_of(self):
        d = PhoneApp("editor_no_nav", keyboard=True)
        self.go(d)
        self.assertEqual(d.events, ["launch", "back:keyboard", "back:editor_no_nav", "accueil:list"])
        self.assertEqual(d.screen, "home")

    def test_modal_swallowing_accueil_gets_back(self):
        d = PhoneApp("modal")
        self.go(d)
        self.assertEqual(d.events, ["launch", "accueil:modal", "accueil:modal", "back:modal", "accueil:editor"])
        self.assertEqual(d.screen, "home")

    def test_already_home_touches_nothing(self):
        d = PhoneApp("home")
        self.go(d)
        self.assertEqual(d.events, ["launch"])

    def test_another_app_in_front_is_answered_by_launch(self):
        d = PhoneApp("launcher", launch_misses=1)
        self.go(d)
        self.assertEqual(d.events, ["launch", "launch"])
        self.assertEqual(d.screen, "home")

    def test_permission_request_is_dismissed_by_back_not_launch(self):
        # Launch leaves the request in front: back dismisses it
        d = PhoneApp("permission")
        self.go(d)
        self.assertEqual(d.events, ["launch", "back:permission", "accueil:list"])
        self.assertEqual(d.screen, "home")

    def test_boot_screen_is_waited_for(self):
        d = PhoneApp("home", boot_dumps=3)
        self.go(d)
        self.assertFalse([e for e in d.events if e.startswith("back")])

    def test_stuck_screen_times_out_with_bounded_backs(self):
        d = PhoneApp("modal")
        with mock.patch.dict(BACK, modal="modal"), self.assertRaises(UiTimeout):
            self.go(d, timeout=60)
        self.assertEqual(sum(e.startswith("back") for e in d.events), 4)
        self.assert_never_destructive(d)


class StartFromHomeTest(unittest.TestCase):
    """run.py goes home before each scenario; a failure there is printed, never raised."""

    def test_scenario_starts_home(self):
        d = PhoneApp("editor", keyboard=True)
        with no_wait():
            run.start_from_home(d)
        self.assertEqual(d.screen, "home")

    def test_failure_is_printed(self):
        d = PhoneApp("modal")
        out = io.StringIO()
        with no_wait(), mock.patch.dict(BACK, modal="modal"), contextlib.redirect_stdout(out):
            run.start_from_home(d)
        self.assertIn("accueil non atteint", out.getvalue())


class AtHomeTest(unittest.TestCase):
    def test_markers(self):
        self.assertTrue(app.at_home(parse_dump(SCREENS["home"])))
        self.assertFalse(app.at_home(parse_dump(SCREENS["list"])))  # its heading also reads Notes
        self.assertFalse(app.at_home(parse_dump(SCREENS["editor"])))
        card_only = dump(CONTENT, node("NOTES", cls="android.widget.TextView"), *NAV)
        self.assertTrue(app.at_home(parse_dump(card_only)))
        button_only = dump(CONTENT, node("", desc="4 notes — ouvrir la liste", cls="android.widget.Button"), *NAV)
        self.assertTrue(app.at_home(parse_dump(button_only)))


if __name__ == "__main__":
    unittest.main()
