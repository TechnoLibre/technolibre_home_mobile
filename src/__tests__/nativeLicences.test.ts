import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

import {
    LICENCE_FAMILY_TEXTS,
    NATIVE_NOTICES,
    compareVersions,
    familyTextOf,
    groupByLicence,
    type NativeNotice,
} from "../services/licences/nativeLicences";

const read = (path: string) => readFileSync(path, "utf8");

/** The `name = 'value'` of android/variables.gradle. */
function gradleVariables(): Record<string, string> {
    const vars: Record<string, string> = {};
    for (const m of read("android/variables.gradle").matchAll(/^\s*(\w+)\s*=\s*['"]([^'"]+)['"]/gm)) vars[m[1]] = m[2];
    return vars;
}

describe("native licences — drift guard", () => {
    it("lists every implementation dependency of app/build.gradle at its version or newer", () => {
        const vars = gradleVariables();
        const deps = [...read("android/app/build.gradle").matchAll(/^\s*implementation\s+"([^"]+)"/gm)]
            .map((m) => m[1].replace(/\$\{?(\w+)\}?/g, (_, name) => vars[name] ?? `$${name}`));
        expect(deps.length).toBeGreaterThan(10);
        const missing: string[] = [];
        for (const dep of deps) {
            const [group, artifact, version] = dep.split(":");
            const entry = NATIVE_NOTICES.find((n) => n.origin === "maven" && n.name === `${group}:${artifact}`);
            if (!entry || compareVersions(entry.version, version) < 0) {
                missing.push(`${dep} (listed: ${entry?.version ?? "none"})`);
            }
        }
        expect(missing, "run `npm run licences:native` after changing a dependency").toEqual([]);
    });

    it("lists every Capacitor plugin project at its locked version", () => {
        const lock = JSON.parse(read("package-lock.json"));
        const settings = read("android/capacitor.settings.gradle");
        const pkgs = [...settings.matchAll(/projectDir\s*=\s*new File\('\.\.\/node_modules\/((?:@[^/]+\/)?[^/]+)\//g)].map((m) => m[1]);
        expect(pkgs.length).toBe([...settings.matchAll(/^include '/gm)].length);
        for (const pkg of pkgs) {
            const entries = NATIVE_NOTICES.filter((n) => n.origin === "capacitor" && n.name === pkg);
            expect(entries, pkg).toHaveLength(1);
            expect(entries[0].version, pkg).toBe(lock.packages[`node_modules/${pkg}`].version);
        }
        expect(NATIVE_NOTICES.filter((n) => n.origin === "capacitor")).toHaveLength(pkgs.length);
    });

    it("native-code versions follow install-android.sh", () => {
        const install = read("install-android.sh");
        const whisperTag = /^WHISPER_TAG="([^"]+)"/m.exec(install)![1];
        const spmTag = /^SPM_TAG="([^"]+)"/m.exec(install)![1];
        const native = NATIVE_NOTICES.filter((n) => n.origin === "native-code");
        expect(native.find((n) => n.name === "whisper.cpp")?.version).toBe(whisperTag);
        expect(native.find((n) => n.name === "sentencepiece")?.version).toBe(spmTag);
        const following = native.filter((n) => /sentencepiece \S/.test(n.version));
        expect(following.length).toBeGreaterThan(0);
        for (const n of following) {
            expect(/sentencepiece ([^\s)]+)/.exec(n.version)![1], n.name).toBe(spmTag);
        }
    });

    it("every entry has a name, a version and a licence; no name twice", () => {
        for (const n of NATIVE_NOTICES) {
            expect(n.name, JSON.stringify(n)).toBeTruthy();
            expect(n.version, n.name).toBeTruthy();
            expect(n.license, n.name).toBeTruthy();
            expect(["maven", "capacitor", "native-code"]).toContain(n.origin);
        }
        const names = NATIVE_NOTICES.map((n) => n.name);
        expect(new Set(names).size).toBe(names.length);
    });

    it("every licence group shows a text", () => {
        for (const group of groupByLicence(NATIVE_NOTICES)) {
            if (group.license.startsWith("LicenseRef-")) continue;
            const family = LICENCE_FAMILY_TEXTS[group.license];
            const own = group.notices.every((n) => !!n.text);
            expect(typeof family === "string" && family.length > 0 || own, group.license).toBe(true);
        }
    });

    it("every MIT or BSD entry carries its own text, copyright notice included", () => {
        // The family text holds a placeholder where these licences ask the
        // copyright notice to be reproduced: a Maven artifact gets its LICENSE
        // from src/assets/licenses/maven/<groupId>.<artifactId>.txt.
        const notices = NATIVE_NOTICES.filter((n) => /MIT|BSD/.test(n.license));
        expect(notices.length).toBeGreaterThan(0);
        for (const n of notices) expect(n.text ?? "", n.name).toMatch(/Copyright|\(c\)/i);
    });
});

describe("native licences — helpers", () => {
    const notice = (name: string, license: string): NativeNotice => ({ name, version: "1.0", license, url: null, origin: "maven" });

    it("groupByLicence puts LicenseRef groups last and sorts names", () => {
        const groups = groupByLicence([
            notice("zeta", "MIT"),
            notice("google", "LicenseRef-Google-Terms"),
            notice("bare", "LicenseRef-Undeclared"),
            notice("alpha", "MIT"),
            notice("beta", "Apache-2.0"),
            notice("delta", "BSD-3-Clause"),
        ]);
        expect(groups.map((g) => g.license)).toEqual(["Apache-2.0", "BSD-3-Clause", "MIT", "LicenseRef-Google-Terms", "LicenseRef-Undeclared"]);
        expect(groups[2].notices.map((n) => n.name)).toEqual(["alpha", "zeta"]);
    });

    it("compareVersions reads numeric parts left to right, ignoring a leading v and a suffix", () => {
        expect(compareVersions("21.3.0", "21.2.0")).toBeGreaterThan(0);
        expect(compareVersions("1.4.2", "1.4.2")).toBe(0);
        expect(compareVersions("v1.9.6", "1.10.0")).toBeLessThan(0);
        expect(compareVersions("31.1-android", "31.1")).toBe(0);
        expect(compareVersions("1.0.0-beta1", "1.0.0")).toBe(0);
        expect(compareVersions("2.0", "2.0.1")).toBeLessThan(0);
    });

    it("an expression maps to the texts of its ids, a WITH expression to its own file", () => {
        expect(LICENCE_FAMILY_TEXTS["Apache-2.0 WITH LLVM-exception"]).toContain("LLVM Exceptions to the Apache 2.0 License");
        expect(LICENCE_FAMILY_TEXTS["Apache-2.0 WITH LLVM-exception"]).toContain("Apache License");
        expect(LICENCE_FAMILY_TEXTS.MIT).toContain("Permission is hereby granted");
        expect(LICENCE_FAMILY_TEXTS["MPL-2.0"]).toContain("Mozilla Public License");
        const either = familyTextOf("(MIT OR Apache-2.0)");
        expect(either).toContain("Permission is hereby granted");
        expect(either).toContain("Apache License");
        expect(familyTextOf("LicenseRef-Undeclared")).toBe("");
    });
});
