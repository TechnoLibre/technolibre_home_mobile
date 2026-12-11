import { describe, it, expect, vi } from "vitest";
import type { PairingClient } from "../services/pairing/pairingClient";
import type { PromptRequest, PromptService } from "../services/pairing/promptService";
import { PairingError } from "../services/pairing/pairingTypes";
import {
  askCodeUntil,
  CodePrompt,
  MAX_CODE_ATTEMPTS,
  sendCodeAction,
} from "../services/pairing/codePrompt";
import { translations as fr } from "../i18n/fr";

const URL = "https://odoo.example.org";
const ACCOUNT = { db: "demo_db", login: "tester", password: "pw-example" };

function fakePrompts(answer: (req: PromptRequest) => Promise<string | null>) {
  return { ask: vi.fn(answer) };
}

function prompt(over: Partial<CodePrompt> = {}): CodePrompt {
  return { title: "Title", message: "tester · example", sendCode: vi.fn(async () => undefined), ...over };
}

const demand = (mfaType?: string) =>
  new PairingError("totp_required", 401, mfaType ? { mfaType } : {});

describe("askCodeUntil", () => {
  it("returns the first answer without asking a code", async () => {
    const prompts = fakePrompts(async () => "123456");
    const out = await askCodeUntil(
      prompts as unknown as PromptService,
      prompt(),
      async () => "ok",
      async () => "gave up"
    );
    expect(out).toBe("ok");
    expect(prompts.ask).not.toHaveBeenCalled();
  });

  it("asks the code, then marks the next prompt as a wrong code", async () => {
    const prompts = fakePrompts(async () => "123456");
    const attempt = vi
      .fn<(code: string | undefined) => Promise<string>>()
      .mockRejectedValueOnce(demand("totp"))
      .mockRejectedValueOnce(new PairingError("totp_invalid", 401))
      .mockResolvedValueOnce("ok");
    const out = await askCodeUntil(
      prompts as unknown as PromptService,
      prompt(),
      attempt,
      async () => "gave up"
    );
    expect(out).toBe("ok");
    expect(attempt.mock.calls.map((c) => c[0])).toEqual([undefined, "123456", "123456"]);
    expect(prompts.ask.mock.calls[0][0]).toMatchObject({ kind: "totp", title: "Title" });
    expect(prompts.ask.mock.calls[0][0].error).toBeUndefined();
    expect(prompts.ask.mock.calls[1][0].error).toBe(fr["pairing.prompt.code_invalid"]);
  });

  it("gives up after MAX_CODE_ATTEMPTS codes with the last demand", async () => {
    const prompts = fakePrompts(async () => "123456");
    const last = new PairingError("totp_invalid", 401);
    const attempt = vi
      .fn<(code: string | undefined) => Promise<string>>()
      .mockRejectedValueOnce(demand("totp"))
      .mockRejectedValue(last);
    const onGiveUp = vi.fn(async (e: PairingError) => e.code);
    const out = await askCodeUntil(prompts as unknown as PromptService, prompt(), attempt, onGiveUp);
    expect(out).toBe("totp_invalid");
    expect(onGiveUp).toHaveBeenCalledWith(last);
    expect(prompts.ask).toHaveBeenCalledTimes(MAX_CODE_ATTEMPTS);
    expect(attempt).toHaveBeenCalledTimes(MAX_CODE_ATTEMPTS + 1);
  });

  it("gives up without asking when there is no prompt service", async () => {
    const onGiveUp = vi.fn(async () => "gave up");
    const out = await askCodeUntil(null, prompt(), async () => {
      throw demand("totp");
    }, onGiveUp);
    expect(out).toBe("gave up");
    expect(onGiveUp).toHaveBeenCalledTimes(1);
  });

  it("throws any error other than a TOTP demand", async () => {
    const prompts = fakePrompts(async () => "123456");
    const refused = new PairingError("credentials_invalid", 401);
    await expect(
      askCodeUntil(
        prompts as unknown as PromptService,
        prompt(),
        async () => {
          throw refused;
        },
        async () => "gave up"
      )
    ).rejects.toBe(refused);
    expect(prompts.ask).not.toHaveBeenCalled();
  });

  it("builds the Send me a code action once, from the first 2FA type", async () => {
    const prompts = fakePrompts(async () => "123456");
    const sendCode = vi.fn(async () => undefined);
    const attempt = vi
      .fn<(code: string | undefined) => Promise<string>>()
      .mockRejectedValueOnce(demand("totp_mail"))
      .mockRejectedValueOnce(new PairingError("totp_invalid", 401))
      .mockResolvedValueOnce("ok");
    await askCodeUntil(
      prompts as unknown as PromptService,
      prompt({ sendCode }),
      attempt,
      async () => "gave up"
    );
    expect(sendCode).toHaveBeenCalledTimes(1);
    expect(sendCode).toHaveBeenCalledWith("totp_mail");
  });
});

describe("sendCodeAction", () => {
  function fakeClient(totpMail: boolean | Error) {
    return {
      info: vi.fn(async () => {
        if (totpMail instanceof Error) throw totpMail;
        return {
          database: "demo_db",
          features: { qr: true, login: true, totpMail },
          keyLifetimeDays: 30,
          reconfirmDays: 90,
        };
      }),
      mailCode: vi.fn(async () => {}),
    };
  }

  it("offers nothing for a 2FA that is not by email", async () => {
    const client = fakeClient(true);
    expect(
      await sendCodeAction(client as unknown as PairingClient, URL, ACCOUNT, "totp")
    ).toBeUndefined();
    expect(client.info).not.toHaveBeenCalled();
  });

  it("offers nothing when the server cannot mail a code or info fails", async () => {
    for (const answer of [false, new Error("offline")]) {
      const client = fakeClient(answer);
      expect(
        await sendCodeAction(client as unknown as PairingClient, URL, ACCOUNT, "totp_mail")
      ).toBeUndefined();
    }
  });

  it("posts mail_code with the account when the server can mail a code", async () => {
    const client = fakeClient(true);
    const action = await sendCodeAction(
      client as unknown as PairingClient,
      URL,
      ACCOUNT,
      "totp_mail"
    );
    await action!();
    expect(client.info).toHaveBeenCalledWith(URL, "demo_db");
    expect(client.mailCode).toHaveBeenCalledWith(URL, ACCOUNT);
  });

  it("a failed mail_code rejects with the translated text, never the debug message", async () => {
    const cases: Array<[unknown, string]> = [
      [new PairingError("mail_unavailable", 409), fr["pairing.error.mail_unavailable"]],
      [new PairingError("credentials_invalid", 401), fr["pairing.error.credentials_invalid"]],
      [new PairingError("mfa_unsupported", 409), fr["pairing.error.mfa_unsupported"]],
      [
        new PairingError("rate_limited", 429, { retryAfter: 3600 }),
        fr["pairing.error.rate_limited"].replace("{minutes}", "60"),
      ],
    ];
    for (const [error, text] of cases) {
      const client = fakeClient(true);
      client.mailCode.mockRejectedValue(error);
      const action = await sendCodeAction(client as unknown as PairingClient, URL, ACCOUNT, "totp_mail");
      const rejection = await action!().then(() => null, (e: Error) => e);
      expect(rejection).toBeInstanceOf(Error);
      expect(rejection!.message).toBe(text);
      expect(rejection!.message).not.toContain("pairing failed");
    }
  });
});
