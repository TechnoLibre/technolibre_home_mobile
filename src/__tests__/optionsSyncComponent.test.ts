import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const reminders = vi.hoisted(() => ({ value: { enabled: true, hour: 8, daysBefore: 3 } }));

vi.mock("../services/calendarReminders", () => ({
    reminderSettings: vi.fn(() => ({ ...reminders.value })),
    setReminderSettings: vi.fn((next: typeof reminders.value) => {
        reminders.value = { ...next };
    }),
    scheduleReminders: vi.fn(async () => 0),
}));
vi.mock("../services/attachmentService", () => ({
    attachmentSettings: vi.fn(() => ({ wifiOnly: false, maxMb: null })),
    setAttachmentSettings: vi.fn(),
}));
vi.mock("../services/odoo/httpPolicy", () => ({
    isHttpAllowed: vi.fn(() => false),
    setHttpAllowed: vi.fn(),
}));

import { OptionsSyncComponent, HOURS, clampDays } from "../components/options/sync/options_sync_component";
import { setReminderSettings } from "../services/calendarReminders";

const SOURCE = readFileSync(
    resolve(dirname(fileURLToPath(import.meta.url)), "..", "components", "options", "sync", "options_sync_component.ts"),
    "utf8",
);
/** The markup between the backticks of the component's xml`…`. */
const TEMPLATE = SOURCE.match(/static template = xml`([\s\S]*?)`;/)![1];

/** The order in which each needle first appears in the template; -1 for a missing one. */
const at = (needle: string): number => TEMPLATE.indexOf(needle);

function make() {
    const c = new (OptionsSyncComponent as any)();
    c.setup();
    return c;
}

beforeEach(() => {
    reminders.value = { enabled: true, hour: 8, daysBefore: 3 };
    vi.mocked(setReminderSettings).mockClear();
});

afterEach(() => vi.unstubAllGlobals());

describe("Options › Synchronisation Odoo", () => {
    it.each([
        ["45", 3, 30],
        ["-2", 3, 0],
        ["", 3, 3],
        ["abc", 7, 7],
        ["2.6", 1, 3],
        [12, 0, 12],
    ])("clampDays(%j, %j) is %j", (raw, current, want) => expect(clampDays(raw, current)).toBe(want));

    it("a blank made of spaces keeps the current value", () => {
        expect(clampDays("  ", 4)).toBe(4);
    });

    it("stores a typed days-before clamped to 30", async () => {
        const c = make();
        await c.setReminder("daysBefore", "45");
        expect(setReminderSettings).toHaveBeenLastCalledWith({ enabled: true, hour: 8, daysBefore: 30 });
        expect(c.state.reminders.daysBefore).toBe(30);
        await c.setReminder("daysBefore", "abc");
        expect(setReminderSettings).toHaveBeenLastCalledWith({ enabled: true, hour: 8, daysBefore: 30 });
    });

    it("puts the stored value back into a field typed out of range", async () => {
        const c = make();
        const target = { value: "-2" };
        await c.onDaysChange({ target });
        expect(target.value).toBe("0");
        expect(reminders.value.daysBefore).toBe(0);
    });

    it("the stepper stops at 0 and 30", async () => {
        reminders.value = { enabled: true, hour: 8, daysBefore: 30 };
        const c = make();
        await c.stepDays(1);
        expect(setReminderSettings).toHaveBeenLastCalledWith({ enabled: true, hour: 8, daysBefore: 30 });
        reminders.value = { enabled: true, hour: 8, daysBefore: 0 };
        const d = make();
        await d.stepDays(-1);
        expect(setReminderSettings).toHaveBeenLastCalledWith({ enabled: true, hour: 8, daysBefore: 0 });
        await d.stepDays(1);
        expect(reminders.value.daysBefore).toBe(1);
    });

    it("the field and the + button read their ceiling from the same constant as clampDays", () => {
        expect(make().maxDays).toBe(clampDays("999", 0));
        expect(TEMPLATE).toMatch(/<input type="number" min="0" t-att-max="maxDays"/);
        expect(TEMPLATE).toContain('t-att-disabled="state.reminders.daysBefore >= maxDays"');
        expect(TEMPLATE).not.toMatch(/\b30\b/);
    });

    it("offers the hours 0 to 23", () => expect(HOURS).toEqual([...Array(24).keys()]));

    it("stores the hour chosen in the list as a number", async () => {
        const c = make();
        await c.setReminder("hour", "17");
        expect(setReminderSettings).toHaveBeenLastCalledWith({ enabled: true, hour: 17, daysBefore: 3 });
    });

    it("links to Applications", () => {
        const c = make();
        const urls: string[] = [];
        c.navigate = (url: string) => urls.push(url);
        c.goToApps();
        expect(urls).toEqual(["/applications"]);
        expect(TEMPLATE.match(/<button[^>]*class="options-link-row"/g)).toHaveLength(1);
        expect(TEMPLATE).toMatch(/<button[^>]*class="options-link-row"[^>]*t-on-click="goToApps"/);
        expect(TEMPLATE).toContain("<div class=\"options-link-card\">");
    });

    it("drops the permanent paragraph and the Applications button", () => {
        expect(TEMPLATE).not.toContain("message.sync_config_info");
        expect(TEMPLATE).not.toContain("button.go_to_applications");
        expect(TEMPLATE).not.toContain("t('options.sync_data')");
        expect(TEMPLATE).toContain("t('options.sync.apps_title')");
        expect(TEMPLATE).toContain("t('options.sync.apps_sub')");
        expect(TEMPLATE).toContain("t('options.sync.apps_link')");
        expect(TEMPLATE).toContain("name=\"'database'\"");
        expect(TEMPLATE).toContain("name=\"'next'\"");
        expect(at("options.intro.sync")).toBeLessThan(at("options-link-card"));
    });

    it("groups notes, reminders, attachments and security, each with its ⓘ", () => {
        expect(TEMPLATE.match(/class="options-group"/g)).toHaveLength(4);
        const titles = ["sync.notes_title", "sync.reminders_title", "sync.attachments_title", "sync.security_title"].map((k) =>
            at(`<h4 class="options-group__title" t-esc="t('${k}')"/>`),
        );
        for (const i of titles) expect(i).toBeGreaterThan(-1);
        expect([...titles].sort((a, b) => a - b)).toEqual(titles);
        const helps = [...TEMPLATE.matchAll(/<OptionsHelpComponent\b[^>]*text="t\('([\w.]+)'\)"/g)].map((m) => m[1]);
        expect(helps).toEqual(["sync.all_notes_help", "sync.calendar_reminders_hint", "sync.attachments_hint", "sync.allow_http_hint"]);
        expect(at("options-link-card")).toBeLessThan(titles[0]);
    });

    it("keeps every switch an options-check, its one-line hint under it", () => {
        const boxes = [...TEMPLATE.matchAll(/<label class="options-check">\s*<input type="checkbox"(?:[^>"]|"[^"]*")*\/>\s*<t t-esc="t\('([\w.]+)'\)"\/>\s*<\/label>/g)];
        expect(boxes.map((m) => m[1])).toEqual(["sync.all_notes", "sync.calendar_reminders", "sync.attachments_wifi", "sync.allow_http"]);
        for (const key of ["sync.calendar_reminders_short", "sync.wifi_only_short", "sync.allow_http_short"])
            expect(TEMPLATE).toContain(`<p class="options-check__hint" t-esc="t('${key}')"/>`);
    });

    it("the notes group keeps « Synchroniser toutes les notes », its state line and its server list", () => {
        const group = at("t('sync.notes_title')");
        const box = at('id="options-sync__all-notes"');
        const hint = at('<p class="options-check__hint" id="options-sync__all-notes-hint" t-esc="syncAllHint"/>');
        const picker = at('<label t-if="showServerPicker" class="options-field">');
        expect(group).toBeGreaterThan(-1);
        expect(at("options-link-card")).toBeLessThan(group);
        expect(group).toBeLessThan(box);
        expect(box).toBeLessThan(hint);
        expect(hint).toBeLessThan(picker);
        expect(picker).toBeLessThan(at('id="options-sync__all-notes-server"'));
        expect(at('id="options-sync__all-notes-server"')).toBeLessThan(at("t('sync.reminders_title')"));
    });

    it("asks the hour in a list and the days with − and + side by side", () => {
        expect(TEMPLATE).toMatch(/<div t-if="state.reminders.enabled" class="options-pair">/);
        expect(TEMPLATE).toMatch(/<select(?:[^>"]|"[^"]*")*>\s*<option t-foreach="hours"/);
        expect(TEMPLATE).toContain("t('sync.hour_option', { hour })");
        expect(TEMPLATE).toContain("class=\"options-stepper\"");
        expect(TEMPLATE).toContain("t('options.stepper.less', { label: t('sync.calendar_reminders_days') })");
        expect(TEMPLATE).toContain("t('options.stepper.more', { label: t('sync.calendar_reminders_days') })");
        expect(TEMPLATE).toContain("t('sync.calendar_reminders_hour')");
    });

    it("the largest file is a number field followed by its unit, blank reads « no limit »", () => {
        expect(TEMPLATE).toContain("class=\"options-suffix\"");
        expect(TEMPLATE).toContain("t-att-placeholder=\"t('sync.no_limit')\"");
        expect(TEMPLATE).toContain("t-esc=\"t('sync.mb')\"");
        expect(TEMPLATE).toContain("t('sync.attachments_max')");
    });
});
