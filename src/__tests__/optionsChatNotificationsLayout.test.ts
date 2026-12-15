// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// The suite's Owl stub renders nothing: this file mounts the screen on the real Owl
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));
vi.mock("@capacitor/app", () => ({ App: { addListener: vi.fn(async () => ({ remove: vi.fn(async () => {}) })) } }));

import { mount } from "@odoo/owl";
import { OptionsChatNotificationsComponent } from "../components/options/chat_notifications/options_chat_notifications_component";
import { fakeChatPushNative } from "../__mocks__/chatPushNative";

const A = "https://odoo.exemple.test|alice|demo";
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const scss = (path: string): string => readFileSync(resolve(ROOT, path), "utf8");

/** The declarations of the first rule whose selector is exactly `selector`, "" when absent. */
function rule(css: string, selector: string): string {
    const at = css.indexOf(`${selector} {`);
    if (at < 0) return "";
    return css.slice(css.indexOf("{", at) + 1, css.indexOf("}", at));
}

function stubStorage() {
    const store: Record<string, string> = { app_lang: "fr" };
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => store[k] ?? null,
        setItem: (k: string, v: string) => { store[k] = v; },
        removeItem: (k: string) => { delete store[k]; },
    });
}

async function mounted() {
    stubStorage();
    const native = fakeChatPushNative();
    const row = {
        configId: A, ntfyUrl: "https://ntfy.exemple.test", odooNtfyUrl: null, registeredAt: null, lockScreen: "hidden_locked",
        filter: "all", inboxNotify: true, inboxMentions: false, quietOn: false, quietFrom: 1320, quietTo: 420,
    };
    const chat = {
        push: { native, registrationError: () => null, markOwed: () => false },
        sources: vi.fn().mockResolvedValue([{ configId: A, label: "odoo.exemple.test" }]),
        repo: { pushRows: vi.fn(async () => [row]) },
        features: vi.fn(async () => ({ appPush: true, pushFlags: true })),
    };
    const host = document.createElement("div");
    document.body.appendChild(host);
    const component: any = await mount(OptionsChatNotificationsComponent as any, host, { env: { syncService: { chat } } } as any);
    await component.load();
    host.querySelector<HTMLElement>(".options-fold__header")!.click();
    // Owl renders on the next animation frame
    for (let i = 0; i < 50 && !host.querySelector(".chat-notifications__card"); i++) await new Promise((r) => setTimeout(r, 10));
    return { host, destroy: () => component.__owl__.app.destroy() };
}

afterEach(() => {
    document.body.innerHTML = "";
    vi.unstubAllGlobals();
});

describe("chat notification options at phone width", () => {
    it("every exclusive choice of the screen is a segmented radio, none the chat's scrolling chips", async () => {
        const { host, destroy } = await mounted();
        const groups = [...host.querySelectorAll<HTMLElement>("#options-chat-notifications__body [role=radiogroup]")];
        // the levels, the browser mode, the lock screen and the filter
        expect(groups.map((g) => g.getAttribute("aria-label"))).toEqual([
            "Niveau", "Quand un navigateur est actif sur le serveur", "Sur l'écran verrouillé", "Conversations",
        ]);
        for (const g of groups.slice(1)) {
            expect(g.classList.contains("options-segmented")).toBe(true);
            const items = [...g.querySelectorAll<HTMLElement>("[role=radio]")];
            expect(items.length).toBe(3);
            for (const item of items) expect(item.classList.contains("options-segmented__item")).toBe(true);
        }
        expect([...groups[1].querySelectorAll("[role=radio]")].map((b) => b.textContent)).toContain("Ne pas envoyer au téléphone");
        expect(host.querySelector("#options-chat-notifications__body .chat-new__chips")).toBeNull();
        expect(host.querySelector("#options-chat-notifications__body .chat-new__chip")).toBeNull();
        destroy();
    });

    it("opens on its intro, then the listening state with its dot", async () => {
        const { host, destroy } = await mounted();
        const body = host.querySelector<HTMLElement>("#options-chat-notifications__body")!;
        const [intro, listening] = [...body.children] as HTMLElement[];
        expect(intro.className).toBe("options-fold__intro");
        expect(intro.textContent).toBe("Comment ce téléphone vous prévient quand l'app est fermée.");
        expect(listening.classList.contains("chat-notifications__listening")).toBe(true);
        const dot = listening.querySelector<HTMLElement>(".chat-notifications__dot")!;
        expect(dot.classList.contains("chat-notifications__dot--ok")).toBe(true);
        expect(dot.getAttribute("aria-hidden")).toBe("true");
        expect(listening.querySelector("h4")!.textContent).toBe("État de l'écoute");
        expect(listening.querySelector("[role=status]")).not.toBeNull();
        expect([...listening.querySelectorAll("button")].map((b) => b.textContent)).toContain("Vérifier maintenant");
        destroy();
    });

    it("levels stay a radio list, one full-width button per level with its description", async () => {
        const { host, destroy } = await mounted();
        const levels = host.querySelector<HTMLElement>(".chat-notifications__levels[role=radiogroup]")!;
        const items = [...levels.querySelectorAll<HTMLElement>("[role=radio]")];
        expect(items.length).toBeGreaterThanOrEqual(3);
        for (const item of items) {
            expect(item.classList.contains("chat-notifications__level")).toBe(true);
            expect(item.querySelector(".chat-notifications__level-desc")).not.toBeNull();
        }
        destroy();
    });

    it("battery saving shows its two thresholds side by side", async () => {
        const { host, destroy } = await mounted();
        const pair = host.querySelector<HTMLElement>("#options-chat-notifications__body .options-pair")!;
        expect(pair.querySelectorAll("select")).toHaveLength(2);
        expect(pair.querySelectorAll("label")).toHaveLength(2);
        destroy();
    });

    it("« Appliquer aussi aux comptes sans ntfy » follows the account cards", async () => {
        const { host, destroy } = await mounted();
        const body = host.querySelector<HTMLElement>("#options-chat-notifications__body")!;
        const cards = [...body.querySelectorAll<HTMLElement>(".chat-notifications__card")];
        const apply = [...body.querySelectorAll<HTMLElement>("label.options-check")]
            .find((l) => l.textContent!.trim() === "Appliquer aussi aux comptes sans ntfy")!;
        expect(apply).toBeDefined();
        expect(apply.querySelector("input")!.id).toBe("chat-notifications__apply-others");
        expect(cards.at(-1)!.compareDocumentPosition(apply) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(cards.at(-1)!.contains(apply)).toBe(false);
        destroy();
    });

    it("each card keeps its « ntfy : … » line, Scanner / Coller side by side and Retirer as danger", async () => {
        const { host, destroy } = await mounted();
        const card = host.querySelector<HTMLElement>(".chat-notifications__card")!;
        expect(card.tagName).toBe("SECTION");
        const [heading, ntfy] = [...card.children] as HTMLElement[];
        expect(heading.tagName).toBe("H4");
        expect(heading.textContent).toBe("odoo.exemple.test");
        expect(ntfy.textContent).toBe("ntfy : https://ntfy.exemple.test");
        const actions = card.querySelector<HTMLElement>(".chat-notifications__actions")!;
        expect([...actions.children].map((b) => b.textContent)).toEqual(["Scanner le code QR", "Coller le lien"]);
        const remove = card.querySelector<HTMLElement>("button.options-danger")!;
        expect(remove.textContent).toBe("Retirer ntfy");
        expect(actions.contains(remove)).toBe(false);
        destroy();
    });

    it("the actions sit on two equal columns, and the buttons wrap their labels", () => {
        const css = scss("components/options/chat_notifications/options_chat_notifications_component.scss");
        expect(rule(css, ".chat-notifications__actions")).toMatch(/grid-template-columns:\s*repeat\(2, minmax\(0, 1fr\)\)/);
        const button = rule(scss("components/options/options_component.scss"), "#options-component .options-button");
        expect(button).toMatch(/white-space:\s*normal/);
        expect(button).toMatch(/min-height:\s*3rem/);
        expect(button).not.toMatch(/nowrap|text-overflow/);
        // the levels, already one per line, keep their full-width buttons with a wrapping description
        const level = rule(css, ".chat-notifications__level");
        expect(level).toMatch(/flex-direction:\s*column/);
        expect(level).not.toMatch(/nowrap|overflow/);
    });

    it("the dot takes the page's colours, one per tone", () => {
        const css = scss("components/options/chat_notifications/options_chat_notifications_component.scss");
        expect(rule(css, ".chat-notifications__dot--ok")).toMatch(/background-color:\s*var\(--options-icon\)/);
        expect(rule(css, ".chat-notifications__dot--warn")).toMatch(/background-color:\s*var\(--options-warn\)/);
        expect(rule(css, ".chat-notifications__dot--off")).toMatch(/background-color:\s*var\(--options-muted\)/);
    });
});

describe("chat notification options: the setup link field", () => {
    it("is never corrected by the keyboard: url type, autocorrect, capitals and spelling off", () => {
        const source = scss("components/options/chat_notifications/options_chat_notifications_component.ts");
        const block = source.slice(source.indexOf('class="chat-notifications__paste"'));
        const field = block.slice(block.indexOf("<input"), block.indexOf("/>") + 2);
        expect(field).toContain('type="url"');
        expect(field).toContain('autocorrect="off"');
        expect(field).toContain('autocapitalize="off"');
        expect(field).toContain('spellcheck="false"');
    });
});
