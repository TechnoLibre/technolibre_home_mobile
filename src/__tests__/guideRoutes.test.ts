// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import { SimpleRouter } from "../js/router";
import { routeRedirects, routes } from "../js/routes";
import { ContentComponent } from "../components/content/content_component";
import { FREE_OS_GUIDE_ROUTE, LEGACY_GUIDE_ROUTES, REPAIR_GUIDE_ROUTE } from "../components/options/guides/guide_routes";
import { OptionsRepairGuideComponent } from "../components/options/guides/options_repair_guide_component";
import { OptionsFreeOsGuideComponent } from "../components/options/guides/options_free_os_guide_component";

const OLD_REPAIR = "/options/resources/hardware/repair";
const OLD_FREE_OS = "/options/resources/hardware/free-os";

describe("guide routes", () => {
    const router = new SimpleRouter();

    it("puts both guides under /options/guides, out of Ressources", () => {
        expect(REPAIR_GUIDE_ROUTE).toBe("/options/guides/repair");
        expect(FREE_OS_GUIDE_ROUTE).toBe("/options/guides/free-os");
        expect(router.getComponent(REPAIR_GUIDE_ROUTE).component).toBe(OptionsRepairGuideComponent);
        expect(router.getComponent(FREE_OS_GUIDE_ROUTE).component).toBe(OptionsFreeOsGuideComponent);
    });

    it("sends each earlier address to its guide", () => {
        expect(LEGACY_GUIDE_ROUTES).toEqual({ [OLD_REPAIR]: REPAIR_GUIDE_ROUTE, [OLD_FREE_OS]: FREE_OS_GUIDE_ROUTE });
        expect(routeRedirects).toMatchObject(LEGACY_GUIDE_ROUTES);
    });

    it("redirects only to a routed page, from a path no route claims", () => {
        const pathnames = routes.map((r) => r.pathname);
        for (const [from, to] of Object.entries(routeRedirects)) {
            expect(pathnames, from).not.toContain(from);
            expect(router.getMatchingRoute(to), to).toBe(to);
        }
    });
});

describe("SimpleRouter.redirectOf", () => {
    const router = new SimpleRouter();

    it("gives the new address of an earlier one, its query and hash kept", () => {
        expect(router.redirectOf(OLD_REPAIR)).toBe(REPAIR_GUIDE_ROUTE);
        expect(router.redirectOf(`${OLD_REPAIR}#guide-check-audio`)).toBe(`${REPAIR_GUIDE_ROUTE}#guide-check-audio`);
        expect(router.redirectOf(`${OLD_FREE_OS}?a=1#x`)).toBe(`${FREE_OS_GUIDE_ROUTE}?a=1#x`);
    });

    it("ignores a trailing slash", () => {
        expect(router.redirectOf(`${OLD_FREE_OS}/`)).toBe(FREE_OS_GUIDE_ROUTE);
    });

    it("leaves any other path alone, the new addresses and their prefixes included", () => {
        expect(router.redirectOf(REPAIR_GUIDE_ROUTE)).toBeNull();
        expect(router.redirectOf("/options/resources")).toBeNull();
        expect(router.redirectOf("/options/resources/hardware")).toBeNull();
        expect(router.redirectOf(`${OLD_REPAIR}/more`)).toBeNull();
    });
});

describe("ContentComponent on an earlier address", () => {
    const currentPath = (ContentComponent.prototype as any).currentPath as (this: unknown) => string;
    const host = { router: new SimpleRouter() };

    afterEach(() => history.replaceState(null, "", "/"));

    it("shows the guide and puts its address in the same history entry, state and hash kept", () => {
        history.replaceState({ k: 1 }, "", `${OLD_REPAIR}#guide-check-audio`);
        const length = history.length;
        expect(currentPath.call(host)).toBe(REPAIR_GUIDE_ROUTE);
        expect(location.pathname + location.hash).toBe(`${REPAIR_GUIDE_ROUTE}#guide-check-audio`);
        expect(history.state).toEqual({ k: 1 });
        expect(history.length).toBe(length);
    });

    it("keeps any other address as it is", () => {
        history.replaceState({ k: 2 }, "", `${FREE_OS_GUIDE_ROUTE}#top`);
        expect(currentPath.call(host)).toBe(FREE_OS_GUIDE_ROUTE);
        expect(location.pathname + location.hash).toBe(`${FREE_OS_GUIDE_ROUTE}#top`);
        expect(history.state).toEqual({ k: 2 });
    });
});
