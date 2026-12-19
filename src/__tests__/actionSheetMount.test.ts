// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the sheet on the real Owl
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));

import { Component, mount, useState, xml } from "@odoo/owl";
import { ActionSheetComponent } from "../components/action_sheet/action_sheet_component";
import { t } from "../i18n";

let host: HTMLElement;
let app: { destroy(): void } | null;
let onChoose: ReturnType<typeof vi.fn>;
let onClose: ReturnType<typeof vi.fn>;

/** Owl renders on the next animation frame. */
const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const settle = async () => {
    await flush();
    await flush();
};

const GROUPS = [
    {
        title: "Partager",
        status: { tone: "pending", text: "En attente", detail: null },
        actions: [
            { id: "a", label: "Action A", icon: "📤", hint: "Un fichier" },
            { id: "b", label: "Action B", icon: "📋" },
            { id: "off", label: "Indisponible", icon: "⛔", disabled: true },
        ],
    },
    { title: null, actions: [{ id: "delete", label: "Supprimer", icon: "🗑️", danger: true }] },
];

/** What Parent mounts: the groups and the lines of the sheet, set before each mount. */
let sheetGroups: any[] = GROUPS;
let sheetLines: string[] | undefined;

/** The screen that shows the sheet: it drops it on onClose, as a caller does. */
class Parent extends Component {
    static components = { ActionSheetComponent };
    static props = {};
    static template = xml`
    <div>
      <ActionSheetComponent t-if="state.open" title="'Trace du matin'" subtitle="'2,4 km'" text="'Un texte'"
                            groups="groups" lines="sheetLines" onChoose.bind="choose" onClose.bind="closed"/>
    </div>`;

    state = useState({ open: true });
    groups = sheetGroups;
    sheetLines = sheetLines;

    choose(id: string) {
        onChoose(id);
    }

    closed() {
        onClose();
        this.state.open = false;
    }
}

/** The popstate of the sheet's back over its own history entry. */
function popSheetEntry() {
    const rest = { ...(window.history.state ?? {}) };
    delete rest.actionSheet;
    window.history.replaceState(rest, "");
    window.dispatchEvent(new PopStateEvent("popstate", { state: rest }));
}

const panel = () => host.querySelector<HTMLElement>(".chat-sheet__panel")!;
const items = () => [...host.querySelectorAll<HTMLElement>('[role="menuitem"]')];
const item = (id: string) => host.querySelector<HTMLElement>(`[role="menuitem"][data-id="${id}"]`)!;

/** Closes the sheet one way; every way but back goes back over the entry, whose popstate follows. */
function close(how: string) {
    if (how === "cancel") host.querySelector<HTMLElement>(".action-sheet__cancel")!.click();
    else if (how === "shade") {
        const shade = host.querySelector<HTMLElement>(".action-sheet")!;
        shade.dispatchEvent(new Event("pointerdown", { bubbles: true }));
        shade.click();
    } else if (how === "escape") document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    if (how !== "back") expect(window.history.back).toHaveBeenCalledTimes(1);
    popSheetEntry();
}

/** Mounts Parent on `host`, reading sheetGroups and sheetLines. */
async function mountParent() {
    const c: any = await mount(Parent as any, host, { env: {} } as any);
    app = { destroy: () => c.__owl__.app.destroy() };
    await flush();
}

/** Destroys the sheet mounted by beforeEach, then mounts it again with the current sheetGroups and sheetLines. */
async function remount() {
    app?.destroy();
    host.replaceChildren();
    window.history.replaceState({}, "");
    await mountParent();
}

beforeEach(async () => {
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => (k === "app_lang" ? "fr" : null),
        setItem: () => {},
        removeItem: () => {},
    });
    vi.spyOn(window.history, "back").mockImplementation(() => {});
    window.history.replaceState({}, "");
    host = document.createElement("div");
    document.body.appendChild(host);
    onChoose = vi.fn();
    onClose = vi.fn();
    sheetGroups = GROUPS;
    sheetLines = undefined;
    await mountParent();
});

afterEach(() => {
    app?.destroy();
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe("Action sheet", () => {
    it("renders a dialog named by its title, one menuitem per action", async () => {
        expect(panel().getAttribute("role")).toBe("dialog");
        expect(panel().getAttribute("aria-modal")).toBe("true");
        const titleId = panel().getAttribute("aria-labelledby")!;
        expect(document.getElementById(titleId)?.textContent).toBe("Trace du matin");
        expect(document.getElementById(titleId)?.tagName).toBe("H2");
        expect(host.textContent).toContain("2,4 km");
        expect(host.textContent).toContain("Un texte");
        expect(items().map((b) => b.dataset.id)).toEqual(["a", "b", "off", "delete"]);
        expect(items().every((b) => b.getAttribute("role") === "menuitem")).toBe(true);
        expect(item("a").querySelector(".action-sheet__hint")?.textContent).toBe("Un fichier");
        expect(item("a").querySelector('[aria-hidden="true"]')?.textContent).toBe("📤");
        expect(item("off").getAttribute("aria-disabled")).toBe("true");
        expect(host.querySelector(".action-sheet__group-title")?.textContent).toBe("Partager");
        expect(host.querySelector(".action-sheet__cancel")?.textContent).toBe(t("button.cancel"));
    });

    it("a group titled null draws a separator, danger adds the danger class", async () => {
        expect(host.querySelector(".action-sheet__separator")).not.toBeNull();
        expect(host.querySelectorAll(".action-sheet__group-title")).toHaveLength(1);
        expect(item("delete").classList.contains("action-sheet__item--danger")).toBe(true);
        expect(item("a").classList.contains("action-sheet__item--danger")).toBe(false);
    });

    it("onChoose runs inside the tap with the id, only the first choice counts", async () => {
        item("a").click();
        item("b").click(); // no await between the taps
        expect(onChoose.mock.calls).toEqual([["a"]]);
        expect(window.history.back).toHaveBeenCalledTimes(1);
        popSheetEntry();
        await settle();
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(host.querySelector(".action-sheet")).toBeNull();
    });

    it("a disabled action is not chosen", async () => {
        item("off").click();
        expect(onChoose).not.toHaveBeenCalled();
        expect(window.history.back).not.toHaveBeenCalled();
        item("b").click();
        expect(onChoose.mock.calls).toEqual([["b"]]);
    });

    it.each(["cancel", "shade", "escape", "back"])("closes by %s and calls onClose once with the popstate", async (how) => {
        close(how);
        await settle();
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(onChoose).not.toHaveBeenCalled();
        expect(host.querySelector(".action-sheet")).toBeNull();
    });

    it("a tap that began on the panel and ends on the shade does not close", async () => {
        panel().dispatchEvent(new Event("pointerdown", { bubbles: true }));
        host.querySelector<HTMLElement>(".action-sheet")!.click();
        expect(window.history.back).not.toHaveBeenCalled();
    });

    it("the status row of a group is shown and not focusable", async () => {
        const status = host.querySelector<HTMLElement>(".action-sheet__status")!;
        expect(status).not.toBeNull();
        expect(status.textContent).toContain("En attente");
        expect(status.hasAttribute("tabindex")).toBe(false);
        expect(status.tagName).not.toBe("BUTTON");
        expect(status.querySelector("button, [tabindex]")).toBeNull();
        expect(status.querySelector(".action-sheet__dot--pending")).not.toBeNull();
        expect(host.querySelectorAll(".action-sheet__status")).toHaveLength(1);
    });

    it("a status with an action is a 44 px menu item that chooses its id; lines are a list", async () => {
        sheetGroups = [{
            title: "Odoo",
            status: { tone: "pending", text: "En attente", detail: null, actionId: "why", actionHint: "Pourquoi, et que faire" },
            actions: [],
        }];
        sheetLines = ["Une cause.", "Une autre."];
        await remount();
        const status = host.querySelector<HTMLElement>(".action-sheet__status--action")!;
        expect(status.tagName).toBe("BUTTON");
        expect(status.getAttribute("role")).toBe("menuitem");
        expect(status.dataset.id).toBe("why");
        expect(status.textContent).toContain("Pourquoi, et que faire");
        expect([...host.querySelectorAll(".action-sheet__lines li")].map((li) => li.textContent)).toEqual(["Une cause.", "Une autre."]);
        status.click();
        expect(onChoose).toHaveBeenCalledWith("why");
    });
});
