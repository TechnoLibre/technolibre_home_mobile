"""Offline tests of the keep_awake scenario's helpers: no phone, no adb.

The dumpsys fixtures are invented and trimmed to the app's window block;
the screens are built here, shaped like a DOM read of the Options row.
"""

from __future__ import annotations

import os
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
# The messages these tests read are the French ones, whatever UIA_LANG the shell exports.
os.environ["UIA_LANG"] = "fr"

from test_bench_setup import RecordingDevice  # noqa: E402

from scenarios import DEFAULT, SCENARIOS  # noqa: E402
from scenarios import keep_awake as scenario  # noqa: E402
from uia import keep_awake  # noqa: E402
from uia.errors import UiError  # noqa: E402
from uia.nodes import parse_dump  # noqa: E402

FIXTURES = ROOT / "tests" / "fixtures"


def fixture(name: str) -> str:
    return (FIXTURES / name).read_text(encoding="utf-8")


def row(*children: str) -> str:
    """The Options row keep-awake holding children, inside a hierarchy."""
    return (
        "<?xml version='1.0' ?><hierarchy rotation=\"0\">"
        '<node text="" resource-id="keep-awake" class="android.view.View" package="ca.erplibre.home" '
        'content-desc="" bounds="[0,400][1080,1200]">' + "".join(children) + "</node></hierarchy>"
    )


def box(text: str = "", checkable: bool = True, checked: bool = False) -> str:
    return (
        f'<node text="{text}" resource-id="" class="android.widget.CheckBox" package="ca.erplibre.home" '
        f'content-desc="" checkable="{str(checkable).lower()}" checked="{str(checked).lower()}" '
        'bounds="[40,600][1040,700]"/>'
    )


HEADER = (
    '<node text="Mise en veille ▲" resource-id="" class="android.widget.Button" package="ca.erplibre.home" '
    'content-desc="" bounds="[0,400][900,500]"/>'
)
STAR = (
    '<node text="" resource-id="" class="android.widget.Button" package="ca.erplibre.home" '
    'content-desc="Épingler : Mise en veille" bounds="[900,400][1080,500]"/>'
)


class KeepScreenOnTest(unittest.TestCase):
    def test_flag_present(self):
        self.assertIs(keep_awake.keep_screen_on(fixture("dumpsys_window_keep_on.txt")), True)

    def test_flag_absent(self):
        self.assertIs(keep_awake.keep_screen_on(fixture("dumpsys_window_keep_off.txt")), False)

    def test_no_app_window_is_none(self):
        self.assertIsNone(keep_awake.keep_screen_on(fixture("dumpsys_window_keep_on.txt"), "com.example.other"))
        self.assertIsNone(keep_awake.keep_screen_on(""))

    def test_another_window_flag_does_not_count(self):
        other = (
            "  Window #2 Window{1a2b3c4 u0 com.example.other/com.example.other.Main}:\n"
            "    mAttrs={(0,0)(fillxfill) ty=BASE_APPLICATION\n"
            "      fl=KEEP_SCREEN_ON LAYOUT_IN_SCREEN\n"
        )
        self.assertIs(keep_awake.keep_screen_on(fixture("dumpsys_window_keep_off.txt") + other), False)
        self.assertIs(keep_awake.keep_screen_on(other + fixture("dumpsys_window_keep_off.txt")), False)

    def test_private_flags_do_not_count(self):
        text = fixture("dumpsys_window_keep_off.txt").replace("pfl=NO_MOVE_ANIMATION", "pfl=KEEP_SCREEN_ON")
        self.assertIs(keep_awake.keep_screen_on(text), False)

    def test_hexadecimal_flags(self):
        head = "  Window #1 Window{9e8d7c6 u0 ca.erplibre.home/ca.erplibre.home.MainActivity}:\n"
        self.assertIs(
            keep_awake.keep_screen_on(head + "    mAttrs=WM.LayoutParams{(0,0)(fillxfill) fl=#81810180\n"), True
        )
        self.assertIs(
            keep_awake.keep_screen_on(head + "    mAttrs=WM.LayoutParams{(0,0)(fillxfill) fl=#81810100\n"), False
        )


class RowTest(unittest.TestCase):
    def test_box_found_by_its_label(self):
        nodes = parse_dump(
            row(
                HEADER,
                STAR,
                box("Garder le Stream Deck allumé en veille", checked=False),
                box("Empêcher la mise en veille", checked=True),
            )
        )
        self.assertIs(keep_awake.box_checked(nodes), True)

    def test_box_in_english(self):
        nodes = parse_dump(row(HEADER, box("Prevent sleep", checked=True)))
        self.assertIs(keep_awake.box_checked(nodes), True)

    def test_first_box_when_none_is_named(self):
        nodes = parse_dump(row(HEADER, box(checked=True), box(checked=False)))
        self.assertIs(keep_awake.box_checked(nodes), True)

    def test_state_unknown_when_the_box_is_not_checkable(self):
        nodes = parse_dump(row(HEADER, box("Empêcher la mise en veille", checkable=False)))
        self.assertIsNotNone(keep_awake.screen_on_box(nodes))
        self.assertIsNone(keep_awake.box_checked(nodes))

    def test_collapsed_row_has_no_box(self):
        nodes = parse_dump(row(HEADER, STAR))
        self.assertIsNone(keep_awake.screen_on_box(nodes))
        self.assertIsNone(keep_awake.box_checked(nodes))

    def test_header_is_the_section_button_not_the_star(self):
        nodes = parse_dump(row(STAR, HEADER))
        header = keep_awake.section_header(nodes)
        self.assertIsNotNone(header)
        self.assertEqual(header.text, "Mise en veille ▲")


class Phone(RecordingDevice):
    """A RecordingDevice whose screen shows the box ticked as box, and whose window carries flag."""

    def __init__(self, box_on: bool, flag_on: bool):
        super().__init__()
        self.box_on, self.flag_on = box_on, flag_on

    def dump(self, retries=3):
        return parse_dump(row(HEADER, box("Empêcher la mise en veille", checked=self.box_on)))

    def shell(self, *args, timeout=30, check=True):
        self.calls.append(args)
        name = "dumpsys_window_keep_on.txt" if self.flag_on else "dumpsys_window_keep_off.txt"
        return fixture(name)


class WaitAgreeTest(unittest.TestCase):
    def test_box_and_flag_agree(self):
        d = Phone(box_on=True, flag_on=True)
        self.assertIs(keep_awake.wait_agree(d, expected=True, timeout=0), True)
        self.assertIn(("dumpsys", "window", "windows"), d.calls)

    def test_box_ahead_of_the_flag_fails(self):
        with self.assertRaises(UiError):
            keep_awake.wait_agree(Phone(box_on=True, flag_on=False), timeout=0)

    def test_agreeing_on_the_wrong_state_fails(self):
        with self.assertRaises(UiError):
            keep_awake.wait_agree(Phone(box_on=False, flag_on=False), expected=True, timeout=0)


class RegistrationTest(unittest.TestCase):
    def test_registered_and_run_by_default(self):
        self.assertIs(SCENARIOS["keep_awake"], scenario)
        self.assertIn("keep_awake", DEFAULT)
        self.assertEqual(scenario.TAPS % 2, 0)


if __name__ == "__main__":
    unittest.main()
