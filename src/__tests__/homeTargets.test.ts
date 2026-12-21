// The targets of the home page's own shortcuts (components/home/home_targets.ts):
// each kind listed from the phone's data, named, opened; a shortcut whose
// target is gone is told from one whose kind could not be read.
import { describe, expect, it, vi } from "vitest";

import {
	openOfTarget,
	ownKindName,
	resolveOwnShortcuts,
	targetChoices,
	type TargetServices,
} from "../components/home/home_targets";
import { OPTIONS_ROWS } from "../components/options/optionsRegistry";
import { t } from "../i18n";
import { joinTarget, OWN_SHORTCUT_KINDS } from "../models/homePrefs";

function services(over: Partial<TargetServices> = {}): TargetServices {
	return {
		noteService: {
			getNotes: async () => [
				{ id: "n1", title: "Courses", archived: false },
				{ id: "n2", title: "", archived: true },
				{ id: "n3", title: "Plan", archived: false },
			] as any,
		},
		tagService: {
			getAllTags: async () => [
				{ id: "t2", name: "Urgent", color: "#000000", parentId: "t1" },
				{ id: "t1", name: "Travail", color: "#000000" },
				{ id: "t3", name: "Achats", color: "#000000" },
			],
		},
		appService: { getApps: async () => [{ url: "https://erp.example.org:8069", username: "demo" }] },
		chatService: {
			conversations: async () => [
				{ configId: "c/1", channelId: 7, channelType: "channel", name: "Général" },
				{ configId: "c/1", channelId: 9, channelType: "chat", name: "", correspondentPartnerId: 5, customChannelName: null },
			] as any,
			repo: {
				partners: async () => [{ partnerId: 5, name: "Camille" }],
				membersBySource: async () => new Map(),
				sourceState: async () => ({ selfPartnerId: 1 }),
			},
		},
		...over,
	};
}

describe("own shortcut targets", () => {
	it("list the notes, the most recent first, an archived one kept but not offered", async () => {
		const c = await targetChoices("note", services());
		expect(c.map((x) => [x.target, x.label, x.offered])).toEqual([
			["n3", "Plan", true],
			["n2", t("label.untitled"), false],
			["n1", "Courses", true],
		]);
		expect(c[1].detail).toBe(t("home_custom.own.archived"));
		expect(c[0].open).toEqual({ url: "/note/n3" });
	});

	it("name a tag after its parents, sorted by that path", async () => {
		const c = await targetChoices("tag", services());
		expect(c.map((x) => x.label)).toEqual(["Achats", "Travail", "Travail › Urgent"]);
		expect(c[2].open).toEqual({ url: "/tags/t2" });
	});

	it("name an Odoo application by its host and account, opened logged in", async () => {
		const [c] = await targetChoices("odoo", services());
		expect(c).toMatchObject({ label: "erp.example.org:8069", detail: "demo" });
		expect(c.target).toBe(joinTarget(["https://erp.example.org:8069", "demo"]));
		expect(c.open).toEqual({ app: { url: "https://erp.example.org:8069", username: "demo" } });
	});

	it("list every row of Options, a developer row not offered, a panel row opened on Options", async () => {
		const c = await targetChoices("options", services());
		expect(c).toHaveLength(OPTIONS_ROWS.length);
		const language = c.find((x) => x.target === "language")!;
		expect(language).toMatchObject({ label: t("options.language"), open: { url: "/options/language" }, offered: true });
		expect(c.find((x) => x.target === "graphic")!.open).toEqual({ url: "/options#graphic" });
		expect(c.find((x) => x.target === "developer")!.offered).toBe(false);
	});

	it("name a conversation as the chat list does, its account and channel in the target", async () => {
		const c = await targetChoices("chat", services());
		expect(c.map((x) => x.label)).toEqual(["Général", "Camille"]);
		expect(c[1].target).toBe("c%2F1/9");
		expect(c[1].open).toEqual({ url: "/chat/c%2F1/9" });
	});

	it("resolve each shortcut: found, missing, or unread when its kind fails, each kind read once", async () => {
		const getNotes = vi.fn(services().noteService.getNotes);
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		const r = await resolveOwnShortcuts(
			[
				{ kind: "note", target: "n1" },
				{ kind: "note", target: "gone" },
				{ kind: "tag", target: "t1" },
			],
			services({
				noteService: { getNotes },
				tagService: { getAllTags: async () => { throw new Error("closed"); } },
			}),
		);
		expect(getNotes).toHaveBeenCalledTimes(1);
		expect(r.get("note:n1")).toMatchObject({ state: "found", choice: { label: "Courses" } });
		expect(r.get("note:gone")).toEqual({ state: "missing" });
		expect(r.get("tag:t1")).toEqual({ state: "unread" });
		warn.mockRestore();
	});

	it("open from the target alone, for a kind not read", () => {
		expect(openOfTarget({ kind: "note", target: "n1" })).toEqual({ url: "/note/n1" });
		expect(openOfTarget({ kind: "tag", target: "t1" })).toEqual({ url: "/tags/t1" });
		expect(openOfTarget({ kind: "options", target: "language" })).toEqual({ url: "/options#language" });
		expect(openOfTarget({ kind: "chat", target: "c%2F1/9" })).toEqual({ url: "/chat/c%2F1/9" });
		expect(openOfTarget({ kind: "odoo", target: joinTarget(["https://h", "u"]) })).toEqual({ app: { url: "https://h", username: "u" } });
	});

	it("name each kind", () => {
		for (const kind of OWN_SHORTCUT_KINDS) expect(ownKindName(kind).trim(), kind).toBeTruthy();
		for (const kind of OWN_SHORTCUT_KINDS.filter((k) => k !== "note")) {
			expect(ownKindName(kind)).not.toBe(`home_custom.own.kind.${kind}`);
			expect(t(`home_custom.own.gone.${kind}`)).not.toBe(`home_custom.own.gone.${kind}`);
		}
	});
});
