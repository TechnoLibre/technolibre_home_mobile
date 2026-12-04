import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { shortRevision, SHORT_HASH_LENGTH } from "../components/options/code/revision";

describe("shortRevision", () => {
    it("cuts a full SHA-1 and SHA-256 commit hash", () => {
        const sha1 = "0123456789abcdef0123456789abcdef01234567";
        const sha256 = "ab".repeat(32);
        expect(shortRevision(sha1)).toBe("0123456789ab");
        expect(shortRevision(sha1.toUpperCase())).toBe("0123456789AB");
        expect(shortRevision(sha256)).toHaveLength(SHORT_HASH_LENGTH);
    });

    it("keeps a branch, a tag and a short hash", () => {
        for (const rev of ["18.0", "main", "v1.8.0", "0123456789ab", ""]) {
            expect(shortRevision(rev)).toBe(rev);
        }
        // 40 characters, but not all hex: a branch name.
        const branch = "release/".padEnd(40, "x");
        expect(branch).toHaveLength(40);
        expect(shortRevision(branch)).toBe(branch);
    });
});

describe("Git URL repository chip", () => {
    const SRC = resolve(dirname(fileURLToPath(import.meta.url)), "..");
    const read = (p: string) => readFileSync(resolve(SRC, p), "utf-8");

    it("shows the short revision and keeps the full one in the title", () => {
        const component = read("components/options/code/options_code_component.ts");
        const start = component.indexOf('class="code-setup__chip-rev"');
        const chipRev = component.slice(start, component.indexOf("/>", start));
        expect(chipRev).toMatch(/t-att-title="proj\.revision"/);
        expect(chipRev).toMatch(/t-esc="'@' \+ this\.shortRevision\(proj\.revision\)"/);
    });

    it("lets the revision shrink and ellipsize, never the name", () => {
        const scss = read("components/options/code/options_code_component.scss");
        const rule = (name: string) => {
            const m = scss.match(new RegExp(`&__${name} \\{([^}]*)\\}`));
            expect(m, name).not.toBeNull();
            return m![1];
        };
        const nameRule = rule("chip-name");
        const revRule = rule("chip-rev");
        expect(nameRule).toMatch(/flex: 0 0 auto;/);
        expect(nameRule).not.toMatch(/min-width: 0;/);
        expect(revRule).toMatch(/flex: 0 1 auto;/);
        expect(revRule).toMatch(/min-width: 0;/);
        expect(revRule).toMatch(/text-overflow: ellipsis;/);
        expect(revRule).toMatch(/white-space: nowrap;/);
    });
});
