import type { ServerIdentity } from "./serverIdentity";

export interface PromptRequest {
  kind: "password" | "totp";
  /** Already translated. */
  title: string;
  message?: string;
  /** The server the answer is sent to, shown above the field. */
  server?: ServerIdentity;
  /**
   * The user already confirmed cleartext for this exchange; otherwise an
   * http:// `server` needs the prompt's own confirmation.
   */
  cleartextConsented?: boolean;
  /** Shown under a password field: the password will be stored encrypted. */
  storageWarning?: boolean;
  /**
   * Offers "Send me a code"; resolves when the mail is sent, rejects with an
   * `Error` whose message is already translated and shown as is.
   */
  sendCode?: () => Promise<void>;
  /** Error text of the previous attempt (wrong code). */
  error?: string;
}

/** A TOTP answer is exactly six digits. */
export const TOTP_PATTERN = /^[0-9]{6}$/;

/**
 * True when the prompt may send its answer or its "Send me a code": the
 * server is not reached over http://, or cleartext was confirmed before
 * the prompt or in it (`confirmedHere`).
 */
export function promptMaySend(req: PromptRequest, confirmedHere: boolean): boolean {
  return !req.server?.cleartext || req.cleartextConsented === true || confirmedHere;
}

interface Pending {
  req: PromptRequest;
  resolve: (value: string | null) => void;
}

/**
 * Queue of prompts raised by services and answered by the single prompt
 * modal. One prompt is shown at a time: `ask` appends to the queue and its
 * promise settles when that prompt reaches the head and is answered.
 * Listeners run each time `current()` changes.
 */
export class PromptService {
  private queue: Pending[] = [];
  private listeners = new Set<() => void>();

  /** Resolves with the typed value, or null when the user cancels. */
  ask(req: PromptRequest): Promise<string | null> {
    return new Promise((resolve) => {
      this.queue.push({ req, resolve });
      if (this.queue.length === 1) this.notify();
    });
  }

  current(): PromptRequest | null {
    return this.queue[0]?.req ?? null;
  }

  /**
   * Settles the prompt at the head of the queue and shows the next one.
   * A non-null answer to a TOTP prompt that is not six digits is ignored,
   * so the prompt stays open. Without a prompt, does nothing.
   */
  answer(value: string | null): void {
    const head = this.queue[0];
    if (!head) return;
    if (value !== null && head.req.kind === "totp" && !TOTP_PATTERN.test(value)) return;
    this.queue.shift();
    head.resolve(value);
    this.notify();
  }

  /** Returns the function that removes the listener. */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    for (const fn of this.listeners) {
      try {
        fn();
      } catch (e) {
        console.warn("[prompt] listener failed:", e);
      }
    }
  }
}
