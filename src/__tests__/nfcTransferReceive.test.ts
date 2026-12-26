// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the screen on the real Owl
vi.mock("@odoo/owl", async () => await import("../testing/realOwl"));
vi.mock("../components/heading/heading_component", async () => {
    const { Component, xml } = await import("@odoo/owl");
    class HeadingComponent extends Component {
        static template = xml`<div class="heading-stub"/>`;
    }
    return { HeadingComponent };
});
// @capacitor/app has no alias in vitest.config.ts: the listeners are kept by event.
const app = vi.hoisted(() => ({ listeners: new Map<string, () => void>(), removed: [] as string[] }));
vi.mock("@capacitor/app", () => ({
    App: {
        addListener: vi.fn(async (event: string, fn: () => void) => {
            app.listeners.set(event, fn);
            return {
                remove: async () => {
                    app.listeners.delete(event);
                    app.removed.push(event);
                },
            };
        }),
    },
}));

import { EventBus, mount } from "@odoo/owl";
import { Capacitor } from "@capacitor/core";
import { __clearPluginMocks, __setPluginMock } from "../__mocks__/@capacitor/core";
import { NfcTransferReceiveComponent } from "../components/nfc_transfer/receive/nfc_transfer_receive_component";
import { routes } from "../js/routes";
import { Events } from "../constants/events";
import { SecureStoragePlugin } from "../__mocks__/capacitor-secure-storage-plugin";
import { DatabaseService } from "../services/databaseService";
import { addNfcTransferHistoryTable } from "../services/migrations/addNfcTransferHistoryTable";
import { TransferHistoryStore } from "../services/nfcTransfer/transferHistory";
import { transferJournal } from "../services/nfcTransfer/transferJournal";
import { translations as fr } from "../i18n/fr";
import { translations as en } from "../i18n/en";
import { formatBytes } from "../utils/formatBytes";
import {
    TRANSFER_FAILURES,
    WIFI_REASONS,
    type TransferEvent,
    type TransferOffer,
    type TransferRoleState,
} from "../plugins/nfcTransferPlugin";

let host: HTMLElement;
let destroy: (() => void) | null;
const getPlatform = Capacitor.getPlatform;

const flush = async () => {
    for (let i = 0; i < 20; i++) await Promise.resolve();
    await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
};

function setPlatform(platform: () => string): void {
    (Capacitor as { getPlatform: () => string }).getPlatform = platform;
}

/** The listener the screen gave addListener("transfer"), and whether it was removed. */
let listener: ((ev: TransferEvent) => void) | null;
let listenerRemoved: boolean;
let calls: Record<string, ReturnType<typeof vi.fn>>;
/** Every KeepAwakePlugin call, in order, and what isEnabled answers. */
let awake: string[];
let enabled: boolean;
let receiveState: TransferRoleState | null;

const OFFER: TransferOffer = {
    sessionId: "aa11", name: "Chanson Exemple.mp3", mime: "audio/mpeg", family: "audio", size: 3_145_728,
    peerName: "Téléphone Exemple", code: "0427", tooLarge: false, wifiOffered: false, suggestedLink: "nfc",
    wifiReason: null,
};

function installPlugin(overrides: Record<string, unknown> = {}): void {
    listener = null;
    listenerRemoved = false;
    calls = {
        startReceive: vi.fn(async () => undefined),
        stopReceive: vi.fn(async () => undefined),
        decide: vi.fn(async () => undefined),
        cancelReceive: vi.fn(async () => undefined),
        replaceReceive: vi.fn(async () => undefined),
        getState: vi.fn(async () => ({ send: null, receive: receiveState })),
    };
    __setPluginMock("NfcTransferPlugin", {
        ...calls,
        addListener: vi.fn(async (_e: string, cb: (ev: TransferEvent) => void) => {
            listener = cb;
            return { remove: async () => { listenerRemoved = true; } };
        }),
        ...overrides,
    });
    __setPluginMock("KeepAwakePlugin", {
        isEnabled: async () => { awake.push("isEnabled"); return { enabled }; },
        setEnabled: async (o: { enabled: boolean }) => { awake.push(`setEnabled(${o.enabled})`); enabled = o.enabled; return o; },
        setBrightness: async (o: { level: number | null }) => { awake.push(`setBrightness(${o.level})`); },
    });
}

async function mountScreen(extraEnv: Record<string, unknown> = {}): Promise<void> {
    const eventBus = (extraEnv.eventBus as EventBus | undefined) ?? new EventBus();
    const c = (await mount(NfcTransferReceiveComponent as never, host, { props: {}, env: { eventBus, ...extraEnv } } as never)) as {
        __owl__: { app: { destroy(): void } };
    };
    destroy = () => c.__owl__.app.destroy();
    await flush();
}

async function fire(ev: TransferEvent): Promise<void> {
    listener!(ev);
    await flush();
}

const root = () => host.querySelector<HTMLElement>("#nfc-transfer-receive-component")!;
const view = () => root().dataset.state;
const el = <T extends HTMLElement = HTMLElement>(id: string) => host.querySelector<T>("#" + id);
/** The screen's text, its layout whitespace collapsed; formatBytes's no-break space kept. */
const text = () => root().textContent!.replace(/[ \t\n\r]+/g, " ");

beforeEach(() => {
    localStorage.clear();
    localStorage.setItem("app_lang", "fr");
    __clearPluginMocks();
    app.listeners.clear();
    app.removed.length = 0;
    awake = [];
    enabled = false;
    receiveState = null;
    setPlatform(() => "android");
    installPlugin();
    host = document.createElement("div");
    document.body.appendChild(host);
    destroy = null;
});

afterEach(() => {
    destroy?.();
    host.remove();
    setPlatform(getPlatform);
    __clearPluginMocks();
});

describe("NFC reception screen", () => {
    it("is the route /nfc_transfer/receive", () => {
        expect(routes.find((r) => r.pathname === "/nfc_transfer/receive")!.component).toBe(NfcTransferReceiveComponent);
    });

    it("starts receiving with the settings' values and waits for a phone", async () => {
        localStorage.setItem("options.nfc.transfer.threshold", "524288");
        localStorage.setItem("options.nfc.transfer.maxReceive", "10485760");
        localStorage.setItem("options.nfc.transfer.verifyDevice", "true");
        localStorage.setItem("options.nfc.transfer.deviceName", "Téléphone Exemple");
        await mountScreen();
        expect(calls.startReceive).toHaveBeenCalledWith({
            maxBytes: 10_485_760, thresholdBytes: 524_288, deviceName: "Téléphone Exemple", verifyDevice: true,
        });
        expect(view()).toBe("waiting");
        expect(text()).toContain(fr["nfc_transfer.receive.approach"]);
    });

    it("keeps the screen on, and gives keep-awake back as it was", async () => {
        await mountScreen();
        expect(awake).toEqual(["isEnabled", "setEnabled(true)"]);
        destroy!();
        destroy = null;
        await flush();
        expect(awake).toEqual(["isEnabled", "setEnabled(true)", "setEnabled(false)"]);
    });

    it("stops receiving, removes its listener and the app listeners when left", async () => {
        await mountScreen();
        destroy!();
        destroy = null;
        await flush();
        expect(calls.stopReceive).toHaveBeenCalledOnce();
        expect(listenerRemoved).toBe(true);
        expect(app.removed).toEqual(expect.arrayContaining(["pause", "resume"]));
    });

    it("says a phone that does not send is not sending", async () => {
        await mountScreen();
        await fire({ type: "waiting", role: "receive", reason: "not_sending" });
        expect(view()).toBe("not_sending");
        expect(text()).toContain(fr["nfc_transfer.receive.not_sending"]);
    });

    it("shows the peer and the code once connected", async () => {
        await mountScreen();
        await fire({ type: "connected", role: "receive", sessionId: "aa11", peerName: "Téléphone Exemple", code: "0427", resumed: false });
        expect(view()).toBe("connected");
        expect(text()).toContain("Connecté à Téléphone Exemple");
        expect(text()).toContain("Code : 0427");
    });

    it("ignores the events of the sending role", async () => {
        await mountScreen();
        await fire({ type: "connected", role: "send", sessionId: "bb22", peerName: "Téléphone Exemple", code: "1111", resumed: false });
        expect(view()).toBe("waiting");
    });

    it("shows the offer: name, type, size, peer, code, link; Accept decides for that session", async () => {
        await mountScreen();
        await fire({ type: "offer", role: "receive", ...OFFER });
        expect(view()).toBe("offer");
        const card = el("nfc-transfer-offer")!;
        expect(card.textContent).toContain("Chanson Exemple.mp3");
        expect(card.textContent).toContain(fr["nfc_transfer.family.audio"]);
        expect(card.textContent).toContain(formatBytes(OFFER.size, "fr"));
        expect(card.textContent).toContain("De : Téléphone Exemple");
        expect(el("nfc-transfer-code")!.textContent).toContain("0427");
        expect(card.textContent).toContain(fr["nfc_transfer.link.nfc"]);
        expect(el("nfc-transfer-code-same")).toBeNull();
        el<HTMLButtonElement>("nfc-transfer-accept")!.click();
        await flush();
        expect(calls.decide).toHaveBeenCalledWith({ sessionId: "aa11", accept: true, link: "nfc", codeSame: false });
        expect(view()).toBe("receiving");
    });

    it("accepts by the suggested link", async () => {
        const request = vi.fn(async () => ({ state: "granted" }));
        installPlugin({ wifiPermission: vi.fn(async () => ({ state: "granted" })), requestWifiPermission: request });
        await mountScreen();
        await fire({ type: "offer", role: "receive", ...OFFER, wifiOffered: true, suggestedLink: "wifi" });
        expect(el("nfc-transfer-offer")!.textContent).toContain(fr["nfc_transfer.link.wifi"]);
        el<HTMLButtonElement>("nfc-transfer-accept")!.click();
        await flush();
        expect(request).not.toHaveBeenCalled();
        expect(calls.decide).toHaveBeenCalledWith({ sessionId: "aa11", accept: true, link: "wifi", codeSame: false });
    });

    it("asks the Wi-Fi Direct permission on Accept, still connected while its dialog ends the contact", async () => {
        let answer: (v: { state: string }) => void = () => undefined;
        const request = vi.fn(() => new Promise<{ state: string }>((resolve) => { answer = resolve; }));
        installPlugin({ wifiPermission: vi.fn(async () => ({ state: "prompt" })), requestWifiPermission: request });
        await mountScreen();
        await fire({ type: "offer", role: "receive", ...OFFER, wifiOffered: true, suggestedLink: "wifi" });
        el<HTMLButtonElement>("nfc-transfer-accept")!.click();
        await flush();
        expect(request).toHaveBeenCalledTimes(1);
        expect(view()).toBe("connected");
        // The dialog pauses the app, which ends the NFC contact.
        await fire({ type: "waiting", role: "receive", reason: "link_lost" });
        expect(view()).toBe("connected");
        expect(calls.decide).not.toHaveBeenCalled();
        answer({ state: "granted" });
        await flush();
        expect(calls.decide).toHaveBeenCalledWith({ sessionId: "aa11", accept: true, link: "wifi", codeSame: false });
        expect(view()).toBe("receiving");
    });

    it("a refused Wi-Fi permission accepts over NFC", async () => {
        installPlugin({
            wifiPermission: vi.fn(async () => ({ state: "denied" })),
            requestWifiPermission: vi.fn(async () => ({ state: "denied" })),
        });
        await mountScreen();
        await fire({ type: "offer", role: "receive", ...OFFER, wifiOffered: true, suggestedLink: "wifi" });
        el<HTMLButtonElement>("nfc-transfer-accept")!.click();
        await flush();
        expect(calls.decide).toHaveBeenCalledWith({ sessionId: "aa11", accept: true, link: "nfc", codeSame: false });
        expect(view()).toBe("receiving");
        expect(text()).toContain(fr["nfc_transfer.keep_together"]);
        // The plugin names the permission in the link event the acceptance brings.
        await fire({ type: "link", role: "receive", link: "nfc", fallback: false, reason: "permission" });
        expect(el("nfc-transfer-wifi-reason")!.textContent).toBe(fr["nfc_transfer.wifi_reason.receive.permission"]);
        expect(text()).toContain(fr["nfc_transfer.keep_together"]);
        expect(view()).toBe("receiving");
    });

    it("a fallback shows the NFC line", async () => {
        await mountScreen();
        await fire({ type: "progress", role: "receive", done: 4_000, total: 100_000, link: "wifi" });
        expect(text()).toContain(fr["nfc_transfer.link.wifi"]);
        await fire({ type: "link", role: "receive", link: "nfc", fallback: true });
        expect(view()).toBe("receiving");
        expect(text()).toContain(fr["nfc_transfer.link.fallback"]);
        expect(text()).toContain(fr["nfc_transfer.keep_together"]);
    });

    it("says Wi-Fi Direct is starting until the link carries the segments", async () => {
        await mountScreen();
        await fire({ type: "progress", role: "receive", done: 0, total: 100_000, link: "wifi" });
        await fire({ type: "waiting", role: "receive", reason: "wifi_starting" });
        expect(view()).toBe("receiving");
        expect(text()).toContain(fr["nfc_transfer.wifi.starting"]);
        await fire({ type: "link", role: "receive", link: "wifi", fallback: false });
        expect(text()).not.toContain(fr["nfc_transfer.wifi.starting"]);
        expect(text()).toContain(fr["nfc_transfer.link.wifi"]);
        expect(text()).not.toContain(fr["nfc_transfer.keep_together"]);
    });

    it("names each reason a file above the threshold goes over NFC, on the offer", async () => {
        await mountScreen();
        for (const [i, reason] of WIFI_REASONS.entries()) {
            await fire({ type: "offer", role: "receive", ...OFFER, sessionId: `s${i}`, wifiReason: reason });
            const card = el("nfc-transfer-offer")!.textContent!;
            expect(el("nfc-transfer-wifi-reason")!.textContent).toBe(fr[`nfc_transfer.wifi_reason.receive.${reason}`]);
            expect(card).not.toContain(fr["nfc_transfer.link.nfc"]);
        }
        // No reason: the NFC line.
        await fire({ type: "offer", role: "receive", ...OFFER, sessionId: "bb22", wifiReason: null });
        expect(el("nfc-transfer-wifi-reason")).toBeNull();
        expect(el("nfc-transfer-offer")!.textContent).toContain(fr["nfc_transfer.link.nfc"]);
    });

    it("names each reason during the transfer, with no question and the NFC line", async () => {
        for (const reason of WIFI_REASONS) {
            installPlugin();
            await mountScreen();
            await fire({ type: "offer", role: "receive", ...OFFER, wifiReason: reason });
            el<HTMLButtonElement>("nfc-transfer-accept")!.click();
            await flush();
            await fire({ type: "link", role: "receive", link: "nfc", fallback: false, reason });
            await fire({ type: "progress", role: "receive", done: 4_000, total: OFFER.size, link: "nfc" });
            expect(view()).toBe("receiving");
            expect(el("nfc-transfer-wifi-reason")!.textContent).toBe(fr[`nfc_transfer.wifi_reason.receive.${reason}`]);
            expect(text()).toContain(fr["nfc_transfer.keep_together"]);
            expect(host.querySelector("[role=status]")!.textContent).toContain(fr[`nfc_transfer.wifi_reason.receive.${reason}`]);
            expect(calls.decide).toHaveBeenCalledTimes(1);
            destroy!();
            destroy = null;
        }
    });

    it("a reason outside the list shows no line", async () => {
        await mountScreen();
        await fire({ type: "progress", role: "receive", done: 4_000, total: OFFER.size, link: "nfc" });
        await fire({ type: "link", role: "receive", link: "nfc", fallback: false, reason: "elsewhere" as never });
        expect(el("nfc-transfer-wifi-reason")).toBeNull();
    });

    it("shows the reason of a live session picked up again", async () => {
        receiveState = {
            sessionId: "aa11", state: "progress", reason: null, done: 4_000, total: OFFER.size, peerName: "Téléphone Exemple",
            code: "0427", wifiReason: "receiver_old", offer: { type: "offer", role: "receive", ...OFFER }, accepted: true,
        };
        await mountScreen();
        expect(view()).toBe("receiving");
        expect(el("nfc-transfer-wifi-reason")!.textContent).toBe(fr["nfc_transfer.wifi_reason.receive.receiver_old"]);
    });

    it("has every reason's text on both sides, in French and in English", () => {
        for (const reason of WIFI_REASONS) {
            for (const side of ["receive", "send"]) {
                const key = `nfc_transfer.wifi_reason.${side}.${reason}`;
                expect(fr[key], key).toBeTruthy();
                expect(en[key], key).toBeTruthy();
                expect(fr[key]).not.toBe(en[key]);
                expect(fr[key]).toContain("plus lentement");
                expect(en[key]).toContain("more slowly");
            }
            expect(fr[`nfc_transfer.wifi_reason.receive.${reason}`]).not.toBe(fr[`nfc_transfer.wifi_reason.send.${reason}`]);
        }
        expect(fr["nfc_transfer.wifi_reason.receive.receiver_old"]).toBe(
            "Ce téléphone (Android 9 ou moins) ne peut pas utiliser le Wi-Fi Direct : le transfert continue en NFC, plus lentement.",
        );
        // A sender offers Wi-Fi Direct only above its own threshold: one that offers none may still be able to use it.
        expect(fr["nfc_transfer.wifi_reason.receive.sender_cannot"]).toBe(
            "L'autre téléphone ne propose pas le Wi-Fi Direct pour cet envoi : le transfert continue en NFC, plus lentement.",
        );
    });

    it("names an unnamed device", async () => {
        await mountScreen();
        await fire({ type: "offer", role: "receive", ...OFFER, family: "image", mime: "image/jpeg", peerName: "" });
        expect(el("nfc-transfer-offer")!.textContent).toContain("De : " + fr["nfc_transfer.no_name"]);
        expect(el("nfc-transfer-offer")!.textContent).toContain(fr["nfc_transfer.family.image"]);
    });

    it("Refuse decides no and waits for another phone", async () => {
        await mountScreen();
        await fire({ type: "offer", role: "receive", ...OFFER });
        el<HTMLButtonElement>("nfc-transfer-refuse")!.click();
        await flush();
        expect(calls.decide).toHaveBeenCalledWith({ sessionId: "aa11", accept: false, link: "nfc" });
        expect(view()).toBe("waiting");
    });

    it("with the device check, keeps Accept disabled until the code is ticked", async () => {
        localStorage.setItem("options.nfc.transfer.verifyDevice", "true");
        await mountScreen();
        await fire({ type: "offer", role: "receive", ...OFFER });
        const accept = el<HTMLButtonElement>("nfc-transfer-accept")!;
        expect(accept.disabled).toBe(true);
        accept.click();
        await flush();
        expect(calls.decide).not.toHaveBeenCalled();
        const same = el<HTMLInputElement>("nfc-transfer-code-same")!;
        expect(same.closest("label")!.textContent).toContain(fr["nfc_transfer.code_same"]);
        same.checked = true;
        same.dispatchEvent(new Event("change", { bubbles: true }));
        await flush();
        expect(el<HTMLButtonElement>("nfc-transfer-accept")!.disabled).toBe(false);
        el<HTMLButtonElement>("nfc-transfer-accept")!.click();
        await flush();
        expect(calls.decide).toHaveBeenCalledWith({ sessionId: "aa11", accept: true, link: "nfc", codeSame: true });
    });

    it("unticks the code for a new offer", async () => {
        localStorage.setItem("options.nfc.transfer.verifyDevice", "true");
        await mountScreen();
        await fire({ type: "offer", role: "receive", ...OFFER });
        const same = el<HTMLInputElement>("nfc-transfer-code-same")!;
        same.checked = true;
        same.dispatchEvent(new Event("change", { bubbles: true }));
        await flush();
        await fire({ type: "offer", role: "receive", ...OFFER, sessionId: "cc33", code: "9999" });
        expect(el<HTMLInputElement>("nfc-transfer-code-same")!.checked).toBe(false);
        expect(el<HTMLButtonElement>("nfc-transfer-accept")!.disabled).toBe(true);
    });

    it("offers only Refuse for a file above the maximum", async () => {
        localStorage.setItem("options.nfc.transfer.maxReceive", "10485760");
        await mountScreen();
        await fire({ type: "offer", role: "receive", ...OFFER, size: 26_214_400, tooLarge: true });
        expect(el("nfc-transfer-accept")).toBeNull();
        expect(el("nfc-transfer-refuse")).not.toBeNull();
        expect(text()).toContain("Trop gros : la limite est " + formatBytes(10_485_760, "fr"));
    });

    it("shows the progress, its rate and the time left", async () => {
        vi.spyOn(Date, "now").mockReturnValue(10_000);
        await mountScreen();
        await fire({ type: "offer", role: "receive", ...OFFER, size: 100_000 });
        el<HTMLButtonElement>("nfc-transfer-accept")!.click();
        await flush();
        vi.mocked(Date.now).mockReturnValue(11_000);
        await fire({ type: "progress", role: "receive", done: 10_000, total: 100_000, link: "nfc" });
        vi.mocked(Date.now).mockReturnValue(12_000);
        await fire({ type: "progress", role: "receive", done: 20_000, total: 100_000, link: "nfc" });
        expect(view()).toBe("receiving");
        const bar = host.querySelector<HTMLElement>("[role='progressbar']")!;
        expect(bar.getAttribute("aria-valuenow")).toBe("20");
        expect(text()).toContain(formatBytes(20_000, "fr") + " / " + formatBytes(100_000, "fr"));
        expect(text()).toContain(formatBytes(10_000, "fr") + "/s");
        expect(text()).toContain("reste 8 s");
        expect(text()).toContain(fr["nfc_transfer.keep_together"]);
        vi.restoreAllMocks();
    });

    it("does not ask to keep the phones together over Wi-Fi Direct", async () => {
        await mountScreen();
        await fire({ type: "progress", role: "receive", done: 10, total: 100, link: "wifi" });
        expect(text()).not.toContain(fr["nfc_transfer.keep_together"]);
    });

    it("Cancel cancels the session shown", async () => {
        await mountScreen();
        await fire({ type: "offer", role: "receive", ...OFFER });
        el<HTMLButtonElement>("nfc-transfer-accept")!.click();
        await flush();
        el<HTMLButtonElement>("nfc-transfer-cancel")!.click();
        await flush();
        expect(calls.cancelReceive).toHaveBeenCalledWith({ sessionId: "aa11" });
        await fire({ type: "cancelled", role: "receive", byPeer: false });
        expect(view()).toBe("cancelled");
        expect(text()).toContain(fr["nfc_transfer.cancelled.self"]);
    });

    it("says the other phone cancelled", async () => {
        await mountScreen();
        await fire({ type: "offer", role: "receive", ...OFFER });
        await fire({ type: "cancelled", role: "receive", byPeer: true });
        expect(text()).toContain(fr["nfc_transfer.cancelled.peer"]);
    });

    it("says the phones parted, and can still cancel", async () => {
        await mountScreen();
        await fire({ type: "offer", role: "receive", ...OFFER });
        el<HTMLButtonElement>("nfc-transfer-accept")!.click();
        await flush();
        await fire({ type: "waiting", role: "receive", reason: "link_lost" });
        expect(view()).toBe("link_lost");
        expect(text()).toContain(fr["nfc_transfer.receive.link_lost"]);
        el<HTMLButtonElement>("nfc-transfer-cancel")!.click();
        await flush();
        expect(calls.cancelReceive).toHaveBeenCalledWith({ sessionId: "aa11" });
    });

    it.each([
        ["audio/mpeg", 1],
        ["image/jpeg", 0],
    ])("a received %s adds the « Reçus » library source %i time(s)", async (mime, times) => {
        const stored: unknown[] = [];
        const mediaLibrary = {
            store: {
                getRoot: vi.fn(async () => null),
                putRoot: vi.fn(async (r: unknown) => { stored.push(r); }),
                rootTracks: vi.fn(async () => [{ fileName: "Chanson Exemple.mp3" }]),
            },
            rescanRoot: vi.fn(async () => ({ roots: 1, albums: 1, failed: [] })),
        };
        await mountScreen({ mediaLibrary });
        await fire({ type: "offer", role: "receive", ...OFFER });
        await fire({ type: "done", role: "receive", name: "Chanson Exemple.mp3", mime, uri: "content://media/1" });
        expect(view()).toBe("done");
        expect(stored).toHaveLength(times);
        await vi.waitFor(() => expect(mediaLibrary.rescanRoot).toHaveBeenCalledTimes(times));
        if (times) expect(mediaLibrary.rescanRoot).toHaveBeenCalledWith("received");
        if (times) expect(stored[0]).toMatchObject({ id: "received", kind: "received", name: fr["media.received_root"] });
    });

    it.each([
        ["image/jpeg", "nfc_transfer.saved_pictures"],
        ["audio/mpeg", "nfc_transfer.saved_music"],
    ])("says where a received %s went", async (mime, where) => {
        await mountScreen();
        await fire({ type: "offer", role: "receive", ...OFFER });
        await fire({ type: "done", role: "receive", name: "Chanson Exemple.mp3", mime, uri: "content://media/1" });
        expect(view()).toBe("done");
        expect(text()).toContain("Chanson Exemple.mp3 reçu.");
        expect(text()).toContain(fr[where]);
        const again = el<HTMLButtonElement>("nfc-transfer-again")!;
        expect(again.textContent!.trim()).toBe(fr["nfc_transfer.receive.again"]);
        again.click();
        await flush();
        expect(view()).toBe("waiting");
    });

    it("opens a received picture in Android's viewer by its content URI", async () => {
        const open = vi.fn(async () => undefined);
        __setPluginMock("NoteFile", { open });
        await mountScreen();
        await fire({ type: "offer", role: "receive", ...OFFER, family: "image", mime: "image/jpeg", name: "Photo Exemple.jpg" });
        await fire({ type: "done", role: "receive", name: "Photo Exemple.jpg", mime: "image/jpeg",
            uri: "content://media/external_primary/images/media/41" });
        const button = el<HTMLButtonElement>("nfc-transfer-open")!;
        expect(button.textContent!.trim()).toBe(fr["nfc_transfer.open"]);
        expect(text()).toContain(fr["nfc_transfer.saved_pictures"]);
        button.click();
        await flush();
        expect(open).toHaveBeenCalledWith({ path: "content://media/external_primary/images/media/41", mimeType: "image/jpeg" });
    });

    it("opens a picture saved on Android 7 to 9 by the URI of the row its save inserted", async () => {
        const open = vi.fn(async () => undefined);
        __setPluginMock("NoteFile", { open });
        await mountScreen();
        await fire({ type: "offer", role: "receive", ...OFFER, family: "image", mime: "image/png", name: "Photo Exemple.png" });
        // Below API 29 the saver names the row by its path, in the collection of the volume « external ».
        await fire({ type: "done", role: "receive", name: "Photo Exemple (2).png", mime: "image/png",
            uri: "content://media/external/images/media/12" });
        expect(text()).toContain("Photo Exemple (2).png reçu.");
        el<HTMLButtonElement>("nfc-transfer-open")!.click();
        await flush();
        expect(open).toHaveBeenCalledWith({ path: "content://media/external/images/media/12", mimeType: "image/png" });
    });

    it("offers no Ouvrir when the save gave no URI", async () => {
        await mountScreen();
        await fire({ type: "done", role: "receive", name: "Chanson Exemple.mp3", mime: "audio/mpeg", uri: null });
        expect(view()).toBe("done");
        expect(el("nfc-transfer-open")).toBeNull();
    });

    it("plays a received song in the app's player once the library lists it", async () => {
        const open = vi.fn(async () => undefined);
        __setPluginMock("NoteFile", { open });
        const track = { albumId: "received:Music/ERPLibre/Reçus", fileName: "Chanson Exemple.mp3", rootId: "received",
            uri: "content://media/external/audio/media/7" };
        const mediaLibraryStore = { rootTracks: vi.fn(async (root: string) => (root === "received" ? [track] : [])) };
        const playAlbum = vi.fn(async () => ({ kind: "playing" }));
        const urls: string[] = [];
        const eventBus = new EventBus();
        eventBus.addEventListener(Events.ROUTER_NAVIGATION, (ev: Event) => urls.push((ev as CustomEvent).detail.url));
        await mountScreen({ eventBus, mediaLibraryStore, mediaPlayer: { playAlbum } });
        await fire({ type: "done", role: "receive", name: "Chanson Exemple.mp3", mime: "audio/mpeg",
            uri: "content://media/external_primary/audio/media/7" });
        el<HTMLButtonElement>("nfc-transfer-open")!.click();
        await flush();
        expect(playAlbum).toHaveBeenCalledWith(track.albumId, { startFile: "Chanson Exemple.mp3" });
        expect(urls).toEqual(["/media/player"]);
        expect(open).not.toHaveBeenCalled();
    });

    it("hands a song the library does not list yet to Android, and says when no app opens it", async () => {
        const open = vi.fn(async () => { throw new Error("no app"); });
        __setPluginMock("NoteFile", { open });
        const playAlbum = vi.fn(async () => ({ kind: "playing" }));
        await mountScreen({ mediaLibraryStore: { rootTracks: vi.fn(async () => []) }, mediaPlayer: { playAlbum } });
        await fire({ type: "done", role: "receive", name: "Chanson Exemple.mp3", mime: "audio/mpeg",
            uri: "content://media/external_primary/audio/media/7" });
        el<HTMLButtonElement>("nfc-transfer-open")!.click();
        await flush();
        expect(playAlbum).not.toHaveBeenCalled();
        expect(open).toHaveBeenCalledWith({ path: "content://media/external_primary/audio/media/7", mimeType: "audio/mpeg" });
        expect(text()).toContain(fr["nfc_transfer.open_failed"]);
        expect(en["nfc_transfer.open_failed"]).toBeTruthy();
        expect(en["nfc_transfer.open"]).toBe("Open");
    });

    it("has a message for every failure, in both languages", () => {
        for (const reason of [...TRANSFER_FAILURES, "unknown"]) {
            expect(fr[`nfc_transfer.failure.${reason}`], `fr ${reason}`).toBeTruthy();
            expect(en[`nfc_transfer.failure.${reason}`], `en ${reason}`).toBeTruthy();
        }
    });

    it.each(["sha_mismatch", "type_mismatch", "not_media", "bad_offer", "expired", "busy", "link"] as const)(
        "shows the message of a failed %s",
        async (reason) => {
            await mountScreen();
            await fire({ type: "failed", role: "receive", reason });
            expect(view()).toBe("failed");
            expect(text()).toContain(fr[`nfc_transfer.failure.${reason}`]);
        },
    );

    it("keeps the transfer going when Wi-Fi Direct fails", async () => {
        await mountScreen();
        await fire({ type: "progress", role: "receive", done: 10, total: 100, link: "wifi" });
        await fire({ type: "failed", role: "receive", reason: "wifi_failed" });
        expect(view()).toBe("receiving");
        expect(text()).toContain(fr["nfc_transfer.failure.wifi_failed"]);
    });

    it("offers to replace or keep the reception when another phone sends", async () => {
        await mountScreen();
        await fire({ type: "offer", role: "receive", ...OFFER });
        el<HTMLButtonElement>("nfc-transfer-accept")!.click();
        await flush();
        await fire({ type: "waiting", role: "receive", reason: "other_sender" });
        expect(view()).toBe("other_sender");
        expect(text()).toContain(fr["nfc_transfer.receive.other_sender"]);
        el<HTMLButtonElement>("nfc-transfer-keep")!.click();
        await flush();
        expect(view()).toBe("link_lost");
        await fire({ type: "waiting", role: "receive", reason: "other_sender" });
        el<HTMLButtonElement>("nfc-transfer-replace")!.click();
        await flush();
        expect(calls.replaceReceive).toHaveBeenCalledWith({ sessionId: "aa11" });
        expect(view()).toBe("waiting");
    });

    it("during a session, a phone that does not send offers to give up", async () => {
        await mountScreen();
        await fire({ type: "offer", role: "receive", ...OFFER });
        el<HTMLButtonElement>("nfc-transfer-accept")!.click();
        await flush();
        await fire({ type: "waiting", role: "receive", reason: "not_sending" });
        expect(view()).toBe("sender_gone");
        expect(text()).toContain(fr["nfc_transfer.receive.sender_gone"]);
        el<HTMLButtonElement>("nfc-transfer-abandon")!.click();
        await flush();
        expect(calls.cancelReceive).toHaveBeenCalledWith({ sessionId: "aa11" });
    });

    it("shows a refused storage and nothing else", async () => {
        installPlugin({ startReceive: vi.fn(async () => Promise.reject({ code: "storage_denied" })) });
        await mountScreen();
        expect(view()).toBe("failed");
        expect(text()).toContain(fr["nfc_transfer.failure.storage_denied"]);
        expect(host.querySelectorAll("button").length).toBe(0);
        await fire({ type: "offer", role: "receive", ...OFFER });
        expect(el("nfc-transfer-offer")).toBeNull();
        expect(view()).toBe("failed");
    });

    it("shows NFC off as a failure", async () => {
        installPlugin({ startReceive: vi.fn(async () => Promise.reject({ code: "nfc_off" })) });
        await mountScreen();
        expect(view()).toBe("failed");
        expect(text()).toContain(fr["nfc_transfer.failure.nfc_off"]);
    });

    it("picks up a live session when it mounts", async () => {
        receiveState = {
            sessionId: "aa11", state: "progress", reason: null, done: 40_000, total: 100_000,
            peerName: "Téléphone Exemple", code: "0427", offer: { type: "offer", role: "receive", ...OFFER, size: 100_000 },
        };
        await mountScreen();
        expect(calls.getState).toHaveBeenCalled();
        expect(view()).toBe("receiving");
        expect(host.querySelector("[role='progressbar']")!.getAttribute("aria-valuenow")).toBe("40");
        el<HTMLButtonElement>("nfc-transfer-cancel")!.click();
        await flush();
        expect(calls.cancelReceive).toHaveBeenCalledWith({ sessionId: "aa11" });
    });

    it("picks up an offer still waiting for an answer", async () => {
        receiveState = {
            sessionId: "aa11", state: "offer", reason: null, done: 0, total: OFFER.size,
            peerName: "Téléphone Exemple", code: "0427", offer: { type: "offer", role: "receive", ...OFFER },
        };
        await mountScreen();
        expect(view()).toBe("offer");
        expect(el("nfc-transfer-offer")!.textContent).toContain("Chanson Exemple.mp3");
    });

    it("picks up a parted session, and one whose sender is gone", async () => {
        receiveState = {
            sessionId: "aa11", state: "waiting", reason: "link_lost", done: 1, total: 10,
            peerName: null, code: null, offer: null,
        };
        await mountScreen();
        expect(view()).toBe("link_lost");
        destroy!();
        host.replaceChildren();
        receiveState = { ...receiveState, reason: "not_sending" };
        await mountScreen();
        expect(view()).toBe("sender_gone");
    });

    it("does not show an ended session of an earlier visit", async () => {
        receiveState = {
            sessionId: "aa11", state: "done", reason: null, done: 10, total: 10,
            peerName: "Téléphone Exemple", code: "0427", offer: null,
        };
        await mountScreen();
        expect(view()).toBe("waiting");
    });

    it("reads the state again when the app comes back", async () => {
        await mountScreen();
        receiveState = {
            sessionId: "aa11", state: "waiting", reason: "link_lost", done: 1, total: 10,
            peerName: null, code: null, offer: null,
        };
        app.listeners.get("resume")!();
        await flush();
        expect(view()).toBe("link_lost");
    });

    it("asks to hold the phones together again when the app comes back to a transfer", async () => {
        await mountScreen();
        await fire({ type: "offer", role: "receive", ...OFFER, size: 100_000 });
        el<HTMLButtonElement>("nfc-transfer-accept")!.click();
        await flush();
        await fire({ type: "progress", role: "receive", done: 10_000, total: 100_000, link: "nfc" });
        await fire({ type: "progress", role: "receive", done: 20_000, total: 100_000, link: "nfc" });
        expect(text()).toContain(fr["nfc_transfer.keep_together"]);
        // The screen went off: the pause ended reader mode, and with it the contact.
        app.listeners.get("pause")!();
        await fire({ type: "waiting", role: "receive", reason: "link_lost" });
        receiveState = {
            sessionId: "aa11", state: "waiting", reason: "link_lost", done: 20_000, total: 100_000,
            peerName: "Téléphone Exemple", code: "0427", offer: { type: "offer", role: "receive", ...OFFER, size: 100_000 },
            accepted: true,
        };
        app.listeners.get("resume")!();
        await flush();
        expect(view()).toBe("link_lost");
        expect(el("nfc-transfer-rejoin")!.textContent).toBe(fr["nfc_transfer.receive.rejoin"]);
        expect(text()).not.toContain(fr["nfc_transfer.receive.link_lost"]);
        expect(root().querySelector("[role='status']")!.textContent).toBe(fr["nfc_transfer.receive.rejoin"]);
        // The partial reception is the same session's: its amount stays.
        expect(text()).toContain(formatBytes(20_000, "fr") + " / " + formatBytes(100_000, "fr"));
        await fire({ type: "connected", role: "receive", sessionId: "aa11", peerName: "Téléphone Exemple", code: "0427", resumed: true });
        expect(view()).toBe("receiving");
        expect(el("nfc-transfer-rejoin")).toBeNull();
        expect(text()).toContain(fr["nfc_transfer.keep_together"]);
    });

    it("asks it as well when it mounts again on a transfer, and shows no rate from before", async () => {
        receiveState = {
            sessionId: "aa11", state: "progress", reason: null, done: 40_000, total: 100_000,
            peerName: "Téléphone Exemple", code: "0427", offer: { type: "offer", role: "receive", ...OFFER, size: 100_000 },
            accepted: true,
        };
        await mountScreen();
        expect(calls.startReceive).toHaveBeenCalledTimes(1);
        expect(view()).toBe("receiving");
        expect(el("nfc-transfer-rejoin")!.textContent).toBe(fr["nfc_transfer.receive.rejoin"]);
        expect(text()).not.toContain(fr["nfc_transfer.keep_together"]);
        expect(host.querySelector("[role='progressbar']")!.getAttribute("aria-valuenow")).toBe("40");
        expect(host.querySelector(".nfc-transfer-receive__rate")).toBeNull();
        await fire({ type: "progress", role: "receive", done: 50_000, total: 100_000, link: "nfc" });
        expect(el("nfc-transfer-rejoin")).toBeNull();
        expect(text()).toContain(fr["nfc_transfer.keep_together"]);
    });

    it("does not ask to touch again a transfer that Wi-Fi Direct carries", async () => {
        await mountScreen();
        await fire({ type: "offer", role: "receive", ...OFFER, size: 100_000 });
        el<HTMLButtonElement>("nfc-transfer-accept")!.click();
        await flush();
        await fire({ type: "progress", role: "receive", done: 10_000, total: 100_000, link: "wifi" });
        app.listeners.get("pause")!();
        receiveState = {
            sessionId: "aa11", state: "progress", reason: null, done: 30_000, total: 100_000,
            peerName: "Téléphone Exemple", code: "0427", offer: { type: "offer", role: "receive", ...OFFER, size: 100_000 },
            accepted: true,
        };
        app.listeners.get("resume")!();
        await flush();
        expect(view()).toBe("receiving");
        expect(el("nfc-transfer-rejoin")).toBeNull();
        expect(text()).not.toContain(fr["nfc_transfer.keep_together"]);
        expect(text()).toContain(fr["nfc_transfer.link.wifi"]);
    });

    it("does not bring a refused offer back when the app comes back", async () => {
        await mountScreen();
        await fire({ type: "offer", role: "receive", ...OFFER });
        el<HTMLButtonElement>("nfc-transfer-refuse")!.click();
        await flush();
        expect(view()).toBe("waiting");
        // A stale snapshot of the refused session: the screen keeps waiting.
        receiveState = {
            sessionId: "aa11", state: "offer", reason: null, done: 0, total: OFFER.size,
            peerName: "Téléphone Exemple", code: "0427", offer: { type: "offer", role: "receive", ...OFFER },
            accepted: false,
        };
        app.listeners.get("resume")!();
        await flush();
        expect(view()).toBe("waiting");
        expect(el("nfc-transfer-accept")).toBeNull();
    });

    it("does not bring a replaced session back when the app comes back", async () => {
        await mountScreen();
        await fire({ type: "offer", role: "receive", ...OFFER });
        await fire({ type: "waiting", role: "receive", reason: "other_sender" });
        el<HTMLButtonElement>("nfc-transfer-replace")!.click();
        await flush();
        expect(calls.replaceReceive).toHaveBeenCalledWith({ sessionId: "aa11" });
        receiveState = {
            sessionId: "aa11", state: "waiting", reason: "other_sender", done: 0, total: OFFER.size,
            peerName: "Téléphone Exemple", code: "0427", offer: { type: "offer", role: "receive", ...OFFER },
            accepted: false,
        };
        app.listeners.get("resume")!();
        await flush();
        expect(view()).toBe("waiting");
    });

    it("takes the decision from the plugin: a parted, unanswered offer is still offered", async () => {
        receiveState = {
            sessionId: "aa11", state: "waiting", reason: "link_lost", done: 0, total: OFFER.size,
            peerName: "Téléphone Exemple", code: "0427", offer: { type: "offer", role: "receive", ...OFFER },
            accepted: false,
        };
        await mountScreen();
        expect(view()).toBe("offer");
        expect(el("nfc-transfer-offer")!.textContent).toContain(fr["nfc_transfer.receive.link_lost"]);
        await fire({ type: "connected", role: "receive", sessionId: "aa11", peerName: "Téléphone Exemple", code: "0427", resumed: true });
        expect(view()).toBe("offer");
        expect(el("nfc-transfer-offer")!.textContent).not.toContain(fr["nfc_transfer.receive.link_lost"]);
        el<HTMLButtonElement>("nfc-transfer-accept")!.click();
        await flush();
        expect(calls.decide).toHaveBeenCalledWith({ sessionId: "aa11", accept: true, link: "nfc", codeSame: false });
    });

    it("picks up an accepted offer whose phones parted as parted", async () => {
        receiveState = {
            sessionId: "aa11", state: "waiting", reason: "link_lost", done: 0, total: OFFER.size,
            peerName: "Téléphone Exemple", code: "0427", offer: { type: "offer", role: "receive", ...OFFER },
            accepted: true,
        };
        await mountScreen();
        expect(view()).toBe("link_lost");
        await fire({ type: "connected", role: "receive", sessionId: "aa11", peerName: "Téléphone Exemple", code: "0427", resumed: true });
        expect(view()).toBe("receiving");
    });

    it("keeps an unanswered offer when the phones part, and its answer still goes", async () => {
        await mountScreen();
        await fire({ type: "offer", role: "receive", ...OFFER });
        await fire({ type: "waiting", role: "receive", reason: "link_lost" });
        expect(view()).toBe("offer");
        expect(el("nfc-transfer-accept")).not.toBeNull();
        expect(el("nfc-transfer-offer")!.textContent).toContain(fr["nfc_transfer.receive.link_lost"]);
        el<HTMLButtonElement>("nfc-transfer-accept")!.click();
        await flush();
        expect(calls.decide).toHaveBeenCalledWith({ sessionId: "aa11", accept: true, link: "nfc", codeSame: false });
        expect(view()).toBe("link_lost");
    });

    it("keeps an unanswered offer when a phone that sends nothing touches, with Give up", async () => {
        await mountScreen();
        await fire({ type: "offer", role: "receive", ...OFFER });
        await fire({ type: "waiting", role: "receive", reason: "not_sending" });
        expect(view()).toBe("offer");
        expect(el("nfc-transfer-accept")).not.toBeNull();
        expect(el("nfc-transfer-offer")!.textContent).toContain(fr["nfc_transfer.receive.sender_gone"]);
        el<HTMLButtonElement>("nfc-transfer-abandon")!.click();
        await flush();
        expect(calls.cancelReceive).toHaveBeenCalledWith({ sessionId: "aa11" });
    });

    it("keeps an unanswered offer after another sender, on Keep", async () => {
        await mountScreen();
        await fire({ type: "offer", role: "receive", ...OFFER });
        await fire({ type: "waiting", role: "receive", reason: "other_sender" });
        expect(view()).toBe("other_sender");
        el<HTMLButtonElement>("nfc-transfer-keep")!.click();
        await flush();
        expect(view()).toBe("offer");
        expect(el("nfc-transfer-accept")).not.toBeNull();
    });

    it("says the other phone checks its code, until data comes", async () => {
        await mountScreen();
        await fire({ type: "offer", role: "receive", ...OFFER });
        el<HTMLButtonElement>("nfc-transfer-accept")!.click();
        await flush();
        await fire({ type: "progress", role: "receive", done: 0, total: OFFER.size, link: "nfc" });
        await fire({ type: "waiting", role: "receive", reason: "peer_code" });
        expect(view()).toBe("receiving");
        expect(text()).toContain(fr["nfc_transfer.receive.peer_code"]);
        await fire({ type: "progress", role: "receive", done: 230, total: OFFER.size, link: "nfc" });
        expect(text()).not.toContain(fr["nfc_transfer.receive.peer_code"]);
    });

    it("tells a screen reader each view in a polite live region, and the code digit by digit", async () => {
        await mountScreen();
        const status = host.querySelector<HTMLElement>("[role='status']")!;
        expect(status.getAttribute("aria-live")).toBe("polite");
        expect(status.textContent).toBe(fr["nfc_transfer.receive.approach"]);
        await fire({ type: "offer", role: "receive", ...OFFER });
        expect(host.querySelector("[role='status']")).toBe(status);
        expect(status.textContent).toContain("Chanson Exemple.mp3");
        expect(status.textContent).toContain("De : Téléphone Exemple");
        // The visual code is hidden from the screen reader, which reads the spaced copy instead.
        const code = el("nfc-transfer-code")!;
        expect(code.querySelector("[aria-hidden='true']")!.textContent).toContain("0427");
        expect(code.querySelector(".sr-only")!.textContent).toBe("Code : 0 4 2 7");
        expect(code.hasAttribute("aria-label")).toBe(false);
        await fire({ type: "done", role: "receive", name: "Chanson Exemple.mp3", mime: "audio/mpeg", uri: null });
        expect(status.textContent).toContain(fr["nfc_transfer.saved_music"]);
        await fire({ type: "failed", role: "receive", reason: "sha_mismatch" });
        expect(status.textContent).toBe(fr["nfc_transfer.failure.sha_mismatch"]);
    });

    it("writes the screen in English", async () => {
        localStorage.setItem("app_lang", "en");
        await mountScreen();
        await fire({ type: "offer", role: "receive", ...OFFER });
        expect(el("nfc-transfer-offer")!.textContent).toContain("From: Téléphone Exemple");
        expect(el<HTMLButtonElement>("nfc-transfer-accept")!.textContent!.trim()).toBe("Accept");
    });

    it("says Android only off Android, and starts nothing", async () => {
        setPlatform(() => "web");
        await mountScreen();
        expect(text()).toContain(fr["nfc_transfer.android_only"]);
        expect(calls.startReceive).not.toHaveBeenCalled();
    });
});

describe("NFC reception in the transfer history", () => {
    let db: DatabaseService;
    let store: TransferHistoryStore;

    beforeEach(async () => {
        SecureStoragePlugin._store.clear();
        db = new DatabaseService();
        await db.initialize();
        await addNfcTransferHistoryTable(db);
        store = new TransferHistoryStore(db);
        transferJournal.reset();
        transferJournal.use(db);
    });

    afterEach(() => {
        transferJournal.use(undefined);
        transferJournal.reset();
    });

    /** ev to the app's journal, then to the screen while it listens, as the plugin gives it to both. */
    async function fireAll(ev: TransferEvent): Promise<void> {
        await transferJournal.handle(ev);
        if (listener && !listenerRemoved) listener(ev);
        await flush();
    }

    const rows = async () => {
        await flush();
        return store.list();
    };

    it("writes one row for a file received, with its link and saved URI", async () => {
        await mountScreen({ databaseService: db });
        await fireAll({ type: "offer", role: "receive", ...OFFER });
        el<HTMLButtonElement>("nfc-transfer-accept")!.click();
        await flush();
        await fireAll({ type: "progress", role: "receive", done: 4_000, total: OFFER.size, link: "wifi" });
        const done: TransferEvent = { type: "done", role: "receive", name: "Chanson Exemple (1).mp3", mime: "audio/mpeg",
            uri: "content://media/external_primary/audio/media/7" };
        await fireAll(done);
        await fireAll(done);
        const written = await rows();
        expect(written).toHaveLength(1);
        expect(written[0]).toMatchObject({
            direction: "received", name: "Chanson Exemple (1).mp3", mime: "audio/mpeg", size: OFFER.size, link: "wifi",
            outcome: "done", reason: null, uri: "content://media/external_primary/audio/media/7", galleryNoteId: null,
        });
    });

    it("writes a refusal, a failure with its reason and a cancel by the other phone", async () => {
        await mountScreen({ databaseService: db });
        await fireAll({ type: "offer", role: "receive", ...OFFER, sessionId: "s1" });
        el<HTMLButtonElement>("nfc-transfer-refuse")!.click();
        await flush();
        await fireAll({ type: "offer", role: "receive", ...OFFER, sessionId: "s2" });
        await fireAll({ type: "failed", role: "receive", reason: "wifi_failed" });
        await fireAll({ type: "failed", role: "receive", reason: "sha_mismatch" });
        await fireAll({ type: "offer", role: "receive", ...OFFER, sessionId: "s3" });
        await fireAll({ type: "cancelled", role: "receive", byPeer: true });
        const written = await rows();
        expect(written.map((r) => [r.outcome, r.reason])).toEqual(
            expect.arrayContaining([["refused", null], ["failed", "sha_mismatch"], ["cancelled", "peer"]]));
        expect(written).toHaveLength(3);
        expect(written.every((r) => r.direction === "received" && r.name === OFFER.name && r.uri === null)).toBe(true);
    });

    it("writes nothing for a failure before any offer", async () => {
        await mountScreen({ databaseService: db });
        await fireAll({ type: "failed", role: "receive", reason: "not_erplibre" });
        expect(await rows()).toEqual([]);
    });

    it("writes the row of a file whose receive ends after the screen was left", async () => {
        await mountScreen({ databaseService: db });
        await fireAll({ type: "offer", role: "receive", ...OFFER });
        el<HTMLButtonElement>("nfc-transfer-accept")!.click();
        await flush();
        await fireAll({ type: "progress", role: "receive", done: 4_000, total: OFFER.size, link: "wifi" });
        destroy!();
        destroy = null;
        await flush();
        // The native session lives on: stopReceive leaves it, and Wi-Fi Direct finishes it.
        expect(calls.stopReceive).toHaveBeenCalled();
        expect(listenerRemoved).toBe(true);
        await fireAll({ type: "done", role: "receive", name: OFFER.name, mime: OFFER.mime,
            uri: "content://media/external_primary/audio/media/7" });
        const written = await rows();
        expect(written).toHaveLength(1);
        expect(written[0]).toMatchObject({ outcome: "done", link: "wifi", size: OFFER.size,
            uri: "content://media/external_primary/audio/media/7" });
    });
});

