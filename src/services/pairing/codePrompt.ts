import { t } from "../../i18n";
import type { PairingClient } from "./pairingClient";
import { pairingErrorText } from "./pairingErrorText";
import { PairingError } from "./pairingTypes";
import type { PromptRequest, PromptService } from "./promptService";
import type { ServerIdentity } from "./serverIdentity";

/** Codes the user may type for one exchange before it gives up. */
export const MAX_CODE_ATTEMPTS = 3;

/** What the code prompt shows, and how its "Send me a code" action is built. */
export interface CodePrompt {
  /** Already translated. */
  title: string;
  message?: string;
  /** The server the code is sent to, shown in the prompt. */
  server?: ServerIdentity;
  /** The user already confirmed cleartext for this exchange. */
  cleartextConsented?: boolean;
  /** The "Send me a code" action for a 2FA of this type; undefined offers none. */
  sendCode: (mfaType: string) => Promise<PromptRequest["sendCode"]>;
}

/**
 * Runs `attempt` without a code, then answers each TOTP demand
 * (`totp_required` or `totp_invalid`) by asking a code and running `attempt`
 * again with it. A wrong code is asked again with the "code invalid" text, up
 * to `MAX_CODE_ATTEMPTS` codes. The "Send me a code" action is built once,
 * from the 2FA type of the first demand that names one. Any other error is
 * thrown as is. Without `prompts`, after a cancelled prompt, or one code too
 * many, the result is `onGiveUp(lastDemand)`.
 */
export async function askCodeUntil<T>(
  prompts: PromptService | null,
  prompt: CodePrompt,
  attempt: (totpCode: string | undefined) => Promise<T>,
  onGiveUp: (e: PairingError) => Promise<T>
): Promise<T> {
  let totpCode: string | undefined;
  let attempts = 0;
  let mfaType = "";
  let sendCode: Promise<PromptRequest["sendCode"]> | null = null;
  for (;;) {
    try {
      return await attempt(totpCode);
    } catch (e) {
      if (!(e instanceof PairingError)) throw e;
      if (e.code !== "totp_required" && e.code !== "totp_invalid") throw e;
      mfaType = e.extra.mfaType ?? mfaType;
      if (!prompts || attempts >= MAX_CODE_ATTEMPTS) return onGiveUp(e);
      sendCode ??= prompt.sendCode(mfaType);
      const answer = await prompts.ask({
        kind: "totp",
        title: prompt.title,
        message: prompt.message,
        server: prompt.server,
        cleartextConsented: prompt.cleartextConsented,
        sendCode: await sendCode,
        error: totpCode === undefined ? undefined : t("pairing.prompt.code_invalid"),
      });
      if (answer === null) return onGiveUp(e);
      totpCode = answer;
      attempts++;
    }
  }
}

/**
 * The "Send me a code" action, offered when the 2FA is by email and the
 * server's `info` says it can mail a code; undefined otherwise, or when
 * `info` fails. The action posts `mail_code` with `account`; a failure
 * rejects with an `Error` whose message is the translated text of
 * `pairingErrorText`, which the prompt shows as is.
 */
export async function sendCodeAction(
  client: PairingClient,
  url: string,
  account: { db: string; login: string; password: string },
  mfaType: string
): Promise<PromptRequest["sendCode"]> {
  if (mfaType !== "totp_mail") return undefined;
  try {
    const info = await client.info(url, account.db);
    if (!info.features.totpMail) return undefined;
  } catch {
    return undefined;
  }
  return async () => {
    try {
      await client.mailCode(url, account);
    } catch (e) {
      throw new Error(pairingErrorText(e));
    }
  };
}
