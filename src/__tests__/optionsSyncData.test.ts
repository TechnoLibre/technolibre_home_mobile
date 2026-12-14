import { describe, expect, it } from "vitest";

import { translations as fr } from "../i18n/fr";
import { translations as en } from "../i18n/en";
import { GUIDE_ACTIONS } from "../components/options/sync_data/options_sync_data_component";

const DICTS: Array<[string, Record<string, string>]> = [["fr", fr], ["en", en]];

const DIAGRAM = ["phone", "queue", "odoo", "phone_only", "odoo_only"];

describe("where-is-my-data guide", () => {
    it("explains the actions in a fixed order", () => {
        expect(GUIDE_ACTIONS).toEqual([
            "sync", "offline", "blocked", "delete_everywhere", "forget", "delete_track", "upload_off", "no_server",
        ]);
    });

    it.each(DICTS)("finds every text of the page in %s", (_lang, dict) => {
        const keys = [
            "options.sync_data",
            "heading.sync_data",
            "options.keywords.sync-data",
            "data_map.intro",
            ...DIAGRAM.map((id) => `data_map.diagram.${id}`),
            ...GUIDE_ACTIONS.flatMap((id) => [`data_map.action.${id}.title`, `data_map.action.${id}.text`]),
        ];
        expect(keys.filter((k) => typeof dict[k] !== "string" || !dict[k].trim())).toEqual([]);
    });

    it("says that forgetting keeps everything in Odoo", () => {
        expect(fr["data_map.action.forget.text"]).toBe(
            "Retire la note de ce téléphone seulement : Odoo garde tout, et la note n'apparaît plus ici. "
            + "Ses envois encore en attente sont abandonnés.",
        );
    });
});
