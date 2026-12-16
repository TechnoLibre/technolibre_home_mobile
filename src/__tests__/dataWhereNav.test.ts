import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../plugins/cardActionsPlugin", () => ({
  CardActions: { openUrl: vi.fn() },
  cardActionsAvailable: vi.fn(() => true),
}));

import { EventBus } from "@odoo/owl";
import { Events } from "../constants/events";
import { translations as en } from "../i18n/en";
import { translations as fr } from "../i18n/fr";
import { CardActions, cardActionsAvailable } from "../plugins/cardActionsPlugin";
import type { NotePlace, NoteWhere, RecordView, TrackPlace, TrackWhere } from "../services/dataMap";
import type { NoteLinkKind, NoteLinkRemoteState } from "../services/databaseService";
import type { Application } from "../models/application";
import {
  DataWhereDialogComponent, odooLinksOf, pageLinksOf, recordInAppOf,
} from "../components/options/sync_data/data_where_dialog_component";

const A = "https://odoo.example.com|admin|mydb";

function stubStorage(lang = "fr") {
  const store: Record<string, string> = { app_lang: lang };
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store[k] ?? null,
    setItem: (k: string, v: string) => { store[k] = v; },
    removeItem: (k: string) => { delete store[k]; },
  });
}

function trackPlace(remoteId: number | null): TrackPlace {
  return {
    configId: A, server: "odoo.example.com", state: "synced", remoteId, stale: false, error: null,
    lastSyncedAt: null, ops: [],
  };
}

function track(entryId: string, name: string): TrackWhere {
  return { entryId, noteId: "n1", name, places: [trackPlace(null)], localOnly: false, reason: null };
}

const noteWhere2Tracks: NoteWhere = {
  noteId: "n1", title: "Visite", places: [], removedServers: [], localOnly: true, reason: "no_server",
  queuedOps: 0, tracks: [track("e1", "Tournée"), track("e2", "Retour")],
};

const trackE1: TrackWhere = track("e1", "Tournée");

function rec(model: string, resId: number, kind: NoteLinkKind, remoteState: NoteLinkRemoteState): RecordView {
  return { model, resId, kind, remoteState, name: null, lastSyncedAt: null };
}

function placeWith(records: RecordView[], configId = A): NotePlace {
  return { configId, server: "odoo.example.com", state: "synced", records, ops: [], lastSyncedAt: null };
}

describe("data where navigation", () => {
  beforeEach(() => {
    stubStorage("fr");
    vi.mocked(CardActions.openUrl).mockReset();
    vi.mocked(cardActionsAvailable).mockReset().mockReturnValue(true);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("pageLinksOf for a note: the note, one map button per track, then the list", () => {
    expect(pageLinksOf(noteWhere2Tracks, true, "/options/sync_data")).toEqual([
      { url: "/note/n1", label: "Ouvrir la note" },
      { url: "/map/track/e1", label: "Voir « Tournée » sur la carte" },
      { url: "/map/track/e2", label: "Voir « Retour » sur la carte" },
      { url: "/notes?highlight=n1", label: "Liste des notes" },
    ]);
  });

  it("pageLinksOf for a track: its note, the map, the list", () => {
    expect(pageLinksOf(trackE1, true, "/map").map((l) => l.url)).toEqual(["/note/n1", "/map/track/e1", "/notes?highlight=n1"]);
    expect(pageLinksOf(trackE1, true, "/map")[1].label).toBe("Voir sur la carte");
  });

  it("pageLinksOf hides the page already shown", () => {
    expect(pageLinksOf(trackE1, true, "/note/n1").map((l) => l.url)).toEqual(["/map/track/e1", "/notes?highlight=n1"]);
    expect(pageLinksOf(trackE1, true, "/map/track/e1").map((l) => l.url)).toEqual(["/note/n1", "/notes?highlight=n1"]);
    expect(pageLinksOf(noteWhere2Tracks, true, "/notes").map((l) => l.url)).not.toContain("/notes?highlight=n1");
  });

  it("pageLinksOf encodes the ids it puts in a URL", () => {
    const odd: TrackWhere = { ...trackE1, entryId: "e/1", noteId: "n 1" };
    expect(pageLinksOf(odd, true, "/map").map((l) => l.url)).toEqual(["/note/n%201", "/map/track/e%2F1", "/notes?highlight=n%201"]);
  });

  it("pageLinksOf gives nothing for a note not stored or a track gone", () => {
    expect(pageLinksOf(noteWhere2Tracks, false, "/note/n1")).toEqual([]);
    expect(pageLinksOf(null, false, "/map")).toEqual([]);
  });

  it("odooLinksOf gives one browser link per ok created record, on the place's server", () => {
    const [task] = odooLinksOf(placeWith([rec("project.task", 41, "create", "ok")]));
    expect(task).toEqual({
      url: "https://odoo.example.com/web#id=41&model=project.task&view_type=form",
      label: "Fiche Odoo : la tâche #41",
      ariaLabel: "Fiche Odoo : la tâche #41, sur odoo.example.com (ouvre le navigateur)",
      inAppAriaLabel: "Fiche Odoo : la tâche #41, sur odoo.example.com : ouvrir dans l'application, connexion automatique",
      configId: A, model: "project.task", resId: 41,
    });
    expect(odooLinksOf(placeWith([rec("project.task", 41, "create", "ok")], "odoo.example.com:8069|admin|mydb"))[0].url)
      .toBe("https://odoo.example.com:8069/web#id=41&model=project.task&view_type=form");
  });

  it("odooLinksOf leaves out deleted, dismissed and non-create records", () => {
    expect(odooLinksOf(placeWith([
      rec("project.task", 1, "create", "deleted"), rec("crm.lead", 2, "create", "dismissed"),
      rec("mail.activity", 3, "activity", "ok"), rec("mail.message", 4, "message", "ok"),
    ]))).toEqual([]);
  });

  it("odooLinksOf for a track place: its geo.track when Odoo holds a copy", () => {
    expect(odooLinksOf(trackPlace(7)).map((l) => l.url)).toEqual(["https://odoo.example.com/web#id=7&model=geo.track&view_type=form"]);
    expect(odooLinksOf(trackPlace(null))).toEqual([]);
  });

  /** An application of this phone, on the server of `A` unless told otherwise. */
  function app(over: Partial<Application> = {}): Application {
    return {
      url: "https://odoo.example.com", username: "admin", password: "secret", database: "mydb",
      ...over,
    } as Application;
  }

  it("recordInAppOf opens the record with the login of the application of its server", () => {
    const [task] = odooLinksOf(placeWith([rec("project.task", 41, "create", "ok")]));
    const other = app({ database: "otherdb", password: "other" });
    expect(recordInAppOf(task, [other, app()])).toEqual({
      label: "Fiche Odoo : la tâche #41",
      appUrl: "https://odoo.example.com", username: "admin", password: "secret",
      model: "project.task", resId: 41,
    });
    const [geo] = odooLinksOf(trackPlace(7));
    expect(recordInAppOf(geo, [app()])).toMatchObject({ model: "geo.track", resId: 7, password: "secret" });
  });

  it("recordInAppOf gives null when no application of this phone is on the record's server", () => {
    const [task] = odooLinksOf(placeWith([rec("project.task", 41, "create", "ok")]));
    expect(recordInAppOf(task, [])).toBeNull();
    expect(recordInAppOf(task, [app({ username: "someone" }), app({ url: "https://odoo.example.org" })])).toBeNull();
  });

  it("recordInAppOf still opens for an application with no password kept: Odoo shows its login page", () => {
    const [task] = odooLinksOf(placeWith([rec("project.task", 41, "create", "ok")]));
    expect(recordInAppOf(task, [app({ password: "" })])).toMatchObject({ password: "", resId: 41 });
  });

  it("go closes the dialog, then navigates", () => {
    const order: string[] = [];
    const c = new (DataWhereDialogComponent as any)();
    c.props = { onClose: () => order.push("close") };
    c.env = { eventBus: new EventBus() };
    c.env.eventBus.addEventListener(Events.ROUTER_NAVIGATION, (e: any) => order.push(e.detail.url));
    c.go("/note/n1");
    expect(order).toEqual(["close", "/note/n1"]);
  });

  it("openOdoo hands the URL to CardActions and shows why it did not open", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const c = new (DataWhereDialogComponent as any)();
    c.state = { openError: "" };
    await c.openOdoo("https://odoo.example.com/web#id=41&model=project.task&view_type=form");
    expect(CardActions.openUrl).toHaveBeenCalledWith({ url: "https://odoo.example.com/web#id=41&model=project.task&view_type=form" });
    expect(c.state.openError).toBe("");
    vi.mocked(CardActions.openUrl).mockRejectedValueOnce(Object.assign(new Error("no_app"), { code: "no_app" }));
    await c.openOdoo("https://odoo.example.com/x");
    expect(c.state.openError).toBe("Aucune application ne peut ouvrir ce lien");
    vi.mocked(CardActions.openUrl).mockRejectedValueOnce(new Error("boom"));
    await c.openOdoo("https://odoo.example.com/x");
    expect(c.state.openError).toBe("Le lien n'a pas pu s'ouvrir");
    await c.openOdoo("https://odoo.example.com/x");
    expect(c.state.openError).toBe("");
  });

  it("openOdoo opens a browser window where the plugin is missing", async () => {
    vi.mocked(cardActionsAvailable).mockReturnValueOnce(false);
    const open = vi.fn();
    vi.stubGlobal("window", { open });
    const c = new (DataWhereDialogComponent as any)();
    c.state = { openError: "" };
    await c.openOdoo("https://odoo.example.com/x");
    expect(open).toHaveBeenCalledWith("https://odoo.example.com/x", "_blank", "noopener");
    expect(CardActions.openUrl).not.toHaveBeenCalled();
  });

  it("fr and en carry the go keys", () => {
    const keys: Array<[string, string, string]> = [
      ["data_map.where.go_title", "Aller voir", "Go to"],
      ["data_map.where.go_note", "Ouvrir la note", "Open the note"],
      ["data_map.where.go_map", "Voir sur la carte", "Show on the map"],
      ["data_map.where.go_map_named", "Voir « {name} » sur la carte", "Show “{name}” on the map"],
      ["data_map.where.go_list", "Liste des notes", "Notes list"],
      ["data_map.where.go_odoo", "Fiche Odoo : {record}", "Odoo record: {record}"],
      ["data_map.where.go_odoo_aria", "Fiche Odoo : {record}, sur {server} (ouvre le navigateur)", "Odoo record: {record}, on {server} (opens the browser)"],
      ["data_map.where.open_in_app", "Ouvrir dans l'appli", "Open in the app"],
      [
        "data_map.where.open_in_app_aria",
        "Fiche Odoo : {record}, sur {server} : ouvrir dans l'application, connexion automatique",
        "Odoo record: {record}, on {server}: open in the app, automatic login",
      ],
    ];
    for (const [key, frText, enText] of keys) {
      expect(fr[key]).toBe(frText);
      expect(en[key]).toBe(enText);
    }
  });
});
