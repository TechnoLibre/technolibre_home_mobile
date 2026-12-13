"""Offline tests of the Options page scenario (options) and its helpers: no phone, no adb.

The fixtures are invented screens shaped like the page's DOM read: two
favourites (« QR code », « Traduction ») sorted by pin, one recent
(« Processus »), the Outils and Affichage sections; and the same page
searched for « zzuia », which matches no row.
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

from test_bench_setup import dump, node

from scenarios import DEFAULT, SCENARIOS
from scenarios import options as scenario
from uia import options
from uia.errors import ScenarioSkipped, UiError
from uia.nodes import parse_dump

FIXTURES = ROOT / "tests" / "fixtures"
BUTTON = "android.widget.Button"


def fixture(name: str) -> list:
    return parse_dump((FIXTURES / name).read_text(encoding="utf-8"))


PAGE = fixture("options_page.xml")
EMPTY = fixture("options_search_empty.xml")


def favourites_dump(titles: list[str], mode: str | None = "Épinglage", arrange: str | None = None) -> list:
    """A flat page holding Favoris with titles, its sort button reading « Tri : mode » (none for None).

    arrange is the arrange button's text: None for no button, « Ranger » for the shortcuts,
    « Terminé » for the list to arrange (titles, move buttons, the hint); no title shows the hint.
    """
    items = []
    if arrange == "Terminé":
        for t in titles:
            items.append(node(text=t))
            items.append(node(cls=BUTTON, desc=f"Avancer « {t} »", text="↑"))
            items.append(node(cls=BUTTON, desc=f"Reculer « {t} »", text="↓"))
        items.append(node(text="Glissez une poignée ou touchez une flèche pour changer l'ordre."))
    elif titles:
        items = [node(cls=BUTTON, desc=t) for t in titles]
    else:
        items = [node(text="Touchez l'étoile d'une ligne pour l'épingler ici.")]
    sort = node(cls=BUTTON, rid="options-favorites-sort", text=f"Tri : {mode}") if mode is not None else ""
    toggle = node(cls=BUTTON, rid="options-favorites-arrange", text=arrange) if arrange is not None else ""
    xml = dump(
        '<node text="" resource-id="options-favorites" class="android.view.View" package="ca.erplibre.home" '
        'content-desc="" bounds="[0,0][1440,400]">' + toggle + sort + "".join(items) + "</node>",
        node(rid="options-search", cls="android.widget.EditText"),
    )
    return parse_dump(xml)


class PageReadTest(unittest.TestCase):
    def test_favourites_in_the_order_shown(self):
        self.assertEqual(options.favorites(PAGE), ["QR code", "Traduction"])

    def test_recents(self):
        self.assertEqual(options.recents(PAGE), ["Processus"])

    def test_sort_mode_read_from_the_button(self):
        self.assertEqual(options.sort_mode(PAGE), "pinned")
        self.assertEqual(options.sort_mode(favourites_dump(["A", "B"], "Alphabétique")), "alpha")
        self.assertEqual(options.sort_mode(favourites_dump(["A", "B"], "Réordonnable")), "manual")
        self.assertEqual(options.sort_mode(favourites_dump([], "Épinglage")), "pinned")
        self.assertIsNone(options.sort_mode(EMPTY))

    def test_sort_and_arrange_buttons_are_no_favourite(self):
        nodes = favourites_dump(["Langue", "QR code"], "Réordonnable", arrange="Ranger")
        self.assertEqual(options.favorites(nodes), ["Langue", "QR code"])
        self.assertIs(options.arranging(nodes), False)
        self.assertEqual(options.arranged(nodes), [])

    def test_list_to_arrange_read_from_its_move_buttons(self):
        nodes = favourites_dump(["Langue", "QR code"], "Réordonnable", arrange="Terminé")
        self.assertEqual(options.favorites(nodes), [])
        self.assertEqual(options.arranged(nodes), ["Langue", "QR code"])
        self.assertIs(options.arranging(nodes), True)
        self.assertIsNone(options.arranging(PAGE))

    def test_hint_while_there_is_no_favourite(self):
        self.assertTrue(options.favorites_hint(favourites_dump([])))
        self.assertFalse(options.favorites_hint(PAGE))

    def test_star_of_a_row(self):
        star = options.star(PAGE, "Cartes NFC")
        self.assertIsNotNone(star)
        self.assertEqual(star.content_desc, "Épingler : Cartes NFC")
        self.assertFalse(options.star_pinned(star))
        self.assertTrue(options.star_pinned(options.star(PAGE, "QR code")))
        self.assertIsNone(options.star(PAGE, "Base de données"))

    def test_rows_shown(self):
        self.assertEqual(
            options.shown_row_ids(PAGE, ("qr", "language", "keep-awake", "database")),
            ["qr", "language", "keep-awake"],
        )

    def test_search_without_match(self):
        self.assertIsNone(options.empty_message(PAGE))
        self.assertEqual(options.empty_message(EMPTY), "Aucune option ne correspond à « zzuia ».")
        self.assertEqual(options.shown_row_ids(EMPTY, ("qr", "language")), [])
        self.assertEqual(options.favorites(EMPTY), [])
        self.assertEqual(options.recents(EMPTY), [])


class SortTest(unittest.TestCase):
    def test_order_by_name_sets_case_and_accents_aside(self):
        self.assertTrue(options.alpha_sorted(["Cartes NFC", "Écran allumé", "Fonctionnalités", "langue"]))
        self.assertFalse(options.alpha_sorted(["Traduction", "Processus"]))
        self.assertTrue(options.alpha_sorted([]))

    def test_presses_around_the_cycle(self):
        self.assertEqual(options.sort_presses("pinned", "alpha"), 1)
        self.assertEqual(options.sort_presses("alpha", "alpha"), 0)
        self.assertEqual(options.sort_presses("alpha", "manual"), 1)
        self.assertEqual(options.sort_presses("manual", "pinned"), 1)
        self.assertEqual(options.sort_presses("alpha", "pinned"), 2)

    def test_candidates_leave_the_favourites_out(self):
        self.assertEqual(options.unpinned_candidates(PAGE, 2), ["Processus", "Transcription audio"])

    def test_too_few_candidates_skip(self):
        nodes = favourites_dump(list(options.ROUTE_CANDIDATES))
        with self.assertRaises(ScenarioSkipped):
            options.unpinned_candidates(nodes, 1)


class FakeDevice:
    """Answers dump() with the given dumps in turn, then the last."""

    def __init__(self, *dumps):
        self.dumps = list(dumps)

    def dump(self):
        return self.dumps.pop(0) if len(self.dumps) > 1 else self.dumps[0]


class FakeContext:
    def __init__(self, device):
        self.device = device
        self.lines: list[str] = []

    def log(self, line):
        self.lines.append(line)


def patched(**overrides):
    """Patches the phone-driving helpers of uia.options and app.reset_to_home for one scenario call."""
    patches = [mock.patch.object(scenario.app, "reset_to_home", return_value=[])]
    patches += [mock.patch.object(options, name, value) for name, value in overrides.items()]
    return patches


class ScenarioTest(unittest.TestCase):
    def run_with(self, method, device, **overrides):
        ctx = FakeContext(device)
        patches = patched(**overrides)
        for p in patches:
            p.start()
        try:
            getattr(scenario.OptionsRun(ctx), method)()
        finally:
            for p in reversed(patches):
                p.stop()
        return ctx

    def test_registered_after_note_share_and_run_by_default(self):
        names = list(SCENARIOS)
        self.assertEqual(names[names.index("note_share") + 1], "options")
        self.assertIn("options", DEFAULT)
        self.assertEqual(
            scenario.CHECKS, ("recherche_filtre", "epingler_desepingler", "mode_de_tri", "recents_deux_outils")
        )
        self.assertEqual(len(scenario.TITLE), 2)

    def test_sort_check_skips_a_phone_sorted_by_hand_and_touches_nothing(self):
        manual = favourites_dump(["Langue", "QR code"], "Réordonnable", arrange="Ranger")
        star = mock.Mock()
        cycle = mock.Mock()
        with self.assertRaises(ScenarioSkipped):
            self.run_with(
                "sort_mode",
                FakeDevice(manual),
                open_page=mock.Mock(return_value=manual),
                toggle_star=star,
                cycle_sort=cycle,
            )
        star.assert_not_called()
        cycle.assert_not_called()

    def test_sort_check_reads_the_mode_before_pinning_even_without_favourites(self):
        # No favourite: the button still shows, and « Réordonnable » is seen before any pin.
        start = favourites_dump([], "Réordonnable")
        star = mock.Mock()
        cycle = mock.Mock()
        with self.assertRaises(ScenarioSkipped):
            self.run_with(
                "sort_mode",
                FakeDevice(start),
                open_page=mock.Mock(return_value=start),
                toggle_star=star,
                cycle_sort=cycle,
            )
        star.assert_not_called()
        cycle.assert_not_called()

    def test_sort_check_fails_without_a_sort_button(self):
        with self.assertRaises(UiError):
            self.run_with("sort_mode", FakeDevice(EMPTY), open_page=mock.Mock(return_value=EMPTY))

    def test_sort_check_puts_mode_and_pins_back_after_a_failure(self):
        start = favourites_dump([], "Épinglage")
        by_name_wrong = favourites_dump(["Traduction", "Processus"], "Alphabétique")
        star = mock.Mock()
        cycle = mock.Mock(return_value=by_name_wrong)
        with self.assertRaises(UiError):
            self.run_with(
                "sort_mode",
                FakeDevice(by_name_wrong),
                open_page=mock.Mock(return_value=start),
                toggle_star=star,
                cycle_sort=cycle,
            )
        # Pinned two, then unpinned both; one press to « Alphabétique », two to come back to « Épinglage ».
        self.assertEqual([c.kwargs["pinned_after"] for c in star.call_args_list], [True, True, False, False])
        self.assertEqual(cycle.call_count, 3)

    def test_sort_check_arranges_then_puts_mode_and_pins_back(self):
        start = favourites_dump(["Langue"], "Alphabétique")
        by_name = ["Langue", "Processus", "Transcription audio"]
        alpha = favourites_dump(by_name, "Alphabétique")
        manual = favourites_dump(by_name, "Réordonnable", arrange="Ranger")
        to_arrange = favourites_dump(by_name, "Réordonnable", arrange="Terminé")
        star = mock.Mock()
        cycle = mock.Mock(return_value=manual)
        arrange = mock.Mock(side_effect=[to_arrange, manual])
        ctx = self.run_with(
            "sort_mode",
            FakeDevice(alpha, manual),
            open_page=mock.Mock(return_value=start),
            toggle_star=star,
            cycle_sort=cycle,
            toggle_arrange=arrange,
        )
        # Already « Alphabétique »: one press to « Réordonnable », two to come back.
        self.assertEqual(cycle.call_count, 3)
        self.assertEqual([c.kwargs["arranging_after"] for c in arrange.call_args_list], [True, False])
        self.assertIn("« Réordonnable » part de l'ordre alphabétique", ctx.lines)
        self.assertIn("« Ranger » puis « Terminé » : même ordre", ctx.lines)
        self.assertEqual([c.kwargs["pinned_after"] for c in star.call_args_list], [True, True, False, False])

    def test_sort_check_fails_when_the_list_to_arrange_is_out_of_order(self):
        by_name = ["Langue", "Processus", "Transcription audio"]
        manual = favourites_dump(by_name, "Réordonnable", arrange="Ranger")
        wrong = favourites_dump(list(reversed(by_name)), "Réordonnable", arrange="Terminé")
        cycle = mock.Mock(return_value=manual)
        with self.assertRaises(UiError):
            self.run_with(
                "sort_mode",
                FakeDevice(favourites_dump(by_name, "Alphabétique"), wrong),
                open_page=mock.Mock(return_value=favourites_dump(["Langue"], "Alphabétique")),
                toggle_star=mock.Mock(),
                cycle_sort=cycle,
                toggle_arrange=mock.Mock(return_value=wrong),
            )
        # « Réordonnable » read in the finally: one press there, two back to « Alphabétique ».
        self.assertEqual(cycle.call_count, 3)

    def test_pin_check_wants_the_hint_around_on_a_phone_without_favourites(self):
        empty = favourites_dump([], "Épinglage")
        pinned = favourites_dump(["Traduction"], "Épinglage")
        star = mock.Mock(side_effect=[pinned, empty])
        ctx = self.run_with("pin_unpin", FakeDevice(empty), open_page=mock.Mock(return_value=empty), toggle_star=star)
        self.assertEqual([c.kwargs["pinned_after"] for c in star.call_args_list], [True, False])
        self.assertIn("« Traduction » désépinglé", ctx.lines)

    def test_pin_check_fails_when_the_hint_does_not_come_back(self):
        empty = favourites_dump([], "Épinglage")
        pinned = favourites_dump(["Traduction"], "Épinglage")
        no_hint = parse_dump(
            dump(node(rid="options-favorites"), node(rid="options-favorites-sort", text="Tri : Épinglage"))
        )
        with self.assertRaises(UiError):
            self.run_with(
                "pin_unpin",
                FakeDevice(empty),
                open_page=mock.Mock(return_value=empty),
                toggle_star=mock.Mock(side_effect=[pinned, no_hint]),
            )

    def test_pin_check_unpins_when_its_second_star_fails(self):
        calls = []

        def star(_d, title, pinned_after):
            calls.append((title, pinned_after))
            if len(calls) == 2:
                raise UiError("still pinned")
            return PAGE

        with self.assertRaises(UiError):
            self.run_with("pin_unpin", FakeDevice(PAGE), open_page=mock.Mock(return_value=PAGE), toggle_star=star)
        self.assertEqual(calls, [("Processus", True), ("Processus", False), ("Processus", False)])

    def test_recents_check_wants_the_last_opened_first(self):
        after = parse_dump(
            dump(
                '<node text="" resource-id="options-recents" class="android.view.View" package="ca.erplibre.home" '
                'content-desc="" bounds="[0,0][1440,400]">'
                + node(cls=BUTTON, desc="Transcription audio")
                + node(cls=BUTTON, desc="Processus")
                + "</node>"
            )
        )
        opened = []
        ctx = self.run_with(
            "recents_two_tools",
            FakeDevice(after),
            open_page=mock.Mock(side_effect=[PAGE, PAGE, PAGE, after]),
            open_row=lambda _d, title: opened.append(title),
        )
        self.assertEqual(opened, ["Processus", "Transcription audio"])
        self.assertIn("Récents : Transcription audio, Processus", ctx.lines)

    def test_recents_check_fails_on_the_wrong_order(self):
        after = parse_dump(
            dump(
                '<node text="" resource-id="options-recents" class="android.view.View" package="ca.erplibre.home" '
                'content-desc="" bounds="[0,0][1440,400]">'
                + node(cls=BUTTON, desc="Processus")
                + node(cls=BUTTON, desc="Transcription audio")
                + "</node>"
            )
        )
        with self.assertRaises(UiError):
            self.run_with(
                "recents_two_tools",
                FakeDevice(after),
                open_page=mock.Mock(side_effect=[PAGE, PAGE, PAGE, after]),
                open_row=lambda _d, _t: None,
            )


if __name__ == "__main__":
    unittest.main()
