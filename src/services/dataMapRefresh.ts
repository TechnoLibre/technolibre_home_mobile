import { App } from "@capacitor/app";
import type { EventBus } from "@odoo/owl";

import { Events } from "../constants/events";
import { networkService } from "./networkService";

/**
 * The eventBus events after which the local tables may hold something new:
 * the end of a sync (NotificationService), a reload of the notes, a note
 * pulled from Odoo.
 */
export const DATA_MAP_EVENTS: readonly string[] = [Events.OPTIONS_STATUS_CHANGED, Events.RELOAD_NOTES, Events.NOTE_PULLED];

/**
 * The device signals, each registered asynchronously: the promise gives
 * the function that removes the listener.
 */
export interface SignalHooks {
	resume(cb: () => void): Promise<() => void>;
	network(cb: () => void): Promise<() => void>;
}

/** The app coming back to the foreground (App resume) and the device going offline or online. */
export const deviceSignalHooks: SignalHooks = {
	async resume(cb) {
		const handle = await App.addListener("resume", cb);
		return () => { void handle.remove(); };
	},
	network(cb) {
		return networkService.onChange(() => cb());
	},
};

/**
 * Calls onSignal on each of DATA_MAP_EVENTS, on each return of the app to
 * the foreground and on each network change, from now until the returned
 * stop is called. stop removes the eventBus listeners at once and each
 * device hook as soon as its registration is known: at once when it has
 * resolved, on resolution otherwise, so a stop called before the hooks
 * resolve leaks no listener. After stop, a callback that still fires
 * calls nothing. A hook that rejects is warned and ignored: the other
 * signals keep working.
 */
export function watchDataMapSignals(
	eventBus: EventBus,
	onSignal: () => void,
	hooks: SignalHooks = deviceSignalHooks,
): () => void {
	let stopped = false;
	const fire = () => { if (!stopped) onSignal(); };
	for (const name of DATA_MAP_EVENTS) eventBus.addEventListener(name, fire);
	const removers: Array<() => void> = [];
	const keep = (name: string, registration: Promise<() => void>) => {
		registration.then(
			(remove) => {
				if (stopped) remove();
				else removers.push(remove);
			},
			(e) => console.warn(`[data_map] ${name} signal not watched:`, e),
		);
	};
	keep("resume", hooks.resume(fire));
	keep("network", hooks.network(fire));
	return () => {
		if (stopped) return;
		stopped = true;
		for (const name of DATA_MAP_EVENTS) eventBus.removeEventListener(name, fire);
		for (const remove of removers.splice(0)) remove();
	};
}

/**
 * Runs one read at a time. run() with no read running starts one; with
 * one running, it asks for one more read after it, however many calls
 * arrive meanwhile, and returns the running promise. That promise
 * resolves once no read is left to run, so it covers the read asked for
 * during it. A read that throws is warned and never rejects run(): the
 * next read starts as usual.
 */
export class CoalescedRead {
	private running: Promise<void> | null = null;
	private again = false;

	constructor(private readonly read: () => Promise<void>) {}

	run(): Promise<void> {
		if (this.running) {
			this.again = true;
			return this.running;
		}
		this.running = this.loop();
		return this.running;
	}

	private async loop(): Promise<void> {
		try {
			do {
				this.again = false;
				try {
					await this.read();
				} catch (e) {
					console.warn("[data_map] read failed:", e);
				}
			} while (this.again);
		} finally {
			this.running = null;
		}
	}
}
