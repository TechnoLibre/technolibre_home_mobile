"""The media library: its Options row, its home shortcut, and an album of the phone source read in order.

Each check starts from the home screen and may fail alone:

- ``ligne_options``: Options searched for « musique », the row
  « Bibliothèque média » shown and touched; the roots page says Android's
  limits (« Depuis Android 11… »), offers « Ajouter un dossier » and the
  box « Tous les médias du téléphone »;
- ``raccourci``: the home card « Médias » opens the albums page, which
  loads: its search field once an album is listed, else the note saying
  the library is empty;
- ``album_telephone``: only when « Tous les médias du téléphone » reads
  ticked once the roots page has read its roots (else skipped, with a
  ``À LA MAIN :`` line: turn it on once, by hand, when it reads unticked;
  check it by hand or use the DOM read when the dump gives no state):
  two silent WAV files, « 2 - Deux » and « 10 - Dix », pushed into a
  folder of their own, handed to Android's media scanner, then
  « Rebalayer »; the album of that folder, searched by its name, shows
  « 2 - Deux » before « 10 - Dix » and « Lire » disabled.

Writes: a folder ``Music/UIA media <stamp>/`` of two silent WAV files,
removed at the end; nothing else. Grants no permission, picks no folder:
Android's folder picker is never opened and no permission dialog is
answered. Nothing plays. A removal that fails leaves a ``À LA MAIN :``
line naming the folder; a removal done whose rescan fails leaves one
asking only for « Rebalayer ».
"""

from __future__ import annotations

import time

from uia import app, media_library, options
from uia.errors import ScenarioSkipped, UiError
from uia.lang import tr

NAME = "media_library"
TITLE = ("Bibliothèque média : dossiers, albums, détail", "Media library: folders, albums, detail")

CHECKS = ("ligne_options", "raccourci", "album_telephone")


def stamp() -> str:
    return time.strftime("%Y%m%d-%H%M%S")


class MediaLibraryRun:
    """One run of the checks; album_telephone's folder, once pushed, is removed in its own ``finally``."""

    def __init__(self, ctx):
        self.ctx = ctx

    def options_row(self) -> None:
        """The Options row opens the roots page, which says Android's limits and offers its controls."""
        d = self.ctx.device
        nodes = media_library.open_roots(d)
        if not media_library.limits_shown(nodes):
            raise UiError(
                tr(
                    f"les limites d'Android (« {media_library.LIMITS_START}… ») ne sont pas dites",
                    f"Android's limits (« {media_library.LIMITS_START}… ») are not said",
                )
            )
        add = d.find(nodes, resource_id=media_library.ADD_ID)
        if add is None or add.text != media_library.ADD_LABEL:
            shown = add.text if add else None
            raise UiError(
                tr(
                    f"bouton « {media_library.ADD_LABEL} » attendu, lu {shown!r}",
                    f"button « {media_library.ADD_LABEL} » expected, read {shown!r}",
                )
            )
        if d.find(nodes, resource_id=media_library.PHONE_ID) is None:
            raise UiError(
                tr("case « Tous les médias du téléphone » absente", "box « Tous les médias du téléphone » missing")
            )
        on = media_library.phone_source_on(nodes)
        self.ctx.log(
            tr(
                f"✓ limites, « {media_library.ADD_LABEL} », source du téléphone : {on}",
                f"✓ limits, « {media_library.ADD_LABEL} », phone source: {on}",
            )
        )

    def shortcut(self) -> None:
        """The home card opens the albums page, which loads its list or its empty note."""
        d = self.ctx.device
        nodes = media_library.open_albums(d)
        if d.find(nodes, resource_id=media_library.ALBUMS_ID) is None:
            raise UiError(tr("page des albums absente", "albums page missing"))
        state = media_library.albums_state(nodes)
        self.ctx.log(
            tr("✓ albums listés, champ de recherche affiché", "✓ albums listed, search field shown")
            if state == "listed"
            else tr("✓ bibliothèque vide : pas de champ de recherche", "✓ library empty: no search field")
        )

    def phone_album(self) -> None:
        """Two silent tracks pushed: their album, found by search, lists « 2 » before « 10 », « Lire » disabled."""
        ctx, d = self.ctx, self.ctx.device
        on = media_library.phone_source_on(media_library.open_roots(d))
        if on is False:
            ctx.manual(
                tr(
                    "activer une fois, à la main, « Tous les médias du téléphone » (Options › Bibliothèque média)",
                    "turn « Tous les médias du téléphone » on once, by hand (Options › Bibliothèque média)",
                )
            )
            raise ScenarioSkipped(tr("source du téléphone éteinte", "phone source off"))
        if on is None:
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
        when = stamp()
        path = media_library.album_dir(when)
        name = media_library.album_name(when)
        try:
            media_library.push_album(d, when)
            media_library.media_scan(d, path)
            ctx.log(tr(f"poussé : {path}", f"pushed: {path}"))
            time.sleep(media_library.INDEX_SETTLE)
            media_library.rescan(d)
            media_library.open_albums(d)
            media_library.search_albums(d, name.lower())
            d.wait_for(timeout=media_library.SCAN_WAIT, contains=name)
            app.tap_in_view(d, contains=name)
            nodes = d.wait_dump(timeout=options.SETTLE, resource_id=media_library.PLAY_ID)
            labels = media_library.track_labels(nodes)
            if labels != media_library.TRACK_LABELS:
                raise UiError(
                    tr(
                        f"pistes {labels} au lieu de {media_library.TRACK_LABELS}",
                        f"tracks {labels} instead of {media_library.TRACK_LABELS}",
                    )
                )
            if media_library.play_disabled(nodes) is not True:
                raise UiError(tr("« Lire » n'est pas désactivé", "« Lire » is not disabled"))
            ctx.log(tr(f"✓ {name} : {labels}, « Lire » désactivé", f"✓ {name}: {labels}, « Lire » disabled"))
        finally:
            self.take_back(path)

    def take_back(self, path: str) -> None:
        """Deletes the pushed folder, then tells the media scanner and rescans; each part has its own À LA MAIN.

        A removal that fails names the folder to delete; a removal done
        whose rescan fails asks only for « Rebalayer », the folder being
        gone already.
        """
        ctx, d = self.ctx, self.ctx.device
        try:
            media_library.remove_album(d, path)
        except Exception:  # noqa: BLE001 — whatever stops the removal, a person finishes it
            ctx.manual(
                tr(
                    f"supprimer {path} (adb shell rm -r), puis « Rebalayer » dans Options › Bibliothèque média",
                    f"delete {path} (adb shell rm -r), then « Rebalayer » in Options › Bibliothèque média",
                )
            )
            return
        ctx.log(tr(f"retiré : {path}", f"removed: {path}"))
        try:
            media_library.media_scan(d, path)
            time.sleep(media_library.INDEX_SETTLE)
            media_library.open_roots(d)
            media_library.rescan(d)
        except Exception:  # noqa: BLE001 — the folder is gone; a rescan by hand drops its album
            ctx.manual(
                tr(
                    "« Rebalayer » dans Options › Bibliothèque média",
                    "« Rebalayer » in Options › Bibliothèque média",
                )
            )


def run(ctx) -> None:
    r = MediaLibraryRun(ctx)
    for name, step in zip(CHECKS, (r.options_row, r.shortcut, r.phone_album), strict=True):
        ctx.check(name, step)
