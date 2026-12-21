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
const browser = vi.hoisted(() => ({ open: vi.fn(async (_url: string) => undefined) }));
vi.mock("../services/openInBrowser", () => ({ openInBrowser: browser.open }));

import { mount } from "@odoo/owl";
import { Capacitor } from "@capacitor/core";
import { __clearPluginMocks, __setPluginMock } from "../__mocks__/@capacitor/core";
import {
    SECURITY_LOST_ROUTE,
    SECURITY_ROUTE,
    SECURITY_SERVERS_ROUTE,
    SECURITY_TOOLS,
} from "../components/options/security/options_security_component";
import {
    FIND_HUB_URL,
    LOST_PHASES,
    OptionsSecurityLostComponent,
    phaseHeading,
    stepHeading,
} from "../components/options/security/options_security_lost_component";
import { PRACTICE_TOPICS } from "../components/options/security/options_security_practices_component";
import { OPTIONS_ROWS } from "../components/options/optionsRegistry";
import { FEATURE_TREE, type FeatureNode } from "../data/featureCatalog";
import { translations as fr } from "../i18n/fr";
import { translations as en } from "../i18n/en";
import { t } from "../i18n";

/** Owl renders on the next animation frame. */
const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const settle = async () => { for (let i = 0; i < 4; i++) await flush(); };

const ROUTES = readFileSync("src/js/routes.ts", "utf8");
const SECURITY_MATH = readFileSync("android/app/src/main/java/ca/erplibre/home/SecurityMath.java", "utf8");

let sec: { openSettings: ReturnType<typeof vi.fn> };
let host: HTMLElement;
let app: { destroy(): void } | null = null;
let urls: string[];

async function mountPage(native = false): Promise<void> {
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(native);
    const eventBus = new EventTarget();
    eventBus.addEventListener("routernav", (e) => urls.push((e as CustomEvent).detail.url));
    const c: any = await mount(OptionsSecurityLostComponent as any, host, { props: {}, env: { eventBus } } as any);
    app = { destroy: () => c.__owl__.app.destroy() };
    await settle();
}

const text = (el: Element | null) => el!.textContent!.replace(/\s+/g, " ").trim();
const steps = () => LOST_PHASES.flatMap((phase) => phase.steps);
const actions = () => steps().flatMap((step) => step.actions ?? []);
const button = (step: string, action: string) =>
    host.querySelector<HTMLButtonElement>(`[data-step="${step}"] [data-action="${action}"]`);

beforeEach(() => {
    sec = { openSettings: vi.fn(async () => undefined) };
    __setPluginMock("SecurityPlugin", sec);
    browser.open.mockReset();
    browser.open.mockResolvedValue(undefined);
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

describe("lost phone guide texts", () => {
    const keys = [
        "security.lost.title", "security.lost.intro", "security.tools.lost", "security.lost.action.settings_failed",
        "security.practices.action.lost_guide",
        ...LOST_PHASES.flatMap((phase) => [`security.lost.${phase.id}.title`, `security.lost.${phase.id}.intro`]),
        ...steps().flatMap((step) => [
            `security.lost.${step.id}.title`,
            ...step.points.map((p) => `security.lost.${step.id}.${p}`),
            ...(step.warn ? [`security.lost.${step.id}.warn`] : []),
            ...(step.actions ?? []).map((a) => `security.lost.action.${a.id}`),
        ]),
    ];

    it.each([["fr", fr], ["en", en]] as const)("every text the page builds exists in %s", (_lang, dict) => {
        for (const key of keys) expect(dict[key]?.trim(), key).toBeTruthy();
    });

    it("gives phases, steps and points unique ids, and each action one target", () => {
        const phaseIds = LOST_PHASES.map((phase) => phase.id);
        expect(phaseIds).toEqual(["before", "when", "after"]);
        const stepIds = steps().map((step) => step.id);
        expect(new Set([...phaseIds, ...stepIds]).size).toBe(phaseIds.length + stepIds.length);
        for (const step of steps()) expect(new Set(step.points).size, step.id).toBe(step.points.length);
        for (const action of actions()) {
            expect([action.url, action.screen, action.link].filter(Boolean), action.id).toHaveLength(1);
        }
    });

    it("prepares, locates first, revokes in Odoo and changes the password", () => {
        expect(LOST_PHASES[0].steps.map((s) => s.id)).toEqual(["lock", "find_hub", "imei", "pairing"]);
        expect(LOST_PHASES[1].steps.map((s) => s.id)).toEqual(["locate", "revoke", "password", "ntfy", "report"]);
    });

    it("names the Odoo screens and settings by their French labels", () => {
        expect(fr["security.lost.pairing.list"]).toContain("Sécurité du compte › Appareils mobiles");
        expect(fr["security.lost.revoke.where"]).toContain("Appareils jumelés");
        expect(fr["security.lost.revoke.confirm"]).toContain("« Révoquer »");
        expect(fr["security.lost.revoke.admin"]).toContain("« Bloquer le matériel révoqué »");
        expect(fr["security.lost.password.odoo"]).toContain("Modifier le mot de passe");
    });

    it("tells true things of the app: biometry also before sensitive actions, attached files left unencrypted", () => {
        for (const dict of [fr, en]) {
            expect(dict["security.lost.lock.biometry"]).not.toMatch(/n'est demandée qu'|asked only/);
        }
        expect(fr["security.lost.lock.biometry"]).toContain("actions sensibles");
        expect(fr["security.lost.revoke.local"]).toContain("fichiers joints");
        expect(en["security.lost.revoke.local"]).toContain("files attached");
        // The button names the page it opens, and the guide says to tap « Vérifier » there
        expect(fr["security.lost.action.paired_devices"]).toBe(fr["security.app.pairing.open"]);
        expect(fr["security.lost.pairing.app"]).toContain(`« ${fr["security.servers.check"]} »`);
        expect(en["security.lost.pairing.app"]).toContain(`« ${en["security.servers.check"]} »`);
    });

    it("sends each in-app action to a known route, each screen to one the plugin opens, each link to https", () => {
        for (const action of actions()) {
            if (action.url) expect(ROUTES, action.id).toContain(`pathname: "${action.url}"`);
            if (action.screen) expect(SECURITY_MATH, action.id).toContain(`= "${action.screen}";`);
            if (action.link) expect(action.link, action.id).toMatch(/^https:\/\//);
        }
        expect(FIND_HUB_URL).toBe("https://www.google.com/android/find/");
    });
});

describe("OptionsSecurityLostComponent", () => {
    it("shows one section per phase, a panel per step with its points, and a TOC entry per phase", async () => {
        await mountPage();
        expect(text(host.querySelector(".heading-stub"))).toBe(t("security.lost.title"));
        const sections = [...host.querySelectorAll<HTMLElement>("section[data-phase]")];
        expect(sections.map((s) => s.dataset.phase)).toEqual(LOST_PHASES.map((phase) => phase.id));
        for (const [i, phase] of LOST_PHASES.entries()) {
            const s = sections[i];
            expect(s.getAttribute("aria-labelledby")).toBe(phaseHeading(phase.id));
            expect(text(s.querySelector("h2"))).toBe(t(`security.lost.${phase.id}.title`));
            const panels = [...s.querySelectorAll<HTMLElement>("[data-step]")];
            expect(panels.map((p) => p.dataset.step)).toEqual(phase.steps.map((step) => step.id));
            for (const [j, step] of phase.steps.entries()) {
                expect(panels[j].getAttribute("aria-labelledby")).toBe(stepHeading(step.id));
                expect(text(panels[j].querySelector("h3"))).toBe(t(`security.lost.${step.id}.title`));
                expect([...panels[j].querySelectorAll(".guide__points li")].map(text))
                    .toEqual(step.points.map((p) => t(`security.lost.${step.id}.${p}`)));
            }
        }
        expect([...host.querySelectorAll<HTMLElement>(".guide__toc-link")].map((b) => b.dataset.toc))
            .toEqual(LOST_PHASES.map((phase) => phaseHeading(phase.id)));
    });

    it("writes the erase warning in words, never by colour alone", async () => {
        await mountPage();
        const warning = host.querySelector('[data-step="locate"] .guide__warning')!;
        expect(warning.getAttribute("role")).toBe("note");
        expect(text(warning)).toBe(`⚠ ${t("guide.warning")} ${t("security.lost.locate.warn")}`);
    });

    it("hides the settings buttons off a native platform, keeping the links and routes", async () => {
        await mountPage(false);
        expect(button("lock", "screen_lock")).toBeNull();
        expect(button("imei", "about_phone")).toBeNull();
        expect(button("find_hub", "find_hub")).not.toBeNull();
        expect(button("pairing", "paired_devices")).not.toBeNull();
    });

    it("navigates to the paired devices of the server check", async () => {
        await mountPage();
        button("pairing", "paired_devices")!.click();
        expect(urls).toEqual([SECURITY_SERVERS_ROUTE]);
    });

    it("opens Find Hub in the system browser, the button saying so to a screen reader", async () => {
        await mountPage();
        const open = button("locate", "find_hub")!;
        expect(open.getAttribute("aria-label")).toBe(t("guide.opens_browser", { label: t("security.lost.action.find_hub") }));
        open.click();
        await settle();
        expect(browser.open).toHaveBeenCalledWith(FIND_HUB_URL);
        expect(host.querySelector(".guide__error")).toBeNull();
    });

    it("says under the link when no app opens it, and clears it on the next click", async () => {
        await mountPage();
        browser.open.mockRejectedValueOnce(Object.assign(new Error("none"), { code: "no_app" }));
        button("find_hub", "find_hub")!.click();
        await settle();
        expect(text(host.querySelector('[data-step="find_hub"] .guide__error'))).toBe(t("card.link.no_app"));
        expect(host.querySelector('[data-step="locate"] .guide__error')).toBeNull();
        expect(text(host.querySelector('[role="status"]'))).toBe(t("card.link.no_app"));
        button("find_hub", "find_hub")!.click();
        await settle();
        expect(host.querySelector(".guide__error")).toBeNull();
    });

    it("opens the screen lock and About phone screens on a native platform, a refusal said under the button", async () => {
        await mountPage(true);
        button("lock", "screen_lock")!.click();
        button("imei", "about_phone")!.click();
        await settle();
        expect(sec.openSettings.mock.calls).toEqual([[{ screen: "screen_lock" }], [{ screen: "device_info" }]]);
        expect(host.querySelector(".guide__error")).toBeNull();

        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        sec.openSettings.mockRejectedValueOnce(new Error("no_settings"));
        button("imei", "about_phone")!.click();
        await settle();
        const failed = t("security.lost.action.settings_failed");
        expect(text(host.querySelector('[data-step="imei"] .guide__error'))).toBe(failed);
        expect(text(host.querySelector('[role="status"]'))).toBe(failed);
    });

    it("brings a phase to the top and focuses its heading from « Sur cette page »", async () => {
        await mountPage();
        const scroll = vi.fn();
        Element.prototype.scrollIntoView = scroll;
        host.querySelector<HTMLButtonElement>(`[data-toc="${phaseHeading("when")}"]`)!.click();
        expect(scroll).toHaveBeenCalledTimes(1);
        expect(document.activeElement?.id).toBe(phaseHeading("when"));
    });

    it("names what the text size button does next", async () => {
        await mountPage();
        const size = host.querySelector<HTMLButtonElement>(".guide__size")!;
        size.click();
        await settle();
        expect(text(size)).toBe(t("guide.smaller"));
        expect(host.querySelector(".guide__body--large")).not.toBeNull();
    });

    it("leads back to Options and to Sécurité", () => {
        const c = new (OptionsSecurityLostComponent as any)();
        expect(c.breadcrumbs).toEqual([
            { label: t("options.title"), url: "/options" },
            { label: t("security.title"), url: SECURITY_ROUTE },
        ]);
    });
});

describe("lost phone guide wiring", () => {
    it("routes the guide before /options and lists it last among the tools", () => {
        const at = ROUTES.indexOf(`{ pathname: "${SECURITY_LOST_ROUTE}", component: OptionsSecurityLostComponent }`);
        expect(at).toBeGreaterThan(0);
        expect(at).toBeLessThan(ROUTES.indexOf('{ pathname: "/options", '));
        expect(SECURITY_TOOLS.at(-1)).toMatchObject({ id: "lost", url: SECURITY_LOST_ROUTE, titleKey: "security.lost.title" });
    });

    it("is opened from the best practices' lost phone topic", () => {
        const lost = PRACTICE_TOPICS.find((topic) => topic.id === "lost")!;
        expect(lost.actions).toEqual([{ id: "lost_guide", url: SECURITY_LOST_ROUTE }]);
    });

    it("is found by search through the Sécurité row's words", () => {
        const row = OPTIONS_ROWS.find((r) => r.id === "security")!;
        expect(fr[row.keywordsKey]).toMatch(/imei/);
        expect(en[row.keywordsKey]).toMatch(/imei/);
    });

    it("is listed in the catalog with its demo route", () => {
        const walk = (ns: FeatureNode[], id: string): FeatureNode | undefined =>
            ns.map((n) => (n.id === id ? n : walk(n.children ?? [], id))).find(Boolean);
        const guide = walk(FEATURE_TREE, "security.lost")!;
        expect(guide.files).toContain("src/components/options/security/options_security_lost_component.ts");
        expect(guide.demo).toEqual({ kind: "route", url: SECURITY_LOST_ROUTE });
    });
});
