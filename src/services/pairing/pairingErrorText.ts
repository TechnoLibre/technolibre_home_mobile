import { t } from "../../i18n";
import { ModuleAbsentError, PairingError, retryAfterSeconds, ServerUnavailableError } from "./pairingTypes";
import { InvalidPairingQrError } from "./pairingUri";

/**
 * The translated text of a pairing failure: each `PairingErrorCode` has its
 * own (`rate_limited` with the minutes to wait), a QR refused by the parser
 * names its rule, and anything else, an unknown code included, is
 * `pairing.error.unexpected`. Built from the error's class and code only,
 * never from its message.
 */
export function pairingErrorText(e: unknown): string {
  if (e instanceof PairingError) {
    if (e.code === "rate_limited") {
      const minutes = Math.max(1, Math.ceil(retryAfterSeconds(e) / 60));
      return t("pairing.error.rate_limited", { minutes });
    }
    const key = `pairing.error.${e.code}`;
    const text = t(key);
    return text === key ? t("pairing.error.unexpected") : text;
  }
  if (e instanceof ModuleAbsentError) return t("pairing.error.module_absent");
  if (e instanceof ServerUnavailableError) return t("pairing.error.unreachable");
  if (e instanceof InvalidPairingQrError) return t(`pairing.error.qr_${e.reason}`);
  return t("pairing.error.unexpected");
}
