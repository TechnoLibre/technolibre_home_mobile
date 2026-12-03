import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { replaceLine } from "../components/options/code/lineEdit";

describe("replaceLine", () => {
    it("replaces one line and keeps the trailing newline", () => {
        expect(replaceLine("a\nb\nc\n", 1, "B")).toBe("a\nB\nc\n");
    });

    it("keeps a file without trailing newline without one", () => {
        expect(replaceLine("a\nb", 1, "B")).toBe("a\nB");
    });

    it("keeps the CR of a CRLF line", () => {
        expect(replaceLine("a\r\nb\r\n", 0, "A")).toBe("A\r\nb\r\n");
    });

    it("refuses a line outside the file, including the empty last split", () => {
        expect(() => replaceLine("a\nb\n", 2, "x")).toThrow(RangeError);
        expect(() => replaceLine("a\n", -1, "x")).toThrow(RangeError);
    });
});

describe("Code viewer line editing", () => {
    const SRC = resolve(dirname(fileURLToPath(import.meta.url)), "..");
    const component = readFileSync(
        resolve(SRC, "components/options/code/options_code_component.ts"), "utf-8",
    );

    it("opens a line for editing in edit mode, not only over SSH", () => {
        expect(component).not.toMatch(/state\.mode === 'ssh-path' and this\.onEditLine/);
        expect(component).toMatch(/this\.canEditLines and this\.onEditLine/);
        expect(component).toMatch(/get canEditLines\(\): boolean \{\s*return this\.state\.mode === "ssh-path" \|\| this\.state\.isEditable;/);
    });

    it("saves an edit-mode line through the editable copy", () => {
        const save = component.slice(component.indexOf("async onSaveLine("), component.indexOf("onCancelEdit(): void"));
        expect(save).toMatch(/this\._editableSvc\(\)/);
        expect(save).toMatch(/replaceLine\(/);
        expect(save).toMatch(/\.writeFile\(/);
    });
});
