// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the control bar on the real Owl.
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));

import { mount } from "@odoo/owl";
import { NoteTopControlsComponent } from "../components/note/top_controls/note_top_controls_component";

let host: HTMLElement;
let apps: Array<{ destroy(): void }>;

/** Owl renders on the next animation frame. */
const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

/** The note screen's control bar, with the props NoteComponent passes for a local note. */
async function mountControls(showSync: boolean) {
    const noop = vi.fn();
    const props = {
        note: { pinned: false, done: false, priority: 0 },
        toggleEditMode: noop,
        onTagsClick: noop,
        onShareClick: noop,
        onArchiveClick: noop,
        onPinClick: noop,
        toggleDone: noop,
        toggleOptionMode: noop,
        optionMode: false,
        showSync,
        syncStatus: "local",
        syncLabel: "Synchroniser",
        isSyncing: false,
        newNote: false,
        onSyncClick: noop,
        onSyncLongPress: noop,
        onOpenInAppClick: noop,
        openRecordLabel: "",
        onPriorityClick: noop,
    };
    const c: any = await mount(NoteTopControlsComponent as any, host, { props, env: {} } as any);
    apps.push({ destroy: () => c.__owl__.app.destroy() });
    await flush();
    return c;
}

beforeEach(() => {
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => (k === "app_lang" ? "fr" : null),
        setItem: () => {},
        removeItem: () => {},
    });
    host = document.createElement("div");
    document.body.appendChild(host);
    apps = [];
});

afterEach(() => {
    for (const a of apps) a.destroy();
    host.remove();
    vi.unstubAllGlobals();
});

describe("NoteTopControlsComponent sync button", () => {
    it("is absent from the control bar when the note screen hides sync (no server, local note)", async () => {
        await mountControls(false);
        expect(host.querySelector("#note__control__edit")).not.toBeNull();
        expect(host.querySelector("#note__control__sync")).toBeNull();
    });

    it("is rendered with its label when the note screen shows sync", async () => {
        await mountControls(true);
        const sync = host.querySelector("#note__control__sync");
        expect(sync).not.toBeNull();
        expect(sync!.textContent).toContain("Synchroniser");
    });
});
