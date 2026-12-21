// @vitest-environment node
// The NFC and QR screens read their secondary and error text through
// --text-secondary and --text-danger, whose fallbacks are chosen for a light
// ground. The sheets are compiled as the app builds them, then read: the four
// screen roots bind both variables to the theme, the light wizard and its
// white cards bind them to the wizard's palette, and every binding reads at
// 4.5:1 or more (WCAG 2.1) on the ground it sits on.
import { describe, expect, it } from "vitest";
import { compile } from "sass-embedded";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const MIN = 4.5;
const src = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function css(...path: string[]): string {
    return compile(resolve(src, ...path), { loadPaths: [src] }).css;
}

// Declarations of every innermost rule whose selector list holds `selector`, outside @media
function decls(sheet: string, selector: string): Record<string, string> {
    const flat = sheet.replace(/@media[^{]*\{(?:[^{}]*\{[^{}]*\})*\s*\}/g, "");
    const out: Record<string, string> = {};
    for (const m of flat.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const selectors = m[1].split(",").map((s) => s.trim());
        if (!selectors.includes(selector)) continue;
        for (const d of m[2].split(";")) {
            const i = d.indexOf(":");
            if (i > 0) out[d.slice(0, i).trim()] = d.slice(i + 1).trim();
        }
    }
    return out;
}

// WCAG 2.1 relative luminance of a #rgb or #rrggbb colour
function luminance(color: string): number {
    const hex = color.trim().replace(/^#/, "");
    if (!/^([0-9a-f]{3}|[0-9a-f]{6})$/i.test(hex)) throw new Error(`not a #rgb or #rrggbb colour: ${color}`);
    const full = hex.length === 3 ? [...hex].map((c) => c + c).join("") : hex;
    const [r, g, b] = [0, 2, 4].map((i) => {
        const c = parseInt(full.slice(i, i + 2), 16) / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

// WCAG 2.1 contrast ratio between two colours, 1 to 21
function ratio(fg: string, bg: string): number {
    const [hi, lo] = [luminance(fg), luminance(bg)].sort((a, b) => b - a);
    return (hi + 0.05) / (lo + 0.05);
}

const THEMES = ["dark", "dark-grey", "light", "light-warm"] as const;
const varsSheet = css("css", "vars.scss");

// Variables of one theme of src/css/vars.scss; the compiler drops the quotes
// of the attribute value, so the rule reads :root[data-theme=dark].
function theme(name: (typeof THEMES)[number]): Record<string, string> {
    const vars = decls(varsSheet, `:root[data-theme=${name}]`);
    if (!vars["--background"]) throw new Error(`theme ${name} not found in vars.scss`);
    return vars;
}

const nfcSheet = css("components", "options", "nfc", "options_nfc_component.scss");
const wizardSheet = css("components", "options", "nfc", "nfc_wizard.scss");
const qrSheet = css("components", "options", "qr", "options_qr_component.scss");

const SCREEN_ROOTS = [
    "#options-nfc-component",
    "#options-nfc-settings-component",
    "#nfc-received-component",
    "#options-qr-component",
];
const PALETTE_ROOTS = [".nfc-wizard", ".nfc-palette", ".nfc-card"];

describe("NFC screens in every theme", () => {
    it("binds secondary and error text to the theme on every NFC and QR screen", () => {
        for (const id of SCREEN_ROOTS) {
            const d = decls(nfcSheet, id);
            expect(d["--text-secondary"], id).toBe("var(--text-greyed-out)");
            expect(d["--text-danger"], id).toBe("var(--status-error-text)");
        }
    });

    it("keeps the light wizard and cards on their palette", () => {
        for (const sel of PALETTE_ROOTS) {
            const d = decls(wizardSheet, sel);
            expect(d["--text-secondary"], sel).toBe("var(--nfc-muted)");
            expect(d["--text-danger"], sel).toBe("var(--nfc-danger)");
        }
    });

    it("reads at 4.5:1 or more in every theme", () => {
        // The dark theme is also the default, the one :root holds before a theme is chosen
        expect(decls(varsSheet, ":root")).toMatchObject(theme("dark"));
        for (const name of THEMES) {
            const t = theme(name);
            expect(ratio(t["--text-greyed-out"], t["--background"]), `${name} greyed-out`).toBeGreaterThanOrEqual(MIN);
            expect(ratio(t["--status-error-text"], t["--background"]), `${name} error`).toBeGreaterThanOrEqual(MIN);
        }
    });

    it("the palette reads at 4.5:1 or more on its card and ground", () => {
        const p = decls(wizardSheet, ".nfc-wizard");
        for (const fg of ["--nfc-muted", "--nfc-danger"]) {
            expect(ratio(p[fg], "#ffffff"), `${fg} on the card`).toBeGreaterThanOrEqual(MIN);
            expect(ratio(p[fg], p["--nfc-ground"]), `${fg} on the ground`).toBeGreaterThanOrEqual(MIN);
        }
    });

    it("the QR screen keeps no second copy of the binding", () => {
        expect(qrSheet).not.toContain("--text-secondary:");
    });
});
