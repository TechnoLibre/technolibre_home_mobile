import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

/**
 * Each page that saves a new password offers the leaked password check
 * once the save succeeded and before it leaves: a source check of the six
 * call sites, as mounting each page needs its whole service stack.
 */
const SITES = [
    ["src/components/applications/add/applications_add_component.ts", "appService.add(", "window.history.back()"],
    ["src/components/applications/edit/applications_edit_component.ts", "appService.edit(", "window.history.back()"],
    ["src/components/applications/pair/applications_pair_component.ts", "checkAndStoreChatPassword(", "this.leave()"],
    ["src/components/applications/pair/applications_pair_component.ts", "loginPair(", "this.leave()"],
    ["src/components/servers/add/servers_add_component.ts", "serverService.add(", "window.history.back()"],
    ["src/components/servers/edit/servers_edit_component.ts", "serverService.edit(", "window.history.back()"],
] as const;

describe("the offer at save", () => {
    it.each(SITES)("%s offers the check after %s, before it leaves", (file, save, leave) => {
        const src = readFileSync(file, "utf8");
        const saved = src.indexOf(save);
        expect(saved, save).toBeGreaterThan(0);
        const offer = src.indexOf("offerPwnedCheck(", saved);
        expect(offer, "offerPwnedCheck after the save").toBeGreaterThan(saved);
        expect(offer, "offerPwnedCheck before leaving").toBeLessThan(src.indexOf(leave, saved));
    });
});
