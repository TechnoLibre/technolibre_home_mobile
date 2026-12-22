// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";

// The suite's Owl stub renders nothing: this file mounts the pages on the real Owl
vi.mock("@odoo/owl", async () => await import("../testing/realOwl"));
vi.mock("../components/heading/heading_component", async () => {
    const { Component, xml } = await import("@odoo/owl");
    class HeadingComponent extends Component {
        static template = xml`<h1 class="heading-stub" t-esc="props.title"/>`;
    }
    return { HeadingComponent };
});

import { mount } from "@odoo/owl";
import { Capacitor } from "@capacitor/core";
import { LocalNotifications } from "@capacitor/local-notifications";
import { __clearPluginMocks, __setPluginMock } from "../__mocks__/@capacitor/core";
import {
    OptionsSecurityComponent,
    SECURITY_PRACTICES_ROUTE,
    SECURITY_ROUTE,
    SECURITY_TOOLS,
} from "../components/options/security/options_security_component";
import {
    OptionsSecurityPracticesComponent,
    PRACTICE_TOPICS,
    topicHeading,
} from "../components/options/security/options_security_practices_component";
import { OPTIONS_ROWS } from "../components/options/optionsRegistry";
import { OPTIONS_ICONS } from "../components/options/optionsIcons";
import { FEATURE_TREE, type FeatureNode } from "../data/featureCatalog";
import { translations as fr } from "../i18n/fr";
import { translations as en } from "../i18n/en";
import { t } from "../i18n";
import { contrast, declsOf, resolveVar, sheet, THEMES, themeVars } from "./themeSheets";
import { makeHardwareMock } from "./fixtures/hardwareMock";
import type { HardwareMock } from "./fixtures/hardwareMock";

/** Owl renders on the next animation frame. */
const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const settle = async () => { for (let i = 0; i < 4; i++) await flush(); };

const ROUTES = readFileSync("src/js/routes.ts", "utf8");

let mock: HardwareMock;
let host: HTMLElement;
let app: { destroy(): void } | null = null;
let urls: string[];

async function mountPage(component: unknown, native = false): Promise<void> {
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(native);
    const eventBus = new EventTarget();
    eventBus.addEventListener("routernav", (e) => urls.push((e as CustomEvent).detail.url));
    const c: any = await mount(component as any, host, { props: {}, env: { eventBus } } as any);
    app = { destroy: () => c.__owl__.app.destroy() };
    await settle();
}

const text = (el: Element | null) => el!.textContent!.replace(/\s+/g, " ").trim();
const buttons = () => [...host.querySelectorAll<HTMLButtonElement>("button")];

beforeEach(() => {
    mock = makeHardwareMock();
    __setPluginMock("HardwarePlugin", mock.hw);
    urls = [];
    host = document.createElement("div");
    document.body.appendChild(host);
});

afterEach(() => {
    app?.destroy();
    app = null;
    host.remove();
    __clearPluginMocks();
    vi.restoreAllMocks();
});

describe("security texts", () => {
    const keys = [
        "security.title", "security.intro", "security.summary.title", "security.summary.start",
        "security.summary.read", "security.tools.title", "security.practices.title", "security.practices.intro",
        "security.practices.action.dev_settings_failed",
        ...SECURITY_TOOLS.flatMap((tool) => [tool.titleKey, tool.textKey]),
        ...PRACTICE_TOPICS.flatMap((topic) => [
            `security.practices.${topic.id}.title`,
            ...topic.points.map((p) => `security.practices.${topic.id}.${p}`),
            ...(topic.warn ? [`security.practices.${topic.id}.warn`] : []),
            ...(topic.actions ?? []).map((a) => `security.practices.action.${a.id}`),
        ]),
    ];

    it.each([["fr", fr], ["en", en]] as const)("every text the pages build exists in %s", (_lang, dict) => {
        for (const key of keys) expect(dict[key]?.trim(), key).toBeTruthy();
    });

    it("gives the topics and their points unique ids", () => {
        const ids = PRACTICE_TOPICS.map((topic) => topic.id);
        expect(new Set(ids).size).toBe(ids.length);
        for (const topic of PRACTICE_TOPICS) expect(new Set(topic.points).size, topic.id).toBe(topic.points.length);
    });

    it("covers the topics the platform asks for, the lost phone last", () => {
        expect(PRACTICE_TOPICS.map((topic) => topic.id)).toEqual([
            "account", "pairing", "https", "ntfy", "app_lock", "phone", "backups",
            "wifi", "phishing", "sharing", "developer", "lost",
        ]);
    });

    it("names the Odoo screens and settings by their French labels", () => {
        expect(fr["security.practices.account.totp"]).toContain("Sécurité du compte");
        expect(fr["security.practices.pairing.qr"]).toContain("Appairer un téléphone");
        expect(fr["security.practices.pairing.revoke"]).toContain("Appareils jumelés");
        expect(fr["security.practices.lost.block"]).toContain("Bloquer le matériel révoqué");
        expect(fr["security.practices.https.default"]).toContain(`« ${fr["sync.allow_http"]} »`);
    });

    it("sends each in-app action to a known route, a hash naming an Options row", () => {
        for (const action of PRACTICE_TOPICS.flatMap((topic) => topic.actions ?? []).filter((a) => a.url)) {
            const [path, hash] = action.url!.split("#");
            expect(ROUTES, action.id).toContain(`pathname: "${path}"`);
            if (hash) expect(OPTIONS_ROWS.map((r) => r.id), action.id).toContain(hash);
        }
    });
});

describe("OptionsSecurityComponent", () => {
    it("shows the lead, the summary card and the tools, each tool read as its title then its line", async () => {
        await mountPage(OptionsSecurityComponent);
        expect(text(host.querySelector(".heading-stub"))).toBe(t("security.title"));
        expect(text(host.querySelector(".guide__lead"))).toBe(t("security.intro"));
        expect(text(host.querySelector("#security-summary"))).toBe(t("security.summary.title"));
        const tools = [...host.querySelectorAll(".security__tool")];
        expect(tools.map((b) => b.getAttribute("data-tool"))).toEqual(SECURITY_TOOLS.map((tool) => tool.id));
        expect(tools.map(text)).toEqual(SECURITY_TOOLS.map((tool) => `${t(tool.titleKey)} ${t(tool.textKey)}`));
    });

    it("opens the guide from the summary card and each tool's page from its button", async () => {
        await mountPage(OptionsSecurityComponent);
        host.querySelector<HTMLButtonElement>(".security__start")!.click();
        for (const b of host.querySelectorAll<HTMLButtonElement>(".security__tool")) b.click();
        expect(urls).toEqual([SECURITY_PRACTICES_ROUTE, ...SECURITY_TOOLS.map((tool) => tool.url)]);
    });

    it("the hub reads no scan", async () => {
        const sec = {
            getDeviceCheck: vi.fn(async () => { throw new Error("not read here"); }),
            getScan: vi.fn(async () => ({ scan: null, running: null })),
            startPhoneScan: vi.fn(async () => ({ scan: null })),
            getHibp: vi.fn(async () => ({ inBuild: true, option: true })),
            pwnedRange: vi.fn(async () => ({ body: "" })),
        };
        __setPluginMock("SecurityPlugin", sec);
        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        await mountPage(OptionsSecurityComponent, true);
        expect(sec.getScan).not.toHaveBeenCalled();
        expect(sec.startPhoneScan).not.toHaveBeenCalled();
        expect(sec.pwnedRange).not.toHaveBeenCalled();
    });

    it("the settings switch reflects and stores the HIBP option", async () => {
        const sec = {
            getDeviceCheck: vi.fn(async () => { throw new Error("not read here"); }),
            getHibp: vi.fn(async () => ({ inBuild: true, option: true })),
            setHibp: vi.fn(async ({ on }: { on: boolean }) => ({ inBuild: true, option: on })),
        };
        __setPluginMock("SecurityPlugin", sec);
        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        await mountPage(OptionsSecurityComponent, true);
        const section = host.querySelector("#security-settings")!;
        expect(text(section.querySelector("h2"))).toBe(t("security.settings.title"));
        const box = host.querySelector<HTMLInputElement>("#security-hibp-option")!;
        expect(box.closest("label.options-check")!.textContent).toContain(t("security.hibp.option"));
        expect(box.checked).toBe(true);
        expect(box.disabled).toBe(false);
        box.click();
        await settle();
        expect(sec.setHibp).toHaveBeenCalledWith({ on: false });
        expect(box.checked).toBe(false);

        sec.setHibp.mockRejectedValueOnce(new Error("not stored"));
        box.click();
        await settle();
        expect(box.checked).toBe(false);
        expect(section.textContent).toContain(t("security.hibp.save_failed"));
    });

    it("removed from this build greys the switch", async () => {
        const sec = {
            getDeviceCheck: vi.fn(async () => { throw new Error("not read here"); }),
            getHibp: vi.fn(async () => ({ inBuild: false, option: true })),
        };
        __setPluginMock("SecurityPlugin", sec);
        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        await mountPage(OptionsSecurityComponent, true);
        const box = host.querySelector<HTMLInputElement>("#security-hibp-option")!;
        expect(box.disabled).toBe(true);
        expect(host.querySelector("#security-settings")!.textContent).toContain(t("security.hibp.removed"));
    });

    it("off Android the hub has no settings section", async () => {
        await mountPage(OptionsSecurityComponent, false);
        expect(host.querySelector("#security-settings")).toBeNull();
    });

    it("the hub says when security alerts cannot show", async () => {
        const sec = {
            getDeviceCheck: vi.fn(async () => { throw new Error("not read here"); }),
            getAlertState: vi.fn(async () => ({ notificationsEnabled: false, channelBlocked: false })),
            openSettings: vi.fn(async () => undefined),
        };
        __setPluginMock("SecurityPlugin", sec);
        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        try {
            vi.mocked(LocalNotifications.checkPermissions).mockResolvedValue({ display: "denied" });
            await mountPage(OptionsSecurityComponent, true);
            const notice = host.querySelector(".security__alert-notice")!;
            expect(notice.textContent).toContain(t("security.log.notifications_off"));
            expect(notice.closest("li")!.querySelector('[data-tool="log"]')).not.toBeNull();
            host.querySelector<HTMLButtonElement>("[data-notify]")!.click();
            await settle();
            expect(sec.openSettings).toHaveBeenCalledWith({ screen: "app_details" });
            app!.destroy();
            app = null;

            vi.mocked(LocalNotifications.checkPermissions).mockResolvedValue({ display: "granted" });
            sec.getAlertState.mockResolvedValue({ notificationsEnabled: true, channelBlocked: false });
            await mountPage(OptionsSecurityComponent, true);
            expect(host.querySelector(".security__alert-notice")).toBeNull();
        } finally {
            vi.mocked(LocalNotifications.checkPermissions).mockResolvedValue({ display: "granted" });
        }
    });

    it("off Android the hub shows no alert notice", async () => {
        vi.mocked(LocalNotifications.checkPermissions).mockResolvedValueOnce({ display: "denied" });
        await mountPage(OptionsSecurityComponent, false);
        expect(host.querySelector(".security__alert-notice")).toBeNull();
    });

    it("leads back to Options", () => {
        const c = new (OptionsSecurityComponent as any)();
        expect(c.breadcrumbs).toEqual([{ label: t("options.title"), url: "/options" }]);
    });
});

describe("OptionsSecurityPracticesComponent", () => {
    it("shows one section per topic, its points in order, and a TOC entry for each", async () => {
        await mountPage(OptionsSecurityPracticesComponent);
        const sections = [...host.querySelectorAll<HTMLElement>("section[data-topic]")];
        expect(sections.map((s) => s.dataset.topic)).toEqual(PRACTICE_TOPICS.map((topic) => topic.id));
        for (const [i, topic] of PRACTICE_TOPICS.entries()) {
            const s = sections[i];
            expect(s.getAttribute("aria-labelledby")).toBe(topicHeading(topic.id));
            expect(text(s.querySelector("h2"))).toBe(t(`security.practices.${topic.id}.title`));
            expect([...s.querySelectorAll(".guide__points li")].map(text))
                .toEqual(topic.points.map((p) => t(`security.practices.${topic.id}.${p}`)));
        }
        expect([...host.querySelectorAll<HTMLElement>(".guide__toc-link")].map((b) => b.dataset.toc))
            .toEqual(PRACTICE_TOPICS.map((topic) => topicHeading(topic.id)));
    });

    it("writes a warning in words, never by colour alone", async () => {
        await mountPage(OptionsSecurityPracticesComponent);
        const warning = host.querySelector('section[data-topic="backups"] .guide__warning')!;
        expect(warning.getAttribute("role")).toBe("note");
        expect(text(warning)).toBe(`⚠ ${t("guide.warning")} ${t("security.practices.backups.warn")}`);
    });

    it("brings a topic to the top and focuses its heading from « Sur cette page »", async () => {
        await mountPage(OptionsSecurityPracticesComponent);
        const scroll = vi.fn();
        Element.prototype.scrollIntoView = scroll;
        host.querySelector<HTMLButtonElement>(`[data-toc="${topicHeading("wifi")}"]`)!.click();
        expect(scroll).toHaveBeenCalledTimes(1);
        expect(document.activeElement?.id).toBe(topicHeading("wifi"));
    });

    it("names what the text size button does next", async () => {
        await mountPage(OptionsSecurityPracticesComponent);
        const size = host.querySelector<HTMLButtonElement>(".guide__size")!;
        expect(text(size)).toBe(t("guide.larger"));
        size.click();
        await settle();
        expect(text(size)).toBe(t("guide.smaller"));
        expect(host.querySelector(".guide__body--large")).not.toBeNull();
    });

    it("navigates to the page or Options row of an in-app action", async () => {
        await mountPage(OptionsSecurityPracticesComponent);
        for (const b of host.querySelectorAll<HTMLButtonElement>("[data-action]")) b.click();
        expect(urls).toEqual(PRACTICE_TOPICS.flatMap((topic) => topic.actions ?? []).filter((a) => a.url).map((a) => a.url));
        expect(mock.hw.openDeveloperSettings).not.toHaveBeenCalled();
    });

    it("hides the developer options button off a native platform", async () => {
        await mountPage(OptionsSecurityPracticesComponent, false);
        expect(host.querySelector('[data-action="dev_settings"]')).toBeNull();
    });

    it("opens the developer options on a native platform, a refusal said under the button", async () => {
        await mountPage(OptionsSecurityPracticesComponent, true);
        const open = host.querySelector<HTMLButtonElement>('[data-action="dev_settings"]')!;
        expect(text(open)).toBe(`${t("security.practices.action.dev_settings")} ›`);
        open.click();
        await settle();
        expect(mock.hw.openDeveloperSettings).toHaveBeenCalledTimes(1);
        expect(host.querySelector(".guide__error")).toBeNull();

        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        mock.hw.openDeveloperSettings.mockRejectedValueOnce(new Error("no activity"));
        open.click();
        await settle();
        const failed = t("security.practices.action.dev_settings_failed");
        expect(text(host.querySelector(".guide__error"))).toBe(failed);
        expect(text(host.querySelector('[role="status"]'))).toBe(failed);
    });

    it("leads back to Options and to Sécurité", () => {
        const c = new (OptionsSecurityPracticesComponent as any)();
        expect(c.breadcrumbs).toEqual([
            { label: t("options.title"), url: "/options" },
            { label: t("security.title"), url: SECURITY_ROUTE },
        ]);
    });
});

describe("security page sheet", () => {
    const CSS = sheet("components/options/security/options_security_component.scss");

    it("uses the theme variables, no fixed colour, and makes a tool a 48 px target", () => {
        const scss = readFileSync("src/components/options/security/options_security_component.scss", "utf8");
        expect(scss).not.toMatch(/#[0-9a-f]{3,8}\b/i);
        expect(declsOf(CSS, ".security__tool")["min-height"]).toBe("3rem");
    });

    it.each(THEMES)("%s: a tool's title and line keep 4.5:1 on the card surface", (theme) => {
        const vars = themeVars(theme);
        const v = (name: string) => resolveVar(`var(${name})`, vars);
        expect(declsOf(CSS, ".security__tool").background).toBe("var(--card-bg)");
        expect(declsOf(CSS, ".security__tool").color).toBe("var(--text)");
        expect(declsOf(CSS, ".security__tool-line").color).toBe("var(--text-greyed-out)");
        expect(contrast(v("--text"), v("--card-bg"))).toBeGreaterThanOrEqual(4.5);
        expect(contrast(v("--text-greyed-out"), v("--card-bg"))).toBeGreaterThanOrEqual(4.5);
    });
});

describe("security wiring", () => {
    it("routes both pages before /options", () => {
        for (const [path, name] of [[SECURITY_ROUTE, "OptionsSecurityComponent"], [SECURITY_PRACTICES_ROUTE, "OptionsSecurityPracticesComponent"]]) {
            const at = ROUTES.indexOf(`{ pathname: "${path}", component: ${name} }`);
            expect(at, path).toBeGreaterThan(0);
            expect(at, path).toBeLessThan(ROUTES.indexOf('{ pathname: "/options", '));
        }
    });

    it("opens the page from the first row of Sécurité & appareil, which search finds by its words", () => {
        const row = OPTIONS_ROWS.find((r) => r.id === "security")!;
        expect(row).toMatchObject({ section: "security-device", kind: "route", url: SECURITY_ROUTE, titleKey: "security.title", icon: "security" });
        expect(OPTIONS_ROWS.filter((r) => r.section === "security-device")[0]).toBe(row);
        expect(OPTIONS_ICONS.security).toBeTruthy();
        for (const w of ["2fa", "https", "wi-fi"]) {
            expect(fr[row.keywordsKey]).toContain(w);
            expect(en[row.keywordsKey]).toContain(w);
        }
        expect(fr[row.keywordsKey]).toMatch(/hameçonnage/);
        expect(en[row.keywordsKey]).toMatch(/phishing/);
    });

    it("lists both pages in the catalog", () => {
        const walk = (ns: FeatureNode[], id: string): FeatureNode | undefined =>
            ns.map((n) => (n.id === id ? n : walk(n.children ?? [], id))).find(Boolean);
        const page = walk(FEATURE_TREE, "security.page")!;
        expect(page.files).toContain("src/components/options/security/options_security_component.ts");
        expect(page.demo).toEqual({ kind: "route", url: SECURITY_ROUTE });
        const guide = walk(FEATURE_TREE, "security.practices")!;
        expect(guide.files).toContain("src/components/options/security/options_security_practices_component.ts");
        expect(guide.demo).toEqual({ kind: "route", url: SECURITY_PRACTICES_ROUTE });
    });
});
