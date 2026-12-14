/**
 * Position marker icons: one self-contained SVG per IconId, drawn seen from
 * above with the front toward the top edge (0 degrees is north). The root
 * carries width/height 96 with a 64x64 viewBox, so MapLibre's addImage with
 * pixelRatio 2 draws it at 48 CSS pixels. The blue fill and white outline read
 * on light and dark tiles.
 */

import type { IconId } from "../../../services/map/mapProfiles";

export const ICON_SVG: Record<IconId, string> = {
    arrow:
        `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 64 64"><g fill="#2563eb" stroke="#ffffff" stroke-width="3" stroke-linejoin="round"><path d="M32 4 L54 58 L32 46 L10 58 Z"/></g></svg>`,
    walker:
        `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 64 64"><g fill="#2563eb" stroke="#ffffff" stroke-width="3" stroke-linejoin="round"><ellipse cx="32" cy="32" rx="20" ry="9"/><circle cx="32" cy="32" r="8"/><path d="M32 4 L40 18 L24 18 Z"/></g></svg>`,
    bike:
        `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 64 64"><g fill="#2563eb" stroke="#ffffff" stroke-width="3" stroke-linejoin="round"><rect x="29" y="4" width="6" height="56" rx="3"/><rect x="14" y="20" width="36" height="6" rx="3"/><ellipse cx="32" cy="36" rx="7" ry="10"/></g></svg>`,
    car:
        `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 64 64"><g fill="#2563eb" stroke="#ffffff" stroke-width="3" stroke-linejoin="round"><rect x="16" y="4" width="32" height="56" rx="12"/><rect x="21" y="14" width="22" height="10" rx="3" fill="#ffffff" stroke="none"/><rect x="21" y="42" width="22" height="8" rx="3" fill="#ffffff" stroke="none"/></g></svg>`,
    truck:
        `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 64 64"><g fill="#2563eb" stroke="#ffffff" stroke-width="3" stroke-linejoin="round"><rect x="18" y="4" width="28" height="16" rx="5"/><rect x="16" y="22" width="32" height="38" rx="3"/></g></svg>`,
    motorcycle:
        `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 64 64"><g fill="#2563eb" stroke="#ffffff" stroke-width="3" stroke-linejoin="round"><rect x="28" y="4" width="8" height="56" rx="4"/><rect x="12" y="16" width="40" height="6" rx="3"/><ellipse cx="32" cy="34" rx="9" ry="12"/></g></svg>`,
    boat:
        `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 64 64"><g fill="#2563eb" stroke="#ffffff" stroke-width="3" stroke-linejoin="round"><path d="M32 4 C48 18 50 40 46 60 L18 60 C14 40 16 18 32 4 Z"/></g></svg>`,
};

/** MapLibre image id of an icon; the prefix keeps it out of fatal map errors. */
export function iconImageId(id: IconId): string {
    return `erplibre-icon-${id}`;
}

const cache = new Map<IconId, Promise<HTMLImageElement>>();

/**
 * Decoded image of an icon, shared between callers. A failed decode drops the
 * cache entry so a later call retries.
 */
export function loadIcon(id: IconId): Promise<HTMLImageElement> {
    const cached = cache.get(id);
    if (cached) {
        return cached;
    }
    const promise = (async () => {
        const img = new Image();
        img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(ICON_SVG[id]);
        await img.decode();
        return img;
    })();
    cache.set(id, promise);
    promise.catch(() => {
        if (cache.get(id) === promise) {
            cache.delete(id);
        }
    });
    return promise;
}
