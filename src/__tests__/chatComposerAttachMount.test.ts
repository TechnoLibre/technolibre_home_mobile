// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the attachments on the real Owl
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));
vi.mock("@capacitor/app", () => ({ App: { addListener: vi.fn() } }));
vi.mock("@capacitor/camera", () => ({ Camera: {} }));
vi.mock("@capacitor/filesystem", () => ({ Filesystem: {}, Directory: { Data: "DATA", External: "EXTERNAL" } }));
vi.mock("capacitor-voice-recorder", () => ({ VoiceRecorder: {} }));

import { mount, reactive } from "@odoo/owl";
import {
    ChatComposerAttachComponent,
    ComposerAttach,
    newComposerAttachState,
    type ComposerAttachDeps,
    type ComposerChip,
} from "../components/chat/chat_composer_attach_component";

function stubStorage(lang = "fr") {
    const store: Record<string, string> = { app_lang: lang };
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => store[k] ?? null,
        setItem: (k: string, v: string) => { store[k] = v; },
        removeItem: (k: string) => { delete store[k]; },
    });
}

function chip(key: string, name: string, mimetype: string, thumb: string | null = null): ComposerChip {
    return {
        key, origin: "camera", seq: 0, thumb,
        file: { localUuid: "u-" + key, path: "chat/q3Zt8Wn1/out/u-" + key + "/" + name, name, mimetype, size: 2_700_000, voice: false },
    };
}

async function mounted(chips: ComposerChip[]) {
    stubStorage();
    const host = document.createElement("div");
    document.body.appendChild(host);
    // The thread's own reactive state, as it hands it to the controller
    const state = reactive(newComposerAttachState());
    state.chips = chips;
    const drop = vi.fn(async () => {});
    const attach = new ComposerAttach(state, { draft: { keep: vi.fn(), drop } } as unknown as ComposerAttachDeps);
    await mount(ChatComposerAttachComponent as any, host, { props: { attach }, env: {} } as any);
    return { host, state, attach, drop };
}

/** Owl renders in the next animation frame. */
const settle = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

describe("ChatComposerAttachComponent mounted", () => {
    afterEach(() => {
        vi.unstubAllGlobals();
        document.body.innerHTML = "";
    });

    it("a photo chip shows its thumbnail as decoration, a file chip its icon, each read as not sent yet", async () => {
        const { host } = await mounted([
            chip("a", "IMG_20261026_101500.jpg", "image/jpeg", "web://a"),
            chip("b", "IMG_20261026_101512.jpg", "image/jpeg"),
            chip("c", "compte-rendu.pdf", "application/pdf"),
        ]);
        const items = [...host.querySelectorAll(".chat-attach__chip")];
        const img = items[0].querySelector("img")!;
        expect(img.getAttribute("src")).toBe("web://a");
        expect(img.getAttribute("alt")).toBe("");
        expect(items[0].querySelector(".chat-attach__chip-icon")).toBeNull();
        expect(items[1].querySelector(".chat-attach__chip-icon")!.textContent).toBe("🖼️");
        expect(items[1].querySelector(".chat-attach__chip-icon")!.getAttribute("aria-hidden")).toBe("true");
        expect(items[2].querySelector(".chat-attach__chip-icon")!.textContent).toBe("📄");
        for (const li of items) expect(li.querySelector(".sr-only")!.textContent).toBe(", pas encore envoyé");
        // The ✕ keeps its own name
        expect(items[2].querySelector(".chat-attach__chip-remove")!.getAttribute("aria-label")).toBe("Retirer compte-rendu.pdf");
    });

    it("says the chips wait for ➤ while nothing is staged or prepared, and draws an address that comes later", async () => {
        const { host, state } = await mounted([chip("a", "IMG_1.jpg", "image/jpeg")]);
        const line = () => host.querySelector(".chat-attach__waiting");
        expect(line()!.textContent).toBe("Pas encore envoyé · touchez ➤ pour envoyer");
        expect(line()!.getAttribute("role")).toBe("status");
        // Above the chips
        expect(line()!.nextElementSibling!.classList.contains("chat-attach__chips")).toBe(true);
        state.staging = 1;
        await settle();
        expect(line()).toBeNull();
        state.staging = 0;
        state.voice = "preparing";
        await settle();
        expect(line()).toBeNull();
        state.voice = "idle";
        await settle();
        expect(line()).not.toBeNull();
        // The address set through the thread's state reaches this component
        state.chips[0].thumb = "web://late";
        await settle();
        expect(host.querySelector(".chat-attach__chip-thumb")!.getAttribute("src")).toBe("web://late");
        state.chips = [];
        await settle();
        expect(line()).toBeNull();
        expect(host.querySelector(".chat-attach__chip-thumb")).toBeNull();
    });
});
