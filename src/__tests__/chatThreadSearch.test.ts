// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the sheet on the real Owl
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));

import { mount } from "@odoo/owl";
import { ChatThreadSearchComponent } from "../components/chat/chat_thread_search_component";
import type { SearchHit, ServerResults } from "../services/chat/chatSearch";

function stubStorage(lang = "fr") {
    const store: Record<string, string> = { app_lang: lang };
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => store[k] ?? null,
        setItem: (k: string, v: string) => { store[k] = v; },
        removeItem: (k: string) => { delete store[k]; },
    });
}

const hit = (messageId: number | null, snippet: string, p: Partial<SearchHit> = {}): SearchHit => ({
    configId: "a", channelId: 5, messageId, clientUuid: messageId === null ? "u1" : null, authorPartnerId: 7,
    date: `2026-10-26 10:00:${String((messageId ?? 59) % 60).padStart(2, "0")}`, snippet, fileName: null, origin: "phone", ...p,
});
const page = (p: Partial<ServerResults>): ServerResults => ({
    hits: [], joinable: [], people: [], count: 0, more: false, oldestId: null, scanned: 0, dropped: 0, offline: false, ...p,
});

describe("ChatThreadSearchComponent", () => {
    let back: ReturnType<typeof vi.spyOn>;

    async function mounted(local: (term: string) => Promise<SearchHit[]>, server: (term: string, before?: number) => Promise<ServerResults>) {
        stubStorage();
        back = vi.spyOn(window.history, "back").mockImplementation(() => {});
        const host = document.createElement("div");
        document.body.appendChild(host);
        const search = { local: vi.fn(local), server: vi.fn(server) };
        const props = {
            search,
            author: (id: number | null) => (id === 7 ? "Alice Roy" : id === 1 ? "Vous" : "Quelqu'un"),
            onOpen: vi.fn(),
            onClose: vi.fn(),
        };
        const component: any = await mount(ChatThreadSearchComponent as any, host, { props, env: {} } as any);
        return { host, props, search, component };
    }

    function type(host: HTMLElement, value: string) {
        const input = host.querySelector<HTMLInputElement>(".chat-thread-search__input")!;
        input.value = value;
        input.dispatchEvent(new Event("input"));
    }

    const rows = (host: HTMLElement) => [...host.querySelectorAll<HTMLElement>(".chat-thread-search__hit")].map((r) => [
        r.querySelector(".chat-thread-search__author")!.textContent,
        r.querySelector(".chat-thread-search__snippet")!.textContent,
        [...r.querySelectorAll("mark")].map((m) => m.textContent),
    ]);

    afterEach(() => {
        back.mockRestore();
        document.body.innerHTML = "";
        window.history.replaceState({}, "");
        vi.unstubAllGlobals();
    });

    it("is a dialog whose field takes the focus; a term searches the phone, then the server, merged once per message", async () => {
        const { host, search, component } = await mounted(
            async () => [hit(60, "Le café est prêt"), hit(null, "café en attente", { authorPartnerId: 1 })],
            async () => page({ hits: [hit(61, "un café ?", { origin: "server", date: "2026-10-26 11:00:00" }), hit(60, "Le café est prêt", { origin: "server" })], count: 2, scanned: 2, oldestId: 60 }),
        );
        const panel = host.querySelector(".chat-thread-search")!;
        expect(panel.getAttribute("role")).toBe("dialog");
        expect(panel.getAttribute("aria-label")).toBe("Rechercher des messages");
        expect(document.activeElement).toBe(host.querySelector(".chat-thread-search__input"));
        // One character is not a term: nothing is asked
        type(host, "c");
        await new Promise((r) => setTimeout(r, 400));
        expect(search.local).not.toHaveBeenCalled();
        type(host, "cafe");
        await vi.waitFor(() => expect(host.querySelector(".chat-thread-search__status")?.textContent).toBe("2 messages trouvés sur le serveur"));
        expect(search.local).toHaveBeenCalledWith("cafe");
        expect(search.server).toHaveBeenCalledWith("cafe", undefined);
        expect(rows(host)).toEqual([
            ["Alice Roy", "un café ?", ["café"]],
            ["Vous", "café en attente", ["café"]],
            ["Alice Roy", "Le café est prêt", ["café"]],
        ]);
        expect(host.querySelector(".chat-thread-search__more")).toBeNull();
        component.__owl__.app.destroy();
    });

    it("« Plus de résultats » asks the page below the oldest id read; offline says the phone's results only", async () => {
        let call = 0;
        const { host, search, component } = await mounted(
            async () => [],
            async () => (++call === 1
                ? page({ hits: [hit(90, "plan A", { origin: "server" })], count: 2, scanned: 1, oldestId: 90 })
                : page({ hits: [hit(80, "plan B", { origin: "server" })], count: 2, scanned: 1, oldestId: 80 })),
        );
        type(host, "plan");
        await vi.waitFor(() => expect(host.querySelector(".chat-thread-search__more")).not.toBeNull());
        host.querySelector<HTMLElement>(".chat-thread-search__more")!.click();
        await vi.waitFor(() => expect(rows(host).map((r) => r[1])).toEqual(["plan A", "plan B"]));
        expect(search.server).toHaveBeenLastCalledWith("plan", 90);
        expect(host.querySelector(".chat-thread-search__more")).toBeNull();
        component.__owl__.app.destroy();

        document.body.innerHTML = "";
        const off = await mounted(async () => [], async () => page({ offline: true, count: null }));
        type(off.host, "plan");
        await vi.waitFor(() => expect(off.host.querySelector(".chat-thread-search__status")?.textContent)
            .toBe("Hors ligne : résultats du téléphone seulement."));
        expect(off.host.querySelector(".chat-thread-search__none")!.textContent).toBe("Aucun résultat.");
        off.component.__owl__.app.destroy();
    });

    it("an answer of an older term is dropped", async () => {
        let release!: (v: SearchHit[]) => void;
        const { host, component } = await mounted(
            (term) => (term === "aa" ? new Promise<SearchHit[]>((r) => { release = r; }) : Promise.resolve([hit(70, "bb ici")])),
            async () => page({}),
        );
        type(host, "aa");
        await vi.waitFor(() => expect(release).toBeDefined());
        type(host, "bb");
        await vi.waitFor(() => expect(rows(host).map((r) => r[1])).toEqual(["bb ici"]));
        release([hit(71, "aa ancien")]);
        await new Promise((r) => setTimeout(r, 20));
        expect(rows(host).map((r) => r[1])).toEqual(["bb ici"]);
        component.__owl__.app.destroy();
    });

    it("a tap opens the hit and closes the sheet over its history entry", async () => {
        const found = hit(60, "Le café est prêt");
        const { host, props, component } = await mounted(async () => [found], async () => page({}));
        type(host, "cafe");
        await vi.waitFor(() => expect(rows(host)).toHaveLength(1));
        host.querySelector<HTMLElement>(".chat-thread-search__hit")!.click();
        expect(props.onOpen).toHaveBeenCalledWith(found);
        expect(back).toHaveBeenCalledTimes(1);
        component.__owl__.app.destroy();
    });
});
