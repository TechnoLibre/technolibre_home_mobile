import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Capacitor's Cordova compatibility layer (MockCordovaWebViewImpl) turns every
 * activity pause and resume into an evaluateJavascript of
 * window.Capacitor.triggerEvent('pause' | 'resume', 'document'). An intent
 * that reaches MainActivity while the WebView is still loading the app pauses
 * and resumes it before the page defines window.Capacitor: without a guard,
 * each of those evaluations throws "Cannot read properties of undefined
 * (reading 'triggerEvent')" in the console.
 *
 * @capacitor/android 8.6.1 and later evaluate the call only when
 * window.Capacitor.triggerEvent exists. These tests hold the dependency at
 * that floor: the declared range, and the source that is actually installed.
 */
const ROOT = resolve(__dirname, "../..");
const MIN_ANDROID = [8, 6, 1];
const read = (path: string) => readFileSync(resolve(ROOT, path), "utf-8");

/** Lowest version a "^x.y.z" / "~x.y.z" / "x.y.z" range admits, as numbers. */
function rangeFloor(range: string): number[] {
    const match = /^[\^~]?(\d+)\.(\d+)\.(\d+)$/.exec(range.trim());
    if (!match) throw new Error(`unsupported version range: ${range}`);
    return match.slice(1, 4).map(Number);
}

function atLeast(version: number[], floor: number[]): boolean {
    for (let i = 0; i < floor.length; i++) {
        if (version[i] !== floor[i]) return version[i] > floor[i];
    }
    return true;
}

describe("Capacitor document events before the page is ready", () => {
    it("declares @capacitor/android at a version that guards triggerEvent", () => {
        const pkg = JSON.parse(read("package.json"));
        const range = pkg.dependencies["@capacitor/android"];
        expect(atLeast(rangeFloor(range), MIN_ANDROID)).toBe(true);
    });

    it("installs a Cordova layer that skips pages without window.Capacitor", () => {
        const src = read(
            "node_modules/@capacitor/android/capacitor/src/main/java/" +
                "com/getcapacitor/cordova/MockCordovaWebViewImpl.java",
        );
        const body = src.slice(src.indexOf("public void triggerDocumentEvent("));
        const method = body.slice(0, body.indexOf("\n    }"));
        expect(method).toContain("typeof window.Capacitor !== 'undefined'");
        expect(method).toContain("typeof window.Capacitor.triggerEvent === 'function'");
    });

    it("rangeFloor and atLeast compare dotted versions numerically", () => {
        expect(rangeFloor("^8.3.1")).toEqual([8, 3, 1]);
        expect(atLeast([8, 10, 0], MIN_ANDROID)).toBe(true);
        expect(atLeast([8, 6, 0], MIN_ANDROID)).toBe(false);
        expect(atLeast([9, 0, 0], MIN_ANDROID)).toBe(true);
    });
});
