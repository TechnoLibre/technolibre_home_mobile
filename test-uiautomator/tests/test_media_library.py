"""Offline tests of the media_library scenario and its helpers: no phone, no adb.

The labels are checked against src/i18n/fr.ts, so a renamed string fails
here before a run. The dumps are invented screens built here, shaped like
the roots page, the albums page and an album; the adb commands are read
from a recording device that answers nothing.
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

from test_bench_setup import RecordingDevice, Scrolling, dump, node  # noqa: E402
from test_domdump import el, page_nodes, text  # noqa: E402

from scenarios import DEFAULT, SCENARIOS  # noqa: E402
from scenarios import media_library as scenario  # noqa: E402
from uia import media_library  # noqa: E402
from uia.errors import ScenarioSkipped, UiError  # noqa: E402
from uia.nodes import parse_dump  # noqa: E402

FR = (ROOT.parent / "src" / "i18n" / "fr.ts").read_text(encoding="utf-8")
STAMP = "20260101-120000"


def fr_value(key: str) -> str:
    """The French text of key in src/i18n/fr.ts; fails the test when the key is absent."""
    m = re.search(rf'^\s*"{re.escape(key)}": "((?:[^"\\]|\\.)*)",?$', FR, re.MULTILINE)
    if m is None:
        raise AssertionError(f"{key} absent from fr.ts")
    return m.group(1)


def box(checkable: bool, checked: bool = False) -> str:
    flags = f'checkable="{str(checkable).lower()}" checked="{str(checked).lower()}"'
    return node(rid="media-source-phone", cls="android.widget.CheckBox", extra=flags)


def roots_page(box_xml: str, loaded: bool = True) -> str:
    """A roots page holding the box and « Ajouter un dossier »; loaded adds the empty note the read shows."""
    parts = [box_xml, node(media_library.ADD_LABEL, rid="media-root-add")]
    if loaded:
        parts.append(node(fr_value("media.roots.empty"), rid="media-roots-empty"))
    return dump(*parts)


class Replaying(Scrolling):
    """A Scrolling device whose latest dump repeats once the given ones are used up."""

    def dump(self, retries=3):
        return parse_dump(self.dumps.pop(0) if len(self.dumps) > 1 else self.dumps[0])


class LabelsTest(unittest.TestCase):
    def test_labels_are_the_app_strings(self):
        self.assertTrue(fr_value("media.roots.limits").startswith(media_library.LIMITS_START))
        self.assertEqual(fr_value("media.roots.add"), media_library.ADD_LABEL)
        self.assertEqual(fr_value("options.media_library"), media_library.ROW_TITLE)
        self.assertIn(media_library.SEARCH, fr_value("options.keywords.media-library").split())
        self.assertEqual(
            media_library.EMPTY_NOTES, (fr_value("media.albums.empty_roots"), fr_value("media.albums.empty"))
        )


class WavTest(unittest.TestCase):
    def test_one_second_of_silence(self):
        data = media_library.wav_silence()
        self.assertEqual(len(data), 44 + 8000 * 2)
        self.assertEqual(len(data), 16044)
        self.assertEqual(data[:4], b"RIFF")
        self.assertEqual(data[8:12], b"WAVE")
        self.assertEqual(set(data[44:]), {0})

    def test_header_says_pcm_16_bit_mono(self):
        data = media_library.wav_silence(500, 8000)
        (riff_size,) = struct.unpack("<I", data[4:8])
        self.assertEqual(riff_size, len(data) - 8)
        fmt, channels, rate, _, _, bits = struct.unpack("<HHIIHH", data[20:36])
        self.assertEqual((fmt, channels, rate, bits), (1, 1, 8000, 16))
        self.assertEqual(data[36:40], b"data")
        self.assertEqual(struct.unpack("<I", data[40:44])[0], 4000 * 2)


class AlbumDirTest(unittest.TestCase):
    def test_album_dir(self):
        self.assertEqual(media_library.album_dir(STAMP), "/sdcard/Music/UIA media 20260101-120000")

    def test_own_album_dir(self):
        self.assertTrue(media_library.is_own_album_dir(media_library.album_dir(STAMP)))
        self.assertFalse(media_library.is_own_album_dir("/sdcard/Music"))
        self.assertFalse(media_library.is_own_album_dir("/sdcard/Music/UIA media 20260101-120000/.."))
        self.assertFalse(media_library.is_own_album_dir("/sdcard/Music/Example"))
        self.assertFalse(media_library.is_own_album_dir("/sdcard/Music/UIA media 20260101-120000\n"))


def track_button(i: int, title: str, length: str = "0:01") -> dict:
    """A DOM snapshot of the album page's track button i, shaped as its template renders it."""
    base = f"media-track-{i}"
    return el(
        "button",
        el("span", text("🎵"), attrs={"role": "img", "id": f"{base}-kind", "aria-label": "Audio"}, display="inline"),
        el(
            "span",
            el("span", text(title), attrs={"id": base}, display="inline"),
            el("span", text("Example Artist"), attrs={"id": f"{base}-artist"}, display="inline"),
            display="block",
        ),
        el("span", text(length), attrs={"id": f"{base}-length"}, display="inline"),
        attrs={
            "id": f"media-track-btn-{i}",
            "type": "button",
            "aria-labelledby": base,
            "aria-describedby": f"{base}-kind {base}-artist {base}-length",
        },
        lb=title,
        fo=1,
        display="flex",
    )


class DumpTest(unittest.TestCase):
    def test_track_labels_in_index_order(self):
        button = "android.widget.Button"
        nodes = parse_dump(
            dump(
                node(rid="media-track-btn-1", desc="10 - Dix", cls=button),
                node(rid="media-track-btn-0", desc="2 - Deux", cls=button),
                node("Example Artist", rid=""),
            )
        )
        self.assertEqual(media_library.track_labels(nodes), ["2 - Deux", "10 - Dix"])

    def test_track_labels_past_ten_by_value(self):
        nodes = parse_dump(dump(node(rid="media-track-btn-10", desc="b"), node(rid="media-track-btn-9", desc="a")))
        self.assertEqual(media_library.track_labels(nodes), ["a", "b"])

    def test_track_labels_read_a_name_given_as_text(self):
        nodes = parse_dump(dump(node("2 - Deux", rid="media-track-btn-0")))
        self.assertEqual(media_library.track_labels(nodes), ["2 - Deux"])

    def test_track_labels_from_the_album_page_as_the_dom_read_dumps_it(self):
        # A button keeps no child: the title span media-track-<i> leaves the dump, the button's name stays
        rows = el("ol", el("li", track_button(0, "2 - Deux")), el("li", track_button(1, "10 - Dix")))
        nodes = page_nodes(el("body", rows))
        self.assertFalse([n for n in nodes if n.resource_id == "media-track-0"])
        buttons = [n for n in nodes if n.resource_id.startswith("media-track-btn-")]
        self.assertEqual([n.class_name for n in buttons], ["android.widget.Button"] * 2)
        self.assertEqual(media_library.track_labels(nodes), ["2 - Deux", "10 - Dix"])

    def test_play_disabled(self):
        play = 'enabled="false"'
        self.assertIs(media_library.play_disabled(parse_dump(dump(node("Lire", rid="media-play", extra=play)))), True)
        self.assertIs(media_library.play_disabled(parse_dump(dump(node("Lire", rid="media-play")))), False)
        self.assertIsNone(media_library.play_disabled(parse_dump(dump(node("Lire")))))

    def test_phone_source_on(self):
        self.assertIsNone(media_library.phone_source_on(parse_dump(dump(box(checkable=False)))))
        self.assertIs(media_library.phone_source_on(parse_dump(dump(box(True, checked=True)))), True)
        self.assertIs(media_library.phone_source_on(parse_dump(dump(box(True, checked=False)))), False)
        self.assertIsNone(media_library.phone_source_on(parse_dump(dump(node("Tous les médias du téléphone")))))

    def test_limits_text_read_under_the_section(self):
        section = (
            '<node text="" resource-id="media-roots-limits" class="android.view.View" package="ca.erplibre.home" '
            'content-desc="" bounds="[0,200][1080,900]">'
            + node("Ce qu'Android laisse choisir")
            + node(fr_value("media.roots.limits"))
            + "</node>"
        )
        nodes = parse_dump(dump(section, node(rid="media-root-add")))
        self.assertTrue(media_library.limits_shown(nodes))
        self.assertFalse(media_library.limits_shown(parse_dump(dump(node(fr_value("media.roots.limits"))))))

    def test_roots_loaded(self):
        self.assertFalse(media_library.roots_loaded(parse_dump(roots_page(box(True), loaded=False))))
        self.assertTrue(media_library.roots_loaded(parse_dump(roots_page(box(True)))))
        listed = dump(box(True), node(rid="media-roots-list", cls="android.widget.ListView"))
        self.assertTrue(media_library.roots_loaded(parse_dump(listed)))

    def test_albums_state(self):
        self.assertEqual(media_library.albums_state(parse_dump(dump(node(rid="media-search")))), "listed")
        empty = media_library.EMPTY_NOTES[0]
        self.assertEqual(media_library.albums_state(parse_dump(dump(node(empty)))), "empty")
        self.assertIsNone(media_library.albums_state(parse_dump(dump(node(rid="media-open-roots")))))


class PhoneCommandsTest(unittest.TestCase):
    def test_remove_refuses_a_foreign_path_and_runs_nothing(self):
        d = RecordingDevice()
        for path in ("/sdcard/Music", "/sdcard/Music/UIA media 20260101-120000/..", "/sdcard/Music/Example"):
            with self.assertRaises(UiError):
                media_library.remove_album(d, path)
        self.assertEqual(d.calls, [])

    def test_remove_quotes_its_own_path(self):
        d = RecordingDevice()
        media_library.remove_album(d, media_library.album_dir(STAMP))
        self.assertEqual(d.calls, [("shell", "rm", "-rf", "'/sdcard/Music/UIA media 20260101-120000'")])

    def test_push_writes_the_two_tracks(self):
        d = RecordingDevice()
        path = media_library.push_album(d, STAMP)
        self.assertEqual(path, media_library.album_dir(STAMP))
        self.assertEqual(d.calls[0], ("shell", "mkdir", "-p", "'/sdcard/Music/UIA media 20260101-120000'"))
        pushed = [c[2] for c in d.calls if c[0] == "push"]
        self.assertEqual(pushed, [f"{path}/2 - Deux.wav", f"{path}/10 - Dix.wav"])

    def test_media_scan_broadcasts_each_track(self):
        d = RecordingDevice()
        media_library.media_scan(d, media_library.album_dir(STAMP))
        self.assertEqual(
            d.calls,
            [
                (
                    "shell",
                    "am",
                    "broadcast",
                    "-a",
                    "android.intent.action.MEDIA_SCANNER_SCAN_FILE",
                    "-d",
                    f"file:///sdcard/Music/UIA%20media%2020260101-120000/{name}",
                )
                for name in ("2%20-%20Deux.wav", "10%20-%20Dix.wav")
            ],
        )


class FakeContext:
    """The parts of runner.Context the scenario's steps use: the device, the log and the manual lines."""

    def __init__(self, device):
        self.device = device
        self.lines: list[str] = []
        self.manual_items: list[str] = []

    def log(self, message: str) -> None:
        self.lines.append(message)

    def manual(self, item: str) -> None:
        self.manual_items.append(item)


class PhoneAlbumGuardTest(unittest.TestCase):
    """album_telephone writes nothing on the phone unless the phone source reads on."""

    def run_with_box(self, box_xml: str) -> tuple[RecordingDevice, FakeContext]:
        d = RecordingDevice()
        ctx = FakeContext(d)
        roots = parse_dump(dump(box_xml))
        with mock.patch.object(media_library, "open_roots", return_value=roots):
            with self.assertRaises(ScenarioSkipped):
                scenario.MediaLibraryRun(ctx).phone_album()
        return d, ctx

    def test_source_off_skips_and_pushes_nothing(self):
        d, ctx = self.run_with_box(box(True, checked=False))
        self.assertEqual(d.calls, [])
        self.assertEqual(len(ctx.manual_items), 1)
        self.assertIn("Tous les médias du téléphone", ctx.manual_items[0])
        self.assertIn("activer une fois", ctx.manual_items[0])

    def test_unreadable_box_skips_and_pushes_nothing(self):
        d, ctx = self.run_with_box(box(checkable=False))
        self.assertEqual(d.calls, [])
        self.assertEqual(len(ctx.manual_items), 1)
        self.assertIn("lecture DOM", ctx.manual_items[0])
        self.assertIn("si la case est cochée", ctx.manual_items[0])
        self.assertNotIn("activer", ctx.manual_items[0])


class OpenRootsTest(unittest.TestCase):
    """open_roots reads the box only once the page has read its roots."""

    def run_phone_album(self, dumps: list[str], rescan_error: Exception) -> tuple[Replaying, FakeContext]:
        """phone_album over dumps of the roots page, the Options steps faked, rescan raising rescan_error."""
        d = Replaying(dumps)
        ctx = FakeContext(d)
        row = parse_dump(dump(node(rid=media_library.ROW_ID)))
        with (
            mock.patch.object(media_library.app, "reset_to_home", return_value=[]),
            mock.patch.object(media_library.options, "open_page", return_value=[]),
            mock.patch.object(media_library.options, "search", return_value=row),
            mock.patch.object(media_library.options, "open_row", return_value=[]),
            mock.patch.object(media_library, "rescan", side_effect=rescan_error),
            mock.patch("time.sleep"),
            self.assertRaises(type(rescan_error)),
        ):
            scenario.MediaLibraryRun(ctx).phone_album()
        return d, ctx

    def test_box_read_after_the_roots_load_pushes(self):
        before = roots_page(box(True, checked=False), loaded=False)
        after = roots_page(box(True, checked=True))
        d, _ = self.run_phone_album([before, before, after], UiError("rescan"))
        pushed = [c[2].rsplit("/", 1)[-1] for c in d.calls if c[0] == "push"]
        self.assertEqual(pushed, list(media_library.TRACK_FILES))
        self.assertEqual(d.dumps, [after])
        removed = [c for c in d.calls if c[:2] == ("shell", "rm")]
        self.assertEqual(len(removed), 1)

    def test_unloaded_page_times_out_instead_of_skipping(self):
        before = roots_page(box(True, checked=False), loaded=False)
        d = Replaying([before])
        row = parse_dump(dump(node(rid=media_library.ROW_ID)))
        clock = iter(range(0, 1000, 5))
        with (
            mock.patch.object(media_library.app, "reset_to_home", return_value=[]),
            mock.patch.object(media_library.options, "open_page", return_value=[]),
            mock.patch.object(media_library.options, "search", return_value=row),
            mock.patch.object(media_library.options, "open_row", return_value=[]),
            mock.patch.object(media_library.time, "monotonic", side_effect=lambda: next(clock)),
            mock.patch("time.sleep"),
            self.assertRaises(UiError),
        ):
            media_library.open_roots(d)


class TakeBackTest(unittest.TestCase):
    """take_back: a failed removal names the folder; a failed rescan after it asks only for « Rebalayer »."""

    PATH = media_library.album_dir(STAMP)

    def test_failed_removal_names_the_folder_and_stops(self):
        ctx = FakeContext(RecordingDevice())
        with (
            mock.patch.object(media_library, "remove_album", side_effect=UiError("rm")),
            mock.patch.object(media_library, "media_scan") as scan,
        ):
            scenario.MediaLibraryRun(ctx).take_back(self.PATH)
        scan.assert_not_called()
        self.assertEqual(len(ctx.manual_items), 1)
        self.assertIn(self.PATH, ctx.manual_items[0])
        self.assertIn("rm -r", ctx.manual_items[0])

    def test_failed_rescan_after_a_removal_asks_only_to_rescan(self):
        ctx = FakeContext(RecordingDevice())
        with (
            mock.patch.object(media_library, "remove_album"),
            mock.patch.object(media_library, "media_scan"),
            mock.patch.object(media_library, "open_roots", return_value=[]),
            mock.patch.object(media_library, "rescan", side_effect=UiError("timeout")),
            mock.patch("time.sleep"),
        ):
            scenario.MediaLibraryRun(ctx).take_back(self.PATH)
        self.assertEqual(len(ctx.manual_items), 1)
        self.assertIn("Rebalayer", ctx.manual_items[0])
        self.assertNotIn(self.PATH, ctx.manual_items[0])
        self.assertNotIn("rm -r", ctx.manual_items[0])
        self.assertIn(f"retiré : {self.PATH}", ctx.lines)


class ScenarioTest(unittest.TestCase):
    def test_registered_and_default(self):
        self.assertIs(SCENARIOS["media_library"], scenario)
        self.assertIn("media_library", DEFAULT)

    def test_interface(self):
        self.assertEqual(scenario.NAME, "media_library")
        self.assertEqual(
            scenario.TITLE, ("Bibliothèque média : dossiers, albums, détail", "Media library: folders, albums, detail")
        )
        self.assertEqual(scenario.CHECKS, ("ligne_options", "raccourci", "album_telephone"))
        self.assertEqual(media_library.TRACK_LABELS, ["2 - Deux", "10 - Dix"])


if __name__ == "__main__":
    unittest.main()
