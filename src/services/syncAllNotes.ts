/**
 * « Synchroniser toutes les notes »: a setting, off by default, that sends
 * every note that is not archived, with its tracks, to one server without
 * a choice per note. Off, a note syncs only to the servers the user chose
 * for it (its links): a note linked to none stays on this phone, and so
 * do its tracks.
 *
 * Stored in user_graphic_prefs, the app's key/value store: SYNC_ALL_PREF
 * holds "true" when on (anything else is off), SYNC_ALL_SERVER_PREF the
 * sync config id of the server it sends to ("" for none): the one picked
 * among several, or the only one when the setting was turned on with a
 * single server, or when pinSyncAllTarget first sent to it. A stored
 * server stays the target only while it is live: removing it stops the
 * setting until another is chosen, and adding a server never changes it.
 */

import type { DatabaseService } from "./databaseService";

export const SYNC_ALL_PREF = "sync.all_notes";
export const SYNC_ALL_SERVER_PREF = "sync.all_notes_server";

export interface SyncAllSetting {
  on: boolean;
  /** The server stored in the setting, or null when none ever was. */
  configId: string | null;
}

/**
 * The server every note syncs to, or null: none while the setting is off
 * or no server is live; the stored server while it is live, none once it
 * is not, so its notes never go to a server nobody chose; with none ever
 * stored, the only live server, none among several.
 */
export function syncAllTarget(setting: SyncAllSetting, liveConfigIds: string[]): string | null {
  if (!setting.on || liveConfigIds.length === 0) return null;
  if (setting.configId !== null) return liveConfigIds.includes(setting.configId) ? setting.configId : null;
  return liveConfigIds.length === 1 ? liveConfigIds[0] : null;
}

/** The stored setting; off, with no server, when it cannot be read. */
export async function readSyncAll(db: DatabaseService): Promise<SyncAllSetting> {
  try {
    const on = (await db.getUserGraphicPref(SYNC_ALL_PREF)) === "true";
    const configId = (await db.getUserGraphicPref(SYNC_ALL_SERVER_PREF)) || null;
    return { on, configId };
  } catch {
    return { on: false, configId: null };
  }
}

export async function writeSyncAll(db: DatabaseService, setting: SyncAllSetting): Promise<void> {
  await db.setUserGraphicPref(SYNC_ALL_PREF, setting.on ? "true" : "false");
  await db.setUserGraphicPref(SYNC_ALL_SERVER_PREF, setting.configId ?? "");
}

/** syncAllTarget of the stored setting over the live servers (DatabaseService.getLiveSyncConfigIds); writes nothing. */
export async function readSyncAllTarget(db: DatabaseService, liveConfigIds?: string[]): Promise<string | null> {
  const live = liveConfigIds ?? [...await db.getLiveSyncConfigIds()];
  return syncAllTarget(await readSyncAll(db), live);
}

/**
 * readSyncAllTarget for the code that sends: a target found as the only
 * live server, with no server stored, is stored as the setting's server,
 * so a server added later leaves the notes where they go and a server
 * removed later hands them to no other one.
 */
export async function pinSyncAllTarget(db: DatabaseService, liveConfigIds?: string[]): Promise<string | null> {
  const setting = await readSyncAll(db);
  const target = syncAllTarget(setting, liveConfigIds ?? [...await db.getLiveSyncConfigIds()]);
  if (target !== null && setting.configId === null) await writeSyncAll(db, { ...setting, configId: target });
  return target;
}
