// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";

// The suite's Owl stub renders nothing: this file mounts the page on the real Owl
vi.mock("@odoo/owl", async () => await import("../testing/realOwl"));
vi.mock("../components/heading/heading_component", async () => {
    const { Component, xml } = await import("@odoo/owl");
    class HeadingComponent extends Component {
        static template = xml`<h1 class="heading-stub" t-esc="props.title"/>`;
    }
    return { HeadingComponent };
});
const app = vi.hoisted(() => ({ listeners: new Map<string, () => void>() }));
vi.mock("@capacitor/app", () => ({
    App: {
        addListener: vi.fn(async (event: string, fn: () => void) => {
            app.listeners.set(event, fn);
            return { remove: vi.fn(async () => undefined) };
        }),
    },
}));

import { App } from "@odoo/owl";
import { Capacitor } from "@capacitor/core";
import { __clearPluginMocks, __setPluginMock } from "../__mocks__/@capacitor/core";
import {
    AUDIT_SECTIONS,
    DORMANT_DAYS,
    SYSTEM_SECTION,
    auditRule,
    auditTitle,
    buildAuditFindings,
    sectionOf,
    visibilityLine,
} from "../components/options/security/audit_check";
import type { AuditFindings } from "../components/options/security/audit_check";
import { countFindings, countReview } from "../components/options/security/findings";
import type { Finding } from "../components/options/security/findings";
import { OptionsSecurityAuditComponent } from "../components/options/security/options_security_audit_component";
import { SECURITY_AUDIT_ROUTE, SECURITY_TOOLS } from "../components/options/security/options_security_component";
import { PERMISSIONS_OPTIONS_ROUTE } from "../components/options/security/device_check";
import type {
    AppAudit,
    AuditAccess,
    AuditApp,
    AuditSource,
    PackageVisibilityMode,
} from "../plugins/securityPlugin";
import { FEATURE_TREE, type FeatureNode } from "../data/featureCatalog";
import { translations as fr } from "../i18n/fr";
import { translations as en } from "../i18n/en";
import { t } from "../i18n";

const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const settle = async () => { for (let i = 0; i < 4; i++) await flush(); };

const ROUTES = readFileSync("src/js/routes.ts", "utf8");

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date(Date.UTC(2030, 0, 1));
const ago = (days: number) => NOW.getTime() - days * DAY;

const ACCESSES: readonly AuditAccess[] = [
    "accessibility", "notifications", "device_admin", "overlay", "default_sms", "default_dialer", "vpn",
];
const SOURCES: readonly AuditSource[] = ["store", "sideload", "system", "unknown", "hidden"];
const GROUPS = ["microphone", "camera", "location", "contacts", "sms", "call_log", "phone", "body", "storage", "calendar"];
const VISIBILITIES: readonly PackageVisibilityMode[] = ["full", "partial", "option_off", "removed"];

/** A store app with nothing to say, used yesterday, installed long ago. */
function appOf(packageName: string, over: Partial<AuditApp> = {}): AuditApp {
    return {
        packageName,
        label: null,
        system: false,
        source: "store",
        installer: "com.android.vending",
        initiator: null,
        accesses: [],
        sensitive: [],
        lastUsedMs: ago(1),
        firstInstallMs: ago(400),
        ...over,
    };
}

function audit(apps: AuditApp[], over: Partial<AppAudit> = {}): AppAudit {
    return { visibility: "full", usageAccess: true, usageRead: true, unreadAccesses: [], apps, ...over };
}

const tr = (key: string, params?: Record<string, string | number>) => t(key, params);
const build = (a: AppAudit): AuditFindings => buildAuditFindings(a, NOW, tr);
const all = (fs: AuditFindings): Finding[] => [...AUDIT_SECTIONS.flatMap((s) => fs[s]), ...fs[SYSTEM_SECTION]];

describe("buildAuditFindings", () => {
    it("a sideloaded app with accessibility is to fix, a store one to review", () => {
        const fs = build(audit([
            appOf("org.example.side", { source: "sideload", installer: "com.google.android.packageinstaller", accesses: ["accessibility"] }),
            appOf("org.example.store", { accesses: ["accessibility"] }),
        ]));
        expect(fs.access.map((f) => [f.id, f.status])).toEqual([
            ["access_org_example_side", "fix"],
            ["access_org_example_store", "review"],
        ]);
        expect(fs.access[0]).toMatchObject({
            textKey: "security.audit.access.risky",
            fix: { screen: "app_details", packageName: "org.example.side" },
            textParams: { app: "org.example.side", accesses: t("security.audit.access.accessibility") },
        });
        expect(fs.access[1].textKey).toBe("security.audit.access.review");
    });

    it("mirrors the native rule: an untrusted source and a powerful access", () => {
        expect(auditRule("sideload", ["accessibility"])).toBe("sideload_powerful");
        expect(auditRule("unknown", ["overlay"])).toBe("sideload_powerful");
        expect(auditRule("sideload", ["notifications", "vpn"])).toBe("sideload_powerful");
        expect(auditRule("unknown", ["device_admin"])).toBe("sideload_powerful");
        expect(auditRule("store", ["accessibility"])).toBeNull();
        expect(auditRule("system", ["accessibility"])).toBeNull();
        expect(auditRule("sideload", ["vpn", "default_sms"])).toBeNull();
        expect(auditRule("hidden", ["accessibility", "overlay"])).toBeNull();
    });

    it("lists unknown and sideloaded sources, not store or system ones", () => {
        const fs = build(audit([
            appOf("org.example.store"),
            appOf("org.example.side", { label: "Exemple", source: "sideload", initiator: "org.example.files" }),
            appOf("org.example.what", { source: "unknown", installer: null }),
        ]));
        expect(fs.source.map((f) => [f.id, f.status, f.textKey])).toEqual([
            ["source_org_example_side", "review", "security.audit.source.sideload"],
            ["source_org_example_what", "review", "security.audit.source.unknown"],
        ]);
        expect(fs.source[0].textParams).toMatchObject({ app: "Exemple", by: "org.example.files" });
    });

    it("dormant after 90 days", () => {
        const fs = build(audit([
            appOf("org.example.old", { sensitive: ["camera"], lastUsedMs: ago(91) }),
            appOf("org.example.recent", { sensitive: ["camera"], lastUsedMs: ago(89) }),
            appOf("org.example.nothing", { lastUsedMs: ago(200) }),
        ]));
        expect(fs.dormant.map((f) => f.id)).toEqual(["dormant_org_example_old"]);
        expect(fs.dormant[0]).toMatchObject({
            status: "review",
            textKey: "security.audit.dormant.line",
            textParams: { days: 91, groups: t("security.audit.permissions.group.camera") },
            fix: { screen: "app_details", packageName: "org.example.old" },
        });
        expect(DORMANT_DAYS).toBe(90);
    });

    it("an app never seen in the window, installed over 90 days ago, is listed", () => {
        const fs = build(audit([appOf("org.example.never", { sensitive: ["microphone"], lastUsedMs: 0, firstInstallMs: ago(120) })]));
        expect(fs.dormant.map((f) => [f.id, f.status])).toEqual([["dormant_org_example_never", "review"]]);
        expect(fs.dormant[0].textParams?.days).toBe(120);
        expect(fs.dormant.find((f) => f.id === "dormant_none")).toBeUndefined();
        // Installed 30 days ago and never used: not 90 days of disuse yet
        const young = build(audit([appOf("org.example.young", { sensitive: ["microphone"], lastUsedMs: 0, firstInstallMs: ago(30) })]));
        expect(young.dormant.map((f) => f.id)).toEqual(["dormant_none"]);
    });

    it("without usage access the dormant section is unknown with its screen", () => {
        const fs = build(audit([appOf("org.example.old", { sensitive: ["camera"], lastUsedMs: null })], { usageAccess: false, usageRead: false }));
        expect(fs.dormant).toEqual([
            { id: "dormant_access", status: "unknown", textKey: "security.audit.dormant.no_access", fix: { screen: "usage_access" } },
        ]);
    });

    it("unreadable usage is unknown, not OK", () => {
        const fs = build(audit([appOf("org.example.cam", { sensitive: ["camera"], lastUsedMs: null })], { usageRead: false }));
        expect(fs.dormant).toEqual([{ id: "dormant_unread", status: "unknown", textKey: "security.audit.dormant.unread" }]);
    });

    it("a hidden package with accessibility is to review, not to fix", () => {
        const hidden = appOf("org.example.hidden", {
            source: "hidden", label: null, installer: null, accesses: ["accessibility"], lastUsedMs: null, firstInstallMs: null,
        });
        const fs = build(audit([hidden], { visibility: "option_off" }));
        expect(fs.access).toHaveLength(1);
        expect(fs.access[0]).toMatchObject({
            id: "access_org_example_hidden", status: "review", textKey: "security.audit.access.hidden",
            textParams: { app: "org.example.hidden" },
        });
        expect(fs.source).toHaveLength(1);
        expect(fs.source[0]).toMatchObject({ status: "review", textKey: "security.audit.source.hidden" });
        expect(all(fs).some((f) => f.status === "fix")).toBe(false);
    });

    it("an empty section after a full read is OK, and unknown on a partial list", () => {
        const full = build(audit([]));
        for (const s of AUDIT_SECTIONS) expect(full[s], s).toEqual([expect.objectContaining({ id: `${s}_none`, status: "ok" })]);
        expect(full.system).toEqual([expect.objectContaining({ id: "system_none", status: "ok" })]);
        for (const visibility of ["partial", "option_off", "removed"] as const) {
            const part = build(audit([], { visibility }));
            for (const s of AUDIT_SECTIONS) {
                expect(part[s], `${visibility} ${s}`).toEqual([
                    { id: `${s}_partial`, status: "unknown", textKey: `security.audit.${s}.partial` },
                ]);
            }
            expect(part.system[0]).toMatchObject({ id: "system_partial", status: "unknown" });
            expect(all(part).some((f) => f.status === "ok")).toBe(false);
        }
    });

    it("an access list Android refused is unknown, never « no powerful access »", () => {
        const fs = build(audit([], { unreadAccesses: ["notifications"] }));
        expect(fs.access).toEqual([{
            id: "access_unread", status: "unknown", textKey: "security.audit.access.unread",
            textParams: { accesses: t("security.audit.access.notifications") },
        }]);
    });

    it("an app with a granted sensitive permission is to review, with its groups", () => {
        const fs = build(audit([appOf("org.example.cam", { label: "Caméra exemple", sensitive: ["camera", "location"] })]));
        expect(fs.permissions).toEqual([{
            id: "permissions_org_example_cam",
            status: "review",
            textKey: "security.audit.permissions.line",
            textParams: {
                app: "Caméra exemple",
                groups: `${t("security.audit.permissions.group.camera")}, ${t("security.audit.permissions.group.location")}`,
            },
            fix: { screen: "app_details", packageName: "org.example.cam" },
        }]);
    });

    it("lists every system app with a granted sensitive permission apart, to review", () => {
        const fs = build(audit([
            appOf("org.example.sysmic", { system: true, source: "system", installer: null, sensitive: ["microphone"] }),
            appOf("org.example.sysacc", { system: true, source: "system", installer: null, accesses: ["accessibility"] }),
            appOf("org.example.user", { sensitive: ["camera"] }),
        ]));
        expect(fs.system.map((f) => [f.id, f.status])).toEqual([
            ["system_org_example_sysacc", "review"],
            ["system_org_example_sysmic", "review"],
        ]);
        expect(fs.system[1].textParams?.what).toBe(t("security.audit.permissions.group.microphone"));
        // The four sections hold the installed apps, the system ones stay in theirs
        expect(fs.permissions.map((f) => f.id)).toEqual(["permissions_org_example_user"]);
        expect(fs.access.map((f) => f.id)).toEqual(["access_none"]);
        expect(sectionOf("system_org_example_sysmic")).toBe("system");
        expect(sectionOf("dormant_access")).toBe("dormant");
    });

    it("titles an app's line by its name, and every other line by its kind", () => {
        const fs = build(audit([appOf("org.example.cam", { sensitive: ["camera"] })], { usageAccess: false, usageRead: false }));
        expect(auditTitle(fs.permissions[0], tr)).toBe("org.example.cam");
        expect(auditTitle(fs.access[0], tr)).toBe(t("security.audit.heading.none"));
        expect(auditTitle(fs.dormant[0], tr)).toBe(t("security.audit.heading.access"));
    });

    it("the visibility line names each partial view", () => {
        expect(visibilityLine("full")).toBeNull();
        expect(visibilityLine("option_off")).toEqual({ key: "security.audit.visibility.option_off", link: PERMISSIONS_OPTIONS_ROUTE });
        expect(visibilityLine("removed")).toEqual({ key: "security.audit.visibility.removed" });
        expect(visibilityLine("partial")).toEqual({ key: "security.audit.visibility.partial" });
    });
});

describe("app audit texts", () => {
    function producedKeys(): Set<string> {
        const keys = new Set<string>();
        for (const visibility of VISIBILITIES) {
            for (const usage of [[true, true], [true, false], [false, false]] as const) {
                for (const unreadAccesses of [[], ["vpn"]] as AuditAccess[][]) {
                    for (const source of SOURCES) {
                        for (const system of [false, true]) {
                            const apps = [
                                appOf("org.example.a", { source, system, accesses: [...ACCESSES], sensitive: [...GROUPS], lastUsedMs: 0 }),
                            ];
                            for (const list of [apps, []]) {
                                const fs = build(audit(list, { visibility, usageAccess: usage[0], usageRead: usage[1], unreadAccesses }));
                                for (const f of all(fs)) {
                                    keys.add(f.textKey);
                                    if (!f.textParams?.app) keys.add(`security.audit.heading.${f.id.slice(f.id.indexOf("_") + 1)}`);
                                }
                            }
                        }
                    }
                }
            }
            const line = visibilityLine(visibility);
            if (line) keys.add(line.key);
        }
        return keys;
    }

    it.each([["fr", fr], ["en", en]] as const)("every text the page builds exists in %s", (_lang, dict) => {
        const produced = producedKeys();
        expect(produced.size).toBeGreaterThan(20);
        const keys = [
            ...["title", "intro", "native_only", "reading", "failed"].map((k) => `security.audit.${k}`),
            ...[...AUDIT_SECTIONS, SYSTEM_SECTION].map((s) => `security.audit.${s}.title`),
            ...ACCESSES.map((a) => `security.audit.access.${a}`),
            ...["risky", "review", "hidden", "none", "partial", "unread"].map((k) => `security.audit.access.${k}`),
            ...["sideload", "unknown", "hidden", "none", "partial"].map((k) => `security.audit.source.${k}`),
            ...["line", "none", "partial"].map((k) => `security.audit.permissions.${k}`),
            ...GROUPS.map((g) => `security.audit.permissions.group.${g}`),
            ...["line", "none", "partial", "no_access", "unread"].map((k) => `security.audit.dormant.${k}`),
            ...["line", "none", "partial"].map((k) => `security.audit.system.${k}`),
            ...["option_off", "removed", "partial", "open"].map((k) => `security.audit.visibility.${k}`),
            "security.tools.audit",
        ];
        for (const key of [...keys, ...produced]) expect(dict[key]?.trim(), key).toBeTruthy();
    });

    it("names the page and its sections as the UI check reads them", () => {
        expect(fr["security.audit.title"]).toBe("Audit des applis");
        expect(fr["security.audit.access.title"]).toBe("Accès puissants");
        expect(fr["security.audit.source.title"]).toBe("Source d'installation");
        expect(fr["security.audit.permissions.title"]).toBe("Permissions sensibles");
        expect(fr["security.audit.dormant.title"]).toBe("Applis rarement utilisées");
        expect(fr["security.audit.system.title"]).toBe("Applis système ({count})");
        expect(en["security.audit.title"]).toBe("App audit");
        expect(en["security.audit.system.title"]).toContain("{count}");
        expect(fr["security.audit.dormant.line"]).toContain("{days}");
        expect(fr["security.audit.dormant.none"]).toContain("{days}");
    });
});

// ── The page ─────────────────────────────────────────────────────────────────

let sec: { getAppAudit: ReturnType<typeof vi.fn>; openSettings: ReturnType<typeof vi.fn> };
let host: HTMLElement;
let urls: string[];
let owlApp: { destroy(): void } | null = null;

async function mountPage(native = true, env: Record<string, unknown> = {}): Promise<void> {
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(native);
    const eventBus = new EventTarget();
    eventBus.addEventListener("routernav", (e) => urls.push((e as CustomEvent<{ url: string }>).detail.url));
    const owl = new App(OptionsSecurityAuditComponent, { env: { eventBus, ...env }, props: {} });
    await owl.mount(host);
    owlApp = owl;
    await settle();
}

const text = (el: Element | null) => el!.textContent!.replace(/\s+/g, " ").trim();
const ids = (root: ParentNode = host) => [...root.querySelectorAll<HTMLElement>("[data-finding]")].map((c) => c.dataset.finding);

const SAMPLE = audit([
    appOf("org.example.side", { label: "Lecteur exemple", source: "sideload", accesses: ["accessibility"] }),
    appOf("org.example.cam", { label: "Caméra exemple", sensitive: ["camera"] }),
    appOf("org.example.sysmic", { system: true, source: "system", installer: null, sensitive: ["microphone"] }),
]);

beforeEach(() => {
    urls = [];
    app.listeners.clear();
    sec = {
        getAppAudit: vi.fn(async () => SAMPLE),
        openSettings: vi.fn(async () => undefined),
    };
    __setPluginMock("SecurityPlugin", sec);
    host = document.createElement("div");
    document.body.appendChild(host);
});

afterEach(() => {
    owlApp?.destroy();
    owlApp = null;
    host.remove();
    __clearPluginMocks();
    vi.restoreAllMocks();
});

describe("OptionsSecurityAuditComponent", () => {
    it("four sections in order, then the system apps folded", async () => {
        await mountPage();
        expect(host.querySelector("#options-security-audit-component")).not.toBeNull();
        expect(sec.getAppAudit).toHaveBeenCalledTimes(1);
        const sections = [...host.querySelectorAll<HTMLElement>("section[data-section]")].map((s) => s.dataset.section);
        expect(sections).toEqual([...AUDIT_SECTIONS]);
        for (const s of AUDIT_SECTIONS) {
            expect(text(host.querySelector(`section[data-section="${s}"] h2`))).toBe(t(`security.audit.${s}.title`));
        }
        const system = host.querySelector<HTMLDetailsElement>(`details[data-section="${SYSTEM_SECTION}"]`)!;
        expect(system.open).toBe(false);
        expect(text(system.querySelector("summary"))).toBe(t("security.audit.system.title", { count: 1 }));
        expect(ids(system)).toEqual(["system_org_example_sysmic"]);
        expect(ids(host.querySelector('section[data-section="access"]')!)).toEqual(["access_org_example_side"]);
        expect(text(host.querySelector('[data-finding="access_org_example_side"] h3'))).toBe("Lecteur exemple");
    });

    it("the score skips review and shows its own count", async () => {
        await mountPage();
        const fs = all(build(SAMPLE));
        expect(text(host.querySelector(".security__score"))).toBe(t("security.score", { ...countFindings(fs) }));
        expect(countFindings(fs)).toEqual({ ok: 1, fix: 1, unknown: 0 });
        expect(text(host.querySelector(".security__review-count"))).toBe(t("security.review_count", { review: countReview(fs) }));
        expect(countReview(fs)).toBe(3);
    });

    it("an app with a granted sensitive permission gets « Corriger » to its settings", async () => {
        await mountPage();
        host.querySelector<HTMLButtonElement>('[data-fix="permissions_org_example_cam"]')!.click();
        await settle();
        expect(sec.openSettings).toHaveBeenCalledWith({ screen: "app_details", packageName: "org.example.cam" });
    });

    it("a settings screen that does not open says so under its button", async () => {
        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        sec.openSettings.mockRejectedValueOnce(new Error("no_settings"));
        await mountPage();
        host.querySelector<HTMLButtonElement>('[data-fix="permissions_org_example_cam"]')!.click();
        await settle();
        const card = host.querySelector('[data-finding="permissions_org_example_cam"]')!;
        expect(text(card.querySelector(".guide__error"))).toBe(t("security.finding.fix_failed"));
    });

    it("without usage access the dormant line opens the access screen", async () => {
        sec.getAppAudit.mockResolvedValue(audit([], { usageAccess: false, usageRead: false }));
        await mountPage();
        host.querySelector<HTMLButtonElement>('[data-fix="dormant_access"]')!.click();
        await settle();
        expect(sec.openSettings).toHaveBeenCalledWith({ screen: "usage_access" });
    });

    it("a system app to fix opens its fold", async () => {
        sec.getAppAudit.mockResolvedValue(audit([
            appOf("org.example.sys", { system: true, source: "unknown", accesses: ["accessibility"] }),
        ]));
        await mountPage();
        expect(host.querySelector<HTMLDetailsElement>(`details[data-section="${SYSTEM_SECTION}"]`)!.open).toBe(true);
    });

    it("option off says the list is partial and links to the switch", async () => {
        sec.getAppAudit.mockResolvedValue(audit([], { visibility: "option_off" }));
        await mountPage();
        expect(text(host.querySelector(".security__visibility"))).toBe(t("security.audit.visibility.option_off"));
        host.querySelector<HTMLButtonElement>("[data-visibility-open]")!.click();
        expect(urls).toEqual(["/options#permissions"]);
        for (const s of AUDIT_SECTIONS) {
            const statuses = [...host.querySelectorAll<HTMLElement>(`section[data-section="${s}"] [data-status]`)]
                .map((el) => el.dataset.status);
            expect(statuses, s).not.toContain("ok");
            expect(ids(host.querySelector(`section[data-section="${s}"]`)!)).toEqual([`${s}_partial`]);
        }
    });

    it.each([["removed"], ["partial"]] as const)("%s shows its line, without a button", async (visibility) => {
        sec.getAppAudit.mockResolvedValue(audit([], { visibility }));
        await mountPage();
        expect(text(host.querySelector(".security__visibility"))).toBe(t(`security.audit.visibility.${visibility}`));
        expect(host.querySelector("[data-visibility-open]")).toBeNull();
    });

    it("a full view shows no visibility line", async () => {
        await mountPage();
        expect(host.querySelector(".security__visibility")).toBeNull();
    });

    it("a failed read says so", async () => {
        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        sec.getAppAudit.mockRejectedValue({ code: "read_failed", message: "x" });
        await mountPage();
        expect(text(host.querySelector(".security__failed"))).toBe(t("security.audit.failed"));
        expect(host.querySelector("section[data-section]")).toBeNull();
    });

    it("reads again at each App resume, a failed re-read keeping the cards", async () => {
        await mountPage();
        sec.getAppAudit.mockResolvedValue(audit([]));
        app.listeners.get("resume")!();
        await settle();
        expect(ids(host.querySelector('section[data-section="access"]')!)).toEqual(["access_none"]);
        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        sec.getAppAudit.mockRejectedValue(new Error("x"));
        app.listeners.get("resume")!();
        await settle();
        expect(ids(host.querySelector('section[data-section="access"]')!)).toEqual(["access_none"]);
    });

    it("a read audit is journaled", async () => {
        const recordAudit = vi.fn(async () => true);
        await mountPage(true, { scanJournal: { recordAudit } });
        expect(recordAudit).toHaveBeenCalledTimes(1);
        expect(recordAudit).toHaveBeenCalledWith(SAMPLE, countFindings(all(build(SAMPLE))).fix);
        expect(countFindings(all(build(SAMPLE))).fix).toBe(1);
    });

    it("a failed read journals nothing", async () => {
        const recordAudit = vi.fn(async () => true);
        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        sec.getAppAudit.mockRejectedValue({ code: "read_failed", message: "x" });
        await mountPage(true, { scanJournal: { recordAudit } });
        expect(recordAudit).not.toHaveBeenCalled();
    });

    it("off Android reads nothing", async () => {
        await mountPage(false);
        expect(sec.getAppAudit).not.toHaveBeenCalled();
        expect(text(host.querySelector(".security__native-only"))).toBe(t("security.audit.native_only"));
    });
});

describe("app audit wiring", () => {
    it("lists the tool after the local network, routes it before /options", () => {
        expect(SECURITY_TOOLS.map((tool) => tool.id)).toEqual(
            ["practices", "device", "network", "servers", "app", "ports", "lan", "audit", "log", "hibp", "lost"],
        );
        expect(SECURITY_TOOLS.find((tool) => tool.id === "audit")).toMatchObject({
            url: SECURITY_AUDIT_ROUTE, icon: "list", titleKey: "security.audit.title", textKey: "security.tools.audit",
        });
        expect(SECURITY_AUDIT_ROUTE).toBe("/options/security/audit");
        const at = ROUTES.indexOf('{ pathname: "/options/security/audit", component: OptionsSecurityAuditComponent }');
        expect(at).toBeGreaterThan(0);
        expect(at).toBeLessThan(ROUTES.indexOf('{ pathname: "/options", '));
    });

    it("lists the page in the catalog", () => {
        const walk = (ns: FeatureNode[], id: string): FeatureNode | undefined =>
            ns.map((n) => (n.id === id ? n : walk(n.children ?? [], id))).find(Boolean);
        const node = walk(FEATURE_TREE, "security.audit")!;
        expect(node.dependsOn).toEqual(["security.page", "system.all-packages"]);
        expect(node.files).toContain("src/components/options/security/audit_check.ts");
        expect(node.files).toContain("src/components/options/security/options_security_audit_component.ts");
        expect(node.files).toContain("android/app/src/main/java/ca/erplibre/home/AppAuditReader.java");
        expect(node.files).toContain("android/app/src/main/java/ca/erplibre/home/AppAuditMath.java");
        expect(node.tests).toContain("src/__tests__/securityAudit.test.ts");
        expect(node.tests).toContain("android/app/src/test/java/ca/erplibre/home/AppAuditMathTest.java");
        expect(node.demo).toEqual({ kind: "route", url: "/options/security/audit" });
    });

    it("finds the Options row by the audit's words", () => {
        for (const w of ["accessibilité", "superposition"]) expect(fr["options.keywords.security"]).toContain(w);
        for (const w of ["accessibility", "overlay"]) expect(en["options.keywords.security"]).toContain(w);
    });
});
