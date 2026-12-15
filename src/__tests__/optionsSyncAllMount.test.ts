// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the panel on the real Owl
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));

import { mount } from "@odoo/owl";
import { OptionsSyncComponent } from "../components/options/sync/options_sync_component";
import { Events } from "../constants/events";
import { SYNC_ALL_PREF, SYNC_ALL_SERVER_PREF } from "../services/syncAllNotes";

const APP_A = { url: "https://a.example.org", username: "u", database: "base_a" };
const APP_B = { url: "https://b.example.org", username: "u", database: "base_b" };
const A = "https://a.example.org|u|base_a";
const B = "https://b.example.org|u|base_b";

let host: HTMLElement;
let app: { destroy(): void } | null;
let prefs: Map<string, string>;
/** The env bus: an EventTarget, which the fold announces its opening on, plus the spied trigger. */
let bus: EventTarget & { trigger: ReturnType<typeof vi.fn> };

/** Owl renders on the next animation frame. */
const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const settle = async () => {
    for (let i = 0; i < 4; i++) await flush();
};

const box = () => host.querySelector<HTMLInputElement>("#options-sync__all-notes")!;
const picker = () => host.querySelector<HTMLSelectElement>("#options-sync__all-notes-server");
const hint = () => host.querySelector<HTMLElement>("#options-sync__all-notes-hint")!.textContent;

async function mountPanel(apps: object[]): Promise<void> {
    const env = {
        eventBus: bus,
        appService: { getApps: vi.fn(async () => apps) },
        databaseService: {
            getUserGraphicPref: vi.fn(async (k: string) => prefs.get(k) ?? null),
            setUserGraphicPref: vi.fn(async (k: string, v: string) => { prefs.set(k, v); }),
        },
    };
    const c: any = await mount(OptionsSyncComponent as any, host, { env, props: {} } as any);
    app = { destroy: () => c.__owl__.app.destroy() };
    await settle();
    (host.querySelector<HTMLElement>(".options-sync > .options-fold__header"))!.click();
    await settle();
}

function check(on: boolean): void {
    box().checked = on;
    box().dispatchEvent(new Event("change"));
}

beforeEach(() => {
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => (k === "app_lang" ? "fr" : null),
        setItem: () => {},
        removeItem: () => {},
    });
    // jsdom has no scrollIntoView; the fold scrolls its header into view on opening
    Element.prototype.scrollIntoView = vi.fn();
    prefs = new Map();
    bus = Object.assign(new EventTarget(), { trigger: vi.fn() });
    host = document.createElement("div");
    document.body.appendChild(host);
    app = null;
});

afterEach(() => {
    app?.destroy();
    host.remove();
    vi.unstubAllGlobals();
});

describe("Options › Synchronisation — « Synchroniser toutes les notes »", () => {
    it("is off by default and says that only the notes you sync go", async () => {
        await mountPanel([APP_A]);
        expect(box().checked).toBe(false);
        expect(host.textContent).toContain("Synchroniser toutes les notes");
        expect(hint()).toBe("Désactivé : une note part vers Odoo seulement si vous la synchronisez, avec ses traces ; les autres restent sur ce téléphone.");
        expect(picker()).toBeNull();
    });

    it("with one server, turning it on asks no server and names it", async () => {
        await mountPanel([APP_A]);
        check(true);
        await settle();
        expect(prefs.get(SYNC_ALL_PREF)).toBe("true");
        expect(prefs.get(SYNC_ALL_SERVER_PREF)).toBe(A);
        expect(picker()).toBeNull();
        expect(hint()).toBe("Chaque note non archivée et ses traces partent vers a.example.org · base_a à la prochaine synchro.");
        expect(bus.trigger).toHaveBeenCalledWith(Events.OUTBOX_QUEUED, {});
    });

    it("turned on with one server, it keeps that server once a second one is set up", async () => {
        await mountPanel([APP_A]);
        check(true);
        await settle();
        app!.destroy();
        app = null;
        host.replaceChildren();

        await mountPanel([APP_A, APP_B]);
        expect(picker()!.value).toBe(A);
        expect(hint()).toBe("Chaque note non archivée et ses traces partent vers a.example.org · base_a à la prochaine synchro.");
    });

    it("a stored server no longer set up sends nothing, and the picker asks again, even with one server left", async () => {
        prefs.set(SYNC_ALL_PREF, "true");
        prefs.set(SYNC_ALL_SERVER_PREF, B);
        await mountPanel([APP_A]);
        expect(hint()).toBe("Choisissez le serveur : rien ne part avant.");
        expect([...picker()!.options].map((o) => o.value)).toEqual(["", A]);
        expect(picker()!.value).toBe("");

        picker()!.value = A;
        picker()!.dispatchEvent(new Event("change"));
        await settle();
        expect(prefs.get(SYNC_ALL_SERVER_PREF)).toBe(A);
        expect(hint()).toBe("Chaque note non archivée et ses traces partent vers a.example.org · base_a à la prochaine synchro.");
    });

    it("with several servers, the picker shows once it is on, and nothing goes before a choice", async () => {
        await mountPanel([APP_A, APP_B]);
        expect(picker()).toBeNull();
        check(true);
        await settle();
        expect(picker()).not.toBeNull();
        expect([...picker()!.options].map((o) => o.value)).toEqual(["", A, B]);
        expect(hint()).toBe("Choisissez le serveur : rien ne part avant.");

        picker()!.value = B;
        picker()!.dispatchEvent(new Event("change"));
        await settle();
        expect(prefs.get(SYNC_ALL_SERVER_PREF)).toBe(B);
        expect(hint()).toBe("Chaque note non archivée et ses traces partent vers b.example.org · base_b à la prochaine synchro.");
    });

    it("reads back a stored choice, and turning it off keeps it", async () => {
        prefs.set(SYNC_ALL_PREF, "true");
        prefs.set(SYNC_ALL_SERVER_PREF, A);
        await mountPanel([APP_A, APP_B]);
        expect(box().checked).toBe(true);
        expect(picker()!.value).toBe(A);
        check(false);
        await settle();
        expect(prefs.get(SYNC_ALL_PREF)).toBe("false");
        expect(prefs.get(SYNC_ALL_SERVER_PREF)).toBe(A);
        expect(picker()).toBeNull();
    });

    it("without a server, it says nothing goes", async () => {
        await mountPanel([{ ...APP_A, database: "" }]);
        expect(hint()).toBe("Aucun serveur Odoo configuré : rien ne part.");
    });
});
