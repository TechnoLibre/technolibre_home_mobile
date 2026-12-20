import { onMounted, onWillDestroy, useEnv, useState } from "@odoo/owl";
import { Events } from "../../../constants/events";
import { knownDevMode, readDevMode } from "../../../services/options/devMode";

export interface DevModeState {
	/** Whether developer mode is on, as last known. */
	on: boolean;
	/** False until the mode is known: what depends on it waits. */
	read: boolean;
}

/**
 * Developer mode as reactive state of the calling component: the session's
 * answer at once when it is known (knownDevMode), otherwise the stored key's
 * once readDevMode answers, on mount; then each Events.DEV_MODE_LOCKED and
 * DEV_MODE_UNLOCKED of the env's bus, while the component is mounted.
 * Call from a component's setup().
 */
export function useDevMode(): DevModeState {
	const bus = useEnv().eventBus as EventTarget;
	const known = knownDevMode();
	const mode = useState<DevModeState>({ on: known === true, read: known !== null });

	const onLocked = () => {
		mode.on = false;
		mode.read = true;
	};
	const onUnlocked = () => {
		mode.on = true;
		mode.read = true;
	};

	onMounted(async () => {
		bus.addEventListener(Events.DEV_MODE_LOCKED, onLocked);
		bus.addEventListener(Events.DEV_MODE_UNLOCKED, onUnlocked);
		const on = await readDevMode();
		mode.on = on;
		mode.read = true;
	});

	onWillDestroy(() => {
		bus.removeEventListener(Events.DEV_MODE_LOCKED, onLocked);
		bus.removeEventListener(Events.DEV_MODE_UNLOCKED, onUnlocked);
	});

	return mode;
}
