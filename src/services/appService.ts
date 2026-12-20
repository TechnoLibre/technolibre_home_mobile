import { Application, ApplicationID, ApplicationPairing, followedSync, pairingOf, PASSWORD_MODE, ServerSyncDefaults } from "../models/application";
import { AppAlreadyExistsError, NoAppMatchError } from "../js/errors";
import { normalizeOdooUrl } from "../utils/odooUrl";
import { DatabaseService } from "./databaseService";
import { sameServerUrl, syncConfigIdFor } from "../models/syncConfig";


export interface GetAppListResult {
  appList: Array<Application>;
}

export interface GetMatchesResult extends GetAppListResult {
  matches: Array<Application>;
}

/**
 * What changed in the application list: the kind; the sync config id the
 * application has after the change (the one it had, for a delete; null
 * without a database); for an edit that renamed it, the id before;
 * and whether the change touches the connection a chat bus runs on (the
 * address, user, password, database or Odoo version, or an application
 * added or deleted) or the id it runs under (a url spelled differently),
 * which autoSync, the poll interval and the ntfy fields do not. previousLeft is true on an edit whose id before is no
 * application's any more (another login, database or server; see
 * editLeavesConfigId): the rows under it belong to no account.
 */
export interface ApplicationsChange {
  kind: "add" | "edit" | "delete";
  configId: string | null;
  previousConfigId?: string;
  previousLeft?: boolean;
  realtimeRelevant: boolean;
}

const configIdOf = (app: Application): string | null =>
  app.database ? syncConfigIdFor(app.url, app.username, app.database) : null;

/**
 * The sync config id an edit leaves behind, or null when it keeps it or
 * moves it: an application with a database edited to another login,
 * database or server. A url merely spelled differently (scheme, letter
 * case, trailing slash) renames the id, its rows following
 * (renameSyncConfigId), so it leaves nothing.
 */
export function editLeavesConfigId(before: Application, after: Application): string | null {
  const id = configIdOf(before);
  if (id === null || id === configIdOf(after)) return null;
  const renames = before.username === after.username && sameServerUrl(before.url, after.url)
    && before.database === after.database;
  return renames ? null : id;
}

/** A hook around renameSyncConfigId, given both config ids. */
type RenameHook = (oldConfigId: string, newConfigId: string) => Promise<void> | void;

/** Same server once normalized, same username, same database. */
function sameServerAndAccount(a: Application, b: Application): boolean {
  return (
    normalizeOdooUrl(a.url) === normalizeOdooUrl(b.url) &&
    a.username === b.username &&
    (a.database ?? "") === (b.database ?? "")
  );
}

export class AppService {
  private _db: DatabaseService;
  /**
   * Awaited after each add, edit and delete that reached the database. A
   * listener that fails is logged and does not fail the change.
   */
  onChanged: ((change: ApplicationsChange) => Promise<void> | void) | null = null;
  /**
   * Awaited before an edit moves the sync rows from one config id to
   * another (renameSyncConfigId), with both ids: a writer of these rows
   * (a chat upload) stops and is held until afterRename, so none writes
   * while they move. A hook that fails is logged and does not stop the
   * rename.
   */
  beforeRename: RenameHook | null = null;
  /**
   * Awaited once the rows moved, or the move failed, after beforeRename
   * ran: the held writers go on under the new id. A hook that fails is
   * logged and does not fail the edit.
   */
  afterRename: RenameHook | null = null;
  /**
   * Awaited before an application's sync config id goes, with that id:
   * its row deleted (delete and clear), or an edit that leaves the id
   * with no application (another login, database or server, and no other
   * application keeping the id; a url merely spelled differently renames
   * instead). The chat push unregisters the phone from that server while
   * it still has the credentials. A hook that fails is logged and the
   * change goes on.
   */
  beforeDelete: ((configId: string) => Promise<void>) | null = null;

  constructor(db: DatabaseService) {
    this._db = db;
  }

  /**
   * Returns all of the current apps.
   *
   * @returns The current list of apps
   */
  public async getApps(): Promise<Array<Application>> {
    return this._db.getAllApplications();
  }

  /**
   * Adds an app.
   *
   * @param app - The app to add
   *
   * @returns True if the addition succeeded, otherwise false
   *
   * @throws AppAlreadyExistsError
   * Thrown if the app already exists.
   */
  public async add(app: Application): Promise<boolean> {
    const matches: Array<Application> = await this.matches(this.appIDFrom(app));

    if (matches.length !== 0) {
      throw new AppAlreadyExistsError();
    }

    await this._db.addApplication(app);
    const configId = configIdOf(app);
    await this.notify({ kind: "add", configId, realtimeRelevant: configId !== null });
    return true;
  }

  private async notifyDelete(app: Application): Promise<void> {
    const configId = configIdOf(app);
    await this.notify({ kind: "delete", configId, realtimeRelevant: configId !== null });
  }

  private async runBeforeDelete(app: Application): Promise<void> {
    const configId = configIdOf(app);
    if (configId === null) return;
    try {
      await this.beforeDelete?.(configId);
    } catch (e) {
      console.warn("[appService] delete hook failed:", e);
    }
  }

  private async notify(change: ApplicationsChange): Promise<void> {
    try {
      await this.onChanged?.(change);
    } catch (e) {
      console.warn("[appService] change listener failed:", e);
    }
  }

  /**
   * Clears the list of apps.
   */
  public async setOdooVersion(appID: ApplicationID, version: string): Promise<void> {
    await this._db.setApplicationOdooVersion(appID.url, appID.username, version);
  }

  public async clear(): Promise<boolean> {
    const apps = await this.getApps();
    for (const app of apps) {
      await this.runBeforeDelete(app);
      await this._db.deleteApplication(app.url, app.username);
      await this.notifyDelete(app);
    }
    return true;
  }

  /**
   * Deletes an app.
   *
   * @param appID - The id of the target app
   *
   * @returns True if the deletion succeeded, otherwise false
   *
   * @throws NoAppMatchError
   * Thrown if the list of matches is empty.
   */
  public async delete(appID: ApplicationID): Promise<boolean> {
    const matches: Array<Application> = await this.matches(appID);

    const matchingApp = matches?.[0];

    if (!matchingApp) {
      throw new NoAppMatchError();
    }

    await this.runBeforeDelete(matchingApp);
    await this._db.deleteApplication(matchingApp.url, matchingApp.username);
    // Its per-server entries no longer count in the notes' global status
    await this._db.refreshAllNoteSyncStatuses();
    await this.notifyDelete(matchingApp);
    return true;
  }

  /**
   * Edits an app. The new version is merged over the stored record, so the
   * fields the caller does not carry (the pairing fields of the edit form)
   * keep their stored values. A new non-empty password clears a
   * `needs_login` key state, as `setPassword` does. A key is only ever
   * sent to the server, account and database that issued it: an edit that
   * changes the URL (once normalized), the username or the database of a
   * record holding a key, without bringing a new key, returns the record to
   * `PASSWORD_MODE` and keeps its password.
   *
   * @param appID - The id of the target app
   *
   * @param newApp - The new version of the target app
   *
   * @returns True if the edit succeeded, otherwise false
   *
   * @throws NoAppMatchError
   * Thrown if the list of matches is empty.
   */
  public async edit(
    appID: ApplicationID,
    newApp: Application,
    options?: {
      ignorePassword?: boolean;
    }
  ): Promise<boolean> {
    const appIDMatches: Array<Application> = await this.matches(appID);
    const appToEdit = appIDMatches?.[0];

    if (!appToEdit) {
      throw new NoAppMatchError();
    }

    newApp = { ...appToEdit, ...newApp };
    if (options?.ignorePassword) {
      newApp.password = appToEdit.password;
    }
    if (newApp.keyState === "needs_login" && newApp.password && newApp.password !== appToEdit.password) {
      newApp.keyState = "";
    }
    if (
      appToEdit.apiKey !== "" &&
      newApp.apiKey === appToEdit.apiKey &&
      !sameServerAndAccount(appToEdit, newApp)
    ) {
      newApp = { ...newApp, ...PASSWORD_MODE };
    }
    const renames = appID.username === newApp.username && sameServerUrl(appID.url, newApp.url)
      && appToEdit.database === newApp.database;
    // The id left behind counts only when no other application keeps it
    const leaves = editLeavesConfigId(appToEdit, newApp);
    const left = leaves !== null
      && !(await this.getApps()).some((a) => !this.matchesID(appID, a) && configIdOf(a) === leaves);
    if (left) await this.runBeforeDelete(appToEdit);

    await this._db.updateApplication(
      appID.url,
      appID.username,
      Object.assign({}, newApp)
    );
    // Sync records are keyed "url|username|database". They follow the
    // application only when it still names the same server, user and
    // database (url spelled differently): a remote id means nothing
    // elsewhere, so other edits leave them behind, non-live, and the next
    // push creates new records.
    if (renames) {
      const oldConfigId = syncConfigIdFor(appID.url, appID.username, appToEdit.database);
      const newConfigId = syncConfigIdFor(newApp.url, newApp.username, newApp.database);
      if (oldConfigId !== newConfigId) await this.renameConfigId(oldConfigId, newConfigId);
    }
    await this._db.refreshAllNoteSyncStatuses();
    const before = configIdOf(appToEdit);
    const after = configIdOf(newApp);
    const connectionChanged = !sameServerUrl(appToEdit.url, newApp.url) || appToEdit.username !== newApp.username
      || appToEdit.password !== newApp.password || appToEdit.database !== newApp.database
      || appToEdit.odooVersion !== newApp.odooVersion;
    await this.notify({
      kind: "edit",
      configId: after,
      ...(before !== null && before !== after ? { previousConfigId: before } : {}),
      ...(left ? { previousLeft: true } : {}),
      // A respelled url renames the id with nothing else changed: the bus
      // of the old id stops (beforeRename) and starts here under the new one
      realtimeRelevant: (before !== null || after !== null) && (connectionChanged || before !== after),
    });
    return true;
  }

  /** Moves the sync rows to the new config id, between beforeRename and afterRename. */
  private async renameConfigId(oldConfigId: string, newConfigId: string): Promise<void> {
    const hook = async (fn: RenameHook | null) => {
      try {
        await fn?.(oldConfigId, newConfigId);
      } catch (e) {
        console.warn("[appService] rename hook failed:", e);
      }
    };
    await hook(this.beforeRename);
    try {
      await this._db.renameSyncConfigId(oldConfigId, newConfigId);
    } finally {
      await hook(this.afterRename);
    }
  }

  /** Writes the pairing fields of an app, leaving its other fields untouched. */
  public async setPairing(appID: ApplicationID, p: ApplicationPairing): Promise<void> {
    await this._db.setApplicationPairing(appID.url, appID.username, p);
  }

  /**
   * Stores the sync settings Odoo sent for an app (pairing, ping) and, when
   * the app follows Odoo (syncPrefsLocal false), applies them by
   * followedSync: each value Odoo sent, the app's default for one it did
   * not. Writes only these columns, and announces nothing: the caller
   * restarts what reads them. True when the applied autoSync or
   * pollIntervalMinutes changed; false for an app not found or kept local.
   */
  public async setServerSyncDefaults(appID: ApplicationID, server: ServerSyncDefaults): Promise<boolean> {
    const app = (await this.matches(appID))[0];
    if (!app) return false;
    const applied = app.syncPrefsLocal ? null : followedSync(server);
    await this._db.setApplicationServerSync(app.url, app.username, server, applied);
    return applied !== null
      && (applied.autoSync !== app.autoSync || applied.pollIntervalMinutes !== Number(app.pollIntervalMinutes));
  }

  /**
   * Writes the password of an app; "" leaves it with no stored password.
   * A non-empty password clears a `needs_login` key state, so the renewal
   * tries the new password once instead of waiting for a new pairing. A
   * paired application without a password has no chat (it opens no
   * session), so the change is announced as an edit touching the
   * connection: its chat bus stops or starts.
   */
  public async setPassword(appID: ApplicationID, password: string): Promise<void> {
    await this._db.setApplicationPassword(appID.url, appID.username, password);
    const app = (await this.matches(appID))[0];
    if (password && app?.keyState === "needs_login") {
      await this.setPairing(appID, { ...pairingOf(app), keyState: "" });
    }
    const configId = app ? configIdOf(app) : null;
    await this.notify({ kind: "edit", configId, realtimeRelevant: configId !== null });
  }

  /**
   * Returns the app for this user whose URL designates the same server once
   * both URLs pass through normalizeOdooUrl, or null when none does.
   */
  public async findByUrlAndUser(url: string, username: string): Promise<Application | null> {
    const target = normalizeOdooUrl(url);
    const apps = await this.getApps();
    return apps.find(
      (app) => app.username === username && normalizeOdooUrl(app.url) === target
    ) ?? null;
  }

  /**
   * Returns all the apps that match the provided app id.
   *
   * @param appID - The id of the target app
   *
   * @returns The list of apps that match the provided app id
   */
  public async matches(appID: ApplicationID): Promise<Array<Application>> {
    const appList: Array<Application> = await this.getApps();

    return appList.filter((app) => this.matchesID(appID, app));
  }

  /**
   * Returns the app that matches the provided app id.
   *
   * @param appID - The id of the target app
   *
   * @returns The app that matches the provided app id
   *
   * @throws NoAppMatchError
   * Thrown if the list of matches is empty.
   */
  public async getMatch(appID: ApplicationID): Promise<Application> {
    const matches = await this.matches(appID);

    if (matches.length === 0) {
      throw new NoAppMatchError();
    }

    return matches[0];
  }

  /**
   * Returns an app's id.
   *
   * @param app - The app to use to get the id
   *
   * @returns The app's id
   */
  public appIDFrom(app: Application): ApplicationID {
    return { url: app.url, username: app.username };
  }

  private matchesID(id: ApplicationID, app: Application): boolean {
    return id.url === app.url && id.username === app.username;
  }
}
