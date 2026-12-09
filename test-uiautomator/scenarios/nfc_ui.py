"""The NFC tool's screens on the phone: Options entry, wizard, approach, templates, history.

Checks only what the Vitest suite cannot see, on a real WebView and the
real NFC plugin; no card is touched. Each check starts from the home
screen and may fail alone:

- ``options_outil_et_engrenage``: the Options page, read down to its end,
  holds « Cartes NFC » and no « Réglages NFC » entry; « Cartes NFC » opens
  the tool, whose ⚙ opens the settings screen (read, never changed);
- ``ecriture_texte_jauge_portee``: Écrire › Texte › Continuer, a text
  typed: the gauge « Place utilisée » with its size in bytes, and the
  reach line « Sur un autre téléphone, il faut une app NFC »;
- ``point_geo_trois_formats``: Écrire › Point géographique shows the
  three formats (OpenStreetMap, Google Maps, geo:);
- ``point_geo_osm_par_defaut``: the OpenStreetMap link is the one chosen,
  read on the radio, else in the DOM through the WebView DevTools (debug
  APK only); skipped when neither exposes the state;
- ``armer_puis_annuler``: « Écrire sur la carte » shows the approach
  screen waiting for the card, and « Annuler » closes it and disarms the
  plugin (the tool's idle line is back). Keep NFC cards away from the
  phone while it runs: a card touched in those seconds would be written;
- ``modele_survit_au_redemarrage``: a template saved under a unique name
  ``uia-nfc-AAAAMMJJ-HHMMSS`` is still listed after the app is stopped and
  started again (its data stays), then is deleted. A template the check
  saved but could not delete leaves a ``MANUAL:`` line naming it;
- ``capture_ajouter_a_une_note``: with a read in the history, its entry's
  « Ajouter à une note » opens the note picker; the screen, in the phone's
  current theme, is saved as a PNG under out/, then the picker is
  closed. Skipped when the history is off or holds no read with that
  action.

The tool needs Android with an NFC reader switched on and the tool on in
Réglages NFC; otherwise every check but the first is skipped with the
tool's own note. An emulator has no NFC reader.

Writes: one template on the phone, deleted by the same check. Nothing
goes to a server; no card is written, erased nor locked.
"""

from __future__ import annotations

import time

from uia import app, nfc, webview
from uia.errors import ScenarioSkipped, UiError, UiTimeout
from uia.lang import tr

NAME = "nfc_ui"
TITLE = ("Écrans de l'outil NFC", "NFC tool screens")

#: The text typed into the Texte editor; never written to a card.
UI_TEXT = "UIA NFC ecran"
#: The checks, in order.
CHECKS = (
    "options_outil_et_engrenage",
    "ecriture_texte_jauge_portee",
    "point_geo_trois_formats",
    "point_geo_osm_par_defaut",
    "armer_puis_annuler",
    "modele_survit_au_redemarrage",
    "capture_ajouter_a_une_note",
)
#: How long the history list is polled for its first entry after it opens.
HISTORY_LOAD = 6.0
#: How many history entries are opened, at most, to find one offering « Ajouter à une note ».
HISTORY_TRIES = 3


def stamp() -> str:
    return time.strftime("%Y%m%d-%H%M%S")


def template_name() -> str:
    """A unique ASCII template name, typable by ``input text``."""
    return f"uia-nfc-{stamp()}"


def check_options_and_gear(ctx) -> None:
    """Options lists « Cartes NFC » and no « Réglages NFC »; the tool's ⚙ opens the settings."""
    d = ctx.device
    nfc.open_options(d)
    labels = nfc.options_labels(d)
    if any(nfc.SETTINGS_LINK in label for label in labels):
        raise UiError(tr(f"Options montre « {nfc.SETTINGS_LINK} »", f"Options shows « {nfc.SETTINGS_LINK} »"))
    if not any(nfc.OPTIONS_NFC in label for label in labels):
        raise UiError(tr(f"« {nfc.OPTIONS_NFC} » absent des Options", f"« {nfc.OPTIONS_NFC} » missing from Options"))
    app.tap_in_view(d, desc=nfc.OPTIONS_NFC)
    d.tap(d.wait_for(timeout=10, desc=nfc.SETTINGS_LINK))
    d.wait_for(timeout=10, text=nfc.SETTINGS_HINT)
    d.wait_for(timeout=10, text=nfc.SETTING_TOOL)


def check_text_gauge_reach(ctx) -> None:
    """Écrire › Texte with a text typed shows the gauge with a size in bytes and the reach line."""
    d = ctx.device
    nfc.open_text_editor(d, UI_TEXT)
    nfc.bring_into_view(d, nfc.gauge, nfc.GAUGE_TITLE)
    size = nfc.gauge_size(d.dump())
    if size is None:
        raise UiError(
            tr(
                f"jauge sans taille ({nfc.GAUGE_SIZE_RE.pattern})",
                f"gauge without its size ({nfc.GAUGE_SIZE_RE.pattern})",
            )
        )
    nfc.scroll_into_view(d, nfc.REACH_NFC_APP, text=nfc.REACH_NFC_APP)
    ctx.log(tr(f"jauge : {size}", f"gauge: {size}"))


def open_geo_editor(d) -> list:
    """The tool, Écrire › Point géographique › Continuer, scrolled to the formats; returns that dump."""
    nfc.open_tool(d)
    nfc.open_writer(d, nfc.WRITER_GEO)
    nfc.scroll_into_view(d, nfc.GEO_FORMATS[-1], contains=nfc.GEO_FORMATS[-1])
    return d.dump()


def check_geo_formats(ctx, seen: dict) -> None:
    """The point editor lists the three formats; keeps the dump in seen for the next check."""
    nodes = open_geo_editor(ctx.device)
    missing = [f for f in nfc.GEO_FORMATS if not any(n.label.startswith(f) for n in nodes)]
    if missing:
        raise UiError(tr(f"formats absents : {missing}", f"missing formats: {missing}"))
    seen["geo"] = nodes


def check_geo_default(ctx, seen: dict) -> None:
    """The OpenStreetMap link is the chosen format: from the dump, else from the DOM."""
    d = ctx.device
    nodes = seen.pop("geo", None) or open_geo_editor(d)
    index = nfc.checked_format(nodes)
    source = "dump"
    if index is None:
        index = webview.choice_index(d, nfc.GEO_FORMAT_GROUP, list(nfc.GEO_FORMATS))
        source = "DOM"
    if index is None:
        raise ScenarioSkipped(tr("format choisi illisible : ", "chosen format unreadable: ") + tr(*nfc.NO_STATE))
    if index != 0:
        raise UiError(
            tr(
                f"format choisi : « {nfc.GEO_FORMATS[index]} », attendu « {nfc.GEO_FORMATS[0]} »",
                f"chosen format: « {nfc.GEO_FORMATS[index]} », expected « {nfc.GEO_FORMATS[0]} »",
            )
        )
    ctx.log(tr(f"« {nfc.GEO_FORMATS[0]} » choisi ({source})", f"« {nfc.GEO_FORMATS[0]} » chosen ({source})"))


def check_arm_cancel(ctx) -> None:
    """« Écrire sur la carte » shows the approach screen waiting; « Annuler » closes it and disarms."""
    d = ctx.device
    nfc.open_text_editor(d, UI_TEXT)
    nfc.arm(d)
    try:
        d.wait_for(timeout=10, text=nfc.APPROACH_WAITING)
    finally:
        nfc.cancel_approach(d)


def check_template_restart(ctx) -> None:
    """A template saved under a unique name is listed after a stop and start of the app, then deleted."""
    d = ctx.device
    name = template_name()
    nfc.open_text_editor(d, UI_TEXT)
    nfc.save_template(d, name)
    deleted = False
    try:
        nfc.template_saved(d, name)
        ctx.log(tr(f"modèle « {name} » enregistré", f"template « {name} » saved"))
        d.force_stop()
        time.sleep(1)
        app.reset_to_home(d, timeout=60)
        nfc.open_templates(d)
        try:
            nfc.scroll_into_view(d, name, text=name)
        except UiError as exc:
            raise UiError(
                tr(f"modèle « {name} » perdu au redémarrage", f"template « {name} » lost on restart")
            ) from exc
        nfc.delete_template(d, name)
        deleted = True
        ctx.log(tr(f"modèle « {name} » supprimé", f"template « {name} » deleted"))
    finally:
        if not deleted:
            try:
                nfc.delete_template(d, name)
            except Exception:  # noqa: BLE001 — reported as MANUAL, the check's own failure stays the one shown
                ctx.manual(
                    tr(
                        f"supprimer le modèle « {name} » : Options › Cartes NFC › Écrire › Modèles",
                        f"delete the template « {name} » by hand: Options › Cartes NFC › Écrire › Modèles",
                    )
                )


def _picker_cancel(nodes):
    """The « Annuler » button of the note picker: the first after its heading."""
    heading = [n for n in nodes if n.text == nfc.NOTE_PICK]
    if not heading:
        return None
    for n in nodes[heading[0].index + 1 :]:
        if n.text == nfc.PICKER_CANCEL and n.class_name.endswith("Button"):
            return n
    return None


def close_picker(d) -> None:
    """Closes the note picker by tapping « Ajouter à une note » again, its toggle.

    The toggle sits just above the picker, in view; the picker's own
    « Annuler » comes after up to 50 notes and is the fallback only.
    """
    app.tap_in_view(d, text=nfc.RECORD_APPEND)
    try:
        d.wait_gone(timeout=5, text=nfc.NOTE_PICK)
    except UiTimeout:
        nfc.tap_found(d, _picker_cancel, f"{nfc.PICKER_CANCEL} ({nfc.NOTE_PICK})", max_swipes=30)
        d.wait_gone(timeout=10, text=nfc.NOTE_PICK)


def _history_entries(d) -> list:
    """The entry buttons of the history, polled HISTORY_LOAD seconds while the list loads."""
    deadline = time.monotonic() + HISTORY_LOAD
    while True:
        entries = nfc.history_entry_buttons(d.dump())
        if entries or time.monotonic() > deadline:
            return entries
        time.sleep(0.5)


def check_append_capture(ctx) -> None:
    """« Ajouter à une note » of a history read opens the picker; its screen is saved, then it is closed."""
    d = ctx.device
    nfc.open_tool(d)
    tab = d.find(text=nfc.PANEL_HISTORY)
    if tab is None:
        raise ScenarioSkipped(tr("historique désactivé dans Réglages NFC", "history turned off in the NFC settings"))
    d.tap(tab)
    entries = _history_entries(d)
    if not entries:
        raise ScenarioSkipped(
            tr(f"historique vide : « {nfc.HISTORY_EMPTY} »", f"empty history: « {nfc.HISTORY_EMPTY} »")
        )
    for k in range(min(HISTORY_TRIES, len(entries))):
        entries = _history_entries(d)
        if k >= len(entries):
            break
        d.tap(entries[k])
        d.wait_for(timeout=10, text=nfc.HISTORY_BACK)
        try:
            d.scroll_to(max_swipes=4, text=nfc.RECORD_APPEND)
        except UiError:
            app.tap_in_view(d, text=nfc.HISTORY_BACK)
            continue
        app.tap_in_view(d, text=nfc.RECORD_APPEND)
        d.wait_for(timeout=10, text=nfc.NOTE_PICK)
        time.sleep(1.5)  # the picker reads the notes after it mounts
        d.dump()
        if d.redactor.holds(d.last_xml):
            ctx.log(tr("capture non prise : l'écran montre un secret", "no PNG: the screen shows a secret"))
        else:
            path = d.screenshot(d.out_dir / f"{stamp()}_{NAME}_ajouter_a_une_note.png")
            ctx.log(tr(f"capture (thème actuel du téléphone) : {path}", f"capture (the phone's current theme): {path}"))
        close_picker(d)
        return
    raise ScenarioSkipped(
        tr(f"aucune lecture n'offre « {nfc.RECORD_APPEND} »", f"no read offers « {nfc.RECORD_APPEND} »")
    )


def run(ctx) -> None:
    seen: dict = {}
    steps = (
        lambda: check_options_and_gear(ctx),
        lambda: check_text_gauge_reach(ctx),
        lambda: check_geo_formats(ctx, seen),
        lambda: check_geo_default(ctx, seen),
        lambda: check_arm_cancel(ctx),
        lambda: check_template_restart(ctx),
        lambda: check_append_capture(ctx),
    )
    for name, step in zip(CHECKS, steps, strict=True):
        ctx.check(name, step)
