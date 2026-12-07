// @vitest-environment node
// The chat's small controls take a tap on at least 44×44 CSS px. The sheets are
// compiled as the app builds them (mixins resolved), then each control's rules
// are read: either the control itself is at least 44 px each way, or its
// ::after, absolutely placed against it, is.
import { describe, expect, it } from "vitest";
import { compile } from "sass-embedded";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const MIN = 44;
const src = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const sheets = new Map<string, string>();
function css(file: string): string {
    if (!sheets.has(file)) {
        sheets.set(file, compile(resolve(src, "components", "chat", file), { loadPaths: [src] }).css);
    }
    return sheets.get(file)!;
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

// A length in CSS px, 1rem = 16 px; NaN when it is not a plain px or rem length
function px(value: string | undefined): number {
    const m = value?.match(/^(-?[\d.]+)(px|rem)$/);
    if (!m) return NaN;
    return Number(m[1]) * (m[2] === "rem" ? 16 : 1);
}

const side = (d: Record<string, string>, axis: "width" | "height") =>
    Math.max(px(d[`min-${axis}`]) || 0, px(d[axis]) || 0);

function tapArea(file: string, selector: string): { width: number; height: number; how: string } {
    const sheet = css(file);
    const own = decls(sheet, selector);
    const self = { width: side(own, "width"), height: side(own, "height"), how: "itself" };
    if (self.width >= MIN && self.height >= MIN) return self;
    const after = decls(sheet, `${selector}::after`);
    if (own.position === "relative" && after.position === "absolute" && "content" in after) {
        return { width: side(after, "width"), height: side(after, "height"), how: "::after" };
    }
    return self;
}

describe("chat touch targets", () => {
    const targets: [string, string][] = [
        ["chat_list_component.scss", ".chat-list__dismiss"],
        ["chat_list_component.scss", ".chat-list__resume"],
        ["chat_thread_component.scss", ".chat-thread__dismiss"],
        ["chat_new_component.scss", ".chat-new__chip"],
        ["chat_new_component.scss", ".chat-new__tab"],
        ["chat_thread_component.scss", ".chat-thread__send"],
        ["chat_thread_component.scss", ".chat-thread__attach"],
        ["chat_thread_component.scss", ".chat-thread__emoji"],
        ["chat_thread_component.scss", ".chat-thread__mic"],
        ["chat_attachments_component.scss", ".chat-att__play"],
        ["chat_composer_attach_component.scss", ".chat-attach__chip-remove"],
        ["chat_composer_attach_component.scss", ".chat-attach__voice-discard"],
    ];

    it.each(targets)("%s %s takes a tap on 44×44 px at least", (file, selector) => {
        const area = tapArea(file, selector);
        expect(area.width, `${selector} width (${area.how})`).toBeGreaterThanOrEqual(MIN);
        expect(area.height, `${selector} height (${area.how})`).toBeGreaterThanOrEqual(MIN);
    });

    it("a widened tap area is centred on the control, so the control keeps its size and place", () => {
        for (const selector of [".chat-thread__send", ".chat-att__play"]) {
            const file = selector.startsWith(".chat-att__") ? "chat_attachments_component.scss" : "chat_thread_component.scss";
            const after = decls(css(file), `${selector}::after`);
            expect(after.top).toBe("50%");
            expect(after.left).toBe("50%");
            expect(after.transform).toBe("translate(-50%, -50%)");
        }
    });

    it("the composer's widened areas stay inside the gap between its buttons", () => {
        const sheet = css("chat_thread_component.scss");
        const button = px(decls(sheet, ".chat-thread__send").width);
        const gap = px(decls(sheet, ".chat-thread__composer").gap);
        // Each neighbour reaches (44 - size) / 2 into the gap: both together fit in it
        expect(MIN - button).toBeLessThanOrEqual(gap);
    });

    it("the chips list still shows two rows of 44 px chips before it scrolls", () => {
        const sheet = css("chat_composer_attach_component.scss");
        const max = decls(sheet, ".chat-attach__chips")["max-height"];
        // Sass folds 2 × (44 px ✕ + 2 px of border) and leaves the 0.3rem gap to the browser
        expect(max).toBe("calc(92px + 0.3rem)");
        expect(decls(sheet, ".chat-attach__chips").gap).toBe("0.3rem");
    });
});
