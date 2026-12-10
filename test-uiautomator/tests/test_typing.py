"""Offline tests of typing into a field: no phone, no adb.

The fake device below plays the phone's side of ``input text``,
``input keyevent``, ``uiautomator dump`` and ``dumpsys input_method``; the
texts typed and the secret are invented.
"""

from __future__ import annotations

import contextlib
import itertools
import os
import shlex
import sys
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
# The messages these tests read are the French ones, whatever UIA_LANG the shell exports.
os.environ["UIA_LANG"] = "fr"

from test_bench_setup import dump, node  # noqa: E402

from uia import app, applications, device  # noqa: E402
from uia.device import (  # noqa: E402
    CLEAR_MARGIN,
    KEYCODE_A,
    KEYCODE_BACK,
    KEYCODE_CTRL_LEFT,
    KEYCODE_DEL,
    KEYCODE_FORWARD_DEL,
    KEYCODE_MOVE_END,
    Device,
)
from uia.errors import UiError  # noqa: E402
from uia.nodes import parse_dump  # noqa: E402

FIELD_ID = "note__title"
SECRET = "pw-invented-7Kq"


@contextlib.contextmanager
def no_wait():
    """Sleeps return at once and the clock jumps one second per read, for the duration of a test."""
    clock = itertools.count()
    with (
        mock.patch.object(device.time, "sleep", lambda s: None),
        mock.patch.object(device.time, "monotonic", lambda: float(next(clock))),
    ):
        yield


class FieldDevice(Device):
    """The note editor with its title field focused; some ``input text`` lose characters.

    drops[i] is the slice of the typed text the i-th ``input text`` loses
    (None: nothing); past the list, nothing is lost. Text goes in at the
    cursor, only while the field has the focus; with blur_after_type, the
    first ``input text`` drops the focus, as an app that re-renders the
    field on its first key. The field wraps every `wrap` characters into
    visual lines: MOVE_END reaches the end of the cursor's line, CTRL+
    MOVE_END (``input keycombination``, from sdk 31) the end of the text,
    CTRL+A selects it all. A tap inside the field focuses it and puts the
    cursor at the end of the text in the bottom-right quarter, else at the
    end of the first line. Back hides the keyboard. gone_after_reads: the
    field leaves the dump after that many dumps. missing_reads: the numbers
    (from 1) of the dumps that lack the field, as one taken while the app
    re-renders it.
    """

    BOUNDS = (0, 100, 900, 180)

    def __init__(
        self,
        drops=(),
        initial="",
        sdk=34,
        wrap=1000,
        blur_after_type=False,
        gone_after_reads=None,
        missing_reads=(),
    ):
        super().__init__(serial="FAKE")
        self.drops = list(drops)
        self.value = initial
        self.cursor = len(initial)
        self.selected = False
        self.focused = True
        self.sdk_level = sdk
        self.wrap = wrap
        self.blur_after_type = blur_after_type
        self.gone_after_reads = gone_after_reads
        self.missing_reads = set(missing_reads)
        self.reads = 0
        self.typed: list[str] = []
        self.keys: list[list[int]] = []
        self.combos: list[list[int]] = []
        self.taps: list[tuple[int, int]] = []
        self.keyboard = True

    def _line_end(self):
        """The end of the visual line holding the cursor."""
        if not self.value:
            return 0
        line = min(self.cursor, len(self.value) - 1) // self.wrap
        return min(len(self.value), (line + 1) * self.wrap)

    def _key(self, code):
        if code == KEYCODE_BACK:
            self.keyboard = False
        elif not self.focused:
            return
        elif self.selected and code in (KEYCODE_DEL, KEYCODE_FORWARD_DEL):
            self.value, self.cursor, self.selected = "", 0, False
        elif code == KEYCODE_DEL and self.cursor:
            self.value = self.value[: self.cursor - 1] + self.value[self.cursor :]
            self.cursor -= 1
        elif code == KEYCODE_FORWARD_DEL:
            self.value = self.value[: self.cursor] + self.value[self.cursor + 1 :]
        elif code == KEYCODE_MOVE_END:
            self.cursor = self._line_end()

    def adb(self, *args, timeout=30, check=True):
        if args[:3] == ("shell", "input", "text"):
            text = shlex.split(args[3])[0].replace("%s", " ")
            self.typed.append(text)
            lost = self.drops.pop(0) if self.drops else None
            if lost is not None:
                text = text[: lost.start] + text[lost.stop :]
            if self.focused:
                self.value = self.value[: self.cursor] + text + self.value[self.cursor :]
                self.cursor += len(text)
            if self.blur_after_type:
                self.focused = self.blur_after_type = False
        elif args[:3] == ("shell", "input", "keyevent"):
            codes = [int(c) for c in args[3:]]
            self.keys.append(codes)
            for code in codes:
                self._key(code)
        elif args[:3] == ("shell", "input", "keycombination"):
            if self.sdk_level < 31:
                raise AssertionError("input keycombination sent below sdk 31")
            codes = [int(c) for c in args[3:]]
            self.combos.append(codes)
            if self.focused and codes == [KEYCODE_CTRL_LEFT, KEYCODE_MOVE_END]:
                self.cursor = len(self.value)
            elif self.focused and codes == [KEYCODE_CTRL_LEFT, KEYCODE_A]:
                self.selected = True
        elif args[:3] == ("shell", "input", "tap"):
            x, y = int(args[3]), int(args[4])
            self.taps.append((x, y))
            x1, y1, x2, y2 = self.BOUNDS
            if x1 <= x <= x2 and y1 <= y <= y2:
                self.focused, self.keyboard, self.selected = True, True, False
                if x > (x1 + x2) // 2 and y > (y1 + y2) // 2:
                    self.cursor = len(self.value)
                else:
                    self.cursor = min(len(self.value), self.wrap)
        elif args[:2] == ("shell", "getprop"):
            return f"{self.sdk_level}\n".encode()
        elif args[:2] == ("shell", "dumpsys") and "input_method" in args:
            return f"mInputShown={'true' if self.keyboard else 'false'}".encode()
        return b""

    def dump(self, retries=3):
        """The note editor: the add button, the title field and an enabled sync button."""
        self.reads += 1
        shown = self.gone_after_reads is None or self.reads <= self.gone_after_reads
        shown = shown and self.reads not in self.missing_reads
        x1, y1, x2, y2 = self.BOUNDS
        field = node(self.value, rid=FIELD_ID, cls="android.widget.EditText", bounds=f"[{x1},{y1}][{x2},{y2}]")
        self.last_xml = dump(
            node(rid=app.NOTES_ADD_ID, cls="android.widget.Button", desc=app.NOTES_ADD_DESC),
            field if shown else "",
            node(cls="android.widget.Button", desc="Pousser vers Odoo", extra='enabled="true"'),
        )
        return parse_dump(self.last_xml)


class TypeCheckedTest(unittest.TestCase):
    def test_lost_characters_are_retyped(self):
        d = FieldDevice(drops=[slice(1, 9)])
        with no_wait():
            d.type_checked("uia-s6-20261207-000000", {"resource_id": FIELD_ID}, settle=0)
        self.assertEqual(d.value, "uia-s6-20261207-000000")
        self.assertEqual(d.typed, ["uia-s6-20261207-000000"] * 2)
        # the field is touched again, the cursor sent to the end of the text,
        # then one deletion per character the field read plus a margin, and
        # as many forward deletions, in one keyevent
        self.assertEqual(len(d.taps), 1)
        self.assertEqual(d.combos, [[KEYCODE_CTRL_LEFT, KEYCODE_MOVE_END]])
        count = 14 + CLEAR_MARGIN
        self.assertEqual(d.keys, [[KEYCODE_DEL] * count + [KEYCODE_FORWARD_DEL] * count])

    def test_right_at_once_types_once(self):
        d = FieldDevice()
        with no_wait():
            d.type_checked("uia 1", {"resource_id": FIELD_ID}, settle=0)
        self.assertEqual(d.typed, ["uia 1"])
        self.assertEqual(d.keys, [])

    def test_append_retypes_the_whole_expected_text(self):
        d = FieldDevice(drops=[slice(0, 1)], initial="note")
        with no_wait():
            d.type_checked("x2", {"resource_id": FIELD_ID}, expected="notex2", settle=0)
        self.assertEqual(d.typed, ["x2", "notex2"])
        self.assertEqual(d.value, "notex2")

    def test_lost_every_time_raises_with_both_texts(self):
        d = FieldDevice(drops=[slice(1, 4)] * 3)
        with no_wait(), self.assertRaises(UiError) as cm:
            d.type_checked("uia-lost", {"resource_id": FIELD_ID}, settle=0)
        message = str(cm.exception)
        self.assertEqual(len(d.typed), 3)
        self.assertIn("'uia-lost' (8)", message)
        self.assertIn("'ulost' (5)", message)

    def test_secret_mismatch_tells_lengths_only(self):
        d = FieldDevice(drops=[slice(2, 5)] * 3)
        with no_wait(), self.assertRaises(UiError) as cm:
            d.type_checked(SECRET, lambda nodes: nodes[1], secret=True, settle=0)
        message = str(cm.exception)
        self.assertNotIn(SECRET, message)
        self.assertNotIn(SECRET[:2] + SECRET[5:], message)  # what the field held
        self.assertIn(f"{len(SECRET) - 3} caractère(s) lu(s) pour {len(SECRET)}", message)
        self.assertTrue(d.secret_typed)

    def test_field_gone_raises_without_typing_again(self):
        d = FieldDevice()
        with no_wait(), self.assertRaisesRegex(UiError, "champ introuvable"):
            d.type_checked("uia", {"resource_id": "absent"}, settle=0)
        self.assertEqual(d.typed, ["uia"])

    def test_focus_lost_on_the_first_key_is_taken_again(self):
        # the first input text stores the note and drops the field's focus:
        # without a new touch, the deletions and the retype go nowhere
        d = FieldDevice(drops=[slice(1, 9)], blur_after_type=True)
        with no_wait():
            d.type_checked("uia-s6-20261207-000000", {"resource_id": FIELD_ID}, settle=0)
        self.assertEqual(d.value, "uia-s6-20261207-000000")
        self.assertEqual(len(d.typed), 2)
        self.assertEqual(len(d.taps), 1)
        x, y = d.taps[0]
        x1, y1, x2, y2 = FieldDevice.BOUNDS
        self.assertTrue(x1 < x <= x2 and y1 < y <= y2)

    def test_field_missing_from_one_read_is_read_again(self):
        # the dump after the keys lacks the field (the app re-renders it),
        # the next one holds it with the whole text
        d = FieldDevice(missing_reads={1})
        with no_wait():
            d.type_checked("uia-s6-20261207-000000", {"resource_id": FIELD_ID}, settle=5)
        self.assertEqual(d.typed, ["uia-s6-20261207-000000"])
        self.assertEqual(d.reads, 2)

    def test_field_missing_from_one_read_before_the_retry_is_found(self):
        # dump 1 reads the garbled text, dump 2 (the search before the
        # retry) lacks the field, dump 3 holds it again
        d = FieldDevice(drops=[slice(1, 9)], missing_reads={2})
        with no_wait():
            d.type_checked("uia-s6-20261207-000000", {"resource_id": FIELD_ID}, settle=0)
        self.assertEqual(d.value, "uia-s6-20261207-000000")
        self.assertEqual(len(d.typed), 2)
        self.assertEqual(len(d.taps), 1)

    def test_field_never_read_after_typing_raises_after_settle(self):
        d = FieldDevice(gone_after_reads=0)
        with no_wait(), self.assertRaisesRegex(UiError, "champ introuvable après la frappe"):
            d.type_checked("uia", {"resource_id": FIELD_ID}, settle=5)
        self.assertGreater(d.reads, 1)
        self.assertEqual(d.typed, ["uia"])

    def test_field_not_found_again_raises_naming_it(self):
        d = FieldDevice(drops=[slice(1, 4)], gone_after_reads=1)
        with no_wait(), self.assertRaises(UiError) as cm:
            d.type_checked("uia-lost", {"resource_id": FIELD_ID}, settle=0)
        self.assertIn("champ introuvable pour le retaper", str(cm.exception))
        self.assertIn(FIELD_ID, str(cm.exception))
        self.assertEqual(d.typed, ["uia-lost"])
        self.assertEqual(d.taps, [])
        self.assertGreater(d.reads, 2)  # the search polled more than one dump

    def test_secret_field_not_found_again_names_no_secret(self):
        d = FieldDevice(drops=[slice(2, 5)], gone_after_reads=1)

        def title_field(nodes):
            return next((n for n in nodes if n.resource_id == FIELD_ID), None)

        with no_wait(), self.assertRaises(UiError) as cm:
            d.type_checked(SECRET, title_field, secret=True, settle=0)
        message = str(cm.exception)
        self.assertIn("title_field", message)
        self.assertNotIn(SECRET, message)
        self.assertNotIn(SECRET[:2] + SECRET[5:], message)

    def test_waits_for_the_keyboard_before_the_first_key(self):
        d = FieldDevice()
        d.keyboard = False
        order = []
        d.keyboard_shown = lambda: order.append("ime") or len(order) > 2
        real_type = d.type_text
        d.type_text = lambda text, secret=False: order.append("type") or real_type(text, secret)
        with no_wait():
            d.type_checked("uia", {"resource_id": FIELD_ID}, settle=0)
        self.assertEqual(order, ["ime", "ime", "ime", "type"])


class ClearTest(unittest.TestCase):
    """A field wrapping on two visual lines is emptied whatever line its cursor is on."""

    TWO_LINES = "uia-s6-20261207-000000-a-wrapped-title"

    def test_move_end_alone_leaves_the_following_lines(self):
        # the fake's model: MOVE_END stops at the end of the cursor's line
        d = FieldDevice(initial=self.TWO_LINES, wrap=20)
        d.cursor = 5
        d.keyevent(KEYCODE_MOVE_END)
        d.shell("input", "keyevent", *[str(KEYCODE_DEL)] * len(self.TWO_LINES))
        self.assertEqual(d.value, self.TWO_LINES[20:])

    def test_two_lines_are_emptied_with_ctrl_end(self):
        d = FieldDevice(initial=self.TWO_LINES, wrap=20, sdk=34)
        d.cursor = 5
        with no_wait():
            d.empty_field({"resource_id": FIELD_ID}, self.TWO_LINES, settle=0)
        self.assertEqual(d.value, "")
        self.assertEqual(d.combos, [[KEYCODE_CTRL_LEFT, KEYCODE_MOVE_END]])
        self.assertEqual(len(d.keys), 1)  # every deletion in one adb call

    def test_two_lines_are_emptied_below_sdk_31(self):
        # no input keycombination: MOVE_END reaches the end of the first
        # line, the deletions erase it and the forward deletions the rest
        d = FieldDevice(initial=self.TWO_LINES, wrap=20, sdk=30)
        d.cursor = 5
        with no_wait():
            d.empty_field({"resource_id": FIELD_ID}, self.TWO_LINES, settle=0)
        self.assertEqual(d.value, "")
        self.assertEqual(d.combos, [])
        self.assertEqual(len(d.keys), 1)
        self.assertEqual(d.keys[0][0], KEYCODE_MOVE_END)

    def test_deletions_count_the_text_read_not_the_expected_one(self):
        d = FieldDevice(initial=self.TWO_LINES, sdk=34)
        with no_wait():
            d.empty_field({"resource_id": FIELD_ID}, self.TWO_LINES, settle=0)
        self.assertEqual(d.keys[0].count(KEYCODE_DEL), len(self.TWO_LINES) + CLEAR_MARGIN)

    def test_select_all_when_deletions_left_text(self):
        # a field that ignores the forward deletion and CTRL+END keeps its
        # second line; select-all then empties it
        d = FieldDevice(initial=self.TWO_LINES, wrap=20, sdk=34)
        d.cursor = 5
        real_key = d._key
        d._key = lambda code: None if code == KEYCODE_FORWARD_DEL else real_key(code)
        real_adb = d.adb

        def no_ctrl_end(*args, **kw):
            if args[3:] == (str(KEYCODE_CTRL_LEFT), str(KEYCODE_MOVE_END)):
                return b""
            return real_adb(*args, **kw)

        d.adb = no_ctrl_end
        with no_wait():
            d.empty_field({"resource_id": FIELD_ID}, self.TWO_LINES, settle=0)
        self.assertEqual(d.value, "")
        self.assertEqual(d.combos, [[KEYCODE_CTRL_LEFT, KEYCODE_A]])

    def test_select_all_when_the_first_read_lacks_the_field(self):
        # the read after the deletions misses the field once, then finds
        # what they left: select-all still runs
        d = FieldDevice(initial=self.TWO_LINES, wrap=20, sdk=34, missing_reads={1})
        d._key = lambda code: None  # deletions do nothing, select-all still works
        with no_wait():
            d.empty_field({"resource_id": FIELD_ID}, self.TWO_LINES, settle=5)
        self.assertEqual(d.combos[-1], [KEYCODE_CTRL_LEFT, KEYCODE_A])

    def test_retry_empties_a_wrapped_field_typed_wrong(self):
        # the retype after a loss leaves no first-line remains in front
        d = FieldDevice(drops=[slice(1, 9)], wrap=10, sdk=30, blur_after_type=True)
        with no_wait():
            d.type_checked(self.TWO_LINES, {"resource_id": FIELD_ID}, settle=0)
        self.assertEqual(d.value, self.TWO_LINES)


class TypeIntoTest(unittest.TestCase):
    """The scenario helpers type through type_checked, the password excepted."""

    def test_new_note_title_is_retyped(self):
        d = FieldDevice(drops=[slice(1, 9)])
        with no_wait():
            app.create_note(d, "uia-s6-20261207-000000")
        self.assertEqual(d.value, "uia-s6-20261207-000000")
        self.assertEqual(len(d.typed), 2)
        self.assertFalse(d.keyboard)  # hidden once the title reads right

    def test_appended_title_is_retyped_whole(self):
        d = FieldDevice(drops=[slice(0, 1)], initial="uia-s3")
        with no_wait():
            self.assertEqual(app.append_to_title(d, "x2"), "uia-s3x2")
        self.assertEqual(d.typed, ["x2", "uia-s3x2"])
        # touched at the end of the text, cursor sent to the end, before the first key
        self.assertEqual(d.combos[0], [KEYCODE_CTRL_LEFT, KEYCODE_MOVE_END])

    def test_appended_to_a_wrapped_title_goes_after_its_last_line(self):
        d = FieldDevice(initial="uia-s3-wrapped", wrap=8, sdk=30)
        d.cursor = 3
        with no_wait():
            self.assertEqual(app.append_to_title(d, "x2"), "uia-s3-wrappedx2")
        self.assertEqual(d.typed, ["x2"])
        self.assertEqual(d.combos, [])
        self.assertEqual(d.keys[0], [KEYCODE_MOVE_END])

    def test_password_is_not_read_back(self):
        d = FieldDevice()
        calls = []
        with (
            no_wait(),
            mock.patch.object(applications.app, "tap_in_view", lambda d, **c: None),
            mock.patch.object(d, "type_checked", lambda *a, **k: calls.append("checked")),
        ):
            applications._type_into(d, applications.PASSWORD_ID, SECRET, secret=True)
            applications._type_into(d, applications.URL_ID, "https://erp.example.com")
        self.assertEqual(calls, ["checked"])
        self.assertEqual(d.typed, [SECRET])
        self.assertTrue(d.redactor.holds(SECRET))


if __name__ == "__main__":
    unittest.main()
