// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the card on the real Owl
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));
vi.mock("../utils/openRecordInApp", () => ({ openRecordInApp: vi.fn(async () => {}) }));

import { mount } from "@odoo/owl";
import {
    ChatProfileComponent, openProfileInOdoo, presenceOf, profileSheetOf, type ProfilePerson, type ProfileSheet,
} from "../components/chat/chat_profile_component";
import type { ProfileRead, ProfileView } from "../services/chat/chatProfile";
import { openRecordInApp } from "../utils/openRecordInApp";

function stubStorage(lang = "fr") {
    const store: Record<string, string> = { app_lang: lang };
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => store[k] ?? null,
        setItem: (k: string, v: string) => { store[k] = v; },
        removeItem: (k: string) => { delete store[k]; },
    });
}

const PERSON: ProfilePerson = { configId: "a", partnerId: 8, name: "Alice", self: false };
const details = (p: Partial<NonNullable<ProfileView["details"]>> = {}) => ({
    configId: "a", partnerId: 8, email: "alice@example.com", phone: "+1 555-0100", mobile: "", job: "Comptable",
    readAt: "2026-12-06T10:00:00.000Z", ...p,
});
const view = (p: Partial<ProfileView> = {}): ProfileView => ({ partnerId: 8, name: "Alice Martin", imStatus: "online", details: null, ...p });

/** Lets the card's reads answer and Owl render them. */
const tick = async () => {
    for (let round = 0; round < 3; round++) {
        for (let i = 0; i < 40; i++) await Promise.resolve();
        await new Promise((r) => setTimeout(r, 20));
    }
};

describe("ChatProfileComponent", () => {
    let back: ReturnType<typeof vi.spyOn>;

    async function mounted(opts: {
        cached?: ProfileView | null;
        read?: (() => Promise<ProfileRead>) | null;
        avatar?: string | null;
        person?: ProfilePerson;
        calls?: boolean;
    } = {}) {
        stubStorage();
        back = vi.spyOn(window.history, "back").mockImplementation(() => {});
        const host = document.createElement("div");
        document.body.appendChild(host);
        const read = opts.read === undefined ? async () => ({ profile: view({ details: details() }), offline: false }) : opts.read;
        const sheet: ProfileSheet = {
            cached: vi.fn(async () => (opts.cached === undefined ? view() : opts.cached)),
            read: vi.fn(() => (read ? read() : null)),
            avatar: vi.fn(async () => opts.avatar ?? null),
        };
        const props = {
            person: opts.person ?? PERSON, sheet, calls: opts.calls ?? false,
            onWrite: vi.fn(), onCall: vi.fn(), onOdoo: vi.fn(), onClose: vi.fn(),
        };
        const component = await mount(ChatProfileComponent as any, host, { props, env: {} } as any);
        await tick();
        const app = { destroy: () => (component as any).__owl__.app.destroy() };
        return { host, props, sheet, app };
    }

    afterEach(() => {
        back.mockRestore();
        document.body.innerHTML = "";
        window.history.replaceState({}, "");
        vi.unstubAllGlobals();
    });

    const text = (host: HTMLElement, sel: string) => host.querySelector(sel)?.textContent?.trim() ?? null;

    it("shows the person as the server read them: name, job, presence, email and phone as links", async () => {
        const { host, app } = await mounted();
        const panel = host.querySelector(".chat-profile")!;
        expect(panel.getAttribute("role")).toBe("dialog");
        expect(panel.getAttribute("aria-label")).toBe("Profil de Alice Martin");
        expect(text(host, ".chat-profile__name")).toBe("Alice Martin");
        expect(text(host, ".chat-profile__job")).toBe("Comptable");
        expect(text(host, ".chat-profile__presence")).toBe("En ligne");
        expect(host.querySelector(".chat-profile__dot--online")).not.toBeNull();
        expect([...host.querySelectorAll(".chat-profile__label")].map((e) => e.textContent)).toEqual(["Courriel", "Téléphone"]);
        const links = [...host.querySelectorAll<HTMLAnchorElement>(".chat-profile__link")];
        expect(links.map((a) => [a.textContent, a.getAttribute("href")])).toEqual([
            ["alice@example.com", "mailto:alice@example.com"],
            ["+1 555-0100", "tel:+15550100"],
        ]);
        expect(host.querySelector(".chat-profile__offline")).toBeNull();
        expect(host.querySelector(".chat-profile__none")).toBeNull();
        // Initials on the partner's hue while no avatar is on the phone
        expect(text(host, ".chat-profile__avatar")).toBe("AM");
        app.destroy();
    });

    it("offline, the phone's last read shows and says so; without one, says none was read", async () => {
        const stale = await mounted({ read: async () => ({ profile: view({ details: details() }), offline: true }) });
        expect(text(stale.host, ".chat-profile__offline")).toBe("Hors ligne : les coordonnées lues la dernière fois sur ce téléphone.");
        expect(stale.host.querySelectorAll(".chat-profile__link")).toHaveLength(2);
        stale.app.destroy();
        const unread = await mounted({ read: null });
        expect(text(unread.host, ".chat-profile__offline")).toBe("Hors ligne : aucune coordonnée lue encore sur ce téléphone.");
        expect(text(unread.host, ".chat-profile__name")).toBe("Alice Martin");
        expect(unread.host.querySelector(".chat-profile__lines")).toBeNull();
        unread.app.destroy();
    });

    it("a server that lets the user read no contact detail says so", async () => {
        const { host, app } = await mounted({ read: async () => ({ profile: view({ details: details({ email: "", phone: "" }) }), offline: false }) });
        expect(text(host, ".chat-profile__none")).toBe("Aucun courriel ni téléphone que vous pouvez lire.");
        app.destroy();
    });

    it("a failed read keeps the phone's copy and shows an error", async () => {
        const { host, app } = await mounted({ cached: view({ details: details() }), read: async () => { throw new Error("boom"); } });
        expect(host.querySelector(".chat-profile__error")!.getAttribute("role")).toBe("alert");
        expect(host.querySelectorAll(".chat-profile__link")).toHaveLength(2);
        app.destroy();
    });

    it("the avatar shows once found, and the initials come back when it does not display", async () => {
        const { host, app } = await mounted({ avatar: "http://localhost/_capacitor_file_/a.png" });
        const img = host.querySelector<HTMLImageElement>(".chat-profile__img")!;
        expect(img.getAttribute("src")).toBe("http://localhost/_capacitor_file_/a.png");
        img.dispatchEvent(new Event("error"));
        await tick();
        expect(host.querySelector(".chat-profile__img")).toBeNull();
        app.destroy();
    });

    it("Écrire un message and Ouvrir dans Odoo call the host; Appeler shows only with calls", async () => {
        const off = await mounted();
        expect(off.host.querySelector(".chat-profile__call")).toBeNull();
        expect([...off.host.querySelectorAll(".chat-profile__btn")].map((b) => b.textContent)).toEqual(["Écrire un message", "Ouvrir dans Odoo"]);
        off.host.querySelector<HTMLElement>(".chat-profile__write")!.click();
        off.host.querySelector<HTMLElement>(".chat-profile__odoo")!.click();
        expect(off.props.onWrite).toHaveBeenCalledTimes(1);
        expect(off.props.onOdoo).toHaveBeenCalledTimes(1);
        off.app.destroy();
        const on = await mounted({ calls: true });
        expect(text(on.host, ".chat-profile__call")).toBe("Appeler");
        on.host.querySelector<HTMLElement>(".chat-profile__call")!.click();
        expect(on.props.onCall).toHaveBeenCalledTimes(1);
        on.app.destroy();
    });

    it("the user's own card offers neither a message nor a call", async () => {
        const { host, app } = await mounted({ person: { ...PERSON, self: true }, calls: true });
        expect(host.querySelector(".chat-profile__write")).toBeNull();
        expect(host.querySelector(".chat-profile__call")).toBeNull();
        expect(text(host, ".chat-profile__you")).toBe("(vous)");
        expect(host.querySelector(".chat-profile__odoo")).not.toBeNull();
        app.destroy();
    });

    it("closes over its history entry: Android's back closes it", async () => {
        const { host, props, app } = await mounted();
        expect(window.history.state?.chatProfile).toBe(true);
        host.querySelector<HTMLElement>(".chat-menu__close")!.click();
        expect(back).toHaveBeenCalledTimes(1);
        const rest = { ...(window.history.state ?? {}) };
        delete rest.chatProfile;
        window.history.replaceState(rest, "");
        window.dispatchEvent(new PopStateEvent("popstate", { state: rest }));
        expect(props.onClose).toHaveBeenCalledTimes(1);
        app.destroy();
    });

    it("the fixed card covers the window", async () => {
        stubStorage();
        back = vi.spyOn(window.history, "back").mockImplementation(() => {});
        const host = document.createElement("div");
        document.body.appendChild(host);
        const sheet: ProfileSheet = { cached: async () => null, read: () => null, avatar: async () => null };
        const props = { person: PERSON, sheet, calls: false, fixed: true, onWrite: vi.fn(), onCall: vi.fn(), onOdoo: vi.fn(), onClose: vi.fn() };
        const component = await mount(ChatProfileComponent as any, host, { props, env: {} } as any);
        expect(host.querySelector(".chat-sheet--fixed")).not.toBeNull();
        expect(text(host, ".chat-profile__name")).toBe("Alice");
        (component as any).__owl__.app.destroy();
    });
});

describe("profile helpers", () => {
    it("presenceOf maps Odoo's statuses; a contact without a user has none", () => {
        expect(["online", "leave_online", "away", "leave_away", "offline", "leave_offline", "im_partner", null].map((s) => presenceOf(s)))
            .toEqual(["online", "online", "away", "away", "offline", "offline", null, null]);
    });

    it("profileSheetOf asks the server only with a source", async () => {
        const profiles = {
            cached: vi.fn(async () => null), read: vi.fn(async () => ({ profile: null, offline: false })), avatarUrl: vi.fn(async () => null),
        };
        const src = { configId: "a" } as any;
        const with_ = profileSheetOf(profiles as any, src, PERSON);
        await with_.cached();
        await with_.read();
        await with_.avatar();
        expect(profiles.cached).toHaveBeenCalledWith("a", 8);
        expect(profiles.read).toHaveBeenCalledWith(src, 8);
        expect(profiles.avatarUrl).toHaveBeenCalledWith("a", src, 8);
        expect(profileSheetOf(profiles as any, null, PERSON).read()).toBeNull();
    });

    it("openProfileInOdoo opens the person's contact form logged in, nothing without a source", async () => {
        const src = { configId: "a", label: "Srv", app: { url: "https://odoo.example.com", username: "u", password: "p" } } as any;
        await openProfileInOdoo(src, PERSON);
        expect(openRecordInApp).toHaveBeenCalledWith({
            label: "Alice", appUrl: "https://odoo.example.com", username: "u", password: "p", model: "res.partner", resId: 8,
        });
        await openProfileInOdoo(null, PERSON);
        expect(openRecordInApp).toHaveBeenCalledTimes(1);
    });
});
