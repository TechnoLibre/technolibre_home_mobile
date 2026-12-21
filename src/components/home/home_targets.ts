import { getCurrentLocale, t } from "../../i18n";
import type { ApplicationID } from "../../models/application";
import type { ChatChannel } from "../../models/chat";
import type { Note } from "../../models/note";
import type { Tag } from "../../models/tag";
import { displayNameOf } from "../../services/chat/chatNames";
import { OPTIONS_ROWS, OPTIONS_SECTIONS } from "../options/optionsRegistry";
import {
	joinTarget,
	ownShortcutId,
	splitTarget,
	type OwnShortcut,
	type OwnShortcutKind,
} from "../../models/homePrefs";

// @ts-ignore
const LABEL_NOTE: string = import.meta.env.VITE_LABEL_NOTE ?? "Note";

/**
 * The targets an own shortcut of the home page may lead to, read from the
 * phone only: the notes, the tags, the Odoo applications, the rows of
 * Options and the cached chat conversations. No call goes to a server.
 *
 * targetChoices lists the targets of one kind, for the page that adds a
 * shortcut and for resolveOwnShortcuts, which names the shortcuts of the
 * home page and tells those whose target is gone.
 */

/** Where a target leads: a page of the app, or an Odoo application opened logged in. */
export type TargetOpen = { url: string } | { app: ApplicationID };

export interface TargetChoice {
	/** The target as an own shortcut stores it (joinTarget). */
	target: string;
	/** Its name: a note's title, a tag's path, an application's host, a row's title, a conversation's name. */
	label: string;
	/** A second line, "" for none: the account of an application, the section of a row, « Archivée ». */
	detail: string;
	open: TargetOpen;
	/** False for a target kept but not offered for a new shortcut: an archived note, a developer row. */
	offered: boolean;
}

/** The chat reads the targets need: the conversations and what names them. */
export interface ChatTargetSource {
	conversations(): Promise<ChatChannel[]>;
	repo: {
		partners(configId: string): Promise<Array<{ partnerId: number; name?: string | null }>>;
		membersBySource(configId: string): Promise<Map<number, any[]>>;
		sourceState(configId: string): Promise<{ selfPartnerId: number | null }>;
	};
}

/** The services the targets are read from. */
export interface TargetServices {
	noteService: { getNotes(): Promise<Note[]> };
	tagService: { getAllTags(): Promise<Tag[]> };
	appService: { getApps(): Promise<Array<ApplicationID>> };
	chatService: ChatTargetSource;
}

/** The name of a kind of target, the note one after the build's note label. */
export function ownKindName(kind: OwnShortcutKind): string {
	return kind === "note" ? LABEL_NOTE : t(`home_custom.own.kind.${kind}`);
}

/** The host of an application's address, or the address itself when it does not parse. */
export function hostOf(url: string): string {
	try {
		return new URL(url).host || url;
	} catch {
		return url;
	}
}

/** A tag's name after its parents', « › » between them; a loop in the parents stops the path. */
function tagPath(tag: Tag, byId: Map<string, Tag>): string {
	const names = [tag.name];
	const seen = new Set([tag.id]);
	let parent = tag.parentId ? byId.get(tag.parentId) : undefined;
	while (parent && !seen.has(parent.id)) {
		names.unshift(parent.name);
		seen.add(parent.id);
		parent = parent.parentId ? byId.get(parent.parentId) : undefined;
	}
	return names.join(" › ");
}

async function noteChoices(services: TargetServices): Promise<TargetChoice[]> {
	const notes = await services.noteService.getNotes();
	// The most recently created first, as the quick-access notes
	return [...notes].reverse().map((n) => ({
		target: joinTarget([n.id]),
		label: n.title || t("label.untitled"),
		detail: n.archived ? t("home_custom.own.archived") : "",
		open: { url: `/note/${n.id}` },
		offered: !n.archived,
	}));
}

async function tagChoices(services: TargetServices): Promise<TargetChoice[]> {
	const tags = await services.tagService.getAllTags();
	const byId = new Map(tags.map((tag) => [tag.id, tag]));
	const locale = getCurrentLocale();
	return tags
		.map((tag) => ({
			target: joinTarget([tag.id]),
			label: tagPath(tag, byId),
			detail: "",
			open: { url: `/tags/${tag.id}` },
			offered: true,
		}))
		.sort((a, b) => a.label.localeCompare(b.label, locale));
}

async function odooChoices(services: TargetServices): Promise<TargetChoice[]> {
	const apps = await services.appService.getApps();
	return apps.map((app) => ({
		target: joinTarget([app.url, app.username]),
		label: hostOf(app.url),
		detail: app.username,
		open: { app: { url: app.url, username: app.username } },
		offered: true,
	}));
}

async function optionsChoices(): Promise<TargetChoice[]> {
	const sections = new Map(OPTIONS_SECTIONS.map((s) => [s.id, t(s.titleKey)]));
	return OPTIONS_ROWS.map((row) => ({
		target: joinTarget([row.id]),
		label: t(row.titleKey),
		detail: sections.get(row.section) ?? "",
		// A row without a page of its own is shown, unfolded when it is a panel, on Options
		open: { url: row.kind === "route" && row.url ? row.url : `/options#${row.id}` },
		offered: !row.debugOnly,
	}));
}

/** The key of a conversation in conversationNames: its account and channel. */
export function conversationKey(c: Pick<ChatChannel, "configId" | "channelId">): string {
	return joinTarget([c.configId, String(c.channelId)]);
}

/**
 * The name of each conversation as the chat list shows it (displayNameOf
 * in the app's language), by conversationKey; each account's partners,
 * members and own partner are read once.
 */
export async function conversationNames(chat: ChatTargetSource, channels: readonly ChatChannel[]): Promise<Map<string, string>> {
	const out = new Map<string, string>();
	for (const configId of new Set(channels.map((c) => c.configId))) {
		const [partners, membersOf, state] = await Promise.all([
			chat.repo.partners(configId),
			chat.repo.membersBySource(configId),
			chat.repo.sourceState(configId),
		]);
		const byPartner = new Map(partners.map((p) => [p.partnerId, p]));
		for (const c of channels.filter((ch) => ch.configId === configId)) {
			out.set(conversationKey(c), displayNameOf(c, membersOf.get(c.channelId) ?? [], byPartner as any, state.selfPartnerId, getCurrentLocale()));
		}
	}
	return out;
}

/** The page of a conversation. */
export function conversationUrl(configId: string, channelId: number | string): string {
	return `/chat/${encodeURIComponent(configId)}/${channelId}`;
}

async function chatChoices(services: TargetServices): Promise<TargetChoice[]> {
	const channels = await services.chatService.conversations();
	const names = await conversationNames(services.chatService, channels);
	// Grouped by account, as the names are read
	const configIds = [...new Set(channels.map((c) => c.configId))];
	return configIds.flatMap((configId) => channels.filter((c) => c.configId === configId).map((c) => ({
		target: conversationKey(c),
		label: names.get(conversationKey(c)) ?? "",
		detail: "",
		open: { url: conversationUrl(configId, c.channelId) },
		offered: true,
	})));
}

/** The targets of a kind, in the order the page offers them. */
export function targetChoices(kind: OwnShortcutKind, services: TargetServices): Promise<TargetChoice[]> {
	switch (kind) {
		case "note": return noteChoices(services);
		case "tag": return tagChoices(services);
		case "odoo": return odooChoices(services);
		case "options": return optionsChoices();
		case "chat": return chatChoices(services);
	}
}

/**
 * Where an own shortcut leads, read from its target alone: for a shortcut
 * whose kind could not be read, which still opens. A row of Options goes
 * to Options at that row.
 */
export function openOfTarget(own: OwnShortcut): TargetOpen | null {
	const parts = splitTarget(own.target);
	if (!parts) return null;
	switch (own.kind) {
		case "note": return { url: `/note/${parts[0]}` };
		case "tag": return { url: `/tags/${parts[0]}` };
		case "odoo": return { app: { url: parts[0], username: parts[1] } };
		case "options": return { url: `/options#${parts[0]}` };
		case "chat": return { url: conversationUrl(parts[0], parts[1]) };
	}
}

/**
 * What became of an own shortcut's target: `found` with its choice,
 * `missing` when its kind was read and the target is not in it (a note
 * deleted, an application removed…), `unread` when its kind could not be
 * read, the shortcut then named after its kind.
 */
export type ResolvedTarget =
	| { state: "found"; choice: TargetChoice }
	| { state: "missing" }
	| { state: "unread" };

/**
 * The resolution of each own shortcut, by ownShortcutId. Each kind is read
 * once, only when a shortcut has it; a kind whose read fails leaves its
 * shortcuts `unread`, never `missing`, so that a passing failure never
 * offers to remove a shortcut that still leads somewhere.
 */
export async function resolveOwnShortcuts(
	owns: readonly OwnShortcut[],
	services: TargetServices,
): Promise<Map<string, ResolvedTarget>> {
	const kinds = [...new Set(owns.map((o) => o.kind))];
	const read = await Promise.all(
		kinds.map((kind) =>
			targetChoices(kind, services).then(
				(choices) => new Map(choices.map((c) => [c.target, c])),
				(e) => {
					console.warn(`[home] ${kind} shortcuts not read:`, e instanceof Error ? e.message : typeof e);
					return null;
				},
			),
		),
	);
	const byKind = new Map(kinds.map((kind, i) => [kind, read[i]]));
	const out = new Map<string, ResolvedTarget>();
	for (const own of owns) {
		const choices = byKind.get(own.kind);
		const choice = choices?.get(own.target);
		out.set(ownShortcutId(own), !choices ? { state: "unread" } : choice ? { state: "found", choice } : { state: "missing" });
	}
	return out;
}
