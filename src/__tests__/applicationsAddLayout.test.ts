// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the page on the real Owl
vi.mock("@odoo/owl", async () => await import("../testing/realOwl"));
vi.mock("../components/heading/heading_component", async () => {
    const { Component, xml } = await import("@odoo/owl");
    class HeadingComponent extends Component {
        static template = xml`<div class="heading-stub"/>`;
    }
    return { HeadingComponent };
});

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { mount } from "@odoo/owl";
import { ApplicationsAddComponent } from "../components/applications/add/applications_add_component";
import { t } from "../i18n";
import { SRC, THEMES, contrast, declsOf, rules, sheet, themeVars } from "./themeSheets";

/** Owl renders on the next animation frame. */
const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const settle = async () => { for (let i = 0; i < 3; i++) await flush(); };

const PAGE_SCSS = "components/applications/add/applications_add_component.scss";
let host: HTMLElement;

async function mountPage() {
    const env = {
        appService: { add: vi.fn(async () => true) },
        syncService: { listDatabases: vi.fn(async () => []), getServerVersion: vi.fn(async () => "") },
        notificationService: { reload: vi.fn() },
    };
    await mount(ApplicationsAddComponent as any, host, { props: {}, env } as any);
    await settle();
}

const $ = <T extends Element = HTMLElement>(sel: string) => host.querySelector<T>(sel);
const manual = () => $<HTMLDetailsElement>("details.app-add__manual-section")!;

/** Opens the manual block as a touch on its summary does: the attribute, then the toggle event. */
async function openManual() {
    manual().open = true;
    manual().dispatchEvent(new Event("toggle"));
    await settle();
}

/** Whether a precedes b in document order. */
const precedes = (a: Node, b: Node) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

beforeEach(() => {
    host = document.createElement("div");
    document.body.appendChild(host);
});

afterEach(() => {
    host.remove();
});

describe("ApplicationsAddComponent layout", () => {
    it("starts with Scanner un QR then Se connecter, before the folded manual block", async () => {
        await mountPage();
        const scan = $("#app-add__pair-scan")!;
        const login = $("#app-add__pair-login")!;
        expect(scan.textContent!.trim()).toBe(t("pairing.add.scan"));
        expect(login.textContent!.trim()).toBe(t("pairing.add.login"));
        expect(precedes(scan, login)).toBe(true);
        expect(precedes(login, manual())).toBe(true);
        expect(manual().open).toBe(false);
        expect(manual().querySelector("summary")!.textContent).toContain(t("app_form.or_manual"));
        expect(manual().querySelector("summary svg.options-icon")).not.toBeNull();
        expect($(".app-add__actions")).toBeNull();
    });

    it("opening the manual block shows the action bar: Annuler, then Ajouter submitting the form", async () => {
        await mountPage();
        await openManual();
        const bar = $(".app-add__actions")!;
        expect(bar).not.toBeNull();
        expect(bar.closest(".app-add__scroll")).toBeNull();
        const buttons = Array.from(bar.querySelectorAll("button"));
        expect(buttons.map((b) => b.id)).toEqual(["app-add__cancel", "app-add__submit"]);
        expect(buttons[0].textContent!.trim()).toBe(t("button.cancel"));
        expect(buttons[1].getAttribute("type")).toBe("submit");
        expect(buttons[1].getAttribute("form")).toBe("app-add__form");
        expect(buttons[1].textContent!.trim()).toBe(t("app_form.add"));

        manual().open = false;
        manual().dispatchEvent(new Event("toggle"));
        await settle();
        expect($(".app-add__actions")).toBeNull();
    });

    it("labels sit above their field", async () => {
        await mountPage();
        for (const id of ["app-add__url", "app-add__username", "app-add__password", "app-add__database"]) {
            const label = $(`label[for="${id}"]`);
            const input = $(`#${id}`);
            expect(label, id).not.toBeNull();
            expect(input, id).not.toBeNull();
            expect(precedes(label!, input!), id).toBe(true);
        }
        const css = sheet(PAGE_SCSS);
        expect(declsOf(css, "#applications-add-component .app-add__form-group > label:not(.options-check)")).toMatchObject({
            display: "block",
            "margin-bottom": "0.375rem",
        });
    });

    it("the eye shows and hides the password", async () => {
        await mountPage();
        const input = $<HTMLInputElement>("#app-add__password")!;
        const eye = $<HTMLButtonElement>("button.password-field__eye")!;
        expect(input.getAttribute("type")).toBe("password");
        expect(eye.getAttribute("type")).toBe("button");
        expect(eye.getAttribute("aria-pressed")).toBe("false");
        expect(eye.getAttribute("aria-label")).toBe(t("app_form.show_password"));
        eye.click();
        await settle();
        expect(input.getAttribute("type")).toBe("text");
        expect(eye.getAttribute("aria-pressed")).toBe("true");
        expect(eye.getAttribute("aria-label")).toBe(t("app_form.hide_password"));
        eye.click();
        await settle();
        expect(input.getAttribute("type")).toBe("password");
        const css = sheet("components/password_field/password_field_component.scss");
        expect(declsOf(css, ".password-field__eye")).toMatchObject({ height: "3rem", width: "3rem" });
    });

    it("the password keeps a short line, its long warning behind the help", async () => {
        await mountPage();
        expect($(".app-add__hint")!.textContent!.trim()).toBe(t("app_form.password_short"));
        const help = $<HTMLElement>("#app-add__password-help")!;
        expect(help.textContent!.trim()).toBe(t("pairing.password_warning"));
        expect(help.hidden).toBe(true);
        expect($("button.options-help")!.getAttribute("aria-controls")).toBe("app-add__password-help");
    });

    it("Odoo sync and NTFY are two sibling rows of one card, with SVG icons and « optionnel »", async () => {
        await mountPage();
        const rows = Array.from(host.querySelectorAll<HTMLDetailsElement>(".app-add__optional > details"));
        expect(rows).toHaveLength(2);
        const [sync, ntfy] = rows;
        expect(sync.classList.contains("app-add__sync-section")).toBe(true);
        expect(ntfy.classList.contains("app-add__ntfy-section")).toBe(true);
        expect(ntfy.parentElement!.classList.contains("app-add__sync-section")).toBe(false);
        const titles = [t("app_form.sync_title"), t("app_form.ntfy_title")];
        rows.forEach((row, i) => {
            const summary = row.querySelector("summary")!;
            expect(summary.classList.contains("app-add__optional-row")).toBe(true);
            expect(summary.querySelectorAll("svg.options-icon").length).toBeGreaterThanOrEqual(2);
            expect(summary.textContent).toContain(titles[i]);
            expect(summary.querySelector(".app-add__optional-tag")!.textContent!.trim()).toBe(t("app_form.optional"));
            expect(summary.textContent).not.toMatch(/[☁🔔▼▲]/u);
            expect(row.open).toBe(false);
        });
        expect(ntfy.textContent).toContain(t("app_form.ntfy_hint"));
        const css = sheet(PAGE_SCSS);
        expect(declsOf(css, "#applications-add-component .app-add__optional-row")).toMatchObject({ "min-height": "3.5rem" });
    });

    it("auto-sync is a check row of the shared style", async () => {
        await mountPage();
        const box = $<HTMLInputElement>("#app-add__auto_sync")!;
        expect(box.getAttribute("type")).toBe("checkbox");
        const row = box.closest("label.options-check")!;
        expect(row).not.toBeNull();
        expect(row.textContent!.trim()).toBe(t("label.auto_sync"));
    });

    it("writes no French of its own", () => {
        const source = readFileSync(resolve(SRC, "components/applications/add/applications_add_component.ts"), "utf8");
        for (const s of ["Activée", "Désactivée", "Configurez le même topic", 'value="Ajouter"']) {
            expect(source, s).not.toContain(s);
        }
    });

    it("lays out as a column whose middle scrolls, so the action bar stays above the keyboard", () => {
        const css = sheet(PAGE_SCSS);
        expect(declsOf(css, "#applications-add-component")).toMatchObject({ display: "flex", "flex-direction": "column", height: "100%" });
        expect(declsOf(css, "#applications-add-component .app-add__scroll")).toMatchObject({ "overflow-y": "auto", "min-height": "0" });
        expect(declsOf(css, "#applications-add-component .app-add__actions")).toMatchObject({
            display: "grid",
            "grid-template-columns": "1fr 1fr",
            gap: "0.75rem",
        });
    });

    it("form fields and buttons are 48 px tall", () => {
        const all = rules(sheet(PAGE_SCSS));
        const tall = (re: RegExp) => {
            const found = all.filter((r) => re.test(r.selector));
            expect(found.length, String(re)).toBeGreaterThan(0);
            for (const r of found) expect(r.props.get("min-height"), r.selector).toBe("3rem");
        };
        tall(/app-add__form-group input\[type="?text"?\]$/);
        tall(/app-add__form-group input\[type="?password"?\]$/);
        tall(/app-add__form-group input\[type="?url"?\]$/);
        tall(/app-add__form-group select$/);
        tall(/app-add__autocomplete-btn$/);
        tall(/^#applications-add-component \.app-add__actions button$/);
        tall(/^#applications-add-component \.app-add__pair-actions button$/);
        // The edit page shares the mixin, so its fields get the same height.
        const edit = rules(sheet("components/applications/edit/applications_edit_component.scss"));
        const field = edit.find((r) => /app-edit__form-group input\[type="?text"?\]$/.test(r.selector));
        expect(field?.props.get("min-height")).toBe("3rem");
        const submit = edit.find((r) => /#app-edit__submit$/.test(r.selector));
        expect(submit?.props.get("min-height")).toBe("3rem");
    });

    it.each(THEMES)("%s: text on the accent and on the button surface keeps 4.5:1", (theme) => {
        const v = themeVars(theme);
        expect(contrast(v["--on-accent"], v["--accent-color"])).toBeGreaterThanOrEqual(4.5);
        expect(contrast(v["--text"], v["--surface-btn"])).toBeGreaterThanOrEqual(4.5);
        // The grey « optionnel » and the separator text, on the card and on the page
        expect(contrast(v["--text-greyed-out"], v["--card-bg"])).toBeGreaterThanOrEqual(4.5);
        expect(contrast(v["--text-greyed-out"], v["--background"])).toBeGreaterThanOrEqual(4.5);
    });

    it("the scan button is filled with the accent, the login one with the button surface", () => {
        const css = sheet(PAGE_SCSS);
        expect(declsOf(css, "#applications-add-component #app-add__pair-scan")).toMatchObject({
            "background-color": "var(--accent-color)",
            color: "var(--on-accent)",
        });
        expect(declsOf(css, "#applications-add-component #app-add__pair-login")).toMatchObject({
            "background-color": "var(--surface-btn)",
            color: "var(--text)",
        });
    });
});
