import { describe, it, expect } from "vitest";
import { ICON_IDS } from "../services/map/mapProfiles";
import { ICON_SVG, iconImageId } from "../components/map/map_view/positionIcons";

describe("position icons", () => {
    it("has one SVG per icon id", () => {
        expect(Object.keys(ICON_SVG).sort()).toEqual([...ICON_IDS].sort());
    });

    it("each SVG is 64x64 and parses", () => {
        for (const id of ICON_IDS) {
            const doc = new DOMParser().parseFromString(ICON_SVG[id], "image/svg+xml");
            const root = doc.documentElement;
            expect(root.nodeName).toBe("svg");
            expect(root.getAttribute("viewBox")).toBe("0 0 64 64");
            expect(root.getAttribute("width")).toBe("96");
            expect(root.getAttribute("height")).toBe("96");
            expect(doc.querySelector("script")).toBeNull();
            expect(ICON_SVG[id]).not.toMatch(/href\s*=/i);
            expect(ICON_SVG[id]).toContain("#2563eb");
        }
    });

    it("prefixes image ids", () => {
        expect(iconImageId("car")).toBe("erplibre-icon-car");
    });
});
