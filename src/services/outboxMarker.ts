/**
 * Minimum time between sending a create and a retry that searches
 * its marker: longer than the HTTP read timeout plus Odoo's
 * default limit_time_real (120 s), so a create still running on the server
 * has committed — or been killed — before the search.
 */
export const CREATE_QUIET_WINDOW_MS = 3 * 60 * 1000;

/**
 * Text the app writes in a record it creates, searched to find that record
 * again when the answer to create() was lost.
 */
export function clientMarker(clientUuid: string): string {
  return `erplibre-mobile:${clientUuid}`;
}

/**
 * The block a marker (see clientMarker) takes in an html field the app
 * writes: a record found by its marker is the app's own only when its html
 * holds this exact block, not when the text appears elsewhere in it.
 */
export function clientMarkerBlock(marker: string): string {
  return `<small>${marker}</small>`;
}

/**
 * The paragraph the app writes its marker in: Odoo's d-none class hides it
 * in the web client, the html sanitizer and the editor keep it, and it
 * holds the exact block (clientMarkerBlock) the recovery and the remote
 * deletion look for.
 */
export function hiddenMarkerParagraph(clientUuid: string): string {
  return `<p class="d-none">${clientMarkerBlock(clientMarker(clientUuid))}</p>`;
}

/**
 * The paragraph a marker took in a body written by an older app, shown in
 * Odoo: recognised only, to be swapped for the hidden one (see
 * hideVisibleMarker), never written.
 */
export function visibleMarkerParagraph(clientUuid: string): string {
  return `<p>${clientMarkerBlock(clientMarker(clientUuid))}</p>`;
}

/**
 * html with every exact visible marker paragraph of clientUuid replaced
 * by the hidden one; nothing else of the html moves, so formatting added
 * in Odoo stays. Returns html as is when it holds no visible paragraph.
 */
export function hideVisibleMarker(html: string, clientUuid: string): string {
  return html.split(visibleMarkerParagraph(clientUuid)).join(hiddenMarkerParagraph(clientUuid));
}
