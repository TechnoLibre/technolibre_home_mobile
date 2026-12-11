import type { Application } from "../../models/application";
import type { Note } from "../../models/note";
import { syncConfigIdFor } from "../../models/syncConfig";
import type { Tag } from "../../models/tag";
import { recordUrl } from "../../utils/openRecordInApp";
import { deviceAttachmentIO, mediaFiles } from "../attachmentService";
import type { NoteLink } from "../databaseService";
import { assertUrlAllowed } from "../odoo/httpPolicy";
import type { ShareMedia, ShareNote } from "./noteShareTypes";

/** What resolving a note reads: the device's services, replaced in tests. */
export interface ShareSourceDeps {
  tags: () => Promise<Tag[]>;
  noteLinks: (noteId: string) => Promise<NoteLink[]>;
  apps: () => Promise<Application[]>;
  /** The file's size in bytes, null when it cannot be found. */
  statSize: (path: string) => Promise<number | null>;
}

/**
 * The note with what sharing needs resolved: its tags in the note's order
 * (an unknown id is skipped), the web URLs of the records it created in Odoo
 * (links in state ok whose application is still known, and whose URL the http
 * policy allows), and its media with their size (null when not found).
 */
export async function buildShareNote(note: Note, deps: ShareSourceDeps): Promise<ShareNote> {
  const all = await deps.tags();
  const tags = note.tags
    .map((id) => all.find((t) => t.id === id))
    .filter((t): t is Tag => t !== undefined);

  const apps = await deps.apps();
  const odooUrls: string[] = [];
  for (const link of await deps.noteLinks(note.id)) {
    if (link.kind !== "create" || link.remoteState !== "ok") continue;
    const app = apps.find((a) => syncConfigIdFor(a.url, a.username, a.database) === link.configId);
    if (!app) continue;
    const url = recordUrl(app.url, link.model, link.resId);
    try {
      assertUrlAllowed(url);
    } catch {
      continue;
    }
    odooUrls.push(url);
  }

  const media: ShareMedia[] = [];
  for (const file of mediaFiles(note)) {
    let size: number | null;
    try {
      size = await deps.statSize(file.path);
    } catch {
      size = null;
    }
    media.push({ ...file, size });
  }
  return { note, tags, odooUrls, media };
}

/** The services an env carries that resolving a note reads. */
interface ShareEnv {
  tagService: { getAllTags(): Promise<Tag[]> };
  databaseService: { getNoteLinks(noteId: string): Promise<NoteLink[]> };
  appService: { getApps(): Promise<Application[]> };
}

/** The real services; the size is that of the file on the device. */
export function deviceShareSourceDeps(env: ShareEnv): ShareSourceDeps {
  return {
    tags: () => env.tagService.getAllTags(),
    noteLinks: (noteId) => env.databaseService.getNoteLinks(noteId),
    apps: () => env.appService.getApps(),
    statSize: (path) => deviceAttachmentIO.size(path),
  };
}
