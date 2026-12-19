"""The Maps screens on the phone: each built-in source drawn, offline zones, sources, tracks, profiles, settings,
the measures dashboard and the compass calibration.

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
- ``menu_trace``: in that note, the track entry's face shows no « Où est
  cette trace ? », and its ⋯ offers it, « Déplacer vers une autre note… »
  and no « Dans la note « … » »; the picker, searched for the note the
  Maps recording made, moves the track there once its confirmation opens
  on « Elle quitte « <note> » et s'ajoute à la fin de « <other> » … »; in
  the Maps list the same track shows no « Où est « <name> » ? » button,
  and its ⋯ then offers « Où est cette trace ? » and reads « Dans la note
  « <other> » », and « Annuler » closes it. Each row read is logged;
  skipped without both notes;
- ``profil_auto``: the active profile read on « Réglages de la carte »,
  « Auto » is chosen through the round button « Choisir un profil »; on a
  debug APK the map view's ``data-pitch`` reads CAR_PITCH within TILT_WAIT
  seconds of following (a release APK leaves it « non vérifié », a view
  drawing no position skips); the profile read first is chosen again;
- ``reglages_carte``: « Réglages de la carte » lists Marche, Vélo and
  Auto, one of them « Actif », the north choice (« Nord géographique
  (vrai) », « Nord magnétique ») and « Exporter toutes les traces »,
  shown with or without a server; whether its « Odoo » section shows is
  logged, never a failure, since it follows the servers the phone holds;
  Android back returns to Cartes;
- ``guide_gestes``: the round button « Aide sur les gestes » opens the
  guide « Gestes sur la carte » on « Fiche 1 sur 7 »; « Suivant » shows
  « Fiche 2 sur 7 », « Recentrer »; « Fermer » closes it and the
  Maps screen shows again. The guide that opens by itself the first time
  is closed by every opening of the Maps screen (maps.wait_maps);
- ``tableau_de_bord``: the measures banner's cells open the full-screen
  dashboard, which shows « Tableau de bord » and « Vitesse »; Android
  back closes it and the Maps screen shows again. A folded banner is
  unfolded to reach its cells, then folded again (else a ``MANUAL:``
  line), since the app keeps that state;
- ``calibration_boussole``: « Réglages de la carte » › « Calibrer la
  boussole » shows the screen's title and its accuracy line (« Précision
  : … ») or « Ce téléphone n'a pas de boussole. »; the level read is
  logged, and « C'est bon » when it shows, never a failure, since both
  follow the phone's sensor; Android back returns to « Réglages de la
  carte »;
- ``notes_supprimees``: the notes the two recordings made are deleted
  through the note list's edit mode (nfc.delete_own_note), which also
  discards their points; its dialog's « Supprimer partout », when
  offered, also deletes the copies their tracks sent to Odoo.

A recording already running when the scenario starts is never touched:
the two recording checks are then skipped. Android's permission request
in front of a map (the position the Maps screen asks for) is dismissed
by back, which refuses nothing, and the map shows without a position;
the one a recording needs (location, notifications) is never answered:
that check is skipped, to run again once a person has answered it.

Left to a person, printed as ``MANUAL: …`` on every run (MANUAL): what
the heading does in a person's hand, at standstill, in a car mount and
when the screen sleeps; the map's 2- and 3-finger gestures (tilt,
sideways drag, 2-finger zoom out, recenter), since ``adb shell input``
injects a single pointer; a stopped track reaching Odoo's GPS tracks; the
exports of a track's ⋯ sheet and the .zip of all tracks opening in another
app, and a track opened in an installed map app; a moved track's GPS
track in Odoo, and the sheet that says why a track waits; the dashboard in
landscape on a car mount, the screen it keeps on, the figure 8 that
calibrates the compass, the speed while driving, and the compass stopping
with the screen off on the calibration screen.

Writes: two notes with one track each, the track of ``UIA trace
<stamp>`` then moved into the other (menu_trace), both deleted by the
last check (a note it could not delete leaves a ``MANUAL:`` line naming
it); one zone, its
tiles and its style files, downloaded from OpenFreeMap within its limits
and deleted by its own check (a zone it could not delete leaves a
``MANUAL:`` line naming it; tiles another zone covers stay); the active
source and the active profile, each put back as it was read (else a
``MANUAL:`` line). Downloads map tiles over the network, as the screen
does. No source is saved; nothing goes to a server.
"""

from __future__ import annotations

import re
import time

from uia import app, maps, nfc
from uia.errors import ScenarioSkipped, UiError
from uia.lang import tr
from uia.nodes import Node, find_all

NAME = "maps"
TITLE = ("Cartes, sources, zones, traces et profils", "Maps, sources, zones, tracks and profiles")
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
    "menu_trace",
    "profil_auto",
    "reglages_carte",
    "guide_gestes",
    "tableau_de_bord",
    "calibration_boussole",
    "notes_supprimees",
)
# Each item is a (French, English) pair.
MANUAL = (
    (
        "en marchant, téléphone en main, l'icône de position tourne avec la direction de la marche",
        "walking with the phone in hand, the position icon turns with the walking direction",
    ),
    (
        "à l'arrêt, l'icône suit la boussole quand on tourne le téléphone sur lui-même",
        "at a standstill, the icon follows the compass when the phone is turned around",
    ),
    (
        "profil Auto, téléphone debout sur un support de voiture : la direction reste juste en roulant",
        "Auto profile, the phone upright in a car mount: the heading stays right while driving",
    ),
    (
        "écran mis en veille sur Cartes : la boussole s'arrête (batterie), reprend au réveil",
        "screen put to sleep on Cartes: the compass stops (battery), resumes on wake",
    ),
    (
        "gestes sur la carte : 3 doigts glissés vers le haut ou le bas l'inclinent (bulle « Inclinaison N° »), "
        "vers la gauche ou la droite ne font rien et ne déplacent pas la carte ; un toucher à 2 doigts "
        "dézoome d'un cran ; un toucher à 3 doigts recentre",
        "map gestures: 3 fingers dragged up or down tilt the map (toast « Tilt N° »), left or right do nothing "
        "and never pan the map; a 2-finger tap zooms out one step; a 3-finger tap recenters",
    ),
    (
        (
            "avec un serveur Odoo muni de geo_track : une trace arrêtée d'une note synchronisée avec ce serveur"
            " apparaît dans Odoo › Traces GPS après le retour au premier plan"
        ),
        (
            "with an Odoo server that has geo_track: a stopped track of a note synced with that server shows"
            " in Odoo › GPS Tracks after returning to the foreground"
        ),
    ),
    (
        (
            "une trace d'une note synchronisée avec aucun serveur reste sur le téléphone : son ⋯ dit « Note non"
            " synchronisée » ; Options › Synchronisation › « Synchroniser toutes les notes » l'envoie au serveur"
        ),
        (
            "a track of a note synced with no server stays on the phone: its ⋯ says « Note not synced »;"
            " Options › Sync › « Sync all notes » sends it to the server"
        ),
    ),
    (
        (
            "⋯ › Exporter… sur une trace : GPX, KML et GeoJSON ouvrent le partage Android avec un fichier"
            " qu'une autre app (OsmAnd, Google Earth) ouvre ; Exporter toutes les traces partage un .zip"
        ),
        (
            "⋯ › Export… on a track: GPX, KML and GeoJSON open Android's share sheet with a file another app"
            " (OsmAnd, Google Earth) opens; Export all tracks shares a .zip"
        ),
    ),
    (
        (
            "⋯ › Ouvrir dans une appli de carte ouvre la trace dans une appli de carte installée ;"
            " sans appli, le message propose Exporter…"
        ),
        (
            "⋯ › Open in a map app opens the track in an installed map app;"
            " with none, the message offers Export…"
        ),
    ),
    (
        (
            "tableau de bord en paysage sur un support d'auto : lisible d'un coup d'œil, l'écran reste allumé"
            " au-delà du délai de mise en veille, puis reprend ce délai une fois le tableau fermé"
        ),
        (
            "dashboard in landscape on a car mount: readable at a glance, the screen stays on past the sleep"
            " delay, then goes back to that delay once the dashboard is closed"
        ),
    ),
    (
        (
            "Calibrer la boussole : un grand 8 tracé en faisant pivoter le poignet amène « Précision : bonne »"
            " en 5 à 10 s, puis « C'est bon » ; sans « bonne » après 15 s, une ligne demande de pivoter davantage"
        ),
        (
            "Calibrer la boussole: a large 8 drawn while turning the wrist brings « Précision : bonne » (good)"
            " within 5 to 10 s, then « C'est bon »; without « bonne » after 15 s, a line asks to turn it more"
        ),
    ),
    (
        "en roulant, la vitesse du bandeau suit celle de l'auto ; arrêté à un feu rouge, elle lit 0 km/h",
        "while driving, the banner's speed matches the car's; stopped at a red light, it reads 0 km/h",
    ),
    (
        "écran éteint sur la page de calibration : la boussole s'arrête (batterie), reprend au réveil",
        "screen off on the calibration page: the compass stops (battery), resumes on wake",
    ),
    (
        (
            "avec un serveur Odoo : ⋯ › Déplacer vers une autre note… sur une trace envoyée ; après la synchro"
            " des deux notes, Odoo › Traces GPS garde le même enregistrement, détaché de la tâche de l'ancienne"
            " note et rattaché à celle de la nouvelle ; « 🗺️ Trace » passe d'une description à l'autre"
        ),
        (
            "with an Odoo server: ⋯ › Move to another note… on a sent track; after both notes sync, Odoo › GPS"
            " Tracks keeps the same record, detached from the old note's task and tied to the new one's;"
            " « 🗺️ Trace » moves from one description to the other"
        ),
    ),
    (
        (
            "trace en attente : ⋯ › la ligne « En attente » ouvre « Pourquoi cette trace attend », qui dit la"
            " cause (file, prochaine tentative, erreur) ; logcat montre une ligne « [track] … » sans nom ni serveur"
        ),
        (
            "waiting track: ⋯ › the « En attente » line opens « Pourquoi cette trace attend », which says the"
            " cause (queue, next try, error); logcat shows one « [track] … » line with no name nor server"
        ),
    ),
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
#: Seconds the map is given to tilt to the car profile's pitch once following.
TILT_WAIT = 20.0
#: Seconds the move picker is given to list the target note once its title is typed.
PICKER_WAIT = 10.0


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
        #: The profile read « Actif » by profil_auto before it chose « Auto »; chosen again after.
        self.initial_profile: str | None = None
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

    def track_menu(self) -> None:
        """In the note, the track's ⋯ offers « Déplacer… » and « Où est cette trace ? », and no « Dans la
        note »; the entry's face shows no « Où est cette trace ? ». The track moves to the note the Maps
        recording made; in the Maps list the track shows no « Où est « <name> » ? » button, and its ⋯
        offers « Où est cette trace ? » and names that note.

        A label counts in a node's text and in its content-desc alike (maps.labels_hold, maps.sheet_offers).

        Both notes are this run's own and are deleted by the last check. Nothing goes to a server:
        the confirmation is read for its first sentence only.

        The track's name is read in the note from its ⋯'s aria-label (« Actions de la trace <name> »),
        the note holding one track; the same ⋯ is then found in the Maps list by that label. The
        picker's search gets the target title as ``input text`` can type it (maps.move_query).
        """
        ctx, d = self.ctx, self.ctx.device
        others = [title for title in self.notes if title != self.note_title]
        if not self.note_with_track or not others:
            raise ScenarioSkipped(
                tr(
                    "il faut la note avec une trace et la note de l'enregistrement depuis Cartes",
                    "needs the note holding a track and the note of the recording from Maps",
                )
            )
        other = others[0]
        app.open_notes_list(d, app.reset_to_home(d))
        app.open_note(d, self.note_title)
        prefix = maps.TRACK_MENU_DESC.format(name="")
        nodes = d.wait_dump(timeout=10, regex="^" + re.escape(prefix))
        menus = [n for n in nodes if n.content_desc.startswith(prefix)]
        if len(menus) != 1:
            raise UiError(tr(f"{len(menus)} ⋯ de trace dans la note", f"{len(menus)} track ⋯ in the note"))
        desc = menus[0].content_desc
        if maps.labels_hold(nodes, maps.TRACK_WHERE):
            raise UiError(
                tr(
                    f"« {maps.TRACK_WHERE} » encore sur l'entrée de trace",
                    f"« {maps.TRACK_WHERE} » still on the track entry",
                )
            )
        sheet = self.open_track_sheet(desc)
        rows = maps.sheet_rows(sheet)
        ctx.log(tr(f"⋯ dans la note : {rows}", f"⋯ in the note: {rows}"))
        problem = ""
        if not maps.sheet_offers(sheet, maps.TRACK_WHERE):
            problem = tr(f"« {maps.TRACK_WHERE} » absent de la feuille", f"« {maps.TRACK_WHERE} » missing from the sheet")
        elif not any(maps.TRACK_MOVE in row for row in rows):
            problem = tr(f"« {maps.TRACK_MOVE} » absent de la feuille", f"« {maps.TRACK_MOVE} » missing from the sheet")
        elif maps.in_note_title(rows) is not None:
            problem = tr("« Dans la note » offert dans sa propre note", "« Dans la note » offered in its own note")
        if problem:
            self.close_track_sheet()
            raise UiError(problem)
        app.tap_in_view(d, contains=maps.TRACK_MOVE)
        nodes = d.wait_dump(timeout=15, text=maps.MOVE_TITLE)
        field = maps.move_search_field(nodes)
        if field is None:
            raise UiError(tr("champ de recherche absent du choix de note", "search field missing from the note picker"))
        d.tap(field)
        d.type_checked(maps.move_query(other), maps.move_search_field)
        d.hide_keyboard()
        row = self.wait_picker_row(other)
        d.tap(row)
        message = d.wait_for(timeout=10, resource_id=nfc.DIALOG_MESSAGE).text
        ctx.log(tr(f"confirmation : « {message} »", f"confirmation: « {message} »"))
        if not maps.move_confirm_expected(message, self.note_title, other):
            d.back()
            raise UiError(
                tr(
                    f"la confirmation ne nomme pas « {self.note_title} » puis « {other} »",
                    f"the confirmation does not name « {self.note_title} » then « {other} »",
                )
            )
        d.tap(d.wait_for(timeout=5, resource_id=nfc.DIALOG_OK))
        d.wait_gone(timeout=10, resource_id=nfc.DIALOG_MESSAGE)
        if not maps.track_items(maps.open_maps(d)):
            app.tap_in_view(d, text=maps.TRACKS)
        named = maps.WHERE_NAMED.format(title=desc[len(prefix) :])
        if maps.labels_hold(d.wait_dump(timeout=10, desc=desc), named):
            raise UiError(tr(f"« {named} » encore dans la liste de Cartes", f"« {named} » still in the Maps list"))
        sheet = self.open_track_sheet(desc)
        rows = maps.sheet_rows(sheet)
        ctx.log(tr(f"⋯ dans Cartes : {rows}", f"⋯ in Maps: {rows}"))
        self.close_track_sheet()
        if not maps.sheet_offers(sheet, maps.TRACK_WHERE):
            raise UiError(
                tr(
                    f"« {maps.TRACK_WHERE} » absent de la feuille de Cartes",
                    f"« {maps.TRACK_WHERE} » missing from the Maps sheet",
                )
            )
        moved_to = maps.in_note_title(rows)
        if moved_to != other:
            raise UiError(
                tr(
                    f"la trace se dit dans « {moved_to} », attendu « {other} »",
                    f"the track reads in « {moved_to} », expected « {other} »",
                )
            )

    def wait_picker_row(self, title: str) -> Node:
        """The move picker's row of title (maps.move_picker_row), polled for PICKER_WAIT seconds; UiError after."""
        d = self.ctx.device
        deadline = time.monotonic() + PICKER_WAIT
        while True:
            row = maps.move_picker_row(d.dump(), title)
            if row is not None:
                return row
            if time.monotonic() >= deadline:
                raise UiError(tr(f"« {title} » absente du choix de note", f"« {title} » missing from the note picker"))
            time.sleep(0.5)

    def open_track_sheet(self, desc: str) -> list[Node]:
        """Taps the ⋯ whose aria-label is desc; returns the dump once its sheet shows « Renommer ».

        The sheet is left open: the caller taps a row or closes it (close_track_sheet).
        """
        d = self.ctx.device
        app.tap_in_view(d, desc=desc)
        return d.wait_dump(timeout=15, contains=maps.TRACK_RENAME)

    def close_track_sheet(self) -> None:
        """Closes the open ⋯ sheet by its « Annuler », the last one of the dump; nothing is chosen."""
        d = self.ctx.device
        cancel = [n for n in find_all(d.dump(), text=maps.SHEET_CANCEL, class_name="Button") if n.visible]
        if not cancel:
            raise UiError(
                tr(f"« {maps.SHEET_CANCEL} » absent de la feuille", f"« {maps.SHEET_CANCEL} » missing from the sheet")
            )
        d.tap(cancel[-1])
        d.wait_gone(timeout=10, contains=maps.TRACK_RENAME)

    # ── Profiles and map settings ────────────────────────────────────────

    def car_profile(self) -> None:
        """« Auto » chosen by the profile button tilts the followed map to CAR_PITCH; the first profile is put back.

        The active profile is read first on the settings page; it is chosen
        again whatever fails (restore_profile).
        """
        ctx, d = self.ctx, self.ctx.device
        maps.open_maps(d)
        self.initial_profile = maps.active_profile(maps.open_map_settings(d))
        if self.initial_profile is None:
            raise UiError(
                tr(
                    f"aucun profil lu « {maps.PROFILE_ACTIVE} » sur « {maps.SETTINGS} »",
                    f"no profile reads « {maps.PROFILE_ACTIVE} » on « {maps.SETTINGS} »",
                )
            )
        ctx.log(tr(f"profil actif : {self.initial_profile}", f"active profile: {self.initial_profile}"))
        try:
            maps.open_maps(d)
            maps.choose_profile(d, maps.PROFILE_CAR)
            self.check_tilt()
        finally:
            self.restore_profile()

    def check_tilt(self) -> None:
        """The followed map's data-pitch reaches CAR_PITCH within TILT_WAIT seconds; read in the DOM (debug APK).

        A release APK, which serves no DevTools, leaves it unchecked. The
        camera tilts only while following a position: when the first read
        finds follow off, « Suivre la position » turns it on
        (maps.ensure_follow); a map still flat after TILT_WAIT is skipped
        when the view draws no position (maps.camera_has_position), else
        fails.
        """
        ctx, d = self.ctx, self.ctx.device
        followed = False
        deadline = time.monotonic() + TILT_WAIT
        while True:
            value = maps.page_value(d, maps.CAMERA_EXPRESSION)
            if not isinstance(value, dict):
                ctx.log(
                    tr(
                        "inclinaison illisible sans APK de débogage : non vérifié",
                        "tilt unreadable without a debug APK: not checked",
                    )
                )
                return
            if not followed:
                maps.ensure_follow(d, value)
                followed = True
            angles = maps.camera_angles(value)
            if angles is not None and angles[0] == maps.CAR_PITCH:
                ctx.log(
                    tr(
                        f"« {maps.PROFILE_CAR} » : inclinaison {angles[0]}°, cap {angles[1]}°",
                        f"« {maps.PROFILE_CAR} »: tilt {angles[0]}°, bearing {angles[1]}°",
                    )
                )
                return
            if time.monotonic() >= deadline:
                break
            time.sleep(0.5)
        read = f"{angles[0]}°" if angles else "?"
        if not maps.camera_has_position(value):
            raise ScenarioSkipped(
                tr(
                    f"aucune position reçue : la carte ne s'incline qu'en suivant une position (lu {read})",
                    f"no position received: the map tilts only while following one (read {read})",
                )
            )
        raise UiError(
            tr(
                f"inclinaison {read} après {TILT_WAIT:.0f} s de suivi, attendue {maps.CAR_PITCH}°",
                f"tilt {read} after {TILT_WAIT:.0f} s following, expected {maps.CAR_PITCH}°",
            )
        )

    def restore_profile(self) -> None:
        """Chooses the profile read by car_profile again; a MANUAL line when it cannot be."""
        ctx, d = self.ctx, self.ctx.device
        if self.initial_profile in (None, maps.PROFILE_CAR):
            return
        try:
            maps.open_maps(d)
            maps.choose_profile(d, self.initial_profile)
            ctx.log(tr(f"profil « {self.initial_profile} » remis", f"profile « {self.initial_profile} » put back"))
        except Exception as exc:  # noqa: BLE001 — reported as MANUAL, the check's own outcome stays the one shown
            ctx.log(tr(f"profil non remis : {exc}", f"profile not put back: {exc}"))
            ctx.manual(
                tr(
                    f"remettre le profil « {self.initial_profile} » : Cartes › Choisir un profil",
                    f"put the profile « {self.initial_profile} » back: Cartes › Choisir un profil",
                )
            )

    def map_settings(self) -> None:
        """« Réglages de la carte » lists the three profiles, one active, the north choice and the export; back returns.

        Its « Odoo » section is logged as shown or absent, never failed: it
        shows only when the phone holds a server.
        """
        ctx, d = self.ctx, self.ctx.device
        maps.open_maps(d)
        nodes = maps.open_map_settings(d)
        missing = maps.settings_missing(nodes)
        if missing:
            raise UiError(
                tr(f"absents de « {maps.SETTINGS} » : {missing}", f"missing from « {maps.SETTINGS} »: {missing}")
            )
        active = maps.active_profile(nodes)
        if active is None:
            raise UiError(
                tr(
                    f"pas un seul profil « {maps.PROFILE_ACTIVE} »",
                    f"not exactly one profile « {maps.PROFILE_ACTIVE} »",
                )
            )
        profiles, north = ", ".join(maps.PROFILES), f"{maps.NORTH_TRUE}, {maps.NORTH_MAGNETIC}"
        ctx.log(
            tr(
                f"profils {profiles}, actif : {active} ; nord : {north}",
                f"profiles {profiles}, active: {active}; north: {north}",
            )
        )
        if maps.odoo_section_shown(nodes):
            ctx.log(tr("section Odoo : affichée", "Odoo section: shown"))
        else:
            ctx.log(tr("section Odoo : absente", "Odoo section: absent"))
        d.back()
        maps.wait_screen(d, text=maps.SOURCES, class_name="Button")

    def gestures_guide(self) -> None:
        """« Aide sur les gestes » opens the guide on its first card; « Suivant » shows the second; « Fermer » closes."""
        ctx, d = self.ctx, self.ctx.device
        maps.open_maps(d)
        nodes = maps.open_guide(d)
        first = maps.guide_card(nodes)
        if first != (1, maps.GUIDE_CARDS):
            raise UiError(
                tr(
                    f"le guide s'ouvre sur la fiche {first}, attendue (1, {maps.GUIDE_CARDS})",
                    f"the guide opens on card {first}, expected (1, {maps.GUIDE_CARDS})",
                )
            )
        app.tap_in_view(d, nodes=nodes, text=maps.GUIDE_NEXT, class_name="Button")
        second = f"Fiche 2 sur {maps.GUIDE_CARDS}"
        nodes = d.wait_dump(timeout=10, text=second)
        if not find_all(nodes, text=maps.GUIDE_SECOND):
            raise UiError(
                tr(
                    f"« {maps.GUIDE_SECOND} » absent de la fiche 2",
                    f"« {maps.GUIDE_SECOND} » missing from card 2",
                )
            )
        maps.close_guide(d, nodes)
        maps.wait_screen(d, text=maps.SOURCES, class_name="Button")
        ctx.log(
            tr(
                f"guide : fiche 1 puis « {maps.GUIDE_SECOND} », fermé",
                f"guide: card 1 then « {maps.GUIDE_SECOND} », closed",
            )
        )

    # ── Measures dashboard and compass calibration ───────────────────────

    def dashboard(self) -> None:
        """The banner's cells open the dashboard with its title and the speed; Android back closes it.

        A banner the check unfolded to reach its cells is folded again
        (fold_banner), whatever the check's outcome: the unfold is recorded
        before the waits for the cells and the dashboard, which can fail.
        """
        ctx, d = self.ctx, self.ctx.device
        maps.open_maps(d)
        unfolded = maps.unfold_banner(d)
        try:
            nodes = maps.open_dashboard(d)
            missing = [label for label in (maps.DASHBOARD_TITLE, maps.MEASURE_SPEED) if not find_all(nodes, text=label)]
            if missing:
                raise UiError(
                    tr(
                        f"absents du « {maps.DASHBOARD_TITLE} » : {missing}",
                        f"missing from « {maps.DASHBOARD_TITLE} »: {missing}",
                    )
                )
            d.back()
            try:
                d.wait_gone(timeout=10, text=maps.DASHBOARD_TITLE)
            except UiError:
                raise UiError(
                    tr(
                        f"le retour Android laisse « {maps.DASHBOARD_TITLE} » ouvert",
                        f"Android back leaves « {maps.DASHBOARD_TITLE} » open",
                    )
                ) from None
            maps.wait_screen(d, text=maps.SOURCES, class_name="Button")
        finally:
            if unfolded:
                self.fold_banner()
        ctx.log(
            tr(
                f"« {maps.DASHBOARD_TITLE} » ouvert depuis le bandeau, « {maps.MEASURE_SPEED} » lue,"
                " fermé par le retour Android",
                f"« {maps.DASHBOARD_TITLE} » opened from the banner, « {maps.MEASURE_SPEED} » read,"
                " closed by Android back",
            )
        )

    def fold_banner(self) -> None:
        """Folds the measures banner again by « Masquer les mesures »; a MANUAL line when it cannot be.

        A banner that already reads « Afficher les mesures » (an unfold tap
        the app did not act on) is left as it is.
        """
        ctx, d = self.ctx, self.ctx.device
        try:
            if find_all(d.dump(), regex=maps.MEASURES_SHOW, class_name="Button"):
                ctx.log(tr("bandeau des mesures déjà replié", "measures banner already folded"))
                return
            maps.tap_button(d, maps.MEASURES_HIDE)
            d.wait_for(timeout=10, regex=maps.MEASURES_SHOW, class_name="Button")
            ctx.log(tr("bandeau des mesures replié de nouveau", "measures banner folded again"))
        except Exception as exc:  # noqa: BLE001 — reported as MANUAL, the check's own outcome stays the one shown
            ctx.log(tr(f"bandeau non replié : {exc}", f"banner not folded: {exc}"))
            label = maps.MEASURES_HIDE.pattern.lstrip("^")
            ctx.manual(
                tr(
                    f"replier le bandeau des mesures : Cartes › « {label} »",
                    f"fold the measures banner: Cartes › « {label} »",
                )
            )

    def compass_calibration(self) -> None:
        """« Calibrer la boussole » from the settings page shows its title and accuracy; back returns to the page.

        The level read, and « C'est bon » when it shows, are logged and never
        failed: both follow the phone's sensor and how it was last moved.
        """
        ctx, d = self.ctx, self.ctx.device
        maps.open_maps(d)
        nodes = maps.open_compass(d)
        if not find_all(nodes, text=maps.COMPASS_TITLE):
            raise UiError(tr(f"titre « {maps.COMPASS_TITLE} » absent", f"heading « {maps.COMPASS_TITLE} » missing"))
        level = maps.compass_accuracy(nodes)
        ctx.log(tr(f"précision de la boussole : {level}", f"compass accuracy: {level}"))
        if find_all(nodes, text=maps.COMPASS_DONE):
            ctx.log(tr(f"« {maps.COMPASS_DONE} » affiché", f"« {maps.COMPASS_DONE} » shown"))
        d.back()
        maps.wait_map_settings(d)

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
        state.track_menu,
        state.car_profile,
        state.map_settings,
        state.gestures_guide,
        state.dashboard,
        state.compass_calibration,
        state.delete_notes,
    )
    try:
        for name, step in zip(CHECKS, steps, strict=True):
            ctx.check(name, step)
        for item in MANUAL:
            ctx.manual(tr(*item))
    finally:
        state.restore_source()
