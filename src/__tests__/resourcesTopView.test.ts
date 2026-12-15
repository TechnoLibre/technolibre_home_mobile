import { describe, it, expect } from "vitest";
import {
    DEFAULT_TOP_PERIOD,
    TOP_ROUTE,
    errorText,
    fmtCpuTime,
    fmtDuration,
    networkLabel,
    periodLabel,
    sharePct,
    topFailure,
} from "../components/options/resources/resources_top_view";
import type { AppNetworkUsage } from "../plugins/deviceStatsPlugin";
import { t } from "../i18n";

function app(over: Partial<AppNetworkUsage> = {}): AppNetworkUsage {
    return {
        uid: 10123, kind: "app", packageName: null, label: null, icon: null,
        wifiBytes: 0, mobileBytes: 0, ...over,
    };
}

describe("resources top view helpers", () => {
    it("opens on 24 h at its own route", () => {
        expect(DEFAULT_TOP_PERIOD).toBe("24h");
        expect(TOP_ROUTE).toBe("/options/resources/top");
    });

    it("fmtDuration reads minutes, then hours and padded minutes", () => {
        expect(fmtDuration(59_999)).toBe("< 1 min");
        expect(fmtDuration(12 * 60_000)).toBe("12 min");
        expect(fmtDuration(7_500_000)).toBe("2 h 05 min");
    });

    it("fmtCpuTime reads tenths of seconds, then minutes and seconds, then fmtDuration", () => {
        expect(fmtCpuTime(4_200)).toBe("4.2 s");
        expect(fmtCpuTime(192_000)).toBe("3 min 12 s");
        expect(fmtCpuTime(7_500_000)).toBe("2 h 05 min");
    });

    it("topFailure tells the missing usage access from any other failure", () => {
        expect(topFailure({ code: "no_usage_access" })).toBe("usage_access");
        expect(topFailure(new Error("no_usage_access"))).toBe("usage_access");
        expect(topFailure(new Error("read_failed"))).toBe("error");
        expect(topFailure("x")).toBe("error");
    });

    it("errorText gives the message of an error, else the value as text", () => {
        expect(errorText(new Error("read_failed"))).toBe("read_failed");
        expect(errorText({ message: "bad_period" })).toBe("bad_period");
        expect(errorText("x")).toBe("x");
    });

    it("networkLabel names a row by label, kind, package, then uid", () => {
        expect(networkLabel(app({ label: "Cartes", packageName: "org.example.maps" }))).toBe("Cartes");
        expect(networkLabel(app({ uid: -4, kind: "removed" }))).toBe(t("resources.top.label.removed"));
        expect(networkLabel(app({ uid: -5, kind: "tethering" }))).toBe(t("resources.top.label.tethering"));
        expect(networkLabel(app({ uid: 1000, kind: "system" }))).toBe(t("resources.top.label.system"));
        expect(networkLabel(app({ packageName: "com.example.app" }))).toBe("com.example.app");
        expect(networkLabel(app())).toBe(t("resources.top.label.uid", { uid: 10123 }));
    });

    it("sharePct is a 0-100 share of the largest value", () => {
        expect(sharePct(50, 200)).toBe(25);
        expect(sharePct(5, 0)).toBe(0);
        expect(sharePct(300, 200)).toBe(100);
    });

    it("periodLabel reads the period's button text", () => {
        expect(periodLabel("7d")).toBe(t("resources.top.period_7d"));
        expect(periodLabel("1h")).toBe(t("resources.top.period_1h"));
        expect(periodLabel("24h")).toBe(t("resources.top.period_24h"));
    });
});
