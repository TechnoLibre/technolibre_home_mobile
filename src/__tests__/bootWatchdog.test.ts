import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { transformSync } from "esbuild";
import { JSDOM } from "jsdom";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const HTML = readFileSync(resolve(ROOT, "src", "index.html"), "utf8");

/** The inline scripts of a page (those without src), in document order. */
function inlineScripts(html: string): string[] {
    return [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
}

/**
 * The code of a script with its comments, strings and regex literals
 * blanked: what is left is syntax only, which the token scan reads. A
 * slash starts a regex after an operator, an opening bracket or a comma,
 * as in ES5's grammar for the scripts this page holds.
 */
function syntaxOnly(src: string): string {
    let out = "";
    let i = 0;
    let prev = "";
    while (i < src.length) {
        const c = src[i];
        const next = src[i + 1];
        if (c === "/" && next === "/") {
            while (i < src.length && src[i] !== "\n") i++;
        } else if (c === "/" && next === "*") {
            const end = src.indexOf("*/", i + 2);
            i = end < 0 ? src.length : end + 2;
            out += " ";
        } else if (c === "\"" || c === "'" || (c === "/" && /[(,=:[!&|?{};+\-*%<>~^]|^$/.test(prev))) {
            const quote = c;
            i++;
            let inClass = false;
            while (i < src.length) {
                if (src[i] === "\\") i += 2;
                else if (quote === "/" && src[i] === "[") { inClass = true; i++; }
                else if (quote === "/" && src[i] === "]") { inClass = false; i++; }
                else if (src[i] === quote && !inClass) break;
                else i++;
            }
            i++;
            out += quote === "/" ? "/r/" : "\"\"";
            prev = "x";
        } else {
            out += c;
            i++;
            if (!/\s/.test(c)) prev = c;
        }
    }
    return out;
}

/** The ES2015+ syntax a script holds, by name; esbuild's ES5 lowering would hide most of it. */
const MODERN: [string, RegExp][] = [
    ["let", /\blet\b/],
    ["const", /\bconst\b/],
    ["class", /\bclass\b/],
    ["arrow function", /=>/],
    ["template literal", /`/],
    ["optional chaining", /\?\.(?!\d)/],
    ["nullish coalescing", /\?\?/],
    ["spread or rest", /\.\.\./],
    ["async/await", /\basync\b|\bawait\b/],
    ["for...of", /\bfor\s*\([^)]*\bof\b/],
];

function modernSyntax(src: string): string[] {
    const code = syntaxOnly(src);
    return MODERN.filter(([, re]) => re.test(code)).map(([name]) => name);
}

describe("index.html's inline scripts", () => {
    it("hold no ES2015+ syntax: they must parse on a WebView older than the bundle's target", () => {
        const scripts = inlineScripts(HTML);
        expect(scripts.length).toBeGreaterThanOrEqual(2);
        for (const s of scripts) {
            expect(modernSyntax(s)).toEqual([]);
            // What the scan does not list (destructuring, default parameters, shorthand...) esbuild refuses to lower to ES5
            expect(() => transformSync(s, { loader: "js", target: "es5" })).not.toThrow();
        }
    });

    it("the scan finds each modern form, and none in comments, strings or regexes", () => {
        expect(modernSyntax("var a = b?.c;")).toEqual(["optional chaining"]);
        expect(modernSyntax("var a = b ?? c;")).toEqual(["nullish coalescing"]);
        expect(modernSyntax("var f = (x) => x;")).toEqual(["arrow function"]);
        expect(modernSyntax("let a = 1; const b = `x`;")).toEqual(["let", "const", "template literal"]);
        expect(modernSyntax("f(...a); for (var x of y) {}")).toEqual(["spread or rest", "for...of"]);
        expect(modernSyntax("var a = b ? .5 : c;")).toEqual([]);
        expect(modernSyntax("/* a?.b => `c` */ // let x\nvar s = \"?? =>\" + 'const'; var r = /a?.b/.test(s);")).toEqual([]);
    });

    it("the watchdog comes before the app's module script", () => {
        const watchdog = HTML.indexOf("__bootWatchdog");
        const app = HTML.indexOf("<script type=\"module\"");
        expect(watchdog).toBeGreaterThan(0);
        expect(watchdog).toBeLessThan(app);
    });
});

const WATCHDOG = inlineScripts(HTML).find((s) => s.includes("__bootWatchdog"))!;

const UA_74 = "Mozilla/5.0 (Linux; Android 10; Android SDK built for x86 Build/QSR1.190920.001; wv) AppleWebKit/537.36 "
    + "(KHTML, like Gecko) Version/4.0 Chrome/74.0.3729.185 Mobile Safari/537.36";
const UA_130 = UA_74.replace("Chrome/74.0.3729.185", "Chrome/130.0.6723.102");

interface Watchdog {
    MIN_CHROME: number;
    chromeMajor(ua: string | undefined): number | null;
    language(nav: unknown): "fr" | "en";
    tooOld(major: number | null): boolean;
    text(lang: string, major: number | null): { message: string; button: string };
    isSyntaxError(ev: unknown): boolean;
    started(): void;
}

/**
 * The watchdog run over the page's own boot screen (a DOM without scripts)
 * and a window of its own: the user agent and language given, timers and
 * error listeners held for the test to fire, location recorded.
 */
function boot(ua: string, language = "fr-CA") {
    const dom = new JSDOM(HTML);
    const document = dom.window.document;
    let hidden = false;
    Object.defineProperty(document, "hidden", { get: () => hidden, configurable: true });
    const timers = new Map<number, { fn: () => void; ms: number }>();
    let nextTimer = 1;
    const errorListeners: ((ev: unknown) => void)[] = [];
    const window: any = {
        navigator: { userAgent: ua, language },
        location: { href: "http://localhost/" },
        setTimeout: (fn: () => void, ms: number) => {
            timers.set(nextTimer, { fn, ms });
            return nextTimer++;
        },
        clearTimeout: (id: number) => timers.delete(id),
        addEventListener: (type: string, fn: (ev: unknown) => void) => {
            if (type === "error") errorListeners.push(fn);
        },
    };
    new Function("window", "document", WATCHDOG)(window, document);
    const wd: Watchdog = window.__bootWatchdog;
    return {
        wd,
        window,
        document,
        timers,
        setHidden: (v: boolean) => { hidden = v; },
        /** Fires the timers queued so far that wait `ms`. */
        fire(ms: number) {
            for (const [id, t] of [...timers]) {
                if (t.ms === ms) {
                    timers.delete(id);
                    t.fn();
                }
            }
        },
        syntaxError: () => errorListeners.forEach((fn) => fn({ message: "Uncaught SyntaxError: Unexpected token ?", error: { name: "SyntaxError" } })),
        warning: () => document.getElementById("boot-webview"),
        stepRow: () => document.getElementById("boot-step")!.parentElement!,
    };
}

describe("boot watchdog", () => {
    it("asks for the Chrome of Vite's build target", async () => {
        const { resolveConfig } = await import("vite");
        const config = await resolveConfig({ configFile: resolve(ROOT, "vite.config.ts"), mode: "production", logLevel: "silent" }, "build", "production");
        const target = ([] as string[]).concat(config.build.target as string[]);
        const chrome = target.map((t) => /^chrome(\d+)/.exec(t)).find(Boolean);
        expect(chrome).toBeTruthy();
        expect(boot(UA_130).wd.MIN_CHROME).toBe(Number(chrome![1]));
    }, 60_000);

    it("reads the WebView's Chrome major from the user agent", () => {
        const { wd } = boot(UA_130);
        expect(wd.chromeMajor(UA_74)).toBe(74);
        expect(wd.chromeMajor(UA_130)).toBe(130);
        expect(wd.chromeMajor("Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0")).toBeNull();
        expect(wd.chromeMajor("")).toBeNull();
        expect(wd.chromeMajor(undefined)).toBeNull();
    });

    it("tells to update only a known Chrome under the minimum", () => {
        const { wd } = boot(UA_130);
        expect(wd.tooOld(74)).toBe(true);
        expect(wd.tooOld(wd.MIN_CHROME - 1)).toBe(true);
        expect(wd.tooOld(wd.MIN_CHROME)).toBe(false);
        expect(wd.tooOld(null)).toBe(false);
    });

    it("speaks French on a French phone, English otherwise", () => {
        const { wd } = boot(UA_130);
        expect(wd.language({ language: "fr-CA" })).toBe("fr");
        expect(wd.language({ language: "FR" })).toBe("fr");
        expect(wd.language({ languages: ["fr-FR"] })).toBe("fr");
        expect(wd.language({ language: "en-US" })).toBe("en");
        expect(wd.language({ language: "es-ES" })).toBe("en");
        expect(wd.language(undefined)).toBe("en");
        const min = wd.MIN_CHROME;
        expect(wd.text("fr", 74)).toEqual({
            message: `Votre WebView (version 74) est trop ancien pour cette app. Mettez à jour « Android System WebView » (version ${min} minimum) depuis le Play Store.`,
            button: "Ouvrir le Play Store",
        });
        expect(wd.text("en", 74)).toEqual({
            message: `Your WebView (version 74) is too old for this app. Update “Android System WebView” (version ${min} or later) from the Play Store.`,
            button: "Open the Play Store",
        });
    });

    it("knows a script that did not parse", () => {
        const { wd } = boot(UA_130);
        expect(wd.isSyntaxError({ error: { name: "SyntaxError" } })).toBe(true);
        expect(wd.isSyntaxError({ message: "Uncaught SyntaxError: Unexpected token ?" })).toBe(true);
        expect(wd.isSyntaxError({ message: "Uncaught TypeError: x is undefined", error: { name: "TypeError" } })).toBe(false);
        expect(wd.isSyntaxError({})).toBe(false);
    });

    it("an old WebView whose bundle does not parse gets the message in place of « Démarrage… », at once", () => {
        const b = boot(UA_74);
        expect(b.warning()).toBeNull();
        b.syntaxError();
        const warning = b.warning()!;
        expect(warning.getAttribute("role")).toBe("alert");
        expect(warning.querySelector("p")!.textContent).toBe(b.wd.text("fr", 74).message);
        expect(warning.querySelector("button")!.textContent).toBe("Ouvrir le Play Store");
        expect(b.stepRow().style.display).toBe("none");
        // A second error leaves one message
        b.syntaxError();
        expect(b.document.querySelectorAll("#boot-webview")).toHaveLength(1);
    });

    it("an old WebView that never starts gets it after 10 s, in English on an English phone", () => {
        const b = boot(UA_74, "en-US");
        expect([...b.timers.values()].map((t) => t.ms)).toEqual([10000]);
        b.fire(10000);
        expect(b.warning()!.querySelector("button")!.textContent).toBe("Open the Play Store");
    });

    it("its button opens the Play Store app, and the store's web page where there is none", () => {
        const b = boot(UA_74);
        b.syntaxError();
        const button = b.warning()!.querySelector("button")!;
        button.click();
        expect(b.window.location.href).toBe("market://details?id=com.google.android.webview");
        b.fire(1500);
        expect(b.window.location.href).toBe("https://play.google.com/store/apps/details?id=com.google.android.webview");
        // The Play Store opened: the app went to the background, no second page
        button.click();
        b.setHidden(true);
        b.fire(1500);
        expect(b.window.location.href).toBe("market://details?id=com.google.android.webview");
    });

    it("a started bundle cancels the watchdog and takes back a message of a slow start", () => {
        const b = boot(UA_74);
        b.fire(10000);
        expect(b.warning()).not.toBeNull();
        b.wd.started();
        expect(b.warning()).toBeNull();
        expect(b.stepRow().style.display).toBe("flex");
        b.syntaxError();
        expect(b.warning()).toBeNull();
        const early = boot(UA_74);
        early.wd.started();
        expect(early.timers.size).toBe(0);
    });

    it("a WebView at the minimum or newer is never told to update", () => {
        const b = boot(UA_130);
        b.syntaxError();
        b.fire(10000);
        expect(b.warning()).toBeNull();
        expect(b.stepRow().style.display).toBe("flex");
    });

    it("the bundle tells the watchdog it runs, first thing after its imports", () => {
        const app = readFileSync(resolve(ROOT, "src", "js", "app.ts"), "utf8");
        const call = app.indexOf("__bootWatchdog?.started()");
        expect(call).toBeGreaterThan(app.lastIndexOf("\nimport "));
        expect(call).toBeLessThan(app.indexOf("\nfunction setBootStep"));
    });
});
