import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "fs";
import { dirname, resolve } from "path";
import { fileURLToPath } from "url";

import { Capacitor } from "@capacitor/core";
import { __clearPluginMocks, __setPluginMock } from "../__mocks__/@capacitor/core";
import { Dialog } from "@capacitor/dialog";
import { t } from "../i18n";
import { TranscriptionService } from "../services/transcriptionService";
import { MarianService } from "../services/marianService";
import { OptionsTranscriptionComponent } from "../components/options/transcription/options_transcription_component";
import { OptionsTranslationComponent } from "../components/options/translation/options_translation_component";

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

const picked = {
    uri: "content://z",
    name: "ggml-base.bin",
    mimeType: "application/octet-stream",
    size: 20,
    lastModified: 1,
    persisted: true,
};

let whisper: { importModel: ReturnType<typeof vi.fn>; getModelPath: ReturnType<typeof vi.fn> };
let marian: { importModel: ReturnType<typeof vi.fn>; isModelDownloaded: ReturnType<typeof vi.fn> };
let noteFile: { pick: ReturnType<typeof vi.fn>; release: ReturnType<typeof vi.fn> };

beforeEach(() => {
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(true);
    vi.mocked(Dialog.alert).mockClear();
    whisper = {
        importModel: vi.fn(async () => ({ path: "/data/whisper/ggml-base.bin" })),
        getModelPath: vi.fn(async () => ({ path: "/data/whisper/ggml-base.bin", exists: true })),
    };
    marian = {
        importModel: vi.fn(async () => ({ path: "/data/marian/fr-en-tiny" })),
        isModelDownloaded: vi.fn(async () => ({ exists: true })),
    };
    noteFile = {
        pick: vi.fn(async () => ({ file: picked })),
        release: vi.fn(async () => {}),
    };
    __setPluginMock("WhisperPlugin", whisper);
    __setPluginMock("MarianPlugin", marian);
    __setPluginMock("NoteFile", noteFile);
});

afterEach(() => {
    vi.restoreAllMocks();
    __clearPluginMocks();
});

describe("services: importModel", () => {
    it("transcriptionService.importModel passes the model and the uri to WhisperPlugin", async () => {
        const service = new TranscriptionService({} as any);
        await service.importModel("base", "content://x");
        expect(whisper.importModel).toHaveBeenCalledWith({ model: "base", uri: "content://x" });
    });

    it("marianService.importModel passes the model and the uri to MarianPlugin", async () => {
        const service = new MarianService();
        await service.importModel("fr-en-tiny", "content://y");
        expect(marian.importModel).toHaveBeenCalledWith({ model: "fr-en-tiny", uri: "content://y" });
    });

    it("off native, both reject with the import error and call no plugin", async () => {
        vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(false);
        const message = t("error.model_import_failed", { error: "Android only" });
        await expect(new TranscriptionService({} as any).importModel("base", "content://x"))
            .rejects.toThrow(message);
        await expect(new MarianService().importModel("fr-en-tiny", "content://y"))
            .rejects.toThrow(message);
        expect(whisper.importModel).not.toHaveBeenCalled();
        expect(marian.importModel).not.toHaveBeenCalled();
    });
});

/** The Options transcription screen without Owl, on a real service whose plugins are mocked. */
function transcriptionScreen() {
    const c = new (OptionsTranscriptionComponent as any)();
    const transcriptionService = new TranscriptionService({} as any);
    c.env = { transcriptionService, processService: { getAll: () => [], subscribe: () => () => {} } };
    c.setup();
    return { c, importSpy: whisper.importModel, model: "base" };
}

/** The Options translation screen without Owl, on a real service whose plugin is mocked. */
function translationScreen() {
    const c = new (OptionsTranslationComponent as any)();
    const marianService = new MarianService();
    c.env = { marianService, translationService: {} };
    c.setup();
    return { c, importSpy: marian.importModel, model: "fr-en-tiny" };
}

const SCREENS = [
    {
        name: "transcription",
        make: transcriptionScreen,
        file: "components/options/transcription/options_transcription_component.ts",
        ready: (c: any, model: string) => c.state.downloadedModels[model],
    },
    {
        name: "translation",
        make: translationScreen,
        file: "components/options/translation/options_translation_component.ts",
        ready: (c: any, model: string) => c.state.models[model].ready,
    },
];

describe.each(SCREENS)("$name options: import a model from a file", ({ make, file, ready }) => {
    it("a closed picker imports nothing", async () => {
        noteFile.pick.mockResolvedValue({ file: null });
        const { c, importSpy, model } = make();
        await c.importModel(model);
        expect(noteFile.pick).toHaveBeenCalledWith({ kind: "any" });
        expect(importSpy).not.toHaveBeenCalled();
        expect(noteFile.release).not.toHaveBeenCalled();
        expect(Dialog.alert).not.toHaveBeenCalled();
    });

    it("a picked file is imported, the row shows it ready and the permission is given back", async () => {
        const { c, importSpy, model } = make();
        expect(ready(c, model)).toBe(false);
        await c.importModel(model);
        expect(importSpy).toHaveBeenCalledWith({ model, uri: "content://z" });
        expect(ready(c, model)).toBe(true);
        expect(noteFile.release).toHaveBeenCalledWith({ uri: "content://z" });
        expect(Dialog.alert).not.toHaveBeenCalled();
    });

    it("a picked file is imported and its permission given back, even on failure", async () => {
        const { c, importSpy, model } = make();
        importSpy.mockRejectedValue(new Error("not a whisper.cpp model"));
        await c.importModel(model);
        expect(noteFile.release).toHaveBeenCalledWith({ uri: "content://z" });
        expect(Dialog.alert).toHaveBeenCalledTimes(1);
        expect(vi.mocked(Dialog.alert).mock.calls[0][0].message)
            .toBe(t("error.model_import_failed", { error: "not a whisper.cpp model" }));
        expect(ready(c, model)).toBe(false);
    });

    it("a file without a persisted permission has nothing to give back", async () => {
        noteFile.pick.mockResolvedValue({ file: { ...picked, persisted: false } });
        const { c, importSpy, model } = make();
        await c.importModel(model);
        expect(importSpy).toHaveBeenCalled();
        expect(noteFile.release).not.toHaveBeenCalled();
    });

    it("the template offers the import button and its hint", () => {
        const template = templateOf(file);
        expect(template).toContain("t('label.model_import')");
        const tag = buttonTag(template, "this.importModel(");
        expect(tag).toContain('type="button"');
        expect(tag).toContain("t-att-disabled=");
    });
});

describe("options templates: import hints", () => {
    it("the transcription screen explains which file to copy", () => {
        expect(templateOf(SCREENS[0].file)).toContain("t('hint.model_import_whisper')");
    });

    it("the translation screen explains which zip to copy", () => {
        expect(templateOf(SCREENS[1].file)).toContain("t('hint.model_import_marian')");
    });
});
