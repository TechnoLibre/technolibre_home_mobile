"""Offline tests of the Maps helpers and scenario: no phone, no adb.

Screens are raw screencaps built here, dumps are made of the fakes of
test_bench_setup; every name and size is invented.
"""

from __future__ import annotations

import os
import re
import struct
import sys
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
# The messages these tests read are the French ones, whatever UIA_LANG the shell exports.
os.environ["UIA_LANG"] = "fr"
sys.path.insert(0, str(Path(__file__).resolve().parent))  # test_bench_setup's fakes

from test_bench_setup import RecordingDevice, Scrolling, dump, node  # noqa: E402

from scenarios import DEFAULT, SCENARIOS  # noqa: E402
from scenarios import maps as maps_scenario  # noqa: E402
from uia import android, maps  # noqa: E402
from uia.errors import ScenarioSkipped, UiError  # noqa: E402
from uia.nodes import find_all, parse_dump  # noqa: E402
from uia.runner import FAIL, PASS, SKIP, Context  # noqa: E402

BUTTON = "android.widget.Button"
BACK = ("shell", "input", "keyevent", "4")

WIDTH, HEIGHT = 60, 80


def screencap(pixel, width=WIDTH, height=HEIGHT, fmt=1, header=16) -> bytes:
    """A raw screencap of width × height whose pixel (x, y) is pixel(x, y), an (r, g, b)."""
    head = struct.pack("<III", width, height, fmt) + (struct.pack("<I", 1) if header == 16 else b"")
    body = bytearray()
    for y in range(height):
        for x in range(width):
            r, g, b = pixel(x, y)
            body += bytes((r, g, b, 255))
    return head + bytes(body)


def flat(colour):
    return lambda x, y: colour


def checker(x, y):
    """Four colours in 10-pixel squares: what a drawn map with streets and blocks looks like to the sampler."""
    palette = ((240, 236, 228), (250, 220, 150), (170, 210, 160), (160, 200, 240))
    return palette[(x // 10 + y // 10 * 2) % 4]


FULL = (0, 0, WIDTH, HEIGHT)


class ScreencapTest(unittest.TestCase):
    def test_reads_both_header_sizes(self):
        for header in (12, 16):
            screen = maps.parse_screencap(screencap(flat((1, 2, 3)), header=header))
            self.assertEqual((screen.width, screen.height, screen.offset), (WIDTH, HEIGHT, header))
            self.assertEqual(screen.rgb(WIDTH - 1, HEIGHT - 1), (1, 2, 3))

    def test_pixel_order_is_rows_then_columns(self):
        screen = maps.parse_screencap(screencap(lambda x, y: (x, y, 0)))
        self.assertEqual(screen.rgb(7, 3), (7, 3, 0))

    def test_refuses_what_it_cannot_read(self):
        with self.assertRaises(ValueError):
            maps.parse_screencap(b"\x00" * 8)
        with self.assertRaises(ValueError):  # RGB_565: two bytes per pixel
            maps.parse_screencap(screencap(flat((0, 0, 0)), fmt=4))
        with self.assertRaises(ValueError):  # truncated pixels
            maps.parse_screencap(screencap(flat((0, 0, 0)))[:-40])


class DrawnTest(unittest.TestCase):
    def stats(self, pixel, box=FULL):
        return maps.frame_stats(maps.parse_screencap(screencap(pixel)), box, grid=20)

    def test_black_canvas_is_not_drawn(self):
        stats = self.stats(flat((0, 0, 0)))
        self.assertEqual(stats.dark, 1.0)
        self.assertFalse(maps.drawn(stats))

    def test_one_flat_colour_is_not_drawn(self):
        # A style's background before its tiles, or a light page behind an empty frame
        stats = self.stats(flat((248, 244, 240)))
        self.assertEqual((stats.dark, stats.dominant), (0.0, 1.0))
        self.assertFalse(maps.drawn(stats))

    def test_varied_frame_is_drawn(self):
        stats = self.stats(checker)
        self.assertLess(stats.dominant, 0.5)
        self.assertTrue(maps.drawn(stats))

    def test_overlays_at_the_edges_are_left_out(self):
        # A black canvas with a white attribution bar at the bottom and a button at the top
        def black_with_overlays(x, y):
            return (255, 255, 255) if y >= HEIGHT - 8 or y < 8 else (0, 0, 0)

        stats = self.stats(black_with_overlays)
        self.assertEqual(stats.dark, 1.0)
        self.assertFalse(maps.drawn(stats))

    def test_only_the_box_is_sampled(self):
        def map_in_lower_half(x, y):
            return checker(x, y) if y >= HEIGHT // 2 else (0, 0, 0)

        self.assertTrue(maps.drawn(self.stats(map_in_lower_half, (0, HEIGHT // 2, WIDTH, HEIGHT))))
        self.assertFalse(maps.drawn(self.stats(map_in_lower_half, (0, 0, WIDTH, HEIGHT // 2))))

    def test_empty_box_reads_no_sample(self):
        stats = self.stats(checker, (10, 10, 10, 10))
        self.assertEqual(stats.samples, 0)
        self.assertFalse(maps.drawn(stats))

    def test_preview_bound_accepts_a_mostly_flat_map(self):
        def line_on_background(x, y):
            # A short stretch of track, 7 pixels square, on the style's background
            return (37, 99, 235) if abs(x - 30) < 4 and abs(y - 40) < 4 else (242, 239, 233)

        stats = self.stats(line_on_background)
        self.assertGreater(stats.dominant, maps.MAX_DOMINANT)
        self.assertFalse(maps.drawn(stats))
        self.assertTrue(maps.drawn(stats, maps.PREVIEW_MAX_DOMINANT))
        self.assertFalse(maps.drawn(self.stats(flat((242, 239, 233))), maps.PREVIEW_MAX_DOMINANT))

    def test_uniform_water_but_not_a_light_or_dark_page(self):
        water = self.stats(flat((170, 211, 223)))
        self.assertFalse(maps.drawn(water))
        self.assertTrue(maps.uniform(water))
        self.assertEqual(water.colour, (168, 216, 216))
        self.assertFalse(maps.uniform(self.stats(flat((248, 244, 240)))))  # style background, light page
        self.assertFalse(maps.uniform(self.stats(flat((0, 0, 0)))))  # canvas drawing nothing, dark page

    def test_describe_names_the_shares(self):
        self.assertIn("100% sombres", self.stats(flat((0, 0, 0))).describe())

    def test_round_buttons_down_the_right_edge_are_left_out(self):
        # The style's background before its tiles, white round buttons stacked down the frame's right
        # edge from its top to half its height: 1 px in, 8 px wide, 15 % of the width as on a phone
        def background_with_buttons(x, y):
            return (255, 255, 255) if WIDTH - 9 <= x < WIDTH - 1 and y < HEIGHT // 2 else (242, 239, 233)

        stats = self.stats(background_with_buttons)
        self.assertEqual(stats.dominant, 1.0)
        self.assertFalse(maps.drawn(stats))


MAPS_SCREEN = dump(
    node(text="Cartes", bounds="[28,128][924,299]"),
    node(text="Map", bounds="[31,320][1047,1569]"),
    node(text="Suivre la position", cls="android.widget.ToggleButton", bounds="[908,341][1026,459]"),
    node(text="Enregistrer", cls="android.widget.Button", bounds="[28,1590][1050,1708]"),
    node(text="Zones hors ligne", cls="android.widget.Button", bounds="[28,1727][530,1834]"),
    node(text="Sources de carte", cls="android.widget.Button", bounds="[548,1727][1050,1834]"),
    node(text="Traces", bounds="[28,1874][1050,1939]"),
    node(
        text="Trajet 3 mars 2031, 10:15 3 mars 2031 · 1.20 km · en cours",
        cls="android.widget.ToggleButton",
        bounds="[28,1947][1050,2079]",
    ),
    node(text="Trajet 2 mars 2031, 08:00 2 mars 2031 · 0.00 km", cls="android.widget.ToggleButton"),
    node(text="Navigation principale", rid="nav", bounds="[0,2094][1080,2337]"),
)


class DumpHelpersTest(unittest.TestCase):
    def test_map_frame_is_the_canvas(self):
        nodes = parse_dump(MAPS_SCREEN)
        frame = maps.map_frame(nodes, 2094)
        self.assertEqual(frame.bounds, (31, 320, 1047, 1569))

    def test_collapsed_canvas_is_no_frame(self):
        collapsed = dump(node(text="Map", bounds="[31,320][1047,320]"))
        self.assertIsNone(maps.map_frame(parse_dump(collapsed), 2094))

    def test_frame_under_the_navigation_is_no_frame(self):
        low = dump(node(desc="Map", bounds="[31,2080][1047,2300]"))
        self.assertIsNone(maps.map_frame(parse_dump(low), 2094))
        self.assertIsNotNone(maps.map_frame(parse_dump(low), 2400))

    def test_beside_map_is_the_wider_margin_beside_the_canvas(self):
        left = parse_dump(dump(node(desc="Map", bounds="[45,483][1396,1652]")))
        self.assertEqual(maps.beside_map(left, 1440), 22)
        right = parse_dump(dump(node(desc="Map", bounds="[20,483][1340,1652]")))
        self.assertEqual(maps.beside_map(right, 1440), 1390)

    def test_beside_map_without_a_margin_or_a_canvas_is_the_middle(self):
        self.assertEqual(maps.beside_map(parse_dump(dump(node(desc="Map", bounds="[3,483][1437,1652]"))), 1440), 720)
        self.assertEqual(maps.beside_map(parse_dump(dump(node(desc="Map", bounds="[0,0][0,0]"))), 1440), 720)
        self.assertEqual(maps.beside_map(parse_dump(dump(node("Nom de la zone"))), 1440), 720)

    def test_frame_error_reads_the_detail(self):
        shown = dump(
            node(text="La carte ne peut pas être affichée."),
            node(text="HTTP 503 for https://tiles.example.org/style"),
        )
        self.assertEqual(
            maps.frame_error(parse_dump(shown)),
            "La carte ne peut pas être affichée. HTTP 503 for https://tiles.example.org/style",
        )
        self.assertEqual(maps.frame_error(parse_dump(MAPS_SCREEN)), "")

    def test_basemap_banner_is_not_a_frame_error(self):
        fr = (Path(__file__).resolve().parents[2] / "src/i18n/fr.ts").read_text(encoding="utf-8")
        self.assertIn(f'"map.basemap_offline": "{maps.BASEMAP_OFFLINE}"', fr)
        self.assertNotIn(maps.BASEMAP_OFFLINE, maps.FRAME_ERRORS)
        shown = dump(node(text=maps.BASEMAP_OFFLINE), node(desc="Map"))
        self.assertEqual(maps.frame_error(parse_dump(shown)), "")

    def test_permission_request(self):
        prompt = dump(node(text="Allow?", pkg="com.android.permissioncontroller"))
        self.assertTrue(android.is_permission_request(parse_dump(prompt)))
        self.assertFalse(android.is_permission_request(parse_dump(MAPS_SCREEN)))
        with self.assertRaises(ScenarioSkipped):
            maps.refuse_permission_prompt(parse_dump(prompt))

    def test_wait_screen_dismisses_a_permission_request_by_back(self):
        prompt = dump(node(text="Refuser", cls=BUTTON, pkg="com.google.android.permissioncontroller"))
        d = Scrolling([prompt, MAPS_SCREEN])
        with mock.patch.object(maps.time, "sleep", lambda s: None):
            nodes = maps.wait_screen(d, text=maps.SOURCES, class_name="Button")
        self.assertTrue(find_all(nodes, text=maps.SOURCES))
        self.assertEqual(d.calls, [BACK])

    def test_geometry_text(self):
        value = {"frame": [386, 409], "container": [386, 0], "position": "relative", "canvas": [386, 300]}
        self.assertEqual(
            maps.geometry_text(value),
            "DOM : cadre 386×409, conteneur 386×0 (position relative), toile 386×300 px CSS",
        )
        self.assertIn("conteneur absent", maps.geometry_text({"frame": [386, 409], "container": None}))
        self.assertEqual(maps.geometry_text(None), "")

    def test_frame_error_quotes_the_geometry(self):
        shown = dump(node(text="La carte ne peut pas être affichée."), node(text="HTTP 503"))
        d = Scrolling([shown])
        collapsed = {"frame": [386, 409], "container": [386, 0], "position": "static", "canvas": None}
        with (
            mock.patch.object(maps, "page_value", return_value=collapsed),
            self.assertRaisesRegex(
                UiError, r"affichée\. HTTP 503 ».*conteneur 386×0 \(position static\), toile absent"
            ),
        ):
            maps.wait_drawn(d)

    def test_missing_frame_quotes_the_geometry_when_read(self):
        d = Scrolling([dump(node(text="Cartes"))] * 2)
        with (
            mock.patch.object(maps, "page_value", return_value=None),
            self.assertRaisesRegex(UiError, r"hauteur nulle\)$"),
        ):
            maps.wait_drawn(d, timeout=0)

    def test_track_items_newest_first(self):
        self.assertEqual(
            maps.track_items(parse_dump(MAPS_SCREEN)),
            [
                "Trajet 3 mars 2031, 10:15 3 mars 2031 · 1.20 km · en cours",
                "Trajet 2 mars 2031, 08:00 2 mars 2031 · 0.00 km",
            ],
        )

    def test_live_stats_pattern(self):
        self.assertTrue(maps.LIVE_STATS.match("0.00 km · 0:00:00"))
        self.assertTrue(maps.LIVE_STATS.match("12.35 km · 1:02:05"))
        self.assertFalse(maps.LIVE_STATS.match(""))

    def test_preview_is_a_frame_of_its_own(self):
        note = dump(
            node(desc="Ouvrir la trace sur la carte", cls="android.widget.Button", bounds="[63,760][1017,1180]"),
            node(text="Trajet 3 mars 2031, 10:15", bounds="[63,1201][1017,1258]"),
        )
        nodes = parse_dump(note)
        self.assertEqual(maps.map_frame(nodes, 2094, maps.TRACK_OPEN_MAP).bounds, (63, 760, 1017, 1180))
        self.assertIsNone(maps.map_frame(nodes, 2094))

    def test_preview_state(self):
        self.assertEqual(maps.preview_state({"map": True}), "map")
        self.assertEqual(
            maps.preview_state({"map": False, "text": "Aucun point enregistré."}), "Aucun point enregistré."
        )
        self.assertIsNone(maps.preview_state(None))
        self.assertIsNone(maps.preview_state({"map": False}))
        self.assertIsNone(maps.preview_state("map"))


SOURCES_SCREEN = dump(
    node(text="Sources de carte"),
    node(text="Atlas Nord"),
    node(text="Intégrée"),
    node(text="Active"),
    node(text="Vectorielle (style) · zoom jusqu'à 14"),
    node(text="https://tiles.example.org/style"),
    node(text="Atlas Sud"),
    node(text="Intégrée"),
    node(text="Matricielle (tuiles) · zoom jusqu'à 19"),
    node(text="Utiliser", cls="android.widget.Button", bounds="[65,956][251,1061]"),
    node(text="Relevés"),
    node(text="Matricielle (tuiles) · zoom jusqu'à 18"),
    node(text="Utiliser", cls="android.widget.Button", bounds="[65,1356][251,1461]"),
    node(text="Modifier", cls="android.widget.Button"),
    node(text="Ajouter une source", cls="android.widget.Button"),
)


class SourcesTest(unittest.TestCase):
    def test_items_with_badges_and_buttons(self):
        items = maps.source_items(parse_dump(SOURCES_SCREEN))
        self.assertEqual(
            [(s.name, s.active, s.preset) for s in items],
            [
                ("Atlas Nord", True, True),
                ("Atlas Sud", False, True),
                ("Relevés", False, False),
            ],
        )
        self.assertIsNone(items[0].use)
        self.assertEqual(items[1].use.bounds, (65, 956, 251, 1061))
        self.assertEqual(items[2].use.bounds, (65, 1356, 251, 1461))

    def test_active_source(self):
        self.assertEqual(maps.active_source(parse_dump(SOURCES_SCREEN)), "Atlas Nord")
        self.assertIsNone(maps.active_source(parse_dump(dump(node(text="Sources de carte")))))

    def test_use_source_taps_the_row_button_then_reads_it_active(self):
        maps_screen = MAPS_SCREEN
        after = SOURCES_SCREEN.replace('text="Active"', 'text="Vectorielle"', 1)
        after = after.replace(
            '<node text="Matricielle (tuiles) · zoom jusqu\'à 19"',
            '<node text="Active" resource-id="" class="android.view.View" package="ca.erplibre.home" '
            'content-desc="" bounds="[0,0][100,50]" /><node text="Matricielle (tuiles) · zoom jusqu\'à 19"',
        )
        home = dump(node(rid="home-component"), node(text="CARTES", bounds="[553,861][1013,1115]"))
        d = Scrolling([home, maps_screen, maps_screen, SOURCES_SCREEN, after])
        d.launch = lambda: None
        d.hide_keyboard = lambda: None
        self.assertTrue(maps.use_source(d, "Atlas Sud"))
        taps = d.taps()
        self.assertEqual(taps[-1][-2:], ("158", "1008"))

    def test_use_source_refuses_an_unknown_name(self):
        home = dump(node(rid="home-component"), node(text="CARTES", bounds="[553,861][1013,1115]"))
        d = Scrolling([home, MAPS_SCREEN, MAPS_SCREEN, SOURCES_SCREEN])
        d.launch = lambda: None
        d.hide_keyboard = lambda: None
        with self.assertRaises(UiError):
            maps.use_source(d, "Atlas Ouest")


class TrackNoteTest(unittest.TestCase):
    def test_note_title_for_a_track_row(self):
        descs = [
            "Ouvrir la note : Trajet 3 mars 2031, 10:1",
            "Ouvrir la note : Trajet 3 mars 2031, 10:15",
            "Ouvrir la note : Courses",
            "Nouvelle note",
        ]
        row = "Trajet 3 mars 2031, 10:15 3 mars 2031 · 1.20 km"
        self.assertEqual(maps.note_title_for(row, descs), "Trajet 3 mars 2031, 10:15")
        self.assertIsNone(maps.note_title_for(row, ["Ouvrir la note : Courses"]))

    def test_track_share_row(self):
        sheet = dump(
            node(text="Tout"),
            node(text="🗺️ Trajet 3 mars 2031, 10:15 — 1.20 km — 0:12:30"),
            node(text="Fermer", cls="android.widget.Button"),
        )
        self.assertEqual(maps.track_share_row(parse_dump(sheet)), "🗺️ Trajet 3 mars 2031, 10:15 — 1.20 km — 0:12:30")
        no_track = dump(node(text="🎬 video.mp4"), node(text="Fermer", cls="android.widget.Button"))
        self.assertIsNone(maps.track_share_row(parse_dump(no_track)))

    def test_track_stats_pattern(self):
        self.assertTrue(maps.TRACK_STATS.match("0.00 km · 0:00:12 · 0:00:00 en mouvement · – /km"))


def zones_screen(*extra: str) -> str:
    """The zones screen of OpenFreeMap: its new zone section, then two saved zones; extra nodes at the top."""
    return dump(
        *extra,
        node(text="Map", bounds="[31,320][1047,900]"),
        node(text="Source : OpenFreeMap"),
        node(text="Zoom minimal"),
        node(text="12", extra='clickable="true"'),
        node(text="Zoom maximal"),
        node(text="14", extra='clickable="true"'),
        node(text="21 tuiles · environ 0.4 Mo"),
        node(text="2 partie(s), chacune lancée séparément, dans les conditions de la source."),
        node(text="Nom de la zone"),
        node(cls="android.widget.EditText", extra='clickable="true"'),
        node(text="Créer la zone", cls=BUTTON),
        node(text="Zones enregistrées"),
        node(text="UIA zone essai", bounds="[60,1000][700,1050]"),
        node(text="Supprimer la zone", cls=BUTTON, bounds="[700,1000][1000,1100]"),
        node(text="OpenFreeMap · zoom 14–14 · 5 tuiles · 0.1 Mo"),
        node(text="Fichiers de style (libellés, icônes)"),
        node(text="3 manquant(s)"),
        node(text="Réessayer", cls=BUTTON),
        node(text="Partie 1 · ne2_shaded · zoom 6–6 · 1 tuiles · 0.0 Mo"),
        node(text="Téléchargée"),
        node(text="Partie 2 · openmaptiles · zoom 14–14 · 4 tuiles · 0.1 Mo"),
        node(text="0 / 4 (4 en échec)"),
        node(text="Reprendre", cls=BUTTON, bounds="[60,1200][400,1300]"),
        node(text="Zone voisine"),
        node(text="Supprimer la zone", cls=BUTTON, bounds="[700,1400][1000,1500]"),
        node(text="OpenFreeMap · zoom 3–3 · 2 tuiles · 0.1 Mo"),
        node(text="Partie 1 · openmaptiles · zoom 3–3 · 2 tuiles · 0.1 Mo"),
        node(text="1 / 2 (0 en échec)"),
        node(text="Annuler", cls=BUTTON),
        node(text="Navigation principale", rid="nav", bounds="[0,2094][1080,2337]"),
    )


ZONES_SCREEN = zones_screen()


class ZonesTest(unittest.TestCase):
    def test_form_of_an_allowed_source(self):
        form = maps.zone_form(parse_dump(ZONES_SCREEN))
        self.assertEqual(form.source, maps.OPENFREEMAP)
        self.assertTrue(form.allowed)
        self.assertEqual(form.estimate, (21, "0.4"))
        self.assertEqual(form.parts, 2)
        self.assertFalse(form.too_many)
        self.assertEqual((form.min_zoom, form.max_zoom), ("12", "14"))
        self.assertEqual(maps.zone_name_field(parse_dump(ZONES_SCREEN)).class_name, "android.widget.EditText")

    def test_form_of_a_refused_source(self):
        refused = dump(node(text="Source : OpenStreetMap"), node(text=maps.ZONE_NOT_ALLOWED))
        form = maps.zone_form(parse_dump(refused))
        self.assertEqual(form.source, maps.OPENSTREETMAP)
        self.assertFalse(form.allowed)
        self.assertIsNone(form.estimate)

    def test_form_of_a_zone_too_large(self):
        too_many = ZONES_SCREEN.replace(
            "2 partie(s), chacune lancée séparément, dans les conditions de la source.",
            "Cette zone demande plus de 50 téléchargements : rapprochez la carte ou abaissez le zoom maximal.",
        )
        form = maps.zone_form(parse_dump(too_many))
        self.assertTrue(form.too_many)
        self.assertIsNone(form.parts)

    def test_saved_zones_and_their_parts(self):
        first, second = maps.zones(parse_dump(ZONES_SCREEN))
        self.assertEqual((first.name, second.name), ("UIA zone essai", "Zone voisine"))
        self.assertEqual(first.meta, "OpenFreeMap · zoom 14–14 · 5 tuiles · 0.1 Mo")
        self.assertEqual(first.assets, "3 manquant(s)")
        self.assertEqual([p.state for p in first.parts], ["Téléchargée", "0 / 4 (4 en échec)"])
        self.assertEqual([p.button.text if p.button else None for p in first.parts], [None, "Reprendre"])
        self.assertIsNone(second.assets)
        self.assertEqual(second.parts[0].button.text, "Annuler")
        self.assertIsNone(maps.zone_named(parse_dump(ZONES_SCREEN), "Absente"))

    def test_a_row_without_button_merged_into_one_node(self):
        """The DOM read merges a part or style files row left without its button: its state is the node's tail."""
        merged = ZONES_SCREEN.replace(
            node(text="Partie 1 · ne2_shaded · zoom 6–6 · 1 tuiles · 0.0 Mo") + node(text="Téléchargée"),
            node(text="Partie 1 · ne2_shaded · zoom 6–6 · 1 tuiles · 0.0 MoTéléchargée"),
        ).replace(
            node(text="Fichiers de style (libellés, icônes)")
            + node(text="3 manquant(s)")
            + node(text="Réessayer", cls=BUTTON),
            node(text="Fichiers de style (libellés, icônes)Téléchargement…"),
        )
        self.assertNotEqual(merged, ZONES_SCREEN)
        first = maps.zone_named(parse_dump(merged), "UIA zone essai")
        self.assertEqual(first.assets, "Téléchargement…")
        self.assertEqual(
            [(p.text, p.state) for p in first.parts],
            [
                ("Partie 1 · ne2_shaded · zoom 6–6 · 1 tuiles · 0.0 Mo", "Téléchargée"),
                ("Partie 2 · openmaptiles · zoom 14–14 · 4 tuiles · 0.1 Mo", "0 / 4 (4 en échec)"),
            ],
        )
        self.assertEqual(maps.part_outcome(first.parts[0]), "done")
        self.assertEqual(first.parts[1].button.text, "Reprendre")

    def test_part_outcome(self):
        first, second = maps.zones(parse_dump(ZONES_SCREEN))
        self.assertEqual(maps.part_outcome(first.parts[0]), "done")
        self.assertEqual(maps.part_outcome(first.parts[1]), "failed")
        self.assertIsNone(maps.part_outcome(second.parts[0]))  # still running
        self.assertIsNone(maps.part_outcome(maps.Part("Partie 1", "Non téléchargée", None)))

    def test_download_parts_skips_a_done_part_and_reports_a_failed_one(self):
        d = Scrolling([ZONES_SCREEN] * 6)
        lines = []
        with mock.patch.object(maps.time, "sleep", lambda s: None):
            failed = maps.download_parts(d, "UIA zone essai", lines.append)
        self.assertEqual(failed, ["Partie 2 · openmaptiles · zoom 14–14 · 4 tuiles · 0.1 Mo (0 / 4 (4 en échec))"])
        self.assertEqual(len(lines), 2)
        self.assertEqual(d.taps(), [("shell", "input", "tap", "230", "1250")])  # « Reprendre » of part 2 only

    def test_download_parts_stops_on_the_zone_error(self):
        error = zones_screen(node(text="Erreur de zone hors ligne : HTTP 429"))
        d = Scrolling([ZONES_SCREEN, ZONES_SCREEN, error])
        with self.assertRaisesRegex(UiError, "HTTP 429"):
            maps.download_parts(d, "UIA zone essai", lambda line: None)

    def test_delete_confirms_only_its_own_zone(self):
        dialog = dump(
            node(
                "Supprimer la zone « Zone voisine » et ses tuiles qu'aucune autre zone n'utilise ?",
                rid="android:id/message",
            ),
            node("OK", rid="android:id/button1", cls=BUTTON),
        )
        d = Scrolling([ZONES_SCREEN, ZONES_SCREEN, dialog])
        with self.assertRaisesRegex(UiError, "inattendu"):
            maps.delete_zone(d, "UIA zone essai")
        self.assertEqual(d.taps(), [("shell", "input", "tap", "850", "1050")])  # its delete button; never OK
        self.assertEqual(d.calls[-1], BACK)


class ZoneCheckTest(unittest.TestCase):
    """zone_telechargee_supprimee with the phone's steps replaced: what is deleted, and what a person is told."""

    FORM = maps.ZoneForm(maps.OPENFREEMAP, True, (21, "0.4"), 2, False, "12", "14")

    def run_check(self, download=None, delete=None, form=FORM):
        device = RecordingDevice()
        device.dump = lambda retries=3: []
        ctx = Context("maps", device, {})
        state = maps_scenario.MapsRun(ctx)
        steps = {
            "use_source": mock.DEFAULT,
            "open_zones": mock.DEFAULT,
            "wait_zone_form": mock.Mock(return_value=form),
            "type_zone_name": mock.DEFAULT,
            "create_zone": mock.DEFAULT,
            "zone_named": mock.Mock(return_value=None),
            "download_parts": mock.Mock(side_effect=download, return_value=[]),
            "delete_zone": mock.Mock(side_effect=delete),
        }
        with mock.patch.multiple(maps, **steps), mock.patch("builtins.print"):
            result = ctx.check("zone_telechargee_supprimee", state.zone_download)
            deleted = [c.args[1] for c in maps.delete_zone.call_args_list]
        return state, ctx, result, deleted

    def test_zone_downloaded_then_deleted(self):
        state, ctx, result, deleted = self.run_check()
        self.assertEqual(result.status, PASS)
        self.assertEqual(deleted, [state.zone])
        self.assertEqual(ctx.manual_items, [])
        self.assertRegex(state.zone, r"^UIA zone \d{8}-\d{6}$")

    def test_zone_deleted_when_the_download_fails(self):
        state, ctx, result, deleted = self.run_check(download=UiError("partie bloquée"))
        self.assertEqual(result.status, FAIL)
        self.assertIn("partie bloquée", result.detail)
        self.assertEqual(deleted, [state.zone])
        self.assertEqual(ctx.manual_items, [])

    def test_zone_left_behind_is_a_manual_line(self):
        state, ctx, result, _ = self.run_check(delete=UiError("dialogue inattendu"))
        self.assertEqual(result.status, FAIL)
        self.assertIn("dialogue inattendu", result.detail)
        self.assertEqual(len(ctx.manual_items), 1)
        self.assertIn(state.zone, ctx.manual_items[0])

    def test_download_failure_stays_the_one_shown_when_the_zone_stays_too(self):
        state, ctx, result, _ = self.run_check(download=UiError("partie bloquée"), delete=UiError("introuvable"))
        self.assertIn("partie bloquée", result.detail)
        self.assertIn(state.zone, ctx.manual_items[0])

    def test_nothing_deleted_before_the_zone_is_created(self):
        refused = maps.ZoneForm(maps.OPENFREEMAP, False, None, None, False, "", "")
        _, ctx, result, deleted = self.run_check(form=refused)
        self.assertEqual(result.status, FAIL)
        self.assertEqual(deleted, [])
        self.assertEqual(ctx.manual_items, [])


class Clock:
    """time.monotonic and time.sleep of a run that waits without waiting: sleep moves the clock."""

    def __init__(self):
        self.now = 1000.0

    def monotonic(self):
        return self.now

    def sleep(self, seconds):
        self.now += seconds

    def patch(self):
        return mock.patch.multiple("time", monotonic=self.monotonic, sleep=self.sleep)


# The recorder bar of the Maps screen, then its lock layer: a track 16 CSS px from each edge of a
# 1080 px screen at 2.75 px per CSS px, its handle 60 CSS px square at its left end.
PAUSE_B, STOP_B, LOCK_B = "[28,1650][400,1760]", "[420,1650][900,1760]", "[920,1650][1050,1760]"
RECORD_B = "[28,1650][1050,1760]"
TRACK_B, HANDLE_B = "[44,2180][1036,2345]", "[44,2180][209,2345]"
HANDLE_CENTRE = ("126", "2262")
TRACK_END = "1032"  # 4 px before the track's right edge


def maps_screen(state: str, locked: bool = False, track: bool = True) -> str:
    """The Maps screen with its recorder in state (idle, recording, paused), under the lock layer when locked.

    track=False lists the handle without the track around it, as a dump
    that drops a container without a label would.
    """
    bar = {
        "idle": [node(text="⏺ Enregistrer", cls=BUTTON, bounds=RECORD_B)],
        "recording": [node(text="⏸ Pause", cls=BUTTON, bounds=PAUSE_B)],
        "paused": [node(text="▶ Reprendre", cls=BUTTON, bounds=PAUSE_B)],
    }[state]
    if state != "idle":
        bar.append(node(text="0.12 km · 0:00:05", bounds="[28,1590][1050,1640]"))
        bar.append(node(text="⏹ Arrêter", cls=BUTTON, bounds=STOP_B))
        bar.append(node(text="Maintenir pour arrêter", bounds="[420,1650][421,1651]"))
        if not locked:
            bar.append(node(desc=maps.LOCK, cls=BUTTON, bounds=LOCK_B))
    layer = []
    if locked:
        handle = node(desc=maps.UNLOCK, cls="android.widget.SeekBar", bounds=HANDLE_B)
        layer.append(node(bounds=TRACK_B).replace("/>", f">{handle}</node>") if track else handle)
    return dump(
        node(text="Cartes", bounds="[28,128][924,299]"),
        node(text="Map", bounds="[31,320][1047,1569]"),
        *bar,
        node(text="Sources de carte", cls=BUTTON, bounds="[548,1780][1050,1880]"),
        node(text="Navigation principale", rid="nav", bounds="[0,2094][1080,2337]"),
        *layer,
    )


class RecorderPhone(RecordingDevice):
    """The Maps screen of an app whose recorder answers the inputs as the app does.

    A tap on a button acts, unless the lock layer is up: then every tap is
    swallowed. A hold (a swipe that does not move) of 1 s or more on
    « Arrêter » stops; a swipe from the handle past 95 % of its travel
    lifts the lock; back leaves the screen unless the lock is up.
    tap_stops plays an app where a single touch on « Arrêter » stops;
    swallow=False one whose lock layer lets taps through; back_leaves=True
    one where back leaves the screen though it is locked; lose_slides is
    the number of first slides the WebView loses; release_starts=True one
    where the release of the hold that stopped lands on « Enregistrer »
    and starts a new recording, which the dump after next shows.
    """

    def __init__(
        self, state="idle", tap_stops=False, swallow=True, back_leaves=False, lose_slides=0, release_starts=False
    ):
        super().__init__()
        self.state, self.locked, self.left = state, False, False
        self.tap_stops, self.swallow, self.back_leaves = tap_stops, swallow, back_leaves
        self.lose_slides = lose_slides
        self.release_starts = release_starts
        #: Dumps left before the restart release_starts plays shows; 0 when none is due.
        self.restart_in = 0

    def screen_size(self):
        return 1080, 2400

    def dump(self, retries=3):
        if self.left:
            return parse_dump(dump(node(rid="home-component")))
        screen = parse_dump(maps_screen(self.state, self.locked))
        if self.restart_in:
            self.restart_in -= 1
            if not self.restart_in:
                self.state = "recording"
        return screen

    def on(self, bounds: str, x: int, y: int) -> bool:
        x1, y1, x2, y2 = (int(v) for v in bounds.replace("][", ",").strip("[]").split(","))
        return x1 <= x < x2 and y1 <= y < y2

    def adb(self, *args, timeout=30, check=True):
        if args[1:3] == ("input", "tap") and not (self.locked and self.swallow):
            x, y = int(args[3]), int(args[4])
            if self.state == "idle" and self.on(RECORD_B, x, y):
                self.state = "recording"
            elif self.state != "idle" and self.on(PAUSE_B, x, y):
                self.state = "paused" if self.state == "recording" else "recording"
            elif self.state != "idle" and self.on(STOP_B, x, y) and self.tap_stops:
                self.state = "idle"
            elif self.state != "idle" and self.on(LOCK_B, x, y) and not self.locked:
                self.locked = True
        elif args[1:3] == ("input", "swipe"):
            x1, y1, x2, y2, ms = (int(v) for v in args[3:8])
            if (x1, y1) == (x2, y2):
                if not self.locked and self.state != "idle" and self.on(STOP_B, x1, y1) and ms >= 1000:
                    self.state = "idle"
                    if self.release_starts:
                        self.release_starts, self.restart_in = False, 1
            elif self.lose_slides:
                self.lose_slides -= 1
            elif self.locked and self.on(HANDLE_B, x1, y1) and x2 - x1 >= 0.95 * (992 - 165):
                self.locked = False
        elif args[1:4] == ("input", "keyevent", "4") and (not self.locked or self.back_leaves):
            self.left = True
        return super().adb(*args, timeout=timeout, check=check)

    def swipes(self):
        return [c for c in self.calls if c[1:3] == ("input", "swipe")]


class HoldAndLockTest(unittest.TestCase):
    """Stop by a hold, the lock layer and its slide, as the helpers drive them."""

    def test_hold_button_uses_hold_press_ms(self):
        d = Scrolling([maps_screen("recording")])
        maps.hold_button(d, maps.STOP)
        self.assertEqual(maps.HOLD_PRESS_MS, 1600)
        self.assertEqual(d.calls, [("shell", "input", "swipe", "660", "1705", "660", "1705", "1600")])

    def test_recorder_state(self):
        for state in ("idle", "recording", "paused"):
            self.assertEqual(maps.recorder_state(parse_dump(maps_screen(state))), state)
            self.assertEqual(maps.recorder_state(parse_dump(maps_screen(state, locked=True))), state)
        self.assertEqual(maps.recorder_state(parse_dump(dump(node(rid="home-component")))), "")

    def test_lock_screen_taps_the_lock_button(self):
        d = Scrolling([maps_screen("paused"), maps_screen("paused", locked=True)])
        maps.lock_screen(d)
        self.assertEqual(d.taps(), [("shell", "input", "tap", "985", "1705")])

    def test_lock_screen_without_its_button_names_the_setting(self):
        without = maps_screen("paused").replace(f'content-desc="{maps.LOCK}"', 'content-desc=""')
        d = Scrolling([without])
        with self.assertRaisesRegex(UiError, maps.LOCK_ENABLED):
            maps.lock_screen(d)
        self.assertEqual(d.taps(), [])

    def test_slide_unlock_swipes_handle_to_track_end(self):
        for track in (True, False):  # the track's own edge, else the handle's left edge mirrored
            d = Scrolling([maps_screen("paused", locked=True, track=track), maps_screen("paused")])
            with Clock().patch():
                maps.slide_unlock(d)
            self.assertEqual(d.calls, [("shell", "input", "swipe", *HANDLE_CENTRE, TRACK_END, HANDLE_CENTRE[1], "800")])

    def test_track_right_skips_a_full_width_parent(self):
        layer = node(bounds="[0,0][1080,2400]").replace(
            "/>", f">{node(desc=maps.UNLOCK, cls='android.widget.SeekBar', bounds=HANDLE_B)}</node>"
        )
        nodes = parse_dump(dump(layer))
        handle = maps.unlock_handle(nodes)
        self.assertEqual(maps.track_right(nodes, handle, 1080), 1080 - 44)

    def test_labels_match_with_what_a_webview_appends(self):
        for desc in ("Arrêter", "⏹ Arrêter", f"Arrêter {maps.STOP_HOLD}", f"Arrêter, {maps.STOP_HOLD}"):
            self.assertTrue(maps.STOP.search(desc), desc)
        for desc in (maps.STOP_HOLD, "Arrêter l'enregistrement", "Arrêter la lecture"):
            self.assertFalse(maps.STOP.search(desc), desc)
        for desc in (maps.LOCK, f"{maps.LOCK} {maps.LOCK}", f"{maps.LOCK}, {maps.LOCK}"):
            self.assertTrue(maps.LOCK_LABEL.search(desc), desc)
        self.assertFalse(maps.LOCK_LABEL.search(maps.LOCK_ENABLED))
        for desc in (maps.UNLOCK, f"{maps.UNLOCK} 0", f"{maps.UNLOCK}, 40 %", f"{maps.UNLOCK} 100%"):
            self.assertTrue(maps.UNLOCK_LABEL.search(desc), desc)
        self.assertFalse(maps.UNLOCK_LABEL.search(f"{maps.UNLOCK} maintenant"))

    def test_slide_unlock_retries_once_then_raises(self):
        d = RecorderPhone("paused", lose_slides=2)
        d.locked = True
        with Clock().patch(), self.assertRaisesRegex(UiError, "verrou"):
            maps.slide_unlock(d)
        self.assertEqual(len(d.swipes()), 2)
        self.assertTrue(d.locked)

    def test_slide_unlock_second_slide_succeeds(self):
        d = RecorderPhone("paused", lose_slides=1)
        d.locked = True
        with Clock().patch():
            maps.slide_unlock(d)
        self.assertEqual(len(d.swipes()), 2)
        self.assertFalse(d.locked)

    def test_slide_unlock_without_handle_raises(self):
        d = Scrolling([maps_screen("paused")])
        with self.assertRaisesRegex(UiError, maps.UNLOCK):
            maps.slide_unlock(d)
        self.assertEqual(d.calls, [])


class RecordCheckTest(unittest.TestCase):
    """enregistrer_depuis_cartes against RecorderPhone: the short tap, the lock, back, the slide, the hold."""

    def run_check(self, phone):
        ctx = Context("maps", phone, {})
        state = maps_scenario.MapsRun(ctx)

        def remember(row):
            state.notes.append("Trajet essai")
            state.unnamed_note = ""

        with (
            Clock().patch(),
            mock.patch.object(maps, "open_maps", lambda d: d.dump()),
            mock.patch.object(state, "new_tracks", return_value=["Trajet essai 3 mars 2031 · 0.00 km"]),
            mock.patch.object(state, "remember_note", side_effect=remember),
            mock.patch("builtins.print"),
        ):
            result = ctx.check("enregistrer_depuis_cartes", state.record_from_maps)
        return result

    def test_passes_against_the_guarded_app(self):
        phone = RecorderPhone()
        result = self.run_check(phone)
        self.assertEqual(result.status, PASS, result.detail)
        self.assertEqual(phone.state, "idle")
        self.assertFalse(phone.locked)
        holds = [c for c in phone.swipes() if c[3:5] == c[5:7]]
        self.assertEqual(holds, [("shell", "input", "swipe", "660", "1705", "660", "1705", "1600")])

    def test_a_tap_that_stops_fails(self):
        result = self.run_check(RecorderPhone(tap_stops=True))
        self.assertEqual(result.status, FAIL)
        self.assertIn("Arrêter", result.detail)

    def test_a_lock_that_lets_taps_through_fails(self):
        phone = RecorderPhone(swallow=False)
        result = self.run_check(phone)
        self.assertEqual(result.status, FAIL)
        self.assertIn("verrou", result.detail)
        self.assertEqual(phone.state, "idle")  # stopped again by stop_from_maps

    def test_back_that_leaves_the_locked_screen_fails(self):
        result = self.run_check(RecorderPhone(back_leaves=True))
        self.assertEqual(result.status, FAIL)
        self.assertIn("Retour", result.detail)

    def test_a_release_that_starts_again_fails(self):
        result = self.run_check(RecorderPhone(release_starts=True))
        self.assertEqual(result.status, FAIL)
        self.assertIn("relâché depuis", result.detail)


class StopFromMapsTest(unittest.TestCase):
    def test_stop_from_maps_unlocks_first(self):
        phone = RecorderPhone("paused")
        phone.locked = True
        ctx = Context("maps", phone, {})
        state = maps_scenario.MapsRun(ctx)
        opened = []

        def open_maps(d):
            opened.append(d.locked)
            return d.dump()

        with Clock().patch(), mock.patch.object(maps, "open_maps", open_maps), mock.patch("builtins.print"):
            state.stop_from_maps()
        self.assertEqual(opened, [False])  # the layer was lifted before the screen was opened again
        self.assertEqual(phone.state, "idle")
        self.assertEqual(ctx.manual_items, [])
        self.assertEqual(phone.swipes()[-1], ("shell", "input", "swipe", "660", "1705", "660", "1705", "1600"))


def settings_screen(active: str | None = "Vélo", merged: bool = False, magnetic: bool = True, odoo: bool = False) -> str:
    """The map settings page: north choice, the three profiles, active read « Actif » after its name, then the export.

    merged=True joins the active name and its badge into one node, as a
    DOM read of the page may. odoo=True adds the Odoo section after the
    north choice, as the page shows it with a server configured.
    """
    rows = []
    for name in maps.PROFILES:
        if name == active:
            rows += [node(text=name + maps.PROFILE_ACTIVE)] if merged else [node(text=name), node(text="Actif")]
        else:
            rows += [node(text=name), node(text="Utiliser", cls=BUTTON)]
        rows.append(node(text="Modifier", cls=BUTTON))
    north = [node(cls="android.widget.RadioButton"), node(text="Nord géographique (vrai)")]
    if magnetic:
        north += [node(cls="android.widget.RadioButton"), node(text="Nord magnétique")]
    if odoo:
        north += [
            node(text="Odoo"),
            node(cls="android.widget.CheckBox"),
            node(text="Envoyer mes traces à Odoo"),
            node(text="Simplification des traces envoyées à Odoo"),
            node(text="5 m", cls="android.widget.Spinner"),
        ]
    export = [node(text="Exportation"), node(text="Exporter toutes les traces", cls=BUTTON)]
    return dump(node(text="Réglages de la carte"), node(text="Nord"), *north, *rows, *export)


# The round buttons down the map's right edge, the profile list opening to their left.
PROFILE_B, FOLLOW_B = "[908,341][1026,459]", "[908,621][1026,739]"
ITEM_B = {"Marche": "[560,341][900,459]", "Vélo": "[560,465][900,583]", "Auto": "[560,589][900,707]"}


class ProfilePhone(RecordingDevice):
    """The Maps screen of an app whose profile button, profile list and follow buttons answer as the app's do.

    A tap on the profile button opens or closes the list, one on a name in
    it makes that profile active and closes it. « Suivre la position »
    turns follow on or off; the screen opens following unless
    follow_on_open is False. The map tilts to 60° once following « Auto »
    with a position; camera() is what the DOM read gives (pitch, bearing,
    position, follow), None when readable=False (a release APK).
    """

    on = RecorderPhone.on

    def __init__(self, profile="Vélo", position=True, readable=True, tilts=True, follow_on_open=True, odoo=False):
        super().__init__()
        self.active, self.position, self.readable, self.tilts = profile, position, readable, tilts
        self.follow_on_open = follow_on_open
        self.odoo = odoo  # whether the settings page shows its Odoo section (a server configured)
        self.open, self.follow = False, follow_on_open

    def screen_size(self):
        return 1080, 2400

    def reopen(self) -> list:
        """The Maps screen mounted again, as open_maps leaves it: follow as on open, the list closed."""
        self.open, self.follow = False, self.follow_on_open
        return self.dump()

    def dump(self, retries=3):
        floats = [
            node(desc="Choisir un profil", cls=BUTTON, bounds=PROFILE_B),
            node(desc="Nord en haut", cls=BUTTON, bounds="[908,481][1026,599]"),
            node(text="◎", desc="Suivre la position", cls="android.widget.ToggleButton", bounds=FOLLOW_B),
        ]
        if self.open:
            floats += [node(text=name, cls="android.widget.ToggleButton", bounds=b) for name, b in ITEM_B.items()]
        return parse_dump(
            dump(
                node(text="Cartes", bounds="[28,128][924,299]"),
                node(text="Map", bounds="[31,320][1047,1569]"),
                *floats,
                node(text="Sources de carte", cls=BUTTON, bounds="[548,1780][1050,1880]"),
                node(text="Navigation principale", rid="nav", bounds="[0,2094][1080,2337]"),
            )
        )

    def adb(self, *args, timeout=30, check=True):
        if args[1:3] == ("input", "tap"):
            x, y = int(args[3]), int(args[4])
            if self.on(PROFILE_B, x, y):
                self.open = not self.open
            elif self.open and any(self.on(b, x, y) for b in ITEM_B.values()):
                self.active = next(name for name, b in ITEM_B.items() if self.on(b, x, y))
                self.open = False
            elif self.on(FOLLOW_B, x, y):
                self.follow = not self.follow
        return super().adb(*args, timeout=timeout, check=check)

    def camera(self):
        if not self.readable:
            return None
        tilted = self.tilts and self.active == "Auto" and self.follow and self.position
        angles = {"pitch": "60", "bearing": "-87"} if tilted else {"pitch": "0", "bearing": "0"}
        return {**angles, "position": "1" if self.position else None, "follow": "true" if self.follow else "false"}

    def follow_taps(self) -> int:
        return sum(1 for c in self.calls if c[1:3] == ("input", "tap") and self.on(FOLLOW_B, int(c[3]), int(c[4])))


class ProfileHelpersTest(unittest.TestCase):
    def test_camera_angles_read_the_map_root(self):
        self.assertEqual(maps.camera_angles({"pitch": "60", "bearing": "87"}), (60, 87))
        self.assertEqual(maps.camera_angles({"pitch": "0", "bearing": "-180"}), (0, -180))  # getBearing is signed
        self.assertIsNone(maps.camera_angles({"pitch": None, "bearing": None}))  # attributes not written yet
        self.assertIsNone(maps.camera_angles({}))
        self.assertIsNone(maps.camera_angles({"pitch": "60"}))
        self.assertIsNone(maps.camera_angles({"pitch": "59.5", "bearing": "1"}))
        self.assertIsNone(maps.camera_angles({"pitch": 60, "bearing": 87}))  # dataset values are strings
        self.assertIsNone(maps.camera_angles(None))

    def test_camera_expression_reads_only_the_maps_screen_view(self):
        self.assertIn(".map-component .map-view-component", maps.CAMERA_EXPRESSION)
        self.assertIn("dataset", maps.CAMERA_EXPRESSION)

    def test_active_profile_is_the_name_before_its_badge(self):
        self.assertEqual(maps.active_profile(parse_dump(settings_screen())), "Vélo")
        self.assertEqual(maps.active_profile(parse_dump(settings_screen("Auto", merged=True))), "Auto")
        self.assertIsNone(maps.active_profile(parse_dump(settings_screen(None))))
        both = settings_screen("Marche").replace(node(text="Vélo"), node(text="Vélo") + node(text="Actif"), 1)
        self.assertIsNone(maps.active_profile(parse_dump(both)))

    def test_settings_missing_names_what_the_page_lacks(self):
        self.assertEqual(maps.settings_missing(parse_dump(settings_screen())), [])
        self.assertEqual(maps.settings_missing(parse_dump(settings_screen(merged=True))), [])
        self.assertEqual(maps.settings_missing(parse_dump(settings_screen(magnetic=False))), ["Nord magnétique"])
        no_bike = settings_screen("Auto").replace(node(text="Vélo"), "")
        self.assertEqual(maps.settings_missing(parse_dump(no_bike)), ["Vélo"])

    def test_settings_missing_names_the_export_button(self):
        no_export = settings_screen().replace(node(text="Exporter toutes les traces", cls=BUTTON), "")
        self.assertEqual(maps.settings_missing(parse_dump(no_export)), ["Exporter toutes les traces"])

    def test_odoo_section_shown_reads_the_three_labels(self):
        self.assertTrue(maps.odoo_section_shown(parse_dump(settings_screen(odoo=True))))
        self.assertFalse(maps.odoo_section_shown(parse_dump(settings_screen())))
        no_switch = settings_screen(odoo=True).replace(node(text="Envoyer mes traces à Odoo"), "")
        self.assertFalse(maps.odoo_section_shown(parse_dump(no_switch)))

    def test_choose_profile_through_the_list(self):
        phone = ProfilePhone()
        with Clock().patch():
            maps.choose_profile(phone, "Auto")
        self.assertEqual((phone.active, phone.open), ("Auto", False))

    def test_camera_expression_reads_position_and_follow(self):
        self.assertIn("d.position", maps.CAMERA_EXPRESSION)
        self.assertIn(".map-component__float .map-component__round[aria-pressed]", maps.CAMERA_EXPRESSION)

    def test_camera_reads_position_and_follow(self):
        self.assertTrue(maps.camera_has_position({"pitch": "0", "bearing": "0", "position": "1"}))
        self.assertFalse(maps.camera_has_position({"position": None}))
        self.assertFalse(maps.camera_has_position({}))
        self.assertFalse(maps.camera_has_position(None))
        self.assertIs(maps.camera_following({"follow": "true"}), True)
        self.assertIs(maps.camera_following({"follow": "false"}), False)
        self.assertIsNone(maps.camera_following({"follow": None}))
        self.assertIsNone(maps.camera_following(None))

    def test_ensure_follow_taps_only_a_follow_read_off(self):
        phone = ProfilePhone(follow_on_open=False)
        with Clock().patch():
            self.assertTrue(maps.ensure_follow(phone, {"follow": "false"}))
            self.assertTrue(phone.follow)
            for read in ({"follow": "true"}, {"follow": None}, {}, None):
                self.assertFalse(maps.ensure_follow(phone, read))
        self.assertTrue(phone.follow)
        self.assertEqual(phone.follow_taps(), 1)


class CarProfileCheckTest(unittest.TestCase):
    """profil_auto and reglages_carte against ProfilePhone: the tilt read, the profile put back."""

    def run_check(self, phone, name="profil_auto", restore_fails=False):
        ctx = Context("maps", phone, {})
        state = maps_scenario.MapsRun(ctx)
        logged = []
        choose = maps.choose_profile

        def choose_or_fail(d, profile):
            if restore_fails and profile != maps.PROFILE_CAR:
                raise UiError("liste fermée")
            choose(d, profile)

        steps = {
            "open_maps": lambda d: d.reopen(),
            "open_map_settings": lambda d: parse_dump(settings_screen(d.active, odoo=d.odoo)),
            "page_value": lambda d, expression: d.camera(),
            "choose_profile": choose_or_fail,
        }
        with (
            Clock().patch(),
            mock.patch.multiple(maps, **steps),
            mock.patch.object(ctx, "log", side_effect=logged.append),
            mock.patch("builtins.print"),
        ):
            step = state.car_profile if name == "profil_auto" else state.map_settings
            result = ctx.check(name, step)
        return result, ctx, logged

    def test_auto_tilts_then_the_profile_is_put_back(self):
        phone = ProfilePhone("Vélo")
        result, ctx, logged = self.run_check(phone)
        self.assertEqual(result.status, PASS, result.detail)
        self.assertEqual(phone.active, "Vélo")
        self.assertTrue(any("60°" in line and "-87°" in line for line in logged), logged)
        self.assertEqual(ctx.manual_items, [])

    def test_auto_already_active_stays(self):
        phone = ProfilePhone("Auto")
        result, _, _ = self.run_check(phone)
        self.assertEqual(result.status, PASS, result.detail)
        self.assertEqual(phone.active, "Auto")

    def test_release_apk_leaves_the_tilt_unchecked(self):
        phone = ProfilePhone(readable=False)
        result, _, logged = self.run_check(phone)
        self.assertEqual(result.status, PASS, result.detail)
        self.assertTrue(any("non vérifié" in line for line in logged), logged)
        self.assertEqual(phone.active, "Vélo")
        self.assertEqual(phone.follow_taps(), 0)

    def test_no_position_skips(self):
        phone = ProfilePhone(position=False)
        result, _, _ = self.run_check(phone)
        self.assertEqual(result.status, SKIP)
        self.assertIn("position", result.detail)
        self.assertEqual(phone.active, "Vélo")

    def test_a_map_that_does_not_tilt_fails(self):
        phone = ProfilePhone(tilts=False)
        result, _, _ = self.run_check(phone)
        self.assertEqual(result.status, FAIL)
        self.assertIn("60", result.detail)
        self.assertTrue(phone.follow)  # never toggled off
        self.assertEqual(phone.active, "Vélo")

    def test_a_followed_map_is_never_toggled(self):
        phone = ProfilePhone("Vélo")
        result, _, _ = self.run_check(phone)
        self.assertEqual(result.status, PASS, result.detail)
        self.assertEqual(phone.follow_taps(), 0)
        self.assertTrue(phone.follow)

    def test_follow_off_is_turned_on_once_by_the_follow_toggle(self):
        phone = ProfilePhone("Vélo", follow_on_open=False)
        result, _, _ = self.run_check(phone)
        self.assertEqual(result.status, PASS, result.detail)
        self.assertEqual(phone.follow_taps(), 1)

    def test_a_profile_not_put_back_is_a_manual_line(self):
        phone = ProfilePhone("Marche")
        result, ctx, _ = self.run_check(phone, restore_fails=True)
        self.assertEqual(result.status, PASS, result.detail)
        self.assertEqual(len(ctx.manual_items), 1)
        self.assertIn("Marche", ctx.manual_items[0])

    def test_settings_page_lists_profiles_and_north(self):
        phone = ProfilePhone("Vélo")
        result, _, logged = self.run_check(phone, "reglages_carte")
        self.assertEqual(result.status, PASS, result.detail)
        self.assertTrue(any("Vélo" in line for line in logged), logged)
        self.assertEqual(phone.calls[-1], BACK)
        self.assertIn("section Odoo : absente", logged)

    def test_settings_page_logs_the_odoo_section_shown(self):
        phone = ProfilePhone("Vélo", odoo=True)
        result, _, logged = self.run_check(phone, "reglages_carte")
        self.assertEqual(result.status, PASS, result.detail)
        self.assertIn("section Odoo : affichée", logged)


# The gestures guide over the Maps screen: its buttons, then the « ? » button down the map's right edge.
HELP_B = "[908,901][1026,1019]"
PREVIOUS_B, NEXT_B, CLOSE_B = "[80,1500][540,1620]", "[560,1500][1000,1620]", "[80,1650][1000,1770]"
GUIDE_TITLES = ("Incliner la carte", "Recentrer", "Déplacer la carte")


class GuidePhone(RecordingDevice):
    """The Maps screen of an app whose gestures guide answers as the app's does.

    auto=True opens the guide with the screen, as the first visit does;
    modal_hides=True gives dumps that hide the screen under the open guide,
    as a WebView honouring aria-modal may. While the guide is open, taps
    outside it are swallowed. stuck_next plays a Suivant that changes
    nothing, stuck_close a Fermer that leaves the guide open.
    """

    on = RecorderPhone.on

    def __init__(self, auto=False, modal_hides=False, stuck_next=False, stuck_close=False):
        super().__init__()
        self.open, self.index = auto, 0
        self.modal_hides, self.stuck_next, self.stuck_close = modal_hides, stuck_next, stuck_close
        #: Indexes of the cards a dump showed, in order.
        self.seen: list[int] = []

    def screen_size(self):
        return 1080, 2400

    def dump(self, retries=3):
        screen = [
            node(text="Cartes", bounds="[28,128][924,299]"),
            node(text="Map", bounds="[31,320][1047,1569]"),
            node(text="?", desc="Aide sur les gestes Aide sur les gestes", cls=BUTTON, bounds=HELP_B),
            node(text="Sources de carte", cls=BUTTON, bounds="[548,1780][1050,1880]"),
            node(text="Navigation principale", rid="nav", bounds="[0,2094][1080,2337]"),
        ]
        guide = []
        if self.open:
            self.seen.append(self.index)
            dots = [
                node(desc=f"Fiche {i + 1} sur 7", cls=BUTTON, bounds=f"[{100 + i * 90},1400][{180 + i * 90},1480]")
                for i in range(7)
            ]
            guide = [
                node(text="Gestes sur la carte", bounds="[80,400][700,480]"),
                node(text=f"Fiche {self.index + 1} sur 7", bounds="[720,400][1000,480]"),
                node(text=GUIDE_TITLES[self.index], bounds="[80,900][1000,980]"),
                *dots,
                node(text="Précédent", cls=BUTTON, bounds=PREVIOUS_B),
                node(text="Suivant", cls=BUTTON, bounds=NEXT_B),
                node(text="Fermer", cls=BUTTON, bounds=CLOSE_B),
            ]
        return parse_dump(dump(*([] if self.open and self.modal_hides else screen), *guide))

    def adb(self, *args, timeout=30, check=True):
        if args[1:3] == ("input", "tap"):
            x, y = int(args[3]), int(args[4])
            if self.open:
                if self.on(NEXT_B, x, y) and not self.stuck_next:
                    self.index += 1
                elif self.on(CLOSE_B, x, y) and not self.stuck_close:
                    self.open, self.index = False, 0
            elif self.on(HELP_B, x, y):
                self.open = True
        return super().adb(*args, timeout=timeout, check=check)

    def taps(self):
        return [c for c in self.calls if c[1:3] == ("input", "tap")]


class GuideTest(unittest.TestCase):
    """The gestures guide: closed when it opens by itself, then guide_gestes against GuidePhone."""

    def test_guide_constants_match_the_app(self):
        root = Path(__file__).resolve().parents[2]
        cards = (root / "src/components/map/gestures_guide/gestureCards.ts").read_text(encoding="utf-8")
        block = cards[cards.index("export const GESTURE_CARDS") :]
        ids = re.findall(r'\{ id: "(\w+)"', block[: block.index("];")])
        self.assertEqual(len(ids), maps.GUIDE_CARDS)
        fr = (root / "src/i18n/fr.ts").read_text(encoding="utf-8")
        self.assertIn(f'"map.gestures.{ids[1]}.title": "{maps.GUIDE_SECOND}"', fr)

    def test_guide_card_reads_the_counter_not_the_dots(self):
        phone = GuidePhone(auto=True)
        nodes = phone.dump()
        self.assertTrue(maps.guide_shown(nodes))
        self.assertEqual(maps.guide_card(nodes), (1, 7))
        # A dump may give each dot its label as text, before the counter.
        dots = [node(text=f"Fiche {i} sur 7", cls=BUTTON) for i in range(1, 8)]
        self.assertEqual(maps.guide_card(parse_dump(dump(*dots, node(text="Fiche 3 sur 7")))), (3, 7))
        self.assertIsNone(maps.guide_card(parse_dump(dump(*dots))))
        self.assertFalse(maps.guide_shown(GuidePhone().dump()))

    def test_help_label_matches_with_the_title_a_webview_appends(self):
        self.assertTrue(maps.GUIDE_HELP.search("Aide sur les gestes"))
        self.assertTrue(maps.GUIDE_HELP.search("Aide sur les gestes Aide sur les gestes"))

    def test_wait_maps_closes_the_guide_that_opened_by_itself(self):
        for hides in (False, True):
            with self.subTest(modal_hides=hides):
                phone = GuidePhone(auto=True, modal_hides=hides)
                with Clock().patch():
                    nodes = maps.wait_maps(phone)
                self.assertFalse(phone.open)
                self.assertTrue(find_all(nodes, text=maps.SOURCES, class_name="Button"))
                self.assertEqual(len(phone.taps()), 1)
                self.assertEqual(phone.taps()[0][3:5], ("540", "1710"))  # the centre of « Fermer »

    def test_wait_maps_leaves_the_screen_alone_without_the_guide(self):
        phone = GuidePhone()
        with Clock().patch():
            nodes = maps.wait_maps(phone)
        self.assertTrue(find_all(nodes, text=maps.SOURCES))
        self.assertEqual(phone.taps(), [])

    def test_wait_maps_fails_on_a_guide_that_does_not_close(self):
        phone = GuidePhone(auto=True, stuck_close=True)
        with Clock().patch(), self.assertRaises(UiError):
            maps.wait_maps(phone)

    def run_check(self, phone):
        ctx = Context("maps", phone, {})
        state = maps_scenario.MapsRun(ctx)
        logged = []
        with (
            Clock().patch(),
            mock.patch.object(maps, "open_maps", lambda d: maps.wait_maps(d)),
            mock.patch.object(ctx, "log", side_effect=logged.append),
            mock.patch("builtins.print"),
        ):
            result = ctx.check("guide_gestes", state.gestures_guide)
        return result, logged

    def test_guide_opens_steps_once_and_closes(self):
        phone = GuidePhone()
        result, logged = self.run_check(phone)
        self.assertEqual(result.status, PASS, result.detail)
        self.assertFalse(phone.open)
        self.assertIn(1, phone.seen)
        self.assertTrue(any("Recentrer" in line for line in logged), logged)

    def test_guide_open_on_arrival_is_closed_first_then_checked(self):
        phone = GuidePhone(auto=True)
        result, _ = self.run_check(phone)
        self.assertEqual(result.status, PASS, result.detail)
        self.assertFalse(phone.open)
        self.assertEqual(len(phone.taps()), 4)  # Fermer, « ? », Suivant, Fermer

    def test_a_next_that_does_not_step_fails(self):
        result, _ = self.run_check(GuidePhone(stuck_next=True))
        self.assertEqual(result.status, FAIL)
        self.assertIn("Fiche 2 sur 7", result.detail)

    def test_a_close_that_leaves_the_guide_fails(self):
        result, _ = self.run_check(GuidePhone(stuck_close=True))
        self.assertEqual(result.status, FAIL)
        self.assertIn("Gestes sur la carte", result.detail)


# The measures banner along the map's bottom edge: its cells, the fold button at their right, the
# unfold button the folded banner leaves; the Maps screen's settings link; the dashboard's close
# button at its top; the settings page's way to the calibration screen.
CELLS_B, HIDE_B, SHOW_B = "[53,1430][900,1547]", "[910,1430][1000,1547]", "[53,1490][500,1547]"
SETTINGS_B, DASH_CLOSE_B, CALIBRATE_B = "[28,1900][1050,2000]", "[940,60][1050,170]", "[28,600][1050,700]"


class DashboardPhone(RecordingDevice):
    """The Maps screen, its measures banner and dashboard, and the map settings page with its calibration screen.

    Each answers as the app's does: a tap on the banner's cells opens the
    dashboard, whose layer swallows the taps outside its ✕; « Afficher les
    mesures » and « Masquer les mesures » unfold and fold the banner;
    Android back closes the dashboard, then leaves the calibration screen,
    then the settings page. folded=True starts with the banner folded;
    stuck_back plays a back that leaves the dashboard open. cells is
    « open » for cells that open the dashboard, « dead » for cells whose
    tap opens nothing, « missing » for an unfolded banner without them,
    and « stuck » for an « Afficher les mesures » tap that unfolds nothing.
    level is the word of the calibration screen's accuracy line, None for
    a phone without a compass; « C'est bon » shows at « bonne ».
    """

    on = RecorderPhone.on

    def __init__(self, folded=False, stuck_back=False, level="moyenne", cells="open"):
        super().__init__()
        self.folded, self.stuck_back, self.level, self.cells = folded, stuck_back, level, cells
        self.page, self.dashboard = "maps", False
        #: « show » and « hide », one per tap that unfolded or folded the banner, in order.
        self.toggles: list[str] = []

    def screen_size(self):
        return 1080, 2400

    def reopen(self) -> list:
        """The Maps screen, as open_maps leaves it: the dashboard closed, the banner as it was left."""
        self.page, self.dashboard = "maps", False
        return self.dump()

    def dump(self, retries=3):
        nav = node(text="Navigation principale", rid="nav", bounds="[0,2094][1080,2337]")
        if self.page == "settings":
            return parse_dump(
                dump(
                    node(text="Réglages de la carte", bounds="[28,128][924,299]"),
                    node(text="Nord", bounds="[28,320][924,380]"),
                    node(text="Calibrer la boussole", cls=BUTTON, bounds=CALIBRATE_B),
                    node(text="Marche", bounds="[28,800][600,860]"),
                    node(text="Actif", bounds="[620,800][800,860]"),
                    nav,
                )
            )
        if self.page == "compass":
            if self.level is None:
                body = [node(text=maps.COMPASS_MISSING, bounds="[28,320][1050,400]")]
            else:
                body = [node(text=f"Précision : {self.level}", bounds="[28,320][1050,400]")]
                if self.level == "bonne":
                    body.append(node(text=maps.COMPASS_DONE, bounds="[28,1400][1050,1480]"))
            return parse_dump(dump(node(text="Calibrer la boussole", bounds="[28,128][924,299]"), *body, nav))
        if self.folded:
            banner = [node(text="Afficher les mesures", cls=BUTTON, bounds=SHOW_B)]
        else:
            banner = [
                node(desc="Ouvrir le tableau de bord", cls=BUTTON, bounds=CELLS_B),
                node(text="12", bounds="[60,1440][200,1500]"),
                node(text="Vitesse", bounds="[60,1500][200,1540]"),
                node(desc="Masquer les mesures Masquer les mesures", cls=BUTTON, bounds=HIDE_B),
            ]
            if self.cells == "missing":
                banner = banner[3:]
        layer = []
        if self.dashboard:
            layer = [
                node(text="Tableau de bord", bounds="[28,60][700,130]"),
                node(text="Marche", bounds="[28,130][700,170]"),
                node(text="✕", desc="Retour à la carte Retour à la carte", cls=BUTTON, bounds=DASH_CLOSE_B),
                node(text="Vitesse", bounds="[540,900][1050,950]"),
                node(text="12", bounds="[540,950][900,1100]"),
                node(text="km/h", bounds="[900,950][1050,1100]"),
                node(text="Altitude", bounds="[540,1150][1050,1200]"),
                node(text="Calibrer la boussole", cls=BUTTON, bounds="[28,2200][1050,2300]"),
            ]
        return parse_dump(
            dump(
                node(text="Cartes", bounds="[28,128][924,299]"),
                node(text="Map", bounds="[31,320][1047,1569]"),
                *banner,
                node(text="Sources de carte", cls=BUTTON, bounds="[548,1780][1050,1880]"),
                node(text="Réglages de la carte", cls=BUTTON, bounds=SETTINGS_B),
                nav,
                *layer,
            )
        )

    def adb(self, *args, timeout=30, check=True):
        if args == BACK:
            if self.dashboard:
                self.dashboard = self.stuck_back
            elif self.page == "compass":
                self.page = "settings"
            elif self.page == "settings":
                self.page = "maps"
        elif args[1:3] == ("input", "tap"):
            x, y = int(args[3]), int(args[4])
            if self.dashboard:
                if self.on(DASH_CLOSE_B, x, y):
                    self.dashboard = False
            elif self.page == "settings":
                if self.on(CALIBRATE_B, x, y):
                    self.page = "compass"
            elif self.page == "maps":
                if self.folded and self.on(SHOW_B, x, y):
                    if self.cells != "stuck":
                        self.folded = False
                        self.toggles.append("show")
                elif not self.folded and self.on(HIDE_B, x, y):
                    self.folded = True
                    self.toggles.append("hide")
                elif not self.folded and self.on(CELLS_B, x, y):
                    self.dashboard = self.cells == "open"
                elif self.on(SETTINGS_B, x, y):
                    self.page = "settings"
        return super().adb(*args, timeout=timeout, check=check)


class DashboardTest(unittest.TestCase):
    """The dashboard and the calibration screen: their labels, then tableau_de_bord and calibration_boussole."""

    def test_dashboard_constants_match_the_app(self):
        fr = (Path(__file__).resolve().parents[2] / "src/i18n/fr.ts").read_text(encoding="utf-8")
        self.assertIn(f'"map.dashboard.title": "{maps.DASHBOARD_TITLE}"', fr)
        self.assertIn('"map.measures.open": "Ouvrir le tableau de bord"', fr)
        self.assertIn(f'"map.compass.title": "{maps.COMPASS_TITLE}"', fr)
        self.assertIn(f'"map.compass.missing": "{maps.COMPASS_MISSING}"', fr)
        self.assertIn(f'"map.compass.done": "{maps.COMPASS_DONE}"', fr)
        self.assertIn(f'"map.settings.calibrate": "{maps.SETTINGS_CALIBRATE}"', fr)
        self.assertIn(f'"map.measure.speed": "{maps.MEASURE_SPEED}"', fr)
        for key, pattern in (
            ("measures.open", maps.MEASURES_OPEN),
            ("measures.show", maps.MEASURES_SHOW),
            ("measures.hide", maps.MEASURES_HIDE),
            ("dashboard.close", maps.DASHBOARD_CLOSE),
        ):
            label = re.search(rf'"map\.{re.escape(key)}": "([^"]+)"', fr).group(1)
            self.assertTrue(pattern.search(label), label)
            self.assertTrue(pattern.search(f"{label} {label}"), label)  # the title a WebView appends
        for key in ("unknown", "unreliable", "low", "medium", "high"):
            line = re.search(rf'"map\.compass\.accuracy_{key}": "([^"]+)"', fr).group(1)
            self.assertTrue(maps.COMPASS_ACCURACY.match(line), line)

    def test_compass_accuracy_reads_each_level(self):
        def read(text):
            return maps.compass_accuracy(parse_dump(dump(node(text=text))))

        self.assertEqual(read("Précision : bonne"), "bonne")
        self.assertEqual(read("Précision : en attente du capteur"), "en attente du capteur")
        self.assertEqual(read(maps.COMPASS_MISSING), "absente")
        self.assertIsNone(read(maps.COMPASS_TITLE))
        self.assertIsNone(maps.compass_accuracy([]))

    def test_inset_keeps_out_the_banner(self):
        self.assertEqual(maps.INSET[3], 0.3)

    def test_dashboard_shown_reads_its_title(self):
        phone = DashboardPhone()
        self.assertFalse(maps.dashboard_shown(phone.dump()))
        phone.dashboard = True
        self.assertTrue(maps.dashboard_shown(phone.dump()))

    def test_unfold_banner_says_whether_it_tapped_then_the_cells_open_the_dashboard(self):
        for folded in (False, True):
            with self.subTest(folded=folded):
                phone = DashboardPhone(folded=folded)
                with Clock().patch():
                    unfolded = maps.unfold_banner(phone)
                    nodes = maps.open_dashboard(phone)
                self.assertEqual(unfolded, folded)
                self.assertTrue(maps.dashboard_shown(nodes))
                self.assertEqual(phone.toggles, ["show"] if folded else [])

    def run_check(self, phone, name="tableau_de_bord"):
        ctx = Context("maps", phone, {})
        state = maps_scenario.MapsRun(ctx)
        logged = []
        with (
            Clock().patch(),
            mock.patch.object(maps, "open_maps", lambda d: d.reopen()),
            mock.patch.object(ctx, "log", side_effect=logged.append),
            mock.patch("builtins.print"),
        ):
            step = state.dashboard if name == "tableau_de_bord" else state.compass_calibration
            result = ctx.check(name, step)
        return result, ctx, logged

    def test_dashboard_opens_and_back_closes(self):
        phone = DashboardPhone()
        result, _, logged = self.run_check(phone)
        self.assertEqual(result.status, PASS, result.detail)
        self.assertFalse(phone.dashboard)
        self.assertEqual(phone.page, "maps")
        self.assertIn(BACK, phone.calls)
        self.assertEqual(phone.toggles, [])
        self.assertTrue(any("Vitesse" in line for line in logged), logged)

    def test_a_folded_banner_is_unfolded_then_folded_again(self):
        phone = DashboardPhone(folded=True)
        result, _, _ = self.run_check(phone)
        self.assertEqual(result.status, PASS, result.detail)
        self.assertEqual(phone.toggles, ["show", "hide"])
        self.assertTrue(phone.folded)

    def test_a_back_that_leaves_the_dashboard_open_fails(self):
        phone = DashboardPhone(stuck_back=True)
        result, _, _ = self.run_check(phone)
        self.assertEqual(result.status, FAIL)
        self.assertIn("Tableau de bord", result.detail)
        phone = DashboardPhone(stuck_back=True)
        state = maps_scenario.MapsRun(Context("maps", phone, {}))
        with (
            Clock().patch(),
            mock.patch.object(maps, "open_maps", lambda d: d.reopen()),
            mock.patch.object(state.ctx, "log"),
            self.assertRaises(UiError),
        ):
            state.dashboard()

    def test_a_banner_left_unfolded_is_a_manual_line(self):
        phone = DashboardPhone(folded=True, stuck_back=True)
        result, ctx, _ = self.run_check(phone)
        self.assertEqual(result.status, FAIL)
        self.assertIn("Tableau de bord", result.detail)
        self.assertTrue(any("« Masquer les mesures »" in item for item in ctx.manual_items), ctx.manual_items)

    def test_a_dashboard_that_never_opens_after_the_unfold_folds_the_banner_again(self):
        for cells in ("dead", "missing"):
            with self.subTest(cells=cells):
                phone = DashboardPhone(folded=True, cells=cells)
                result, ctx, _ = self.run_check(phone)
                self.assertEqual(result.status, FAIL)
                self.assertEqual(phone.toggles, ["show", "hide"])
                self.assertTrue(phone.folded)
                self.assertEqual(ctx.manual_items, [])

    def test_an_unfold_the_app_ignores_is_not_folded_again(self):
        phone = DashboardPhone(folded=True, cells="stuck")
        result, ctx, logged = self.run_check(phone)
        self.assertEqual(result.status, FAIL)
        self.assertEqual(phone.toggles, [])
        self.assertTrue(phone.folded)
        self.assertEqual(ctx.manual_items, [])
        self.assertTrue(any("déjà replié" in line or "already folded" in line for line in logged), logged)

    def test_calibration_logs_the_level_and_back_returns(self):
        for level, word in (("moyenne", "moyenne"), ("bonne", "bonne"), (None, "absente")):
            with self.subTest(level=level):
                phone = DashboardPhone(level=level)
                result, _, logged = self.run_check(phone, "calibration_boussole")
                self.assertEqual(result.status, PASS, result.detail)
                self.assertTrue(any(word in line for line in logged), logged)
                self.assertEqual(any("C'est bon" in line for line in logged), level == "bonne", logged)
                self.assertEqual(phone.page, "settings")
                self.assertEqual(phone.calls[-1], BACK)

    def test_a_calibration_screen_without_its_title_fails(self):
        phone = DashboardPhone()
        real_dump = phone.dump

        def without_title(retries=3):
            nodes = real_dump()
            if phone.page != "compass":
                return nodes
            return [n for n in nodes if n.text != maps.COMPASS_TITLE]

        phone.dump = without_title
        result, _, _ = self.run_check(phone, "calibration_boussole")
        self.assertEqual(result.status, FAIL)
        self.assertIn(maps.COMPASS_TITLE, result.detail)


class ScenarioTest(unittest.TestCase):
    def test_registered_and_run_by_default(self):
        self.assertIs(SCENARIOS["maps"], maps_scenario)
        self.assertIn("maps", DEFAULT)

    def test_checks_match_steps(self):
        self.assertEqual(len(maps_scenario.CHECKS), len(set(maps_scenario.CHECKS)))
        self.assertEqual(maps_scenario.CHECKS[-1], "notes_supprimees")
        self.assertEqual(
            maps_scenario.CHECKS[-6:-1],
            ("profil_auto", "reglages_carte", "guide_gestes", "tableau_de_bord", "calibration_boussole"),
        )
        ctx = mock.Mock()
        with mock.patch.object(maps_scenario.MapsRun, "restore_source"):
            maps_scenario.run(ctx)  # zip(strict=True) raises when CHECKS and the steps differ in length
        self.assertEqual(tuple(c.args[0] for c in ctx.check.call_args_list), maps_scenario.CHECKS)
        self.assertEqual(ctx.manual.call_count, len(maps_scenario.MANUAL))
        self.assertTrue(any("geo_track" in fr and "geo_track" in en for fr, en in maps_scenario.MANUAL))
        self.assertTrue(any("GPX" in fr and "GPX" in en for fr, en in maps_scenario.MANUAL))
        self.assertTrue(any("paysage" in fr and "landscape" in en for fr, en in maps_scenario.MANUAL))
        self.assertTrue(any("bonne" in fr and "good" in en for fr, en in maps_scenario.MANUAL))
        self.assertTrue(any("0 km/h" in fr and "0 km/h" in en for fr, en in maps_scenario.MANUAL))
        self.assertTrue(any("calibration" in fr and "calibration" in en for fr, en in maps_scenario.MANUAL))
        self.assertTrue(
            any("⋯" in fr and "⋯" in en and "KML" in fr and "KML" in en for fr, en in maps_scenario.MANUAL)
        )
        self.assertTrue(any("appli de carte" in fr and "map app" in en for fr, en in maps_scenario.MANUAL))
        self.assertFalse(any("Exporter en GPX" in fr or "Export as GPX" in en for fr, en in maps_scenario.MANUAL))

    def test_map_gestures_are_one_manual_line(self):
        # `input` injects a single pointer: the 2- and 3-finger gestures are left to a person.
        lines = [item for item in maps_scenario.MANUAL if "3 doigts" in item[0]]
        self.assertEqual(len(lines), 1, maps_scenario.MANUAL)
        french, english = lines[0]
        for word in ("incline", "ne font rien", "toucher à 2 doigts dézoome", "toucher à 3 doigts", "recentre"):
            self.assertIn(word, french)
        for word in ("tilt", "do nothing", "2-finger tap zooms out", "3-finger tap", "recenters"):
            self.assertIn(word, english)
        for gone in ("profil", "nord", "bascule"):
            self.assertNotIn(gone, french)
        for gone in ("profile", "north"):
            self.assertNotIn(gone, english)
        self.assertNotIn("inclinaison_3_doigts", maps_scenario.CHECKS)

    def test_recording_checks_skip_when_a_recording_ran_before(self):
        run = maps_scenario.MapsRun.__new__(maps_scenario.MapsRun)
        run.recording_before = True
        with self.assertRaises(ScenarioSkipped):
            run.refuse_when_recording()


class TrackSheetTest(unittest.TestCase):
    def test_sheet_rows_are_the_button_labels(self):
        nodes = parse_dump(
            dump(
                node(text="Trace", cls="android.view.View"),
                node(text="Dans la note « UIA trace 1 »", cls=BUTTON),
                node(text="Déplacer vers une autre note…", cls=BUTTON),
                node(desc="Annuler", cls=BUTTON),
            )
        )
        self.assertEqual(
            maps.sheet_rows(nodes),
            ["Dans la note « UIA trace 1 »", "Déplacer vers une autre note…", "Annuler"],
        )

    def test_sheet_rows_read_menu_items(self):
        # The WebView reads a row of role="menuitem" as android.view.MenuItem, not as a Button.
        nodes = parse_dump(
            dump(
                node(text="Dans la note « Visite »", cls="android.view.MenuItem"),
                node(text="Déplacer vers une autre note…", cls="android.view.MenuItem"),
                node(text="Trace", cls="android.view.View"),
                node(text="Annuler", cls=BUTTON),
            )
        )
        self.assertEqual(
            maps.sheet_rows(nodes),
            ["Dans la note « Visite »", "Déplacer vers une autre note…", "Annuler"],
        )

    def test_in_note_title_reads_the_row(self):
        self.assertEqual(maps.in_note_title(["Renommer", "📒 Dans la note « Trajet 2 janv. » ›"]), "Trajet 2 janv.")
        self.assertIsNone(maps.in_note_title(["Renommer", maps.TRACK_MOVE]))

    def test_move_confirm_expected_reads_the_first_sentence(self):
        message = (
            "Elle quitte « A » et s'ajoute à la fin de « B », avec la même identité : rien n'est copié.\n\n"
            "Dans Odoo, tout change à la prochaine synchro des deux notes."
        )
        self.assertTrue(maps.move_confirm_expected(message, "A", "B"))
        self.assertFalse(maps.move_confirm_expected(message, "B", "A"))

    def test_scenario_lists_the_check(self):
        self.assertIn("menu_trace", maps_scenario.CHECKS)
        self.assertEqual(maps_scenario.CHECKS.index("menu_trace"), maps_scenario.CHECKS.index("partage_trace") + 1)

    def test_track_menu_skips_without_both_notes(self):
        run = maps_scenario.MapsRun.__new__(maps_scenario.MapsRun)
        run.ctx = mock.Mock()
        run.note_title = "UIA trace 1"
        for with_track, notes in ((False, ["Visite", "UIA trace 1"]), (True, ["UIA trace 1"])):
            run.note_with_track, run.notes = with_track, notes
            with self.assertRaises(ScenarioSkipped):
                run.track_menu()
        run.ctx.device.assert_not_called()

    def test_labels_hold_reads_text_and_content_desc(self):
        # A node can carry a visible text and a different aria-label: either one names the control.
        by_text = parse_dump(dump(node(text=maps.TRACK_WHERE, desc="Inspecteur", cls=BUTTON)))
        by_desc = parse_dump(dump(node(text="ℹ", desc=maps.TRACK_WHERE, cls=BUTTON)))
        self.assertTrue(maps.labels_hold(by_text, maps.TRACK_WHERE))
        self.assertTrue(maps.labels_hold(by_desc, maps.TRACK_WHERE))
        self.assertFalse(maps.labels_hold(parse_dump(dump(node(text="Renommer", cls=BUTTON))), maps.TRACK_WHERE))

    def test_sheet_offers_reads_only_rows(self):
        row_desc = parse_dump(dump(node(text="", desc=maps.TRACK_WHERE, cls="android.view.MenuItem")))
        heading = parse_dump(dump(node(text=maps.TRACK_WHERE, cls="android.view.View")))
        self.assertTrue(maps.sheet_offers(row_desc, maps.TRACK_WHERE))
        self.assertFalse(maps.sheet_offers(heading, maps.TRACK_WHERE))

    def test_where_named_is_the_inspector_label(self):
        self.assertEqual(maps.WHERE_NAMED.format(title="Trajet 2 janv."), "Où est « Trajet 2 janv. » ?")

    MENU = node(desc="Actions de la trace Trajet 17 déc.", cls=BUTTON)

    def track_menu_run(self, entry: list[str], sheet: list[str] | None = None):
        """A MapsRun whose note shows entry (the screen under the ⋯) and, once the ⋯ is tapped, sheet.

        The device is a Mock whose wait_dump answers entry then sheet, and whose dump answers the
        sheet followed by its « Annuler », for close_track_sheet.
        """
        run = maps_scenario.MapsRun.__new__(maps_scenario.MapsRun)
        run.ctx = mock.Mock()
        run.note_title, run.notes, run.note_with_track = "UIA trace 1", ["UIA trace 1", "Trajet 2 janv."], True
        answers = [parse_dump(dump(*entry))]
        if sheet is not None:
            answers.append(parse_dump(dump(*sheet, node(text=maps.SHEET_CANCEL, cls=BUTTON))))
            run.ctx.device.dump.return_value = answers[-1]
        run.ctx.device.wait_dump.side_effect = answers
        return run

    def navigation(self):
        """Patches the navigation helpers of uia.app the scenario calls; returns the context manager."""
        return mock.patch.multiple(
            maps_scenario.app,
            reset_to_home=mock.DEFAULT,
            open_notes_list=mock.DEFAULT,
            open_note=mock.DEFAULT,
            tap_in_view=mock.DEFAULT,
        )

    def test_track_menu_fails_when_the_entry_still_shows_where(self):
        for where in (node(text=maps.TRACK_WHERE, cls=BUTTON), node(text="ℹ", desc=maps.TRACK_WHERE, cls=BUTTON)):
            run = self.track_menu_run([self.MENU, where])
            with self.navigation() as patched, self.assertRaises(UiError) as caught:
                run.track_menu()
            self.assertIn("encore sur l'entrée de trace", str(caught.exception))
            patched["tap_in_view"].assert_not_called()  # the ⋯ is never opened

    def test_track_menu_fails_when_the_sheet_lacks_where(self):
        sheet = [
            node(text=maps.TRACK_RENAME, cls="android.view.MenuItem"),
            node(text=maps.TRACK_MOVE, cls="android.view.MenuItem"),
            # The label in a heading, not in a row, does not count.
            node(text=maps.TRACK_WHERE, cls="android.view.View"),
        ]
        run = self.track_menu_run([self.MENU], sheet)
        with self.navigation() as patched, self.assertRaises(UiError) as caught:
            run.track_menu()
        self.assertIn(f"« {maps.TRACK_WHERE} » absent de la feuille", str(caught.exception))
        patched["tap_in_view"].assert_called_once_with(run.ctx.device, desc="Actions de la trace Trajet 17 déc.")
        run.ctx.device.tap.assert_called_once()  # « Annuler », nothing chosen

    def test_track_menu_reads_where_in_a_row_content_desc(self):
        # A row named by its aria-label alone passes the « Où est » check; the run stops at the next one.
        sheet = [
            node(text=maps.TRACK_RENAME, cls="android.view.MenuItem"),
            node(text="", desc=maps.TRACK_WHERE, cls="android.view.MenuItem"),
        ]
        run = self.track_menu_run([self.MENU], sheet)
        with self.navigation(), self.assertRaises(UiError) as caught:
            run.track_menu()
        self.assertIn(f"« {maps.TRACK_MOVE} » absent de la feuille", str(caught.exception))

    def test_manual_lists_the_move_in_odoo_and_the_why_sheet(self):
        self.assertTrue(
            any("Déplacer vers une autre note" in fr and "Move to another note" in en for fr, en in maps_scenario.MANUAL)
        )
        self.assertTrue(any("Pourquoi cette trace attend" in fr and "[track]" in en for fr, en in maps_scenario.MANUAL))

    def test_move_query_is_the_typable_start_of_the_title(self):
        # The picker's search ignores case and accents: the folded title finds the note.
        self.assertEqual(maps.move_query("Trajet 17 déc. 2026, 03:45"), "Trajet 17 dec. 2026, 03:45")
        # A character `input text` cannot type even folded ends the query.
        self.assertEqual(maps.move_query("Trajet 2 janv.\u202f03:45"), "Trajet 2 janv.")
        self.assertEqual(maps.move_query("UIA trace 1"), "UIA trace 1")

    def test_move_search_field_and_row_follow_the_picker(self):
        nodes = parse_dump(
            dump(
                node(text="UIA trace 1", rid="note__title", cls="android.widget.EditText"),
                node(desc="Actions de la trace Trajet 17 déc. 2026, 03:45", cls=BUTTON),
                node(text="Choisir une note", cls="android.view.View"),
                node(text="Trajet 17 dec", cls="android.widget.EditText"),
                node(text="＋ Nouvelle note", cls=BUTTON),
                node(text="📒 Trajet 17 déc. 2026, 03:45 17 déc. 2026", cls="android.view.MenuItem"),
                node(text="Annuler", cls=BUTTON),
            )
        )
        field = maps.move_search_field(nodes)
        self.assertEqual(field.text, "Trajet 17 dec")
        row = maps.move_picker_row(nodes, "Trajet 17 déc. 2026, 03:45")
        self.assertEqual(row.text, "📒 Trajet 17 déc. 2026, 03:45 17 déc. 2026")
        self.assertIsNone(maps.move_picker_row(nodes, "Chantier"))

    def test_move_search_field_by_its_label(self):
        nodes = parse_dump(
            dump(
                node(text="", desc="Rechercher une note", cls="android.widget.EditText"),
                node(text="Visite", cls="android.widget.EditText"),
            )
        )
        self.assertEqual(maps.move_search_field(nodes).content_desc, maps.MOVE_SEARCH)
        self.assertIsNone(maps.move_search_field(parse_dump(dump(node(text="Visite", cls=BUTTON)))))
        self.assertIsNone(maps.move_picker_row(parse_dump(dump(node(text="Visite", cls=BUTTON))), "Visite"))


if __name__ == "__main__":
    unittest.main()
