import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Capacitor's android.loggingBehavior gates one flag, CapConfig.loggingEnabled,
 * and that flag drives everything Capacitor writes to logcat: Bridge logs each
 * plugin call with its whole "methodData" (Filesystem contents, SecureStorage
 * values), native-bridge.js echoes every call and result through the console
 * (window.Capacitor.isLoggingEnabled), PluginCall.reject logs a stack trace,
 * and BridgeWebChromeClient forwards console.* through the same Logger.
 *
 * "none" turns all of it off; ConsoleLogChromeClient forwards the web console
 * again through android.util.Log. Dropping either half brings back one of the
 * two failures: payloads flooding logcat, or the app's own messages missing.
 */
const ROOT = resolve(__dirname, "../..");
const JAVA = "android/app/src/main/java/ca/erplibre/home";
const read = (path: string) => readFileSync(resolve(ROOT, path), "utf-8");

describe("Capacitor logging on Android", () => {
    it("turns off Capacitor's own logging, plugin payloads included", () => {
        const config = JSON.parse(read("capacitor.config.json"));
        expect(config?.android?.loggingBehavior).toBe("none");
    });

    it("forwards the web console to logcat without Capacitor's Logger", () => {
        const src = read(`${JAVA}/ConsoleLogChromeClient.java`);
        expect(src).toMatch(/extends BridgeWebChromeClient/);
        expect(src).toMatch(/public boolean onConsoleMessage\(ConsoleMessage/);
        expect(src).toMatch(/import android\.util\.Log;/);
        // Logger.* is a no-op under "none": forwarding through it logs nothing.
        expect(src).not.toMatch(/\bLogger\.\w+\(/);
        expect(src).toMatch(/"Capacitor\/Console"/);
        for (const call of ["Log.e(", "Log.w(", "Log.i("]) {
            expect(src).toContain(call);
        }
    });

    it("installs the console client on debuggable builds", () => {
        const src = read(`${JAVA}/MainActivity.java`);
        const onCreate = src.slice(src.indexOf("public void onCreate("));
        const afterSuper = onCreate.slice(onCreate.indexOf("super.onCreate("));
        expect(afterSuper).toMatch(/ApplicationInfo\.FLAG_DEBUGGABLE/);
        expect(afterSuper).toMatch(
            /getWebView\(\)\.setWebChromeClient\(new ConsoleLogChromeClient\(getBridge\(\)\)\)/,
        );
    });
});
