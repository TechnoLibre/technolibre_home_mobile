import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
    NtfyService, NtfySubscription, NTFY_RETRY_DELAYS_MS, NTFY_AUTH_RETRY_MS, NTFY_STALL_MS,
} from "../services/ntfyService";
import { ALLOW_HTTP_KEY } from "../services/odoo/httpPolicy";

/**
 * One fake SSE response per fetch call: push() enqueues ntfy JSON events
 * as `data:` lines, end() closes the stream as a server would, and an
 * abort of the request's signal errors the read like a real fetch.
 */
class FakeStream {
    url: string;
    init: RequestInit;
    private controller!: ReadableStreamDefaultController<Uint8Array>;
    body: ReadableStream<Uint8Array>;
    constructor(url: string, init: RequestInit) {
        this.url = url;
        this.init = init;
        this.body = new ReadableStream<Uint8Array>({ start: (c) => { this.controller = c; } });
        init.signal?.addEventListener("abort", () => {
            try { this.controller.error(new DOMException("aborted", "AbortError")); } catch { /* closed */ }
        });
    }
    push(event: Record<string, unknown>, eventLine?: string): void {
        const head = eventLine ? `event: ${eventLine}\n` : "";
        this.controller.enqueue(new TextEncoder().encode(`${head}data: ${JSON.stringify(event)}\n\n`));
    }
    raw(text: string): void {
        this.controller.enqueue(new TextEncoder().encode(text));
    }
    end(): void {
        this.controller.close();
    }
    get aborted(): boolean {
        return !!this.init.signal?.aborted;
    }
}

let streams: FakeStream[];
let fetchMock: ReturnType<typeof vi.fn>;
/** Statuses the next fetches answer with, in order; 200 (the default) hands out a FakeStream. */
let nextStatus: number[];
let storage: Map<string, string>;

async function flush(n = 30): Promise<void> {
    for (let i = 0; i < n; i++) await Promise.resolve();
}

function sub(configId: string, topic: string, over: Partial<NtfySubscription> = {}): NtfySubscription {
    return { configId, url: "https://ntfy.example.com", topic, ...over };
}

/** The SSE requests, without the no-cors probes of the failure diagnosis. */
function sseCalls(): any[][] {
    return fetchMock.mock.calls.filter((c) => String(c[0]).includes("/sse"));
}

function warned(): string {
    return (console.warn as any).mock.calls.map((c: any[]) => c.join(" ")).join("\n");
}

describe("NtfyService", () => {
    beforeEach(() => {
        vi.useFakeTimers();
        streams = [];
        nextStatus = [];
        fetchMock = vi.fn(async (url: string, init: RequestInit) => {
            const status = nextStatus.shift() ?? 200;
            if (status !== 200) return { ok: false, status, body: null };
            const s = new FakeStream(url, init);
            streams.push(s);
            return { ok: true, status: 200, body: s.body };
        });
        vi.stubGlobal("fetch", fetchMock);
        storage = new Map();
        vi.stubGlobal("localStorage", {
            getItem: (k: string) => storage.get(k) ?? null,
            setItem: (k: string, v: string) => { storage.set(k, v); },
        });
        vi.spyOn(console, "warn").mockImplementation(() => {});
    });
    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    describe("connections", () => {
        it("opens one stream per subscribed app, with or without a token", async () => {
            const svc = new NtfyService();
            svc.setSubscriptions([
                sub("a", "ta"),
                sub("b", "tb", { url: "https://other.example.com/", token: "secret" }),
            ], () => {});
            await flush();
            expect(sseCalls().map((c) => c[0]).sort()).toEqual([
                "https://ntfy.example.com/ta/sse",
                "https://other.example.com/tb/sse",
            ]);
            const withToken = sseCalls().find((c) => c[0].startsWith("https://other"))!;
            expect((withToken[1] as any).headers.Authorization).toBe("Bearer secret");
            const without = sseCalls().find((c) => c[0].startsWith("https://ntfy"))!;
            expect((without[1] as any).headers?.Authorization).toBeUndefined();
            expect(svc.isConnected).toBe(true);
        });

        it("shares one stream for apps on the same server and token, routed by topic", async () => {
            const onMessage = vi.fn();
            const svc = new NtfyService();
            svc.setSubscriptions([sub("a", "t1"), sub("b", "t2"), sub("c", "t1")], onMessage);
            await flush();
            expect(sseCalls()).toHaveLength(1);
            expect(sseCalls()[0][0]).toBe("https://ntfy.example.com/t1,t2/sse");
            streams[0].push({ id: "m1", event: "message", topic: "t1", message: "x" });
            await flush();
            expect(onMessage.mock.calls.map((c) => c[0]).sort()).toEqual(["a", "c"]);
            onMessage.mockClear();
            streams[0].push({ id: "m2", event: "message", topic: "t2", message: "y" });
            await flush();
            expect(onMessage.mock.calls.map((c) => c[0])).toEqual(["b"]);
        });

        it("keeps an unchanged stream open and closes the ones no app needs anymore", async () => {
            const svc = new NtfyService();
            svc.setSubscriptions([sub("a", "t1"), sub("b", "t2", { token: "k" })], () => {});
            await flush();
            expect(streams).toHaveLength(2);
            svc.setSubscriptions([sub("a", "t1")], () => {});
            await flush();
            expect(streams).toHaveLength(2);
            expect(streams.find((s) => s.url.endsWith("/t1/sse"))!.aborted).toBe(false);
            expect(streams.find((s) => s.url.endsWith("/t2/sse"))!.aborted).toBe(true);
        });

        it("routes to the new callback and apps of a later call without reopening", async () => {
            const first = vi.fn();
            const second = vi.fn();
            const svc = new NtfyService();
            svc.setSubscriptions([sub("a", "t")], first);
            await flush();
            svc.setSubscriptions([sub("a", "t"), sub("b", "t")], second);
            await flush();
            expect(streams).toHaveLength(1);
            streams[0].push({ id: "m", event: "message", topic: "t" });
            await flush();
            expect(first).not.toHaveBeenCalled();
            expect(second.mock.calls.map((c) => c[0]).sort()).toEqual(["a", "b"]);
        });

        it("reopens a stream whose topics changed", async () => {
            const svc = new NtfyService();
            svc.setSubscriptions([sub("a", "t1")], () => {});
            await flush();
            svc.setSubscriptions([sub("a", "t1"), sub("b", "t2")], () => {});
            await flush();
            expect(streams[0].aborted).toBe(true);
            expect(streams[1].url).toBe("https://ntfy.example.com/t1,t2/sse");
        });

        it("opens nothing for an http url the app's http policy refuses, and says why once", async () => {
            const svc = new NtfyService();
            svc.setSubscriptions([sub("a", "t", { url: "http://ntfy.lan" })], () => {});
            await flush();
            expect(fetchMock).not.toHaveBeenCalled();
            expect(console.warn).toHaveBeenCalledTimes(1);
            expect(warned()).toMatch(/http policy/);
            await vi.advanceTimersByTimeAsync(NTFY_AUTH_RETRY_MS * 2 + 10);
            expect(fetchMock).not.toHaveBeenCalled();
            expect(console.warn).toHaveBeenCalledTimes(1);
        });

        it("refuses a url with a user name or password, or that does not parse, before any fetch", async () => {
            const svc = new NtfyService();
            const bad = [
                sub("a", "ta", { url: "https://someone:pw_secret@ntfy.example.com" }),
                sub("b", "tb", { url: "not a url" }),
            ];
            svc.setSubscriptions(bad, () => {});
            await flush();
            await vi.advanceTimersByTimeAsync(NTFY_AUTH_RETRY_MS + 10);
            expect(fetchMock).not.toHaveBeenCalled();
            expect(console.warn).toHaveBeenCalledTimes(2);
            expect(warned()).toMatch(/invalid ntfy url/);
            expect(warned()).toContain("https://ntfy.example.com");
            expect(warned()).not.toContain("someone");
            expect(warned()).not.toContain("pw_secret");
            // Logged once: the same urls again say nothing, a fixed one opens
            svc.setSubscriptions(bad, () => {});
            expect(console.warn).toHaveBeenCalledTimes(2);
            svc.setSubscriptions([sub("a", "ta")], () => {});
            await flush();
            expect(sseCalls()[0][0]).toBe("https://ntfy.example.com/ta/sse");
        });

        it("opens an http url once the policy allows http", async () => {
            storage.set(ALLOW_HTTP_KEY, "true");
            const svc = new NtfyService();
            svc.setSubscriptions([sub("a", "t", { url: "http://ntfy.lan" })], () => {});
            await flush();
            expect(sseCalls()[0][0]).toBe("http://ntfy.lan/t/sse");
        });
    });

    describe("events", () => {
        it("wakes on message events only: open, keepalive and poll_request are ignored", async () => {
            const onMessage = vi.fn();
            const svc = new NtfyService();
            svc.setSubscriptions([sub("a", "t")], onMessage);
            await flush();
            const s = streams[0];
            s.push({ id: "o", event: "open", topic: "t" }, "open");
            s.push({ id: "k", event: "keepalive", topic: "t" }, "keepalive");
            s.push({ id: "p", event: "poll_request", topic: "t" }, "poll_request");
            s.raw("data: not-json\n\n");
            s.raw(": comment line\n\n");
            await flush();
            expect(onMessage).not.toHaveBeenCalled();
            s.push({ id: "m", event: "message", topic: "t", title: "T" });
            await flush();
            expect(onMessage).toHaveBeenCalledTimes(1);
            expect(onMessage).toHaveBeenCalledWith("a");
        });

        it("reads events split across chunks and CRLF line ends", async () => {
            const onMessage = vi.fn();
            const svc = new NtfyService();
            svc.setSubscriptions([sub("a", "t")], onMessage);
            await flush();
            const line = `data: ${JSON.stringify({ id: "m", event: "message", topic: "t" })}\r\n\r\n`;
            streams[0].raw(line.slice(0, 12));
            await flush();
            expect(onMessage).not.toHaveBeenCalled();
            streams[0].raw(line.slice(12));
            await flush();
            expect(onMessage).toHaveBeenCalledTimes(1);
        });

        it("a callback that throws does not stop the stream", async () => {
            const onMessage = vi.fn(() => { throw new Error("boom"); });
            const svc = new NtfyService();
            svc.setSubscriptions([sub("a", "t")], onMessage);
            await flush();
            streams[0].push({ id: "m1", event: "message", topic: "t" });
            streams[0].push({ id: "m2", event: "message", topic: "t" });
            await flush();
            expect(onMessage).toHaveBeenCalledTimes(2);
        });

        it("logs a callback's error without its urls nor the topic", async () => {
            const onMessage = vi.fn(() => {
                throw new Error("boom at https://ntfy.example.com/topic_secret_42/sse");
            });
            const svc = new NtfyService();
            svc.setSubscriptions([sub("a", "topic_secret_42")], onMessage);
            await flush();
            streams[0].push({ id: "m1", event: "message", topic: "topic_secret_42" });
            await flush();
            expect(warned()).toContain("message handler failed: Error: boom at [url]");
            expect(warned()).not.toContain("topic_secret_42");
        });
    });

    describe("reconnect", () => {
        it("retries after 1, 2, 5, 15, 30 then 60 s, and resets on an open event", async () => {
            expect(NTFY_RETRY_DELAYS_MS).toEqual([1_000, 2_000, 5_000, 15_000, 30_000, 60_000]);
            const svc = new NtfyService();
            svc.setSubscriptions([sub("a", "t")], () => {});
            await flush();
            for (const delay of [...NTFY_RETRY_DELAYS_MS, 60_000]) {
                const before = sseCalls().length;
                streams[streams.length - 1].end();
                await flush();
                await vi.advanceTimersByTimeAsync(delay - 10);
                expect(sseCalls().length).toBe(before);
                await vi.advanceTimersByTimeAsync(20);
                expect(sseCalls().length).toBe(before + 1);
            }
            // An open event received resets the ladder to its first step
            streams[streams.length - 1].push({ id: "o", event: "open", topic: "t" }, "open");
            await flush();
            const before = sseCalls().length;
            streams[streams.length - 1].end();
            await flush();
            await vi.advanceTimersByTimeAsync(1_010);
            expect(sseCalls().length).toBe(before + 1);
        });

        it("cuts and reopens a stream silent for the stall delay; a keepalive keeps it", async () => {
            expect(NTFY_STALL_MS).toBe(120_000);
            const svc = new NtfyService();
            svc.setSubscriptions([sub("a", "t")], () => {});
            await flush();
            await vi.advanceTimersByTimeAsync(NTFY_STALL_MS - 1_000);
            streams[0].push({ id: "k", event: "keepalive", topic: "t" }, "keepalive");
            await flush();
            await vi.advanceTimersByTimeAsync(NTFY_STALL_MS - 1_000);
            expect(streams[0].aborted).toBe(false);
            expect(sseCalls()).toHaveLength(1);
            await vi.advanceTimersByTimeAsync(1_010);
            expect(streams[0].aborted).toBe(true);
            await vi.advanceTimersByTimeAsync(1_010);
            expect(sseCalls()).toHaveLength(2);
            expect(console.warn).not.toHaveBeenCalled();
        });

        it("reconnects with since=<last message id> to catch up what it missed", async () => {
            const svc = new NtfyService();
            svc.setSubscriptions([sub("a", "t")], () => {});
            await flush();
            streams[0].push({ id: "abc123", event: "message", topic: "t" });
            streams[0].push({ id: "ka", event: "keepalive", topic: "t" }, "keepalive");
            await flush();
            streams[0].end();
            await flush();
            await vi.advanceTimersByTimeAsync(1_010);
            expect(sseCalls()[1][0]).toBe("https://ntfy.example.com/t/sse?since=abc123");
        });

        it("keeps since across a disconnect, for the same stream", async () => {
            const svc = new NtfyService();
            svc.setSubscriptions([sub("a", "t")], () => {});
            await flush();
            streams[0].push({ id: "m9", event: "message", topic: "t" });
            await flush();
            svc.disconnect();
            svc.setSubscriptions([sub("a", "t")], () => {});
            await flush();
            expect(sseCalls()[1][0]).toBe("https://ntfy.example.com/t/sse?since=m9");
        });

        it("retries only every 5 min on 401, 403 or 404, with one warning that never holds the token", async () => {
            for (const status of [401, 403, 404]) {
                fetchMock.mockClear();
                (console.warn as any).mockClear();
                nextStatus = [status, status];
                const svc = new NtfyService();
                svc.setSubscriptions([sub("a", "t", { token: "tk_secret" })], () => {});
                await flush();
                expect(sseCalls()).toHaveLength(1);
                await vi.advanceTimersByTimeAsync(NTFY_AUTH_RETRY_MS - 10);
                expect(sseCalls()).toHaveLength(1);
                await vi.advanceTimersByTimeAsync(20);
                expect(sseCalls()).toHaveLength(2);
                expect(warned()).toContain(String(status));
                expect(warned()).not.toContain("tk_secret");
                expect(console.warn).toHaveBeenCalledTimes(1);
                svc.disconnect();
            }
        });

        it("does not reconnect after disconnect", async () => {
            const svc = new NtfyService();
            svc.setSubscriptions([sub("a", "t")], () => {});
            await flush();
            svc.disconnect();
            await flush();
            await vi.advanceTimersByTimeAsync(120_000);
            expect(sseCalls()).toHaveLength(1);
            expect(svc.isConnected).toBe(false);
        });

        it("does not reconnect a stream removed while it waited for its retry", async () => {
            const svc = new NtfyService();
            svc.setSubscriptions([sub("a", "t")], () => {});
            await flush();
            streams[0].end();
            await flush();
            svc.setSubscriptions([], () => {});
            await vi.advanceTimersByTimeAsync(120_000);
            expect(sseCalls()).toHaveLength(1);
        });

        it("resetBackoff reconnects a waiting stream at once and leaves an open one alone", async () => {
            const svc = new NtfyService();
            svc.setSubscriptions([sub("a", "t1"), sub("b", "t2", { token: "k" })], () => {});
            await flush();
            const open = streams.find((s) => s.url.endsWith("/t2/sse"))!;
            const lastT1 = () => streams.filter((s) => s.url.includes("/t1/")).pop()!;
            // Several failures in a row: the next retry is far away
            for (let i = 0; i < 4; i++) {
                lastT1().end();
                await flush();
                await vi.advanceTimersByTimeAsync(NTFY_RETRY_DELAYS_MS[i] + 10);
            }
            lastT1().end();
            await flush();
            const before = sseCalls().length;
            svc.resetBackoff();
            await flush();
            expect(sseCalls().length).toBe(before + 1);
            expect(open.aborted).toBe(false);
            expect(sseCalls().filter((c) => c[0].includes("/t2/"))).toHaveLength(1);
            // The ladder starts over: the next failure waits 1 s again
            lastT1().end();
            await flush();
            await vi.advanceTimersByTimeAsync(1_010);
            expect(sseCalls().length).toBe(before + 2);
        });
    });

    describe("failure diagnosis", () => {
        it("names a CORS refusal when the server answers a no-cors probe, once per stream", async () => {
            fetchMock.mockImplementation(async (_url: string, init: RequestInit) => {
                if ((init as any)?.mode === "no-cors") return { ok: false, status: 0, type: "opaque" };
                throw new TypeError("Failed to fetch");
            });
            const svc = new NtfyService();
            svc.setSubscriptions([sub("a", "t", { token: "tk_secret" })], () => {});
            await flush();
            await vi.advanceTimersByTimeAsync(1_010);
            await vi.advanceTimersByTimeAsync(2_010);
            expect(sseCalls().length).toBe(3);
            expect(console.warn).toHaveBeenCalledTimes(1);
            expect(warned()).toMatch(/CORS/);
            expect(warned()).toContain("https://ntfy.example.com");
            expect(warned()).not.toContain("tk_secret");
            expect(warned()).not.toContain("/t/");
            const probe = fetchMock.mock.calls.find((c) => (c[1] as any)?.mode === "no-cors")!;
            expect(probe[0]).toBe("https://ntfy.example.com/v1/health");
            expect((probe[1] as any).headers?.Authorization).toBeUndefined();
        });

        it("never logs the url, topic or token a fetch error quotes", async () => {
            const topic = "topic_secret_42";
            const messages = [
                `Failed to fetch https://ntfy.example.com/${topic}/sse?auth=tk_secret`,
                `NetworkError: ${topic} refused`,
                "Bearer tk_secret refused",
            ];
            for (const message of messages) {
                fetchMock.mockImplementation(async () => { throw new TypeError(message); });
                const svc = new NtfyService();
                svc.setSubscriptions([sub("a", topic, { token: "tk_secret" })], () => {});
                await flush();
                svc.disconnect();
            }
            expect(console.warn).toHaveBeenCalledTimes(3);
            expect(warned()).toMatch(/unreachable \(TypeError: Failed to fetch \[url\]\)/);
            expect(warned()).toMatch(/unreachable \(TypeError\)/);
            expect(warned()).not.toContain(topic);
            expect(warned()).not.toContain("tk_secret");
            expect(warned()).toContain("https://ntfy.example.com");
        });

        it("names mixed content for an http stream from an https page the probe cannot reach", async () => {
            storage.set(ALLOW_HTTP_KEY, "true");
            vi.stubGlobal("location", { protocol: "https:" });
            fetchMock.mockImplementation(async () => { throw new TypeError("Failed to fetch"); });
            const svc = new NtfyService();
            svc.setSubscriptions([sub("a", "t", { url: "http://ntfy.lan" })], () => {});
            await flush();
            expect(console.warn).toHaveBeenCalledTimes(1);
            expect(warned()).toMatch(/mixed content/);
        });

        it("names an unreachable server otherwise, and speaks again after a stream that opened", async () => {
            fetchMock.mockImplementation(async () => { throw new TypeError("Failed to fetch"); });
            const svc = new NtfyService();
            svc.setSubscriptions([sub("a", "t")], () => {});
            await flush();
            expect(console.warn).toHaveBeenCalledTimes(1);
            expect(warned()).toMatch(/unreachable/);
            // The server comes back, then fails again: a new outage gets its line
            fetchMock.mockImplementation(async (url: string, init: RequestInit) => {
                const s = new FakeStream(url, init);
                streams.push(s);
                return { ok: true, status: 200, body: s.body };
            });
            await vi.advanceTimersByTimeAsync(1_010);
            streams[0].push({ id: "o", event: "open", topic: "t" }, "open");
            await flush();
            fetchMock.mockImplementation(async () => { throw new TypeError("Failed to fetch"); });
            streams[0].end();
            await flush();
            await vi.advanceTimersByTimeAsync(1_010);
            expect(console.warn).toHaveBeenCalledTimes(2);
        });
    });

    describe("disconnect", () => {
        it("closes every stream and resets isConnected", async () => {
            const svc = new NtfyService();
            svc.setSubscriptions([sub("a", "t1"), sub("b", "t2", { token: "k" })], () => {});
            await flush();
            expect(svc.isConnected).toBe(true);
            svc.disconnect();
            await flush();
            expect(streams.every((s) => s.aborted)).toBe(true);
            expect(svc.isConnected).toBe(false);
        });

        it("is safe to call when never connected", () => {
            const svc = new NtfyService();
            expect(() => svc.disconnect()).not.toThrow();
            expect(svc.isConnected).toBe(false);
        });
    });
});
