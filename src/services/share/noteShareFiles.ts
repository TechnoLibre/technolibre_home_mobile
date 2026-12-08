import { Directory, Filesystem } from "@capacitor/filesystem";

import { resolveMediaPath } from "../attachmentService";
import type { ShareMedia } from "./noteShareTypes";

/**
 * The folder of Directory.Cache that holds the copies handed to Android's
 * chooser. Only this folder is ever cleared: the gallery's photos live at
 * the root of the cache.
 */
export const SHARE_CACHE_DIR = "share";

/** A file name safe as one path segment: separators and control characters out. */
function segment(name: string): string {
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
