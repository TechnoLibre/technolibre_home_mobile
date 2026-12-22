/**
 * In-memory fake of CallNative for unit tests. Every call is recorded in
 * `calls` (method and argument, in order); startOutgoing and
 * reportIncoming answer `ok`. `failNext` makes the next call of a method
 * reject the way the bridge does; `emit` plays a native event to the
 * current listeners.
 */
import type { CallNative, CallNativeEvent } from "../plugins/callPlugin";

type Method = Exclude<keyof CallNative, "onEvent">;

export interface FakeCallNative extends CallNative {
    calls: { method: Method; args: unknown }[];
    /** What startOutgoing and reportIncoming answer; true by default. */
    ok: boolean;
    /** The next call of method rejects with "ErplibreCall.<method>: <message>". */
    failNext(method: Method, message?: string): void;
    emit(e: CallNativeEvent): void;
    listenerCount(): number;
    /** Calls of one method, their arguments in order. */
    callsOf(method: Method): unknown[];
}

export function fakeCallNative(): FakeCallNative {
    const failures = new Map<Method, string>();
    const listeners = new Set<(e: CallNativeEvent) => void>();

    const record = async (method: Method, args: unknown): Promise<void> => {
        fake.calls.push({ method, args });
        const msg = failures.get(method);
        if (msg !== undefined) {
            failures.delete(method);
            throw new Error(`ErplibreCall.${method}: ${msg}`);
        }
    };

    const fake: FakeCallNative = {
        calls: [],
        ok: true,
        failNext(method, message = "refused") {
            failures.set(method, message);
        },
        emit(e) {
            for (const fn of [...listeners]) fn(e);
        },
        listenerCount() {
            return listeners.size;
        },
        callsOf(method) {
            return fake.calls.filter((c) => c.method === method).map((c) => c.args);
        },

        async startOutgoing(o) {
            await record("startOutgoing", o);
            return { ok: fake.ok };
        },
        async reportIncoming(o) {
            await record("reportIncoming", o);
            return { ok: fake.ok };
        },
        async setState(o) {
            await record("setState", o);
        },
        async setMuted(o) {
            await record("setMuted", o);
        },
        async requestEndpoint(o) {
            await record("requestEndpoint", o);
        },
        async end(o) {
            await record("end", o);
        },
        onEvent(fn) {
            // A wrapper per subscription, so one function subscribed twice stops once per stop.
            const one = (e: CallNativeEvent): void => fn(e);
            listeners.add(one);
            return () => {
                listeners.delete(one);
            };
        },
    };
    return fake;
}
