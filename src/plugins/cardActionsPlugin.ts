import { Capacitor, registerPlugin } from "@capacitor/core";

import type { WifiConfig } from "../services/card/content";

/**
 * What addWifi did: the system's add-network screen saved the network
 * ("saved"), found it already saved ("exists"), refused it ("failed") or was
 * dismissed ("cancelled"); or the Wi-Fi settings opened instead ("settings").
 */
export type WifiOutcome = "saved" | "exists" | "failed" | "settings" | "cancelled";

/** Actions on a card's content once read (CardActionsPlugin.java). */
export interface CardActionsApi {
    /**
     * On Android 11+, for wpa, sae or open, shows the system's confirmation
     * to save the network. Below Android 11, for wep, or without that screen,
     * opens the Wi-Fi settings and resolves "settings"; the caller copies the
     * password itself, inside the user's tap.
     */
    addWifi(o: { ssid: string; security: WifiConfig["security"]; password: string; hidden: boolean }): Promise<{ outcome: WifiOutcome }>;
    /**
     * Opens url in the app that handles it. Rejects with code "bad_scheme"
     * outside http, https, mailto and tel, "no_app" when no app opens it.
     */
    openUrl(o: { url: string }): Promise<void>;
}

export const CardActions = registerPlugin<CardActionsApi>("CardActions");

/** Whether the native plugin exists here: Android only. */
export function cardActionsAvailable(): boolean {
    return Capacitor.getPlatform() === "android";
}
