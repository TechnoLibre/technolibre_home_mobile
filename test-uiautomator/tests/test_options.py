"""Offline tests of the Options page scenario (options) and its helpers: no phone, no adb.

The fixtures are invented screens shaped like the page's DOM read: two
favourites (« QR code », « Traduction ») sorted by pin, one recent
(« Processus »), the Outils and Affichage sections; the same page
searched for « zzuia », which matches no row; the À propos section with
developer mode on (« Mode développeur », « Actif », « Base de données »);
and the developer page listing « Base de données » with its turn-off
button.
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
DEV_ON = fixture("options_dev_on.xml")
DEVELOPER_PAGE = fixture("developer_page.xml")


def locked_dump() -> list:
    """A flat Options page with developer mode off: the unlock row, no developer row."""
    return parse_dump(
        dump(
            node(rid="options-search", cls="android.widget.EditText"),
            '<node text="" resource-id="dev-unlock" class="android.view.View" package="ca.erplibre.home" '
            'content-desc="" bounds="[0,0][1440,150]">' + node(cls=BUTTON, text="Activer mode dev") + "</node>",
        )
    )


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


class DeveloperModeReadTest(unittest.TestCase):
    def test_row_locked_on_or_neither(self):
        self.assertEqual(options.dev_mode_row(locked_dump()), "locked")
        self.assertEqual(options.dev_mode_row(DEV_ON), "on")
        self.assertIsNone(options.dev_mode_row(PAGE))
        both = parse_dump(dump(node(rid="dev-unlock"), node(rid="developer")))
        self.assertIsNone(options.dev_mode_row(both))

    def test_developer_row_state(self):
        self.assertIn("Actif", options.row_texts(DEV_ON, options.DEVELOPER_ID))
        self.assertIn("Activer mode dev", options.row_texts(locked_dump(), options.DEV_UNLOCK_ID))
        self.assertEqual(options.row_texts(PAGE, options.DEVELOPER_ID), [])

    def test_tools_read_from_their_open_buttons(self):
        self.assertEqual(options.developer_tools(DEVELOPER_PAGE), ["Base de données"])
        self.assertEqual(options.developer_tools(PAGE), [])
        bare = parse_dump(dump(node(cls=BUTTON, desc="Ouvrir : ")))
        self.assertEqual(options.developer_tools(bare), [])

    def test_turn_off_offer(self):
        self.assertEqual(options.turn_off_offer(DEVELOPER_PAGE), "button")
        sentence = "Cette version est construite pour le développement : le mode développeur y est toujours actif."
        build = parse_dump(dump(node(text=sentence)))
        self.assertEqual(options.turn_off_offer(build), "build")
        self.assertIsNone(options.turn_off_offer(PAGE))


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


def run_check(method, device, **overrides):
    """Runs the OptionsRun method on device, the given helpers of uia.options patched; returns its context."""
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


class ScenarioTest(unittest.TestCase):
    def run_with(self, method, device, **overrides):
        return run_check(method, device, **overrides)

    def test_registered_after_note_share_and_run_by_default(self):
        names = list(SCENARIOS)
        self.assertEqual(names[names.index("note_share") + 1], "options")
        self.assertIn("options", DEFAULT)
        self.assertEqual(
            scenario.CHECKS,
            ("recherche_filtre", "epingler_desepingler", "mode_de_tri", "recents_deux_outils", "mode_developpeur"),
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


class DeveloperModeCheckTest(unittest.TestCase):
    def run_check(self, device, **overrides):
        return run_check("developer_mode", device, **overrides)

    def test_locked_phone_passes_without_opening_anything(self):
        locked = locked_dump()
        open_page = mock.Mock()
        ctx = self.run_check(
            FakeDevice(locked), open_page=mock.Mock(return_value=locked), open_developer_page=open_page
        )
        open_page.assert_not_called()
        self.assertIn("mode développeur éteint : « Activer mode dev » présent, « Mode développeur » absent", ctx.lines)

    def test_unlocked_phone_opens_the_page_reads_its_tools_and_comes_back(self):
        back = mock.Mock(return_value=DEV_ON)
        ctx = self.run_check(
            FakeDevice(DEV_ON),
            open_page=mock.Mock(return_value=DEV_ON),
            open_developer_page=mock.Mock(return_value=DEVELOPER_PAGE),
            back_to_page=back,
        )
        back.assert_called_once()
        self.assertIn("« Mode développeur » : « Actif »", ctx.lines)
        self.assertIn("outils : Base de données ; désactivation : button", ctx.lines)

    def test_fails_without_either_row(self):
        with self.assertRaises(UiError):
            self.run_check(FakeDevice(PAGE), open_page=mock.Mock(return_value=PAGE))

    def test_fails_when_the_page_lists_no_database(self):
        empty_page = parse_dump(
            dump(node(text="Outils offerts"), node(cls=BUTTON, text="Désactiver le mode développeur"))
        )
        with self.assertRaises(UiError):
            self.run_check(
                FakeDevice(DEV_ON),
                open_page=mock.Mock(return_value=DEV_ON),
                open_developer_page=mock.Mock(return_value=empty_page),
                back_to_page=mock.Mock(),
            )


if __name__ == "__main__":
    unittest.main()
