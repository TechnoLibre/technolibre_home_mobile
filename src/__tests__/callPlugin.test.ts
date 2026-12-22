import { describe, it, expect, vi } from "vitest";
import type { PluginListenerHandle } from "@capacitor/core";
import { callId, callNative, createCallNative } from "../plugins/callPlugin";
import type { CallLabels, CallNative, CallNativeEvent, CallPluginApi } from "../plugins/callPlugin";
import { fakeCallNative } from "../__mocks__/callNative";

const labels: CallLabels = {
    incoming: "Appel entrant",
    ongoing: "Appel en cours",
    answer: "Répondre",
    decline: "Refuser",
    hangup: "Raccrocher",
    mute: "Couper le micro",
    unmute: "Rétablir le micro",
    missed: "Appel manqué",
};

const session = { odooUrl: "https://odoo.example.com", database: "base", sessionId: "s" };

/** Every bridge method but onEvent: its argument, what the native side answers, and what the bridge returns. */
const CASES: [Exclude<keyof CallNative, "onEvent">, unknown, unknown, unknown][] = [
    ["startOutgoing", { callId: "a/7", name: "Bruno Tremblay", labels, session }, { ok: true }, { ok: true }],
    ["reportIncoming", { callId: "a/7", name: "Bruno Tremblay", silent: true, labels, session }, { ok: false }, { ok: false }],
    ["setState", { callId: "a/7", state: "active", micLive: true }, {}, undefined],
    ["setMuted", { callId: "a/7", muted: true }, {}, undefined],
    ["requestEndpoint", { callId: "a/7", endpointId: "bt:0" }, {}, undefined],
    ["end", { callId: "a/7", cause: "answered_elsewhere" }, {}, undefined],
];

type Listener = (e: CallNativeEvent) => void;

/** A plugin whose addListener resolves when the test says so, and whose handles record their removal. */
function fakePlugin() {
    const listeners = new Set<Listener>();
    const removed: Listener[] = [];
    let release: () => void = () => {};
    const ready = new Promise<void>((r) => { release = r; });
    const plugin = {
        startOutgoing: vi.fn(),
        reportIncoming: vi.fn(),
        setState: vi.fn(),
        setMuted: vi.fn(),
        requestEndpoint: vi.fn(),
        end: vi.fn(),
        addListener: vi.fn(async (event: "callEvent", fn: Listener): Promise<PluginListenerHandle> => {
            expect(event).toBe("callEvent");
            await ready;
            listeners.add(fn);
            return { remove: async () => { listeners.delete(fn); removed.push(fn); } };
        }),
    };
    const emit = (e: CallNativeEvent): void => { for (const fn of listeners) fn(e); };
    return { plugin, listeners, removed, emit, release };
}

const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

describe("callId", () => {
    it("joins the account and the channel", () => {
        expect(callId("x", 7)).toBe("x/7");
        expect(callId("https://odoo.example.com|base|2", 41)).toBe("https://odoo.example.com|base|2/41");
    });
});

describe("callPlugin bridge", () => {
    it("is null off a native platform", () => {
        expect(callNative).toBeNull();
    });

    it("forwards every method's argument and returns the native answer", async () => {
        const { plugin } = fakePlugin();
        const bridge = createCallNative(plugin as CallPluginApi);
        for (const [name, args, answer, bridged] of CASES) {
            plugin[name].mockResolvedValue(answer);
            const call = (bridge[name] as (o: unknown) => Promise<unknown>)(args);
            await expect(call, name).resolves.toEqual(bridged);
            expect(plugin[name], name).toHaveBeenCalledWith(args);
        }
    });

    it("names the method in a rejection and keeps the native code", async () => {
        const { plugin } = fakePlugin();
        plugin.startOutgoing.mockRejectedValue(Object.assign(new Error("no phone account"), { code: "UNAVAILABLE" }));
        const bridge = createCallNative(plugin as CallPluginApi);
        const err = await bridge.startOutgoing({ callId: "a/7", name: "x", labels, session }).catch((e: unknown) => e);
        expect(err).toBeInstanceOf(Error);
        expect((err as Error).message).toBe("ErplibreCall.startOutgoing: no phone account");
        expect((err as Error & { code?: unknown }).code).toBe("UNAVAILABLE");
    });

    it("forwards the events of callEvent to onEvent", async () => {
        const { plugin, emit, release } = fakePlugin();
        const bridge = createCallNative(plugin as CallPluginApi);
        const seen: CallNativeEvent[] = [];
        bridge.onEvent((e) => seen.push(e));
        release();
        await flush();
        const ev: CallNativeEvent = {
            callId: "a/7",
            type: "endpoints",
            endpoints: [{ id: "bt:0", kind: "bluetooth", name: "Casque A" }],
        };
        emit(ev);
        emit({ callId: "a/7", type: "mute", muted: true });
        expect(seen).toEqual([ev, { callId: "a/7", type: "mute", muted: true }]);
    });

    it("unsubscribes: no event after the call, and the native listener goes", async () => {
        const { plugin, listeners, removed, emit, release } = fakePlugin();
        const bridge = createCallNative(plugin as CallPluginApi);
        const seen: CallNativeEvent[] = [];
        const off = bridge.onEvent((e) => seen.push(e));
        release();
        await flush();
        emit({ callId: "a/7", type: "answer" });
        off();
        emit({ callId: "a/7", type: "hangup" });
        await flush();
        expect(seen).toEqual([{ callId: "a/7", type: "answer" }]);
        expect(listeners.size).toBe(0);
        expect(removed).toHaveLength(1);
        off();
        await flush();
        expect(removed).toHaveLength(1);
    });

    it("unsubscribes before the native listener is registered", async () => {
        const { plugin, listeners, removed, emit, release } = fakePlugin();
        const bridge = createCallNative(plugin as CallPluginApi);
        const seen: CallNativeEvent[] = [];
        const off = bridge.onEvent((e) => seen.push(e));
        off();
        release();
        await flush();
        emit({ callId: "a/7", type: "answer" });
        expect(seen).toEqual([]);
        expect(listeners.size).toBe(0);
        expect(removed).toHaveLength(1);
    });

    it("a refused native listener is no unhandled rejection", async () => {
        const { plugin } = fakePlugin();
        plugin.addListener.mockRejectedValue(new Error("no plugin"));
        const bridge = createCallNative(plugin as CallPluginApi);
        const off = bridge.onEvent(() => {});
        await flush();
        off();
        await flush();
    });
});

describe("fakeCallNative", () => {
    it("records the calls, answers ok, and plays events to its listeners", async () => {
        const fake = fakeCallNative();
        const seen: CallNativeEvent[] = [];
        const off = fake.onEvent((e) => seen.push(e));
        await expect(fake.startOutgoing({ callId: "a/7", name: "x", labels, session })).resolves.toEqual({ ok: true });
        fake.ok = false;
        await expect(fake.reportIncoming({ callId: "a/8", name: "y", silent: false, labels, session }))
            .resolves.toEqual({ ok: false });
        await fake.end({ callId: "a/7", cause: "local" });
        expect(fake.calls.map((c) => c.method)).toEqual(["startOutgoing", "reportIncoming", "end"]);
        expect(fake.callsOf("end")).toEqual([{ callId: "a/7", cause: "local" }]);
        fake.emit({ callId: "a/7", type: "hold" });
        expect(fake.listenerCount()).toBe(1);
        off();
        fake.emit({ callId: "a/7", type: "unhold" });
        expect(seen).toEqual([{ callId: "a/7", type: "hold" }]);
        expect(fake.listenerCount()).toBe(0);
    });

    it("rejects the next call of a method the way the bridge does", async () => {
        const fake = fakeCallNative();
        fake.failNext("setState", "gone");
        await expect(fake.setState({ callId: "a/7", state: "held", micLive: false }))
            .rejects.toThrow("ErplibreCall.setState: gone");
        await expect(fake.setState({ callId: "a/7", state: "held", micLive: false })).resolves.toBeUndefined();
        expect(fake.callsOf("setState")).toHaveLength(2);
    });
});
