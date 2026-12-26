import { NfcTransferPlugin, failureOf, type NfcTransferPluginApi } from "../../plugins/nfcTransferPlugin";
import { putSendRequest } from "./sendRequest";

/**
 * Android's share menu to the NFC send screen. TransferShareActivity
 * forwards a picture or a song shared from another app, and the plugin
 * keeps it as its pending share and emits « shared », retained until the
 * first "transfer" listener exists. The event only says that a share
 * waits: the file is the one takePendingShare() hands over, once, so a
 * retained event delivered after the take, or an event of a share already
 * taken, opens nothing. A share is taken once more right after listening,
 * for a retained event another "transfer" listener received first.
 */

export const SEND_ROUTE = "/nfc_transfer/send";

/**
 * Listens for shares from now on and opens the send screen with each one,
 * its request put first (origin "share"). Added once the routes are
 * mounted. In a build without the transfer, takePendingShare rejects
 * "removed" and nothing is said.
 */
export async function listenForTransferShares(
    navigate: (url: string) => void,
    plugin: Pick<NfcTransferPluginApi, "addListener" | "takePendingShare"> = NfcTransferPlugin,
): Promise<void> {
    const open = async (): Promise<void> => {
        let uri: string | null;
        try {
            uri = (await plugin.takePendingShare()).uri;
        } catch (error) {
            if (failureOf(error) !== "removed") console.warn("[nfc-transfer] takePendingShare failed:", error);
            return;
        }
        if (!uri) return;
        putSendRequest({ uri, origin: "share" });
        navigate(SEND_ROUTE);
    };
    await plugin.addListener("transfer", (ev) => {
        if (ev.type === "shared") void open();
    });
    await open();
}
