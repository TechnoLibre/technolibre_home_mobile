// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the bar on the real Owl
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));

import { mount } from "@odoo/owl";
import { NoteBottomControlsComponent } from "../components/note/bottom_controls/note_bottom_controls_component";
import { t } from "../i18n";

let host: HTMLElement;
let app: { destroy(): void } | null;

/** Owl renders on the next animation frame. */
const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

const noop = () => {};

async function mountBar(addFile: () => void) {
    const props = {
        addAudio: noop, addLocation: noop, addText: noop, addDateEntry: noop,
        addPhoto: noop, addVideo: noop, addFile,
    };
    const c: any = await mount(NoteBottomControlsComponent as any, host, { props, env: {} } as any);
    app = { destroy: () => c.__owl__.app.destroy() };
    await flush();
}

beforeEach(() => {
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => (k === "app_lang" ? "fr" : null),
        setItem: () => {},
        removeItem: () => {},
    });
    host = document.createElement("div");
    document.body.appendChild(host);
    app = null;
});

afterEach(() => {
    app?.destroy();
    host.remove();
    vi.unstubAllGlobals();
});

describe("note bottom bar", () => {
    it("shows the File button, which calls addFile", async () => {
        const addFile = vi.fn();
        await mountBar(addFile);
        const button = host.querySelector<HTMLElement>("#note__control__file");
        expect(button).not.toBeNull();
        expect(button!.textContent).toContain(t("label.file"));
        expect(button!.getAttribute("aria-label")).toBe(t("aria.add_file"));
        button!.click();
        expect(addFile).toHaveBeenCalledTimes(1);
    });

    it("no longer has the Image button", async () => {
        await mountBar(vi.fn());
        expect(host.querySelector("#note__control__image")).toBeNull();
    });
});
