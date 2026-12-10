import { Capacitor } from "@capacitor/core";

import { NfcPlugin } from "../../plugins/nfcPlugin";

/**
 * Hands the NFC tool setting to the Android alias that receives text,
 * vCard and geo: cards (NfcPlugin.setCardAlias): enabled while the tool is
 * on, so a card carrying ERPLibre's Android Application Record opens the
 * received screen with its content; disabled while it is off, so the app
 * claims none of those cards. Called at startup, which resyncs the alias
 * after an update, and on each change of the setting. The plugin holds a
 * disable back while the app's task was started through the alias, which
 * the disable would close. Does nothing off Android; a refusal of the
 * plugin is logged, never thrown.
 */
export async function syncCardAlias(toolOn: boolean): Promise<void> {
    if (Capacitor.getPlatform() !== "android") return;
    try {
        await NfcPlugin.setCardAlias({ enabled: toolOn });
    } catch (e) {
        console.warn("[nfc] card alias not set:", e);
    }
}
