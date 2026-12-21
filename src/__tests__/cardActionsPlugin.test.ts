import { afterEach, describe, expect, it } from "vitest";

import { __clearPluginMocks, __setPluginMock } from "../__mocks__/@capacitor/core";

import { CardActions, cardActionsAvailable } from "../plugins/cardActionsPlugin";

describe("CardActions TS bridge", () => {
    afterEach(() => __clearPluginMocks());

    it("cardActions is unavailable off Android", () => {
        expect(cardActionsAvailable()).toBe(false);
    });

    it("addWifi reaches the CardActions plugin and returns its outcome", async () => {
        const calls: unknown[] = [];
        __setPluginMock("CardActions", {
            addWifi: async (o: unknown) => { calls.push(o); return { outcome: "saved" }; },
        });
        const wifi = { ssid: "Atelier-Exemple", security: "wpa" as const, password: "exemple-secret", hidden: false };
        expect(await CardActions.addWifi(wifi)).toEqual({ outcome: "saved" });
        expect(calls).toEqual([wifi]);
    });

    it("openUrl passes the plugin's rejection code through", async () => {
        __setPluginMock("CardActions", {
            openUrl: async () => { throw Object.assign(new Error("bad_scheme"), { code: "bad_scheme" }); },
        });
        await expect(CardActions.openUrl({ url: "javascript:alert(1)" })).rejects.toMatchObject({ code: "bad_scheme" });
    });
});
