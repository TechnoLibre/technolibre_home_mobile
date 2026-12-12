"""The share sheet of a note: its rows and actions, a share stopped at Android's chooser, then the note deleted.

Each check may fail alone; the note is made by the first and reopened by
the next ones:

- ``feuille_de_partage``: Notes › Nouvelle note, the title
  ``UIA partage <stamp>``, « Ajouter du texte » with the text
  ``UIA texte <stamp>``; Options de la note › Partager shows the sheet
  with « Tout », « Titre et étiquettes » and the title, the entry, the
  options, the formats « Texte simple » and « Markdown », the modes
  « Texte et fichiers » and « Archive .zip », the actions « Partager »,
  « Copier », « Imprimer / PDF », « En QR », and « Fermer »; « Fermer »
  closes it without sharing (the cancel path);
- ``partager_en_texte``: the note reopened, its sheet opened again, the
  format « Texte simple » chosen when the DOM shows another one (and put
  back afterwards: the sheet stores its format at each change; a format
  the dump does not expose is left as it is); « Partager » brings up
  Android's share chooser, closed by back, so nothing is shared; the
  sheet stays, without an error dialog, and « Fermer » closes it. The
  mode stays the one the phone has (a zip is written to the app's cache
  before the chooser);
- ``note_supprimee``: the note is deleted through the note list's edit
  mode (nfc.delete_own_note: the app may ask for the biometric sensor).
  Skipped when no note was made; a note it could not delete leaves a
  ``MANUAL:`` line naming it.

Writes: one note on the phone, deleted by the last check. Nothing is
shared, copied, printed or sent to a server.
"""

from __future__ import annotations

import time

from uia import android, app, nfc, note_share
from uia.errors import AdbError, ScenarioSkipped, UiError
from uia.lang import tr

NAME = "note_share"
TITLE = ("Partager une note", "Share a note")
CHECKS = ("feuille_de_partage", "partager_en_texte", "note_supprimee")
#: Seconds Android's chooser is waited for: a zip is written before it shows.
CHOOSER_TIMEOUT = 20.0


class ShareRun:
    """The note one run makes, its title and its entry unique to the second."""

    def __init__(self, ctx):
        self.ctx = ctx
        moment = time.strftime("%Y%m%d-%H%M%S")
        self.title = f"UIA partage {moment}"
        self.entry = f"UIA texte {moment}"
        self.created = False

    def make_note(self) -> None:
        """Notes › Nouvelle note, the title, then one text entry.

        The note is stored at the title's first key (app.create_note), so
        self.created turns true before the title is checked. The breadcrumb
        sync button that create_note waits for is read by uiautomator: the
        DOM read names it by its icon, not by its status.
        """
        d = self.ctx.device
        app.open_notes_list(d, app.reset_to_home(d))
        self.created = True
        with d.uiautomator_only():
            app.create_note(d, self.title)
        note_share.add_text_entry(d, self.entry)

    def reopen(self) -> None:
        """From home: the note list, then the note of this run."""
        d = self.ctx.device
        app.open_notes_list(d, app.reset_to_home(d))
        app.open_note(d, self.title)

    def sheet(self) -> None:
        """The sheet lists every row and action of a one-entry note; « Fermer » closes it."""
        ctx, d = self.ctx, self.ctx.device
        self.make_note()
        nodes = note_share.open_sheet(d)
        missing = note_share.missing_labels(nodes, self.title, self.entry)
        if missing:
            note_share.close_sheet(d)
            raise UiError(tr(f"absents de la feuille : {missing}", f"missing from the sheet: {missing}"))
        fmt = note_share.checked_choice(nodes, note_share.FORMATS)
        mode = note_share.checked_choice(nodes, note_share.MODES)
        ctx.log(
            tr(
                f"format : {fmt or 'inconnu'}, mode : {mode or 'inconnu'}",
                f"format: {fmt or 'unknown'}, mode: {mode or 'unknown'}",
            )
        )
        after = note_share.close_sheet(d)
        if android.is_share_chooser(after):
            android.close_share_chooser(d)
            raise UiError(tr("« Fermer » a ouvert le choix de partage", "« Fermer » opened the share chooser"))
        d.wait_for(timeout=10, resource_id=app.NOTE_TITLE_ID)
        ctx.log(
            tr(
                f"feuille complète, fermée par « {note_share.CLOSE} »",
                f"sheet complete, closed by « {note_share.CLOSE} »",
            )
        )

    def share_text(self) -> None:
        """« Texte simple », « Partager », the chooser closed by back; the format put back."""
        ctx, d = self.ctx, self.ctx.device
        if not self.created:
            raise ScenarioSkipped(tr("aucune note créée", "no note made"))
        self.reopen()
        nodes = note_share.open_sheet(d)
        before = note_share.checked_choice(nodes, note_share.FORMATS)
        changed = before is not None and before != note_share.FORMAT_TEXT
        if changed:
            note_share.choose(d, note_share.FORMAT_TEXT, note_share.FORMATS)
            ctx.log(
                tr(
                    f"format « {before} » → « {note_share.FORMAT_TEXT} »",
                    f"format « {before} » → « {note_share.FORMAT_TEXT} »",
                )
            )
        elif before is None:
            ctx.log(tr("format illisible : laissé tel quel", "format unreadable: left as it is"))
        try:
            self.share_to_chooser()
        finally:
            if changed:
                self.put_back(before)
        note_share.close_sheet(d)

    def share_to_chooser(self) -> None:
        """« Partager », Android's chooser closed by back; the sheet must stay, with no error dialog.

        A chooser that previews a text (mode « Texte et fichiers ») must
        preview the note's entry; a zip previews none.
        """
        ctx, d = self.ctx, self.ctx.device
        note_share.tap_shown(d, note_share.SHARE)
        preview = android.share_preview(android.close_share_chooser(d, timeout=CHOOSER_TIMEOUT))
        ctx.log(
            tr(
                f"choix de partage fermé par retour ; aperçu : {preview!r}",
                f"share chooser closed by back; preview: {preview!r}",
            )
        )
        if preview and self.entry not in preview:
            raise UiError(tr(f"aperçu sans l'entrée : {preview!r}", f"preview without the entry: {preview!r}"))
        nodes = note_share.wait_sheet(d, True)
        message = find_message(nodes)
        if message:
            d.back()
            raise UiError(tr(f"erreur de partage : « {message} »", f"share error: « {message} »"))

    def put_back(self, fmt: str) -> None:
        """The format fmt chosen again in the open sheet; a MANUAL line when it cannot be."""
        ctx, d = self.ctx, self.ctx.device
        try:
            note_share.choose(d, fmt, note_share.FORMATS)
        except (AssertionError, AdbError):
            ctx.manual(
                tr(
                    f"remettre le format « {fmt} » dans la feuille de partage d'une note",
                    f"put the format « {fmt} » back in a note's share sheet",
                )
            )
            return
        ctx.log(tr(f"format « {fmt} » remis", f"format « {fmt} » put back"))

    def delete(self) -> None:
        """The note of this run deleted through the note list; MANUAL when it cannot be."""
        ctx = self.ctx
        if not self.created:
            raise ScenarioSkipped(tr("aucune note créée", "no note made"))
        try:
            nfc.delete_own_note(ctx, self.title)
        except Exception:
            ctx.manual(tr(f"supprimer la note « {self.title} »", f"delete the note « {self.title} »"))
            raise
        ctx.log(tr(f"note « {self.title} » supprimée", f"note « {self.title} » deleted"))


def find_message(nodes) -> str:
    """The text of a native dialog's message in the dump, or ""."""
    found = [n for n in nodes if n.resource_id == nfc.DIALOG_MESSAGE]
    return found[0].text if found else ""


def run(ctx) -> None:
    state = ShareRun(ctx)
    for name, step in zip(CHECKS, (state.sheet, state.share_text, state.delete), strict=True):
        ctx.check(name, step)
