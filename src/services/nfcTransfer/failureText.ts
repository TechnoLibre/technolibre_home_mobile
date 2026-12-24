import type { TransferFailure } from "../../plugins/nfcTransferPlugin";

type Translate = (key: string) => string;

/**
 * The user-facing text of a transfer failure (a reject code, or the reason
 * of a failed event). Each key is written out so the i18n check sees it;
 * the Record over the union makes a new failure a type error until it has
 * its text. A reason outside the union reads as "unknown".
 */
export function failureText(t: Translate, reason: TransferFailure | "unknown"): string {
    const texts: Record<TransferFailure | "unknown", () => string> = {
        removed: () => t("nfc_transfer.failure.removed"),
        nfc_unsupported: () => t("nfc_transfer.failure.nfc_unsupported"),
        nfc_off: () => t("nfc_transfer.failure.nfc_off"),
        no_hce: () => t("nfc_transfer.failure.no_hce"),
        uri_not_allowed: () => t("nfc_transfer.failure.uri_not_allowed"),
        read_failed: () => t("nfc_transfer.failure.read_failed"),
        not_media: () => t("nfc_transfer.failure.not_media"),
        too_large: () => t("nfc_transfer.failure.too_large"),
        bad_offer: () => t("nfc_transfer.failure.bad_offer"),
        sha_mismatch: () => t("nfc_transfer.failure.sha_mismatch"),
        type_mismatch: () => t("nfc_transfer.failure.type_mismatch"),
        no_space: () => t("nfc_transfer.failure.no_space"),
        save_failed: () => t("nfc_transfer.failure.save_failed"),
        storage_denied: () => t("nfc_transfer.failure.storage_denied"),
        expired: () => t("nfc_transfer.failure.expired"),
        version: () => t("nfc_transfer.failure.version"),
        busy: () => t("nfc_transfer.failure.busy"),
        not_erplibre: () => t("nfc_transfer.failure.not_erplibre"),
        link: () => t("nfc_transfer.failure.link"),
        wifi_failed: () => t("nfc_transfer.failure.wifi_failed"),
        unknown_send: () => t("nfc_transfer.failure.unknown_send"),
        no_activity: () => t("nfc_transfer.failure.no_activity"),
        no_settings: () => t("nfc_transfer.failure.no_settings"),
        no_picker: () => t("nfc_transfer.failure.no_picker"),
        unknown: () => t("nfc_transfer.failure.unknown"),
    };
    return (texts[reason] ?? texts.unknown)();
}
