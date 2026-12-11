import type { Note } from "../../models/note";
import type { Tag } from "../../models/tag";

/** The shared text as plain lines or as Markdown. */
export type ShareFormat = "text" | "markdown";

/** Attached media travel as separate files or packed in one zip. */
export type ShareMode = "files" | "zip";

/** What the shared text carries besides the note's own text. */
export interface ShareOptions {
  tags: boolean;
  mapLink: boolean;
  transcriptions: boolean;
  translations: boolean;
  odooLink: boolean;
}

/** What the share sheet remembers between two uses; never the selection. */
export interface ShareSettings {
  options: ShareOptions;
  format: ShareFormat;
  mode: ShareMode;
}

/** An attached file of a note; size is null when the file is not found. */
export interface ShareMedia {
  entryId: string;
  path: string;
  name: string;
  mimetype: string;
  size: number | null;
}

/** A note with what the share needs resolved: its tags, Odoo links and media. */
export interface ShareNote {
  note: Note;
  tags: Tag[];
  odooUrls: string[];
  media: ShareMedia[];
}

/** Checked ids per note id; "header" stands for the title and tags block. */
export type ShareSelection = Record<string, Set<string>>;
