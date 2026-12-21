import { SecurityPlugin } from "../../../plugins/securityPlugin";
import type { AppCheck } from "../../../plugins/securityPlugin";
import type { Application } from "../../../models/application";
import { BiometryUtils } from "../../../utils/biometryUtils";
import { isDevBuild, readDevMode } from "../../../services/options/devMode";
import type { Finding as AnyFinding } from "./findings";
import { SECURITY_SERVERS_ROUTE } from "./options_security_component";
import { SERVERS_OPTIONS_ROUTE } from "./options_security_servers_component";
import { pairLoginRoute, serverEntries, urlHost } from "./server_check";

/**
 * Pure reading of the app's own protections into the findings of
 * « Sécurité de l'appli ERPLibre »: its encrypted database, the biometric
 * lock, what Android may back up, the ntfy topics, how the accounts sign
 * in, and developer mode. A value the app cannot read gives unknown,
 * never OK.
 */

export type AppFindingId = "database" | "biometry" | "backup" | "ntfy" | "pairing" | "dev_mode";

/** One line of the check; its title is security.app.<id>.title. */
export type AppFinding = AnyFinding<AppFindingId>;

/** The Options row of biometry, and the developer page. */
export const BIOMETRY_OPTIONS_ROUTE = "/options#biometry";
export const DEVELOPER_ROUTE = "/options/developer";

/**
 * The shortest ntfy topic counted as hard to guess: the length of the
 * random part the pairing draws (22 URL-safe characters, 128 bits). On
 * ntfy the topic name is the password of a topic without access control.
 */
export const NTFY_TOPIC_MIN_LENGTH = 22;

/** First API level whose backup rules follow data extraction rules (Android 12). */
export const DATA_EXTRACTION_SDK = 31;

/**
 * What the check reads: each value null when it could not be read.
 * `biometry` holds whether the user turned it on and whether the phone
 * offers it; `devMode` is "build" for a development build.
 */
export interface AppState {
    databaseEncrypted: boolean | null;
    biometry: { enabled: boolean; available: boolean } | null;
    app: AppCheck | null;
    apps: Application[] | null;
    devMode: "off" | "on" | "build" | null;
}

const KEY = "security.app";

function database(s: AppState): AppFinding {
    const id = "database";
    if (s.databaseEncrypted === true) return { id, status: "ok", textKey: `${KEY}.database.encrypted` };
    if (s.databaseEncrypted === false) return { id, status: "fix", textKey: `${KEY}.database.clear` };
    return { id, status: "unknown", textKey: `${KEY}.database.unknown` };
}

/**
 * Biometry on and offered is OK. Off is to fix, with a link to its
 * Options row; on but not offered (no fingerprint or face enrolled) lets
 * the app open without asking, and leads to Android's security settings.
 */
function biometry(s: AppState): AppFinding {
    const id = "biometry";
    const b = s.biometry;
    if (!b) return { id, status: "unknown", textKey: `${KEY}.biometry.unknown` };
    if (!b.enabled) {
        return {
            id,
            status: "fix",
            textKey: `${KEY}.biometry.off`,
            link: { url: BIOMETRY_OPTIONS_ROUTE, labelKey: "security.practices.action.biometry" },
        };
    }
    if (!b.available) return { id, status: "fix", textKey: `${KEY}.biometry.unavailable`, fix: { screen: "security" } };
    return { id, status: "ok", textKey: `${KEY}.biometry.on` };
}

/**
 * android:allowBackup on is to fix. Off, Android 11 and older back up
 * nothing; from Android 12, for an app that targets it, some devices still
 * copy an app's files in a device-to-device transfer, which the app's
 * data extraction rules (res/xml/data_extraction_rules.xml) exclude
 * entirely: the text says both.
 */
function backup(s: AppState): AppFinding {
    const id = "backup";
    const a = s.app;
    if (!a) return { id, status: "unknown", textKey: `${KEY}.backup.unknown` };
    if (a.allowBackup) return { id, status: "fix", textKey: `${KEY}.backup.allowed` };
    const transfer = a.sdk >= DATA_EXTRACTION_SDK && a.targetSdk >= DATA_EXTRACTION_SDK;
    return { id, status: "ok", textKey: transfer ? `${KEY}.backup.off_transfer` : `${KEY}.backup.off` };
}

/** Whether an ntfy topic is long enough to be hard to guess, when no token guards it. */
export function ntfyTopicLong(topic: string): boolean {
    return topic.trim().length >= NTFY_TOPIC_MIN_LENGTH;
}

/** The edit page of an account, whose ntfy section holds its server, topic and token. */
export function accountEditRoute(app: Pick<Application, "url" | "username">): string {
    return `/applications/edit/${encodeURIComponent(app.url)}/${encodeURIComponent(app.username)}`;
}

/**
 * Where to fix the accounts of a finding: the edit page of the account
 * when there is one, else the list of accounts (Options › ERPLibre).
 */
function ntfyLink(apps: Application[]): NonNullable<AppFinding["link"]> {
    return apps.length === 1
        ? { url: accountEditRoute(apps[0]), labelKey: `${KEY}.ntfy.open` }
        : { url: SERVERS_OPTIONS_ROUTE, labelKey: "security.servers.open_list" };
}

/**
 * The ntfy subscriptions of the accounts: one reached over http is to
 * fix, as is a topic without a token and shorter than
 * NTFY_TOPIC_MIN_LENGTH; the text names their servers, the link leads to
 * where the subscription is changed.
 */
function ntfy(s: AppState): AppFinding {
    const id = "ntfy";
    if (!s.apps) return { id, status: "unknown", textKey: `${KEY}.ntfy.unknown` };
    const subs = s.apps.filter((a) => a.ntfyUrl?.trim() && a.ntfyTopic?.trim());
    if (!subs.length) return { id, status: "ok", textKey: `${KEY}.ntfy.none` };
    const hosts = (apps: Application[]) => [...new Set(apps.map((a) => urlHost(a.url)))].join(", ");
    const clear = subs.filter((a) => /^http:\/\//i.test(a.ntfyUrl.trim()));
    if (clear.length) {
        return { id, status: "fix", textKey: `${KEY}.ntfy.http`, textParams: { servers: hosts(clear) }, link: ntfyLink(clear) };
    }
    const short = subs.filter((a) => !a.ntfyToken && !ntfyTopicLong(a.ntfyTopic));
    if (short.length) {
        return {
            id,
            status: "fix",
            textKey: `${KEY}.ntfy.short`,
            textParams: { servers: hosts(short), min: NTFY_TOPIC_MIN_LENGTH },
            link: ntfyLink(short),
        };
    }
    return { id, status: "ok", textKey: `${KEY}.ntfy.ok`, textParams: { count: subs.length } };
}

/**
 * Accounts that sign in with their password are to fix: a paired one
 * uses a key of this phone, which Odoo revokes without a password change.
 * One such account leads to its pairing by login; several, or none, to
 * the server check, which lists the paired devices and offers to pair
 * each account that is not.
 */
function pairing(s: AppState): AppFinding {
    const id = "pairing";
    const link = { url: SECURITY_SERVERS_ROUTE, labelKey: `${KEY}.pairing.open` };
    if (!s.apps) return { id, status: "unknown", textKey: `${KEY}.pairing.unknown` };
    const accounts = serverEntries(s.apps).flatMap((e) => e.apps);
    if (!accounts.length) return { id, status: "ok", textKey: `${KEY}.pairing.none` };
    const password = accounts.filter((a) => a.authMode !== "apikey");
    if (!password.length) return { id, status: "ok", textKey: `${KEY}.pairing.all_paired`, link };
    const users = password.map((a) => `${a.username} (${urlHost(a.url)})`).join(", ");
    const fix = password.length === 1 ? { url: pairLoginRoute(password[0]), labelKey: `${KEY}.pairing.pair` } : link;
    return { id, status: "fix", textKey: `${KEY}.pairing.password`, textParams: { users }, link: fix };
}

function devMode(s: AppState): AppFinding {
    const id = "dev_mode";
    if (s.devMode === "off") return { id, status: "ok", textKey: `${KEY}.dev_mode.off` };
    if (s.devMode === "build") return { id, status: "fix", textKey: `${KEY}.dev_mode.build` };
    if (s.devMode === "on") {
        return {
            id,
            status: "fix",
            textKey: `${KEY}.dev_mode.on`,
            link: { url: DEVELOPER_ROUTE, labelKey: "security.practices.action.app_developer" },
        };
    }
    return { id, status: "unknown", textKey: `${KEY}.dev_mode.unknown` };
}

/** The findings, in display order. */
export function buildAppFindings(s: AppState): AppFinding[] {
    return [database(s), biometry(s), backup(s), ntfy(s), pairing(s), devMode(s)];
}

/** What readAppFindings reads through: the app's services, which tests replace. */
export interface AppSources {
    isDatabaseEncrypted(): Promise<boolean | null>;
    getApps(): Promise<Application[]>;
}

/** Each read on its own: one that throws gives null, the others still count. */
async function orNull<T>(read: () => Promise<T>, what: string): Promise<T | null> {
    try {
        return await read();
    } catch (e) {
        console.warn(`[security] ${what} unreadable:`, e);
        return null;
    }
}

/** Reads every value of AppState, then builds the findings. */
export async function readAppFindings(sources: AppSources): Promise<AppFinding[]> {
    const [databaseEncrypted, biometry, app, apps, devMode] = await Promise.all([
        orNull(() => sources.isDatabaseEncrypted(), "database encryption"),
        orNull(async () => ({
            enabled: await BiometryUtils.isEnabledByUser(),
            available: await BiometryUtils.isBiometryAvailable(),
        }), "biometry"),
        orNull(() => SecurityPlugin.getAppCheck(), "app check"),
        orNull(() => sources.getApps(), "applications"),
        orNull(async () => (isDevBuild() ? "build" : (await readDevMode()) ? "on" : "off") as AppState["devMode"], "developer mode"),
    ]);
    return buildAppFindings({ databaseEncrypted, biometry, app, apps, devMode });
}
