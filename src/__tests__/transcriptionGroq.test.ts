/**
 * Coverage for the Groq cloud branch in TranscriptionService —
 * the user can enable Groq Whisper from Options > Transcription
 * and route transcribe() through the Groq API instead of the
 * on-device whisper.cpp model. The native whisper path stays
 * untouched when Groq is disabled or the key is missing.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { TranscriptionService, GROQ_MAX_BYTES, GroqUnreachableError, groqTooBig, groqFileName } from "../services/transcriptionService";
import { DatabaseService } from "../services/databaseService";
import { SecureStoragePlugin } from "../__mocks__/capacitor-secure-storage-plugin";
import { Capacitor } from "@capacitor/core";
import { Events } from "../constants/events";
import { Filesystem } from "@capacitor/filesystem";
import { formatBytes } from "../utils/formatBytes";
import { getCurrentLocale, t } from "../i18n";
import { NoteFile, noteFileAvailable } from "../plugins/noteFilePlugin";
import { WhisperPlugin } from "../plugins/whisperPlugin";

vi.mock("../plugins/whisperPlugin", () => ({
    WhisperPlugin: {
        isModelLoaded: vi.fn().mockResolvedValue({ loaded: true }),
        loadModel:     vi.fn().mockResolvedValue(undefined),
        getModelPath:  vi.fn().mockResolvedValue({ path: "/p", exists: true }),
        transcribe:    vi.fn().mockResolvedValue({ text: "local result" }),
        addListener:   vi.fn().mockResolvedValue({ remove: vi.fn() }),
    },
}));

vi.mock("@capacitor/filesystem", () => ({
    Filesystem: {
        readFile: vi.fn().mockResolvedValue({ data: "AAEC" }),  // base64
        stat:     vi.fn().mockRejectedValue(new Error("no stat")),
    },
    Directory: { Data: "DATA" },
}));

vi.mock("../plugins/noteFilePlugin", () => ({
    NoteFile: { probe: vi.fn() },
    noteFileAvailable: vi.fn(() => true),
}));

const LINK = "content://com.example.docs/document/42";

describe("TranscriptionService — Groq cloud branch", () => {
    let db: DatabaseService;
    let service: TranscriptionService;
    let fetchMock: any;

    beforeEach(async () => {
        SecureStoragePlugin._store.clear();
        db = new DatabaseService();
        await db.initialize();
        vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(true);
        fetchMock = vi.fn();
        vi.stubGlobal("fetch", fetchMock);
        vi.mocked(Filesystem.readFile).mockClear();
        vi.mocked(Filesystem.stat).mockReset().mockRejectedValue(new Error("no stat"));
        vi.mocked(NoteFile.probe).mockReset();
        vi.mocked(noteFileAvailable).mockReturnValue(true);
        vi.mocked(WhisperPlugin.getModelPath).mockResolvedValue({ path: "/p", exists: true });
        vi.mocked(WhisperPlugin.transcribe).mockClear();
        service = new TranscriptionService(db);
    });

    const enableGroq = async () => {
        await service.setGroqEnabled(true);
        await service.setGroqApiKey("gsk_x");
    };
    const groqAnswers = () => fetchMock.mockResolvedValue({
        ok: true, json: async () => ({ text: "from cloud" }),
    });

    it("exposes the enabled toggle as a graphic-pref", async () => {
        expect(await service.isGroqEnabled()).toBe(false);
        await service.setGroqEnabled(true);
        expect(await service.isGroqEnabled()).toBe(true);
        await service.setGroqEnabled(false);
        expect(await service.isGroqEnabled()).toBe(false);
    });

    it("stores the API key in secure-storage, not in graphic-prefs", async () => {
        await service.setGroqApiKey("gsk_secret123");
        expect(await service.getGroqApiKey()).toBe("gsk_secret123");
        // Graphic-prefs is the SQLite KV — the key must not leak there.
        expect(await db.getUserGraphicPref("whisper_groq_api_key")).toBe(null);
        // Removing via empty string clears it.
        await service.setGroqApiKey("");
        expect(await service.getGroqApiKey()).toBe("");
    });

    it("falls back to local whisper when Groq is enabled but the key is missing", async () => {
        await service.setGroqEnabled(true);
        // No key set.
        const text = await service.transcribe("audio.m4a", "fr", "n1", "e1");
        expect(text).toBe("local result");
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it("uses local whisper when Groq is disabled even if a key is set", async () => {
        await service.setGroqApiKey("gsk_x");
        await service.setGroqEnabled(false);
        const text = await service.transcribe("audio.m4a");
        expect(text).toBe("local result");
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it("posts to Groq's whisper endpoint with the key when enabled", async () => {
        await service.setGroqEnabled(true);
        await service.setGroqApiKey("gsk_secret");
        fetchMock.mockResolvedValue({
            ok: true,
            json: async () => ({ text: "Bonjour le monde" }),
        });
        const text = await service.transcribe("audio.m4a", "fr", "n1", "e1");
        expect(text).toBe("Bonjour le monde");
        expect(fetchMock).toHaveBeenCalledTimes(1);
        const [url, init] = fetchMock.mock.calls[0];
        expect(url).toBe("https://api.groq.com/openai/v1/audio/transcriptions");
        expect(init.method).toBe("POST");
        expect(init.headers.Authorization).toBe("Bearer gsk_secret");
        // Request body is FormData — verify it contains expected fields.
        expect(init.body).toBeInstanceOf(FormData);
    });

    it("propagates a Groq HTTP error with the body snippet", async () => {
        await service.setGroqEnabled(true);
        await service.setGroqApiKey("bad_key");
        fetchMock.mockResolvedValue({
            ok: false, status: 401,
            text: async () => '{"error":{"message":"Invalid API key"}}',
        });
        await expect(service.transcribe("audio.m4a", "fr", "n1", "e1"))
            .rejects.toThrow(/Groq HTTP 401.*Invalid API key/);
    });

    it("Groq unreachable falls back to the local model", async () => {
        await enableGroq();
        fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
        expect(await service.transcribe("audio.m4a", "fr", "n1", "e1")).toBe("local result");
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(WhisperPlugin.transcribe).toHaveBeenCalledTimes(1);
    });

    it("Groq unreachable without a local model says so", async () => {
        await enableGroq();
        fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
        vi.mocked(WhisperPlugin.getModelPath).mockResolvedValue({ path: "/p", exists: false });
        await expect(service.transcribe("audio.m4a", "fr", "n1", "e1"))
            .rejects.toThrow(t("transcription.groq_offline"));
        expect(WhisperPlugin.transcribe).not.toHaveBeenCalled();
    });

    it("an HTTP 401 from Groq is raised, the local model is not used", async () => {
        await enableGroq();
        fetchMock.mockResolvedValue({ ok: false, status: 401, text: async () => "bad key" });
        await expect(service.transcribe("audio.m4a", "fr", "n1", "e1"))
            .rejects.toThrow("Groq HTTP 401");
        expect(WhisperPlugin.transcribe).not.toHaveBeenCalled();
    });

    it("throws GroqUnreachableError only when fetch itself rejects", async () => {
        const groq = (service as any)._transcribeViaGroq.bind(service);
        fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
        await expect(groq("audio.m4a", "fr", "k", () => {}, null)).rejects.toBeInstanceOf(GroqUnreachableError);
        fetchMock.mockResolvedValue({ ok: false, status: 503, text: async () => "" });
        const refused = await groq("audio.m4a", "fr", "k", () => {}, null).catch((e: unknown) => e);
        expect(refused).not.toBeInstanceOf(GroqUnreachableError);
        expect((refused as Error).message).toContain("Groq HTTP 503");
    });

    it("fires SET_ENTRY_TRANSCRIPTION on success when bus + entryId set", async () => {
        const trigger = vi.fn();
        service = new TranscriptionService(db, undefined, { trigger });
        await service.setGroqEnabled(true);
        await service.setGroqApiKey("gsk_secret");
        fetchMock.mockResolvedValue({
            ok: true, json: async () => ({ text: "from cloud" }),
        });
        await service.transcribe("audio.m4a", "fr", "n1", "e1");
        const [name, payload] = trigger.mock.calls[0];
        expect(name).toBe(Events.SET_ENTRY_TRANSCRIPTION);
        expect(payload).toMatchObject({
            entryId: "e1", text: "from cloud", noteId: "n1", audioPath: "audio.m4a",
        });
    });
    it("refuses Groq over 25 MB, for an app recording as for a linked video, without reading it", async () => {
        service = new TranscriptionService(db, undefined, undefined, async () => 25_000_001);
        await enableGroq();
        await expect(service.transcribe(LINK)).rejects.toThrow(/Groq/);
        await expect(service.transcribe("recording-1.m4a")).rejects.toThrow(/Groq/);
        expect(fetchMock).not.toHaveBeenCalled();
        expect(Filesystem.readFile).not.toHaveBeenCalled();
    });

    it("names the size in the refusal", async () => {
        service = new TranscriptionService(db, undefined, undefined, async () => 30_000_000);
        await enableGroq();
        await expect(service.transcribe(LINK)).rejects.toThrow(formatBytes(30_000_000, getCurrentLocale()));
    });

    it("refuses a content URI of unknown size without reading it", async () => {
        service = new TranscriptionService(db, undefined, undefined, async () => null);
        await enableGroq();
        await expect(service.transcribe(LINK)).rejects.toThrow(/Groq/);
        expect(fetchMock).not.toHaveBeenCalled();
        expect(Filesystem.readFile).not.toHaveBeenCalled();
    });

    it("sends a file at the limit", async () => {
        service = new TranscriptionService(db, undefined, undefined, async () => GROQ_MAX_BYTES);
        await enableGroq();
        groqAnswers();
        expect(await service.transcribe(LINK)).toBe("from cloud");
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("reads a content URI without the Data directory", async () => {
        service = new TranscriptionService(db, undefined, undefined, async () => 1000);
        await enableGroq();
        groqAnswers();
        await service.transcribe(LINK);
        expect(Filesystem.readFile).toHaveBeenCalledWith({ path: LINK });
    });

    it("reads an app recording under the Data directory", async () => {
        service = new TranscriptionService(db, undefined, undefined, async () => 1000);
        await enableGroq();
        groqAnswers();
        await service.transcribe("recording-1.m4a");
        expect(Filesystem.readFile).toHaveBeenCalledWith({ path: "recording-1.m4a", directory: "DATA" });
    });

    it("takes the light probe's size of a content URI that Filesystem cannot stat", async () => {
        vi.mocked(NoteFile.probe).mockResolvedValue({ exists: true, readable: true, size: 30_000_000 });
        await enableGroq();
        await expect(service.transcribe(LINK)).rejects.toThrow(/Groq/);
        expect(NoteFile.probe).toHaveBeenCalledWith({ path: LINK, light: true });
        vi.mocked(NoteFile.probe).mockResolvedValue({ exists: true, readable: true, size: 1000 });
        groqAnswers();
        expect(await service.transcribe(LINK)).toBe("from cloud");
    });

    it("refuses a content URI when the probe is unavailable or fails", async () => {
        await enableGroq();
        vi.mocked(noteFileAvailable).mockReturnValue(false);
        await expect(service.transcribe(LINK)).rejects.toThrow(/Groq/);
        expect(NoteFile.probe).not.toHaveBeenCalled();
        vi.mocked(noteFileAvailable).mockReturnValue(true);
        vi.mocked(NoteFile.probe).mockRejectedValue(new Error("bridge"));
        await expect(service.transcribe(LINK)).rejects.toThrow(/Groq/);
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it("leaves local Whisper to transcribe a big file", async () => {
        service = new TranscriptionService(db, undefined, undefined, async () => 2_000_000_000);
        expect(await service.transcribe(LINK)).toBe("local result");
    });

    it("groqTooBig", () => {
        expect(groqTooBig(null, "recording-1.m4a")).toBe(false);
        expect(groqTooBig(null, "content://a/b")).toBe(true);
        expect(groqTooBig(GROQ_MAX_BYTES, "x")).toBe(false);
        expect(groqTooBig(GROQ_MAX_BYTES + 1, "x")).toBe(true);
    });
    for (const statSize of [-1, 0]) {
        it(`takes a Filesystem size of ${statSize} on a content URI as unknown`, async () => {
            vi.mocked(Filesystem.stat).mockResolvedValue({ size: statSize } as any);
            vi.mocked(NoteFile.probe).mockResolvedValue({ exists: true, readable: true });
            await enableGroq();
            await expect(service.transcribe(LINK)).rejects.toThrow(/Groq/);
            expect(NoteFile.probe).toHaveBeenCalledTimes(1);
            expect(Filesystem.readFile).not.toHaveBeenCalled();
            expect(fetchMock).not.toHaveBeenCalled();
        });
    }

    it("probes a content URI once, Filesystem's unknown size answered by the probe", async () => {
        vi.mocked(Filesystem.stat).mockResolvedValue({ size: -1 } as any);
        vi.mocked(NoteFile.probe).mockResolvedValue({ exists: true, readable: true, size: 1000 });
        await enableGroq();
        groqAnswers();
        expect(await service.transcribe(LINK)).toBe("from cloud");
        expect(NoteFile.probe).toHaveBeenCalledTimes(1);
    });

    const sentFile = () => (fetchMock.mock.calls[0][1].body as FormData).get("file") as File;

    it("sends a link under the provider's name and MIME type", async () => {
        vi.mocked(NoteFile.probe).mockResolvedValue({
            exists: true, readable: true, size: 1000, name: "VID_20260101120000.mp4", mimeType: "video/mp4",
        });
        await enableGroq();
        groqAnswers();
        await service.transcribe(LINK);
        expect(sentFile().name).toBe("VID_20260101120000.mp4");
        expect(sentFile().type).toBe("video/mp4");
    });

    it("gives a link's name without extension that of its MIME type", async () => {
        vi.mocked(NoteFile.probe).mockResolvedValue({
            exists: true, readable: true, size: 1000, name: "video:1234", mimeType: "video/mp4",
        });
        await enableGroq();
        groqAnswers();
        await service.transcribe(LINK);
        expect(sentFile().name).toBe("video:1234.mp4");
    });

    it("groqFileName", () => {
        expect(groqFileName("clip.m4a", "audio/mp4")).toBe("clip.m4a");
        expect(groqFileName("42", "audio/ogg; codecs=opus")).toBe("42.ogg");
        expect(groqFileName("42", "audio/mpeg")).toBe("42.mp3");
        expect(groqFileName("42", "application/octet-stream")).toBe("42");
        expect(groqFileName("a/b\\c", "audio/wav")).toBe("c.wav");
        expect(groqFileName(undefined, "video/webm")).toBe("audio.webm");
    });
});
