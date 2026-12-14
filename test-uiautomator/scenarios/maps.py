"""The Maps screens on the phone: each built-in source drawn, offline zones, sources, tracks, a track shared.

Checks what Vitest and a headless browser cannot: that the phone's
WebView draws each map, read on the screen's pixels (maps.wait_drawn),
and that the native track recorder answers the screens. Each check may
fail alone:

- ``ecran_cartes``: the home card « Cartes » opens the Maps screen with
  « Zones hors ligne », « Sources de carte » and « Traces »; reads which
  source is active, to put it back at the end;
- ``carte_openstreetmap``: OpenStreetMap (raster tiles) made active in
  Sources de carte, the Maps screen draws it;
- ``zones_openstreetmap``: Zones hors ligne draws the same map, names
  the source and refuses offline downloads for it;
- ``carte_openfreemap``: OpenFreeMap (vector style) made active, the
  Maps screen draws it;
- ``zones_openfreemap``: Zones hors ligne draws it, names it, and
  estimates the framed zone in tiles and Mo; no zone is created;
- ``zone_telechargee_supprimee``: OpenFreeMap active, the zone the map
  frames, narrowed to one zoom (« Zoom maximal » set to the minimum) when
  it needs more than ZONE_MAX_PARTS parts, is created as ``UIA zone
  <stamp>``; each part is started and waited for until « Téléchargée »,
  and a part with tiles in error, missing style files or the screen's
  zone error fail the check. The zone is then deleted whatever happened,
  its confirmation accepted only when it names it;
- ``formulaire_source``: « Ajouter une source » opens the form, which
  refuses an empty name (« Un nom est requis. »); « Annuler » closes it
  and the list keeps its sources; nothing is saved;
- ``enregistrer_depuis_cartes``: « Enregistrer » starts a recording
  (« Pause », « Arrêter », the live distance and time); a single tap on
  « Arrêter » stops nothing; « Pause » shows « Reprendre »; the lock
  button (« Verrouiller l'écran ») lays its layer over the screen, under
  which a tap on « Reprendre » and Android back change nothing; a slide
  of the handle to the end of its track lifts it; « Arrêter » held
  (maps.HOLD_PRESS_MS) brings « Enregistrer » back, which AFTER_HOLD
  seconds later still shows (the release started nothing), and lists the
  new track, no longer « en cours »;
- ``trace_dans_une_note``: a note ``UIA trace <stamp>`` gets a track
  entry from its « Trace » control: « Pause » and « Arrêter » show, then,
  NOTE_RECORD_SPAN seconds later, « Arrêter » held closes the entry, which
  keeps its stats line; its preview
  draws the track when the phone recorded points, else reads « Aucun
  point enregistré. », and opens the Maps screen, which draws its map;
- ``partage_trace``: that note's share sheet lists the track as
  « 🗺️ name — 0.00 km — 0:00:00 »; « Fermer » closes it, nothing is shared;
- ``notes_supprimees``: the notes the two recordings made are deleted
  through the note list's edit mode (nfc.delete_own_note), which also
  discards their points.

A recording already running when the scenario starts is never touched:
the two recording checks are then skipped. Android's permission request
in front of a map (the position the Maps screen asks for) is dismissed
by back, which refuses nothing, and the map shows without a position;
the one a recording needs (location, notifications) is never answered:
that check is skipped, to run again once a person has answered it.

Writes: two notes with one track each, deleted by the last check (a note
it could not delete leaves a ``MANUAL:`` line naming it); one zone, its
tiles and its style files, downloaded from OpenFreeMap within its limits
and deleted by its own check (a zone it could not delete leaves a
``MANUAL:`` line naming it; tiles another zone covers stay); the active
source, put back as it was read (else a ``MANUAL:`` line). Downloads map
tiles over the network, as the screen does. No source is saved; nothing
goes to a server.
"""

from __future__ import annotations

import time

from uia import app, maps, nfc
from uia.errors import ScenarioSkipped, UiError
from uia.lang import tr
from uia.nodes import Node, find_all

NAME = "maps"
TITLE = ("Cartes, sources, zones et traces", "Maps, sources, zones and tracks")
CHECKS = (
    "ecran_cartes",
    "carte_openstreetmap",
    "zones_openstreetmap",
    "carte_openfreemap",
    "zones_openfreemap",
    "zone_telechargee_supprimee",
    "formulaire_source",
    "enregistrer_depuis_cartes",
    "trace_dans_une_note",
    "partage_trace",
    "notes_supprimees",
)
#: Seconds a stopped track entry's preview is given to load, then to draw.
PREVIEW_WAIT = 20.0
#: Seconds a recording from the Maps screen runs before it is paused, so the recorder reaches its running state.
RECORD_SPAN = 3.0
#: Seconds the note's recording runs: long enough for a phone with a GPS fix to store points for the preview.
NOTE_RECORD_SPAN = 12.0
#: A framed zone of more parts is narrowed to its minimum zoom before it is created.
ZONE_MAX_PARTS = 4
#: Seconds left to the app after a touch that must change nothing, before its recorder buttons are read.
SETTLE = 1.5
#: Seconds after the hold that stopped a recording during which « Enregistrer » must stay: its release starts nothing.
AFTER_HOLD = 2.0


class MapsRun:
    """One run of the scenario: the source to put back, the zone and the notes to delete."""

    def __init__(self, ctx):
        self.ctx = ctx
        self.stamp = time.strftime("%Y%m%d-%H%M%S")
        self.note_title = f"UIA trace {self.stamp}"
        self.zone = f"UIA zone {self.stamp}"
        #: Set once « Créer la zone » is about to be tapped: from then on the zone may exist.
        self.zone_tapped = False
        self.initial_source: str | None = None
        self.recording_before = False
        #: Titles of the notes this run made, in order; deleted by notes_supprimees.
        self.notes: list[str] = []
        #: Set when a recording made a note whose title could not be read: a MANUAL line names it.
        self.unnamed_note = ""
        self.note_with_track = False

    # ── Maps screen and sources ──────────────────────────────────────────

    def screen(self) -> None:
        """The home card opens the Maps screen with its links; the active source is read."""
        ctx, d = self.ctx, self.ctx.device
        nodes = maps.open_maps(d)
        missing = [label for label in (maps.TITLE, maps.ZONES, maps.TRACKS) if not find_all(nodes, text=label)]
        if missing:
            raise UiError(tr(f"absents de l'écran Cartes : {missing}", f"missing from the Maps screen: {missing}"))
        self.recording_before = bool(find_all(nodes, regex=maps.STOP, class_name="Button"))
        if self.recording_before:
            ctx.log(tr("un enregistrement est en cours : laissé tel quel", "a recording is running: left as it is"))
        self.initial_source = maps.active_source(maps.open_sources(d))
        ctx.log(tr(f"source active : {self.initial_source}", f"active source: {self.initial_source}"))

    def map_of(self, name: str) -> None:
        """Makes name the active source, then the Maps screen draws it."""
        ctx, d = self.ctx, self.ctx.device
        if maps.use_source(d, name):
            ctx.log(tr(f"« {name} » rendue active", f"« {name} » made active"))
        maps.open_maps(d)
        self.log_drawn(tr(f"carte « {name} »", f"map « {name} »"), maps.wait_drawn(d))

    def log_drawn(self, what: str, stats: maps.FrameStats, max_dominant: float = maps.MAX_DOMINANT) -> None:
        """Logs what a drawn frame held; one flat colour (water, a wood) is named so, for a person to look."""
        if stats.dominant > max_dominant:
            self.ctx.log(
                tr(
                    f"{what} : une seule couleur (eau, forêt ?), comptée comme dessin : {stats.describe()}",
                    f"{what}: one colour (water, a wood?), counted as drawn: {stats.describe()}",
                )
            )
        else:
            self.ctx.log(tr(f"{what} : dessin lu, {stats.describe()}", f"{what}: drawn, {stats.describe()}"))

    def zones_of(self, name: str) -> None:
        """Zones hors ligne, with name active: the map drawn, the source named, downloads refused or estimated."""
        ctx, d = self.ctx, self.ctx.device
        maps.use_source(d, name)
        maps.open_maps(d)
        app.tap_in_view(d, text=maps.ZONES, class_name="Button")
        maps.wait_screen(d, text=maps.ZONE_SOURCE.format(name=name))
        self.log_drawn(tr("carte des zones", "zones map"), maps.wait_drawn(d))
        if name == maps.OPENSTREETMAP:
            d.wait_for(timeout=10, text=maps.ZONE_NOT_ALLOWED)
            ctx.log(tr("téléchargements refusés pour cette source", "downloads refused for this source"))
            return
        estimate = d.wait_for(timeout=20, regex=maps.ZONE_ESTIMATE)
        d.wait_any({"create": {"text": maps.ZONE_CREATE}, "too_many": {"regex": maps.ZONE_TOO_MANY}}, timeout=5)
        ctx.log(tr(f"estimation : {estimate.text}", f"estimate: {estimate.text}"))

    @staticmethod
    def form_line(form: maps.ZoneForm) -> str:
        """The new zone section as a log line: its zooms, its estimate, its parts."""
        tiles, mb = form.estimate or ("?", "?")
        parts = form.parts if form.parts is not None else tr("trop", "too many")
        return tr(
            f"zone : zoom {form.min_zoom}–{form.max_zoom}, {tiles} tuiles, {mb} Mo, {parts} partie(s)",
            f"zone: zoom {form.min_zoom}–{form.max_zoom}, {tiles} tiles, {mb} MB, {parts} part(s)",
        )

    def zone_download(self) -> None:
        """An OpenFreeMap zone created, its parts downloaded, then deleted whatever failed (remove_zone)."""
        succeeded = False
        try:
            self.download_zone()
            succeeded = True
        finally:
            if self.zone_tapped:
                self.remove_zone(raise_error=succeeded)

    def download_zone(self) -> None:
        """The framed zone, at ZONE_MAX_PARTS parts at most, created as self.zone and each part downloaded."""
        ctx, d = self.ctx, self.ctx.device
        maps.use_source(d, maps.OPENFREEMAP)
        maps.open_zones(d)
        form = maps.wait_zone_form(d)
        if not form.allowed:
            raise UiError(tr(f"« {maps.ZONE_NOT_ALLOWED} »", f"« {maps.ZONE_NOT_ALLOWED} »"))
        if form.parts is None or form.parts > ZONE_MAX_PARTS:
            maps.pick_max_zoom(d, form.min_zoom)
            form = maps.wait_zone_form(d)
        ctx.log(self.form_line(form))
        if form.parts is None or form.parts > ZONE_MAX_PARTS:
            raise UiError(
                tr(f"zone de {form.parts} parties au zoom minimal", f"zone of {form.parts} parts at the minimum zoom")
            )
        maps.type_zone_name(d, self.zone)
        self.zone_tapped = True
        maps.create_zone(d, self.zone)
        zone = maps.zone_named(d.dump(), self.zone)
        ctx.log(tr(f"« {self.zone} » : {zone.meta if zone else '?'}", f"« {self.zone} »: {zone.meta if zone else '?'}"))
        failed = maps.download_parts(d, self.zone, ctx.log)
        zone = maps.zone_named(d.dump(), self.zone)
        if zone is not None and zone.assets is not None:
            failed.append(f"{maps.ZONE_ASSETS} ({zone.assets})")
        if failed:
            raise UiError(tr(f"téléchargement en échec : {failed}", f"download failed: {failed}"))

    def remove_zone(self, raise_error: bool) -> None:
        """Deletes the run's zone; one it cannot delete is named on a MANUAL line.

        raise_error: whether that failure fails the check, which it does
        only when the check had not already failed.
        """
        ctx, d = self.ctx, self.ctx.device
        try:
            maps.delete_zone(d, self.zone)
        except Exception as exc:  # noqa: BLE001 — reported as MANUAL; the check's own failure stays the one shown
            ctx.log(tr(f"zone non supprimée : {exc}", f"zone not deleted: {exc}"))
            ctx.manual(
                tr(
                    f"supprimer la zone « {self.zone} » si elle est listée : Cartes › Zones hors ligne",
                    f"delete the zone « {self.zone} » if it is listed: Cartes › Zones hors ligne",
                )
            )
            if raise_error:
                raise
            return
        ctx.log(tr(f"zone « {self.zone} » supprimée", f"zone « {self.zone} » deleted"))

    def source_form(self) -> None:
        """« Ajouter une source » refuses an empty name; « Annuler » closes the form and saves nothing."""
        ctx, d = self.ctx, self.ctx.device
        maps.open_maps(d)
        before = [s.name for s in maps.source_items(maps.open_sources(d))]
        app.tap_in_view(d, text=maps.SOURCE_ADD, class_name="Button")
        d.wait_for(timeout=10, text=maps.SOURCE_NAME)
        app.tap_in_view(d, text=maps.SOURCE_SAVE, class_name="Button")
        d.hide_keyboard()
        try:
            d.wait_for(timeout=10, text=maps.SOURCE_ERROR_NAME)
        except UiError:
            d.scroll_to(max_swipes=4, text=maps.SOURCE_ERROR_NAME)
        app.tap_in_view(d, text=maps.SOURCE_CANCEL, class_name="Button")
        d.wait_gone(timeout=10, text=maps.SOURCE_NAME)
        maps.open_maps(d)
        after = [s.name for s in maps.source_items(maps.open_sources(d))]
        if after != before:
            raise UiError(tr(f"sources changées : {before} → {after}", f"sources changed: {before} → {after}"))
        ctx.log(
            tr(f"formulaire refusé puis annulé ; sources : {after}", f"form refused then cancelled; sources: {after}")
        )

    def restore_source(self) -> None:
        """Puts the source read by the first check back; a MANUAL line when it cannot be."""
        ctx, d = self.ctx, self.ctx.device
        if self.initial_source is None:
            return
        try:
            if maps.use_source(d, self.initial_source):
                ctx.log(tr(f"source « {self.initial_source} » remise", f"source « {self.initial_source} » put back"))
        except Exception as exc:  # noqa: BLE001 — reported as MANUAL, the checks' outcomes stay the ones shown
            ctx.log(tr(f"source non remise : {exc}", f"source not put back: {exc}"))
            ctx.manual(
                tr(
                    f"remettre la source « {self.initial_source} » : Cartes › Sources de carte › Utiliser",
                    f"put the source « {self.initial_source} » back: Cartes › Sources de carte › Utiliser",
                )
            )

    # ── Tracks ───────────────────────────────────────────────────────────

    def refuse_when_recording(self) -> None:
        if self.recording_before:
            raise ScenarioSkipped(
                tr("un enregistrement était en cours au départ", "a recording was running at the start")
            )

    def record_from_maps(self) -> None:
        """Enregistrer; a tap on Arrêter stops nothing; Pause; the lock (check_lock); Arrêter held stops.

        The new track is then listed, done, and its note kept for deletion.
        A recording this check started is stopped again whatever fails
        (stop_from_maps), and its note is looked for even then, so the
        last check deletes it.
        """
        ctx, d = self.ctx, self.ctx.device
        self.refuse_when_recording()
        nodes = maps.open_maps(d)
        before = maps.track_items(nodes)
        maps.tap_button(d, maps.RECORD, nodes)
        self.unnamed_note = tr(
            f"la note « Trajet … » créée vers {time.strftime('%H:%M')}",
            f"the « Trajet … » note made around {time.strftime('%H:%M')}",
        )
        stopped = False
        try:
            maps.wait_recorder(d, maps.STOP)
            live = d.wait_for(timeout=10, regex=maps.LIVE_STATS)
            ctx.log(tr(f"en direct : « {live.text} »", f"live: « {live.text} »"))
            time.sleep(RECORD_SPAN)
            maps.tap_button(d, maps.STOP)
            self.expect_recorder(
                "recording", tr(f"un toucher sur « {maps.STOP_LABEL} »", f"a tap on « {maps.STOP_LABEL} »")
            )
            maps.tap_button(d, maps.PAUSE)
            maps.wait_recorder(d, maps.RESUME)
            self.check_lock()
            maps.hold_button(d, maps.STOP)
            maps.wait_recorder(d, maps.RECORD)
            self.expect_recorder(
                "idle",
                tr(
                    f"l'appui maintenu sur « {maps.STOP_LABEL} », relâché depuis {AFTER_HOLD:.0f} s",
                    f"the hold on « {maps.STOP_LABEL} », released {AFTER_HOLD:.0f} s ago",
                ),
                AFTER_HOLD,
            )
            stopped = True
        finally:
            if not stopped:
                self.stop_from_maps()
            new = self.new_tracks(before)
            if new:
                self.remember_note(new[0])
        if not new:
            raise UiError(tr("aucune nouvelle trace listée", "no new track listed"))
        if new[0].endswith(maps.TRACK_LIVE):
            raise UiError(tr(f"trace toujours en cours : « {new[0]} »", f"track still running: « {new[0]} »"))
        ctx.log(tr(f"trace : « {new[0]} »", f"track: « {new[0]} »"))
        if self.unnamed_note:
            raise UiError(tr(f"note de « {new[0]} » introuvable", f"note of « {new[0]} » not found"))

    def expect_recorder(self, expected: str, after: str, wait: float = SETTLE) -> list[Node]:
        """Waits wait seconds, then reads the recorder buttons (maps.recorder_state); returns the dump.

        UiError when they do not read expected; after names what was done,
        for the message.
        """
        time.sleep(wait)
        nodes = self.ctx.device.dump()
        state = maps.recorder_state(nodes) or "?"
        if state != expected:
            raise UiError(
                tr(
                    f"après {after} : enregistreur « {state} », attendu « {expected} »",
                    f"after {after}: recorder « {state} », expected « {expected} »",
                )
            )
        return nodes

    def check_lock(self) -> None:
        """The lock layer over the paused Maps screen: a tap on Reprendre and back change nothing; a slide lifts it.

        The tap goes straight to Reprendre's centre, under the layer, with
        no scrolling: the layer takes swipes too.
        """
        ctx, d = self.ctx, self.ctx.device
        nodes = maps.lock_screen(d)
        resume = next((n for n in find_all(nodes, regex=maps.RESUME, class_name="Button") if n.visible), None)
        if resume is None:
            raise UiError(tr("« Reprendre » absent sous le verrou", "« Reprendre » missing under the lock"))
        d.tap(resume)
        nodes = self.expect_recorder(
            "paused", tr("un toucher sur « Reprendre » sous le verrou", "a tap on « Reprendre » under the lock")
        )
        if maps.unlock_handle(nodes) is None:
            raise UiError(tr("verrou levé par un toucher", "lock lifted by a tap"))
        d.back()
        time.sleep(SETTLE)
        nodes = d.dump()
        if maps.unlock_handle(nodes) is None or not find_all(nodes, text=maps.SOURCES, class_name="Button"):
            raise UiError(
                tr("le Retour d'Android a quitté l'écran Cartes verrouillé", "Android back left the locked Maps screen")
            )
        maps.slide_unlock(d)
        ctx.log(
            tr(
                "verrou : toucher et Retour sans effet, levé par glissement",
                "lock: tap and back without effect, lifted by a slide",
            )
        )

    def stop_from_maps(self) -> None:
        """Stops a recording left running: the lock lifted, « Arrêter » of the Maps screen held; MANUAL when it fails.

        The lock is lifted first (maps.slide_unlock) where it still covers
        the screen: under it, the way home is closed to touches and back.
        """
        ctx, d = self.ctx, self.ctx.device
        try:
            if maps.unlock_handle(d.dump()) is not None:
                maps.slide_unlock(d)
            nodes = maps.open_maps(d)
            if find_all(nodes, regex=maps.STOP, class_name="Button"):
                maps.hold_button(d, maps.STOP, nodes)
                maps.wait_recorder(d, maps.RECORD)
                ctx.log(tr("enregistrement arrêté", "recording stopped"))
        except Exception as exc:  # noqa: BLE001 — reported as MANUAL, the check's own failure stays the one shown
            ctx.log(tr(f"enregistrement non arrêté : {exc}", f"recording not stopped: {exc}"))
            ctx.manual(
                tr(
                    "arrêter l'enregistrement : lever le verrou (glisser la poignée), "
                    "puis Cartes › Arrêter, maintenu 1 s",
                    "stop the recording: lift the lock (slide the handle), then Cartes › Arrêter, held 1 s",
                )
            )

    def new_tracks(self, before: list[str]) -> list[str]:
        """The track rows of the Maps screen absent from before, newest first; [] when it cannot be read."""
        d = self.ctx.device
        try:
            nodes = maps.open_maps(d)
            new = [t for t in maps.track_items(nodes) if t not in before]
            if not new:
                app.tap_in_view(d, text=maps.TRACKS)
                new = [t for t in maps.track_items(d.dump()) if t not in before]
            return new
        except Exception:  # noqa: BLE001 — the caller reports a missing track
            return []

    def remember_note(self, track_row: str) -> None:
        """Keeps the title of the note track_row was recorded into for deletion, when one single note has it."""
        ctx, d = self.ctx, self.ctx.device
        listing = None
        for _ in range(2):  # a slow phone may leave the app on a back of reset_to_home: once more
            try:
                listing = app.open_notes_list(d, app.reset_to_home(d))
                break
            except Exception:  # noqa: BLE001 — the note stays unnamed, a MANUAL line follows
                continue
        if listing is None:
            return
        labels = [n.content_desc or n.text for n in listing]
        title = maps.note_title_for(track_row, labels)
        if title is None:
            return
        same = labels.count(app.OPEN_NOTE_DESC.format(title=title))
        if same != 1:
            ctx.log(
                tr(
                    f"{same} notes nommées « {title} » : aucune ne sera supprimée",
                    f"{same} notes named « {title} »: none is deleted",
                )
            )
            return
        self.notes.append(title)
        self.unnamed_note = ""

    def track_in_note(self) -> None:
        """A note gets a track entry: Pause and Arrêter, then stopped by a hold with its stats; the preview opens the map.

        A recording this check started is stopped again whatever fails
        (stop_from_maps).
        """
        ctx, d = self.ctx, self.ctx.device
        self.refuse_when_recording()
        listing = app.open_notes_list(d, app.reset_to_home(d))
        d.tap(d.require(listing, resource_id=app.NOTES_ADD_ID))
        d.tap(d.wait_for(timeout=10, resource_id=app.NOTE_TITLE_ID))
        # The app stores a new note at the title's first key: from here on it is to delete.
        self.notes.append(self.note_title)
        d.type_checked(self.note_title, {"resource_id": app.NOTE_TITLE_ID})
        d.hide_keyboard()
        nodes = d.wait_dump(timeout=10, resource_id=maps.NOTE_MORE_ID)
        if not [n for n in find_all(nodes, resource_id=maps.TRACK_ADD_ID) if n.visible]:
            d.tap(d.require(nodes, resource_id=maps.NOTE_MORE_ID))
        app.tap_in_view(d, resource_id=maps.TRACK_ADD_ID)
        stopped = False
        try:
            maps.wait_recorder(d, maps.STOP)
            self.note_with_track = True
            maps.wait_recorder(d, maps.PAUSE)
            time.sleep(NOTE_RECORD_SPAN)
            maps.hold_button(d, maps.STOP)
            d.wait_gone(timeout=15, regex=maps.STOP, class_name="Button")
            stopped = True
        finally:
            if not stopped:
                self.stop_from_maps()
        stats = d.wait_for(timeout=10, regex=maps.TRACK_STATS)
        ctx.log(tr(f"entrée arrêtée : « {stats.text} »", f"entry stopped: « {stats.text} »"))
        self.check_preview()
        app.tap_in_view(d, regex=maps.TRACK_OPEN_MAP)
        maps.wait_screen(d, text=maps.SOURCES, class_name="Button")
        self.log_drawn(tr("écran Cartes ouvert par l'aperçu", "Maps screen opened by the preview"), maps.wait_drawn(d))

    def check_preview(self) -> None:
        """The entry's preview draws its track, or reads « Aucun point enregistré. » when the GPS gave none.

        What the preview holds is read in the DOM (maps.read_preview): a
        release APK, which serves no DevTools, leaves it unchecked.
        """
        ctx, d = self.ctx, self.ctx.device
        deadline = time.monotonic() + PREVIEW_WAIT
        while True:
            state = maps.read_preview(d)
            if state is None:
                ctx.log(
                    tr(
                        "aperçu illisible sans APK de débogage : non vérifié",
                        "preview unreadable without a debug APK: not checked",
                    )
                )
                return
            if state == "map":
                bound = maps.PREVIEW_MAX_DOMINANT
                stats = maps.wait_drawn(d, timeout=PREVIEW_WAIT, frame=maps.TRACK_OPEN_MAP, max_dominant=bound)
                self.log_drawn(tr("aperçu", "preview"), stats, bound)
                return
            if state == maps.TRACK_NO_POINTS:
                ctx.log(
                    tr(
                        f"« {maps.TRACK_NO_POINTS} » : aperçu sans carte (aucun point reçu du GPS)",
                        f"« {maps.TRACK_NO_POINTS} »: preview without a map (no GPS point received)",
                    )
                )
                return
            if time.monotonic() >= deadline:
                raise UiError(tr(f"aperçu bloqué sur « {state} »", f"preview stuck on « {state} »"))
            time.sleep(0.5)

    def share_track(self) -> None:
        """The note's share sheet lists its track as « 🗺️ name — km — time »; « Fermer » closes it."""
        ctx, d = self.ctx, self.ctx.device
        if not self.note_with_track:
            raise ScenarioSkipped(tr("aucune note avec une trace", "no note holding a track"))
        app.open_notes_list(d, app.reset_to_home(d))
        app.open_note(d, self.note_title)
        nodes = maps.open_share_sheet(d)
        row = maps.track_share_row(nodes)
        maps.close_share_sheet(d, nodes)
        if row is None:
            raise UiError(tr("aucune ligne « 🗺️ … » dans la feuille", "no « 🗺️ … » row in the sheet"))
        ctx.log(tr(f"ligne de la trace : « {row} »", f"track row: « {row} »"))

    def delete_notes(self) -> None:
        """Deletes the notes this run made; each one it cannot delete leaves a MANUAL line."""
        ctx = self.ctx
        if self.unnamed_note:
            ctx.manual(tr(f"supprimer {self.unnamed_note}", f"delete {self.unnamed_note}"))
        if not self.notes:
            raise ScenarioSkipped(tr("aucune note créée", "no note made"))
        failed = []
        for title in self.notes:
            try:
                nfc.delete_own_note(ctx, title)
                ctx.log(tr(f"note « {title} » supprimée", f"note « {title} » deleted"))
            except Exception:  # noqa: BLE001 — each note is tried, the failure is raised after
                ctx.manual(tr(f"supprimer la note « {title} »", f"delete the note « {title} »"))
                failed.append(title)
        if failed:
            raise UiError(tr(f"notes non supprimées : {failed}", f"notes not deleted: {failed}"))


def run(ctx) -> None:
    state = MapsRun(ctx)
    steps = (
        state.screen,
        lambda: state.map_of(maps.OPENSTREETMAP),
        lambda: state.zones_of(maps.OPENSTREETMAP),
        lambda: state.map_of(maps.OPENFREEMAP),
        lambda: state.zones_of(maps.OPENFREEMAP),
        state.zone_download,
        state.source_form,
        state.record_from_maps,
        state.track_in_note,
        state.share_track,
        state.delete_notes,
    )
    try:
        for name, step in zip(CHECKS, steps, strict=True):
            ctx.check(name, step)
    finally:
        state.restore_source()
