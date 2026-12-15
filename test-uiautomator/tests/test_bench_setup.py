"""Offline tests of bench_setup and of the Applications screen helpers: no phone, no adb.

Every sample is invented: example.com hosts, 192.0.2.0/24 addresses, role
words for users, a made-up token in the ntfy link.
"""

from __future__ import annotations

import os
import subprocess
import sys
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
# The messages these tests read are the French ones, whatever UIA_LANG the shell exports.
os.environ["UIA_LANG"] = "fr"

from scenarios import SCENARIOS, bench_setup  # noqa: E402
from uia import applications, chat  # noqa: E402
from uia.config import KNOWN_KEYS  # noqa: E402
from uia.device import Device  # noqa: E402
from uia.errors import ScenarioSkipped, UiError  # noqa: E402
from uia.nodes import parse_dump  # noqa: E402
from uia.runner import FAIL, PASS, SKIP, Context  # noqa: E402

FIXTURES = Path(__file__).resolve().parent / "fixtures"
LIST_XML = (FIXTURES / "applications_list.xml").read_text(encoding="utf-8")
SCROLLED_XML = (FIXTURES / "applications_list_scrolled.xml").read_text(encoding="utf-8")

LINK = (
    "erplibre-ntfy:setup?v=1&url=https%3A%2F%2F192.0.2.10%3A18453&token=tk_invented"
    "&prefix=bench&cache=900&odoo=http%3A%2F%2F192.0.2.10%3A18090"
)


def node(text="", rid="", cls="android.view.View", desc="", bounds="[0,0][100,50]", pkg="ca.erplibre.home", extra=""):
    return (
        f'<node text="{text}" resource-id="{rid}" class="{cls}" package="{pkg}" '
        f'content-desc="{desc}" bounds="{bounds}" {extra}/>'
    )


def dump(*nodes: str) -> str:
    return "<?xml version='1.0' ?><hierarchy rotation=\"0\">" + "".join(nodes) + "</hierarchy>"


class RecordingDevice(Device):
    """A Device that records every adb call and answers nothing."""

    def __init__(self):
        super().__init__(serial="FAKE")
        self.calls: list[tuple[str, ...]] = []

    def adb(self, *args, timeout=30, check=True):
        self.calls.append(args)
        return b""

    def screen_state(self):
        return True, False

    def save_failure(self, name):
        return []


class Scrolling(RecordingDevice):
    """A RecordingDevice whose dumps are the given XML texts, in turn."""

    def __init__(self, dumps):
        super().__init__()
        self.dumps = list(dumps)

    def screen_size(self):
        return 1080, 2400

    def dump(self, retries=3):
        return parse_dump(self.dumps.pop(0))

    def taps(self):
        return [c for c in self.calls if "tap" in c]


class FindEntryTest(unittest.TestCase):
    def test_find_entry_matches_url_and_username(self):
        self.assertTrue(applications.find_entry(LIST_XML, "https://192.0.2.10:18443", "bench_phone"))
        self.assertTrue(applications.find_entry(LIST_XML, "https://192.0.2.10:18443/", "bench_phone"))
        self.assertTrue(applications.find_entry(LIST_XML, "http://192.0.2.10:18080", "bench_peer"))
        # Same url, another user; same user, another url
        self.assertFalse(applications.find_entry(LIST_XML, "https://192.0.2.10:18443", "bench_peer"))
        self.assertFalse(applications.find_entry(LIST_XML, "http://192.0.2.10:18080", "bench_phone"))
        # The servers section below the list never counts as an application
        self.assertFalse(applications.find_entry(LIST_XML, "https://192.0.2.20:18443", "bench_phone"))

    def test_icon_image_with_text_is_not_a_row_text(self):
        # A WebView names an <img> without alt after its src: a data: URI
        # icon then reads "svg%3e", as an Image node next to the texts.
        icon = '<node text="svg%3e" resource-id="" class="android.widget.Image" package="ca.erplibre.home" content-desc="" bounds="[60,260][110,300]" />'
        with_icons = LIST_XML.replace(
            '<node text="bench_phone" resource-id="" class="android.widget.TextView"',
            icon + '<node text="bench_phone" resource-id="" class="android.widget.TextView"',
        )
        self.assertIn("svg%3e", with_icons)
        self.assertTrue(applications.find_entry(with_icons, "https://192.0.2.10:18443", "bench_phone"))
        self.assertEqual(applications.entries(parse_dump(with_icons)), applications.entries(parse_dump(LIST_XML)))

    def test_folded_list_holds_no_entry(self):
        folded = dump(node("Afficher (3)", cls="android.widget.Button"), node("https://odoo.example.com"))
        self.assertFalse(applications.find_entry(folded, "https://odoo.example.com", "bench_phone"))

    def test_entries_in_order(self):
        self.assertEqual(
            applications.entries(parse_dump(LIST_XML)),
            [
                ("https://odoo.example.com", "bench_phone"),
                ("https://192.0.2.10:18443", "bench_phone"),
                ("http://192.0.2.10:18080/", "bench_peer"),
            ],
        )

    def test_info_button_is_the_one_of_the_row(self):
        nodes = parse_dump(LIST_XML)
        button = applications.info_button(nodes, "https://192.0.2.10:18443", "bench_phone")
        self.assertIsNotNone(button)
        self.assertEqual(button.bounds, (220, 550, 360, 630))
        self.assertIsNone(applications.info_button(nodes, "https://192.0.2.10:18443", "bench_peer"))

    def test_info_outcome(self):
        def outcome(*extra):
            nodes = parse_dump(dump(node("ℹ", cls="android.widget.Button"), *extra))
            return applications.info_outcome(nodes, nodes[0].index)

        self.assertEqual(outcome(node("Chargement…"))[0], "loading")
        self.assertEqual(outcome(node("Odoo 18"), node("412 modèles"))[0], "ok")
        state, text = outcome(
            node("Connexion http non chiffrée refusée pour http://192.0.2.10:18080."),
            node("📋 Copier", cls="android.widget.Button"),
        )
        self.assertEqual(state, "error")
        self.assertIn("http non chiffrée refusée", text)
        self.assertTrue(applications.http_refused(text))
        self.assertEqual(outcome()[0], "none")

    def test_partial_row_is_skipped_not_paired(self):
        # The first row's URL is above the screen: its lone username must
        # not pair with the next row's URL and shift every pair after it.
        nodes = parse_dump(SCROLLED_XML)
        self.assertEqual(
            applications.entries(nodes),
            [("https://192.0.2.10:18443", "bench_phone"), ("http://192.0.2.50:8069", "own_user")],
        )
        self.assertTrue(applications.find_entry(SCROLLED_XML, "https://192.0.2.10:18443", "bench_phone"))
        self.assertEqual(applications.info_button(nodes, "https://192.0.2.10:18443", "bench_phone").bounds[1], 330)
        # Read across a swipe, the other 192.* application is listed, so its first label is refused
        listed = applications.list_entries(Scrolling([LIST_XML, SCROLLED_XML]))
        self.assertIn(("http://192.0.2.50:8069", "own_user"), listed)
        self.assertNotIn(("bench_phone", "https://192.0.2.10:18443"), listed)
        bench = ("https://192.0.2.10:18443", "mobile_bench", "bench_phone")
        self.assertIn("192", bench_setup.shared_names(*bench, listed))

    def test_row_missing_its_username_and_info_dialog_are_skipped(self):
        def in_list(*rows):
            items = "".join(f'<node class="android.view.View" bounds="[0,0][900,200]">{r}</node>' for r in rows)
            body = (
                '<node resource-id="applications-list" class="android.widget.ListView" bounds="[0,0][900,900]">'
                f"{items}</node>"
            )
            return parse_dump(dump(body))

        url_only = node("https://odoo.example.com")
        whole = node("https://192.0.2.10:18443") + node("bench_phone")
        dialog = node("https://192.0.2.10:18443") + node("Odoo 18") + node("✕", cls="android.widget.Button")
        loading = node("https://192.0.2.10:18443") + node("Chargement…") + node("✕", cls="android.widget.Button")
        nodes = in_list(url_only, whole, dialog, loading)
        self.assertEqual(applications.entries(nodes), [("https://192.0.2.10:18443", "bench_phone")])

    def test_list_entries_reads_down_to_the_end(self):
        end = node(rid="servers-options")
        below = LIST_XML.replace("</hierarchy>", end + "</hierarchy>")
        device = Scrolling([LIST_XML, below])
        self.assertEqual(len(applications.list_entries(device)), 3)
        self.assertEqual(len([c for c in device.calls if "swipe" in c]), 1)
        with self.assertRaises(UiError):
            applications.list_entries(Scrolling([LIST_XML] * 3), max_swipes=2)

    def test_biometric_prompt(self):
        prompt = parse_dump(dump(node(rid="com.android.systemui:id/biometric_icon", pkg="com.android.systemui")))
        self.assertTrue(applications.biometric_prompt(prompt))
        self.assertFalse(applications.biometric_prompt(parse_dump(LIST_XML)))


class OptionsBoxesTest(unittest.TestCase):
    def test_reach_above_swipes_back_up_until_the_node_shows(self):
        target = node("cible", cls="android.widget.Button", bounds="[40,600][400,700]")
        device = Scrolling([dump(node("autre")), dump(node("autre")), dump(target)])
        found = bench_setup.reach_above(
            device, lambda nodes: next((n for n in nodes if n.text == "cible"), None), "cible"
        )
        self.assertEqual(found.bounds, (40, 600, 400, 700))
        swipes = [c for c in device.calls if "swipe" in c]
        self.assertEqual(swipes, [("shell", "input", "swipe", "540", "960", "540", "1440", "400")] * 2)
        with self.assertRaisesRegex(UiError, "pas atteignable"):
            bench_setup.reach_above(Scrolling([dump(node("autre"))] * 3), lambda nodes: None, "cible", max_swipes=2)

    def test_sync_header_matches_title_with_state(self):
        for text in ("Synchronisation Odoo", "☁ Synchronisation Odoo▼", "Synchronisation Odoo il y a 5 min"):
            self.assertRegex(text, bench_setup.SYNC_HEADER_RE)
        self.assertNotRegex("Synchronisation Odoomatic", bench_setup.SYNC_HEADER_RE)

    def test_security_title_matches_in_any_case(self):
        for text in ("Sécurité", "SÉCURITÉ", " Sécurité "):
            self.assertRegex(text, bench_setup.SECURITY_TITLE_RE)
        # the ⓘ beside the title is named « Aide : Sécurité », which is not the title
        self.assertNotRegex("Aide : Sécurité", bench_setup.SECURITY_TITLE_RE)

    def test_allow_http_box_follows_the_security_title(self):
        nodes = parse_dump(
            dump(
                node(cls="android.widget.CheckBox", bounds="[40,100][90,150]"),
                node("SÉCURITÉ"),
                node(cls="android.widget.Button", desc="Aide : Sécurité"),
                node(cls="android.widget.CheckBox", bounds="[40,300][90,350]"),
                node("Serveur de test seulement"),
            )
        )
        self.assertEqual(bench_setup.allow_http_box(nodes).bounds, (40, 300, 90, 350))
        without_title = parse_dump(
            dump(
                node(cls="android.widget.CheckBox", bounds="[40,100][90,150]"),
                node(cls="android.widget.CheckBox", bounds="[40,300][90,350]"),
                node("Serveur de test seulement"),
            )
        )
        self.assertIsNone(bench_setup.allow_http_box(without_title))

    def test_apply_others_box_follows_the_last_card(self):
        apply = f'resource-id="{bench_setup.APPLY_OTHERS_ID}"'
        nodes = parse_dump(
            dump(
                node("État de l'écoute"),
                node(cls="android.widget.CheckBox", bounds="[40,100][90,150]"),
                node("bureau"),
                node("ntfy : aucun"),
                node("maison"),
                node("ntfy : aucun"),
                # the card's own switches (inbox, quiet hours) come before the box and are not it
                node(cls="android.widget.CheckBox", bounds="[40,400][90,450]"),
                node(cls="android.widget.CheckBox", bounds="[40,500][90,550]").replace('resource-id=""', apply),
            )
        )
        self.assertEqual(bench_setup.apply_others_box(nodes).bounds, (40, 500, 90, 550))
        # the box in view without a card above it: the dump does not show where it is
        no_card = parse_dump(dump(node(cls="android.widget.CheckBox").replace('resource-id=""', apply)))
        self.assertIsNone(bench_setup.apply_others_box(no_card))
        # the last card in view, the box still below the screen
        cut = parse_dump(dump(node("maison"), node("ntfy : aucun"), node(cls="android.widget.CheckBox")))
        self.assertIsNone(bench_setup.apply_others_box(cut))

    def test_section_cards_reads_down_to_the_box_after_the_cards(self):
        # « État de l'écoute » heads the section: the read goes on to « Appliquer aussi… »
        apply = node(rid=bench_setup.APPLY_OTHERS_ID, cls="android.widget.CheckBox", bounds="[40,900][90,950]")
        device = Scrolling(
            [
                dump(node("État de l'écoute"), node("bureau"), node("ntfy : https://ntfy.example.com")),
                dump(node("maison"), node("ntfy : aucun"), apply),
            ]
        )
        with mock.patch.object(bench_setup.chat, "open_push_section", return_value=[]):
            seen = bench_setup.section_cards(device)
        self.assertEqual(seen, {"bureau": ["https://ntfy.example.com"], "maison": ["aucun"]})
        self.assertEqual(len([c for c in device.calls if "swipe" in c]), 1)

    def test_card_controls_stay_in_their_card(self):
        nodes = parse_dump(
            dump(
                node("odoo"),
                node("ntfy : aucun"),
                node(bench_setup.PUSH_PASTE, cls="android.widget.Button", bounds="[0,100][100,150]"),
                node("192"),
                node("ntfy : aucun"),
                node(bench_setup.PUSH_PASTE, cls="android.widget.Button", bounds="[0,300][100,350]"),
                node(cls="android.widget.EditText", bounds="[0,400][900,450]"),
                node(bench_setup.PUSH_APPLY, cls="android.widget.Button", bounds="[0,500][100,550]"),
            )
        )
        self.assertEqual(bench_setup.card_control(nodes, "192", "paste").bounds, (0, 300, 100, 350))
        self.assertEqual(bench_setup.card_control(nodes, "192", "field").bounds, (0, 400, 900, 450))
        self.assertEqual(bench_setup.card_control(nodes, "192", "apply").bounds, (0, 500, 100, 550))
        self.assertEqual(bench_setup.card_control(nodes, "odoo", "paste").bounds, (0, 100, 100, 150))
        self.assertIsNone(bench_setup.card_control(nodes, "odoo", "field"))
        self.assertIsNone(bench_setup.card_control(nodes, "atelier", "paste"))

    def test_bench_label(self):
        seen = {"odoo": ["aucun"], "192": ["aucun"]}
        self.assertEqual(bench_setup.bench_label(seen, ["192", "192.0.2.10"]), ("192", False))
        both = {"192 · bench_phone": ["aucun", "https://192.0.2.10:18453"]}
        self.assertEqual(bench_setup.bench_label(both, ["192", "192 · bench_phone"]), (None, True))
        self.assertEqual(bench_setup.bench_label({}, ["192"]), (None, False))

    def test_another_application_card_is_never_chosen(self):
        # Another application on another 192.* server; the bench is not a chat account yet
        bench = ("https://192.0.2.10:18443", "mobile_bench", "bench_phone")
        apps = [("http://192.0.2.50:8069", "own_user"), (bench[0] + "/", bench[2])]
        shared = bench_setup.shared_names(*bench, apps)
        self.assertEqual(shared, {"192"})
        candidates = chat.label_candidates(*bench)
        seen = {"192": ["aucun"]}
        self.assertEqual(bench_setup.bench_label(seen, candidates), ("192", False))  # the unguarded pick
        with self.assertRaisesRegex(UiError, "plusieurs applications partagent le nom du banc"):
            bench_setup.choose_label(seen, candidates, shared)
        # Once the bench is a chat account, both widen to their hosts
        seen = {"192.0.2.50:8069": ["aucun"], "192.0.2.10:18443": ["aucun"]}
        self.assertEqual(bench_setup.choose_label(seen, candidates, shared), "192.0.2.10:18443")

    def test_shared_names(self):
        bench = ("https://192.0.2.10:18443", "mobile_bench", "bench_phone")
        # Alone in the list: nothing is shared
        self.assertEqual(bench_setup.shared_names(*bench, [(bench[0], bench[2])]), set())
        # Another database of the same server and port: only « first · user » is the bench's own
        same_host = [("https://192.0.2.10:18443", "own_user")]
        self.assertEqual(
            bench_setup.shared_names(*bench, same_host),
            {"192", "192.0.2.10:18443", "192.0.2.10:18443/mobile_bench"},
        )
        # The same user over http: the first label and « first · user », not the host
        http = [("http://192.0.2.10:18080", "bench_phone")]
        self.assertEqual(bench_setup.shared_names(*bench, http), {"192", "192 · bench_phone"})
        # Another first label: nothing
        self.assertEqual(bench_setup.shared_names(*bench, [("https://odoo.example.com", "bench_phone")]), set())
        # A url the app cannot parse is its own host
        self.assertEqual(bench_setup.shared_names(*bench, [("192.0.2.77", "own_user")]), {"192"})

    def test_link_ntfy_url(self):
        self.assertEqual(bench_setup.link_ntfy_url(LINK), "https://192.0.2.10:18453")
        with self.assertRaises(ValueError):
            bench_setup.link_ntfy_url("https://ntfy.example.com/setup?url=x")


class CheckboxStateTest(unittest.TestCase):
    """The ticked state of « Appliquer aussi aux comptes sans ntfy » and « Autoriser http »."""

    @staticmethod
    def section(box_attrs: str) -> str:
        return dump(
            node("192.0.2.10:18443"),
            node("ntfy : aucun"),
            node(
                rid=bench_setup.APPLY_OTHERS_ID,
                cls="android.widget.CheckBox",
                bounds="[40,300][90,350]",
                extra=box_attrs,
            ),
        )

    TICKED = 'checkable="true" checked="true"'
    CLEAR = 'checkable="true" checked="false"'
    NO_STATE = 'checkable="false" checked="false"'

    def test_box_checked(self):
        self.assertTrue(bench_setup.box_checked(parse_dump(self.section(self.TICKED))[2]))
        self.assertIs(bench_setup.box_checked(parse_dump(self.section(self.CLEAR))[2]), False)
        self.assertIsNone(bench_setup.box_checked(parse_dump(self.section(self.NO_STATE))[2]))

    def test_ticked_box_is_unticked_and_read_again(self):
        device = Scrolling([self.section(self.TICKED), self.section(self.CLEAR)])
        bench_setup.untick_apply_others(device, "192.0.2.10:18443", ["odoo"])
        self.assertEqual(len(device.taps()), 1)

    def test_read_after_the_tap_falls_back_to_the_dom(self):
        # The first dump came from the DOM (state shown), the one after the tap from uiautomator (no state)
        device = Scrolling([self.section(self.TICKED), self.section(self.NO_STATE)])
        with mock.patch.object(bench_setup.webview, "checkbox_state", return_value=False) as dom:
            bench_setup.untick_apply_others(device, "192.0.2.10:18443", ["odoo"])
        self.assertEqual(len(device.taps()), 1)
        dom.assert_called_once_with(device, bench_setup.APPLY_OTHERS_LABEL)

    def test_box_still_ticked_after_the_tap_fails(self):
        device = Scrolling([self.section(self.TICKED), self.section(self.TICKED)])
        with self.assertRaisesRegex(UiError, "toujours coché"):
            bench_setup.untick_apply_others(device, "192.0.2.10:18443", ["odoo"])

    def test_box_without_state_is_never_tapped(self):
        device = Scrolling([self.section(self.NO_STATE)])
        with self.assertRaisesRegex(UiError, "ne montre pas son état"):
            bench_setup.untick_apply_others(device, "192.0.2.10:18443", ["odoo"])
        self.assertEqual(device.taps(), [])

    def test_clear_box_is_left_alone(self):
        device = Scrolling([self.section(self.CLEAR)])
        bench_setup.untick_apply_others(device, "192.0.2.10:18443", ["odoo"])
        self.assertEqual(device.taps(), [])

    def test_ntfy_check_refuses_before_any_paste(self):
        # Another account has no ntfy and the box exposes no state: nothing past the box is touched
        run = bench_setup.BenchRun.__new__(bench_setup.BenchRun)
        run.ctx = Context("bench_setup", RecordingDevice(), {"_path": "", "UIA_NTFY_LINK": LINK})
        run.d = Scrolling([self.section(self.NO_STATE)])
        seen = {"192.0.2.10:18443": ["aucun"], "odoo": ["aucun"]}
        saved = (bench_setup.BenchRun.find_label, bench_setup.chat.open_push_section)
        bench_setup.BenchRun.find_label = lambda _self: ("192.0.2.10:18443", seen)
        bench_setup.chat.open_push_section = lambda d: None
        try:
            with self.assertRaisesRegex(UiError, "ne montre pas son état"):
                run.check_ntfy()
        finally:
            bench_setup.BenchRun.find_label, bench_setup.chat.open_push_section = saved
        self.assertEqual(run.d.taps(), [])
        self.assertEqual([c for c in run.d.calls if "text" in c], [])

    def test_paste_is_reached_back_up_once_the_box_below_the_cards_is_read(self):
        # « Appliquer aussi… » follows the cards: once it is read, the card is above the screen
        run = bench_setup.BenchRun.__new__(bench_setup.BenchRun)
        run.ctx = Context("bench_setup", RecordingDevice(), {"_path": "", "UIA_NTFY_LINK": LINK})
        paste = node(bench_setup.PUSH_PASTE, cls="android.widget.Button", bounds="[40,600][400,700]")
        run.d = Scrolling(
            [
                self.section(self.CLEAR),
                dump(node(rid=bench_setup.APPLY_OTHERS_ID, cls="android.widget.CheckBox", bounds="[40,300][90,350]")),
                dump(node("192.0.2.10:18443"), node("ntfy : aucun"), paste),
            ]
        )
        seen = {"192.0.2.10:18443": ["aucun"], "odoo": ["aucun"]}
        with (
            mock.patch.object(bench_setup.BenchRun, "find_label", lambda _self: ("192.0.2.10:18443", seen)),
            mock.patch.object(bench_setup.chat, "open_push_section", lambda d: None),
            mock.patch.object(bench_setup.time, "sleep"),
            self.assertRaises(IndexError),  # no dump left after the paste: the field is not looked for here
        ):
            run.check_ntfy()
        swipes = [c for c in run.d.calls if "swipe" in c]
        self.assertEqual(swipes, [("shell", "input", "swipe", "540", "960", "540", "1440", "400")])
        self.assertEqual(len(run.d.taps()), 1)  # the paste button, the box being clear already


class ScenarioTest(unittest.TestCase):
    def test_skips_without_bench_flag(self):
        device = RecordingDevice()
        config = {
            "_path": "",
            "UIA_CHAT_SERVER": "https://odoo.example.com",
            "UIA_CHAT_DB": "base_de_test",
            "UIA_SELF_LOGIN": "utilisateur",
            "UIA_SELF_PASSWORD": "invented",
            "UIA_NTFY_LINK": LINK,
        }
        ctx = Context("bench_setup", device, config)
        bench_setup.run(ctx)
        self.assertEqual(len(ctx.results), len(bench_setup.CHECKS))
        self.assertEqual([r.status for r in ctx.results], [SKIP] * len(ctx.results))
        self.assertIn("seul le banc lance bench_setup", ctx.results[0].detail)
        self.assertEqual(device.calls, [])  # nothing touched the phone

    def bench_run(self, outcomes):
        """Runs the scenario with each check replaced by outcomes[name] (None passes); returns the calls."""
        config = {
            "_path": "",
            "UIA_BENCH_SETUP": "1",
            "UIA_CHAT_SERVER": "https://192.0.2.10:18443",
            "UIA_CHAT_DB": "mobile_bench",
            "UIA_SELF_LOGIN": "bench_phone",
        }
        called = []
        methods = dict(
            zip(bench_setup.CHECKS, ("check_application", "check_http", "check_reachable", "check_ntfy"), strict=True)
        )
        saved = {m: getattr(bench_setup.BenchRun, m) for m in methods.values()}

        def make(name):
            def step(_self):
                called.append(name)
                if outcomes.get(name) is not None:
                    raise outcomes[name]

            return step

        try:
            for name, method in methods.items():
                setattr(bench_setup.BenchRun, method, make(name))
            ctx = Context("bench_setup", RecordingDevice(), config)
            bench_setup.run(ctx)
        finally:
            for method, fn in saved.items():
                setattr(bench_setup.BenchRun, method, fn)
        return called, {r.name: r.status for r in ctx.results}

    def test_ntfy_link_waits_for_a_reachable_server(self):
        https = ScenarioSkipped("serveur https")
        called, status = self.bench_run({"option_http": https, "serveur_joignable": UiError("CA absente")})
        self.assertNotIn("lien_ntfy", called)
        self.assertEqual(status["serveur_joignable"], FAIL)
        self.assertEqual(status["lien_ntfy"], SKIP)
        called, status = self.bench_run({"option_http": UiError("http refusé")})
        self.assertEqual(called, ["application_du_banc", "option_http"])
        called, status = self.bench_run({"option_http": https})
        self.assertEqual(called, list(bench_setup.CHECKS))
        self.assertEqual(status["lien_ntfy"], PASS)

    def test_never_targets_edit_or_delete(self):
        forbidden = (
            "/applications/edit",
            "app-list__item__edit",
            "app-list__item__delete",
            "app-list__item__open",
            "editApp",
            "deleteApp",
            "Supprimer",
            "Retirer ntfy",
            "pm clear",
            "uninstall",
        )
        for path in (ROOT / "scenarios" / "bench_setup.py", ROOT / "uia" / "applications.py"):
            source = path.read_text(encoding="utf-8")
            for word in forbidden:
                self.assertNotIn(word, source, f"{path.name} names {word!r}")

    def test_registered_in_scenarios(self):
        self.assertIs(SCENARIOS["bench_setup"], bench_setup)
        self.assertEqual(bench_setup.NAME, "bench_setup")
        for key in ("UIA_BENCH_SETUP", "UIA_NTFY_LINK"):
            self.assertIn(key, KNOWN_KEYS)
        out = subprocess.run(
            [sys.executable, str(ROOT / "run.py"), "--list"], capture_output=True, text=True, timeout=60
        )
        self.assertEqual(out.returncode, 0, out.stderr)
        self.assertIn("bench_setup", [line.split()[0] for line in out.stdout.splitlines() if line[:1].strip()])

    def test_add_application_method(self):
        ctx = Context("bench_setup", RecordingDevice(), {"_path": ""})
        with self.assertRaises(ValueError):
            applications.add_application(ctx, method="pairing")


if __name__ == "__main__":
    unittest.main()
