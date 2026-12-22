"""Offline tests of the home_custom scenario's helpers: no phone, no adb.

The screens are built here, shaped like a DOM read of the page and of the
home page: the switches and the cards carry their DOM ids.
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

from scenarios import DEFAULT, SCENARIOS  # noqa: E402
from scenarios import home_custom as scenario  # noqa: E402
from uia import home_custom  # noqa: E402
from uia.nodes import parse_dump  # noqa: E402

ORDER = ["notes", "new", "calendar", "map", "servers", "chat", "odoo", "phone", "media"]


def screen(*children: str) -> list:
    return parse_dump(
        "<?xml version='1.0' ?><hierarchy rotation=\"0\">"
        '<node text="" resource-id="" class="android.webkit.WebView" package="ca.erplibre.home" '
        'content-desc="" bounds="[0,0][1080,2400]">' + "".join(children) + "</node></hierarchy>"
    )


def switch(shortcut: str, checked: bool | None, prefix: str = "") -> str:
    checkable = "false" if checked is None else "true"
    state = "false" if checked is None else str(checked).lower()
    return (
        f'<node text="" resource-id="{prefix}home-custom-switch-{shortcut}" class="android.widget.Switch" '
        f'package="ca.erplibre.home" content-desc="" checkable="{checkable}" checked="{state}" '
        'bounds="[900,100][1040,200]"/>'
    )


def card(shortcut: str) -> str:
    return (
        f'<node text="" resource-id="home-shortcut-{shortcut}" class="android.widget.Button" '
        'package="ca.erplibre.home" content-desc="x" bounds="[0,100][500,300]"/>'
    )


class PageTest(unittest.TestCase):
    def test_order_and_states(self):
        nodes = screen(*(switch(s, s != "new") for s in ORDER))
        self.assertEqual(home_custom.page_order(nodes), ORDER)
        states = home_custom.switch_states(nodes)
        self.assertEqual(states, {s: s != "new" for s in ORDER})

    def test_ids_with_the_package_prefix(self):
        nodes = screen(switch("chat", True, "ca.erplibre.home:id/"), switch("notes", False, "ca.erplibre.home:id/"))
        self.assertEqual(home_custom.page_order(nodes), ["chat", "notes"])
        self.assertEqual(home_custom.switch_states(nodes), {"chat": True, "notes": False})

    def test_no_state_without_a_checkable_switch(self):
        self.assertIsNone(home_custom.switch_states(screen(switch("notes", True), switch("new", None))))
        self.assertIsNone(home_custom.switch_states(screen()))

    def test_unknown_and_repeated_ids_are_left_out(self):
        nodes = screen(switch("notes", True), switch("gone", True), switch("notes", False))
        self.assertEqual(home_custom.page_order(nodes), ["notes"])

    def test_move_labels(self):
        self.assertEqual(home_custom.move_label("calendar", up=True), "Monter « Calendrier »")
        self.assertEqual(home_custom.move_label("new", up=False), "Descendre « Nouvelle »")


class HomeTest(unittest.TestCase):
    def test_home_order(self):
        nodes = screen(card("chat"), card("notes"), card("odoo"))
        self.assertEqual(home_custom.home_order(nodes), ["chat", "notes", "odoo"])

    def test_expected_home_leaves_off_hidden_and_phone_without_the_role(self):
        states = {s: s != "new" for s in ORDER}
        self.assertEqual(home_custom.expected_home(ORDER, states, dialer=False), ["notes", "calendar", "map", "servers", "chat", "odoo", "media"])
        self.assertEqual(home_custom.expected_home(ORDER, states, dialer=True)[-2:], ["phone", "media"])

    def test_home_matches_with_or_without_phone(self):
        states = {s: s != "new" for s in ORDER}
        without = ["notes", "calendar", "map", "servers", "chat", "odoo", "media"]
        self.assertTrue(home_custom.home_matches(without, ORDER, states))
        self.assertTrue(home_custom.home_matches(without[:-1] + ["phone", "media"], ORDER, states))
        self.assertFalse(home_custom.home_matches(["calendar", "notes", *without[2:]], ORDER, states))
        self.assertFalse(home_custom.home_matches(["notes", "new", *without[1:]], ORDER, states))


class OwnShortcutTest(unittest.TestCase):
    def test_own_cards_apart_from_the_built_in_ones(self):
        nodes = screen(card("notes"), card("options:language"), card("chat"), card("note:n1"), card("options:language"))
        self.assertEqual(home_custom.own_cards(nodes), ["options:language", "note:n1"])
        self.assertEqual(home_custom.home_order(nodes), ["notes", "chat"])

    def test_the_check_targets_the_language_row(self):
        self.assertEqual(scenario.OWN_ID, "options:language")
        self.assertEqual(home_custom.REMOVE.format(name=scenario.OWN_NAME), "Retirer « Langue » de l'accueil")

    def test_a_failed_put_back_names_the_own_shortcut(self):
        ctx = Ctx()
        run = scenario.HomeCustomRun(ctx)
        run.order, run.states, run.added = ORDER, {s: s != "new" for s in ORDER}, True
        run.put_back()
        self.assertEqual(len(ctx.manuals), 1)
        self.assertIn("retirer « Langue »", ctx.manuals[0])

    def test_skips_without_the_page(self):
        from uia.errors import ScenarioSkipped

        with self.assertRaises(ScenarioSkipped):
            scenario.HomeCustomRun(Ctx()).own_shortcut()


def widget_switch(widget: str, checked: bool | None) -> str:
    checkable = "false" if checked is None else "true"
    state = "false" if checked is None else str(checked).lower()
    return (
        f'<node text="" resource-id="home-custom-widget-{widget}" class="android.widget.Switch" '
        f'package="ca.erplibre.home" content-desc="" checkable="{checkable}" checked="{state}" '
        'bounds="[900,100][1040,200]"/>'
    )


def widget_card(widget: str) -> str:
    return (
        f'<node text="" resource-id="home-widget-{widget}-go" class="android.widget.Button" '
        'package="ca.erplibre.home" content-desc="" bounds="[0,900][500,1000]"/>'
    )


WIDGETS = ["event", "sync", "unread", "device"]


class InfoCardTest(unittest.TestCase):
    def test_widget_states(self):
        nodes = screen(*(widget_switch(w, w in ("event", "sync")) for w in WIDGETS), switch("notes", True))
        self.assertEqual(home_custom.widget_states(nodes), {"event": True, "sync": True, "unread": False, "device": False})

    def test_no_states_without_every_card_or_a_state(self):
        self.assertIsNone(home_custom.widget_states(screen(widget_switch("event", True))))
        nodes = screen(*(widget_switch(w, None if w == "sync" else True) for w in WIDGETS))
        self.assertIsNone(home_custom.widget_states(nodes))

    def test_home_widgets_in_order_and_expected(self):
        nodes = screen(card("notes"), widget_card("event"), widget_card("device"), widget_card("event"), widget_card("x"))
        self.assertEqual(home_custom.home_widgets(nodes), ["event", "device"])
        states = {"event": True, "sync": False, "unread": False, "device": True}
        self.assertEqual(home_custom.expected_widgets(states), ["event", "device"])
        self.assertEqual(list(home_custom.WIDGETS), WIDGETS)

    def test_a_failed_put_back_names_the_cards(self):
        ctx = Ctx()
        run = scenario.HomeCustomRun(ctx)
        run.order, run.states = ORDER, {s: s != "new" for s in ORDER}
        run.widgets, run.widget_switched = {w: w == "event" for w in WIDGETS}, True
        run.put_back()
        self.assertEqual(len(ctx.manuals), 1)
        self.assertIn("cartes {'event': True", ctx.manuals[0])

    def test_skips_without_the_page(self):
        from uia.errors import ScenarioSkipped

        with self.assertRaises(ScenarioSkipped):
            scenario.HomeCustomRun(Ctx()).info_card()


def start_radio(page: str, checked: bool | None) -> str:
    checkable = "false" if checked is None else "true"
    state = "false" if checked is None else str(checked).lower()
    return (
        f'<node text="" resource-id="home-custom-start-{page}" class="android.widget.RadioButton" '
        f'package="ca.erplibre.home" content-desc="" checkable="{checkable}" checked="{state}" '
        'bounds="[0,1500][500,1600]"/>'
    )


START_PAGES = ["home", "notes", "chat", "calendar", "map", "services"]


def node(resource_id: str) -> str:
    return (
        f'<node text="" resource-id="{resource_id}" class="android.view.View" '
        'package="ca.erplibre.home" content-desc="" bounds="[0,0][1080,2000]"/>'
    )


class StartPageTest(unittest.TestCase):
    def test_the_page_checked(self):
        nodes = screen(*(start_radio(p, p == "chat") for p in START_PAGES), switch("notes", True))
        self.assertEqual(home_custom.start_page(nodes), "chat")
        self.assertEqual(list(home_custom.START_PAGES), START_PAGES)

    def test_none_without_every_radio_a_state_or_one_checked(self):
        self.assertIsNone(home_custom.start_page(screen(start_radio("home", True))))
        self.assertIsNone(home_custom.start_page(screen(*(start_radio(p, None) for p in START_PAGES))))
        self.assertIsNone(home_custom.start_page(screen(*(start_radio(p, False) for p in START_PAGES))))
        self.assertIsNone(home_custom.start_page(screen(*(start_radio(p, p in ("home", "map")) for p in START_PAGES))))

    def test_shows_the_note_list_or_the_home_screen(self):
        notes = screen(node("note-list-component"), node("notes-add"))
        home = screen(node("home-component"))
        self.assertTrue(home_custom.shows_page(notes, "notes"))
        self.assertFalse(home_custom.shows_page(notes, "home"))
        self.assertTrue(home_custom.shows_page(home, "home"))
        self.assertFalse(home_custom.shows_page(home, "notes"))

    def test_the_check_tries_notes_or_else_home(self):
        self.assertEqual((scenario.START, scenario.START_ELSE), ("notes", "home"))

    def test_a_failed_put_back_names_the_page_at_start(self):
        ctx = Ctx()
        run = scenario.HomeCustomRun(ctx)
        run.order, run.states = ORDER, {s: s != "new" for s in ORDER}
        run.start, run.start_changed = "chat", True
        run.put_back()
        self.assertEqual(len(ctx.manuals), 1)
        self.assertIn("page au démarrage chat", ctx.manuals[0])

    def test_skips_without_the_page(self):
        from uia.errors import ScenarioSkipped

        with self.assertRaises(ScenarioSkipped):
            scenario.HomeCustomRun(Ctx()).start_page()


class RegistrationTest(unittest.TestCase):
    def test_registered_and_run_by_default(self):
        self.assertIs(SCENARIOS["home_custom"], scenario)
        self.assertIn("home_custom", DEFAULT)
        self.assertEqual(
            scenario.CHECKS, ("page", "nouvelle_basculee", "ordre", "raccourci_a_soi", "carte_info", "page_demarrage")
        )

    def test_every_shortcut_has_a_name(self):
        self.assertEqual(list(home_custom.NAMES), ORDER)


class Ctx:
    """A context that records manual lines and logs, and whose device is never used."""

    def __init__(self):
        self.device = None
        self.logs: list[str] = []
        self.manuals: list[str] = []

    def log(self, message):
        self.logs.append(message)

    def manual(self, item):
        self.manuals.append(item)


class PutBackTest(unittest.TestCase):
    def test_nothing_to_put_back_touches_nothing(self):
        ctx = Ctx()
        scenario.HomeCustomRun(ctx).put_back()
        self.assertEqual(ctx.manuals, [])

    def test_a_failed_put_back_asks_a_person(self):
        ctx = Ctx()
        run = scenario.HomeCustomRun(ctx)
        run.order, run.states, run.switched = ORDER, {s: s != "new" for s in ORDER}, True
        run.put_back()
        self.assertEqual(len(ctx.manuals), 1)
        self.assertIn("Personnaliser l'accueil", ctx.manuals[0])

    def test_switch_checks_skip_without_the_page(self):
        from uia.errors import ScenarioSkipped

        run = scenario.HomeCustomRun(Ctx())
        with self.assertRaises(ScenarioSkipped):
            run.toggle()
        with self.assertRaises(ScenarioSkipped):
            run.reorder()


if __name__ == "__main__":
    unittest.main()
