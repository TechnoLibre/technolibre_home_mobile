import { describe, expect, it } from "vitest";
import { isShareCancelled } from "../services/share/shareCancel";

describe("isShareCancelled", () => {
  it("is true for the plugin's cancel code and for the chooser's closing message", () => {
    expect(isShareCancelled({ code: "CANCELLED" })).toBe(true);
    expect(isShareCancelled({ message: "Share canceled" })).toBe(true);
    expect(isShareCancelled(new Error("Share canceled"))).toBe(true);
  });

  it("is false for any other failure", () => {
    expect(isShareCancelled(new Error("x"))).toBe(false);
    expect(isShareCancelled(null)).toBe(false);
    expect(isShareCancelled(undefined)).toBe(false);
  });
});
