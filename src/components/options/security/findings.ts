import type { SettingsScreen } from "../../../plugins/securityPlugin";

/**
 * The shape every security check gives its page: findings, each with a
 * status, a text and the ways to act on it. A page of findings
 * (security_findings_page.ts) renders them the same way whatever the check.
 */

/**
 * OK, to fix, unknown, or to review: the four words a finding shows.
 * « To review » lists what no risk rule covers, outside the score.
 */
export type CheckStatus = "ok" | "fix" | "unknown" | "review";

/**
 * One line of a check. Its title is <page prefix>.<id>.title; its text is
 * `textKey` with `textParams`. `fix` names the settings screen that changes
 * the setting: the page offers it on a finding that is not OK, and on an OK
 * one with `verify`. `grant` asks for the permission that lets the check
 * read more; `link` opens an in-app page that explains more.
 */
export interface Finding<Id extends string = string> {
    id: Id;
    status: CheckStatus;
    textKey: string;
    textParams?: Record<string, string | number>;
    fix?: { screen: SettingsScreen; packageName?: string };
    verify?: boolean;
    grant?: "location";
    link?: { url: string; labelKey: string };
}

export interface CheckCounts {
    ok: number;
    fix: number;
    unknown: number;
}

/** The score of a check: its findings OK, to fix and unknown; « To review » is left out. */
export function countFindings(findings: readonly Finding[]): CheckCounts {
    const counts: CheckCounts = { ok: 0, fix: 0, unknown: 0 };
    for (const f of findings) if (f.status !== "review") counts[f.status]++;
    return counts;
}

/** The findings « To review », counted apart from the score. */
export function countReview(findings: readonly Finding[]): number {
    return findings.filter((f) => f.status === "review").length;
}
