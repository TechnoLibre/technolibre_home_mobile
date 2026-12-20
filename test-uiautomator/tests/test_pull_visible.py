"""Offline tests of the pull_visible scenario and its helpers: no phone, no adb, no server.

The fixture is the DOM read of an invented note « UIA ramené essai »
holding one text entry « UIA ajouté depuis Odoo », under the banner a
pull shows: « Mis à jour depuis Odoo : 1 paragraphe ajouté » with
« Voir », « Annuler » and its ✕ « Fermer ». The server, database, login and task id the
scenario tests use are invented too.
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

from scenarios import DEFAULT, SCENARIOS, pull_visible  # noqa: E402
from uia import app  # noqa: E402
from uia import pull_visible as pv  # noqa: E402
from uia.errors import UiError  # noqa: E402
from uia.nodes import parse_dump  # noqa: E402
from uia.runner import FAIL, PASS, SKIP, Context  # noqa: E402

FIXTURE = (ROOT / "tests" / "fixtures" / "pull_visible_note.xml").read_text(encoding="utf-8")
TITLE = "UIA ramené essai"
BUTTON = "android.widget.Button"
#: Invented: a server, a database and an account that exist nowhere.
SERVER_KEYS = {
    "_path": "",
    "UIA_SYNC_SERVER": "https://odoo.invented.test",
    "UIA_CHAT_DB": "uia_invented_db",
    "UIA_SELF_LOGIN": "uia-invented-login",
    "UIA_SELF_PASSWORD": "uia-invented-password",
}


def list_item(title: str, pulled: bool) -> str:
    """A note list row as the DOM read gives it: the open button named by its aria-label."""
    desc = app.OPEN_NOTE_DESC.format(title=title) + (f", {pv.BADGE_ARIA}" if pulled else "")
    return node(cls=BUTTON, desc=desc)


class RegistrationTest(unittest.TestCase):
    def test_registered_and_run_by_default(self):
        self.assertIs(SCENARIOS["pull_visible"], pull_visible)
        self.assertIn("pull_visible", DEFAULT)

    def test_runs_after_create_and_sync(self):
        names = list(SCENARIOS)
        self.assertEqual(names.index("pull_visible"), names.index("create_and_sync") + 1)


class BannerTest(unittest.TestCase):
    def test_banner(self):
        nodes = parse_dump(FIXTURE)
        self.assertEqual(pv.banner_text(nodes), "Mis à jour depuis Odoo : 1 paragraphe ajouté")
        self.assertEqual(pv.banner_actions(nodes), (True, True))

    def test_no_banner(self):
        self.assertIsNone(pv.banner_text(parse_dump(dump(node("UIA ramené essai")))))
        self.assertEqual(pv.banner_actions(parse_dump(dump(node("UIA ramené essai")))), (False, False))

    def test_undo_withdrawn(self):
        nodes = parse_dump(FIXTURE.replace('text="Annuler"', 'text=""'))
        self.assertEqual(pv.banner_actions(nodes), (True, False))

    def test_buttons_after_another_text_are_not_the_banner_s(self):
        nodes = parse_dump(
            dump(
                node("Mis à jour depuis Odoo : titre modifié", cls="android.widget.TextView"),
                node("UIA autre texte", cls="android.widget.TextView"),
                node("Voir", cls=BUTTON),
                node("Annuler", cls=BUTTON),
            )
        )
        self.assertEqual(pv.banner_text(nodes), "Mis à jour depuis Odoo : titre modifié")
        self.assertEqual(pv.banner_actions(nodes), (False, False))

    def test_banner_closable(self):
        self.assertTrue(pv.banner_closable(parse_dump(FIXTURE)))

    def test_banner_without_close_is_not_closable(self):
        nodes = parse_dump(
            dump(
                node(text="Mis à jour depuis Odoo : 1 paragraphe ajouté"),
                node(cls=BUTTON, text="Voir"),
                node(cls=BUTTON, text="Annuler"),
            )
        )
        self.assertFalse(pv.banner_closable(nodes))

    def test_no_banner_is_not_closable(self):
        self.assertFalse(pv.banner_closable(parse_dump(dump(node("UIA ramené essai")))))

    def test_close_after_another_text_is_not_the_banner_s(self):
        nodes = parse_dump(
            dump(
                node("Mis à jour depuis Odoo : titre modifié", cls="android.widget.TextView"),
                node("UIA autre texte", cls="android.widget.TextView"),
                node("✕", cls=BUTTON, desc="Fermer"),
            )
        )
        self.assertFalse(pv.banner_closable(nodes))

    def test_undone_notice_is_no_banner(self):
        undone = "Version d'avant la synchro rétablie : la prochaine synchro la renverra à Odoo."
        self.assertIsNone(pv.banner_text(parse_dump(dump(node(undone)))))


class ListTest(unittest.TestCase):
    def test_badges_and_run_count(self):
        nodes = parse_dump(dump(list_item(TITLE, True), list_item("UIA autre note", False)))
        self.assertEqual(pv.badged_titles(nodes), [TITLE])
        self.assertEqual(pv.listed_titles(nodes), [TITLE, "UIA autre note"])
        self.assertEqual(pv.run_count(parse_dump(dump(node("3 notes mises à jour depuis Odoo")))), 3)
        self.assertEqual(pv.run_count(parse_dump(dump(node("1 note mise à jour depuis Odoo")))), 1)
        self.assertIsNone(pv.run_count(parse_dump(dump(node("Mis à jour")))))

    def test_no_badge(self):
        self.assertEqual(pv.badged_titles(parse_dump(dump(list_item(TITLE, False)))), [])


class ScenarioTest(unittest.TestCase):
    def run_scenario(self, config: dict[str, str]) -> tuple[Context, str]:
        ctx = Context("pull_visible", RecordingDevice(), config)
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            pull_visible.run(ctx)
        return ctx, out.getvalue()

    def test_skipped_without_server_keys(self):
        ctx, _ = self.run_scenario({"_path": ""})
        self.assertEqual({r.status for r in ctx.results}, {SKIP})
        self.assertIn("UIA_SYNC_SERVER", ctx.results[0].detail)
        self.assertEqual(ctx.device.calls, [])

    def test_skipped_names_the_missing_login_keys(self):
        ctx, _ = self.run_scenario({"_path": "", "UIA_SYNC_SERVER": SERVER_KEYS["UIA_SYNC_SERVER"]})
        self.assertEqual({r.status for r in ctx.results}, {SKIP})
        for key in ("UIA_CHAT_DB", "UIA_SELF_LOGIN", "UIA_SELF_PASSWORD"):
            self.assertIn(key, ctx.results[0].detail)
        self.assertEqual(ctx.device.calls, [])

    def test_http_server_skipped_unless_allowed(self):
        config = {**SERVER_KEYS, "UIA_SYNC_SERVER": "http://odoo.invented.test"}
        ctx, _ = self.run_scenario(config)
        self.assertEqual({r.status for r in ctx.results}, {SKIP})
        self.assertEqual(ctx.device.calls, [])
        self.assertTrue(pull_visible.settings({**config, "UIA_ALLOW_HTTP": "1"}).allow_http)

    def test_the_task_gets_one_paragraph_from_the_server(self):
        calls = []

        class Client:
            def __init__(self, url, db, *, allow_http=False):
                calls.append(("client", url, db, allow_http))

            def login(self, login, password):
                calls.append(("login", login, password))
                return {"uid": 7}

            def call_kw(self, model, method, args=None, kwargs=None):
                calls.append(("call_kw", model, method, args))
                return True

        with mock.patch.object(pull_visible, "OdooClient", Client):
            pull_visible.write_paragraph(pull_visible.settings(SERVER_KEYS), 4242)
        self.assertEqual(
            calls,
            [
                ("client", "https://odoo.invented.test", "uia_invented_db", False),
                ("login", "uia-invented-login", "uia-invented-password"),
                ("call_kw", "project.task", "write", [[4242], {"description": "<p>UIA ajouté depuis Odoo</p>"}]),
            ],
        )

    def list_check(self, nodes) -> tuple[Context, pull_visible.PullRun]:
        ctx = Context("pull_visible", RecordingDevice(), SERVER_KEYS)
        run_ = pull_visible.PullRun(ctx)
        run_.title = TITLE
        run_.pulled = True
        with (
            mock.patch.object(app, "reset_to_home", lambda d: []),
            mock.patch.object(app, "open_notes_list", lambda d, home=None: nodes),
            contextlib.redirect_stdout(io.StringIO()),
        ):
            ctx.check("liste_sans_pastille", run_.list_badge)
        return ctx, run_

    def test_list_without_badge_passes(self):
        ctx, _ = self.list_check(parse_dump(dump(list_item(TITLE, False))))
        self.assertEqual(ctx.results[0].status, PASS)

    def test_badge_on_the_note_opened_fails(self):
        ctx, _ = self.list_check(parse_dump(dump(list_item(TITLE, True))))
        self.assertEqual(ctx.results[0].status, FAIL)
        self.assertIn(TITLE, ctx.results[0].detail)

    def test_note_missing_from_the_list_fails(self):
        ctx, _ = self.list_check(parse_dump(dump(list_item("UIA autre note", False))))
        self.assertEqual(ctx.results[0].status, FAIL)

    def test_list_skipped_without_a_pull(self):
        ctx = Context("pull_visible", RecordingDevice(), SERVER_KEYS)
        run_ = pull_visible.PullRun(ctx)
        with contextlib.redirect_stdout(io.StringIO()):
            ctx.check("liste_sans_pastille", run_.list_badge)
        self.assertEqual(ctx.results[0].status, SKIP)
        self.assertEqual(ctx.device.calls, [])

    def test_wait_banner_names_what_it_read(self):
        d = RecordingDevice()
        partial = parse_dump(FIXTURE.replace('text="Annuler"', 'text=""'))
        with mock.patch.object(d, "dump", lambda: partial), self.assertRaises(UiError) as caught:
            pv.wait_banner(d, timeout=0)
        self.assertIn("Mis à jour depuis Odoo : 1 paragraphe ajouté", str(caught.exception))
        self.assertIn("Annuler", str(caught.exception))

    def banner_check(self, xml: str) -> Context:
        """Runs the banner step on a RecordingDevice whose every dump is xml.

        The task, the PC's write, the pull and the sheet's closing are stubbed.
        """
        d = RecordingDevice()
        nodes = parse_dump(xml)
        ctx = Context("pull_visible", d, SERVER_KEYS)
        run_ = pull_visible.PullRun(ctx)
        with (
            mock.patch.object(d, "dump", lambda retries=3: nodes),
            mock.patch.object(pull_visible.PullRun, "make_task", lambda self, server: 4242),
            mock.patch.object(pull_visible, "write_paragraph", lambda cfg, task_id: None),
            mock.patch.object(pv, "pull_open_note", lambda d: "Note mise à jour depuis 1 enregistrement"),
            mock.patch.object(pv, "close_sync_sheet", lambda d: None),
            contextlib.redirect_stdout(io.StringIO()),
        ):
            ctx.check("bandeau_apres_pull", run_.banner)
        return ctx

    def test_banner_step_passes_with_its_close_button(self):
        ctx = self.banner_check(FIXTURE)
        self.assertEqual(ctx.results[0].status, PASS)

    def test_banner_step_fails_without_its_close_button(self):
        without = re.sub(r'<node index="8" text="✕"[^>]*/>', "", FIXTURE)
        self.assertNotIn("Fermer", without)
        ctx = self.banner_check(without)
        self.assertEqual(ctx.results[0].status, FAIL)
        self.assertIn("Fermer", ctx.results[0].detail)

    def test_title_is_typable_and_unique_to_the_second(self):
        run_ = pull_visible.PullRun(Context("pull_visible", RecordingDevice(), {"_path": ""}))
        self.assertTrue(run_.title.startswith("uia-pv-"))
        self.assertTrue(run_.title.isascii() and run_.title.isprintable())


if __name__ == "__main__":
    unittest.main()
