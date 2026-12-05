import { describe, it, expect, vi } from "vitest";
import { PromptService, PromptRequest, promptMaySend } from "../services/pairing/promptService";

const PASSWORD_REQ: PromptRequest = { kind: "password", title: "Password" };
const TOTP_REQ: PromptRequest = { kind: "totp", title: "Code" };

describe("PromptService", () => {
  it("ask resolves with the answer", async () => {
    const svc = new PromptService();
    const pending = svc.ask(PASSWORD_REQ);
    expect(svc.current()).toBe(PASSWORD_REQ);
    svc.answer("pw-example");
    await expect(pending).resolves.toBe("pw-example");
    expect(svc.current()).toBeNull();
  });

  it("cancel resolves null", async () => {
    const svc = new PromptService();
    const pending = svc.ask(PASSWORD_REQ);
    svc.answer(null);
    await expect(pending).resolves.toBeNull();
    expect(svc.current()).toBeNull();
  });

  it("a second ask waits for the first", async () => {
    const svc = new PromptService();
    const first = svc.ask(PASSWORD_REQ);
    const second = svc.ask(TOTP_REQ);
    expect(svc.current()).toBe(PASSWORD_REQ);
    svc.answer("pw-example");
    await expect(first).resolves.toBe("pw-example");
    expect(svc.current()).toBe(TOTP_REQ);
    svc.answer("123456");
    await expect(second).resolves.toBe("123456");
    expect(svc.current()).toBeNull();
  });

  it("listeners hear each change", () => {
    const svc = new PromptService();
    const listener = vi.fn();
    const off = svc.onChange(listener);
    svc.ask(PASSWORD_REQ);
    expect(listener).toHaveBeenCalledTimes(1);
    svc.answer("pw-example");
    expect(listener).toHaveBeenCalledTimes(2);
    off();
    svc.ask(PASSWORD_REQ);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("a totp prompt ignores an answer that is not six digits", async () => {
    const svc = new PromptService();
    const pending = svc.ask(TOTP_REQ);
    svc.answer("12345");
    svc.answer("12345a");
    expect(svc.current()).toBe(TOTP_REQ);
    svc.answer("654321");
    await expect(pending).resolves.toBe("654321");
  });

  it("answer without a prompt does nothing", () => {
    const svc = new PromptService();
    const listener = vi.fn();
    svc.onChange(listener);
    svc.answer("pw-example");
    expect(listener).not.toHaveBeenCalled();
    expect(svc.current()).toBeNull();
  });
});

describe("promptMaySend", () => {
  const server = (cleartext: boolean) => ({
    host: "odoo.example.org",
    database: "demo_db",
    login: "tester",
    cleartext,
  });

  it("a prompt without server, or over https, may send", () => {
    expect(promptMaySend(TOTP_REQ, false)).toBe(true);
    expect(promptMaySend({ ...TOTP_REQ, server: server(false) }, false)).toBe(true);
  });

  it("an http server waits for the confirmation in the prompt", () => {
    const req: PromptRequest = { ...TOTP_REQ, server: server(true) };
    expect(promptMaySend(req, false)).toBe(false);
    expect(promptMaySend(req, true)).toBe(true);
  });

  it("an earlier consent for the exchange is enough", () => {
    expect(promptMaySend({ ...TOTP_REQ, server: server(true), cleartextConsented: true }, false)).toBe(true);
  });
});
