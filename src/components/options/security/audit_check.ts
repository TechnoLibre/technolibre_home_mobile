import type { AppAudit, AuditAccess, AuditApp, AuditSource, PackageVisibilityMode } from "../../../plugins/securityPlugin";
import { PERMISSIONS_OPTIONS_ROUTE } from "./device_check";
import type { Finding } from "./findings";
import type { Translate } from "./ports_check";

/**
 * The findings of the app audit (SecurityPlugin.getAppAudit), in sections:
 * the four that cover the installed apps, then the system apps, shown
 * folded apart. Only the risk rule gives « To fix »; every other app listed
 * is « To review », outside the score.
 */

/** The sections of the installed apps, in display order. */
export const AUDIT_SECTIONS = ["access", "source", "permissions", "dormant"] as const;

export type AuditSection = (typeof AUDIT_SECTIONS)[number];

/** The section of the system apps that hold a sensitive permission or a powerful access. */
export const SYSTEM_SECTION = "system";

/** The findings of each section, the system one included. */
export type AuditFindings = Record<AuditSection | typeof SYSTEM_SECTION, Finding[]>;

/** An app unused this long while it keeps a sensitive permission is listed, as AppAuditMath.DORMANT_MS. */
export const DORMANT_DAYS = 90;

const DAY_MS = 24 * 60 * 60 * 1000;

/** The accesses that, held by an app from outside a store, make it to fix. */
const POWERFUL: readonly AuditAccess[] = ["accessibility", "notifications", "device_admin", "overlay"];

/**
 * The risk rule an app meets, as AppAuditMath.rule: `sideload_powerful`
 * when it comes from outside a store (`sideload` or `unknown`) and holds
 * accessibility, notification access, device admin or overlay; null
 * otherwise, so a `hidden` source never meets it.
 */
export function auditRule(source: AuditSource, accesses: readonly AuditAccess[]): "sideload_powerful" | null {
    if (source !== "sideload" && source !== "unknown") return null;
    return accesses.some((a) => POWERFUL.includes(a)) ? "sideload_powerful" : null;
}

/** The section a finding belongs to, from its id `<section>_<rest>`. */
export function sectionOf(id: string): AuditSection | typeof SYSTEM_SECTION {
    return id.slice(0, id.indexOf("_")) as AuditSection | typeof SYSTEM_SECTION;
}

/** The finding id of an app in a section: `<section>_<packageName with dots as _>`. */
function appId(section: string, app: AuditApp): string {
    return `${section}_${app.packageName.replace(/\./g, "_")}`;
}

function appName(app: AuditApp): string {
    return app.label ?? app.packageName;
}

function accessLabels(accesses: readonly AuditAccess[], t: Translate): string {
    return accesses.map((a) => t(`security.audit.access.${a}`)).join(", ");
}

function groupLabels(groups: readonly string[], t: Translate): string {
    return groups.map((g) => t(`security.audit.permissions.group.${g}`)).join(", ");
}

/** One app's finding, opening its settings page. */
function appFinding(
    section: string,
    app: AuditApp,
    status: Finding["status"],
    textKey: string,
    params: Record<string, string | number>,
): Finding {
    return {
        id: appId(section, app),
        status,
        textKey,
        textParams: { app: appName(app), ...params },
        fix: { screen: "app_details", packageName: app.packageName },
    };
}

/** Those to fix first, then by name. */
function byStatusThenName(apps: Finding[]): Finding[] {
    return apps.sort(
        (a, b) =>
            Number(b.status === "fix") - Number(a.status === "fix")
            || String(a.textParams?.app).localeCompare(String(b.textParams?.app)),
    );
}

/**
 * `<section>_none` (OK) for an empty section of a full read, or
 * `<section>_partial` (unknown) when the visibility gate hides apps: an
 * empty section of a partial list never reads OK.
 */
function emptyFinding(section: string, full: boolean, params?: Record<string, string | number>): Finding {
    if (!full) return { id: `${section}_partial`, status: "unknown", textKey: `security.audit.${section}.partial` };
    const f: Finding = { id: `${section}_none`, status: "ok", textKey: `security.audit.${section}.none` };
    if (params) f.textParams = params;
    return f;
}

/**
 * The findings of each section:
 *
 * - access: each installed app holding a powerful access, to fix when it
 *   meets the risk rule (auditRule), to review otherwise; a hidden app's
 *   line says its source is unread. An access list Android refused gives
 *   `access_unread` (unknown) and never `access_none`;
 * - source: each app installed from outside a store, or whose source is
 *   unknown or hidden, to review;
 * - permissions: each app holding a granted sensitive permission, to
 *   review, with its groups;
 * - dormant: each app holding a sensitive permission and unused for
 *   DORMANT_DAYS, counting from its install at most, to review. Without
 *   usage access it is one `dormant_access` (unknown) that opens the usage
 *   access screen; with access but no usage entry, one `dormant_unread`
 *   (unknown);
 * - system: each system app the audit lists, to review unless it meets
 *   the risk rule, with its accesses and groups.
 *
 * Each app's line opens its settings page. An empty section is
 * `<section>_none` (OK) after a full read, `<section>_partial` (unknown)
 * otherwise.
 */
export function buildAuditFindings(a: AppAudit, now: Date, t: Translate): AuditFindings {
    const full = a.visibility === "full";
    const user = a.apps.filter((app) => !app.system);
    const out: AuditFindings = { access: [], source: [], permissions: [], dormant: [], system: [] };

    const access = byStatusThenName(user.filter((app) => app.accesses.length).map((app) => {
        const accesses = accessLabels(app.accesses, t);
        if (app.source === "hidden") return appFinding("access", app, "review", "security.audit.access.hidden", { accesses });
        return auditRule(app.source, app.accesses)
            ? appFinding("access", app, "fix", "security.audit.access.risky", { accesses })
            : appFinding("access", app, "review", "security.audit.access.review", { accesses });
    }));
    if (a.unreadAccesses.length) {
        out.access.push({
            id: "access_unread",
            status: "unknown",
            textKey: "security.audit.access.unread",
            textParams: { accesses: accessLabels(a.unreadAccesses, t) },
        });
    }
    out.access.push(...access);
    if (!out.access.length) out.access.push(emptyFinding("access", full));

    out.source = byStatusThenName(user
        .filter((app) => app.source === "sideload" || app.source === "unknown" || app.source === "hidden")
        .map((app) => appFinding("source", app, "review", `security.audit.source.${app.source}`, {
            by: app.initiator ?? app.installer ?? "?",
        })));
    if (!out.source.length) out.source.push(emptyFinding("source", full));

    out.permissions = byStatusThenName(user.filter((app) => app.sensitive.length).map((app) =>
        appFinding("permissions", app, "review", "security.audit.permissions.line", { groups: groupLabels(app.sensitive, t) })));
    if (!out.permissions.length) out.permissions.push(emptyFinding("permissions", full));

    if (!a.usageAccess) {
        out.dormant.push({
            id: "dormant_access", status: "unknown", textKey: "security.audit.dormant.no_access", fix: { screen: "usage_access" },
        });
    } else if (!a.usageRead) {
        out.dormant.push({ id: "dormant_unread", status: "unknown", textKey: "security.audit.dormant.unread" });
    } else {
        const nowMs = now.getTime();
        out.dormant = byStatusThenName(user.flatMap((app) => {
            if (!app.sensitive.length || app.lastUsedMs === null || app.firstInstallMs === null) return [];
            const idleMs = nowMs - Math.max(app.lastUsedMs, app.firstInstallMs);
            if (idleMs < DORMANT_DAYS * DAY_MS) return [];
            return [appFinding("dormant", app, "review", "security.audit.dormant.line", {
                days: Math.floor(idleMs / DAY_MS), groups: groupLabels(app.sensitive, t),
            })];
        }));
        if (!out.dormant.length) out.dormant.push(emptyFinding("dormant", full, { days: DORMANT_DAYS }));
    }

    out.system = byStatusThenName(a.apps.filter((app) => app.system).map((app) => {
        const what = [accessLabels(app.accesses, t), groupLabels(app.sensitive, t)].filter(Boolean).join(", ");
        const status = auditRule(app.source, app.accesses) ? "fix" : "review";
        return appFinding(SYSTEM_SECTION, app, status, "security.audit.system.line", { what });
    }));
    if (!out.system.length) out.system.push(emptyFinding(SYSTEM_SECTION, full));
    return out;
}

/** The title of a finding's card: the app's name, else the kind of the line (none, partial, access, unread). */
export function auditTitle(f: Finding, t: Translate): string {
    const app = f.textParams?.app;
    if (app !== undefined) return String(app);
    return t(`security.audit.heading.${f.id.slice(f.id.indexOf("_") + 1)}`);
}

/**
 * The line that says the list is partial, from the visibility gate's
 * mode: null for a full view; the option turned off links to its switch.
 */
export function visibilityLine(v: PackageVisibilityMode): { key: string; link?: string } | null {
    switch (v) {
        case "full":
            return null;
        case "option_off":
            return { key: "security.audit.visibility.option_off", link: PERMISSIONS_OPTIONS_ROUTE };
        case "removed":
            return { key: "security.audit.visibility.removed" };
        case "partial":
            return { key: "security.audit.visibility.partial" };
    }
}
