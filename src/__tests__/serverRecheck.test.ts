import { afterEach, describe, expect, it, vi } from "vitest";

import { translations as en } from "../i18n/en";
import { translations as fr } from "../i18n/fr";
import type { ServerCapability } from "../services/databaseService";
import { OPTIONAL_MODULES, OPTIONAL_MODELS, recheckSummary } from "../services/odoo/serverModules";
import { SyncService, syncConfigIdOf } from "../services/syncService";

const CREDS = { odooUrl: "https://odoo.example.test", username: "u", password: "p", database: "db" };

const cap = (model: string, exists: boolean): ServerCapability => ({
    configId: "c", model, exists, canRead: null, canCreate: null, canWrite: null,
    hasActivities: false, hasChatter: false, fields: {}, odooVersion: 18,
    probedAt: "2026-01-02T03:00:00.000Z", error: null,
});

function lang(locale: "fr" | "en") {
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => (k === "app_lang" ? locale : null),
        setItem: () => {},
        removeItem: () => {},
    });
}

afterEach(() => vi.unstubAllGlobals());

describe("optional modules", () => {
    it("names every module in both languages", () => {
        for (const m of OPTIONAL_MODULES) {
            expect(fr[m.labelKey]).toBeTruthy();
            expect(en[m.labelKey]).toBeTruthy();
        }
        expect(OPTIONAL_MODELS).toEqual(expect.arrayContaining(["geo.track", "erplibre.mobile.sync.link"]));
    });

    it("says in one line what was found and what is missing", () => {
        const caps = Object.fromEntries(OPTIONAL_MODELS.map((m) => [m, cap(m, m !== "geo.track")]));
        lang("fr");
        const line = recheckSummary({ reached: true, caps, stopped: null, error: null });
        expect(line).toBe(
            "Trouvés : Projets, CRM, Facturation, Trace des synchros mobiles. Absents : Traces GPS."
        );
        expect(line).not.toContain("\n");
        lang("en");
        expect(recheckSummary({ reached: true, caps, stopped: null, error: null })).toBe(
            "Found: Projects, CRM, Invoicing, Mobile sync trace. Missing: GPS tracks."
        );
    });

    it("names a module left unchecked by a server error", () => {
        const caps = Object.fromEntries(OPTIONAL_MODELS.map((m) => [m, m === "crm.lead" ? null : cap(m, true)]));
        lang("en");
        expect(recheckSummary({ reached: true, caps, stopped: null, error: null })).toBe(
            "Found: Projects, Invoicing, GPS tracks, Mobile sync trace. Not checked: CRM."
        );
    });

    it("an unreachable server says so, whatever the cache holds", () => {
        const caps = Object.fromEntries(OPTIONAL_MODELS.map((m) => [m, cap(m, true)]));
        const result = { reached: false, caps, stopped: "unreachable" as const, error: null };
        lang("fr");
        expect(recheckSummary(result)).toBe(fr["server_recheck.unreachable"]);
        lang("en");
        expect(recheckSummary(result)).toBe(en["server_recheck.unreachable"]);
    });

    it("a server that refused says so with its error, not that it is unreachable", () => {
        const caps = Object.fromEntries(OPTIONAL_MODELS.map((m) => [m, cap(m, true)]));
        const result = { reached: false, caps, stopped: "refused" as const, error: "Odoo auth error: Access Denied" };
        lang("fr");
        expect(recheckSummary(result)).toBe("Le serveur a refusé la vérification : Odoo auth error: Access Denied");
        lang("en");
        expect(recheckSummary(result)).toBe("The server refused the check: Odoo auth error: Access Denied");
    });

    it("a refusal after some answers follows the modules with its error", () => {
        const caps = Object.fromEntries(OPTIONAL_MODELS.map((m) => [m, m === "project.task" ? cap(m, true) : null]));
        lang("en");
        expect(recheckSummary({ reached: true, caps, stopped: "refused", error: "HTTP 500" })).toBe(
            "Found: Projects. Not checked: CRM, Invoicing, GPS tracks, Mobile sync trace. "
            + "The server refused the check: HTTP 500"
        );
    });

    it("every message has its key in both languages, with the same placeholders", () => {
        for (const key of ["server_recheck.unreachable", "server_recheck.refused", "server_recheck.failed"]) {
            expect(fr[key]).toBeTruthy();
            expect(en[key]).toBeTruthy();
            expect(fr[key].match(/\{\w+\}/g)).toEqual(en[key].match(/\{\w+\}/g));
        }
    });
});

describe("SyncService.recheckOptionalModels", () => {
    it("rechecks every optional model of the server, passing online and clear on", async () => {
        const svc = Object.create(SyncService.prototype);
        const recheck = vi.fn(async () => ({ reached: true, caps: {}, stopped: null, error: null }));
        svc.capabilities = { recheck };
        svc.tracks = { recheck: vi.fn(async () => {}) };
        await svc.recheckOptionalModels(CREDS, { online: true });
        expect(recheck).toHaveBeenCalledWith(CREDS, OPTIONAL_MODELS, { online: true });
        await svc.recheckOptionalModels(CREDS, { online: false, clear: true });
        expect(recheck).toHaveBeenLastCalledWith(CREDS, OPTIONAL_MODELS, { online: false, clear: true });
    });

    it("rechecks the tracks of the server only once a probe reached it", async () => {
        const svc = Object.create(SyncService.prototype);
        let reached = false;
        svc.capabilities = { recheck: vi.fn(async () => ({ reached, caps: {}, stopped: null, error: null })) };
        svc.tracks = { recheck: vi.fn(async () => {}) };

        await svc.recheckOptionalModels(CREDS, { online: false });
        expect(svc.tracks.recheck).not.toHaveBeenCalled();

        reached = true;
        await svc.recheckOptionalModels(CREDS, { online: true });
        expect(svc.tracks.recheck).toHaveBeenCalledWith(syncConfigIdOf(CREDS));
    });
});
