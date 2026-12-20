import { describe, it, expect } from "vitest";
import { EMPTY_VALUES, isTraceChanges, receiveChanges, sendChanges, TRACE_FIELDS } from "../services/traceChanges";
import type { MirrorField, MirrorValues } from "../services/noteMirror";

const values = (over: MirrorValues = {}): MirrorValues => ({ ...EMPTY_VALUES, tags: [], title: "T", ...over });
const BODY: MirrorField[] = ["text", "media", "order"];
const ALL: MirrorField[] = ["title", "text", "media", "order", "tags", "date", "done", "archived", "pinned"];
const none = { fields: [], added: 0, changed: 0, moved: 0, removed: 0 };

describe("sendChanges", () => {
  it("a title edit reports the title only, the body sent whole counts nothing", () => {
    const before = values({ title: "A", text: "x\ny", order: "TT" });
    const after = values({ title: "B", text: "x\ny", order: "TT" });
    expect(sendChanges(before, after, ["title", ...BODY])).toEqual({ ...none, fields: ["title"] });
  });

  it("a field or a body not sent is not reported, even when it differs", () => {
    const before = values({ pinned: false, text: "a", order: "T" });
    const after = values({ pinned: true, text: "a\nb", order: "TT" });
    expect(sendChanges(before, after, ["title"])).toEqual(none);
  });

  it("one paragraph rewritten and one added", () => {
    const before = values({ text: "a\nb\nc", order: "TTT" });
    const after = values({ text: "a\nb2\nc\nd", order: "TTTT" });
    expect(sendChanges(before, after, BODY)).toEqual({ ...none, added: 1, changed: 1 });
  });

  it("one paragraph removed, a repeated line counted once per occurrence", () => {
    expect(sendChanges(values({ text: "a\nb\nc", order: "TTT" }), values({ text: "a\nc", order: "TT" }), BODY))
      .toEqual({ ...none, removed: 1 });
    expect(sendChanges(values({ text: "a\na", order: "TT" }), values({ text: "a", order: "T" }), BODY))
      .toEqual({ ...none, removed: 1 });
  });

  it("a paragraph moved above an app line is one move", () => {
    const before = values({ text: "a\nb", media: "🗺️ Trace : 1 km", order: "ATT" });
    const after = values({ text: "a\nb", media: "🗺️ Trace : 1 km", order: "TAT" });
    expect(sendChanges(before, after, BODY)).toEqual({ ...none, moved: 1 });
  });

  it("an order that does not fit its lines counts no move", () => {
    const before = values({ text: "a\nb", media: "📷 Photo", order: undefined });
    const after = values({ text: "a\nb", media: "📷 Photo", order: "ATT" });
    expect(sendChanges(before, after, BODY)).toEqual(none);
  });

  it("a create from EMPTY_VALUES reports the fields set and each paragraph added", () => {
    const after = values({
      title: "New", text: "a\nb", order: "TT", tags: ["Visite"], date: "2026-12-17", pinned: true,
    });
    expect(sendChanges(EMPTY_VALUES, after, ALL))
      .toEqual({ fields: ["title", "tags", "date", "pinned"], added: 2, changed: 0, moved: 0, removed: 0 });
  });
});

describe("receiveChanges", () => {
  it("copies the pull's fields and counts, without its entry ids", () => {
    const pulled = { entryIds: ["e1"], fields: ["title", "tags"] as any, added: 1, changed: 2, moved: 0, removed: 3 };
    const c = receiveChanges(pulled);
    expect(c).toEqual({ fields: ["title", "tags"], added: 1, changed: 2, moved: 0, removed: 3 });
    expect(c).not.toHaveProperty("entryIds");
    expect(c.fields).not.toBe(pulled.fields);
  });
});

describe("isTraceChanges", () => {
  it("accepts the closed list and non-negative integers only", () => {
    expect(TRACE_FIELDS).toEqual(["title", "tags", "date", "done", "archived", "pinned"]);
    expect(isTraceChanges({ fields: ["title", "date"], added: 0, changed: 2, moved: 0, removed: 1 })).toBe(true);
    for (const bad of [
      null, [], "x",
      { fields: ["text"], added: 0, changed: 0, moved: 0, removed: 0 },
      { fields: ["title", "title"], added: 0, changed: 0, moved: 0, removed: 0 },
      { fields: "title", added: 0, changed: 0, moved: 0, removed: 0 },
      { fields: [], added: -1, changed: 0, moved: 0, removed: 0 },
      { fields: [], added: 1.5, changed: 0, moved: 0, removed: 0 },
      { fields: [], added: 0, changed: 0, moved: 0 },
    ]) expect(isTraceChanges(bad)).toBe(false);
  });
});
