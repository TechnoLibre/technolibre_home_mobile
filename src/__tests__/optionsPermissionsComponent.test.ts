// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// The suite's Owl stub renders nothing: the panel cases mount on the real Owl
vi.mock("@odoo/owl", async () => await import("../testing/realOwl"));

// vitest.config.ts aliases @capacitor/core and @capacitor/dialog to the mocks
// in src/__mocks__; a vi.mock() here would automock them away. Geolocation and
// Camera have no alias, so they are mocked by hand.
vi.mock("@capacitor/geolocation", () => ({
	Geolocation: {
		checkPermissions: vi.fn().mockResolvedValue({
			location: "granted",
			coarseLocation: "granted",
		}),
	},
}));
vi.mock("@capacitor/camera", () => ({
	Camera: {
		checkPermissions: vi
			.fn()
			.mockResolvedValue({ camera: "granted", photos: "granted" }),
	},
}));

import { App } from "@odoo/owl";
import { Dialog } from "@capacitor/dialog";
import { Capacitor } from "@capacitor/core";
import { __setPluginMock, __clearPluginMocks } from "../__mocks__/@capacitor/core";
import { OptionsPermissionsComponent } from "../components/options/permissions/options_permissions_component";
import { OPTIONS_ROWS } from "../components/options/optionsRegistry";
import type { AllPackages } from "../plugins/securityPlugin";
import { t } from "../i18n";

/** localStorage does not exist in the node environment; i18n reads it. */
function stubLocale(locale: "fr" | "en" = "en") {
	const store: Record<string, string> = { app_lang: locale };
	vi.stubGlobal("localStorage", {
		getItem: (k: string) => store[k] ?? null,
		setItem: (k: string, v: string) => {
			store[k] = v;
		},
		removeItem: (k: string) => {
			delete store[k];
		},
		clear: () => {
			for (const k of Object.keys(store)) delete store[k];
		},
	});
}

function surLAppareil(natif: boolean) {
	(Capacitor as any).isNativePlatform = () => natif;
}

function composant() {
	return new (OptionsPermissionsComponent as any)();
}

/** Le message du dernier Dialog.alert, qui porte le rapport. */
function dernierRapport(): string {
	const appels = (Dialog.alert as any).mock.calls;
	return appels[appels.length - 1][0].message as string;
}

describe("Options › Permissions", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		__clearPluginMocks();
		stubLocale("en");
		(Dialog.confirm as any).mockResolvedValue({ value: true });
	});

	it("reports the two SMS permissions beside the others", async () => {
		surLAppareil(true);
		__setPluginMock("SmsGateway", {
			getCapabilities: vi.fn().mockResolvedValue({
				hasSendPermission: true,
				hasReceivePermission: true,
			}),
		});

		await composant().onShowPermissionsClick();

		const rapport = dernierRapport();
		expect(rapport).toContain("SMS (send)");
		expect(rapport).toContain("SMS (receive)");
		// Ce qui existait reste : l'ecran ne perd pas GPS ni camera.
		expect(rapport).toContain("Camera");
	});

	it("asks nothing when both permissions are already granted", async () => {
		surLAppareil(true);
		__setPluginMock("SmsGateway", {
			getCapabilities: vi.fn().mockResolvedValue({
				hasSendPermission: true,
				hasReceivePermission: true,
			}),
		});

		await composant().onShowPermissionsClick();

		expect(Dialog.confirm).not.toHaveBeenCalled();
	});

	it("offers to request a missing permission, and requests it on yes", async () => {
		// C'etait le trou : le droit d'envoyer un SMS ne s'obtenait que depuis
		// l'ecran de la passerelle, introuvable pour qui cherche ses
		// permissions ici.
		surLAppareil(true);
		const demande = vi.fn().mockResolvedValue({
			hasSendPermission: true,
			hasReceivePermission: true,
		});
		__setPluginMock("SmsGateway", {
			getCapabilities: vi.fn().mockResolvedValue({
				hasSendPermission: false,
				hasReceivePermission: false,
			}),
			requestSmsPermissions: demande,
		});

		await composant().onShowPermissionsClick();

		expect(Dialog.confirm).toHaveBeenCalledOnce();
		expect(demande).toHaveBeenCalledOnce();
		expect(dernierRapport()).toContain("granted");
	});

	it("requests nothing when the answer is no", async () => {
		surLAppareil(true);
		const demande = vi.fn();
		(Dialog.confirm as any).mockResolvedValue({ value: false });
		__setPluginMock("SmsGateway", {
			getCapabilities: vi.fn().mockResolvedValue({
				hasSendPermission: false,
				hasReceivePermission: false,
			}),
			requestSmsPermissions: demande,
		});

		await composant().onShowPermissionsClick();

		expect(demande).not.toHaveBeenCalled();
	});

	it("says what a second refusal means", async () => {
		// Android cesse de demander apres deux refus : sans cette phrase, on
		// reessaie le bouton indefiniment sans que rien ne se passe.
		surLAppareil(true);
		__setPluginMock("SmsGateway", {
			getCapabilities: vi.fn().mockResolvedValue({
				hasSendPermission: false,
				hasReceivePermission: false,
			}),
			requestSmsPermissions: vi.fn().mockResolvedValue({
				hasSendPermission: false,
				hasReceivePermission: false,
			}),
		});

		await composant().onShowPermissionsClick();

		expect(dernierRapport()).toContain("system settings");
	});

	it("says SMS are unavailable off the device, without failing", async () => {
		surLAppareil(false);

		await composant().onShowPermissionsClick();

		const rapport = dernierRapport();
		expect(rapport).toContain("SMS: unavailable");
		expect(Dialog.confirm).not.toHaveBeenCalled();
	});
});

/** Owl renders on the next animation frame. */
const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const settle = async () => { for (let i = 0; i < 4; i++) await flush(); };

describe("Options › Permissions › see every installed app", () => {
	let host: HTMLElement;
	let owlApp: { destroy(): void } | null = null;
	let security: { getAllPackages: ReturnType<typeof vi.fn>; setAllPackages: ReturnType<typeof vi.fn> };

	function answer(over: Partial<AllPackages> = {}): AllPackages {
		return { inBuild: true, option: true, visibility: "full", ...over };
	}

	/** Mounts the row and opens its fold, which reads the option. */
	async function openPanel(): Promise<void> {
		const app = new App(OptionsPermissionsComponent, { env: { eventBus: new EventTarget() }, props: {} });
		await app.mount(host);
		owlApp = app;
		host.querySelector<HTMLElement>(".options-fold__header")!.click();
		await settle();
	}

	function box(): HTMLInputElement {
		const b = host.querySelector<HTMLInputElement>("#options-permissions__all-packages");
		if (!b) throw new Error("no all-packages box");
		return b;
	}

	beforeEach(() => {
		__clearPluginMocks();
		stubLocale("en");
		surLAppareil(true);
		security = {
			getAllPackages: vi.fn(async () => answer()),
			setAllPackages: vi.fn(async (o: { on: boolean }) => answer({ option: o.on, visibility: o.on ? "full" : "option_off" })),
		};
		__setPluginMock("SecurityPlugin", security);
		// jsdom has no scrollIntoView, which an opened section calls
		Element.prototype.scrollIntoView = () => {};
		host = document.createElement("div");
		document.body.appendChild(host);
	});

	afterEach(() => {
		owlApp?.destroy();
		owlApp = null;
		host.remove();
		vi.unstubAllGlobals();
	});

	it("the row is a panel holding the switch", () => {
		expect(OPTIONS_ROWS.find((r) => r.id === "permissions")?.kind).toBe("panel");
	});

	it("the switch reflects and stores the option", async () => {
		await openPanel();
		expect(host.querySelector("li#permissions.options-fold")).not.toBeNull();
		expect(box().checked).toBe(true);
		expect(box().disabled).toBe(false);
		expect(host.textContent).toContain(t("permissions.all_packages.label"));
		expect(host.textContent).toContain(t("permissions.all_packages.help"));
		expect(host.querySelector("#options-permissions__states")?.textContent).toContain(t("permissions.show_states"));

		box().click();
		await settle();

		expect(security.setAllPackages).toHaveBeenCalledWith({ on: false });
		expect(box().checked).toBe(false);
	});

	it("removed from this build", async () => {
		security.getAllPackages.mockResolvedValue(answer({ inBuild: false, visibility: "removed" }));
		await openPanel();
		expect(box().disabled).toBe(true);
		expect(host.textContent).toContain(t("permissions.all_packages.removed"));
	});

	it("a failed store puts the box back", async () => {
		security.setAllPackages.mockRejectedValue(new Error("bad_value"));
		await openPanel();
		box().click();
		await settle();
		expect(box().checked).toBe(true);
		expect(host.textContent).toContain(t("permissions.all_packages.failed"));
	});

	it("off the device the panel shows no switch", async () => {
		surLAppareil(false);
		await openPanel();
		expect(host.querySelector("#options-permissions__all-packages")).toBeNull();
		expect(security.getAllPackages).not.toHaveBeenCalled();
		expect(host.querySelector("#options-permissions__states")).not.toBeNull();
	});
});
