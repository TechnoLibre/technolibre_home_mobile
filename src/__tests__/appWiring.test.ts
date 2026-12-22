import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const APP = readFileSync("src/js/app.ts", "utf8");

/** The body of the first `App.addListener("resume", …)` call that holds `needle`, or "" without one. */
function resumeListenerWith(needle: string): string {
    let from = 0;
    for (;;) {
        const at = APP.indexOf('App.addListener("resume"', from);
        if (at < 0) return "";
        const end = APP.indexOf("});", at);
        const body = APP.slice(at, end < 0 ? undefined : end);
        if (body.includes(needle)) return body;
        from = at + 1;
    }
}

describe("app.ts wiring of the security log", () => {
    it("builds the log and the scan journal", () => {
        expect(APP).toContain("new SecurityLogService(db)");
        expect(APP).toContain("new ScanJournal(");
    });

    it("watches the scans and reads them again at boot and at each resume", () => {
        expect(APP).toContain("scanJournal.watch()");
        expect(APP).toContain("scanJournal.reconcile()");
        expect(resumeListenerWith("scanJournal.reconcile()")).not.toBe("");
    });

    it("puts both in the env", () => {
        const env = /const env = \{([^}]*)\}/.exec(APP);
        expect(env).not.toBeNull();
        const names = env![1].split(",").map((s) => s.trim());
        expect(names).toContain("securityLog");
        expect(names).toContain("scanJournal");
    });
});

describe("app.ts wiring of the phone changes", () => {
    it("drains the phone changes at boot and at each resume", () => {
        expect(APP.split("syncDeviceChanges(SecurityPlugin, securityLog)").length - 1).toBeGreaterThanOrEqual(2);
        expect(resumeListenerWith("syncDeviceChanges(SecurityPlugin, securityLog)")).not.toBe("");
    });

    it("gives the alerts their texts in the app's language", () => {
        expect(APP).toContain("SecurityPlugin.setAlertTexts(alertTexts(t))");
    });
});

describe("app.ts wiring of the app events", () => {
    it("builds the event log and hands it to the pairing and the renewal", () => {
        expect(APP).toContain("new AppEventLog(securityLog, db)");
        expect(APP).toContain("pairingService.events = securityEvents");
        expect(APP).toContain("keyRenewalService.events = securityEvents");
    });

    it("writes the refused unlocks kept before the database opened, then each one as it comes", () => {
        expect(APP).toContain("setBiometryFlusher(");
        expect(APP).toContain("securityEvents.flushBiometry()");
    });

    it("puts the event log in the env", () => {
        const env = /const env = \{([^}]*)\}/.exec(APP);
        expect(env![1].split(",").map((s) => s.trim())).toContain("securityEvents");
    });
});
