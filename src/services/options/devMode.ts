import type { EventBus } from "@odoo/owl";
import { SecureStoragePlugin } from "capacitor-secure-storage-plugin";
import { Events } from "../../constants/events";
import { StorageConstants } from "../../constants/storage";

/**
 * The one state of developer mode, which shows the Options rows marked
 * `debugOnly` and the developer page that lists them.
 *
 * It is on in a build made for development (VITE_DEBUG_DEV=true), whatever
 * is stored. Elsewhere it is DEV_MODE_UNLOCKED_KEY in secure storage, read
 * once and then kept for the session of the app: the Options page reads it
 * on each mount, and a component mounted later finds the answer without
 * waiting for the plugin. Components never read the key themselves.
 */

/** The answer of this session; null until the key is read or the mode changes. */
let session: boolean | null = null;

/** True in a build made for development, read on each call so a test can stub the env. */
export function isDevBuild(): boolean {
	// @ts-ignore
	return import.meta.env.VITE_DEBUG_DEV === "true";
}

/**
 * Whether developer mode is on: always in a development build, otherwise
 * the session's answer, otherwise the stored key, "true" meaning on. A key
 * that is absent, or a plugin that throws, reads as off. The answer is kept
 * for the session.
 */
export async function readDevMode(): Promise<boolean> {
	if (isDevBuild()) return true;
	if (session !== null) return session;
	let on = false;
	try {
		const stored = await SecureStoragePlugin.get({ key: StorageConstants.DEV_MODE_UNLOCKED_KEY });
		on = stored.value === "true";
	} catch {
		on = false;
	}
	// A change made while the key was read wins over what was read.
	if (session === null) session = on;
	return session;
}

/** The answer already known, at once: true in a development build, null before the first read. */
export function knownDevMode(): boolean | null {
	return isDevBuild() ? true : session;
}

/**
 * Turns developer mode on for the session, fires Events.DEV_MODE_UNLOCKED,
 * then stores the key. A refused write leaves the mode on until the app is
 * closed; the next start reads it off.
 */
export async function unlockDevMode(bus: EventBus): Promise<void> {
	session = true;
	bus.trigger(Events.DEV_MODE_UNLOCKED, {});
	try {
		await SecureStoragePlugin.set({ key: StorageConstants.DEV_MODE_UNLOCKED_KEY, value: "true" });
	} catch {
		// Not stored: on for this session only.
	}
}

/** Forgets the session's answer; for tests, which share the module between cases. */
export function resetDevModeSession(): void {
	session = null;
}
