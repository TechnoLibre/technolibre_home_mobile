"""Offline tests of the hardware scenario's readers: no phone, no adb."""

from __future__ import annotations

import os
import re
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(Path(__file__).resolve().parent))
os.environ["UIA_LANG"] = "fr"

from test_bench_setup import dump, node  # noqa: E402

from scenarios import DEFAULT, SCENARIOS  # noqa: E402
from scenarios import hardware  # noqa: E402
from uia.errors import UiError  # noqa: E402
from uia.nodes import parse_dump  # noqa: E402

DEPTH = "Capteur de profondeur (ToF / lidar)"
NO_DEPTH = "Aucun capteur de profondeur (lidar, ToF) n'est ouvert aux applis sur ce téléphone."
FR = (Path(__file__).resolve().parents[2] / "src/i18n/fr.ts").read_text(encoding="utf-8")
#: A Resources page with the sections of the device sheet open and its four cards answered.
SHEET = (
    "Système",
    "Puce",
    "Système",
    "Puce et mémoire",
    "Puce",
    "Puce",
    "d'après Android",
    "Snapdragon 000",
    "Mémoire vive",
    "Installée",
    "≈ 4 Go",
    "Stockage",
    "Énergie",
    "Batterie et charge",
    "En direct",
    "Niveau",
    "80 %",
    "Batterie",
    "Technologie",
    "Li-ion",
    "Matériel",
    "Écran",
    "Caractéristiques",
    "Résolution",
    "1000 × 2000 px",
    "Son et micros",
)


def fr_value(key: str) -> str:
    """The French text of key in src/i18n/fr.ts; fails the test when the key is absent."""
    m = re.search(rf'^\s*"{re.escape(key)}": "((?:[^"\\]|\\.)*)",?$', FR, re.MULTILINE)
    if m is None:
        raise AssertionError(f"{key} absent from fr.ts")
    return m.group(1)


def page(*texts: str):
    return parse_dump(dump(*(node(text=t) for t in texts)))


class CameraIdsTest(unittest.TestCase):
    def test_ids_in_dump_order(self):
        nodes = page("Caméra 0 · arrière", "Résolution", "Caméra 1 · avant")
        self.assertEqual(hardware.camera_ids(nodes), ["0", "1"])

    def test_no_camera(self):
        self.assertEqual(hardware.camera_ids(page("Caméras et lampe")), [])

    def test_title_needs_the_separator(self):
        self.assertEqual(hardware.camera_ids(page("Caméras", "Caméra 2")), [])


class DepthReportedTest(unittest.TestCase):
    def test_depth_sensor_row(self):
        self.assertTrue(hardware.depth_reported(page("Caméra 3 · arrière", DEPTH, "Oui")))

    def test_no_depth_line(self):
        self.assertFalse(hardware.depth_reported(page("Caméra 0 · arrière", NO_DEPTH)))

    def test_neither_raises(self):
        with self.assertRaises(UiError):
            hardware.depth_reported(page("Caméra 0 · arrière", "Résolution"))


class TorchStateTest(unittest.TestCase):
    def test_each_state(self):
        expected = {
            "Allumée": "on",
            "Éteinte": "off",
            "Indisponible : une caméra utilise le flash": "unavailable",
            "Pas de lampe sur ce téléphone": "none",
        }
        self.assertEqual(hardware.TORCH_STATES, expected)
        for text, state in expected.items():
            self.assertEqual(hardware.torch_state(page("Lampe", text)), state, msg=text)

    def test_no_state_raises(self):
        with self.assertRaises(UiError):
            hardware.torch_state(page("Lampe"))


class CardStatesTest(unittest.TestCase):
    def test_all_read(self):
        self.assertEqual(
            hardware.card_states(page(*SHEET)),
            {"puce": "read", "memoire": "read", "batterie": "read", "ecran": "read"},
        )

    def test_reading_and_unavailable(self):
        texts = list(SHEET)
        texts[texts.index("Installée")] = "…"
        texts[texts.index("Technologie")] = "Non disponible"
        states = hardware.card_states(page(*texts))
        self.assertEqual(states["memoire"], "reading")
        self.assertEqual(states["batterie"], "unavailable")
        self.assertEqual(states["puce"], "read")

    def test_titles_above_the_section_are_not_cards(self):
        texts = list(SHEET)
        at = texts.index("Puce et mémoire")
        del texts[at + 1 : at + 5]
        states = hardware.card_states(page(*texts))
        self.assertEqual(states["puce"], "absent")
        self.assertEqual(states["memoire"], "read")

    def test_out_of_order_card_is_absent(self):
        texts = list(SHEET)
        at = texts.index("Caractéristiques")
        display = texts[at : at + 3]
        del texts[at : at + 3]
        at = texts.index("Puce et mémoire") + 1
        texts[at:at] = display
        states = hardware.card_states(page(*texts))
        self.assertEqual(states["ecran"], "absent")
        self.assertEqual(states["batterie"], "read")

    def test_unexpected_line(self):
        texts = list(SHEET)
        texts[texts.index("Résolution")] = "Densité"
        self.assertEqual(hardware.card_states(page(*texts))["ecran"], "unexpected")

    def test_no_section_title(self):
        states = hardware.card_states(page("Puce", "Puce", "Mémoire vive", "Installée"))
        self.assertEqual(set(states.values()), {"absent"})

    def test_titles_and_labels_are_the_app_texts(self):
        keys = (
            ("resources.hw.chip", "resources.hw.chip.name"),
            ("resources.hw.memory", "resources.hw.memory.installed"),
            ("resources.hw.battery_hw", "resources.hw.battery_hw.technology"),
            ("resources.hw.display", "resources.hw.display.resolution"),
        )
        for (_, title, first), (title_key, first_key) in zip(hardware.CARDS, keys):
            self.assertEqual(title, fr_value(title_key))
            self.assertEqual(first, fr_value(first_key))
        self.assertEqual(hardware.UNAVAILABLE, fr_value("resources.unavailable"))
        self.assertEqual(hardware.CHIP_SECTION, fr_value("resources.section.chip"))
        self.assertEqual(hardware.CAMERAS_TITLE, fr_value("resources.hw.cameras"))

    def test_sheet_sections_are_unfolded_by_a_text_only_they_show(self):
        markers = dict(hardware.SHEET_SECTIONS)
        self.assertEqual(list(markers), ["chip", "battery", "display"])
        self.assertEqual(markers["chip"], fr_value("resources.hw.memory"))
        self.assertEqual(markers["battery"], fr_value("resources.hw.battery_hw.technology"))
        self.assertEqual(markers["display"], fr_value("resources.hw.display"))


class ScreenReadingTest(unittest.TestCase):
    CARD = (
        "Écran",
        "Réglages",
        "Luminosité",
        "40 %",
        "Niveau 102 sur 255, l'échelle des réglages d'Android.",
        "Luminosité automatique",
        "Lumière ambiante",
        "en direct, selon le capteur de lumière",
        "320 lx",
        "Mise en veille",
        "après 30 s",
        "Taille du texte",
        "115 %",
        "Caractéristiques",
    )

    def test_card_read(self):
        nodes = page(*self.CARD)
        self.assertTrue(hardware.screen_answered(nodes))
        self.assertEqual(
            hardware.screen_reading(nodes),
            {"brightness": "40 %", "timeout": "après 30 s", "light": "320 lx", "write": "yes"},
        )

    def test_without_access_or_sensor(self):
        texts = list(self.CARD)
        texts[texts.index("320 lx")] = "Aucun capteur de lumière"
        texts.insert(texts.index("Lumière ambiante"), hardware.ALLOW_WRITE)
        seen = hardware.screen_reading(page(*texts))
        self.assertEqual(seen["write"], "no")
        self.assertEqual(seen["light"], "Aucun capteur de lumière")

    def test_unread_brightness_and_waiting_timeout(self):
        texts = [t for t in self.CARD if t not in ("40 %", "Luminosité automatique")]
        texts[texts.index("après 30 s")] = "…"
        nodes = page(*texts)
        self.assertFalse(hardware.screen_answered(nodes))
        self.assertIsNone(hardware.screen_reading(nodes)["brightness"])

    def test_timeout_values(self):
        for value in ("après 15 s", "après 1.5 min", "après 2 h", "Jamais", "Non disponible"):
            self.assertTrue(hardware.screen_answered(page("Réglages", "Mise en veille", value)), msg=value)
        self.assertFalse(hardware.screen_answered(page("Réglages", "Mise en veille", "30 s")))

    def test_card_missing_raises(self):
        with self.assertRaises(UiError):
            hardware.screen_reading(page("Caractéristiques", "Résolution"))
        with self.assertRaises(UiError):
            hardware.screen_reading(page("Réglages", "Luminosité"))

    def test_texts_are_the_app_texts(self):
        self.assertEqual(hardware.SCREEN_TITLE, fr_value("resources.screen.settings"))
        self.assertEqual(hardware.BRIGHTNESS_LABEL, fr_value("resources.screen.brightness"))
        self.assertEqual(hardware.TIMEOUT_LABEL, fr_value("resources.screen.timeout"))
        self.assertEqual(hardware.LIGHT_LABEL, fr_value("resources.screen.light"))
        self.assertEqual(hardware.ALLOW_WRITE, fr_value("resources.screen.allow"))
        for unit in ("s", "min", "h"):
            self.assertRegex(fr_value(f"resources.screen.timeout.{unit}").format(n="5"), hardware.TIMEOUT_RE)
        self.assertRegex(fr_value("resources.screen.timeout.never"), hardware.TIMEOUT_RE)
        self.assertRegex(fr_value("resources.screen.light_value").format(n="3.5"), hardware.LIGHT_RE)
        self.assertRegex(fr_value("resources.screen.light_waiting"), hardware.LIGHT_RE)
        self.assertRegex(fr_value("resources.screen.light_none"), hardware.LIGHT_RE)


class SoundReadingTest(unittest.TestCase):
    CARD = (
        "Son et micros",
        "Réglages du son",
        "Mode de sonnerie",
        "Vibreur",
        "Ne pas déranger",
        "Prioritaires seulement",
        "Volumes",
        "Musique et médias",
        "7 / 15",
        "Sonnerie",
        "0 / 7",
        "Coupe le micro pour tout le téléphone, appels compris, jusqu'à ce que la case soit décochée.",
        "Audio",
    )

    def nodes(self, texts, checked: bool | None = False):
        """The card's dump, with the microphone checkbox (checked or not) before its label; none when None."""
        at = texts.index("Coupe le micro pour tout le téléphone, appels compris, jusqu'à ce que la case soit décochée.")
        parts = [node(text=t) for t in texts[:at]]
        if checked is not None:
            state = "true" if checked else "false"
            parts.append(node(cls="android.widget.CheckBox", extra=f'checkable="true" checked="{state}"'))
        parts.append(node(text=hardware.MIC_LABEL))
        parts.extend(node(text=t) for t in texts[at:])
        return parse_dump(dump(*parts))

    def test_card_read(self):
        nodes = self.nodes(self.CARD)
        self.assertTrue(hardware.sound_answered(nodes))
        self.assertEqual(
            hardware.sound_reading(nodes),
            {"dnd": "Prioritaires seulement", "ringer": "Vibreur", "music": "7 / 15", "mic": "live"},
        )

    def test_muted_microphone(self):
        seen = hardware.sound_reading(self.nodes(self.CARD, checked=True))
        self.assertEqual(seen["mic"], "muted")
        self.assertEqual(seen["music"], "7 / 15")

    def test_unread_controls_read_none(self):
        # An unread ringer mode and music volume each read as a row « Non disponible »
        texts = ["Non disponible" if t in ("Vibreur", "7 / 15") else t for t in self.CARD]
        texts[texts.index("Prioritaires seulement")] = "Non disponible"
        nodes = self.nodes(texts, checked=None)
        self.assertTrue(hardware.sound_answered(nodes))
        self.assertEqual(
            hardware.sound_reading(nodes),
            {"dnd": "Non disponible", "ringer": None, "music": None, "mic": None},
        )

    def test_waiting_card_is_not_answered(self):
        self.assertFalse(hardware.sound_answered(page("Réglages du son", "Ne pas déranger", "…")))
        self.assertFalse(hardware.sound_answered(page("Ne pas déranger", "Désactivé")))
        for value in ("Désactivé", "Prioritaires seulement", "Alarmes seulement", "Silence total"):
            self.assertTrue(hardware.sound_answered(page("Réglages du son", "Ne pas déranger", value)), msg=value)

    def test_card_missing_raises(self):
        with self.assertRaises(UiError):
            hardware.sound_reading(page("Audio", "Haut-parleur"))
        with self.assertRaises(UiError):
            hardware.sound_reading(page("Réglages du son"))

    def test_texts_are_the_app_texts(self):
        self.assertEqual(hardware.SOUND_TITLE, fr_value("resources.sound.settings"))
        self.assertEqual(hardware.DND_LABEL, fr_value("resources.sound.dnd"))
        self.assertEqual(hardware.MUSIC_LABEL, fr_value("resources.sound.stream.music"))
        self.assertEqual(hardware.MIC_LABEL, fr_value("resources.sound.mic"))
        self.assertEqual(
            hardware.RINGER_MODES,
            tuple(fr_value(f"resources.sound.ringer.{m}") for m in ("normal", "vibrate", "silent")),
        )
        for f in ("all", "priority", "alarms", "none"):
            self.assertRegex(fr_value(f"resources.sound.dnd.{f}"), hardware.DND_RE)
        self.assertRegex(fr_value("resources.unavailable"), hardware.DND_RE)
        self.assertRegex("7 / 15", hardware.VOLUME_RE)
        self.assertNotRegex("7 / 15 · " + fr_value("resources.sound.muted"), hardware.VOLUME_RE)


class MicsReadingTest(unittest.TestCase):
    def test_cards_read(self):
        nodes = page(
            "Audio",
            "Micros (3)",
            "Le nombre de micros varie d'un téléphone à l'autre.",
            "Micro 1 · bas du téléphone",
            "Nom",
            "built-in mic",
            "Tester",
            "Micro 2 · dos du téléphone",
            "Tester",
        )
        self.assertTrue(hardware.mics_answered(nodes))
        self.assertEqual(
            hardware.mics_reading(nodes), {"count": 3, "places": ["bas du téléphone", "dos du téléphone"]}
        )

    def test_waiting_card_is_not_answered(self):
        self.assertFalse(hardware.mics_answered(page("Réglages du son", "Micros", "…")))
        self.assertFalse(hardware.mics_answered(page("Son et micros")))

    def test_unavailable_list_answers_then_fails(self):
        nodes = page("Micros", "Non disponible")
        self.assertTrue(hardware.mics_answered(nodes))
        with self.assertRaises(UiError):
            hardware.mics_reading(nodes)
        with self.assertRaises(UiError):
            hardware.mics_reading(page("Audio"))

    def test_texts_are_the_app_texts(self):
        self.assertEqual(hardware.MICS_TITLE, fr_value("resources.mic.heading"))
        self.assertRegex(fr_value("resources.mic.heading_count").format(n=2), hardware.MICS_HEADING_RE)
        place = fr_value("resources.mic.place.bottom")
        title = fr_value("resources.mic.title").format(n=1, place=place)
        self.assertEqual(hardware.MIC_TITLE_RE.match(title).group(2), place)


class ButtonsReadingTest(unittest.TestCase):
    def test_card_and_tiles_read(self):
        nodes = page(
            "Boutons du téléphone",
            "Touches détectées",
            "Volume +, Volume −, Marche",
            "Non détectées",
            "Appareil photo",
            "Test des boutons",
            "Volume +",
            "pas encore appuyé",
            "Marche",
            "pas encore appuyé",
            "Retour",
            "appuyé ✓ · 1 fois",
        )
        self.assertTrue(hardware.buttons_answered(nodes))
        self.assertEqual(hardware.buttons_keys(nodes), "Volume +, Volume −, Marche")
        # A tile already pressed is not an idle one
        self.assertEqual(hardware.button_tiles(nodes), ["Volume +", "Marche"])

    def test_waiting_card_is_not_answered(self):
        self.assertFalse(hardware.buttons_answered(page("Boutons du téléphone", "…")))
        self.assertFalse(hardware.buttons_answered(page("Boutons du téléphone", "Touches détectées", "…")))
        self.assertFalse(hardware.buttons_answered(page("Boutons et vibreur")))

    def test_unavailable_card_answers_then_fails(self):
        nodes = page("Boutons du téléphone", "Non disponible")
        self.assertTrue(hardware.buttons_answered(nodes))
        with self.assertRaises(UiError):
            hardware.buttons_keys(nodes)
        with self.assertRaises(UiError):
            hardware.buttons_keys(page("Vibreur"))

    def test_texts_are_the_app_texts(self):
        self.assertEqual(hardware.BUTTONS_TITLE, fr_value("resources.buttons.heading"))
        self.assertEqual(hardware.KEYS_LABEL, fr_value("resources.buttons.present"))
        self.assertEqual(hardware.KEY_IDLE, fr_value("resources.buttons.idle"))


class MemoryNoteTest(unittest.TestCase):
    def test_note_read(self):
        note = fr_value("resources.hw.memory.chip_supports").format(chip="Snapdragon 000", types="LPDDR4 ou LPDDR4X")
        self.assertEqual(hardware.memory_note(page("Type", note)), ("Snapdragon 000", "LPDDR4 ou LPDDR4X"))

    def test_no_note(self):
        self.assertIsNone(hardware.memory_note(page("Type", "Non fourni par Android")))


class GuidesTest(unittest.TestCase):
    def test_texts_are_the_app_texts(self):
        self.assertEqual(hardware.REPAIR_TITLE, fr_value("guide.repair.title"))
        self.assertEqual(hardware.FREE_OS_TITLE, fr_value("guide.free_os.title"))
        self.assertEqual(hardware.PHONE_TITLE, fr_value("guide.repair.phone.title"))
        self.assertEqual(hardware.PHONE_TITLE, fr_value("guide.free_os.phone.title"))
        self.assertEqual(hardware.REPAIR_DIAG, fr_value("guide.repair.diag.title"))
        self.assertEqual(hardware.LOCK_LABEL, fr_value("guide.free_os.boot.title"))
        self.assertEqual(hardware.OEM_LABEL, fr_value("guide.free_os.unlock.allowed"))
        self.assertRegex(fr_value("guide.larger"), hardware.LARGER_RE)
        self.assertRegex(fr_value("guide.smaller"), hardware.SMALLER_RE)
        self.assertNotRegex(fr_value("guide.larger"), hardware.SMALLER_RE)
        self.assertNotRegex(fr_value("guide.smaller"), hardware.LARGER_RE)
        aria = fr_value("guide.repair.diag.check_aria").format(name=fr_value("guide.repair.diag.vibrator.name"))
        self.assertRegex(aria, hardware.CHECK_VIBRATOR_RE)
        self.assertEqual(hardware.VIBRATOR_TITLE, fr_value("resources.hw.vibrator"))

    def test_ifixit_kind(self):
        model = fr_value("guide.repair.links.ifixit").format(model="Exemple Phone 1")
        home = fr_value("guide.repair.links.ifixit_generic")
        self.assertEqual(hardware.ifixit_kind(page(model)), "model")
        self.assertEqual(hardware.ifixit_kind(page(home)), "home")
        aria = fr_value("guide.opens_browser").format(label=model)
        shown = parse_dump(dump(node(desc=aria)))
        self.assertEqual(hardware.ifixit_kind(shown), "model")
        with self.assertRaises(UiError):
            hardware.ifixit_kind(page("Guides et pièces pour votre modèle"))

    def test_each_lock_state(self):
        for state in ("locked_maker", "locked_user", "locked", "unlocked", "unknown", "unreadable"):
            value = fr_value(f"guide.free_os.boot.{state}").format(value="orange")
            self.assertEqual(hardware.boot_lock(page(hardware.LOCK_LABEL, value)), state, msg=value)
            hint = fr_value("guide.free_os.boot.from").format(prop="ro.boot.verifiedbootstate")
            joined = f"{value} ({hint})"
            self.assertEqual(hardware.boot_lock(page(hardware.LOCK_LABEL, joined)), state, msg=joined)

    def test_lock_line_missing_or_unknown(self):
        with self.assertRaises(UiError):
            hardware.boot_lock(page("Votre téléphone", "Modèle"))
        with self.assertRaises(UiError):
            hardware.boot_lock(page(hardware.LOCK_LABEL, "Ouvert"))
        with self.assertRaises(UiError):
            hardware.boot_lock(page(hardware.LOCK_LABEL, "Verrouillé, autre clé"))

    def test_value_after(self):
        nodes = page(hardware.OEM_LABEL, "Non autorisé", "Partitions A/B")
        self.assertEqual(hardware.value_after(nodes, hardware.OEM_LABEL), "Non autorisé")
        self.assertIsNone(hardware.value_after(nodes, "Treble"))
        self.assertIsNone(hardware.value_after(page(hardware.OEM_LABEL), hardware.OEM_LABEL))


def scroller(bounds="[0,200][1080,2200]"):
    """The page's scrollable column: page_top reads its top edge."""
    return node(bounds=bounds, extra='scrollable="true"')


class VibratorShownTest(unittest.TestCase):
    BOTTOM = 2100

    def shown(self, *nodes: str) -> bool:
        return hardware.vibrator_shown(parse_dump(dump(*nodes)), self.BOTTOM)

    def test_title_wholly_on_the_page(self):
        self.assertTrue(self.shown(scroller(), node(text="Vibreur", bounds="[40,260][400,320]")))

    def test_title_off_screen_or_clipped(self):
        # Below the screen, collapsed above it, cut by the page's top edge, under the bottom navigation.
        for bounds in ("[0,0][0,0]", "[40,200][400,200]", "[40,180][400,240]", "[40,2080][400,2140]"):
            self.assertFalse(self.shown(scroller(), node(text="Vibreur", bounds=bounds)), msg=bounds)

    def test_guide_still_listed(self):
        # The guide's own « Vibreur » heading, on screen while the guide is still the page.
        self.assertFalse(
            self.shown(scroller(), node(text=hardware.REPAIR_DIAG), node(text="Vibreur", bounds="[40,260][400,320]"))
        )

    def test_no_title(self):
        self.assertFalse(self.shown(scroller(), node(text="Caméras", bounds="[40,260][400,320]")))

    def test_wholly_on_page(self):
        title = parse_dump(dump(node(text="Vibreur", bounds="[40,300][400,360]")))[0]
        self.assertTrue(hardware.wholly_on_page(title, 300, 360))
        self.assertFalse(hardware.wholly_on_page(title, 301, 2000))
        self.assertFalse(hardware.wholly_on_page(title, 0, 359))


class VibratorCheckShownTest(unittest.TestCase):
    BOTTOM = 2100
    CHECK = "Vérifier : Vibreur"

    def shown(self, *nodes: str) -> bool:
        return hardware.vibrator_check_shown(parse_dump(dump(*nodes)), self.BOTTOM)

    def test_button_wholly_on_the_guide(self):
        self.assertTrue(
            self.shown(scroller(), node(text=hardware.REPAIR_DIAG), node(desc=self.CHECK, bounds="[40,900][400,1040]"))
        )

    def test_button_off_screen_or_clipped(self):
        for bounds in ("[0,0][0,0]", "[40,150][400,290]", "[40,2050][400,2190]"):
            self.assertFalse(
                self.shown(scroller(), node(text=hardware.REPAIR_DIAG), node(desc=self.CHECK, bounds=bounds)), msg=bounds
            )

    def test_not_the_guide(self):
        # Ressources, still on screen: no « Diagnostiquer avant d'ouvrir »
        self.assertFalse(self.shown(scroller(), node(desc=self.CHECK, bounds="[40,900][400,1040]")))


class RegistryTest(unittest.TestCase):
    def test_registered_and_default(self):
        self.assertIs(SCENARIOS["hardware"], hardware)
        self.assertIn("hardware", DEFAULT)
        self.assertTrue(hardware.__doc__ and callable(hardware.run))

    def test_runs_after_resources(self):
        names = list(SCENARIOS)
        self.assertEqual(names.index("hardware"), names.index("resources") + 1)

    def test_manual_pairs(self):
        self.assertTrue(hardware.MANUAL)
        for item in hardware.MANUAL:
            self.assertIsInstance(item, tuple)
            self.assertEqual(len(item), 2)
            for text in item:
                self.assertIsInstance(text, str)
                self.assertTrue(text.strip())


if __name__ == "__main__":
    unittest.main()
