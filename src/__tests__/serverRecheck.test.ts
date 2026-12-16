import { afterEach, describe, expect, it, vi } from "vitest";

import { translations as en } from "../i18n/en";
import { translations as fr } from "../i18n/fr";
import type { ServerCapability } from "../services/databaseService";
import { OPTIONAL_MODULES, OPTIONAL_MODELS, recheckSummary } from "../services/odoo/serverModules";
import { SyncService } from "../services/syncService";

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
        const line = recheckSummary({ reached: true, caps });
        expect(line).toBe(
            "Trouvés : Projets, CRM, Facturation, Trace des synchros mobiles. Absents : Traces GPS."
        );
        expect(line).not.toContain("\n");
        lang("en");
        expect(recheckSummary({ reached: true, caps })).toBe(
            "Found: Projects, CRM, Invoicing, Mobile sync trace. Missing: GPS tracks."
        );
    });

    it("names a module left unchecked by a server error", () => {
        const caps = Object.fromEntries(OPTIONAL_MODELS.map((m) => [m, m === "crm.lead" ? null : cap(m, true)]));
        lang("en");
        expect(recheckSummary({ reached: true, caps })).toBe(
            "Found: Projects, Invoicing, GPS tracks, Mobile sync trace. Not checked: CRM."
        );
    });

    it("an unreachable server says so, whatever the cache holds", () => {
        const caps = Object.fromEntries(OPTIONAL_MODELS.map((m) => [m, cap(m, true)]));
        lang("fr");
        expect(recheckSummary({ reached: false, caps })).toBe(fr["server_recheck.unreachable"]);
        lang("en");
        expect(recheckSummary({ reached: false, caps })).toBe(en["server_recheck.unreachable"]);
    });
});

describe("SyncService.recheckOptionalModels", () => {
    it("rechecks every optional model of the server, passing online and clear on", async () => {
        const svc = Object.create(SyncService.prototype);
        const recheck = vi.fn(async () => ({ reached: true, caps: {} }));
        svc.capabilities = { recheck };
        await svc.recheckOptionalModels(CREDS, { online: true });
        expect(recheck).toHaveBeenCalledWith(CREDS, OPTIONAL_MODELS, { online: true });
        await svc.recheckOptionalModels(CREDS, { online: false, clear: true });
        expect(recheck).toHaveBeenLastCalledWith(CREDS, OPTIONAL_MODELS, { online: false, clear: true });
    });
});
