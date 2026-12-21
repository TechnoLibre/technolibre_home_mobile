import { describe, it, expect, beforeEach, vi } from "vitest";

vi.mock("@capacitor/filesystem", () => ({
  Directory: { Data: "DATA" },
  Filesystem: { stat: vi.fn(), readFile: vi.fn() },
}));
vi.mock("../plugins/noteFilePlugin", () => ({
  NoteFile: { probe: vi.fn() },
  noteFileAvailable: vi.fn(() => true),
}));

import { Filesystem } from "@capacitor/filesystem";
import { NoteFile, noteFileAvailable } from "../plugins/noteFilePlugin";
import {
  attachmentSettings, DEFAULT_ATTACHMENTS, deviceAttachmentIO, fileVerdict, MAX_ATTACHMENT_BYTES, mediaFiles,
  resolveMediaPath, setAttachmentSettings,
} from "../services/attachmentService";

function memoryStorage() {
  const items = new Map<string, string>();
  return {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => { items.set(k, String(v)); },
    removeItem: (k: string) => { items.delete(k); },
  };
}

const io = (over: Partial<{ size: number | null; wifi: boolean }> = {}) => ({
  size: async () => (over.size === undefined ? 1000 : over.size),
  read: async () => "QUJD",
  onWifi: async () => over.wifi ?? true,
});

describe("attachment settings and files", () => {
  beforeEach(() => vi.stubGlobal("localStorage", memoryStorage()));

  it("keeps the settings, an unreadable or zero size meaning no limit", () => {
    expect(attachmentSettings()).toEqual(DEFAULT_ATTACHMENTS);
    setAttachmentSettings({ wifiOnly: true, maxMb: 5 });
    expect(attachmentSettings()).toEqual({ wifiOnly: true, maxMb: 5 });
    localStorage.setItem("options.sync.attachments", JSON.stringify({ wifiOnly: true, maxMb: 0 }));
    expect(attachmentSettings().maxMb).toBeNull();
  });

  it("lists the note's media with a file, named and typed by extension", () => {
    const files = mediaFiles({
      id: "n", title: "", done: false, archived: false, pinned: false, tags: [],
      entries: [
        { id: "p", type: "photo", params: { path: "file:///data/IMG_1.jpg" } },
        { id: "a", type: "audio", params: { path: "file:///data/rec%201.m4a" } },
        { id: "v", type: "video", params: { path: "" } },
        { id: "t", type: "text", params: { text: "x" } },
      ],
    } as any);
    expect(files).toEqual([
      { entryId: "p", path: "file:///data/IMG_1.jpg", name: "IMG_1.jpg", mimetype: "image/jpeg" },
      { entryId: "a", path: "file:///data/rec%201.m4a", name: "rec 1.m4a", mimetype: "audio/mp4" },
    ]);
  });

  it("names a linked file by its params, not its content URI", () => {
    const files = mediaFiles({
      id: "n", title: "", done: false, archived: false, pinned: false, tags: [],
      entries: [
        { id: "v", type: "video", params: { path: "content://com.example.docs/document/42", name: "VID_20260101120000.mp4", mimeType: "video/mp4", linked: true } },
        { id: "f", type: "file", params: { path: "content://com.example.docs/document/43", name: "devis.pdf", mimeType: "application/pdf" } },
      ],
    } as any);
    expect(files).toEqual([
      { entryId: "v", path: "content://com.example.docs/document/42", name: "VID_20260101120000.mp4", mimetype: "video/mp4" },
      { entryId: "f", path: "content://com.example.docs/document/43", name: "devis.pdf", mimetype: "application/pdf" },
    ]);
  });

  it("resolves a content URI as is", () => {
    expect(resolveMediaPath("content://a/b")).toEqual({ path: "content://a/b" });
  });

  it("a content URI of unknown size is left out as unknown, not missing", async () => {
    const file = { entryId: "f", path: "content://com.example.docs/document/43", name: "devis.pdf", mimetype: "application/pdf" };
    expect(await fileVerdict(file, { wifiOnly: false, maxMb: null }, io({ size: null }))).toEqual({ verdict: "unknown", size: null });
  });

  it("a deleted content URI is left out as missing", async () => {
    const file = { entryId: "f", path: "content://com.example.docs/document/43", name: "devis.pdf", mimetype: "application/pdf" };
    const linkGone = vi.fn(async () => true);
    expect(await fileVerdict(file, { wifiOnly: false, maxMb: null }, { ...io({ size: null }), linkGone }))
      .toEqual({ verdict: "missing", size: null });
    expect(linkGone).toHaveBeenCalledWith(file.path);
    // A link not known gone stays of unknown size
    expect(await fileVerdict(file, { wifiOnly: false, maxMb: null }, { ...io({ size: null }), linkGone: async () => false }))
      .toEqual({ verdict: "unknown", size: null });
  });

  it("asks nothing of a local file, which is missing without a probe", async () => {
    const file = { entryId: "p", path: "file:///storage/x/files/gone.jpg", name: "gone.jpg", mimetype: "image/jpeg" };
    const linkGone = vi.fn(async () => false);
    expect((await fileVerdict(file, { wifiOnly: false, maxMb: null }, { ...io({ size: null }), linkGone })).verdict).toBe("missing");
    expect(linkGone).not.toHaveBeenCalled();
  });

  it("sends, holds for Wi-Fi, and leaves out a missing file or one over the limits", async () => {
    const file = { entryId: "p", path: "x", name: "x.jpg", mimetype: "image/jpeg" };
    expect((await fileVerdict(file, { wifiOnly: false, maxMb: null }, io())).verdict).toBe("send");
    expect((await fileVerdict(file, { wifiOnly: true, maxMb: null }, io({ wifi: false }))).verdict).toBe("wait");
    expect((await fileVerdict(file, { wifiOnly: false, maxMb: null }, io({ size: null }))).verdict).toBe("missing");
    expect(await fileVerdict(file, { wifiOnly: false, maxMb: 1 }, io({ size: 2 * 1024 * 1024 }))).toEqual({ verdict: "too_big", size: 2097152 });
    // No limit set still has the app's ceiling
    expect((await fileVerdict(file, { wifiOnly: false, maxMb: null }, io({ size: MAX_ATTACHMENT_BYTES + 1 }))).verdict).toBe("too_big");
  });

  it("finds a video recorder's web view URL, an absolute file and a recording", () => {
    expect(resolveMediaPath("http://localhost/_capacitor_file_/storage/emulated/0/VID%201.mp4"))
      .toEqual({ path: "file:///storage/emulated/0/VID 1.mp4" });
    expect(resolveMediaPath("file:///data/p.jpg")).toEqual({ path: "file:///data/p.jpg" });
    expect(resolveMediaPath("recording-1.m4a")).toEqual({ path: "recording-1.m4a", directory: "DATA" });
  });
});

describe("device file size", () => {
  const LINK = "content://com.example.docs/document/42";
  const file = { entryId: "v", path: LINK, name: "VID_20260101120000.mp4", mimetype: "video/mp4" };
  const any = { wifiOnly: false, maxMb: null };

  beforeEach(() => {
    vi.mocked(Filesystem.stat).mockReset();
    vi.mocked(Filesystem.readFile).mockReset();
    vi.mocked(NoteFile.probe).mockReset();
    vi.mocked(noteFileAvailable).mockReturnValue(true);
  });

  for (const statSize of [-1, 0]) {
    it(`never reads a content URI that Filesystem sizes ${statSize} and the probe does not size`, async () => {
      vi.mocked(Filesystem.stat).mockResolvedValue({ size: statSize } as any);
      vi.mocked(NoteFile.probe).mockResolvedValue({ exists: true, readable: true });
      expect(await fileVerdict(file, any, deviceAttachmentIO)).toEqual({ verdict: "unknown", size: null });
      expect(NoteFile.probe).toHaveBeenCalledWith({ path: LINK, light: true });
      expect(Filesystem.readFile).not.toHaveBeenCalled();
    });
  }

  it("takes the probe's size of a content URI Filesystem cannot size", async () => {
    vi.mocked(Filesystem.stat).mockResolvedValue({ size: -1 } as any);
    vi.mocked(NoteFile.probe).mockResolvedValue({ exists: true, readable: true, size: MAX_ATTACHMENT_BYTES + 1 });
    expect(await fileVerdict(file, any, deviceAttachmentIO)).toEqual({ verdict: "too_big", size: MAX_ATTACHMENT_BYTES + 1 });
  });

  it("keeps Filesystem's size, probing nothing, for a sized link or a local file", async () => {
    vi.mocked(Filesystem.stat).mockResolvedValue({ size: 1000 } as any);
    expect(await deviceAttachmentIO.size(LINK)).toBe(1000);
    vi.mocked(Filesystem.stat).mockResolvedValue({ size: 0 } as any);
    expect(await deviceAttachmentIO.size("file:///storage/x/files/empty.txt")).toBe(0);
    vi.mocked(Filesystem.stat).mockRejectedValue(new Error("no file"));
    expect(await deviceAttachmentIO.size("file:///storage/x/files/gone.jpg")).toBeNull();
    expect(NoteFile.probe).not.toHaveBeenCalled();
  });

  it("a content URI the probe finds gone is missing on the device", async () => {
    vi.mocked(Filesystem.stat).mockRejectedValue(new Error("no stat"));
    vi.mocked(NoteFile.probe).mockResolvedValue({ exists: false, readable: false });
    expect(await fileVerdict(file, any, deviceAttachmentIO)).toEqual({ verdict: "missing", size: null });
    // Access removed is not gone: the link may come back with a new permission
    vi.mocked(NoteFile.probe).mockResolvedValue({ exists: true, readable: false });
    expect(await fileVerdict(file, any, deviceAttachmentIO)).toEqual({ verdict: "unknown", size: null });
    // A probe that rejects tells nothing
    vi.mocked(NoteFile.probe).mockRejectedValue(new Error("bridge"));
    expect(await fileVerdict(file, any, deviceAttachmentIO)).toEqual({ verdict: "unknown", size: null });
  });

  it("an unsized content URI is of unknown size when the probe is absent or rejects", async () => {
    vi.mocked(Filesystem.stat).mockRejectedValue(new Error("no stat"));
    vi.mocked(noteFileAvailable).mockReturnValue(false);
    expect(await deviceAttachmentIO.size(LINK)).toBeNull();
    vi.mocked(noteFileAvailable).mockReturnValue(true);
    vi.mocked(NoteFile.probe).mockRejectedValue(new Error("bridge"));
    expect(await deviceAttachmentIO.size(LINK)).toBeNull();
  });
});
