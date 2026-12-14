import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Capacitor } from "@capacitor/core";
import { Dialog } from "@capacitor/dialog";
import { t } from "../i18n";
import { NoteEntryAudioComponent } from "../components/note_entry/audio/note_entry_audio_component";
import { NoteEntryVideoComponent } from "../components/note_entry/video/note_entry_video_component";
import { OptionsTranscriptionComponent } from "../components/options/transcription/options_transcription_component";

const CASES = [
    { name: "audio", Cls: NoteEntryAudioComponent, method: "transcribeAudio" },
    { name: "video", Cls: NoteEntryVideoComponent, method: "transcribeVideo" },
];

let nativeSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
    vi.mocked(Dialog.alert).mockClear();
    nativeSpy = vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(true);
});

afterEach(() => {
    nativeSpy.mockRestore();
    vi.unstubAllGlobals();
});

function withService(Cls: unknown, service: Record<string, unknown>) {
    const c = new (Cls as any)();
    c.env = { transcriptionService: service };
    c.state = { transcriptionEnabled: false };
    return c;
}

describe.each(CASES)("$name entry: « Transcrire » needs a ready backend", ({ Cls, method }) => {
    it("stays hidden when transcription is enabled but no backend is ready", async () => {
        const c = withService(Cls, {
            isEnabled: vi.fn(async () => true),
            isReady: vi.fn(async () => false),
        });
        await c.loadTranscriptionEnabled();
        expect(c.state.transcriptionEnabled).toBe(false);
    });

    it("shows when transcription is enabled and a backend is ready", async () => {
        const c = withService(Cls, {
            isEnabled: vi.fn(async () => true),
            isReady: vi.fn(async () => true),
        });
        await c.loadTranscriptionEnabled();
        expect(c.state.transcriptionEnabled).toBe(true);
    });

    it("stays hidden when transcription is disabled, without asking isReady", async () => {
        const isReady = vi.fn(async () => true);
        const c = withService(Cls, { isEnabled: vi.fn(async () => false), isReady });
        await c.loadTranscriptionEnabled();
        expect(c.state.transcriptionEnabled).toBe(false);
        expect(isReady).not.toHaveBeenCalled();
    });

    it("stays hidden when the check rejects", async () => {
        const c = withService(Cls, {
            isEnabled: vi.fn(async () => true),
            isReady: vi.fn(async () => { throw new Error("db"); }),
        });
        await c.loadTranscriptionEnabled();
        expect(c.state.transcriptionEnabled).toBe(false);
    });

    it("a failed transcription shows the translated message", async () => {
        const c = withService(Cls, {
            transcribe: vi.fn(async () => { throw new Error("boom"); }),
            subscribeTranscriptionProgress: vi.fn(() => () => {}),
        });
        vi.stubGlobal("window", { location: { pathname: "/note/n1" } });
        c.props = { id: "e1", params: { path: "/storage/a.m4a" } };
        c.state = { isTranscribing: false, transcriptionPercent: 0 };
        await c[method]();
        expect(Dialog.alert).toHaveBeenCalledWith({
            message: t("error.transcription_failed", { error: "boom" }),
        });
        expect(c.state.isTranscribing).toBe(false);
    });
});

describe("options: Whisper download failure", () => {
    function options(error: Error) {
        const c = new (OptionsTranscriptionComponent as any)();
        c.env = { transcriptionService: { downloadModel: vi.fn(async () => { throw error; }) } };
        c.state = { downloadMode: "wakelock" };
        return c;
    }

    it("says the error and that internet is needed once", async () => {
        const msg = "Échec du téléchargement : timeout";
        await options(new Error(msg)).startDownload("tiny");
        expect(Dialog.alert).toHaveBeenCalledWith({
            message: t("error.model_download_failed", { error: msg }),
        });
    });

    it("says nothing when the user cancelled the download", async () => {
        // The exact message WhisperPlugin.java rejects with on every cancel path.
        await options(new Error("Téléchargement annulé")).startDownload("tiny");
        expect(Dialog.alert).not.toHaveBeenCalled();
    });
});

describe("i18n: transcription messages", () => {
    it("fr and en carry the new keys", async () => {
        const { translations: fr } = await import("../i18n/fr");
        const { translations: en } = await import("../i18n/en");
        expect(fr["transcription.groq_offline"]).toBe(
            "Groq injoignable et aucun modèle local : téléchargez un modèle dans Options › Transcription."
        );
        expect(en["transcription.groq_offline"]).toBe(
            "Groq unreachable and no local model: download a model in Options › Transcription."
        );
        expect(fr["transcription.model_missing"]).toBe(
            "Modèle de transcription non téléchargé : téléchargez-le dans Options › Transcription."
        );
        expect(en["transcription.model_missing"]).toBe(
            "Transcription model not downloaded: download it in Options › Transcription."
        );
        expect(fr["error.transcription_failed"]).toBe("Transcription échouée : {error}");
        expect(en["error.transcription_failed"]).toBe("Transcription failed: {error}");
    });
});
