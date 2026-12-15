// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the item on the real Owl
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));
vi.mock("../services/openInBrowser");

import { mount } from "@odoo/owl";
import { ApplicationsItemComponent } from "../components/applications/item/applications_item_component";
import { openInBrowser } from "../services/openInBrowser";
import { t } from "../i18n";
import { declsOf, sheet } from "./themeSheets";

/** Owl renders on the next animation frame. */
const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const settle = async () => { for (let i = 0; i < 3; i++) await flush(); };

const open = vi.mocked(openInBrowser);
let host: HTMLElement;
let props: Record<string, any>;
let writeText: ReturnType<typeof vi.fn>;

async function mountItem(url = "erp.example.com") {
    props = {
        app: { url, username: "demo", password: "", database: "" },
        deleteApp: vi.fn(),
        editApp: vi.fn(),
        openApp: vi.fn(),
    };
    await mount(ApplicationsItemComponent as any, host, { props, env: {} } as any);
    await settle();
}

const hit = () => host.querySelector<HTMLButtonElement>("button.app-list__item__url-hit")!;
const dialog = () => host.querySelector<HTMLElement>("[role=dialog]");
const dialogButtons = () => Array.from(dialog()!.querySelectorAll<HTMLButtonElement>("button"));
const status = () => dialog()!.querySelector<HTMLElement>("[role=status]")!.textContent!.trim();

async function touchAddress() {
    hit().click();
    await settle();
}

async function choose(text: string) {
    const button = dialogButtons().find((b) => b.textContent!.trim() === text);
    expect(button, text).toBeTruthy();
    button!.click();
    await settle();
}

beforeEach(() => {
    open.mockReset();
    open.mockResolvedValue(undefined);
    writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    host = document.createElement("div");
    document.body.appendChild(host);
});

afterEach(() => {
    host.remove();
});

describe("ApplicationsItemComponent address", () => {
    it("the address stays a text, with a ≥ 44 px button over it named after it", async () => {
        await mountItem();
        expect(host.querySelector("p.app-list__item__url")!.textContent!.trim()).toBe("erp.example.com");
        expect(hit().getAttribute("type")).toBe("button");
        expect(hit().getAttribute("aria-label")).toBe("Adresse : erp.example.com");
        expect(hit().getAttribute("aria-label")).toBe(t("applications.address.menu", { url: "erp.example.com" }));
        const css = sheet("components/applications/item/applications_item_component.scss");
        expect(declsOf(css, "#applications-component .app-list__item__url-hit")).toMatchObject({
            "min-height": "2.75rem",
            position: "absolute",
            inset: "0",
        });
        expect(declsOf(css, "#applications-component .app-list__item__data")).toMatchObject({ position: "relative" });
    });

    it("touching the address offers open, copy and cancel in a dialog", async () => {
        await mountItem();
        expect(dialog()).toBeNull();
        await touchAddress();
        expect(dialog()!.getAttribute("aria-modal")).toBe("true");
        expect(dialog()!.textContent).toContain("erp.example.com");
        expect(dialogButtons().map((b) => b.textContent!.trim())).toEqual([
            t("applications.address.open"),
            t("applications.address.copy"),
            t("button.cancel"),
        ]);
        const css = sheet("components/applications/item/applications_item_component.scss");
        expect(declsOf(css, ".app-address-dialog__button")).toMatchObject({ "min-height": "3rem" });
    });

    it("open sends https:// + the address and closes the dialog", async () => {
        await mountItem();
        await touchAddress();
        await choose(t("applications.address.open"));
        expect(open).toHaveBeenCalledTimes(1);
        expect(open.mock.calls[0][0]).toBe("https://erp.example.com");
        expect(dialog()).toBeNull();
        expect(props.openApp).not.toHaveBeenCalled();
    });

    it("open refuses an address that cannot open, and says so", async () => {
        await mountItem("javascript:x");
        await touchAddress();
        await choose(t("applications.address.open"));
        expect(open).not.toHaveBeenCalled();
        expect(dialog()).not.toBeNull();
        expect(status()).toBe(t("applications.address.invalid"));
    });

    it("a browser that fails leaves the dialog open with a message", async () => {
        open.mockRejectedValueOnce(new Error("no_app"));
        await mountItem();
        await touchAddress();
        await choose(t("applications.address.open"));
        expect(dialog()).not.toBeNull();
        expect(status()).toBe(t("applications.address.open_failed"));
    });

    it("copy writes the address as shown and says so; a refused clipboard says it could not copy", async () => {
        await mountItem();
        await touchAddress();
        await choose(t("applications.address.copy"));
        expect(writeText).toHaveBeenCalledWith("erp.example.com");
        expect(status()).toBe(t("applications.address.copied"));

        writeText.mockRejectedValueOnce(new Error("denied"));
        await choose(t("applications.address.copy"));
        expect(status()).toBe(t("applications.address.copy_failed"));
        expect(open).not.toHaveBeenCalled();
    });

    it("cancel closes without opening; openApp is never called by the address", async () => {
        await mountItem();
        await touchAddress();
        await choose(t("button.cancel"));
        expect(dialog()).toBeNull();
        expect(open).not.toHaveBeenCalled();
        expect(props.openApp).not.toHaveBeenCalled();
    });

    it("a reopened dialog starts without the last message", async () => {
        await mountItem("javascript:x");
        await touchAddress();
        await choose(t("applications.address.open"));
        await choose(t("button.cancel"));
        await touchAddress();
        expect(status()).toBe("");
    });
});
