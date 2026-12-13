"""Offline tests of the note share scenario (note_share) and its helpers: no phone, no adb.

The fixture is the sheet of an invented note « UIA partage essai » holding
one text entry « UIA texte de partage », read from the DOM (aria-modal:
the page under it is left out); the entry's id is invented too.
"""

from __future__ import annotations

import contextlib
import io
import os
import re
import sys
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
# The messages these tests read are the French ones, whatever UIA_LANG the shell exports.
os.environ["UIA_LANG"] = "fr"

from test_bench_setup import RecordingDevice, dump, node  # noqa: E402

from scenarios import DEFAULT, SCENARIOS, note_share  # noqa: E402
from uia import android, nfc  # noqa: E402
from uia import note_share as sheet  # noqa: E402
from uia.errors import UiError  # noqa: E402
from uia.nodes import parse_dump  # noqa: E402
from uia.runner import FAIL, PASS, SKIP, Context  # noqa: E402

SHEET = (ROOT / "tests" / "fixtures" / "note_share_sheet.xml").read_text(encoding="utf-8")
TITLE = "UIA partage essai"
ENTRY = "UIA texte de partage"
RADIO = "android.widget.RadioButton"


def radios(fmt: str, checkable: bool = True) -> str:
    """A sheet whose format radios read fmt checked; with checkable False, as a uiautomator dump gives them."""
    flags = 'checkable="{}" checked="{}"'
    nodes = []
    for label in sheet.FORMATS:
        nodes.append(node(cls=RADIO, extra=flags.format(str(checkable).lower(), str(label == fmt).lower())))
        nodes.append(node(label, cls="android.widget.TextView"))
    return dump(*nodes, node(sheet.PRINT, cls="android.widget.Button"), node(sheet.CLOSE, cls="android.widget.Button"))


class RegistrationTest(unittest.TestCase):
    def test_registered_and_run_by_default(self):
        self.assertIs(SCENARIOS["note_share"], note_share)
        self.assertIn("note_share", DEFAULT)


class SheetTest(unittest.TestCase):
    def test_complete_sheet(self):
        nodes = parse_dump(SHEET)
        self.assertTrue(sheet.sheet_shown(nodes))
        self.assertEqual(sheet.missing_labels(nodes, TITLE, ENTRY), [])

    def test_missing_rows_named(self):
        nodes = parse_dump(SHEET)
        self.assertEqual(sheet.missing_labels(nodes, "UIA partage autre", ENTRY), ["UIA partage autre"])
        trimmed = parse_dump(SHEET.replace('text="Imprimer / PDF"', 'text=""').replace('text="Markdown"', 'text=""'))
        self.assertEqual(sheet.missing_labels(trimmed, TITLE, ENTRY), [sheet.FORMAT_MARKDOWN, sheet.PRINT])
        self.assertFalse(sheet.sheet_shown(trimmed))

    def test_choices_read_from_the_dom(self):
        nodes = parse_dump(SHEET)
        self.assertEqual(sheet.checked_choice(nodes, sheet.FORMATS), sheet.FORMAT_TEXT)
        self.assertEqual(sheet.checked_choice(nodes, sheet.MODES), sheet.MODE_ZIP)
        self.assertEqual(sheet.checked_choice(parse_dump(radios(sheet.FORMAT_MARKDOWN)), sheet.FORMATS), "Markdown")

    def test_choices_unknown_without_state(self):
        self.assertIsNone(sheet.checked_choice(parse_dump(radios(sheet.FORMAT_TEXT, checkable=False)), sheet.FORMATS))
        self.assertIsNone(sheet.checked_choice(parse_dump(radios("")), sheet.FORMATS))
        self.assertIsNone(sheet.checked_choice(parse_dump(dump(node("Texte simple"))), sheet.FORMATS))

    def test_entry_field_is_the_last_field_after_the_entries(self):
        page = parse_dump(
            dump(
                node("UIA partage essai", rid="note__title", cls="android.widget.EditText"),
                node(rid=sheet.ENTRIES_ID),
                node("premier", rid="entree-uia-1", cls="android.widget.EditText"),
                node("", rid="entree-uia-2", cls="android.widget.EditText"),
            )
        )
        self.assertEqual(sheet.entry_field(page).resource_id, "entree-uia-2")
        self.assertIsNone(sheet.entry_field(parse_dump(dump(node("x", cls="android.widget.EditText")))))

    def test_buttons_tapped_where_shown(self):
        d = RecordingDevice()
        sheet.tap_shown(d, sheet.CLOSE, parse_dump(SHEET))
        self.assertEqual(d.calls, [("shell", "input", "tap", "720", "2598")])
        with self.assertRaises(UiError):
            sheet.tap_shown(d, "Envoyer", parse_dump(SHEET))


class ScenarioTest(unittest.TestCase):
    """share_text and delete, the screens replaced."""

    def share(self, fmt: str, checkable: bool = True) -> tuple[list[str], Context, str]:
        ctx = Context("note_share", RecordingDevice(), {"_path": ""})
        run_ = note_share.ShareRun(ctx)
        run_.created = True
        done: list[str] = []
        out = io.StringIO()
        with (
            mock.patch.object(run_, "reopen", lambda: None),
            mock.patch.object(sheet, "open_sheet", lambda d: parse_dump(radios(fmt, checkable))),
            mock.patch.object(sheet, "choose", lambda d, label, choices: done.append(f"choose {label}")),
            mock.patch.object(sheet, "tap_shown", lambda d, label, nodes=None: done.append(f"tap {label}")),
            mock.patch.object(android, "close_share_chooser", lambda d, timeout=10: done.append("back") or []),
            mock.patch.object(sheet, "wait_sheet", lambda d, shown, timeout=10: parse_dump(radios(fmt))),
            mock.patch.object(sheet, "close_sheet", lambda d: done.append("close") or []),
            contextlib.redirect_stdout(out),
        ):
            ctx.check("partager_en_texte", run_.share_text)
        return done, ctx, out.getvalue()

    def test_text_format_kept(self):
        done, ctx, _ = self.share(sheet.FORMAT_TEXT)
        self.assertEqual(done, [f"tap {sheet.SHARE}", "back", "close"])
        self.assertEqual(ctx.results[0].status, PASS)

    def test_another_format_chosen_then_put_back(self):
        done, ctx, out = self.share(sheet.FORMAT_MARKDOWN)
        self.assertEqual(
            done,
            [f"choose {sheet.FORMAT_TEXT}", f"tap {sheet.SHARE}", "back", f"choose {sheet.FORMAT_MARKDOWN}", "close"],
        )
        self.assertIn("format « Markdown » remis", out)

    def test_unreadable_format_left_alone(self):
        done, _, out = self.share(sheet.FORMAT_MARKDOWN, checkable=False)
        self.assertEqual(done, [f"tap {sheet.SHARE}", "back", "close"])
        self.assertIn("format illisible", out)

    def test_preview_without_the_entry_fails(self):
        ctx = Context("note_share", RecordingDevice(), {"_path": ""})
        run_ = note_share.ShareRun(ctx)
        chooser = parse_dump(dump(node("autre chose", rid="android:id/content_preview_text", pkg="android")))
        with (
            mock.patch.object(sheet, "tap_shown", lambda d, label, nodes=None: None),
            mock.patch.object(android, "close_share_chooser", lambda d, timeout=10: chooser),
            contextlib.redirect_stdout(io.StringIO()),
            self.assertRaises(UiError),
        ):
            run_.share_to_chooser()

    def test_error_dialog_after_the_chooser_fails_and_is_cancelled(self):
        ctx = Context("note_share", RecordingDevice(), {"_path": ""})
        run_ = note_share.ShareRun(ctx)
        error = parse_dump(dump(node("Le partage a échoué", rid=nfc.DIALOG_MESSAGE)))
        with (
            mock.patch.object(sheet, "tap_shown", lambda d, label, nodes=None: None),
            mock.patch.object(android, "close_share_chooser", lambda d, timeout=10: []),
            mock.patch.object(sheet, "wait_sheet", lambda d, shown, timeout=10: error),
            contextlib.redirect_stdout(io.StringIO()),
            self.assertRaises(UiError) as caught,
        ):
            run_.share_to_chooser()
        self.assertIn("Le partage a échoué", str(caught.exception))
        self.assertEqual(ctx.device.calls, [("shell", "input", "keyevent", "4")])

    def test_nothing_made_skips_the_share_and_the_delete(self):
        ctx = Context("note_share", RecordingDevice(), {"_path": ""})
        run_ = note_share.ShareRun(ctx)
        with contextlib.redirect_stdout(io.StringIO()):
            ctx.check("partager_en_texte", run_.share_text)
            ctx.check("note_supprimee", run_.delete)
        self.assertEqual([r.status for r in ctx.results], [SKIP, SKIP])
        self.assertEqual(ctx.device.calls, [])

    def test_note_not_deleted_is_named_for_a_person(self):
        ctx = Context("note_share", RecordingDevice(), {"_path": ""})
        run_ = note_share.ShareRun(ctx)
        run_.created = True

        def refused(ctx, title):
            raise UiError("invented refusal")

        out = io.StringIO()
        with mock.patch.object(nfc, "delete_own_note", refused), contextlib.redirect_stdout(out):
            ctx.check("note_supprimee", run_.delete)
        self.assertEqual(ctx.results[0].status, FAIL)
        self.assertEqual(ctx.manual_items, [f"supprimer la note « {run_.title} »"])

    def test_titles_are_typable_and_unique_to_the_second(self):
        run_ = note_share.ShareRun(Context("note_share", RecordingDevice(), {"_path": ""}))
        self.assertTrue(run_.title.startswith("UIA partage "))
        self.assertEqual(run_.title.removeprefix("UIA partage "), run_.entry.removeprefix("UIA texte "))
        for text in (run_.title, run_.entry):
            self.assertTrue(text.isascii() and text.isprintable(), text)


class NeverSendsTest(unittest.TestCase):
    def test_only_share_and_close_are_tapped(self):
        tapped = re.compile(r"tap_shown\([^)]*?\b([A-Z_]+)\b")
        for path in (ROOT / "scenarios" / "note_share.py", ROOT / "uia" / "note_share.py"):
            names = set(tapped.findall(path.read_text(encoding="utf-8")))
            self.assertLessEqual(names, {"SHARE", "CLOSE"}, path.name)


if __name__ == "__main__":
    unittest.main()
