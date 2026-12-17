import { describe, it, expect } from "vitest";
import {
  clientMarker, clientMarkerBlock, hiddenMarkerParagraph, hideVisibleMarker, visibleMarkerParagraph,
} from "../services/outboxMarker";

describe("outboxMarker", () => {
  it("writes the marker in a paragraph Odoo hides, holding the exact block", () => {
    expect(hiddenMarkerParagraph("u-1")).toBe('<p class="d-none"><small>erplibre-mobile:u-1</small></p>');
    expect(hiddenMarkerParagraph("u-1")).toContain(clientMarkerBlock(clientMarker("u-1")));
    expect(visibleMarkerParagraph("u-1")).toBe("<p><small>erplibre-mobile:u-1</small></p>");
  });

  it("swaps only the exact visible marker paragraph, nothing else of the HTML", () => {
    const html = "<p><b>Bold</b></p><ul><li>x</li></ul>\n<p><small>erplibre-mobile:u-1</small></p>";
    expect(hideVisibleMarker(html, "u-1")).toBe('<p><b>Bold</b></p><ul><li>x</li></ul>\n<p class="d-none"><small>erplibre-mobile:u-1</small></p>');
    expect(hideVisibleMarker(html, "u-2")).toBe(html);
    expect(hideVisibleMarker("<p>erplibre-mobile:u-1</p>", "u-1")).toBe("<p>erplibre-mobile:u-1</p>");
  });
});
