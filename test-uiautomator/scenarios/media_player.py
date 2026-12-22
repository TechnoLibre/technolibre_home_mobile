"""The media player: an album of the phone source played, paused from the mini-player, then restored paused.

The checks follow one another, each skipped when the one before did not
complete:

- ``lecture``: only when « Tous les médias du téléphone » reads ticked
  once the roots page has read its roots (else skipped, with a
  ``À LA MAIN :`` line, as in media_library): two silent WAV files of
  TRACK_MS, « 2 - Deux » and « 10 - Dix », pushed into a folder of their
  own, handed to Android's media scanner, then « Rebalayer »; the album,
  found by its name, played by « Lire »: the player screen opens, the
  app's session reads PLAYING in ``dumpsys media_session``, its
  notification shows on the player's channel, and back on the album page
  the mini-player names « 2 - Deux »;
- ``pause``: the mini-player's toggle touched, the session reads PAUSED
  and the toggle is named « Lire »;
- ``reprise_relance``: the app stopped (``am force-stop``) and started
  again: at home the mini-player names « 2 - Deux », paused, and the
  session never reads PLAYING for QUIET seconds (nothing plays by
  itself); its ✕ touched, the bar goes.

Writes: a folder ``Music/UIA media <stamp>/`` of two silent WAV files of
two minutes (about 1.9 MB each), removed at the end, and the player's
last queue, which replaces the one it held (whatever was playing stops),
put away by ✕; the album's saved position stays, keyed to
that removed folder, which nothing lists any more. Plays only silence,
never touches the volume, grants no permission, picks no folder. After
the checks, a bar still shown is put away (a queue still live first
becomes a restored one by stopping the app), then the folder goes as
media_library removes its own, each step with its ``À LA MAIN :`` line
when it fails.
"""

from __future__ import annotations

import time

from scenarios.media_library import MediaLibraryRun, stamp
from uia import app, media_library, media_player, options
from uia.device import PACKAGE
from uia.errors import ScenarioSkipped, UiError, UiTimeout
from uia.lang import tr

NAME = "media_player"
TITLE = ("Lecteur média : lecture, pause, reprise", "Media player: play, pause, resume")

CHECKS = ("lecture", "pause", "reprise_relance")

#: The title the mini-player names: the album's first file, which plays through every check.
FIRST_TITLE = media_library.TRACK_LABELS[0]
#: Seconds the player screen is waited for after « Lire » (the queue is listed natively first).
PLAY_WAIT = 20.0
#: Seconds after a relaunch during which the session must not read PLAYING.
QUIET = 5.0


class MediaPlayerRun:
    """One run of the checks: the folder pushed, and how far the checks went."""

    def __init__(self, ctx):
        self.ctx = ctx
        self.path: str | None = None
        self.playing = False
        self.paused = False

    def require_phone_source(self) -> None:
        """ScenarioSkipped with its À LA MAIN line unless the phone source reads on."""
        ctx = self.ctx
        on = media_library.phone_source_on(media_library.open_roots(ctx.device))
        if on is True:
            return
        if on is False:
            ctx.manual(
                tr(
                    "activer une fois, à la main, « Tous les médias du téléphone » (Options › Bibliothèque média)",
                    "turn « Tous les médias du téléphone » on once, by hand (Options › Bibliothèque média)",
                )
            )
            raise ScenarioSkipped(tr("source du téléphone éteinte", "phone source off"))
        ctx.manual(
            tr(
                "état de « Tous les médias du téléphone » illisible dans ce dump : relancer avec la lecture DOM "
                "d'un APK debug, ou voir à la main si la case est cochée (Options › Bibliothèque média)",
                "state of « Tous les médias du téléphone » unreadable in this dump: run again with the DOM read "
                "of a debug APK, or check by hand whether the box is ticked (Options › Bibliothèque média)",
            )
        )
        raise ScenarioSkipped(
            tr("état de la case illisible : lecture DOM requise", "box state unreadable: needs the DOM read")
        )

    def require_title(self, nodes) -> None:
        """UiError unless the mini-player in nodes names FIRST_TITLE."""
        title = media_player.mini_title(nodes)
        if title is None or FIRST_TITLE not in title:
            raise UiError(
                tr(
                    f"mini-lecteur : « {FIRST_TITLE} » attendu, lu {title!r}",
                    f"mini-player: « {FIRST_TITLE} » expected, read {title!r}",
                )
            )

    def play(self) -> None:
        """The pushed album played by « Lire »: player screen, session PLAYING, notification, mini-player."""
        ctx, d = self.ctx, self.ctx.device
        self.require_phone_source()
        when = stamp()
        self.path = media_library.album_dir(when)
        name = media_library.album_name(when)
        media_library.push_album(d, when, ms=media_player.TRACK_MS)
        media_library.media_scan(d, self.path)
        ctx.log(tr(f"poussé : {self.path}", f"pushed: {self.path}"))
        time.sleep(media_library.INDEX_SETTLE)
        media_library.rescan(d)
        media_library.open_albums(d)
        media_library.search_albums(d, name.lower())
        d.wait_for(timeout=media_library.SCAN_WAIT, contains=name)
        app.tap_in_view(d, contains=name)
        nodes = d.wait_dump(timeout=options.SETTLE, resource_id=media_library.PLAY_ID, enabled=True)
        app.tap_in_view(d, nodes=nodes, resource_id=media_library.PLAY_ID, enabled=True)
        d.wait_for(timeout=PLAY_WAIT, resource_id=media_player.PLAYER_ID)
        state = media_player.wait_state(d, media_player.PLAYING)
        if state != media_player.PLAYING:
            raise UiError(tr(f"session à l'état {state}, 3 attendu", f"session in state {state}, 3 expected"))
        line = media_player.state_line(media_player.read_sessions(d), PACKAGE)
        ctx.log(tr(f"ligne de la session : {line}", f"session line: {line}"))
        if not media_player.wait_notification(d):
            raise UiError(
                tr(
                    f"aucune notification sur le canal {media_player.CHANNEL}",
                    f"no notification on the channel {media_player.CHANNEL}",
                )
            )
        d.back()
        self.require_title(d.wait_dump(timeout=options.SETTLE, resource_id=media_player.MINI_OPEN_ID))
        self.playing = True
        ctx.log(
            tr(f"✓ {name} joue, notification, « {FIRST_TITLE} »", f"✓ {name} plays, notification, « {FIRST_TITLE} »")
        )

    def pause(self) -> None:
        """The mini-player's toggle pauses: session PAUSED, toggle named « Lire »."""
        ctx, d = self.ctx, self.ctx.device
        if not self.playing:
            raise ScenarioSkipped(tr("lecture n'a pas abouti", "lecture did not complete"))
        d.tap(d.wait_for(timeout=options.SETTLE, resource_id=media_player.MINI_TOGGLE_ID))
        state = media_player.wait_state(d, media_player.PAUSED)
        if state != media_player.PAUSED:
            raise UiError(tr(f"session à l'état {state}, 2 attendu", f"session in state {state}, 2 expected"))
        d.wait_for(timeout=options.SETTLE, resource_id=media_player.MINI_TOGGLE_ID, desc=media_player.PLAY_LABEL)
        self.paused = True
        ctx.log(tr("✓ en pause, bouton « Lire »", "✓ paused, button « Lire »"))

    def relaunch(self) -> None:
        """The app stopped and started: the bar comes back paused on the same file, nothing plays, ✕ puts it away."""
        ctx, d = self.ctx, self.ctx.device
        if not self.paused:
            raise ScenarioSkipped(tr("pause n'a pas abouti", "pause did not complete"))
        d.force_stop()
        d.launch()
        app.reset_to_home(d)
        nodes = d.wait_dump(timeout=options.SETTLE, resource_id=media_player.MINI_OPEN_ID)
        self.require_title(nodes)
        if media_player.mini_playing(nodes) is not False:
            raise UiError(tr("mini-lecteur pas en pause après la relance", "mini-player not paused after the relaunch"))
        if media_player.plays_within(d, QUIET):
            raise UiError(tr("la lecture a repris toute seule", "playback resumed by itself"))
        d.tap(d.wait_for(timeout=options.SETTLE, resource_id=media_player.MINI_CLOSE_ID))
        d.wait_gone(timeout=options.SETTLE, resource_id=media_player.MINI_ID)
        ctx.log(
            tr(
                f"✓ relancée : « {FIRST_TITLE} » en pause, rien ne joue en {QUIET:.0f} s, ✕ range la barre",
                f"✓ relaunched: « {FIRST_TITLE} » paused, nothing plays in {QUIET:.0f} s, ✕ puts the bar away",
            )
        )

    def put_away(self) -> None:
        """Touches the bar's ✕ when one shows; a live queue (no ✕) is first restored by stopping the app."""
        d = self.ctx.device
        nodes = app.reset_to_home(d)
        close = d.find(nodes, resource_id=media_player.MINI_CLOSE_ID)
        if close is None:
            live = d.find(nodes, resource_id=media_player.MINI_ID) is not None or media_player.plays_within(d, 0)
            if not live:
                return
            d.force_stop()
            d.launch()
            app.reset_to_home(d)
            try:
                close = d.wait_for(timeout=options.SETTLE, resource_id=media_player.MINI_CLOSE_ID)
            except UiTimeout:
                return
        d.tap(close)
        d.wait_gone(timeout=options.SETTLE, resource_id=media_player.MINI_ID)
        self.ctx.log(tr("lecteur rangé", "player put away"))

    def put_back(self) -> None:
        """The bar put away, then the pushed folder removed; nothing when no folder was pushed."""
        ctx = self.ctx
        if self.path is None:
            return
        try:
            self.put_away()
        except Exception:  # noqa: BLE001 — whatever stops it, a person touches ✕
            ctx.manual(
                tr(
                    "toucher le ✕ du mini-lecteur (après « Arrêter » sur l'écran du lecteur s'il joue encore)",
                    "touch the mini-player's ✕ (after « Arrêter » on the player screen if it still plays)",
                )
            )
        MediaLibraryRun(ctx).take_back(self.path)


def run(ctx) -> None:
    r = MediaPlayerRun(ctx)
    try:
        for name, step in zip(CHECKS, (r.play, r.pause, r.relaunch), strict=True):
            ctx.check(name, step)
    finally:
        r.put_back()
