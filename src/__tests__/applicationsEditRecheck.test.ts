// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the form on the real Owl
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
const moduleState = vi.fn();
vi.mock("../services/chat/chatModule", () => ({
    moduleState: (...a: any[]) => moduleState(...a),
    installModule: vi.fn(),
    upgradeModule: vi.fn(),
}));

import { mount } from "@odoo/owl";
import { ApplicationsEditComponent } from "../components/applications/edit/applications_edit_component";
import { translations as fr } from "../i18n/fr";
import type { ServerCapability } from "../services/databaseService";
import { networkService } from "../services/networkService";
import { OPTIONAL_MODELS } from "../services/odoo/serverModules";

const APP = {
    url: "https://odoo.example.test", username: "alice", password: "pw",
    database: "db1", odooVersion: "17.0", autoSync: false, pollIntervalMinutes: 5,
    ntfyUrl: "", ntfyTopic: "", authMode: "password",
};
const CREDS = { odooUrl: APP.url, username: APP.username, password: APP.password, database: APP.database, authMode: "password" };

const cap = (model: string, exists: boolean): ServerCapability => ({
    configId: "c", model, exists, canRead: null, canCreate: null, canWrite: null,
    hasActivities: false, hasChatter: false, fields: {}, odooVersion: 17,
    probedAt: "2026-01-02T03:00:00.000Z", error: null,
});

let host: HTMLElement;
let app: { destroy(): void } | null;
let recheckOptionalModels: ReturnType<typeof vi.fn>;

/** Owl renders on the next animation frame. */
const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const settle = async () => {
    for (let i = 0; i < 4; i++) await flush();
};

async function mountForm(stored: Record<string, unknown> = APP) {
    window.history.replaceState({}, "", "/applications/edit/x/alice");
    const env = {
        router: { getRouteParams: () => new Map([["url", encodeURIComponent(APP.url)], ["username", "alice"]]) },
        appService: { getMatch: vi.fn(async () => stored) },
        syncService: {
            rpc: {}, capabilities: {}, recheckOptionalModels,
            chat: { repo: { setSourceState: vi.fn() }, afterModuleChange: vi.fn() },
        },
    };
    const c: any = await mount(ApplicationsEditComponent as any, host, { env } as any);
    app = { destroy: () => c.__owl__.app.destroy() };
    await settle();
    return c;
}

const button = () => host.querySelector<HTMLButtonElement>(".app-edit__recheck")!;
const line = () => host.querySelector<HTMLElement>(".app-edit__recheck-result");

beforeEach(() => {
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => (k === "app_lang" ? "fr" : null),
        setItem: () => {},
        removeItem: () => {},
    });
    vi.spyOn(networkService, "isOnline").mockResolvedValue(true);
    recheckOptionalModels = vi.fn(async () => ({
        reached: true,
        caps: Object.fromEntries(OPTIONAL_MODELS.map((m) => [m, cap(m, m !== "geo.track")])),
        stopped: null,
        error: null,
    }));
    moduleState.mockReset().mockResolvedValue("installed");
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

describe("Applications › form: « Revérifier le serveur »", () => {
    it("clears the server's probes, probes again and says what it found in one line", async () => {
        await mountForm();
        expect(button().textContent!.trim()).toBe(fr["server_recheck.button"]);
        expect(line()).toBeNull();

        button().click();
        await settle();

        expect(recheckOptionalModels).toHaveBeenCalledWith(CREDS, { online: true, clear: true });
        expect(line()!.textContent!.trim()).toBe(
            "Trouvés : Projets, CRM, Facturation, Trace des synchros mobiles. Absents : Traces GPS."
        );
        expect(line()!.getAttribute("role")).toBe("status");
        expect(button().disabled).toBe(false);
    });

    it("says the server is unreachable when no probe got an answer", async () => {
        recheckOptionalModels.mockResolvedValue({ reached: false, caps: {}, stopped: "unreachable", error: null });
        vi.spyOn(networkService, "isOnline").mockResolvedValue(false);
        await mountForm();
        button().click();
        await settle();
        expect(recheckOptionalModels).toHaveBeenCalledWith(CREDS, { online: false, clear: true });
        expect(line()!.textContent!.trim()).toBe(fr["server_recheck.unreachable"]);
    });

    it("says the server refused, with its error, when the login is refused", async () => {
        recheckOptionalModels.mockResolvedValue({
            reached: false, caps: {}, stopped: "refused", error: "Odoo auth error: Access Denied",
        });
        await mountForm({ ...APP, odooVersion: "18.0" });
        button().click();
        await settle();
        expect(line()!.textContent!.trim()).toBe("Le serveur a refusé la vérification : Odoo auth error: Access Denied");
        expect(moduleState).toHaveBeenCalledTimes(1);
    });

    it("a recheck that throws says the check failed, not that the server is unreachable", async () => {
        recheckOptionalModels.mockRejectedValue(new Error("db busy"));
        await mountForm();
        button().click();
        await settle();
        expect(line()!.textContent!.trim()).toBe("La vérification a échoué : db busy");
        expect(button().disabled).toBe(false);
    });

    it("an Odoo 18 app reads its chat module state again after the recheck", async () => {
        await mountForm({ ...APP, odooVersion: "18.0" });
        expect(moduleState).toHaveBeenCalledTimes(1);
        button().click();
        await settle();
        expect(moduleState).toHaveBeenCalledTimes(2);
    });

    it("no button for an app without a database", async () => {
        await mountForm({ ...APP, database: "" });
        expect(host.querySelector(".app-edit__recheck")).toBeNull();
    });
});
