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
const opened = vi.hoisted(() => ({ fn: vi.fn(async (_url: string) => undefined) }));
vi.mock("../services/openInBrowser", () => ({ openInBrowser: (url: string) => opened.fn(url) }));

import { mount } from "@odoo/owl";
import { Capacitor } from "@capacitor/core";
import { __clearPluginMocks, __setPluginMock } from "../__mocks__/@capacitor/core";
import {
    checkAnchor,
    OptionsRepairGuideComponent,
    REPAIR_CHECKS,
    REPAIR_FIELDS,
    REPAIRS,
    RESOURCES_ROUTE,
    SAFETY_POINTS,
} from "../components/options/guides/options_repair_guide_component";
import { IFIXIT_HOME, ifixitSearchUrl, linkFailure } from "../components/options/guides/guide_links";
import { GUIDE_ICONS } from "../components/options/guides/guide_icons";
import { TORCH_ROUTE } from "../components/options/resources/hardware_view";
import { REPAIR_GUIDE_ROUTE } from "../components/options/guides/guide_routes";
import {
    DEFAULT_OPEN,
    loadOpenSections,
    OPEN_SECTIONS_KEY,
    RESOURCE_ANCHORS,
    sectionAnchor,
} from "../components/options/resources/resources_view";
import { OPTIONS_ROWS } from "../components/options/optionsRegistry";
import { FEATURE_TREE, type FeatureNode } from "../data/featureCatalog";
import { translations as fr } from "../i18n/fr";
import { translations as en } from "../i18n/en";
import { t } from "../i18n";
import { contrast, declsOf, resolveVar, sheet, THEMES, themeVars } from "./themeSheets";
import { BATTERY_HW, CHIP, makeHardwareMock } from "./fixtures/hardwareMock";
import type { HardwareMock } from "./fixtures/hardwareMock";

/** Owl renders on the next animation frame. */
const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const settle = async () => { for (let i = 0; i < 4; i++) await flush(); };

let mock: HardwareMock;
let host: HTMLElement;
let app: { destroy(): void } | null = null;
let urls: string[];

async function mountGuide(native = true): Promise<void> {
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(native);
    const eventBus = new EventTarget();
    eventBus.addEventListener("routernav", (e) => urls.push((e as CustomEvent).detail.url));
    const c: any = await mount(OptionsRepairGuideComponent as any, host, { props: {}, env: { eventBus } } as any);
    app = { destroy: () => c.__owl__.app.destroy() };
    await settle();
}

const buttons = () => [...host.querySelectorAll<HTMLButtonElement>("button")];
const byText = (label: string) => buttons().find((b) => b.textContent!.replace(/\s+/g, " ").trim().startsWith(label));
/** The phone card's lines, « label: value ». */
const facts = () => [...host.querySelectorAll(".guide__card .guide__fact")]
    .map((f) => `${f.querySelector("dt")!.textContent!.trim()}: ${f.querySelector("dd")!.textContent!.trim()}`);
const ifixitButton = () => host.querySelector<HTMLButtonElement>(".guide__link")!;

beforeEach(() => {
    mock = makeHardwareMock();
    __setPluginMock("HardwarePlugin", mock.hw);
    opened.fn.mockReset();
    opened.fn.mockResolvedValue(undefined);
    localStorage.clear();
    urls = [];
    host = document.createElement("div");
    document.body.appendChild(host);
});

afterEach(() => {
    app?.destroy();
    app = null;
    host.remove();
    // « Vérifier » writes the check's hash on the current entry: the next mount starts without it
    history.replaceState(null, "", "/");
    __clearPluginMocks();
    vi.restoreAllMocks();
});

describe("guide links", () => {
    it("searches iFixit for the phone, its name encoded; nothing to search opens the front page", () => {
        expect(ifixitSearchUrl("Example Phone X1")).toBe("https://www.ifixit.com/Search?query=Example%20Phone%20X1");
        expect(ifixitSearchUrl(" A&B/C?d=1 ")).toBe("https://www.ifixit.com/Search?query=A%26B%2FC%3Fd%3D1");
        expect(ifixitSearchUrl("")).toBe(IFIXIT_HOME);
        expect(ifixitSearchUrl("   ")).toBe(IFIXIT_HOME);
        expect(ifixitSearchUrl(null)).toBe(IFIXIT_HOME);
        expect(IFIXIT_HOME).toBe("https://www.ifixit.com/");
    });

    it("tells no_app from any other rejection", () => {
        expect(linkFailure({ code: "no_app" })).toBe("no_app");
        expect(linkFailure({ code: "bad_scheme" })).toBe("failed");
        expect(linkFailure(new Error("x"))).toBe("failed");
        expect(linkFailure(null)).toBe("failed");
    });
});

describe("guide texts", () => {
    it("every text the page builds from an id exists in both dictionaries", () => {
        const keys = [
            ...REPAIR_CHECKS.flatMap((c) => [
                `guide.repair.diag.${c.id}.name`,
                `guide.repair.diag.${c.id}.text`,
                ...(c.warn ? [`guide.repair.diag.${c.id}.warn`] : []),
            ]),
            ...SAFETY_POINTS.map((p) => `guide.repair.safety.${p}`),
            ...REPAIR_FIELDS.map((f) => `guide.repair.fix.${f}`),
            ...REPAIRS.flatMap((r) => [
                `guide.repair.fix.${r}.name`,
                `guide.repair.fix.${r}.level`,
                `guide.repair.fix.${r}.difficulty`,
                ...REPAIR_FIELDS.map((f) => `guide.repair.fix.${r}.${f}`),
            ]),
            "guide.repair.fix.level",
            "guide.toc",
        ];
        for (const k of keys) {
            expect(fr[k], `fr ${k}`).toBeTruthy();
            expect(en[k], `en ${k}`).toBeTruthy();
        }
    });

    it("writes each difficulty level in lower case, after « Difficulté : »", () => {
        for (const r of REPAIRS) {
            expect(fr[`guide.repair.fix.${r}.level`], `fr ${r}`).toMatch(/^\p{Ll}/u);
            expect(en[`guide.repair.fix.${r}.level`], `en ${r}`).toMatch(/^\p{Ll}/u);
        }
    });

    it("says to discharge below 25 % and never to use metal in the port", () => {
        expect(fr["guide.repair.safety.discharge"]).toContain("25 %");
        expect(en["guide.repair.safety.discharge"]).toContain("25 %");
        expect(fr["guide.repair.diag.charge.text"]).toMatch(/jamais en métal/);
        expect(en["guide.repair.diag.charge.text"]).toMatch(/never a metal one/);
    });

    it("names the right-to-repair texts and says older phones may not be covered", () => {
        for (const d of [fr, en]) {
            expect(d["guide.repair.rights.text"]).toContain("2023/1670");
            expect(d["guide.repair.rights.text"]).toContain("2023, c. 21");
        }
        expect(fr["guide.repair.rights.scope"]).toMatch(/plus ancien/);
        expect(en["guide.repair.rights.scope"]).toMatch(/older phone/);
    });
});

describe("OptionsRepairGuideComponent", () => {
    it("shows the phone card from the chip and the battery part", async () => {
        await mountGuide();
        expect(mock.hw.getChip).toHaveBeenCalledTimes(1);
        expect(mock.hw.getBatteryHardware).toHaveBeenCalledTimes(1);
        expect(facts()).toEqual([
            `${t("guide.repair.phone.maker")}: ${CHIP.manufacturer}`,
            `${t("guide.repair.phone.model")}: ${CHIP.model}`,
            `${t("guide.repair.phone.codename")}: ${CHIP.device}`,
            `${t("resources.hw.battery_hw.health")}: ${t("resources.health.good")}`,
            `${t("resources.hw.battery_hw.health_estimate")}: ≈ ${BATTERY_HW.estimatedHealthPct} % (${t("resources.hw.battery_hw.health_estimate_hint")})`,
        ]);
    });

    it("shows … while a read is pending", async () => {
        mock.hw.getBatteryHardware.mockReturnValue(new Promise(() => undefined));
        await mountGuide();
        const card = host.querySelector(".guide__card")!;
        expect(card.querySelector(".guide__muted")!.textContent).toBe("…");
        expect(facts()).toEqual([]);
    });

    it("keeps what one read gave when the other fails, and drops the card when both fail", async () => {
        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        mock.hw.getBatteryHardware.mockRejectedValue(new Error("x"));
        await mountGuide();
        expect(facts()).toHaveLength(3);
        app!.destroy();
        app = null;
        host.replaceChildren();
        mock.hw.getChip.mockRejectedValue(new Error("x"));
        await mountGuide();
        expect(host.querySelector(".guide__card")).toBeNull();
        expect(ifixitButton().textContent!.trim()).toMatch(new RegExp(`^${t("guide.repair.links.ifixit_generic")}`));
    });

    it("off Android reads nothing and shows no card, the links stay generic", async () => {
        await mountGuide(false);
        expect(mock.hw.getChip).not.toHaveBeenCalled();
        expect(mock.hw.getBatteryHardware).not.toHaveBeenCalled();
        expect(host.querySelector(".guide__card")).toBeNull();
        expect(host.textContent).toContain(t("guide.repair.links.maker_generic"));
        ifixitButton().click();
        await settle();
        expect(opened.fn).toHaveBeenCalledWith(IFIXIT_HOME);
    });

    it("searches iFixit for the maker and model, in the system browser", async () => {
        await mountGuide();
        const label = t("guide.repair.links.ifixit", { model: "Example Phone X1" });
        expect(ifixitButton().textContent!.replace(/\s+/g, " ").trim()).toBe(label);
        expect(ifixitButton().getAttribute("aria-label")).toBe(t("guide.opens_browser", { label }));
        // The « opens elsewhere » icon: drawn, never read
        expect(ifixitButton().querySelector('.guide__link-icon svg[aria-hidden="true"] path')!.getAttribute("d")).toBe(GUIDE_ICONS.external);
        expect(host.textContent).toContain(t("guide.repair.links.maker", { maker: "Example" }));
        ifixitButton().click();
        await settle();
        expect(opened.fn).toHaveBeenCalledWith("https://www.ifixit.com/Search?query=Example%20Phone%20X1");
        expect(host.querySelector(".guide__error")).toBeNull();
    });

    it("says no app can open the link, another failure in its own words, and clears it on the next click", async () => {
        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        await mountGuide();
        opened.fn.mockRejectedValueOnce({ code: "no_app" });
        ifixitButton().click();
        await settle();
        expect(host.querySelector(".guide__error")!.textContent).toBe(t("card.link.no_app"));
        const live = host.querySelector('.sr-only[role="status"]')!;
        expect(live.textContent).toBe(t("card.link.no_app"));
        opened.fn.mockRejectedValueOnce(new Error("boom"));
        ifixitButton().click();
        await settle();
        expect(host.querySelector(".guide__error")!.textContent).toBe(t("card.link.failed"));
        expect(live.textContent).toBe(t("card.link.failed"));
        ifixitButton().click();
        await settle();
        expect(host.querySelector(".guide__error")).toBeNull();
        expect(host.querySelector('.sr-only[role="status"]')).toBe(live);
        expect(live.textContent).toBe("");
    });

    it("Vérifier opens the check's Ressources sections, keeps the others, then goes there", async () => {
        localStorage.setItem(OPEN_SECTIONS_KEY, JSON.stringify({ ...DEFAULT_OPEN, system: false, sensors: true, battery: false }));
        await mountGuide();
        const battery = buttons().find((b) => b.getAttribute("aria-label")
            === t("guide.repair.diag.check_aria", { name: t("guide.repair.diag.battery.name") }))!;
        battery.click();
        expect(urls).toEqual([`${RESOURCES_ROUTE}#res-battery`]);
        expect(loadOpenSections()).toEqual({ ...DEFAULT_OPEN, system: false, sensors: true, battery: true });
    });

    it.each([
        ["battery", "res-battery", "battery"],
        ["charge", "res-battery-power", "battery"],
        ["vibrator", "hw-vibrator", "buttons"],
        ["cameras", "hw-cameras", "cameras"],
        ["audio", "hw-audio", "audio"],
        ["sensors", "res-sensors", "sensors"],
    ] as const)("Vérifier %s goes to Ressources at #%s, its section %s opened", async (id, anchor, section) => {
        localStorage.setItem(OPEN_SECTIONS_KEY, JSON.stringify({ ...DEFAULT_OPEN, battery: false }));
        await mountGuide();
        const check = host.querySelectorAll(".guide__check")[REPAIR_CHECKS.findIndex((c) => c.id === id)];
        check.querySelector("button")!.click();
        expect(urls).toEqual([`${RESOURCES_ROUTE}#${anchor}`]);
        expect(loadOpenSections()).toEqual({ ...DEFAULT_OPEN, battery: false, [section]: true });
    });

    it("Vérifier first gives the guide's entry the check's card as hash, its state kept", async () => {
        history.replaceState({ k: 1 }, "", REPAIR_GUIDE_ROUTE);
        try {
            await mountGuide();
            const checks = host.querySelectorAll(".guide__check");
            checks[REPAIR_CHECKS.findIndex((c) => c.id === "vibrator")].querySelector("button")!.click();
            expect(location.pathname + location.hash).toBe(`${REPAIR_GUIDE_ROUTE}#${checkAnchor("vibrator")}`);
            expect(history.state).toEqual({ k: 1 });
            checks[REPAIR_CHECKS.findIndex((c) => c.id === "torch")].querySelector("button")!.click();
            expect(location.hash).toBe(`#${checkAnchor("torch")}`);
            expect(urls).toEqual([`${RESOURCES_ROUTE}#hw-vibrator`, TORCH_ROUTE]);
        } finally {
            history.replaceState(null, "", "/");
        }
    });

    it("mounted at a check's hash, as Back lands, jumps to its card at once, outlines and focuses it", async () => {
        const proto = Element.prototype as { scrollIntoView?: unknown };
        const had = proto.scrollIntoView;
        const scrolled: Array<{ el: Element; opts: ScrollIntoViewOptions }> = [];
        proto.scrollIntoView = function (this: Element, opts: ScrollIntoViewOptions) { scrolled.push({ el: this, opts }); };
        history.replaceState(null, "", `${REPAIR_GUIDE_ROUTE}#${checkAnchor("audio")}`);
        try {
            await mountGuide();
            const card = host.querySelector<HTMLElement>(`#${checkAnchor("audio")}`)!;
            expect(card.classList.contains("guide__check")).toBe(true);
            expect(scrolled[0]).toEqual({ el: card, opts: { behavior: "auto", block: "start" } });
            expect(card.classList.contains("guide__check--flash")).toBe(true);
            expect(document.activeElement).toBe(card);
            expect(location.hash).toBe("");
        } finally {
            proto.scrollIntoView = had;
            history.replaceState(null, "", "/");
        }
    });

    it("gives every check's card its own id", async () => {
        await mountGuide();
        expect([...host.querySelectorAll(".guide__check")].map((c) => c.id)).toEqual(REPAIR_CHECKS.map((c) => checkAnchor(c.id)));
    });

    it("names its anchors through RESOURCE_ANCHORS, a section's as the page ids it", () => {
        const anchors = REPAIR_CHECKS.flatMap((c) => (c.target && "anchor" in c.target ? [c.target.anchor] : []));
        expect(anchors.every((a) => (Object.values(RESOURCE_ANCHORS) as string[]).includes(a))).toBe(true);
        expect(RESOURCE_ANCHORS.battery).toBe(sectionAnchor("battery"));
        expect(RESOURCE_ANCHORS.sensors).toBe(sectionAnchor("sensors"));
    });

    it("the flashlight check goes to its page; screen and buttons have no button", async () => {
        await mountGuide();
        const checks = [...host.querySelectorAll(".guide__check")];
        expect(checks.map((c) => c.querySelector("h3")!.textContent)).toEqual(
            REPAIR_CHECKS.map((c) => t(`guide.repair.diag.${c.id}.name`)),
        );
        const torch = checks[REPAIR_CHECKS.findIndex((c) => c.id === "torch")];
        torch.querySelector("button")!.click();
        expect(urls).toEqual([TORCH_ROUTE]);
        const screen = checks[REPAIR_CHECKS.findIndex((c) => c.id === "screen")];
        expect(screen.querySelector("button")).toBeNull();
        expect(screen.textContent).toContain(t("guide.repair.diag.screen.text"));
    });

    it("titles the page, one h2 per section, warnings as notes said in words", async () => {
        await mountGuide();
        expect(host.querySelectorAll("h1")).toHaveLength(1);
        expect(host.querySelector("h1")!.textContent).toBe(t("guide.repair.title"));
        expect([...host.querySelectorAll("h2")].map((h) => h.textContent)).toEqual([
            t("guide.repair.phone.title"),
            t("guide.repair.diag.title"),
            t("guide.repair.safety.title"),
            t("guide.repair.fix.title"),
            t("guide.repair.links.title"),
            t("guide.repair.rights.title"),
        ]);
        for (const s of host.querySelectorAll("section")) {
            expect(s.querySelector(`#${s.getAttribute("aria-labelledby")}`)).not.toBeNull();
        }
        const notes = [...host.querySelectorAll('[role="note"]')];
        expect(notes).toHaveLength(2);
        for (const n of notes) {
            expect(n.querySelector("strong")!.textContent).toBe(`⚠ ${t("guide.warning")}`);
            expect(n.querySelector('[aria-hidden="true"]')!.textContent!.trim()).toBe("⚠");
        }
        expect(notes[1].querySelectorAll("li")).toHaveLength(SAFETY_POINTS.length);
        expect(host.querySelectorAll(".guide__facts .guide__fact").length).toBe(5 + REPAIRS.length * REPAIR_FIELDS.length);
    });

    it("Agrandir le texte enlarges the text, then names the way back", async () => {
        await mountGuide();
        const size = byText(t("guide.larger"))!;
        expect(size.hasAttribute("aria-pressed")).toBe(false);
        size.click();
        await settle();
        expect(size.textContent).toBe(t("guide.smaller"));
        expect(size.hasAttribute("aria-pressed")).toBe(false);
        expect(size.classList.contains("guide__size--on")).toBe(true);
        expect(host.querySelector(".guide__body")!.classList.contains("guide__body--large")).toBe(true);
        size.click();
        await settle();
        expect(size.textContent).toBe(t("guide.larger"));
        expect(size.classList.contains("guide__size--on")).toBe(false);
        expect(host.querySelector(".guide__body")!.classList.contains("guide__body--large")).toBe(false);
    });

    it("Sur cette page lists the sections after the card and scrolls the column to each", async () => {
        const scrolled: Array<{ el: Element; opts: ScrollIntoViewOptions }> = [];
        const proto = Element.prototype as any;
        const had = proto.scrollIntoView;
        proto.scrollIntoView = function (opts: ScrollIntoViewOptions) { scrolled.push({ el: this, opts }); };
        try {
            await mountGuide();
            const nav = host.querySelector("nav.guide__toc")!;
            expect(nav.querySelector(`#${nav.getAttribute("aria-labelledby")}`)!.textContent).toBe(t("guide.toc"));
            const links = [...nav.querySelectorAll<HTMLButtonElement>("button.guide__toc-link")];
            const headings = [...host.querySelectorAll("section.guide__section > h2")];
            expect(links.map((b) => b.textContent)).toEqual(headings.map((h) => h.textContent));
            expect(links.map((b) => b.dataset.toc)).toEqual(headings.map((h) => h.id));
            links[2].click();
            const fixes = host.querySelector("#guide-repair-fixes")!;
            expect(scrolled).toEqual([{ el: fixes.closest("section"), opts: { block: "start", behavior: "smooth" } }]);
            expect(document.activeElement).toBe(fixes);
            expect(fixes.getAttribute("tabindex")).toBe("-1");
            document.documentElement.dataset.reduceMotion = "true";
            links[0].click();
            expect(scrolled[1].opts.behavior).toBe("auto");
        } finally {
            delete document.documentElement.dataset.reduceMotion;
            proto.scrollIntoView = had;
        }
    });

    it("draws each check's icon and each repair's difficulty in words", async () => {
        await mountGuide();
        const checks = [...host.querySelectorAll(".guide__check")];
        expect(checks.map((c) => c.querySelector('.guide__tile svg[aria-hidden="true"] path')!.getAttribute("d")))
            .toEqual(REPAIR_CHECKS.map((c) => GUIDE_ICONS[c.id as keyof typeof GUIDE_ICONS]));
        expect(checks.filter((c) => c.querySelector("button")).every((c) => c.querySelector("button.guide__go"))).toBe(true);
        expect([...host.querySelectorAll(".guide__fix .guide__badge")].map((b) => b.textContent)).toEqual(
            REPAIRS.map((r) => t("guide.repair.fix.level", { level: t(`guide.repair.fix.${r}.level`) })),
        );
        // The badge's explanation follows it, with no second « Difficulté » label in the list
        expect([...host.querySelectorAll(".guide__fix .guide__fix-why")].map((p) => p.textContent)).toEqual(
            REPAIRS.map((r) => t(`guide.repair.fix.${r}.difficulty`)),
        );
        expect([...host.querySelectorAll(".guide__fix dt")].map((d) => d.textContent)).toEqual(
            REPAIRS.flatMap(() => REPAIR_FIELDS.map((f) => t(`guide.repair.fix.${f}`))),
        );
        expect(host.querySelector('.guide__card svg path')!.getAttribute("d")).toBe(GUIDE_ICONS.phone);
    });

    it("leads back to Options only, where its row is", async () => {
        const c = new (OptionsRepairGuideComponent as any)();
        expect(c.breadcrumbs).toEqual([
            { label: t("options.title"), url: "/options" },
        ]);
    });
});

describe("guide page sheet", () => {
    const CSS = sheet("components/options/guides/guide_page.scss");

    it("uses the theme variables, no fixed colour", () => {
        const scss = readFileSync("src/components/options/guides/guide_page.scss", "utf8");
        expect(scss).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    });

    it("makes every button a 48 px target and the larger text larger", () => {
        expect(declsOf(CSS, ".guide__action")["min-height"]).toBe("3rem");
        expect(declsOf(CSS, ".guide__toc-link")["min-height"]).toBe("3rem");
        expect(declsOf(CSS, ".guide__body--large")["font-size"]).toBe("1.125rem");
        expect(declsOf(CSS, ".guide__link")["text-decoration"]).toBe("underline");
    });

    it.each(THEMES)("%s: the text, the warnings and the muted lines keep 4.5:1", (theme) => {
        const vars = themeVars(theme);
        const v = (name: string) => resolveVar(`var(${name})`, vars);
        expect(declsOf(CSS, ".guide__warning").background).toBe("var(--status-warning-bg)");
        expect(declsOf(CSS, ".guide__warning").color).toBe("var(--text)");
        expect(contrast(v("--text"), v("--status-warning-bg"))).toBeGreaterThanOrEqual(4.5);
        expect(contrast(v("--text"), v("--background"))).toBeGreaterThanOrEqual(4.5);
        expect(contrast(v("--text"), v("--surface-btn"))).toBeGreaterThanOrEqual(4.5);
        expect(contrast(v("--text-greyed-out"), v("--background"))).toBeGreaterThanOrEqual(4.5);
        // The cards, their labels and hints, and « Vérifier › » on the accent fill
        for (const sel of [".guide__card", ".guide__check", ".guide__panel"]) {
            expect(declsOf(CSS, sel).background).toBe("var(--card-bg)");
        }
        expect(contrast(v("--text"), v("--card-bg"))).toBeGreaterThanOrEqual(4.5);
        expect(contrast(v("--text-greyed-out"), v("--card-bg"))).toBeGreaterThanOrEqual(4.5);
        expect(declsOf(CSS, ".guide__go").background).toBe("var(--accent-color)");
        expect(declsOf(CSS, ".guide__go").color).toBe("var(--on-accent)");
        expect(contrast(v("--on-accent"), v("--accent-color"))).toBeGreaterThanOrEqual(4.5);
        // « Sur cette page » chips wear the buttons' filled face, not a bare outline
        expect(declsOf(CSS, ".guide__toc-link").background).toBe("var(--surface-btn)");
    });
});

describe("repair guide wiring", () => {
    it("routes the guide before /options", () => {
        const routes = readFileSync("src/js/routes.ts", "utf8");
        const at = routes.indexOf(`{ pathname: "${REPAIR_GUIDE_ROUTE}", component: OptionsRepairGuideComponent }`);
        expect(at).toBeGreaterThan(0);
        expect(at).toBeLessThan(routes.indexOf('{ pathname: "/options", '));
    });

    it("has an Options row that search finds by its words", () => {
        const row = OPTIONS_ROWS.find((r) => r.id === "repair-guide")!;
        expect(row).toMatchObject({ kind: "route", url: REPAIR_GUIDE_ROUTE, titleKey: "guide.repair.title" });
        expect(fr[row.keywordsKey]).toMatch(/réparer/);
        expect(en[row.keywordsKey]).toMatch(/repair/);
    });

    it("lists the page in the catalog", () => {
        const walk = (ns: FeatureNode[]): FeatureNode | undefined =>
            ns.map((n) => (n.id === "system.repair-guide" ? n : walk(n.children ?? []))).find(Boolean);
        const node = walk(FEATURE_TREE)!;
        expect(node.files).toContain("src/components/options/guides/options_repair_guide_component.ts");
        expect(node.files).toContain("src/components/options/guides/guide_links.ts");
        expect(node.demo).toEqual({ kind: "route", url: REPAIR_GUIDE_ROUTE });
    });
});
