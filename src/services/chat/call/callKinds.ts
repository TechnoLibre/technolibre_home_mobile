/**
 * Which kinds of call the app offers for an account: what the build
 * ships (CALL_BUILD), what the WebView can do and what the server
 * reports. Odoo 18's call protocol is the only one the app speaks, so a
 * server major other than an explicit 18 offers no call.
 */

/** The kinds of call a build, an account or a conversation offers. */
export interface CallKinds {
    voice: boolean;
    video: boolean;
}

/** The kinds of call this build ships; while a kind is false, nothing of it shows. */
export const CALL_BUILD: Readonly<CallKinds> = { voice: false, video: false };

/** The only server major whose call protocol the app speaks. */
const CALL_MAJOR = 18;

/**
 * The kinds offered: each is on when the build ships it, the WebView
 * has RTCPeerConnection, and the server reported major 18 itself
 * (SessionInfo.serverMajor; null, unknown, offers nothing).
 */
export function chatCallKinds(
    env: { peerConnection: boolean; serverMajor: number | null },
    build: Readonly<CallKinds> = CALL_BUILD,
): CallKinds {
    const able = env.peerConnection && env.serverMajor === CALL_MAJOR;
    return { voice: build.voice && able, video: build.video && able };
}
