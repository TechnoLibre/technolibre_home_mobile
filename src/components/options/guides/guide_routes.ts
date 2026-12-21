/**
 * Addresses of the two guides, opened from Options › Sécurité & appareil,
 * and the earlier addresses they had under Ressources › Matériel. An
 * earlier address keeps opening its guide: the router reads LEGACY_GUIDE_ROUTES
 * and puts the guide's address in its place (routes.ts, ContentComponent).
 */

/** The repair guide. */
export const REPAIR_GUIDE_ROUTE = "/options/guides/repair";

/** The free-system guide. */
export const FREE_OS_GUIDE_ROUTE = "/options/guides/free-os";

/** Each earlier guide address, with the address that replaces it. */
export const LEGACY_GUIDE_ROUTES: Readonly<Record<string, string>> = {
    "/options/resources/hardware/repair": REPAIR_GUIDE_ROUTE,
    "/options/resources/hardware/free-os": FREE_OS_GUIDE_ROUTE,
};
