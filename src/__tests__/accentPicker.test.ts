// @vitest-environment jsdom
// The accent picker of Options › Apparence and the preference behind it:
// one accent for every theme, stored as its key, an unknown value giving
// each theme its own, and set on <html> as data-accent only for a hue, at
// boot as when a choice is made. The per-theme map of an earlier build is
// read once: the entry of the theme in force becomes the accent.
// The picker is a radio group under the themes, always shown: the seven
// presets, each a disc and its written name, then « Personnalisée » once a
// colour was picked. A choice applies at once. « Choisir une couleur
// personnalisée » opens the wheel sheet: « Annuler », Escape and Android's
// back change nothing, « Appliquer » makes the colour picked the accent,
// stored as accent_custom, drawn in customShade's shade for the theme in
// force, recomputed on a theme switch. Switching theme keeps the accent.
// The group's columns hold its longest word whole in the font in force.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the section on the real Owl
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));

import { EventBus, mount } from "@odoo/owl";
import { ACCENT_OPTIONS, OptionsGraphicComponent } from "../components/options/graphic/options_graphic_component";
import { translations as en } from "../i18n/en";
import { translations as fr } from "../i18n/fr";
import { declsOf, sheet } from "./themeSheets";
import { customShade } from "../models/accentCustom";
import {
    ACCENT_LABELS,
    ACCENT_PREF,
    CUSTOM_ACCENT_PREF,
    FONT_CSS_VALUES,
    LEGACY_ACCENT_BY_THEME_PREF,
    applyGraphicPrefs,
    isAccentId,
    legacyAccentOf,
    parseAccent,
    readAccent,
    readGraphicPrefs,
    resolveAccent,
    type GraphicPrefs,
    type GraphicPrefsStore,
} from "../models/graphicPrefs";

const PREFS: GraphicPrefs = { fontFamily: "sans", fontSizeScale: 1, colorTheme: "dark", reduceMotion: false };

/** A store over `stored`, which its writes change. */
function memoryStore(stored: Record<string, string>): GraphicPrefsStore {
    return {
        getUserGraphicPref: async (k) => stored[k] ?? null,
        setUserGraphicPref: async (k, v) => void (stored[k] = v),
    };
}

describe("the accent preference", () => {
    it("names each accent and the wheel's button in both languages", () => {
        expect(ACCENT_OPTIONS).toEqual(["theme", "green", "blue", "violet", "pink", "orange", "teal"]);
        expect([...ACCENT_OPTIONS, "custom"].map((k) => fr[`accent.${k}`])).toEqual([
            "Celle du thème", "Vert", "Bleu", "Violet", "Rose", "Orange", "Turquoise", "Personnalisée",
        ]);
        for (const k of [...ACCENT_OPTIONS, "custom"]) expect(en[`accent.${k}`], k).toBeTruthy();
        expect(fr["label.accent"]).toBe("Couleur d'accent");
        expect(en["label.accent"]).toBeTruthy();
        expect(fr["accent.choose_custom"]).toBe("Choisir une couleur personnalisée");
        expect(en["accent.choose_custom"]).toBe("Choose a custom colour");
        for (const k of Object.keys(fr).filter((k) => k.startsWith("accent_wheel."))) expect(en[k], k).toBeTruthy();
    });

    it("isAccentId accepts the accents and refuses anything else", () => {
        for (const k of Object.keys(ACCENT_LABELS)) expect(isAccentId(k)).toBe(true);
        for (const v of ["", "red", "toString", "__proto__", null, undefined, 3]) expect(isAccentId(v)).toBe(false);
    });

    it("an unknown stored accent gives each theme its own", () => {
        expect(parseAccent("teal")).toBe("teal");
        for (const bad of [null, undefined, "", "red", "__proto__", "{\"dark\":\"blue\"}"]) expect(parseAccent(bad)).toBe("theme");
    });

    it("« custom » stands only with a valid custom colour", () => {
        expect(resolveAccent("custom", "#7b3fa0")).toBe("custom");
        expect(resolveAccent("custom", "7B3FA0")).toBe("custom");
        for (const bad of [undefined, null, "", "#7b3fa", "violet", "#7b3fa0ff"]) expect(resolveAccent("custom", bad), String(bad)).toBe("theme");
        expect(resolveAccent("teal", undefined)).toBe("teal");
    });

    it("sets the custom colour's shade inline for the theme in force, and recomputes it on a theme switch", () => {
        const root = document.documentElement;
        const hex = "#4f9df7";
        const vars = () => ["--accent-color", "--on-accent", "--accent-tint", "--accent-tint-border"].map((n) => root.style.getPropertyValue(n));
        for (const theme of ["dark", "light", "light-contrast", "dark-navy"] as const) {
            applyGraphicPrefs({ ...PREFS, colorTheme: theme, accent: "custom", customAccent: hex });
            const shade = customShade(hex, theme);
            expect(root.dataset.accent).toBe("custom");
            expect(vars(), theme).toEqual([shade.accent, shade.onAccent, shade.tint, shade.tintBorder]);
            expect(root.style.getPropertyValue("--accent-swatch-custom")).toBe(shade.accent);
        }
        // Light and dark draw it in different shades.
        expect(customShade(hex, "light").accent).not.toBe(customShade(hex, "dark").accent);

        // Another accent removes the inline shade; the custom disc stays while the colour is kept.
        applyGraphicPrefs({ ...PREFS, colorTheme: "light", accent: "teal", customAccent: hex });
        expect(root.dataset.accent).toBe("teal");
        expect(vars()).toEqual(["", "", "", ""]);
        expect(root.style.getPropertyValue("--accent-swatch-custom")).toBe(customShade(hex, "light").accent);

        // « custom » without a valid colour is the theme's own.
        applyGraphicPrefs({ ...PREFS, accent: "custom", customAccent: "#zzzzzz" });
        expect(root.hasAttribute("data-accent")).toBe(false);
        expect(vars()).toEqual(["", "", "", ""]);
        expect(root.style.getPropertyValue("--accent-swatch-custom")).toBe("");
    });

    it("sets data-accent for a hue whatever the theme, and removes it for the theme's own", () => {
        const root = document.documentElement;
        applyGraphicPrefs({ ...PREFS, colorTheme: "light", accent: "violet" });
        expect(root.dataset.theme).toBe("light");
        expect(root.dataset.accent).toBe("violet");
        applyGraphicPrefs({ ...PREFS, colorTheme: "dark-navy", accent: "violet" });
        expect(root.dataset.accent).toBe("violet");
        applyGraphicPrefs({ ...PREFS, colorTheme: "dark-navy", accent: "theme" });
        expect(root.hasAttribute("data-accent")).toBe(false);
        applyGraphicPrefs({ ...PREFS, accent: "bogus" as never });
        expect(root.hasAttribute("data-accent")).toBe(false);
        applyGraphicPrefs({ ...PREFS, colorTheme: "dark", accent: "orange" });
        expect(root.dataset.accent).toBe("orange");
        applyGraphicPrefs(PREFS);
        expect(root.hasAttribute("data-accent")).toBe(false);
    });

    it("boot reads the stored accent and sets it before the first render", async () => {
        const stored: Record<string, string> = { color_theme: "light", font_family: "lexend", [ACCENT_PREF]: "teal" };
        const prefs = await readGraphicPrefs(memoryStore(stored));
        expect(prefs).toEqual({ fontFamily: "lexend", fontSizeScale: 1, colorTheme: "light", reduceMotion: false, accent: "teal" });
        applyGraphicPrefs(prefs);
        expect(document.documentElement.dataset.accent).toBe("teal");

        stored[ACCENT_PREF] = "red";
        applyGraphicPrefs(await readGraphicPrefs(memoryStore(stored)));
        expect(document.documentElement.hasAttribute("data-accent")).toBe(false);

        stored[ACCENT_PREF] = "custom";
        stored[CUSTOM_ACCENT_PREF] = "#7B3FA0";
        const custom = await readGraphicPrefs(memoryStore(stored));
        expect(custom).toMatchObject({ accent: "custom", customAccent: "#7b3fa0" });
        applyGraphicPrefs(custom);
        expect(document.documentElement.dataset.accent).toBe("custom");
        expect(document.documentElement.style.getPropertyValue("--accent-color")).toBe(customShade("#7b3fa0", "light").accent);

        // A stored colour that is not one gives the theme's own.
        stored[CUSTOM_ACCENT_PREF] = "violet";
        expect(await readGraphicPrefs(memoryStore(stored))).toMatchObject({ accent: "theme", customAccent: undefined });

        const app = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../js/app.ts"), "utf8");
        expect(app).toContain("applyGraphicPrefs(await readGraphicPrefs(db));");
    });
});

describe("the per-theme map of an earlier build", () => {
    it("legacyAccentOf reads the theme's entry, its own for anything else", () => {
        const raw = JSON.stringify({ dark: "blue", light: "pink", "light-sepia": "theme", "dark-oled": "red" });
        expect(legacyAccentOf(raw, "dark")).toBe("blue");
        expect(legacyAccentOf(raw, "light")).toBe("pink");
        expect(legacyAccentOf(raw, "light-sepia")).toBe("theme");
        expect(legacyAccentOf(raw, "dark-oled")).toBe("theme");
        expect(legacyAccentOf(raw, "dark-navy")).toBe("theme");
        expect(legacyAccentOf(raw, "toString")).toBe("theme");
        for (const bad of ["", "{", "[]", "\"blue\"", "null", "42"]) expect(legacyAccentOf(bad, "dark")).toBe("theme");
    });

    it("the theme in force gives the accent once, and the map is emptied", async () => {
        const stored: Record<string, string> = {
            color_theme: "light",
            [LEGACY_ACCENT_BY_THEME_PREF]: JSON.stringify({ light: "teal", dark: "pink" }),
        };
        const store = memoryStore(stored);
        const set = vi.spyOn(store, "setUserGraphicPref");
        expect((await readGraphicPrefs(store)).accent).toBe("teal");
        expect(stored[ACCENT_PREF]).toBe("teal");
        expect(stored[LEGACY_ACCENT_BY_THEME_PREF]).toBe("");

        // Read again, under another theme: nothing left to migrate, nothing written.
        set.mockClear();
        stored.color_theme = "dark";
        expect((await readGraphicPrefs(store)).accent).toBe("teal");
        expect(set).not.toHaveBeenCalled();
    });

    it("a theme without an entry gives its own, stored as such", async () => {
        const stored: Record<string, string> = { [LEGACY_ACCENT_BY_THEME_PREF]: JSON.stringify({ light: "teal" }) };
        expect(await readAccent(memoryStore(stored), "dark")).toBe("theme");
        expect(stored[ACCENT_PREF]).toBe("theme");
        expect(stored[LEGACY_ACCENT_BY_THEME_PREF]).toBe("");
    });

    it("an accent already stored wins over the map, which is emptied", async () => {
        const stored: Record<string, string> = {
            [ACCENT_PREF]: "orange",
            [LEGACY_ACCENT_BY_THEME_PREF]: JSON.stringify({ dark: "blue" }),
        };
        expect(await readAccent(memoryStore(stored), "dark")).toBe("orange");
        expect(stored[ACCENT_PREF]).toBe("orange");
        expect(stored[LEGACY_ACCENT_BY_THEME_PREF]).toBe("");
    });
});

describe("the columns of the accent choices", () => {
    const CSS = sheet("components/options/graphic/options_graphic_component.scss");
    const GROUP = "#options-component .options-segmented.options-graphic__accent-choices";

    it("are at least the longest word wide, in the family in force, the border counted", () => {
        const group = declsOf(CSS, GROUP);
        expect(group["--accent-word"]).toMatch(/^[\d.]+ch$/);
        expect(group["grid-template-columns"]).toContain("var(--accent-word) + 2px");
        for (const family of Object.keys(FONT_CSS_VALUES).filter((f) => f !== "sans")) {
            expect(declsOf(CSS, `${GROUP}[data-font=${family}]`)["--accent-word"], family).toMatch(/^[\d.]+ch$/);
        }
    });

    it("let a word too long for its column break rather than overflow, with no side padding", () => {
        const option = declsOf(CSS, "#options-component .options-graphic__accent-choices > .options-graphic__accent-option");
        expect(option["overflow-wrap"]).toBeUndefined();
        expect(declsOf(sheet("components/options/options_component.scss"), "#options-component .options-segmented__item")["overflow-wrap"]).toBe("anywhere");
        expect(option.padding).toBe("0.375rem 0");
    });

    it("give « Personnalisée » a whole row, its disc over its name as on the others", () => {
        const custom = declsOf(CSS, "#options-component .options-graphic__accent-choices > .options-graphic__accent-option--custom");
        expect(custom["grid-column"]).toBe("1/-1");
        expect(custom["flex-direction"]).toBeUndefined();
    });
});

describe("the accent picker", () => {
    let host: HTMLElement;
    let app: { destroy(): void } | null = null;
    let store: Map<string, string>;

    /** Owl renders on the next animation frame. */
    const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
    const section = () => host.querySelector<HTMLElement>(".options-graphic__accent")!;
    const group = () => section().querySelector<HTMLElement>(".options-graphic__accent-choices")!;
    const options = () => [...group().querySelectorAll<HTMLButtonElement>("[role=radio]")];
    /** The name of each choice, without the colour written under « Personnalisée ». */
    const names = () => options().map((b) => b.querySelector(".options-graphic__accent-name > span")!.textContent!.trim());
    const checked = () => options().filter((b) => b.getAttribute("aria-checked") === "true").map((b) => b.dataset.accentOption);
    const option = (k: string) => group().querySelector<HTMLButtonElement>(`[data-accent-option="${k}"]`)!;
    const wheelButton = () => section().querySelector<HTMLButtonElement>(".options-graphic__accent-wheel-open")!;
    const sheet = () => document.querySelector<HTMLElement>(".accent-wheel");
    const dialog = () => sheet()!.querySelector<HTMLElement>("[role=dialog]")!;
    const field = (id: string) => document.getElementById(id) as HTMLInputElement;
    const theme = (label: string) =>
        [...host.querySelectorAll<HTMLButtonElement>(".options-graphic__theme-grid [role=radio]")].find((b) => b.textContent!.trim().endsWith(label))!;
    const root = document.documentElement;

    async function open(stored: Record<string, string>) {
        store = new Map(Object.entries(stored));
        const databaseService = {
            getUserGraphicPref: async (k: string) => store.get(k) ?? null,
            setUserGraphicPref: async (k: string, v: string) => void store.set(k, v),
        };
        const c: any = await mount(OptionsGraphicComponent, host, {
            env: { eventBus: new EventBus(), databaseService },
            props: {},
        } as any);
        app = { destroy: () => c.__owl__.app.destroy() };
        await flush();
        host.querySelector<HTMLElement>(".options-fold__header")!.click();
        await flush();
        await flush();
    }

    async function openWheel() {
        wheelButton().click();
        await flush();
    }

    /** The popstate of the sheet's back over its own history entry. */
    async function popWheelEntry() {
        const rest = { ...(window.history.state ?? {}) };
        delete rest.accentWheel;
        window.history.replaceState(rest, "");
        window.dispatchEvent(new PopStateEvent("popstate", { state: rest }));
        await flush();
    }

    async function type(id: string, value: string) {
        const f = field(id);
        f.value = value;
        f.dispatchEvent(new Event("input", { bubbles: true }));
        await flush();
    }

    beforeEach(() => {
        vi.stubGlobal("localStorage", { getItem: (k: string) => (k === "app_lang" ? "fr" : null), setItem: () => {}, removeItem: () => {} });
        vi.spyOn(window.history, "back").mockImplementation(() => {});
        window.history.replaceState({}, "");
        // jsdom draws nothing and has no scrollIntoView, which an opened section calls
        Element.prototype.scrollIntoView = () => {};
        host = document.createElement("div");
        document.body.appendChild(host);
        delete root.dataset.accent;
        root.removeAttribute("style");
    });

    afterEach(() => {
        app?.destroy();
        app = null;
        host.remove();
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    it("shows the seven presets under the themes as a labelled radio group, with no tap", async () => {
        await open({ color_theme: "dark", [ACCENT_PREF]: "pink" });
        const sections = [...host.querySelectorAll(".options-graphic__section")];
        expect(sections.indexOf(section())).toBe(sections.findIndex((s) => s.querySelector(".options-graphic__theme-grid")) + 1);
        const g = group();
        expect(g.getAttribute("role")).toBe("radiogroup");
        expect(g.getAttribute("aria-label")).toBe("Couleur d'accent");
        expect(names()).toEqual(["Celle du thème", "Vert", "Bleu", "Violet", "Rose", "Orange", "Turquoise"]);
        for (const b of options()) {
            expect(b.getAttribute("type")).toBe("button");
            const disc = b.querySelector<HTMLElement>(".options-graphic__swatch")!;
            expect(disc.getAttribute("aria-hidden")).toBe("true");
            expect(disc.getAttribute("style")).toBe(`background-color: var(--accent-swatch-${b.dataset.accentOption})`);
            expect(disc.classList.contains("options-graphic__swatch--own")).toBe(b.dataset.accentOption === "theme");
        }
        expect(checked()).toEqual(["pink"]);
        // Nothing folds: no disclosure button anywhere in the section.
        expect(section().querySelector("[aria-expanded]")).toBeNull();
    });

    it("« Choisir une couleur personnalisée » follows the group, its name written, and opens a dialog", async () => {
        await open({ color_theme: "dark" });
        const b = wheelButton();
        expect(b.tagName).toBe("BUTTON");
        expect(b.getAttribute("type")).toBe("button");
        expect(b.textContent!.trim()).toBe("Choisir une couleur personnalisée");
        expect(b.getAttribute("aria-label")).toBeNull();
        expect(b.getAttribute("aria-haspopup")).toBe("dialog");
        expect(group().compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(sheet()).toBeNull();
    });

    it("an unknown stored accent shows the theme's own checked", async () => {
        await open({ color_theme: "dark", [ACCENT_PREF]: "red" });
        expect(checked()).toEqual(["theme"]);
    });

    it("a choice applies at once, the group staying in view", async () => {
        await open({ color_theme: "dark" });
        option("blue").click();
        await flush();
        expect(root.dataset.accent).toBe("blue");
        expect(store.get(ACCENT_PREF)).toBe("blue");
        expect(checked()).toEqual(["blue"]);
        expect(names()).toHaveLength(7);

        option("theme").click();
        await flush();
        expect(root.hasAttribute("data-accent")).toBe(false);
        expect(store.get(ACCENT_PREF)).toBe("theme");
        expect(checked()).toEqual(["theme"]);
    });

    it("switching theme keeps the accent chosen", async () => {
        await open({ color_theme: "dark" });
        option("violet").click();
        await flush();

        theme("Clair").click();
        await flush();
        expect(root.dataset.theme).toBe("light");
        expect(root.dataset.accent).toBe("violet");
        expect(checked()).toEqual(["violet"]);

        theme("Noir OLED").click();
        await flush();
        expect(root.dataset.theme).toBe("dark-oled");
        expect(root.dataset.accent).toBe("violet");
        expect(store.get(ACCENT_PREF)).toBe("violet");
        expect(store.get("color_theme")).toBe("dark-oled");
    });

    it("the radio group names the font in force, which sizes its columns", async () => {
        await open({ color_theme: "dark", font_family: "opendyslexic" });
        expect(group().dataset.font).toBe("opendyslexic");
        [...host.querySelectorAll<HTMLButtonElement>(".options-graphic__font-grid [role=radio]")]
            .find((b) => b.textContent!.trim() === "Mono")!
            .click();
        await flush();
        expect(group().dataset.font).toBe("mono");
    });

    it("migrates the per-theme map of an earlier build from the theme in force", async () => {
        await open({ color_theme: "light", [LEGACY_ACCENT_BY_THEME_PREF]: JSON.stringify({ light: "green", dark: "pink" }) });
        expect(checked()).toEqual(["green"]);
        expect(store.get(ACCENT_PREF)).toBe("green");
        expect(store.get(LEGACY_ACCENT_BY_THEME_PREF)).toBe("");
    });

    it("a stored custom colour adds « Personnalisée », last, its disc the colour's shade", async () => {
        await open({ color_theme: "light", [ACCENT_PREF]: "teal", [CUSTOM_ACCENT_PREF]: "#7b3fa0" });
        expect(names()).toEqual(["Celle du thème", "Vert", "Bleu", "Violet", "Rose", "Orange", "Turquoise", "Personnalisée"]);
        const custom = option("custom");
        expect(custom.classList.contains("options-graphic__accent-option--custom")).toBe(true);
        expect(custom.querySelector(".options-graphic__swatch")!.getAttribute("style")).toBe("background-color: var(--accent-swatch-custom)");
        // The colour is written in a word too, so its disc is not its only sign.
        expect(custom.textContent!.replace(/\s+/g, " ").trim()).toBe("Personnaliséeviolet");
        expect(custom.querySelector(".options-graphic__accent-hint")!.textContent).toBe("violet");
        expect(option("teal").querySelector(".options-graphic__accent-hint")).toBeNull();
        expect(checked()).toEqual(["teal"]);

        custom.click();
        await flush();
        expect(checked()).toEqual(["custom"]);
        expect(store.get(ACCENT_PREF)).toBe("custom");
        expect(root.dataset.accent).toBe("custom");
        expect(root.style.getPropertyValue("--accent-color")).toBe(customShade("#7b3fa0", "light").accent);

        // A theme switch recomputes the shade for the new theme.
        theme("Nuit").click();
        await flush();
        expect(root.style.getPropertyValue("--accent-color")).toBe(customShade("#7b3fa0", "dark").accent);
        expect(checked()).toEqual(["custom"]);
    });

    it("« custom » stored without a colour shows the theme's own, and no « Personnalisée »", async () => {
        await open({ color_theme: "dark", [ACCENT_PREF]: "custom" });
        expect(checked()).toEqual(["theme"]);
        expect(names()).toHaveLength(7);
    });

    it("the wheel opens as a labelled modal dialog on the colour in force, the focus inside", async () => {
        await open({ color_theme: "dark", [ACCENT_PREF]: "teal", [CUSTOM_ACCENT_PREF]: "#7b3fa0" });
        wheelButton().focus();
        await openWheel();
        const d = dialog();
        expect(d.getAttribute("aria-modal")).toBe("true");
        expect(document.getElementById(d.getAttribute("aria-labelledby")!)!.textContent).toBe("Couleur personnalisée");
        expect(d.contains(document.activeElement)).toBe(true);
        expect(field("accent-wheel-hex").value).toBe("#7b3fa0");
        // The disc is drawn for the eye; the sliders and the field say it in words.
        expect(d.querySelector(".accent-wheel__disc")!.getAttribute("aria-hidden")).toBe("true");
        const hue = field("accent-wheel-hue");
        const sat = field("accent-wheel-sat");
        expect([hue.type, hue.min, hue.max]).toEqual(["range", "0", "359"]);
        expect([sat.type, sat.min, sat.max]).toEqual(["range", "0", "100"]);
        expect(document.querySelector('label[for="accent-wheel-hue"]')!.textContent).toContain("Teinte");
        expect(document.querySelector('label[for="accent-wheel-sat"]')!.textContent).toContain("Saturation");
        expect(document.querySelector('label[for="accent-wheel-hex"]')!.textContent).toBe("Code hexadécimal");
        expect(hue.getAttribute("aria-valuetext")).toBe("277° · violet");
        // Each slider is named by its word alone: the value beside it, hidden
        // from TalkBack, is read once, from aria-valuetext.
        for (const [input, name] of [[hue, "Teinte"], [sat, "Saturation"]] as const) {
            const label = document.getElementById(input.getAttribute("aria-labelledby")!)!;
            expect(label.textContent).toBe(name);
            expect(input.labels![0].querySelector(".accent-wheel__value")!.getAttribute("aria-hidden")).toBe("true");
        }
    });

    it("the sliders pick hue and saturation, read in words", async () => {
        await open({ color_theme: "dark" });
        await openWheel();
        await type("accent-wheel-hue", "210");
        await type("accent-wheel-sat", "60");
        expect(field("accent-wheel-hue").getAttribute("aria-valuetext")).toBe("210° · bleu");
        expect(field("accent-wheel-sat").getAttribute("aria-valuetext")).toBe("60 %");
        expect(field("accent-wheel-hex").value).toBe("#66b3ff");
        // No saturation, no hue: the white of the centre is not called blue.
        await type("accent-wheel-sat", "0");
        expect(field("accent-wheel-hue").getAttribute("aria-valuetext")).toBe("210° · sans teinte");
        await type("accent-wheel-hex", "#808080");
        expect(field("accent-wheel-hue").getAttribute("aria-valuetext")).toBe("0° · sans teinte");
    });

    it("a touch on the wheel picks the hue around and the saturation from the centre", async () => {
        await open({ color_theme: "dark" });
        await openWheel();
        const disc = document.querySelector<HTMLElement>(".accent-wheel__disc")!;
        disc.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 200, right: 200, bottom: 200, x: 0, y: 0, toJSON() {} }) as DOMRect;
        const at = (type: string, x: number, y: number) =>
            disc.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), { pointerId: 1, clientX: x, clientY: y }));
        // Right of the centre, halfway to the rim: hue 90, saturation 50 %.
        at("pointerdown", 150, 100);
        await flush();
        expect(field("accent-wheel-hue").value).toBe("90");
        expect(field("accent-wheel-sat").value).toBe("50");
        // A drag follows the pointer; past the rim, the rim.
        at("pointermove", 100, 400);
        await flush();
        expect(field("accent-wheel-hue").value).toBe("180");
        expect(field("accent-wheel-sat").value).toBe("100");
        at("pointerup", 100, 400);
        at("pointermove", 0, 100);
        await flush();
        expect(field("accent-wheel-hue").value).toBe("180");
    });

    it.each(["cancel", "escape", "back"])("closing by %s changes nothing", async (how) => {
        await open({ color_theme: "dark", [ACCENT_PREF]: "orange" });
        option("orange").click();
        await flush();
        wheelButton().focus();
        await openWheel();
        await type("accent-wheel-hex", "#7b3fa0");
        if (how === "cancel") (document.querySelector(".accent-wheel__cancel") as HTMLElement).click();
        if (how === "escape") document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
        if (how !== "back") expect(window.history.back).toHaveBeenCalledTimes(1);
        await popWheelEntry();
        expect(sheet()).toBeNull();
        expect(store.get(ACCENT_PREF)).toBe("orange");
        expect(store.has(CUSTOM_ACCENT_PREF)).toBe(false);
        expect(root.dataset.accent).toBe("orange");
        expect(root.style.getPropertyValue("--accent-color")).toBe("");
        expect(checked()).toEqual(["orange"]);
        expect(names()).toHaveLength(7);
        expect(document.activeElement).toBe(wheelButton());
    });

    it("« Appliquer » makes the colour typed the accent, « Personnalisée » checked", async () => {
        await open({ color_theme: "light", [ACCENT_PREF]: "orange" });
        await openWheel();
        await type("accent-wheel-hex", "#7B3FA0");
        expect(field("accent-wheel-hex").getAttribute("aria-invalid")).toBe("false");
        (document.querySelector(".accent-wheel__apply") as HTMLElement).click();
        expect(window.history.back).toHaveBeenCalledTimes(1);
        await popWheelEntry();
        expect(sheet()).toBeNull();
        expect(store.get(CUSTOM_ACCENT_PREF)).toBe("#7b3fa0");
        expect(store.get(ACCENT_PREF)).toBe("custom");
        expect(names().at(-1)).toBe("Personnalisée");
        expect(checked()).toEqual(["custom"]);
        expect(root.dataset.accent).toBe("custom");
        expect(root.style.getPropertyValue("--accent-color")).toBe(customShade("#7b3fa0", "light").accent);
    });

    it("an invalid code is announced, keeps the sheet open and changes nothing", async () => {
        await open({ color_theme: "dark", [ACCENT_PREF]: "orange" });
        await openWheel();
        await type("accent-wheel-hex", "#7b3fz0");
        (document.querySelector(".accent-wheel__apply") as HTMLElement).click();
        await flush();
        expect(window.history.back).not.toHaveBeenCalled();
        expect(sheet()).not.toBeNull();
        const hex = field("accent-wheel-hex");
        expect(hex.getAttribute("aria-invalid")).toBe("true");
        const error = document.getElementById(hex.getAttribute("aria-describedby")!)!;
        expect(error.getAttribute("role")).toBe("alert");
        expect(error.textContent).toBe("Six chiffres hexadécimaux, par exemple #2a7ab0");
        expect(document.activeElement).toBe(hex);
        expect(store.get(ACCENT_PREF)).toBe("orange");
    });

    it("the preview draws the theme's shade, and says when it was adjusted", async () => {
        await open({ color_theme: "light" });
        await openWheel();
        const preview = () => document.querySelector<HTMLElement>(".accent-wheel__preview")!;
        // A pale blue is darkened on the light page.
        await type("accent-wheel-hex", "#9cc8ff");
        const shade = customShade("#9cc8ff", "light");
        expect(shade.adjusted).toBe(true);
        expect(preview().getAttribute("style")).toBe(`--preview-accent: ${shade.accent}; --preview-on-accent: ${shade.onAccent}`);
        expect(preview().querySelector(".accent-wheel__note")!.textContent).toBe("Ajustée pour rester lisible sur ce thème.");
        expect([...preview().querySelectorAll(".accent-wheel__pair")].map((p) => p.textContent!.trim())).toEqual(["Choisie", "Sur ce thème"]);
        // A dark blue reads as chosen: no note.
        await type("accent-wheel-hex", "#1d4ed8");
        expect(preview().querySelector(".accent-wheel__adjusted")).toBeNull();
        expect(preview().getAttribute("style")).toContain("--preview-accent: #1d4ed8");
    });
});
