import { describe, expect, it } from "vitest";

import { t } from "../i18n";
import type { LocalReason, PlaceState, TrackPlace, TrackWhere } from "../services/dataMap";
import {
    exportGroups,
    holdGroups,
    trackActionGroups,
    trackOdooLine,
    whyGroups,
} from "../components/track_menu/trackMenuModel";
import type { TrackOdooLine, TrackOdooTone } from "../components/track_menu/trackMenuModel";

/** An Odoo line of `tone`; only canSendNow and sent steer the groups, the text is the tone itself. */
const line = (tone: TrackOdooTone, over: Partial<TrackOdooLine> = {}): TrackOdooLine => ({
    tone, text: tone, detail: null, canSendNow: tone !== "held", sent: tone === "sent", ...over,
});

/** A place of the track on one server; a synced place holds the copy 7. */
const place = (state: PlaceState, error: string | null = null): TrackPlace => ({
    configId: "c1", server: "serveur-a", state,
    remoteId: state === "synced" ? 7 : null,
    stale: false, error, lastSyncedAt: null, ops: [],
});

const where = (places: TrackPlace[]): TrackWhere => ({
    entryId: "e1", noteId: "n1", name: "Tour", places, localOnly: places.length === 0, reason: null,
});

/** A track kept on this phone for `reason`. */
const local = (reason: LocalReason): TrackWhere => ({
    entryId: "e1", noteId: "n1", name: "Tour", places: [], localOnly: true, reason,
});

const ids = (groups: ReturnType<typeof trackActionGroups>) => groups.flatMap((x) => x.actions.map((a) => a.id));

describe("trackActionGroups", () => {
    it("a finished track with a server: four groups in the mockup's order", () => {
        const g = trackActionGroups({ recording: false, odoo: line("sent"), hold: null });
        expect(g.map((x) => x.title)).toEqual(["Partager", "Trace", "Odoo", null]);
        expect(ids(g))
            .toEqual(["export", "summary", "open_app", "copy", "stats", "where", "rename", "move", "send_now", "hold", "note_sync", "delete"]);
        expect(g[3].actions[0].danger).toBe(true);
    });

    it("the fixed icons, labels and the export hint", () => {
        const all = trackActionGroups({ recording: false, odoo: line("sent"), hold: null }).flatMap((x) => x.actions);
        expect(Object.fromEntries(all.map((a) => [a.id, a.icon]))).toEqual({
            export: "⤓", summary: "✉", open_app: "↗", copy: "⧉", stats: "📈", where: "ℹ",
            rename: "✎", move: "↪", send_now: "⟳", hold: "⊘", note_sync: "⚙", delete: "🗑",
        });
        expect(all.map((a) => a.label)).toEqual([
            "Exporter…", "Partager un résumé", "Ouvrir dans une appli de carte", "Copier les coordonnées",
            "Statistiques détaillées", "Où est cette trace ?", "Renommer", "Déplacer vers une autre note…", "Envoyer maintenant", "Ne pas envoyer cette trace",
            "Synchro de la note", "Supprimer la trace",
        ]);
        expect(all[0].hint).toBe("GPX, KML, GeoJSON");
    });

    it("the Odoo group shows the line as its status, its dot tone read by the sheet", () => {
        const g = trackActionGroups({
            recording: false, odoo: line("blocked", { text: "Bloquée", detail: "refused: x" }), hold: null,
        });
        expect(g[2].status).toEqual({
            tone: "error", text: "Bloquée", detail: "refused: x", actionId: "why", actionHint: "Pourquoi, et que faire",
        });
        expect(trackActionGroups({ recording: false, odoo: line("sent"), hold: null })[2].status!.tone).toBe("ok");
        expect(trackActionGroups({ recording: false, odoo: line("pending"), hold: null })[2].status!.tone).toBe("pending");
        expect(trackActionGroups({ recording: false, odoo: line("no_module"), hold: null })[2].status!.tone).toBe("no_module");
    });

    it("« Dans la note » heads the Trace group when its title is given, with a chevron", () => {
        const g = trackActionGroups({ recording: false, odoo: null, hold: null, noteTitle: "Visite" });
        expect(g[1].actions.map((a) => a.id)).toEqual(["in_note", "stats", "where", "rename", "move"]);
        expect(g[1].actions[0]).toMatchObject({ label: "Dans la note « Visite »", icon: "📒", chevron: true });
        expect(trackActionGroups({ recording: true, odoo: null, hold: null, noteTitle: "Visite" })[1].actions.map((a) => a.id))
            .toEqual(["in_note", "stats", "where", "rename"]);
        expect(trackActionGroups({ recording: false, odoo: null, hold: null, noteTitle: "" })[1].actions[0].label)
            .toBe("Dans la note « (Sans titre) »");
    });

    it("while recording: only copy, stats, where and rename", () => {
        expect(ids(trackActionGroups({ recording: true, odoo: line("sent"), hold: null })))
            .toEqual(["copy", "stats", "where", "rename"]);
    });

    it("« Où est cette trace ? › » follows the stats in the Trace group, with a chevron, recording or not", () => {
        for (const recording of [false, true]) {
            const trace = trackActionGroups({ recording, odoo: null, hold: null })[1];
            expect(trace.title).toBe("Trace");
            expect(trace.actions.map((a) => a.id).slice(0, 2)).toEqual(["stats", "where"]);
            expect(trace.actions[1]).toMatchObject({ label: "Où est cette trace ?", icon: "ℹ", chevron: true });
        }
    });

    it("En attente, Bloquée and Pas envoyée are buttons that open why; the other tones are not", () => {
        for (const tone of ["pending", "blocked", "not_sent"] as const) {
            const status = trackActionGroups({ recording: false, odoo: line(tone), hold: null })[2].status!;
            expect([status.actionId, status.actionHint]).toEqual(["why", "Pourquoi, et que faire"]);
        }
        for (const tone of ["sent", "upload_off", "note_stopped"] as const) {
            expect(trackActionGroups({ recording: false, odoo: line(tone), hold: null })[2].status!.actionId).toBeUndefined();
        }
    });

    it("whyGroups: the steps under « Que faire », then « Où est cette trace ? › »", () => {
        const g = whyGroups({ lines: [], steps: ["send_now", "recheck", "note_sync", "map_settings", "server_settings"], servers: [] });
        expect(g.map((x) => x.title)).toEqual(["Que faire", null]);
        expect(g.flatMap((x) => x.actions.map((a) => [a.id, a.label]))).toEqual([
            ["send_now", "Envoyer maintenant"], ["recheck", "Revérifier le serveur"], ["note_sync", "Synchro de la note"],
            ["map_settings", "Réglages de la carte"], ["server_settings", "Réglages du serveur"], ["where", "Où est cette trace ?"],
        ]);
        expect(g[1].actions[0].chevron).toBe(true);
    });

    it("whyGroups without a step: no « Que faire » title over nothing", () => {
        const g = whyGroups({ lines: [], steps: [], servers: [] });
        expect(g.map((x) => x.title)).toEqual([null]);
        expect(g[0].actions.map((a) => a.id)).toEqual(["where"]);
    });

    it("no server: no Odoo group", () => {
        expect(trackActionGroups({ recording: false, odoo: null, hold: null }).map((x) => x.title)).not.toContain("Odoo");
    });

    it("a held track offers Envoyer à nouveau instead of send_now and hold", () => {
        const odoo = trackActionGroups({ recording: false, odoo: line("held"), hold: "keep" })[2];
        expect(odoo.actions.map((a) => a.id)).toEqual(["send_again", "note_sync"]);
        expect(odoo.actions[0].label).toBe("Envoyer à nouveau");
        expect(odoo.actions[0].icon).toBe("⟳");
    });

    it("a track of a stopped note: no Odoo action, not even Envoyer à nouveau", () => {
        const l = trackOdooLine(where([place("synced")]), "keep", "keep");
        const odoo = trackActionGroups({ recording: false, odoo: l, hold: "keep" })[2];
        expect(odoo.title).toBe("Odoo");
        expect(odoo.status).toMatchObject({ tone: "note_stopped", text: t("track.menu.odoo.note_stopped_keep") });
        expect(odoo.actions.map((a) => a.id)).toEqual(["note_sync"]);
    });

    it("upload off: the line says so and send_now is not offered", () => {
        const l = trackOdooLine(local("upload_off"), null);
        expect([l.tone, l.text, l.canSendNow]).toEqual(["upload_off", t("track.menu.odoo.upload_off"), false]);
        expect(trackActionGroups({ recording: false, odoo: l, hold: null })[2].actions.map((a) => a.id)).toEqual(["hold", "note_sync"]);
    });

    it("no module on the server: the line says so and send_now is not offered", () => {
        const l = trackOdooLine(local("no_module"), null);
        expect([l.tone, l.text, l.canSendNow, l.sent]).toEqual(["no_module", t("track.menu.odoo.no_module"), false, false]);
        expect(trackActionGroups({ recording: false, odoo: l, hold: null })[2].actions.map((a) => a.id)).toEqual(["hold", "note_sync"]);
    });

    it("fewer than two points: the line says no line to send and send_now is not offered", () => {
        const l = trackOdooLine(local("no_line"), null);
        expect([l.tone, l.text, l.canSendNow, l.sent]).toEqual(["no_line", t("track.menu.odoo.no_line"), false, false]);
        expect(trackActionGroups({ recording: false, odoo: l, hold: null })[2].actions.map((a) => a.id)).toEqual(["hold", "note_sync"]);
    });
});

describe("trackOdooLine", () => {
    it.each(["no_server", "recording", "no_line", "upload_off", "no_module"])("reason %s has its own tone and text, never send_now", (r) => {
        const l = trackOdooLine(local(r as LocalReason), null);
        expect(l.tone).toBe(r);
        expect(l.text).not.toBe(`track.menu.odoo.${r}`);           // the key resolves
        expect(l.canSendNow).toBe(false);
        expect(l.detail).toBeNull();
    });

    it("trackOdooLine: an error anywhere is blocked with its reason, then pending, then sent", () => {
        expect(trackOdooLine(where([place("error", "refused: x"), place("synced")]), null))
            .toMatchObject({ tone: "blocked", detail: "refused: x", sent: true, canSendNow: true });
        expect(trackOdooLine(where([place("pending")]), null)).toMatchObject({ tone: "pending", canSendNow: true });
        expect(trackOdooLine(where([place("synced")]), null))
            .toMatchObject({ tone: "sent", text: "Envoyée", canSendNow: false, sent: true });
        expect(trackOdooLine(where([]), null)).toMatchObject({ tone: "not_sent", sent: false, canSendNow: true });
    });

    it("a hold wins over a reason and over the places, with its own text", () => {
        expect(trackOdooLine(local("no_line"), "keep").tone).toBe("held");
        expect(trackOdooLine(where([place("synced")]), "keep"))
            .toMatchObject({ tone: "held", text: t("track.menu.odoo.held_keep"), canSendNow: false, sent: true });
        expect(trackOdooLine(where([]), "remove"))
            .toMatchObject({ tone: "held", text: t("track.menu.odoo.held_remove"), sent: false });
    });

    it("a stopped note wins over the places and the track's own hold, without send_now", () => {
        // A stop « remove » after its deletion ran: no row left, the track reads as never sent.
        const removed = trackOdooLine(where([]), null, "remove");
        expect(removed).toMatchObject({
            tone: "note_stopped", text: t("track.menu.odoo.note_stopped_remove"),
            detail: t("track.menu.odoo.note_stopped_hint"), canSendNow: false, sent: false,
        });
        expect(trackOdooLine(where([place("synced")]), "keep", "keep"))
            .toMatchObject({ tone: "note_stopped", text: t("track.menu.odoo.note_stopped_keep"), sent: true });
        expect(trackOdooLine(where([place("pending")]), null, "keep").canSendNow).toBe(false);
    });

    it("a track no note holds reads not sent", () => {
        expect(trackOdooLine(null, null)).toMatchObject({ tone: "not_sent", sent: false });
    });
});

describe("the follow-up sheets", () => {
    it("exportGroups: GPX, KML, GeoJSON", () => {
        const g = exportGroups();
        expect(g.flatMap((x) => x.actions.map((a) => a.id))).toEqual(["gpx", "kml", "geojson"]);
        expect(g.flatMap((x) => x.actions.map((a) => a.label))).toEqual(["GPX", "KML (Google Earth)", "GeoJSON"]);
    });

    it("holdGroups: Retirer d'Odoo, then Garder dans Odoo", () => {
        const g = holdGroups();
        expect(g.flatMap((x) => x.actions.map((a) => a.id))).toEqual(["remove", "keep"]);
        expect(g.flatMap((x) => x.actions.map((a) => a.label))).toEqual(["Retirer d'Odoo", "Garder dans Odoo"]);
    });
});
