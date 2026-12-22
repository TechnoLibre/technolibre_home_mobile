"""The media tags: an album's QR card made from its page, and the tag activity started by a forged intent.

Each check may fail alone:

- ``carte_qr``: only when « Tous les médias du téléphone » reads ticked
  once the roots page has read its roots (else skipped, with a
  ``À LA MAIN :`` line, as in media_library): two silent WAV files of
  TRACK_MS pushed into a folder of their own, handed to Android's media
  scanner, then « Rebalayer »; the album, found by its name, its page's
  « Code QR » touched: the QR generator opens on a media draft of that
  album, « Afficher le QR code » draws it, the output's label reads
  « Média · <album name> » (first track: no track named) and its image
  carries that name;
- ``intention_forgee``: the app stopped (``am force-stop``), then
  ``MediaTagActivity`` started by ``am start`` with NDEF_DISCOVERED and no
  extra (no Tag, no record): the activity starts (``am start`` reports no
  error), the app's session never reads PLAYING for QUIET seconds, the
  app's main screen does not take the focus, and ``logcat`` shows no fatal
  exception of the app since the intent. The app is then started again.

Writes: a folder ``Music/UIA media <stamp>/`` of two silent WAV files of
two minutes (about 1.9 MB each), removed at the end as media_library
removes its own; nothing else. Stopping the app stops whatever it
played. Plays nothing, never touches the volume, writes no tag (the NFC
writer is not armed), prints nothing and shares nothing, grants no
permission, picks no folder.
"""

from __future__ import annotations

import time

from scenarios.media_library import MediaLibraryRun, stamp
from scenarios.media_player import MediaPlayerRun
from uia import app, media_library, media_nfc, media_player, options, qr
from uia.errors import UiError
from uia.lang import tr

NAME = "media_nfc"
TITLE = ("Tags média : générateur, intention forgée", "Media tags: generator, forged intent")

CHECKS = ("carte_qr", "intention_forgee")

#: Seconds after the forged intent during which nothing may play.
QUIET = 5.0


class MediaNfcRun:
    """One run of the checks, and the folder carte_qr pushed, if any."""

    def __init__(self, ctx):
        self.ctx = ctx
        self.path: str | None = None

    def qr_card(self) -> None:
        """The pushed album's « Code QR »: the generator draws a QR code labelled « Média · <album name> »."""
        ctx, d = self.ctx, self.ctx.device
        MediaPlayerRun(ctx).require_phone_source()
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
        nodes = d.wait_dump(timeout=options.SETTLE, resource_id=media_nfc.QR_ID)
        app.tap_in_view(d, nodes=nodes, resource_id=media_nfc.QR_ID)
        d.wait_for(timeout=options.SETTLE, text=qr.SUBMIT)
        output = qr.show(d)
        caption = media_nfc.qr_caption(output)
        wanted = f"{media_nfc.WRITER_MEDIA} · {name}"
        if caption != wanted:
            raise UiError(
                tr(
                    f"sortie du QR : « {wanted} » attendu, lu {caption!r}",
                    f"QR output: « {wanted} » expected, read {caption!r}",
                )
            )
        if not media_nfc.qr_image_shown(output, wanted):
            raise UiError(tr(f"aucune image nommée « {wanted} »", f"no image named « {wanted} »"))
        ctx.log(tr(f"✓ carte QR : « {caption} »", f"✓ QR card: « {caption} »"))

    def forged_intent(self) -> None:
        """The tag activity started with no Tag, the app stopped: it starts, plays, opens and crashes nothing."""
        ctx, d = self.ctx, self.ctx.device
        d.force_stop()
        mark = media_nfc.phone_time(d)
        out = d.shell(*media_nfc.forged_intent_cmd(), check=False)
        error = media_nfc.start_error(out)
        if error is not None:
            raise UiError(
                tr(
                    f"{media_nfc.ACTIVITY} n'a pas démarré : {error!r}",
                    f"{media_nfc.ACTIVITY} did not start: {error!r}",
                )
            )
        if media_player.plays_within(d, QUIET):
            raise UiError(tr("l'intention forgée a lancé la lecture", "the forged intent started playback"))
        if media_nfc.main_screen_shown(d):
            raise UiError(tr("l'intention forgée a ouvert l'appli", "the forged intent opened the app"))
        if media_nfc.crashed_since(d, mark):
            raise UiError(
                tr(
                    "plantage de l'appli après l'intention forgée (logcat -s AndroidRuntime)",
                    "the app crashed after the forged intent (logcat -s AndroidRuntime)",
                )
            )
        d.launch()
        app.reset_to_home(d)
        ctx.log(
            tr(
                f"✓ intention sans carte : rien ne joue en {QUIET:.0f} s, aucun écran, aucun plantage",
                f"✓ intent without a card: nothing plays in {QUIET:.0f} s, no screen, no crash",
            )
        )

    def put_back(self) -> None:
        """The pushed folder removed; nothing when no folder was pushed."""
        if self.path is None:
            return
        MediaLibraryRun(self.ctx).take_back(self.path)


def run(ctx) -> None:
    r = MediaNfcRun(ctx)
    try:
        for name, step in zip(CHECKS, (r.qr_card, r.forged_intent), strict=True):
            ctx.check(name, step)
    finally:
        r.put_back()
