import { Directory, Encoding, Filesystem } from "@capacitor/filesystem";

import { resolveMediaPath } from "../attachmentService";
import type { ShareMedia } from "./noteShareTypes";

/**
 * The folder of Directory.Cache that holds the copies handed to Android's
 * chooser. Only this folder is ever cleared: the gallery's photos live at
 * the root of the cache.
 */
export const SHARE_CACHE_DIR = "share";

/** A file name safe as one path segment: separators and control characters out. */
export function segment(name: string): string {
  const clean = name.replace(/[\\/]/g, "_").replace(/[\u0000-\u001f\u007f]/g, "").trim();
  return clean === "" || /^\.+$/.test(clean) ? "file" : clean;
}

/**
 * One file name per media, in the media's order, unique within the list:
 * a second « a.jpg » becomes « a (2).jpg », a third « a (3).jpg ». The
 * extension stays last.
 */
export function shareFileNames(media: ShareMedia[]): string[] {
  const used = new Set<string>();
  const counts = new Map<string, number>();
  return media.map((m) => {
    const name = segment(m.name);
    const dot = name.lastIndexOf(".");
    const stem = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : "";
    let n = counts.get(name) ?? 0;
    let candidate = name;
    do {
      n += 1;
      candidate = n === 1 ? name : `${stem} (${n})${ext}`;
    } while (used.has(candidate));
    counts.set(name, n);
    used.add(candidate);
    return candidate;
  });
}

/** Longest folder name before a suffix, in UTF-16 units, as NoteZip.MAX_NAME. */
const MAX_FOLDER_CHARS = 80;

/**
 * A note title as a folder name, by the rules of NoteZip.safeFileName:
 * / \ : * ? " < > | and control characters become _, each run of spaces
 * one space, the ends trimmed, then cut to MAX_FOLDER_CHARS without
 * splitting a surrogate pair. Nothing left, or only dots, gives « note »,
 * so no folder is « . » or « .. ».
 */
function titleSegment(title: string): string {
  let name = (title ?? "").replace(/[/\\:*?"<>|\u0000-\u001f\u007f]/g, "_").replace(/\s+/g, " ").trim();
  if (name.length > MAX_FOLDER_CHARS) {
    const end = /[\uD800-\uDBFF]/.test(name.charAt(MAX_FOLDER_CHARS - 1)) ? MAX_FOLDER_CHARS - 1 : MAX_FOLDER_CHARS;
    name = name.slice(0, end).trim();
  }
  return name === "" || /^\.+$/.test(name) ? "note" : name;
}

/**
 * One zip folder name per note title, in the titles' order (titleSegment),
 * unique within the list without regard to case, so the folders stay
 * apart on a case-insensitive file system: a second « Visite » becomes
 * « Visite (2) », a third « Visite (3) ».
 */
export function noteFolderNames(titles: string[]): string[] {
  const used = new Set<string>();
  const counts = new Map<string, number>();
  return titles.map((title) => {
    const name = titleSegment(title);
    const key = name.toLowerCase();
    let n = counts.get(key) ?? 0;
    let candidate = name;
    do {
      n += 1;
      candidate = n === 1 ? name : `${name} (${n})`;
    } while (used.has(candidate.toLowerCase()));
    counts.set(key, n);
    used.add(candidate.toLowerCase());
    return candidate;
  });
}

/** Removes the share folder of the cache; a folder that does not exist is no error. */
export async function clearShareCache(): Promise<void> {
  try {
    await Filesystem.rmdir({ path: SHARE_CACHE_DIR, directory: Directory.Cache, recursive: true });
  } catch {
    // Nothing to clear
  }
}

/**
 * Copies the media into cache/share/ (native copy, nothing goes through the
 * web view) after clearing what an earlier share left there, and returns the
 * file:// URIs in the media's order.
 */
export async function stageShareFiles(media: ShareMedia[]): Promise<string[]> {
  await clearShareCache();
  await Filesystem.mkdir({ path: SHARE_CACHE_DIR, directory: Directory.Cache, recursive: true });
  const names = shareFileNames(media);
  const uris: string[] = [];
  for (let i = 0; i < media.length; i++) {
    const from = resolveMediaPath(media[i].path);
    const to = `${SHARE_CACHE_DIR}/${names[i]}`;
    await Filesystem.copy({ from: from.path, directory: from.directory, to, toDirectory: Directory.Cache });
    uris.push((await Filesystem.getUri({ path: to, directory: Directory.Cache })).uri);
  }
  return uris;
}

/**
 * Writes base64 data as cache/share/<name> after clearing what an earlier
 * share left there, and returns its file:// URI. The name is cleaned as one
 * path segment, so the file never lands outside cache/share/.
 */
export async function stageShareData(name: string, base64: string): Promise<string> {
  await clearShareCache();
  await Filesystem.mkdir({ path: SHARE_CACHE_DIR, directory: Directory.Cache, recursive: true });
  const path = `${SHARE_CACHE_DIR}/${segment(name)}`;
  await Filesystem.writeFile({ path, data: base64, directory: Directory.Cache });
  return (await Filesystem.getUri({ path, directory: Directory.Cache })).uri;
}

/**
 * Writes text as UTF-8 to cache/share/<name>, the name cleaned as one path
 * segment. Nothing is cleared or created: the caller has prepared the
 * folder (stageShareText, zipPaths), so several files can sit side by side.
 */
export async function writeShareText(name: string, text: string): Promise<void> {
  await Filesystem.writeFile({
    path: `${SHARE_CACHE_DIR}/${segment(name)}`,
    data: text,
    directory: Directory.Cache,
    encoding: Encoding.UTF8,
  });
}

/**
 * Writes text as UTF-8 to cache/share/<name> after clearing what an earlier
 * share left there, and returns its file:// URI.
 */
export async function stageShareText(name: string, text: string): Promise<string> {
  await clearShareCache();
  await Filesystem.mkdir({ path: SHARE_CACHE_DIR, directory: Directory.Cache, recursive: true });
  await writeShareText(name, text);
  return (await Filesystem.getUri({ path: `${SHARE_CACHE_DIR}/${segment(name)}`, directory: Directory.Cache })).uri;
}

/**
 * Writes several texts as UTF-8 side by side in cache/share/, after
 * clearing what an earlier share left there once, and returns their
 * file:// URIs in the files' order. Each name is cleaned as one path
 * segment; two files of the same cleaned name overwrite each other.
 */
export async function stageShareTexts(files: readonly { name: string; text: string }[]): Promise<string[]> {
  await clearShareCache();
  await Filesystem.mkdir({ path: SHARE_CACHE_DIR, directory: Directory.Cache, recursive: true });
  const uris: string[] = [];
  for (const f of files) {
    await writeShareText(f.name, f.text);
    uris.push((await Filesystem.getUri({ path: `${SHARE_CACHE_DIR}/${segment(f.name)}`, directory: Directory.Cache })).uri);
  }
  return uris;
}

/** The absolute path of a file:// URI, percent-escapes decoded; any other text as is. */
export function uriPath(uri: string): string {
  if (!uri.startsWith("file://")) return uri;
  const path = uri.slice("file://".length);
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

/**
 * The file:// URI of an absolute path, each segment percent-encoded, so a
 * « # », « ? » or « % » in a file name stays part of the path.
 */
export function fileUri(path: string): string {
  return `file://${path.split("/").map(encodeURIComponent).join("/")}`;
}

/** The absolute path of a stored media path, whichever form the note keeps it in. */
export async function absolutePath(path: string): Promise<string> {
  const from = resolveMediaPath(path);
  const uri = from.directory === undefined
    ? from.path
    : (await Filesystem.getUri({ path: from.path, directory: from.directory })).uri;
  return uriPath(uri);
}

/**
 * Clears cache/share/ (what an earlier share left there) and recreates it,
 * then returns the absolute paths a native zip needs: the folder itself,
 * and each media's source file in the media's order. Nothing is copied:
 * the zip reads the files in place.
 */
export async function zipPaths(media: ShareMedia[]): Promise<{ dir: string; sources: string[] }> {
  await clearShareCache();
  await Filesystem.mkdir({ path: SHARE_CACHE_DIR, directory: Directory.Cache, recursive: true });
  const dir = uriPath((await Filesystem.getUri({ path: SHARE_CACHE_DIR, directory: Directory.Cache })).uri);
  const sources: string[] = [];
  for (const m of media) {
    sources.push(await absolutePath(m.path));
  }
  return { dir, sources };
}
