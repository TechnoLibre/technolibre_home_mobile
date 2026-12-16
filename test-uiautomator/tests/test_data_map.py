"""Offline tests of the « Où sont mes données ? » scenario (data_map) and its helpers: no phone, no adb.

The dumps are invented, shaped like the page and the inspector as the
WebView exposes them: the guide's eight action titles, one server
``odoo.example.com`` with its three rows of counts, the phone-only group
with its two counts, and the inspector dialog over a note's screen.
"""

from __future__ import annotations

import os
import sys
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
# The messages these tests read are the French ones, whatever UIA_LANG the shell exports.
os.environ["UIA_LANG"] = "fr"

from test_bench_setup import RecordingDevice, dump, node

from scenarios import DEFAULT, SCENARIOS
from scenarios import data_map as scenario
from uia import data_map, textinput
from uia.errors import UiError
from uia.nodes import parse_dump

BUTTON = "android.widget.Button"


def guide_dump(titles) -> list:
    """The guide page: its root, then each action title followed by an invented text."""
    items = []
    for title in titles:
        items.append(node(text=title))
        items.append(node(text=f"Ce que fait « {title} »."))
    return parse_dump(dump(node(rid=data_map.PAGE_ID), *items))


def state_dump(start: int = 0, stop: int | None = None, extra_after_title: tuple[str, ...] = ()) -> list:
    """The state: one server with nine counts, then the phone-only group with two.

    start and stop cut the page's texts, the page's root and the
    navigation bar kept. extra_after_title adds texts right after
    « État actuel », before the first server.
    """
    rows = {"Notes": (3, 1, 0), "Tâches": (2, 1, 0), "Traces GPS": (1, 0, 1)}
    items = [node(text="État actuel"), *(node(text=text) for text in extra_after_title), node(text="odoo.example.com")]
    for label, (synced, pending, error) in rows.items():
        items.append(node(text=label))
        items.append(node(cls=BUTTON, text=f"Synchronisées : {synced}"))
        items.append(node(cls=BUTTON, text=f"En attente : {pending}"))
        items.append(node(cls=BUTTON, text=f"En erreur ou bloquées : {error}"))
    items += [
        node(cls=BUTTON, text="Suppressions en attente : 1"),
        node(text="Seulement sur ce téléphone"),
        node(cls=BUTTON, text="Notes : 2"),
        node(text="Traces GPS : 0"),
    ]
    root = (
        f'<node text="" resource-id="{data_map.PAGE_ID}" class="android.view.View" package="ca.erplibre.home" '
        'content-desc="" bounds="[0,200][1080,2200]">' + "".join(items[start:stop]) + "</node>"
    )
    # The navigation bar, outside the page: its labels never read as a server.
    nav = node(rid="nav", text="Accueil") + node(text="Notes") + node(text="Options")
    return parse_dump(dump(root, nav))


def dialog_dump(lines, title="Où est cette note ?") -> list:
    """A note's screen under the inspector: its title field, then the dialog holding title, lines, « Fermer »."""
    body = "".join(node(text=line) for line in lines)
    box = (
        '<node text="" resource-id="" class="android.app.Dialog" package="ca.erplibre.home" '
        'content-desc="" bounds="[100,600][980,1800]">'
        + node(rid="data-where-dialog-title", text=title)
        + '<node text="" resource-id="" class="android.view.View" package="ca.erplibre.home" '
        'content-desc="" bounds="[100,700][980,1600]">'
        + body
        + "</node>"
        + node(cls=BUTTON, text="Fermer", bounds="[400,1650][680,1750]")
        + "</node>"
    )
    overlay = (
        '<node text="" resource-id="" class="android.view.View" package="ca.erplibre.home" '
        'content-desc="" bounds="[0,0][1080,2400]">' + box + "</node>"
    )
    return parse_dump(
        dump(
            node(rid="note__title", cls="android.widget.EditText", text="UIA donnees 20261214-120000"),
            node(text="Une entrée de la note"),
            overlay,
        )
    )


FULL_COUNTS = {
    "odoo.example.com": {"notes": [3, 1, 0], "tasks": [2, 1, 0], "tracks": [1, 0, 1]},
    "Seulement sur ce téléphone": [2, 0],
}


class GuideTest(unittest.TestCase):
    def test_eight_titles_in_order(self):
        self.assertEqual(len(data_map.ACTION_TITLES), 8)
        self.assertEqual(data_map.ACTION_TITLES[0], "Synchroniser")
        self.assertEqual(data_map.ACTION_TITLES[-1], "Sans serveur")

    def test_full_guide_misses_nothing(self):
        self.assertEqual(data_map.missing_actions(guide_dump(data_map.ACTION_TITLES)), [])

    def test_a_missing_title_is_named(self):
        shown = [t for t in data_map.ACTION_TITLES if t != "Sans serveur"]
        self.assertEqual(data_map.missing_actions(guide_dump(shown)), ["Sans serveur"])


class CountsTest(unittest.TestCase):
    def test_server_rows_and_phone_only_group(self):
        self.assertEqual(data_map.counts(state_dump()), FULL_COUNTS)

    def test_the_updated_line_is_no_group(self):
        nodes = state_dump(extra_after_title=("Mis à jour à 14:05",))
        self.assertEqual(data_map.counts(nodes), FULL_COUNTS)
        self.assertTrue(data_map.state_read(nodes))

    def test_labels_are_the_french_of_the_app(self):
        self.assertEqual(data_map.ROW_LABELS, {"Notes": "notes", "Tâches": "tasks", "Traces GPS": "tracks"})
        self.assertEqual(data_map.LOCAL, "Seulement sur ce téléphone")
        self.assertEqual(data_map.COUNT_PREFIXES, ("Synchronisées : ", "En attente : ", "En erreur ou bloquées : "))
        self.assertEqual(data_map.LOCAL_PREFIXES, ("Notes : ", "Traces GPS : "))

    def test_a_child_repeating_its_parent_text_is_read_once(self):
        nested = (
            '<node text="Synchronisées : 3" resource-id="" class="android.widget.Button" '
            'package="ca.erplibre.home" content-desc="" bounds="[0,0][100,50]">'
            + node(text="Synchronisées : 3")
            + "</node>"
        )
        nodes = parse_dump(
            dump(
                node(text="odoo.example.com"),
                node(text="Notes"),
                nested,
                node(text="En attente : 0"),
                node(text="En erreur ou bloquées : 0"),
            )
        )
        self.assertEqual(data_map.counts(nodes), {"odoo.example.com": {"notes": [3, 0, 0]}})

    def test_a_short_row_is_kept_short_and_counts_without_a_title_dropped(self):
        top = data_map.counts(state_dump(stop=5))  # the notes row ends after its second count
        bottom = data_map.counts(state_dump(start=6))  # no server title: its rows are nobody's
        self.assertEqual(top, {"odoo.example.com": {"notes": [3, 1]}})
        self.assertEqual(bottom, {"Seulement sur ce téléphone": [2, 0]})


class StateCheckTest(unittest.TestCase):
    def test_nine_counts_per_server_and_two_on_the_phone_pass(self):
        line = scenario.check_state(FULL_COUNTS, no_server_shown=False)
        self.assertIn("odoo.example.com", line)

    def test_no_server_line_and_the_phone_group_pass(self):
        scenario.check_state({"Seulement sur ce téléphone": [4, 1]}, no_server_shown=True)

    def test_a_short_row_fails(self):
        found = {
            "odoo.example.com": {"notes": [3, 1, 0], "tasks": [2, 1], "tracks": [1, 0, 1]},
            "Seulement sur ce téléphone": [2, 0],
        }
        with self.assertRaises(UiError) as caught:
            scenario.check_state(found, no_server_shown=False)
        self.assertIn("odoo.example.com", str(caught.exception))

    def test_a_missing_row_fails(self):
        found = {
            "odoo.example.com": {"notes": [3, 1, 0], "tasks": [2, 1, 0]},
            "Seulement sur ce téléphone": [2, 0],
        }
        with self.assertRaises(UiError):
            scenario.check_state(found, no_server_shown=False)

    def test_the_phone_group_needs_two_counts(self):
        with self.assertRaises(UiError):
            scenario.check_state({"Seulement sur ce téléphone": [2]}, no_server_shown=True)
        with self.assertRaises(UiError):
            scenario.check_state({"odoo.example.com": FULL_COUNTS["odoo.example.com"]}, no_server_shown=False)

    def test_neither_server_nor_no_server_line_fails(self):
        with self.assertRaises(UiError):
            scenario.check_state({"Seulement sur ce téléphone": [2, 0]}, no_server_shown=False)


class FakeContext:
    def __init__(self, device=None):
        self.device = device
        self.lines: list[str] = []

    def log(self, line):
        self.lines.append(line)


def page_dump(*items: str) -> list:
    """A dump of the page: its root holding items."""
    root = (
        f'<node text="" resource-id="{data_map.PAGE_ID}" class="android.view.View" package="ca.erplibre.home" '
        'content-desc="" bounds="[0,200][1080,2200]">' + "".join(items) + "</node>"
    )
    return parse_dump(dump(root))


def loading_dump() -> list:
    """The page as it mounts: the guide and the state's title, no group yet."""
    return page_dump(*(node(text=title) for title in data_map.ACTION_TITLES), node(text="État actuel"))


class PageChecksTest(unittest.TestCase):
    def run_check(self, method, *dumps):
        d = FakeDevice(*dumps)
        ctx = FakeContext(d)
        with (
            mock.patch.object(data_map, "open_page", return_value=dumps[0]),
            mock.patch.object(data_map.time, "sleep"),
        ):
            getattr(scenario.DataMapRun(ctx), method)()
        return ctx, d

    def test_guide_read_from_one_dump(self):
        ctx, _ = self.run_check("guide", guide_dump(data_map.ACTION_TITLES))
        self.assertTrue(ctx.lines)

    def test_guide_waits_for_its_titles(self):
        root = parse_dump(dump(node(rid=data_map.PAGE_ID)))
        ctx, d = self.run_check("guide", root, guide_dump(data_map.ACTION_TITLES))
        self.assertTrue(ctx.lines)
        self.assertEqual(len(d.dumps), 1)

    def test_guide_missing_a_title_fails_naming_it(self):
        d = FakeDevice(guide_dump(data_map.ACTION_TITLES[:7]))
        with self.assertRaises(UiError) as caught:
            data_map.read_guide(d, timeout=0)
        self.assertIn("Sans serveur", str(caught.exception))

    def test_state_read_from_one_dump_of_the_whole_page(self):
        ctx, _ = self.run_check("state", state_dump())
        self.assertIn("odoo.example.com", ctx.lines[-1])

    def test_state_waits_until_the_page_has_read_its_tables(self):
        self.assertFalse(data_map.state_read(loading_dump()))
        self.assertTrue(data_map.state_read(state_dump()))
        ctx, d = self.run_check("state", loading_dump(), loading_dump(), state_dump())
        self.assertIn("odoo.example.com", ctx.lines[-1])
        self.assertEqual(len(d.dumps), 1)

    def test_state_load_error_fails(self):
        error = page_dump(node(text="État actuel"), node(text=data_map.LOAD_ERROR))
        self.assertTrue(data_map.state_read(error))
        with self.assertRaises(UiError) as caught:
            self.run_check("state", loading_dump(), error)
        self.assertIn(data_map.LOAD_ERROR, str(caught.exception))

    def test_state_never_read_raises_quoting_the_screen(self):
        with self.assertRaises(UiError) as caught:
            data_map.read_state(FakeDevice(loading_dump()), timeout=0)
        message = str(caught.exception)
        self.assertIn(data_map.LOCAL, message)
        self.assertIn("État actuel", message)


class NoteTitleTest(unittest.TestCase):
    def test_title_is_typable(self):
        title = data_map.note_title("20261214-120000")
        self.assertEqual(title, "UIA donnees 20261214-120000")
        textinput.check_typable(title)

    def test_prefix_is_printable_ascii(self):
        self.assertTrue(all(32 <= ord(c) < 127 for c in data_map.NOTE_TITLE_PREFIX))


class WhereLinesTest(unittest.TestCase):
    def test_only_the_dialog_texts(self):
        nodes = dialog_dump(["Sur ce téléphone", "Seulement sur ce téléphone."])
        self.assertEqual(
            data_map.where_lines(nodes),
            ["Où est cette note ?", "Sur ce téléphone", "Seulement sur ce téléphone.", "Fermer"],
        )

    def test_no_dialog_no_line(self):
        nodes = parse_dump(dump(node(text="UIA donnees 20261214-120000"), node(cls=BUTTON, text="Fermer")))
        self.assertEqual(data_map.where_lines(nodes), [])

    def test_where_shown_reads_phone_only_or_a_server(self):
        self.assertTrue(data_map.where_shown(data_map.where_lines(dialog_dump(["Seulement sur ce téléphone."]))))
        server = dialog_dump(["Enregistrée ici. Serveurs liés :", "odoo.example.com", "En attente"])
        self.assertTrue(data_map.where_shown(data_map.where_lines(server)))
        self.assertFalse(data_map.where_shown(data_map.where_lines(dialog_dump(["Lecture…"]))))


class GoShownTest(unittest.TestCase):
    def test_label_alone_or_followed_by_its_sign(self):
        self.assertTrue(data_map.go_shown(["Liste des notes"], data_map.GO_LIST))
        self.assertTrue(data_map.go_shown(["Liste des notes →"], data_map.GO_LIST))
        self.assertFalse(data_map.go_shown(["Liste des notesX"], data_map.GO_LIST))
        self.assertFalse(data_map.go_shown(["Fermer"], data_map.GO_NOTE))

    def test_labels_are_the_french_of_the_app(self):
        self.assertEqual((data_map.GO_NOTE, data_map.GO_LIST), ("Ouvrir la note", "Liste des notes"))


class FakeDevice(RecordingDevice):
    """A RecordingDevice whose dumps are the given ones in turn, then the last."""

    def __init__(self, *dumps):
        super().__init__()
        self.dumps = list(dumps)

    def screen_size(self):
        return 1080, 2400

    def dump(self, retries=3):
        return self.dumps.pop(0) if len(self.dumps) > 1 else self.dumps[0]

    def taps(self):
        return [c for c in self.calls if "tap" in c]


class OpenInspectorTest(unittest.TestCase):
    def setUp(self):
        self.patches = [
            mock.patch.object(data_map.app, "reset_to_home", return_value=[]),
            mock.patch.object(data_map.app, "open_notes_list", return_value=[]),
            mock.patch.object(data_map.app, "open_note", return_value=None),
        ]
        for p in self.patches:
            p.start()

    def tearDown(self):
        for p in reversed(self.patches):
            p.stop()

    def screens(self):
        note = parse_dump(
            dump(
                node(text="UIA donnees 20261214-120000"),
                node(rid="note__control__option", bounds="[900,100][1000,200]"),
            )
        )
        options = parse_dump(
            dump(
                node(text="UIA donnees 20261214-120000"),
                node(rid="note__control__option", bounds="[900,100][1000,200]"),
                node(rid="note__control__where", text="Où sont ses données ?", bounds="[100,300][300,400]"),
            )
        )
        return note, options

    def test_taps_options_then_the_inspector_and_returns_the_dialog(self):
        note, options = self.screens()
        dialog = dialog_dump(["Sur ce téléphone", "Seulement sur ce téléphone."])
        d = FakeDevice(note, options, dialog)
        nodes = data_map.open_note_inspector(d, "UIA donnees 20261214-120000", timeout=0)
        self.assertIs(nodes, dialog)
        taps = d.taps()
        self.assertEqual(taps[0][-2:], ("950", "150"))
        self.assertEqual(taps[1][-2:], ("200", "350"))

    def test_no_dialog_raises_quoting_the_screen(self):
        note, options = self.screens()
        d = FakeDevice(note, options, options)
        with self.assertRaises(UiError) as caught:
            data_map.open_note_inspector(d, "UIA donnees 20261214-120000", timeout=0)
        message = str(caught.exception)
        self.assertIn("Où est cette note ?", message)
        self.assertIn("Où sont ses données ?", message)
        self.assertEqual(len(d.taps()), 2)


class RegistryTest(unittest.TestCase):
    def test_registered_after_options_and_run_by_default(self):
        names = list(SCENARIOS)
        self.assertEqual(names[names.index("options") + 1], "data_map")
        self.assertIn("data_map", DEFAULT)
        self.assertEqual(scenario.CHECKS, ("guide_complet", "etat_par_serveur", "inspecteur_note", "note_supprimee"))
        self.assertEqual(scenario.TITLE, ("Où sont mes données ?", "Where is my data?"))

    def test_page_labels(self):
        self.assertEqual(data_map.PAGE_ID, "options-sync-data-component")
        self.assertEqual(data_map.ROW_ID, "sync-data")
        self.assertEqual(data_map.TITLE, "Où sont mes données ?")
        self.assertEqual(data_map.WHERE_ID, "note__control__where")
        self.assertEqual(data_map.DIALOG_TITLE_NOTE, "Où est cette note ?")
        self.assertEqual(data_map.CLOSE, "Fermer")
        self.assertEqual(
            data_map.NO_SERVER, "Aucun serveur configuré : toutes vos données sont seulement sur ce téléphone."
        )


if __name__ == "__main__":
    unittest.main()
