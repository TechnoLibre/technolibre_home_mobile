import { t } from "../../i18n";
import type { HomeShortcutId } from "../../models/homePrefs";

// @ts-ignore
const LABEL_NOTE: string = import.meta.env.VITE_LABEL_NOTE ?? "Note";

/** The translation key of each shortcut's name, but « notes », named after the build's note label. */
const NAME_KEYS: Readonly<Record<Exclude<HomeShortcutId, "notes">, string>> = {
	new: "label.new",
	calendar: "label.calendar",
	map: "map.title",
	servers: "home.shortcut.servers",
	chat: "label.chat",
	odoo: "label.odoo",
	phone: "label.phone",
	media: "media.title",
};

/** The name of a shortcut, the same on the home page and on the page that arranges them. */
export function homeShortcutName(id: HomeShortcutId): string {
	return id === "notes" ? `${LABEL_NOTE}s` : t(NAME_KEYS[id]);
}
