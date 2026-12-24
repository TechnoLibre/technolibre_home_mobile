import type { TransferRole, WifiReason } from "../../plugins/nfcTransferPlugin";

type Translate = (key: string) => string;

/**
 * The line that says why a file above the receiver's threshold goes over
 * NFC, and that it goes on more slowly, as the phone of `role` reads it:
 * the receiver speaks of « ce téléphone » for its own reasons and of
 * « l'autre téléphone » for the sender's, the sender the other way round.
 * Each key is written out so the i18n check sees it; the Record over the
 * union makes a new reason a type error until it has its two texts.
 */
export function wifiReasonText(t: Translate, role: TransferRole, reason: WifiReason): string {
    const receive: Record<WifiReason, () => string> = {
        receiver_old: () => t("nfc_transfer.wifi_reason.receive.receiver_old"),
        no_wifi_direct: () => t("nfc_transfer.wifi_reason.receive.no_wifi_direct"),
        wifi_off: () => t("nfc_transfer.wifi_reason.receive.wifi_off"),
        location_off: () => t("nfc_transfer.wifi_reason.receive.location_off"),
        permission: () => t("nfc_transfer.wifi_reason.receive.permission"),
        sender_cannot: () => t("nfc_transfer.wifi_reason.receive.sender_cannot"),
    };
    const send: Record<WifiReason, () => string> = {
        receiver_old: () => t("nfc_transfer.wifi_reason.send.receiver_old"),
        no_wifi_direct: () => t("nfc_transfer.wifi_reason.send.no_wifi_direct"),
        wifi_off: () => t("nfc_transfer.wifi_reason.send.wifi_off"),
        location_off: () => t("nfc_transfer.wifi_reason.send.location_off"),
        permission: () => t("nfc_transfer.wifi_reason.send.permission"),
        sender_cannot: () => t("nfc_transfer.wifi_reason.send.sender_cannot"),
    };
    return (role === "receive" ? receive : send)[reason]();
}
