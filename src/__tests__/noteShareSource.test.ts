import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { buildShareNote, type ShareSourceDeps } from "../services/share/noteShareSource";
import { recordUrl } from "../utils/openRecordInApp";
import { setHttpAllowed } from "../services/odoo/httpPolicy";
import type { Note } from "../models/note";
import type { NoteLink } from "../services/databaseService";

function note(): Note {
  return {
    id: "n1", title: "Visite", done: false, archived: false, pinned: false, tags: ["t2", "gone", "t1"],
    entries: [
      { id: "e1", type: "photo", params: { path: "p/img.jpg" } },
      { id: "e2", type: "audio", params: { path: "a/memo.m4a" } },
    ],
  } as Note;
}

const app = { url: "odoo.example.com", username: "alice", password: "x", database: "db1" } as any;
const configId = "odoo.example.com|alice|db1";

function link(p: Partial<NoteLink>): NoteLink {
  return {
    id: "l", noteId: "n1", configId, model: "project.task", resId: 7, kind: "create",
    remoteState: "ok", createdAt: "", lastSyncedAt: null, ...p,
  } as NoteLink;
}

function deps(p: Partial<ShareSourceDeps> = {}): ShareSourceDeps {
  return {
    tags: async () => [{ id: "t1", name: "urgent", color: "#000" }, { id: "t2", name: "client", color: "#000" }],
    noteLinks: async () => [],
    apps: async () => [app],
    statSize: async () => 5,
    ...p,
  };
}

describe("buildShareNote", () => {
  beforeEach(() => setHttpAllowed(false));
  afterEach(() => setHttpAllowed(false));

  it("tags follow note.tags order and skip unknown ids", async () => {
    const s = await buildShareNote(note(), deps());
    expect(s.tags.map((t) => t.id)).toEqual(["t2", "t1"]);
  });

  it("odoo urls only for ok create links with a known app", async () => {
    const s = await buildShareNote(note(), deps({
      noteLinks: async () => [
        link({ id: "a" }),
        link({ id: "b", kind: "activity" }),
        link({ id: "c", remoteState: "deleted" }),
        link({ id: "d", configId: "other|bob|db2" }),
        link({ id: "e", model: "res.partner", resId: 9 }),
      ],
    }));
    expect(s.odooUrls).toEqual([
      "https://odoo.example.com/web#id=7&model=project.task&view_type=form",
      "https://odoo.example.com/web#id=9&model=res.partner&view_type=form",
    ]);
  });

  it("omits a url the http policy refuses", async () => {
    const http = { ...app, url: "http://odoo.example.com" };
    const s = await buildShareNote(note(), deps({
      apps: async () => [http],
      noteLinks: async () => [link({ configId: "http://odoo.example.com|alice|db1" })],
    }));
    expect(s.odooUrls).toEqual([]);
  });

  it("a media whose stat rejects gets size null", async () => {
    const s = await buildShareNote(note(), deps({
      statSize: async (p) => { if (p === "a/memo.m4a") throw new Error("nope"); return 5; },
    }));
    expect(s.media.map((m) => [m.entryId, m.size])).toEqual([["e1", 5], ["e2", null]]);
  });
});

describe("recordUrl", () => {
  it("builds /web#id=…&model=…&view_type=form and adds https:// when missing", () => {
    expect(recordUrl("odoo.example.com", "res.partner", 3))
      .toBe("https://odoo.example.com/web#id=3&model=res.partner&view_type=form");
    expect(recordUrl("http://o.test", "a.b", 1)).toBe("http://o.test/web#id=1&model=a.b&view_type=form");
  });

  it("appends a path to the server root without a double slash", () => {
    expect(recordUrl("https://o.test/", "a.b", 1, "/mail/message/42")).toBe("https://o.test/mail/message/42");
  });
});
