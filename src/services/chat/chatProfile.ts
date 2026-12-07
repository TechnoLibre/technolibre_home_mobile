import type { ChatProfile } from "../../models/chat";
import { OdooRpcError, RequestNotSentError, type OdooRpcClient } from "../odoo/odooRpcClient";
import type { ChatAvatars } from "./chatAvatars";
import type { ChatFiles } from "./chatFiles";
import type { ChatRepository } from "./chatRepository";
import type { ChatSource } from "./chatSources";

/** The res.partner fields the profile card reads; `function` is the job title. */
export const PROFILE_FIELDS = ["name", "email", "phone", "mobile", "function", "im_status"];

/**
 * A person as the profile card shows it: the name and presence the chat
 * keeps (chat_partners), and the contact details of the last read the
 * server answered (null while none did, or once the server refused them).
 */
export interface ProfileView {
  partnerId: number;
  name: string;
  imStatus: string | null;
  details: ChatProfile | null;
}

/** The answer of a read: the person as stored after it, and whether the server was out of reach. */
export interface ProfileRead {
  profile: ProfileView | null;
  offline: boolean;
}

/** A field of a read: a string kept as it is trimmed, Odoo's `false` and anything else as "". */
const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/**
 * The profile card's data over the chat cache and the server: cached()
 * answers from the phone alone; read() asks res.partner for the person,
 * stores the answer, and falls back to the cache offline or when the
 * request never left (RequestNotSentError). The server decides what the
 * user may read: no row (a partner the record rules hide) or an
 * AccessError forgets the stored details; any other error propagates.
 * avatarUrl() gives the avatar on the phone, fetched first when online.
 */
export class ChatProfiles {
  constructor(
    private repo: ChatRepository,
    private rpc: OdooRpcClient,
    private isOnline: () => Promise<boolean>,
    /** ChatService.avatars and its files, read at each use: useFileIO makes them again. */
    private avatars: () => Pick<ChatAvatars, "fetch">,
    private files: () => Pick<ChatFiles, "webUrl">,
    private now: () => Date = () => new Date(),
  ) {}

  /** The person from the phone; null when the phone knows neither the partner nor details. */
  async cached(configId: string, partnerId: number): Promise<ProfileView | null> {
    const [partner, details] = await Promise.all([
      this.repo.partner(configId, partnerId),
      this.repo.profile(configId, partnerId),
    ]);
    if (!partner && !details) return null;
    return { partnerId, name: partner?.name ?? "", imStatus: partner?.imStatus ?? null, details };
  }

  /**
   * Reads the person on the server (archived ones included), stores the
   * name, presence and contact details, and answers the person as stored.
   * Offline, or a request that never left: the cache, `offline` true.
   */
  async read(src: ChatSource, partnerId: number): Promise<ProfileRead> {
    const { configId } = src;
    if (!(await this.isOnline())) return { profile: await this.cached(configId, partnerId), offline: true };
    let rows: Record<string, unknown>[];
    try {
      rows = await this.rpc.searchRead(src.creds, "res.partner", [["id", "=", partnerId]], PROFILE_FIELDS, {
        limit: 1,
        context: { active_test: false },
      });
    } catch (e) {
      if (e instanceof RequestNotSentError) return { profile: await this.cached(configId, partnerId), offline: true };
      if (!(e instanceof OdooRpcError) || e.odooName !== "odoo.exceptions.AccessError") throw e;
      rows = [];
    }
    const r = rows[0];
    if (!r) {
      await this.repo.dropProfile(configId, partnerId);
    } else {
      await this.repo.saveProfile({
        configId,
        partnerId,
        name: text(r.name),
        imStatus: text(r.im_status) || null,
        email: text(r.email),
        phone: text(r.phone),
        mobile: text(r.mobile),
        job: text(r.function),
        readAt: this.now().toISOString(),
      });
    }
    return { profile: await this.cached(configId, partnerId), offline: false };
  }

  /**
   * The web view URL of the person's avatar: online with a source, the
   * one of the partner's current key (ChatAvatars.fetch, which answers the
   * file on the phone when it has that key); else, or when that fails,
   * the one on the phone whatever its key; null when there is none.
   */
  async avatarUrl(configId: string, src: ChatSource | null, partnerId: number): Promise<string | null> {
    const [partner, rows] = await Promise.all([this.repo.partner(configId, partnerId), this.repo.avatars(configId)]);
    if (src && (await this.isOnline())) {
      const path = await this.avatars().fetch(src, partnerId, partner?.writeDate ?? "").catch(() => null);
      if (path) return this.files().webUrl(path);
    }
    const row = rows.find((a) => a.partnerId === partnerId);
    return row ? this.files().webUrl(row.path) : null;
  }
}

/** The `tel:` link of a phone number: its digits, `+`, `*`, `#`, `,` and `;` kept; null when no digit is left. */
export function telHref(phone: string): string | null {
  const kept = phone.replace(/[^0-9+*#,;]/g, "");
  return /\d/.test(kept) ? "tel:" + kept : null;
}

/** The `mailto:` link of an address: null unless it reads as one address (no space, one @ between two parts). */
export function mailHref(email: string): string | null {
  const e = email.trim();
  return /^[^\s@<>"]+@[^\s@<>"]+$/.test(e) ? "mailto:" + e : null;
}
