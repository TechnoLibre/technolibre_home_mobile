import { Capacitor, registerPlugin } from "@capacitor/core";
import type { PluginListenerHandle } from "@capacitor/core";
import type { EndCause } from "../services/chat/call/callMachine";

/** An audio route of the call: "earpiece", "speaker", "wired", or "bt:<n>" for a Bluetooth device. */
export interface CallEndpoint {
    id: string;
    kind: "earpiece" | "speaker" | "wired" | "bluetooth";
    /** The Bluetooth device's name ("Bluetooth" when unreadable); "" for the other kinds, labelled by the app. */
    name: string;
}

/** The texts of the call notifications and their actions, in the app's language. */
export interface CallLabels {
    incoming: string;
    ongoing: string;
    answer: string;
    decline: string;
    hangup: string;
    mute: string;
    unmute: string;
    missed: string;
}

/**
 * The account session of a call, handed to native code so that it can send
 * leave_call itself when the app is swiped away during the call. Native
 * code keeps it in memory for that call only: never written, never logged,
 * dropped at the call's end.
 */
export interface CallSession {
    odooUrl: string;
    database: string;
    sessionId: string;
}

/**
 * What native code reports about a call: the user's choice in a
 * notification or the system UI (answer, reject, hangup, mute, hold,
 * unhold, silence), and the audio routes (endpoints: the list; endpoint:
 * the id of the current one). A hangup carries cause "busy" when Telecom
 * refused the call because another one holds the line.
 */
export type CallNativeEvent = {
    callId: string;
    type: "answer" | "reject" | "hangup" | "mute" | "hold" | "unhold" | "endpoints" | "endpoint" | "silence";
    cause?: EndCause;
    muted?: boolean;
    endpoints?: CallEndpoint[];
    endpoint?: string;
};

/**
 * The native side of calls (ErplibreCall): one self-managed Telecom call at
 * a time, its foreground service and notifications. A rejection is an
 * Error whose message starts with "ErplibreCall.<method>:".
 */
export interface CallNative {
    /**
     * Places the outgoing call; ok false when Telecom refuses it or another
     * call holds the line. The call already held under the same id answers
     * ok true and is left as it is, as for a page reloaded mid-call.
     */
    startOutgoing(o: { callId: string; name: string; labels: CallLabels; session: CallSession }): Promise<{ ok: boolean }>;
    /**
     * Rings for an invitation (silent: a notification without ringing);
     * ok false as for startOutgoing. The session serves the call once
     * answered, from the app or from the notification.
     */
    reportIncoming(o: {
        callId: string;
        name: string;
        silent: boolean;
        labels: CallLabels;
        session: CallSession;
    }): Promise<{ ok: boolean }>;
    /** The call's state; micLive says whether the foreground service holds the microphone. */
    setState(o: { callId: string; state: "dialing" | "connecting" | "active" | "held"; micLive: boolean }): Promise<void>;
    setMuted(o: { callId: string; muted: boolean }): Promise<void>;
    /** Asks for the audio route of id endpointId, one of the last endpoints event. */
    requestEndpoint(o: { callId: string; endpointId: string }): Promise<void>;
    /** Ends the call with its cause, removes its notifications and forgets its session. */
    end(o: { callId: string; cause: EndCause }): Promise<void>;
    /** Listens to the call events; the function returned stops listening. */
    onEvent(fn: (e: CallNativeEvent) => void): () => void;
}

/** The plugin as Capacitor registers it: events come through addListener("callEvent"). */
export type CallPluginApi = Omit<CallNative, "onEvent"> & {
    addListener(event: "callEvent", fn: (e: CallNativeEvent) => void): Promise<PluginListenerHandle>;
};

/** The id of the call of a channel of an account, as native code knows it: "<configId>/<channelId>". */
export function callId(configId: string, channelId: number): string {
    return `${configId}/${channelId}`;
}

function failure(method: string, e: unknown): Error {
    const msg = e instanceof Error ? e.message : String(e);
    const err = new Error(`ErplibreCall.${method}: ${msg}`);
    const code = (e as { code?: unknown } | null)?.code;
    if (code !== undefined) (err as Error & { code?: unknown }).code = code;
    return err;
}

async function bridged<T>(method: string, run: () => Promise<T>): Promise<T> {
    try {
        return await run();
    } catch (e: unknown) {
        throw failure(method, e);
    }
}

/**
 * CallNative over a registered plugin; exported for the tests. onEvent's
 * stop function works before the native listener is registered too: no
 * event reaches fn after it, and the listener is removed once it exists.
 */
export function createCallNative(p: CallPluginApi): CallNative {
    const done = async (method: string, run: () => Promise<unknown>): Promise<void> => {
        await bridged(method, run);
    };
    return {
        startOutgoing: (o) => bridged("startOutgoing", () => p.startOutgoing(o)),
        reportIncoming: (o) => bridged("reportIncoming", () => p.reportIncoming(o)),
        setState: (o) => done("setState", () => p.setState(o)),
        setMuted: (o) => done("setMuted", () => p.setMuted(o)),
        requestEndpoint: (o) => done("requestEndpoint", () => p.requestEndpoint(o)),
        end: (o) => done("end", () => p.end(o)),
        onEvent(fn) {
            let stopped = false;
            const handle = p.addListener("callEvent", (e) => {
                if (!stopped) fn(e);
            });
            // A plugin that cannot listen delivers no event; the stop function stays harmless.
            handle.catch(() => undefined);
            return () => {
                if (stopped) return;
                stopped = true;
                handle.then((h) => h.remove()).catch(() => undefined);
            };
        },
    };
}

/** The native calls, or null off a native platform (browser, tests). */
export const callNative: CallNative | null = Capacitor.isNativePlatform()
    ? createCallNative(registerPlugin<CallPluginApi>("ErplibreCall"))
    : null;
