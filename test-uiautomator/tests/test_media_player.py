"""Offline tests of the media_player scenario and its helpers: no phone, no adb.

The dumpsys outputs are invented texts written here, shaped like
``dumpsys media_session`` and ``dumpsys notification``; the screens are
invented dumps of the mini-player. The labels are checked against
src/i18n/fr.ts, so a renamed string fails here before a run.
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

from test_bench_setup import RecordingDevice, dump, node  # noqa: E402
from test_media_library import STAMP, FakeContext, box, fr_value  # noqa: E402

from scenarios import DEFAULT, SCENARIOS  # noqa: E402
from scenarios import media_player as scenario  # noqa: E402
from uia import media_library, media_player  # noqa: E402
from uia.errors import ScenarioSkipped  # noqa: E402
from uia.nodes import parse_dump  # noqa: E402

PKG = "ca.erplibre.home"


def sessions(first: str, second: str) -> str:
    """A ``dumpsys media_session`` text of two sessions, another app's then the app's, with the given state values."""
    return f"""MEDIA SESSION SERVICE (dumpsys media_session)

Record for full_user=0
  Sessions Stack - have 2 sessions:
    com.example.other/ExampleSession (userId=0)
      ownerPid=1001, ownerUid=10001, userId=0
      package=com.example.other
      launchIntent=null
      active=true
      state=PlaybackState {{state={first}, position=0, buffered position=0, speed=1.0, error=null}}
      metadata: size=0, description=null
    {PKG}/androidx.media3.session.id. (userId=0)
      ownerPid=1002, ownerUid=10002, userId=0
      package={PKG}
      launchIntent=PendingIntent{{1234: PendingIntentRecord{{5678 {PKG} startActivity}}}}
      active=true
      state=PlaybackState {{state={second}, position=4200, buffered position=0, speed=0.0, error=null}}
      metadata: size=6, description=2 - Deux, null, null
"""


def notifications(channel: str, pkg: str = PKG) -> str:
    """A ``dumpsys notification`` text holding one record of pkg on channel."""
    return f"""Current Notification Manager state:
  Notification List:
    NotificationRecord(0x0abc1234: pkg={pkg} user=UserHandle{{0}} id=9401 tag=null importance=2 key=0|{pkg}|9401|null|10002: Notification(channel={channel} shortcut=null contentView=null vis=PUBLIC))
      uid=10002 userId=0
      flags=NO_CLEAR|FOREGROUND_SERVICE
      mChannel=NotificationChannel{{mId='{channel}', mName=Example, mImportance=2}}
"""


class FakeShell(RecordingDevice):
    """A RecordingDevice whose ``dumpsys media_session`` answers the given texts in turn, the last one repeating."""

    def __init__(self, answers: list[str]):
        super().__init__()
        self.answers = list(answers)
        self.asked = 0

    def shell(self, *args, timeout=30, check=True):
        self.calls.append(("shell", *args))
        self.asked += 1
        return self.answers.pop(0) if len(self.answers) > 1 else self.answers[0]


class SessionStateTest(unittest.TestCase):
    def test_state_of_each_package(self):
        text = sessions("3", "2")
        self.assertEqual(media_player.session_state(text, PKG), 2)
        self.assertEqual(media_player.session_state(text, "com.example.other"), 3)
        self.assertIsNone(media_player.session_state(text, "com.example.none"))

    def test_state_written_with_its_name(self):
        text = sessions("PLAYING(3)", "PAUSED(2)")
        self.assertEqual(media_player.session_state(text, PKG), 2)
        self.assertEqual(media_player.session_state(text, "com.example.other"), 3)

    def test_state_stops_at_the_next_package(self):
        text = "    package=com.example.none\n      active=false\n" + sessions("3", "2")
        self.assertIsNone(media_player.session_state(text, "com.example.none"))

    def test_package_matched_whole(self):
        self.assertIsNone(media_player.session_state(sessions("3", "2"), "ca.erplibre"))

    def test_state_line(self):
        line = media_player.state_line(sessions("3", "PAUSED(2)"), PKG)
        self.assertEqual(
            line, "state=PlaybackState {state=PAUSED(2), position=4200, buffered position=0, speed=0.0, error=null}"
        )
        self.assertIsNone(media_player.state_line("", PKG))


class TrackLengthTest(unittest.TestCase):
    def test_the_album_outlasts_the_checks(self):
        self.assertEqual(len(media_library.wav_silence(media_player.TRACK_MS)), 44 + 120 * 8000 * 2)
        self.assertEqual(len(media_library.wav_silence(media_player.TRACK_MS)), 1_920_044)
        # ResumePolicy.END_MARGIN_MS: a shorter file would read as the album's end
        self.assertGreater(media_player.TRACK_MS, 5_000)

    def test_push_album_writes_files_of_the_length_asked(self):
        d = RecordingDevice()
        with mock.patch.object(media_library, "wav_silence", wraps=media_library.wav_silence) as wav:
            media_library.push_album(d, STAMP, ms=media_player.TRACK_MS)
            media_library.push_album(d, STAMP)
        self.assertEqual([c.args[0] for c in wav.call_args_list], [media_player.TRACK_MS, 1000])


class NotificationTest(unittest.TestCase):
    def test_media_channel(self):
        self.assertEqual(media_player.CHANNEL, "erplibre_media")
        self.assertTrue(media_player.has_media_notification(notifications("erplibre_media"), PKG))

    def test_another_channel_or_package(self):
        self.assertFalse(media_player.has_media_notification(notifications("erplibre_track"), PKG))
        self.assertFalse(media_player.has_media_notification(notifications("erplibre_media", "com.example.other"), PKG))
        self.assertFalse(media_player.has_media_notification("", PKG))


class MiniPlayerTest(unittest.TestCase):
    def test_labels_are_the_app_strings(self):
        self.assertEqual(media_player.PAUSE_LABEL, fr_value("media.player.pause"))
        self.assertEqual(media_player.PLAY_LABEL, fr_value("media.player.play"))

    def test_mini_title(self):
        shown = f"2 - Deux · UIA media {STAMP}"
        self.assertEqual(media_player.mini_title(parse_dump(dump(node(shown, rid="media-mini-open")))), shown)
        named = "Ouvrir le lecteur : 2 - Deux"
        self.assertEqual(media_player.mini_title(parse_dump(dump(node(rid="media-mini-open", desc=named)))), named)
        self.assertIsNone(media_player.mini_title(parse_dump(dump(node(shown)))))

    def test_mini_playing(self):
        def toggle(desc: str) -> list:
            return parse_dump(dump(node("⏸", rid="media-mini-toggle", desc=desc)))

        self.assertIs(media_player.mini_playing(toggle("Pause")), True)
        self.assertIs(media_player.mini_playing(toggle("Lire")), False)
        self.assertIsNone(media_player.mini_playing(toggle("")))
        self.assertIsNone(media_player.mini_playing(parse_dump(dump(node("Pause")))))


class WaitStateTest(unittest.TestCase):
    def test_returns_once_the_state_is_reached(self):
        d = FakeShell([sessions("3", "6"), sessions("3", "3")])
        with mock.patch("time.sleep"):
            self.assertEqual(media_player.wait_state(d, media_player.PLAYING), media_player.PLAYING)
        self.assertEqual(d.calls[0], ("shell", "dumpsys", "media_session"))
        self.assertEqual(d.asked, 2)

    def test_returns_the_last_state_after_the_timeout(self):
        d = FakeShell([sessions("3", "2")])
        clock = iter(range(1000))
        with (
            mock.patch.object(media_player.time, "monotonic", side_effect=lambda: next(clock)),
            mock.patch("time.sleep"),
        ):
            self.assertEqual(media_player.wait_state(d, media_player.PLAYING, timeout=5), 2)

    def test_plays_within(self):
        clock = iter(range(1000))
        with (
            mock.patch.object(media_player.time, "monotonic", side_effect=lambda: next(clock)),
            mock.patch("time.sleep"),
        ):
            self.assertFalse(media_player.plays_within(FakeShell(["", sessions("3", "2")]), 5))
            self.assertTrue(media_player.plays_within(FakeShell(["", sessions("2", "3")]), 5))


class PlayGuardTest(unittest.TestCase):
    """lecture writes nothing on the phone unless the phone source reads on; the later checks then skip."""

    def run_with_box(self, box_xml: str) -> tuple[RecordingDevice, FakeContext, scenario.MediaPlayerRun]:
        d = RecordingDevice()
        ctx = FakeContext(d)
        run = scenario.MediaPlayerRun(ctx)
        with (
            mock.patch.object(media_library, "open_roots", return_value=parse_dump(dump(box_xml))),
            self.assertRaises(ScenarioSkipped),
        ):
            run.play()
        return d, ctx, run

    def test_source_off_skips_and_pushes_nothing(self):
        d, ctx, run = self.run_with_box(box(True, checked=False))
        self.assertEqual(d.calls, [])
        self.assertEqual(len(ctx.manual_items), 1)
        self.assertIn("activer une fois", ctx.manual_items[0])
        self.assertIsNone(run.path)

    def test_unreadable_box_skips_and_pushes_nothing(self):
        d, ctx, _ = self.run_with_box(box(checkable=False))
        self.assertEqual(d.calls, [])
        self.assertIn("lecture DOM", ctx.manual_items[0])

    def test_later_checks_skip_without_a_playing_album(self):
        run = scenario.MediaPlayerRun(FakeContext(RecordingDevice()))
        with self.assertRaises(ScenarioSkipped):
            run.pause()
        with self.assertRaises(ScenarioSkipped):
            run.relaunch()

    def test_put_back_without_an_album_touches_nothing(self):
        d = RecordingDevice()
        ctx = FakeContext(d)
        scenario.MediaPlayerRun(ctx).put_back()
        self.assertEqual(d.calls, [])
        self.assertEqual(ctx.manual_items, [])


class ScenarioTest(unittest.TestCase):
    def test_registered_after_the_library_and_default(self):
        self.assertIs(SCENARIOS["media_player"], scenario)
        self.assertIn("media_player", DEFAULT)
        names = list(SCENARIOS)
        self.assertEqual(names.index("media_player"), names.index("media_library") + 1)

    def test_interface(self):
        self.assertEqual(scenario.NAME, "media_player")
        self.assertEqual(
            scenario.TITLE, ("Lecteur média : lecture, pause, reprise", "Media player: play, pause, resume")
        )
        self.assertEqual(scenario.CHECKS, ("lecture", "pause", "reprise_relance"))


if __name__ == "__main__":
    unittest.main()
