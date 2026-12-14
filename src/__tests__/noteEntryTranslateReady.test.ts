import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "fs";
import { dirname, resolve } from "path";
import { fileURLToPath } from "url";

import { Dialog } from "@capacitor/dialog";
import { t } from "../i18n";
import { TranslationModelMissingError } from "../services/translationService";
import { OptionsTranslationComponent } from "../components/options/translation/options_translation_component";
import { NoteEntryTextComponent } from "../components/note_entry/text/note_entry_text_component";
import { NoteEntryAudioComponent } from "../components/note_entry/audio/note_entry_audio_component";
import { NoteEntryVideoComponent } from "../components/note_entry/video/note_entry_video_component";

const here = dirname(fileURLToPath(import.meta.url));

/** The xml`` template of a component file: the suite's Owl stub returns "" for static template. */
function templateOf(relPath: string): string {
    const source = readFileSync(resolve(here, "..", relPath), "utf8");
    const start = source.indexOf("static template = xml`");
    const end = source.indexOf("`;", start);
    expect(start).toBeGreaterThan(-1);
    return source.slice(start, end);
}

/** The opening tag of the button whose click handler holds `handler`. */
function buttonTag(template: string, handler: string): string {
    const at = template.indexOf(handler);
    expect(at).toBeGreaterThan(-1);
    const open = template.lastIndexOf("<button", at);
    const close = template.indexOf(">", at);
    return template.slice(open, close + 1);
}

const CASES = [
    {
        name: "text",
        Cls: NoteEntryTextComponent,
        file: "components/note_entry/text/note_entry_text_component.ts",
        method: "translateText",
    },
    {
        name: "audio",
        Cls: NoteEntryAudioComponent,
        file: "components/note_entry/audio/note_entry_audio_component.ts",
        method: "translateTranscription",
    },
    {
        name: "video",
        Cls: NoteEntryVideoComponent,
        file: "components/note_entry/video/note_entry_video_component.ts",
        method: "translateTranscription",
    },
];

beforeEach(() => {
    vi.mocked(Dialog.alert).mockClear();
});

describe.each(CASES)("$name entry: translate buttons follow isReady", ({ Cls, file, method }) => {
    it("loadTranslateReady sets en from fr-en and fr from en-fr", async () => {
        const c = new (Cls as any)();
        const isReady = vi.fn(async (d: string) => d === "fr-en");
        c.env = { translationService: { isReady } };
        c.state = {};
        await c.loadTranslateReady();
        expect(c.state.translateReady).toEqual({ en: true, fr: false });
        expect(isReady).toHaveBeenCalledWith("fr-en");
        expect(isReady).toHaveBeenCalledWith("en-fr");
    });

    it("loadTranslateReady leaves both buttons hidden when isReady rejects", async () => {
        const c = new (Cls as any)();
        c.env = { translationService: { isReady: vi.fn(async () => { throw new Error("db"); }) } };
        c.state = {};
        await c.loadTranslateReady();
        expect(c.state.translateReady).toEqual({ en: false, fr: false });
    });

    it("each translate button shows only when its direction is ready", () => {
        const template = templateOf(file);
        expect(buttonTag(template, `this.${method}('fr', 'en')`)).toContain(
            't-if="state.translateReady.en"'
        );
        expect(buttonTag(template, `this.${method}('en', 'fr')`)).toContain(
            't-if="state.translateReady.fr"'
        );
    });

    it("a missing model shows the model-missing message alone", async () => {
        const c = new (Cls as any)();
        c.env = {
            translationService: { translate: vi.fn(async () => { throw new TranslationModelMissingError(); }) },
            eventBus: { trigger: vi.fn() },
        };
        c.props = { id: "e1", params: { text: "Bonjour", transcription: "Bonjour" } };
        c.state = { isTranslating: false, translatingTarget: null };
        await c[method]("fr", "en");
        expect(Dialog.alert).toHaveBeenCalledWith({ message: t("error.translation_model_missing") });
        expect(c.state.isTranslating).toBe(false);
    });

    it("another failure still shows the translation-failed message", async () => {
        const c = new (Cls as any)();
        c.env = {
            translationService: { translate: vi.fn(async () => { throw new Error("HTTP 500"); }) },
            eventBus: { trigger: vi.fn() },
        };
        c.props = { id: "e1", params: { text: "Bonjour", transcription: "Bonjour" } };
        c.state = { isTranslating: false, translatingTarget: null };
        await c[method]("fr", "en");
        expect(Dialog.alert).toHaveBeenCalledWith({
            message: t("error.translation_failed", { error: "HTTP 500" }),
        });
    });
});

describe("options: MarianMT download failure", () => {
    it("says the error and that internet is needed once", async () => {
        const c = new (OptionsTranslationComponent as any)();
        c.env = {
            marianService: { downloadModel: vi.fn(async () => { throw new Error("timeout"); }) },
        };
        c.state = { models: { "fr-en-tiny": { downloading: false, percent: 0, ready: false } } };
        await c.downloadMarian("fr-en-tiny");
        expect(Dialog.alert).toHaveBeenCalledWith({
            message: t("error.model_download_failed", { error: "timeout" }),
        });
        expect(c.state.models["fr-en-tiny"].downloading).toBe(false);
    });
});

describe("text entry actions block", () => {
    it("is shown only when one direction is ready", () => {
        const template = templateOf("components/note_entry/text/note_entry_text_component.ts");
        expect(template).toMatch(
            /class="note-entry-text__actions"[^>]*t-if="[^"]*\(state\.translateReady\.en or state\.translateReady\.fr\)/
        );
    });
});

describe("i18n: translation messages", () => {
    it("the Ollama and LibreTranslate hints give https examples and say http is refused", async () => {
        const { translations: fr } = await import("../i18n/fr");
        const { translations: en } = await import("../i18n/en");
        for (const key of ["hint.translation_ollama", "hint.translation_libretranslate"]) {
            expect(fr[key]).toContain("L'adresse doit être en https : l'application refuse le http.");
            expect(en[key]).toContain("The address must use https: the app refuses http.");
            expect(fr[key]).toContain("https://");
            expect(fr[key]).not.toContain("http://");
            expect(en[key]).not.toContain("http://");
        }
    });

    it("the model messages name the fix: Options › Translation, internet once", async () => {
        const { translations: fr } = await import("../i18n/fr");
        const { translations: en } = await import("../i18n/en");
        expect(fr["error.translation_model_missing"]).toBe(
            "Modèle de traduction absent : téléchargez-le dans Options › Traduction."
        );
        expect(en["error.translation_model_missing"]).toBe(
            "No translation model: download it in Options › Translation."
        );
        expect(fr["error.model_download_failed"]).toBe(
            "Téléchargement du modèle impossible : {error}. Il faut internet une seule fois, pour le télécharger."
        );
        expect(en["error.model_download_failed"]).toBe(
            "The model could not be downloaded: {error}. Internet is needed once, to download it."
        );
    });
});
