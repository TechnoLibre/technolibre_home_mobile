// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the forms on the real Owl
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));
vi.mock("../components/heading/heading_component", async () => {
    const { Component, xml } = await import("@odoo/owl");
    class HeadingComponent extends Component {
        static template = xml`<div class="heading-stub"/>`;
    }
    return { HeadingComponent };
});
vi.mock("../components/applications/pairing/applications_pairing_section_component", async () => {
    const { Component, xml } = await import("@odoo/owl");
    class ApplicationsPairingSectionComponent extends Component {
        static template = xml`<div class="pairing-stub"/>`;
    }
    return { ApplicationsPairingSectionComponent };
});
vi.mock("../services/chat/chatModule", () => ({
    moduleState: vi.fn(async () => "installed"),
    installModule: vi.fn(),
    upgradeModule: vi.fn(),
}));

import { mount } from "@odoo/owl";
import { ApplicationsEditComponent } from "../components/applications/edit/applications_edit_component";
import { ApplicationsAddComponent } from "../components/applications/add/applications_add_component";
import { translations as fr } from "../i18n/fr";
import { translations as en } from "../i18n/en";
import { networkService } from "../services/networkService";

const APP = {
    url: "https://odoo.example.test", username: "alice", password: "pw",
    database: "db1", odooVersion: "17.0", autoSync: false, pollIntervalMinutes: 5,
    ntfyUrl: "", ntfyTopic: "", authMode: "password",
};

let host: HTMLElement;
let app: { destroy(): void } | null;

/** Owl renders on the next animation frame. */
const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const settle = async () => {
    for (let i = 0; i < 4; i++) await flush();
};

async function mountEdit(stored: Record<string, unknown>) {
    window.history.replaceState({}, "", "/applications/edit/x/alice");
    const env = {
        router: { getRouteParams: () => new Map([["url", encodeURIComponent(APP.url)], ["username", "alice"]]) },
        appService: { getMatch: vi.fn(async () => stored) },
        syncService: {
            rpc: {}, capabilities: {},
            recheckOptionalModels: vi.fn(async () => ({ reached: true, caps: {}, stopped: null, error: null })),
            chat: { repo: { setSourceState: vi.fn() }, afterModuleChange: vi.fn() },
        },
        notificationService: { syncNow: vi.fn(async () => ({ pushed: 1, pulled: 0, errors: [], pulledNoteIds: [], conflictNoteIds: [] })) },
    };
    lastEnv = env;
    const c: any = await mount(ApplicationsEditComponent as any, host, { env } as any);
    app = { destroy: () => c.__owl__.app.destroy() };
    await settle();
    return c;
}

async function mountAdd() {
    const c: any = await mount(ApplicationsAddComponent as any, host, { env: {} } as any);
    app = { destroy: () => c.__owl__.app.destroy() };
    await settle();
    return c;
}

let lang = "fr";
let lastEnv: any = null;

beforeEach(() => {
    lang = "fr";
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => (k === "app_lang" ? lang : null),
        setItem: () => {},
        removeItem: () => {},
    });
    vi.spyOn(networkService, "isOnline").mockResolvedValue(true);
    host = document.createElement("div");
    document.body.appendChild(host);
    app = null;
});

afterEach(() => {
    app?.destroy();
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe("Applications › form: automatic sync unticked means manual only", () => {
    it("the edit form says, under the unticked box, that sync is manual and pending notes wait", async () => {
        await mountEdit(APP);
        const line = host.querySelector<HTMLElement>(".app-edit__sync-manual");
        expect(line!.textContent!.trim()).toBe(fr["applications.sync_manual"]);
        expect(line!.closest(".app-edit__form-group")!.querySelector("#app-edit__auto_sync")).not.toBeNull();
    });

    it("the line goes once the box is ticked, and is not shown for an app syncing by itself", async () => {
        await mountEdit(APP);
        const box = host.querySelector<HTMLInputElement>("#app-edit__auto_sync")!;
        box.click();
        await settle();
        expect(host.querySelector(".app-edit__sync-manual")).toBeNull();

        app!.destroy();
        app = null;
        host.replaceChildren();
        await mountEdit({ ...APP, autoSync: true });
        expect(host.querySelector(".app-edit__sync-manual")).toBeNull();
    });

    it("the line is in a live region always there, which describes the box", async () => {
        lang = "en";
        await mountEdit({ ...APP, autoSync: true });
        const region = host.querySelector<HTMLElement>("#app-edit__sync-manual")!;
        expect(region.getAttribute("role")).toBe("status");
        expect(region.textContent!.trim()).toBe("");
        const box = host.querySelector<HTMLInputElement>("#app-edit__auto_sync")!;
        expect(box.getAttribute("aria-describedby")).toBe("app-edit__sync-manual");
        box.click();
        await settle();
        expect(host.querySelector("#app-edit__sync-manual")).toBe(region);
        expect(region.textContent!.trim()).toBe(en["applications.sync_manual"]);
    });

    it("« Synchroniser maintenant » syncs the stored server, automatic sync off, and says how it went", async () => {
        await mountEdit(APP);
        const button = host.querySelector<HTMLButtonElement>(".app-edit__sync-now")!;
        expect(button.textContent!.trim()).toBe(fr["applications.sync_now"]);
        button.click();
        await settle();
        expect(lastEnv.notificationService.syncNow).toHaveBeenCalledWith(`${APP.url}|alice|db1`);
        expect(host.querySelector(".app-edit__sync-now-result")!.textContent).toBe(fr["applications.sync_now_done"]);

        lastEnv.notificationService.syncNow.mockResolvedValueOnce({ pushed: 0, pulled: 0, errors: ["a", "b"], pulledNoteIds: [], conflictNoteIds: [] });
        button.click();
        await settle();
        expect(host.querySelector(".app-edit__sync-now-result")!.textContent)
            .toBe(fr["applications.sync_now_errors_other"].replace("{count}", "2"));

        vi.mocked(networkService.isOnline).mockResolvedValue(false);
        button.click();
        await settle();
        expect(host.querySelector(".app-edit__sync-now-result")!.textContent).toBe(fr["applications.sync_now_offline"]);
        expect(lastEnv.notificationService.syncNow).toHaveBeenCalledTimes(2);
    });

    it("« Synchroniser maintenant » is not offered while automatic sync is ticked", async () => {
        await mountEdit({ ...APP, autoSync: true });
        expect(host.querySelector(".app-edit__sync-now")).toBeNull();
    });

    it("the add form says it too, in the app's language, once its box (ticked by default) is unticked", async () => {
        lang = "en";
        await mountAdd();
        expect(host.querySelector(".app-add__sync-manual")).toBeNull();
        host.querySelector<HTMLInputElement>("#app-add__auto_sync")!.click();
        await settle();
        expect(host.querySelector(".app-add__sync-manual")!.textContent!.trim()).toBe(en["applications.sync_manual"]);
    });
});
