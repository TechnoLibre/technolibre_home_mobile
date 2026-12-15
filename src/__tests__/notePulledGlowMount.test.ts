// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the note's content on the real Owl
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));
vi.mock("sortablejs", () => ({ Sortable: { create: vi.fn(() => ({})) } }));

import { Component, EventBus, mount, useState, xml } from "@odoo/owl";
import type { Note, NoteEntry } from "../models/note";
import { NoteContentComponent } from "../components/note/content/note_content_component";

const text = (id: string, value: string): NoteEntry => ({ id, type: "text", params: { text: value, readonly: false } });

const note = (): Note => ({
    id: "n1", title: "Plan", done: false, archived: false, pinned: false, tags: [],
    entries: [text("e1", "One"), text("e2", "Two")],
});

/** Owl renders on the next animation frame. */
const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

/** Holds the content's props in its own state, as the note screen does. */
class Host extends Component {
    static template = xml`
        <NoteContentComponent
            note="state.note"
            files="{}"
            editMode="false"
            saveNoteData="() => {}"
            addText="() => {}"
            deleteEntry="() => {}"
            pulledIds="state.pulledIds"
            pulledTitle="state.pulledTitle"
        />`;
    static components = { NoteContentComponent };
    state = useState({ note: note(), pulledIds: ["e2"] as string[], pulledTitle: true });
}

let host: HTMLElement;
let destroy: (() => void) | null;

beforeEach(() => {
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => (k === "app_lang" ? "fr" : null),
        setItem: () => {},
        removeItem: () => {},
    });
    host = document.createElement("div");
    document.body.appendChild(host);
    destroy = null;
});

afterEach(() => {
    destroy?.();
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe("the note's content lights what a pull changed", () => {
    it("marks the pulled entries and the title, and unmarks them when the glow ends", async () => {
        const app: any = await mount(Host as any, host, { env: { eventBus: new EventBus() } } as any);
        destroy = () => app.__owl__.app.destroy();
        await flush();
        const entry = (id: string) => host.querySelector<HTMLElement>(`.note-entry-component[data-id="${id}"]`)!;
        const title = () => host.querySelector<HTMLElement>("#note__title")!;
        expect(entry("e2").classList.contains("note-entry-component--pulled")).toBe(true);
        expect(entry("e2").classList.contains("note-entry-text-component")).toBe(true);
        expect(entry("e1").classList.contains("note-entry-component--pulled")).toBe(false);
        expect(title().classList.contains("note__title--pulled")).toBe(true);

        app.state.pulledIds = [];
        app.state.pulledTitle = false;
        await flush();
        expect(entry("e2").classList.contains("note-entry-component--pulled")).toBe(false);
        expect(entry("e2").classList.contains("note-entry-text-component")).toBe(true);
        expect(title().classList.contains("note__title--pulled")).toBe(false);
    });
});
