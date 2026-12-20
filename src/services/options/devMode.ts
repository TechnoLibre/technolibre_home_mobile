import type { EventBus } from "@odoo/owl";
import { SecureStoragePlugin } from "capacitor-secure-storage-plugin";
import { Events } from "../../constants/events";
import { StorageConstants } from "../../constants/storage";

/**
 * The one state of developer mode, which shows the Options rows marked
 * `debugOnly` and the developer page that lists them.
 *
 * It is on in a build made for development (VITE_DEBUG_DEV=true), whatever
 * is stored, and cannot be turned off there. Elsewhere it is
 * DEV_MODE_UNLOCKED_KEY in secure storage, read once and then kept for the
 * session of the app: the Options page reads it on each mount, and a
 * component mounted later finds the answer without waiting for the plugin.
 * Components never read the key themselves; a change fires
 * Events.DEV_MODE_UNLOCKED or Events.DEV_MODE_LOCKED for those mounted.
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

/** The plugin's rejection for a key it does not hold, worded alike on Android, iOS and the web. */
const MISSING_KEY = "Item with given key does not exist";

/** Whether a rejection of the plugin says the key is not stored; the web build rejects with a bare string. */
function isMissingKey(error: unknown): boolean {
	const message = error instanceof Error ? error.message : String(error);
	return message.includes(MISSING_KEY);
}

/**
 * Turns developer mode off: removes the key, then turns the session off
 * and fires Events.DEV_MODE_LOCKED, and resolves to "off". A development
 * build changes nothing and resolves to "build". A removal refused because
 * the key is not stored counts as done. Any other refusal reads the key
 * again: absent (the plugin's missing-key rejection) or no longer "true",
 * the mode is off all the same; still "true", or unreadable for another
 * reason, the call rejects with the removal's error and the mode stays on,
 * since the next start could read it on again.
 */
export async function lockDevMode(bus: EventBus): Promise<"off" | "build"> {
	if (isDevBuild()) return "build";
	try {
		await SecureStoragePlugin.remove({ key: StorageConstants.DEV_MODE_UNLOCKED_KEY });
	} catch (error) {
		if (!isMissingKey(error)) {
			let stillOn: boolean;
			try {
				const stored = await SecureStoragePlugin.get({ key: StorageConstants.DEV_MODE_UNLOCKED_KEY });
				stillOn = stored.value === "true";
			} catch (readError) {
				stillOn = !isMissingKey(readError);
			}
			if (stillOn) throw error;
		}
	}
	session = false;
	bus.trigger(Events.DEV_MODE_LOCKED, {});
	return "off";
}

/** Forgets the session's answer; for tests, which share the module between cases. */
export function resetDevModeSession(): void {
	session = null;
}
