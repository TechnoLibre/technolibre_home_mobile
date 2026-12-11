import { describe, it, expect } from "vitest";
import { GalleryService } from "../services/galleryService";

const photo = (id: string, path: string) => ({ id, type: "photo", params: { path } });
const db = {
    getAllNotes: async () => [
        { id: "n1", title: "A", date: "2026-01-03", entries: [photo("e1", "file:///a.jpg"), photo("e2", "file:///gone.jpg")] },
        { id: "n2", title: "B", date: "2026-01-02", entries: [photo("e3", "file:///c.jpg")] },
    ],
} as any;

describe("GalleryService.getAllImages", () => {
    it("returns every photo when no existence check is given", async () => {
        const images = await new GalleryService(db).getAllImages();
        expect(images.map((i) => i.entryId)).toEqual(["e1", "e2", "e3"]);
    });

    it("drops a photo whose existence check resolves false", async () => {
        const images = await new GalleryService(db).getAllImages(async (p) => !p.endsWith("gone.jpg"));
        expect(images.map((i) => i.entryId)).toEqual(["e1", "e3"]);
    });
});
