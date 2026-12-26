"""Offline tests of the helpers: no phone, no adb.

The XML fixtures are invented screens shaped like the app's dumps; their
servers use example.com only.
"""

from __future__ import annotations

import os
import shlex
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
# The messages these tests read are the French ones, whatever UIA_LANG the shell exports.
os.environ["UIA_LANG"] = "fr"

from scenarios import SCENARIOS  # noqa: E402
from scenarios.migration_history import SYNC_FIRST, SYNC_LAST, source_migrations  # noqa: E402
from uia import app  # noqa: E402
from uia.config import load_config, parse_env_file  # noqa: E402
from uia.device import Device  # noqa: E402
from uia.errors import UiError, UiTimeout  # noqa: E402
from uia.nodes import find_all, parse_bounds, parse_dump  # noqa: E402
from uia.textinput import UnsupportedText, escape_input_text  # noqa: E402

FIXTURES = Path(__file__).resolve().parent / "fixtures"


def fixture(name: str) -> str:
    return (FIXTURES / name).read_text(encoding="utf-8")


class BoundsTest(unittest.TestCase):
    def test_parse(self):
        self.assertEqual(parse_bounds("[0,98][140,185]"), (0, 98, 140, 185))

    def test_negative_and_spaces(self):
        self.assertEqual(parse_bounds(" [-5,0][10,20] "), (-5, 0, 10, 20))

    def test_invalid(self):
        for value in ("", "[0,0]", "0,0,1,1", "[a,0][1,1]"):
            with self.assertRaises(ValueError, msg=value):
                parse_bounds(value)


class ParseDumpTest(unittest.TestCase):
    def setUp(self):
        self.nodes = parse_dump(fixture("note_screen.xml"))

    def test_document_order_and_depth(self):
        self.assertEqual([n.index for n in self.nodes], list(range(len(self.nodes))))
        self.assertEqual(len(self.nodes), 11)
        self.assertEqual(self.nodes[0].depth, 0)
        self.assertEqual(self.nodes[1].resource_id, "note-component")
        self.assertEqual(self.nodes[1].depth, 1)
        self.assertEqual(self.nodes[2].depth, 2)

    def test_attributes(self):
        title = find_all(self.nodes, resource_id="note__title")[0]
        self.assertEqual(title.text, "Liste de courses")
        self.assertTrue(title.clickable)
        self.assertTrue(title.enabled)
        self.assertEqual(title.class_name, "android.widget.EditText")
        self.assertEqual(title.bounds, (50, 600, 950, 680))

    def test_center(self):
        title = find_all(self.nodes, resource_id="note__title")[0]
        self.assertEqual(title.center, (500, 640))
        self.assertEqual(self.nodes[2].center, (70, 150))

    def test_leading_noise_and_bytes(self):
        raw = "UI hierchary dumped to: /sdcard/x.xml\n" + fixture("note_screen.xml")
        self.assertEqual(len(parse_dump(raw.encode("utf-8"))), 11)

    def test_no_xml(self):
        with self.assertRaises(ValueError):
            parse_dump("ERROR: could not get idle state.")


class FindTest(unittest.TestCase):
    def setUp(self):
        self.nodes = parse_dump(fixture("note_screen.xml"))

    def test_text_exact_returns_all_in_order(self):
        found = find_all(self.nodes, text="Liste de courses")
        self.assertEqual([n.class_name.rsplit(".", 1)[-1] for n in found], ["TextView", "EditText"])
        self.assertEqual(find_all(self.nodes, text="Liste"), [])

    def test_desc(self):
        found = find_all(self.nodes, desc="Retour à la liste des notes")
        self.assertEqual(len(found), 1)

    def test_contains_looks_in_text_and_desc(self):
        self.assertEqual(len(find_all(self.nodes, contains="example.com")), 2)
        self.assertEqual(len(find_all(self.nodes, contains="courses")), 2)

    def test_regex(self):
        found = find_all(self.nodes, regex=r"^Synchronisé — ")
        self.assertEqual(len(found), 1)
        self.assertEqual(find_all(self.nodes, regex=app.HOME_NOTES_CARD), [])

    def test_resource_id_short_and_class_short(self):
        self.assertEqual(len(find_all(self.nodes, resource_id="note__control__sync")), 1)
        self.assertEqual(len(find_all(self.nodes, class_name="Button")), 4)
        self.assertEqual(len(find_all(self.nodes, class_name="Button", text="⋮")), 1)

    def test_no_criterion(self):
        with self.assertRaises(TypeError):
            find_all(self.nodes)


class EscapeTest(unittest.TestCase):
    def roundtrip(self, text: str) -> str:
        """What the phone's sh hands to ``input text``, which reads %s as a space."""
        (word,) = shlex.split(escape_input_text(text))
        return word.replace("%s", " ")

    def test_space(self):
        self.assertEqual(escape_input_text("a b"), "a%sb")
        self.assertEqual(self.roundtrip("uia note 1"), "uia note 1")

    def test_specials_survive_the_shell(self):
        for text in ("it's", 'say "hi"', "a&b;c|d", "$HOME `x` (y) <z> *", "back\\slash", "50% off"):
            self.assertEqual(self.roundtrip(text), text, text)

    def test_refuses_accents_and_control(self):
        for text in ("tâche", "café", "emoji 🙂", "tab\there", "line\nbreak"):
            with self.assertRaises(UnsupportedText, msg=text):
                escape_input_text(text)

    def test_refuses_literal_percent_s_and_empty(self):
        for text in ("100%sure", ""):
            with self.assertRaises(UnsupportedText):
                escape_input_text(text)


class ConfigTest(unittest.TestCase):
    def test_parse(self):
        values = parse_env_file(
            "# comment\n\nUIA_SYNC_SERVER=https://erp.example.com\n"
            "export UIA_SYNC_PROJECT='Projet test'\nUIA_SERIAL = \"ABC123\"\n"
        )
        self.assertEqual(
            values,
            {"UIA_SYNC_SERVER": "https://erp.example.com", "UIA_SYNC_PROJECT": "Projet test", "UIA_SERIAL": "ABC123"},
        )

    def test_bad_line(self):
        with self.assertRaisesRegex(ValueError, "2"):
            parse_env_file("A=1\nnot a pair\n")

    def test_environment_wins(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "uia.env"
            path.write_text("UIA_SYNC_SERVER=https://erp.example.com\nUIA_SYNC_PROJECT=P\n", encoding="utf-8")
            config = load_config(path, {"UIA_SYNC_SERVER": "https://other.example.com", "HOME": "/x"})
        self.assertEqual(config["UIA_SYNC_SERVER"], "https://other.example.com")
        self.assertEqual(config["UIA_SYNC_PROJECT"], "P")
        self.assertNotIn("HOME", config)
        self.assertEqual(config["_path"], str(path))

    def test_missing_file(self):
        config = load_config(Path("/nonexistent/uia.env"), {})
        self.assertEqual(config, {"_path": ""})


class PanelTest(unittest.TestCase):
    def setUp(self):
        self.servers = app.panel_servers(parse_dump(fixture("sync_panel.xml")))

    def test_servers_and_selection(self):
        self.assertEqual([s.label for s in self.servers], ["https://erp.example.com", "https://other.example.com"])
        self.assertEqual([s.selected for s in self.servers], [True, False])

    def test_kinds_and_links(self):
        first = self.servers[0]
        self.assertEqual(len(first.kind_boxes), 3)
        self.assertIn(app.PANEL_TASK_PROJECT, first.texts)
        self.assertEqual(app.linked_ids(first), [42])
        self.assertFalse(first.kind_boxes[2].enabled)
        self.assertEqual(first.project_select.text, app.PANEL_NO_PROJECT)
        self.assertEqual(self.servers[1].kind_boxes, [])

    def test_kind_texts_stop_at_the_activities(self):
        first = self.servers[0]
        self.assertEqual(first.kind_texts["task"], [app.PANEL_TASK_PROJECT, app.PANEL_NO_PROJECT])
        self.assertEqual(first.kind_texts["lead"], [])
        self.assertEqual(first.kind_texts["invoice"], ["Lié à #42"])
        self.assertEqual(self.servers[1].kind_texts, {})

    def test_find_server(self):
        self.assertIs(app.find_server(self.servers, "https://other.example.com/"), self.servers[1])
        with self.assertRaises(AssertionError):
            app.find_server(self.servers, "https://missing.example.com")

    def test_closed_panel(self):
        with self.assertRaises(AssertionError):
            app.panel_servers(parse_dump(fixture("note_screen.xml")))

    def test_sync_status_from_breadcrumb(self):
        nodes = parse_dump(fixture("note_screen.xml"))
        self.assertEqual(app.sync_status(None, nodes), ("synced", "Synchronisé — https://erp.example.com"))


class HistoryTest(unittest.TestCase):
    TEXT = (
        "1. v0 → v2026010101\n   Table alpha\n   Le 01/02/2026 10:00\n   Durée : 5 ms\n\n"
        "2. v2026010101 → v2026010102\n   Le 01/02/2026 10:00\n   Durée : 3 ms\n   alpha : 2/2 migrée(s)\n\n"
        "3. v2026010102 → v2026010201\n   Colonne beta : une ligne\n   Le 01/02/2026 10:00\n   Durée : 1 ms"
    )

    def test_entries(self):
        entries = app.history_entries(self.TEXT)
        self.assertEqual(
            [(e.from_version, e.version) for e in entries],
            [(0, 2026010101), (2026010101, 2026010102), (2026010102, 2026010201)],
        )
        self.assertEqual([e.description for e in entries], ["Table alpha", "", "Colonne beta : une ligne"])


class SourceMigrationsTest(unittest.TestCase):
    def test_reads_snippet(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "index.ts"
            path.write_text(
                '{\n\tversion: 2026010101,\n\tdescription: "Table alpha : une ligne",\n\trun: a,\n},\n'
                '{ version: 2026010102, description: "Dit \\"bonjour\\"", run: b },\n',
                encoding="utf-8",
            )
            self.assertEqual(
                source_migrations(path), {2026010101: "Table alpha : une ligne", 2026010102: 'Dit "bonjour"'}
            )

    def test_real_source_holds_the_sync_range(self):
        versions = source_migrations()
        self.assertIn(SYNC_FIRST, versions)
        self.assertIn(SYNC_LAST, versions)


class FakeDevice(Device):
    """A Device whose adb returns a fixture dump and records the commands."""

    def __init__(self, screens: list[str]):
        super().__init__(serial="FAKE")
        self.screens = screens
        self.calls: list[tuple[str, ...]] = []

    def adb(self, *args, timeout=30, check=True):
        self.calls.append(args)
        if args[:3] == ("shell", "uiautomator", "dump"):
            return b"UI hierchary dumped to: /sdcard/uia_dump.xml\n"
        if args[:2] == ("exec-out", "cat"):
            screen = self.screens.pop(0) if len(self.screens) > 1 else self.screens[0]
            return screen.encode("utf-8")
        return b""


class DeviceTest(unittest.TestCase):
    def test_wait_for_finds_on_a_later_dump(self):
        d = FakeDevice([fixture("note_screen.xml"), fixture("sync_panel.xml")])
        node = d.wait_for(timeout=5, resource_id=app.PANEL_TITLE_ID)
        self.assertEqual(node.text, "Synchroniser avec :")
        self.assertIn("Synchroniser avec", d.last_xml)

    def test_wait_for_times_out(self):
        d = FakeDevice([fixture("note_screen.xml")])
        with self.assertRaises(UiTimeout):
            d.wait_for(timeout=0, text="absent")

    def test_tap_and_type(self):
        d = FakeDevice([fixture("note_screen.xml")])
        d.tap(d.require(resource_id="note__title"))
        d.type_text("uia 1")
        self.assertIn(("shell", "input", "tap", "500", "640"), d.calls)
        self.assertIn(("shell", "input", "text", "uia%s1"), d.calls)

    def test_tap_in_view_hold_ms_long_presses(self):
        d = FakeDevice([fixture("note_screen.xml")])
        d._screen_size = (1080, 2400)
        app.tap_in_view(d, hold_ms=1600, resource_id="note__title")
        self.assertIn(("shell", "input", "swipe", "500", "640", "500", "640", "1600"), d.calls)
        self.assertFalse([c for c in d.calls if c[:3] == ("shell", "input", "tap")])

    def test_serial_and_tcp(self):
        self.assertFalse(FakeDevice([""]).is_tcp)
        tcp = FakeDevice([""])
        tcp.serial = "phone.example.com:5555"
        self.assertTrue(tcp.is_tcp)


class KindUnusableTest(unittest.TestCase):
    """A reason under one kind box concerns that kind only; tick_only_task stops on the Task's."""

    NO_ACCESS, MISSING = app.PANEL_UNUSABLE[1], app.PANEL_UNUSABLE[0]

    def taps(self, d: FakeDevice) -> list[tuple[str, ...]]:
        return [c for c in d.calls if c[:3] == ("shell", "input", "tap")]

    def test_reason_belongs_to_its_kind(self):
        server = app.panel_servers(parse_dump(fixture("sync_panel_lead_no_access.xml")))[0]
        self.assertIsNone(app.kind_unusable(server, "task"))
        self.assertEqual(app.kind_unusable(server, "lead"), self.NO_ACCESS)
        self.assertEqual(app.kind_unusable(server, "invoice"), self.MISSING)

    def test_unusable_lead_leaves_the_task_tickable(self):
        d = FakeDevice([fixture("sync_panel_lead_no_access.xml")])
        server = app.tick_only_task(d, "https://erp.example.com")
        self.assertEqual(server.project_select.text, app.PANEL_NO_PROJECT)
        self.assertEqual(self.taps(d), [])

    def test_unusable_task_raises(self):
        d = FakeDevice([fixture("sync_panel_task_no_access.xml")])
        with self.assertRaisesRegex(UiError, "cible inutilisable"):
            app.tick_only_task(d, "https://erp.example.com")
        self.assertEqual(self.taps(d), [])

    def test_bench_shape(self):
        """A device dump: two servers, the second selected, its opportunity refused."""
        nodes = parse_dump(fixture("sync_panel_kind_no_access.xml"))
        servers = app.panel_servers(nodes)
        self.assertEqual([s.selected for s in servers], [False, True])
        target = servers[1]
        self.assertEqual(len(target.kind_boxes), 3)
        self.assertIsNone(app.kind_unusable(target, "task"))
        self.assertEqual(app.kind_unusable(target, "lead"), self.NO_ACCESS)
        self.assertIsNone(app.kind_unusable(target, "invoice"))
        d = FakeDevice([fixture("sync_panel_kind_no_access.xml")])
        self.assertEqual(app.tick_only_task(d, "https://erp.example.com:8443").label, target.label)
        self.assertEqual(self.taps(d), [])


class ScenarioRegistryTest(unittest.TestCase):
    def test_modules_expose_the_runner_interface(self):
        self.assertEqual(
            list(SCENARIOS),
            [
                "bench_setup",
                "migration_history",
                "create_and_sync",
                "pull_visible",
                "sync_stars",
                "chat_push",
                "nfc_ui",
                "nfc_transfer_ui",
                "maps",
                "nfc_card",
                "nfc_read_actions",
                "qr_generate",
                "note_share",
                "options",
                "data_map",
                "resources",
                "hardware",
                "speaker_test",
                "screen_test",
                "charger_test",
                "hardware_report",
                "keep_awake",
                "home_custom",
                "media_library",
                "media_player",
                "media_nfc",
                "security",
                "graphic",
            ],
        )
        for name, module in SCENARIOS.items():
            self.assertEqual(module.NAME, name)
            self.assertTrue(module.TITLE)
            self.assertTrue(callable(module.run))
            self.assertTrue(module.__doc__)


if __name__ == "__main__":
    unittest.main()
