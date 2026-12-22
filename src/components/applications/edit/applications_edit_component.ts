import { onMounted, useState, xml } from "@odoo/owl";

import { Dialog } from "@capacitor/dialog";

import { BiometryUtils } from "../../../utils/biometryUtils";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import { defaultOfferDeps, offerPwnedCheck } from "../../../services/security/pwnedOffer";
import { ErrorMessages } from "../../../constants/errorMessages";

import { SyncService } from "../../../services/syncService";
import { networkService } from "../../../services/networkService";
import { syncConfigIdFor } from "../../../models/syncConfig";
import type { Application } from "../../../models/application";
import { editLeavesConfigId } from "../../../services/appService";
import { unsentChat, unsentChatLines } from "../../../services/chat/unsentChat";
import { CHAT_MAJOR, parseOdooMajor } from "../../../services/chat/chatSources";
import { installModule, moduleState, upgradeModule } from "../../../services/chat/chatModule";
import { recheckSummary } from "../../../services/odoo/serverModules";
import type { SyncCredentials } from "../../../services/odoo/odooRpcClient";
import { t } from "../../../i18n";

import { HeadingComponent } from "../../heading/heading_component";
import { ApplicationsPairingSectionComponent } from "../pairing/applications_pairing_section_component";
import type { AuthMode } from "../../../models/application";
import { DEFAULT_AUTO_SYNC, DEFAULT_POLL_MINUTES, followedSync, type ServerSyncDefaults } from "../../../models/application";

export class ApplicationsEditComponent extends EnhancedComponent {
    static template = xml`
<div id="applications-edit-component">
    <HeadingComponent title="t('heading.edit_application')"/>
    <ApplicationsPairingSectionComponent appId="state.originalAppID" onChange.bind="onPairingChange"/>
    <form
            id="app-edit__form"
            t-on-submit.prevent="onAppEditFormSubmit"
    >
        <div class="app-edit__form-group">
            <label for="app-edit__url"><t t-esc="t('label.website_address')"/></label>
            <input type="text" name="url" id="app-edit__url" autocomplete="off" autocapitalize="off"
                   t-att-placeholder="t('placeholder.example_url')" required="true" t-model="state.app.url"
                   t-att-readonly="state.keyMode"/>
        </div>
        <div class="app-edit__form-group">
            <label for="app-edit__username"><t t-esc="t('label.username')"/></label>
            <input type="text" name="username" id="app-edit__username" autocomplete="off" autocapitalize="off"
                   t-att-placeholder="t('placeholder.username')" required="true" t-model="state.app.username"
                   t-att-readonly="state.keyMode"/>
        </div>
        <div class="app-edit__form-group">
            <label for="app-edit__ignore_password"><t t-esc="t('button.ignore_password')"/></label>
            <input type="checkbox" name="ignore_password" id="app-edit__ignore_password" autocomplete="off"
                   t-model="state.app.ignore_password"/>
        </div>
        <t t-if="!state.app.ignore_password">
            <div class="app-edit__form-group">
                <label for="app-edit__password"><t t-esc="t('label.password')"/></label>
                <input type="password" name="password" id="app-edit__password" autocomplete="off" t-att-placeholder="t('placeholder.password')"
                       required="true" t-model="state.app.password"/>
                <p class="app-edit__warning" t-esc="t('pairing.password_warning')"/>
            </div>
        </t>

        <details class="app-edit__sync-section">
            <summary class="app-edit__sync-summary"><t t-esc="t('section.odoo_sync')"/></summary>

            <div class="app-edit__form-group">
                <label for="app-edit__database"><t t-esc="t('label.odoo_database')"/></label>
                <div class="app-edit__db-row">
                    <input type="text" name="database" id="app-edit__database" autocomplete="off" autocapitalize="off"
                           t-att-placeholder="t('placeholder.database')" t-model="state.app.database"
                           t-att-readonly="state.keyMode"/>
                    <button type="button" class="app-edit__autocomplete-btn"
                            t-on-click="autocompleteDatabase"
                            t-att-disabled="state.isLoadingDb || !state.app.url || state.keyMode">
                        <t t-if="state.isLoadingDb">…</t>
                        <t t-else=""><t t-esc="t('button.autocomplete')"/></t>
                    </button>
                </div>
                <t t-if="state.detectedVersion">
                    <span class="app-edit__detected-version" t-esc="state.detectedVersion"/>
                </t>
                <t t-if="state.chatModule">
                    <span class="app-edit__detected-version app-edit__chat-module" t-esc="t('chat.module_' + state.chatModule)"/>
                    <button type="button" class="app-edit__autocomplete-btn app-edit__chat-install"
                            t-if="state.chatModule === 'available'"
                            t-att-disabled="state.chatInstalling"
                            t-on-click="installChatModule">
                        <t t-if="state.chatInstalling"><t t-esc="t('chat.module_installing')"/></t>
                        <t t-else=""><t t-esc="t('chat.module_install')"/></t>
                    </button>
                    <button type="button" class="app-edit__autocomplete-btn app-edit__chat-upgrade"
                            t-if="state.chatCanUpgrade"
                            t-att-disabled="state.chatInstalling"
                            t-on-click="upgradeChatModule">
                        <t t-if="state.chatInstalling"><t t-esc="t('chat.module_upgrading')"/></t>
                        <t t-else=""><t t-esc="t('chat.module_upgrade')"/></t>
                    </button>
                    <span class="app-edit__chat-error" t-if="state.chatError" t-esc="state.chatError"/>
                </t>
            </div>

            <div class="app-edit__form-group" t-if="state.hasServer">
                <button type="button" class="app-edit__autocomplete-btn app-edit__recheck"
                        t-att-disabled="state.rechecking"
                        t-on-click="recheckServer">
                    <t t-if="state.rechecking"><t t-esc="t('server_recheck.running')"/></t>
                    <t t-else=""><t t-esc="t('server_recheck.button')"/></t>
                </button>
                <p class="app-edit__recheck-result" role="status" t-if="state.recheckLine" t-esc="state.recheckLine"/>
            </div>

            <div class="app-edit__form-group">
                <label for="app-edit__auto_sync"><t t-esc="t('label.auto_sync')"/></label>
                <label class="app-edit__toggle">
                    <input type="checkbox" id="app-edit__auto_sync" t-model="state.app.autoSync" aria-describedby="app-edit__sync-manual"/>
                    <span t-esc="state.app.autoSync ? t('label.enabled') : t('label.disabled')"/>
                </label>
                <!-- Always in the page: unticking fills it, and a live region inserted with its text is often not read -->
                <div id="app-edit__sync-manual" role="status" aria-live="polite">
                    <p class="app-edit__sync-manual" t-if="!state.app.autoSync" t-esc="t('applications.sync_manual')"/>
                </div>
                <t t-if="!state.app.autoSync and state.hasServer">
                    <button type="button" class="app-edit__autocomplete-btn app-edit__sync-now"
                            t-att-disabled="state.syncingNow" t-on-click="syncNow">
                        <t t-esc="state.syncingNow ? t('applications.sync_now_running') : t('applications.sync_now')"/>
                    </button>
                    <p class="app-edit__sync-now-result" role="status" t-esc="state.syncNowLine"/>
                </t>
            </div>

            <t t-if="state.app.autoSync">
                <div class="app-edit__form-group">
                    <label for="app-edit__poll_interval"><t t-esc="t('label.sync_interval')"/></label>
                    <select id="app-edit__poll_interval" t-model="state.app.pollIntervalMinutes">
                        <option value="1"><t t-esc="t('sync_interval.1_min')"/></option>
                        <option value="5"><t t-esc="t('sync_interval.5_min')"/></option>
                        <option value="15"><t t-esc="t('sync_interval.15_min')"/></option>
                        <option value="30"><t t-esc="t('sync_interval.30_min')"/></option>
                    </select>
                </div>
            </t>

            <div class="app-edit__form-group app-edit__sync-source">
                <p class="app-edit__sync-source-line" t-if="syncLocal" t-esc="t('applications.sync_local')"/>
                <p class="app-edit__sync-source-line" t-elif="serverSyncKnown" t-esc="t('applications.sync_follows_odoo')"/>
                <p class="app-edit__sync-source-line" t-else="" t-esc="t('applications.sync_app_default')"/>
                <button type="button" class="app-edit__autocomplete-btn app-edit__sync-reset"
                        t-if="syncLocal" t-on-click="resetSyncSettings">
                    <t t-if="serverSyncKnown"><t t-esc="t('applications.sync_reset_to_odoo')"/></t>
                    <t t-else=""><t t-esc="t('applications.sync_reset_to_default')"/></t>
                </button>
            </div>

            <details class="app-edit__ntfy-section">
                <summary class="app-edit__ntfy-summary"><t t-esc="t('section.ntfy_optional')"/></summary>
                <div class="app-edit__form-group">
                    <label for="app-edit__ntfy_url"><t t-esc="t('label.ntfy_server_url')"/></label>
                    <input type="url" id="app-edit__ntfy_url" autocomplete="off"
                           t-att-placeholder="t('placeholder.ntfy_url')" t-model="state.app.ntfyUrl"/>
                </div>
                <div class="app-edit__form-group">
                    <label for="app-edit__ntfy_topic"><t t-esc="t('label.ntfy_topic')"/></label>
                    <input type="text" id="app-edit__ntfy_topic" autocomplete="off"
                           t-att-placeholder="t('placeholder.ntfy_topic')" t-model="state.app.ntfyTopic"/>
                </div>
                <p class="app-edit__ntfy-hint">
                    Configurez le même topic dans Odoo (Paramètres → ERPLibre Mobile).
                </p>
            </details>
        </details>

        <div class="app-edit__form-group app-edit__form-actions">
            <input type="submit" id="app-edit__submit" value="Modifier"/>
            <button type="button" id="app-edit__cancel" t-on-click="onCancelClick"><t t-esc="t('button.cancel')"/></button>
        </div>
    </form>
</div>
  `;

    static components = { HeadingComponent, ApplicationsPairingSectionComponent };

    setup() {
        this.state = useState({
            app: {
                url: "",
                username: "",
                password: "",
                ignore_password: true,
                database: "",
                odooVersion: "",
                autoSync: DEFAULT_AUTO_SYNC,
                pollIntervalMinutes: DEFAULT_POLL_MINUTES,
                ntfyUrl: "",
                ntfyTopic: "",
            },
            originalAppID: {
                url: "",
                username: "",
            },
            isLoadingDb: false,
            detectedVersion: "",
            chatModule: "",
            chatInstalling: false,
            chatCanUpgrade: false,
            chatError: "",
            // « Recheck the server »: shown once the stored app has a database
            hasServer: false,
            rechecking: false,
            recheckLine: "",
            // « Synchroniser maintenant », offered while automatic sync is unticked
            syncingNow: false,
            syncNowLine: "",
            // Outside `app`, which is merged over the stored record on save.
            // Read-only until `loadAppData` has read the stored mode.
            keyMode: true,
            // The sync settings the save compares the form with (syncLocal):
            // as stored, or what « Back to Odoo's setting » put back.
            syncBase: { autoSync: DEFAULT_AUTO_SYNC, pollIntervalMinutes: DEFAULT_POLL_MINUTES, local: false },
            // What Odoo last sent (serverAutoSync, serverPollIntervalMinutes)
            serverSync: { autoSync: null, pollIntervalMinutes: null } as ServerSyncDefaults,
        });

        this.setParams();
        onMounted(() => this.loadAppData());
    }

    /**
     * The server, account and database of a key-mode record are those its
     * key was issued for, so they are read-only while it signs in with it;
     * `keyMode` comes from the stored record in `loadAppData`, and starts
     * true so the fields are read-only before that read. `AppService.edit`
     * drops the key of any record whose server, account or database
     * changes anyway. A change of mode reads the sync fields again: a
     * pairing replaces the database, the Odoo version and the ntfy fields,
     * which a save of the form would otherwise write back.
     */
    onPairingChange(authMode: AuthMode): void {
        const keyMode = authMode === "apikey";
        if (keyMode === this.state.keyMode) return;
        this.state.keyMode = keyMode;
        void this.loadAppData();
    }

    /**
     * Whether the sync settings of the form save as a choice of this phone
     * (syncPrefsLocal): they were one, or the form changed them. The
     * interval compares by Number(), the <select> giving a string.
     */
    get syncLocal(): boolean {
        const base = this.state.syncBase;
        return base.local
            || !!this.state.app.autoSync !== base.autoSync
            || Number(this.state.app.pollIntervalMinutes) !== base.pollIntervalMinutes;
    }

    /** Whether Odoo sent a sync setting for this record (pairing, ping). */
    get serverSyncKnown(): boolean {
        const s = this.state.serverSync;
        return s.autoSync !== null || s.pollIntervalMinutes !== null;
    }

    /**
     * Puts the form back on what Odoo sent, or the app's defaults for what
     * it did not (followedSync): saved unchanged, the record follows Odoo
     * again.
     */
    resetSyncSettings(): void {
        const followed = followedSync(this.state.serverSync);
        this.state.app.autoSync = followed.autoSync;
        this.state.app.pollIntervalMinutes = followed.pollIntervalMinutes;
        this.state.syncBase = { ...followed, local: false };
    }

    async autocompleteDatabase(): Promise<void> {
        const url = this.state.app.url;
        if (!url || this.state.keyMode) return;
        this.state.isLoadingDb = true;
        this.state.detectedVersion = "";
        try {
            const [databases, version] = await Promise.all([
                this.syncService.listDatabases(url),
                this.syncService.getServerVersion(url),
            ]);
            if (version) {
                this.state.app.odooVersion = version;
                this.state.detectedVersion = `Odoo ${version}`;
                // Persist immediately so it shows on next open without re-running Autocomplete
                await this.appService.setOdooVersion(this.state.originalAppID, version);
            }
            if (databases.length === 0) {
                Dialog.alert({ message: "Aucune base de données trouvée sur ce serveur." });
            } else if (databases.length === 1) {
                this.state.app.database = databases[0];
            } else {
                const list = databases.map((db, i) => `${i + 1}. ${db}`).join("\n");
                const choice = window.prompt(`Plusieurs bases trouvées:\n${list}\n\nEntrez le numéro ou le nom:`);
                if (!choice) return;
                const idx = parseInt(choice, 10);
                if (!isNaN(idx) && idx >= 1 && idx <= databases.length) {
                    this.state.app.database = databases[idx - 1];
                } else if (databases.includes(choice)) {
                    this.state.app.database = choice;
                } else {
                    Dialog.alert({ message: `Base de données introuvable: ${choice}` });
                }
            }
        } catch (error: unknown) {
            Dialog.alert({ message: error instanceof Error ? error.message : "Erreur lors de la récupération des bases." });
        } finally {
            this.state.isLoadingDb = false;
        }
    }

    async onAppEditFormSubmit(): Promise<void> {
        if (
            this.state.app.url === "" ||
            this.state.app.username === "" ||
            (this.state.app.ignore_password === false && this.state.app.password === "")
        ) {
            return;
        }

        if (!(await this.confirmChatLeft())) return;

        const isBiometricAuthSuccessful: boolean = await BiometryUtils.authenticateIfAvailable();

        if (!isBiometricAuthSuccessful) {
            Dialog.alert({ message: ErrorMessages.BIOMETRIC_AUTH });
            return;
        }

        let saveSucceeded: boolean = false;

        const ignore = this.state.app.ignore_password === true;

        try {
            saveSucceeded = await this.appService.edit(
                this.state.originalAppID,
                { ...this.state.app, syncPrefsLocal: this.syncLocal },
                { ignorePassword: ignore },
            );
        } catch (error: unknown) {
            if (error instanceof Error) {
                Dialog.alert({ message: error.message });
                return;
            }
        }

        if (!saveSucceeded) {
            Dialog.alert({ message: ErrorMessages.APP_SAVE });
            return;
        }

        // A password left as stored (ignore_password) is not a new one: nothing to offer
        if (!ignore) {
            await offerPwnedCheck(
                { password: this.state.app.password, account: `${this.state.app.url}|${this.state.app.username}` },
                defaultOfferDeps({ securityLog: this.securityLog }),
            );
        }
        this.notificationService.reload();
        this.clearFormFields();
        window.history.back();
    }

    /**
     * An edit to another login, database or server erases the chat of the
     * id it leaves (editLeavesConfigId): when posts or files of that chat
     * are not sent yet, they are announced as on a delete and the save
     * waits for a yes. True to go on, also when the stored application
     * cannot be read.
     */
    private async confirmChatLeft(): Promise<boolean> {
        let stored: Application;
        try {
            stored = await this.appService.getMatch(this.state.originalAppID);
        } catch {
            return true;
        }
        const left = editLeavesConfigId(stored, this.state.app as unknown as Application);
        if (left === null) return true;
        const unsent = await unsentChat(this.syncService.chat, left);
        if (unsent.posts === 0 && unsent.files === 0) return true;
        return confirm(this.t("dialog.confirm_edit_app_chat") + unsentChatLines(unsent, "dialog.confirm_edit_app_chat_posts"));
    }

    onCancelClick(): void {
        this.clearFormFields();
        window.history.back();
    }

    private async loadAppData(): Promise<void> {
        try {
            const app = await this.appService.getMatch({
                url: this.state.originalAppID.url,
                username: this.state.originalAppID.username,
            });
            this.state.app.database = app.database ?? "";
            this.state.app.odooVersion = app.odooVersion ?? "";
            this.state.app.autoSync = app.autoSync ?? DEFAULT_AUTO_SYNC;
            this.state.app.pollIntervalMinutes = app.pollIntervalMinutes ?? DEFAULT_POLL_MINUTES;
            this.state.syncBase = {
                autoSync: !!this.state.app.autoSync,
                pollIntervalMinutes: Number(this.state.app.pollIntervalMinutes),
                local: !!app.syncPrefsLocal,
            };
            this.state.serverSync = {
                autoSync: app.serverAutoSync ?? null,
                pollIntervalMinutes: app.serverPollIntervalMinutes ?? null,
            };
            this.state.app.ntfyUrl = app.ntfyUrl ?? "";
            this.state.app.ntfyTopic = app.ntfyTopic ?? "";
            this.state.keyMode = app.authMode === "apikey";
            if (app.odooVersion) {
                this.state.detectedVersion = `Odoo ${app.odooVersion}`;
            }
            this.chatApp = app;
            this.state.hasServer = this.chatTarget() !== null;
        } catch {
            // App not found or migration not yet run — keep defaults
            this.state.keyMode = false;
            return;
        }
        await this.loadChatModule();
    }

    private chatApp: any = null;

    /** Credentials and sync config id of the stored app, null without a database. */
    private chatTarget(): { creds: ReturnType<typeof SyncService.credentialsFrom>; configId: string } | null {
        const app = this.chatApp;
        if (!app || !app.database) return null;
        return {
            creds: SyncService.credentialsFrom(app, app.database),
            configId: syncConfigIdFor(app.url, app.username, app.database),
        };
    }

    /**
     * Shows the chat server module state for an app whose stored version is
     * Odoo 18; a blank or other version shows nothing, as the stored string
     * is cheaper than a login to ask the server. A failed probe reads
     * "unknown". Runs after the form data, so it never delays the form.
     */
    private async loadChatModule(): Promise<void> {
        const target = this.chatTarget();
        if (!target || parseOdooMajor(this.chatApp.odooVersion ?? "") !== CHAT_MAJOR) return;
        try {
            const online = await networkService.isOnline();
            this.state.chatModule = await moduleState(
                this.syncService.rpc, this.syncService.capabilities, target.creds, { online }
            );
            await this.refreshChatCanUpgrade(target.creds);
        } catch {
            this.state.chatModule = "unknown";
        }
    }

    /** The upgrade is offered to a system user on an outdated module only; a failed check hides it. */
    private async refreshChatCanUpgrade(creds: SyncCredentials): Promise<void> {
        this.state.chatCanUpgrade = false;
        if (this.state.chatModule !== "outdated") return;
        try {
            this.state.chatCanUpgrade = (await this.syncService.rpc.sessionInfo(creds)).isSystem;
        } catch {
            this.state.chatCanUpgrade = false;
        }
    }

    /**
     * Upgrades the module for a system user, persists and shows the state
     * returned, and queues the account's device mark for the new level
     * (afterModuleChange, not awaited); a failure shows an error line.
     */
    async upgradeChatModule(): Promise<void> {
        const target = this.chatTarget();
        if (!target || !this.state.chatCanUpgrade || this.state.chatInstalling) return;
        this.state.chatInstalling = true;
        this.state.chatError = "";
        try {
            const next = await upgradeModule(this.syncService.rpc, this.syncService.capabilities, target.creds);
            await this.chatService.repo.setSourceState({
                configId: target.configId, moduleState: next.state, moduleLevel: next.level,
            });
            void this.chatService.afterModuleChange(target.configId);
            this.state.chatModule = next.state;
            await this.refreshChatCanUpgrade(target.creds);
        } catch {
            this.state.chatError = t("chat.module_upgrade_error");
        } finally {
            this.state.chatInstalling = false;
        }
    }

    /**
     * Installs the module, persists and shows the state returned, and
     * queues the account's device mark for the new level
     * (afterModuleChange, not awaited); a failure shows an error line.
     */
    async installChatModule(): Promise<void> {
        const target = this.chatTarget();
        if (!target || this.state.chatInstalling) return;
        this.state.chatInstalling = true;
        this.state.chatError = "";
        try {
            const next = await installModule(this.syncService.rpc, this.syncService.capabilities, target.creds);
            await this.chatService.repo.setSourceState({
                configId: target.configId, moduleState: next.state, moduleLevel: next.level,
            });
            void this.chatService.afterModuleChange(target.configId);
            this.state.chatModule = next.state;
        } catch {
            this.state.chatError = t("chat.module_install_error");
        } finally {
            this.state.chatInstalling = false;
        }
    }

    /**
     * « Recheck the server »: probes the optional modules of the stored
     * app's server again, dropping every probe cached for it once the
     * server answers (SyncService.recheckOptionalModels with clear), then
     * shows in one line what was found, or that the server is unreachable
     * or refused with its error (recheckSummary); a recheck that throws,
     * which only a local database failure does, reads as a failed check
     * with its message. An app on Odoo 18 then reads its chat module
     * state again, its cache being gone. Offline, nothing is sent and the
     * cache stays.
     */
    async recheckServer(): Promise<void> {
        const target = this.chatTarget();
        if (!target || this.state.rechecking) return;
        this.state.rechecking = true;
        this.state.recheckLine = "";
        try {
            const online = await networkService.isOnline();
            const result = await this.syncService.recheckOptionalModels(target.creds, { online, clear: true });
            this.state.recheckLine = recheckSummary(result);
            if (result.reached) await this.loadChatModule();
        } catch (e: unknown) {
            this.state.recheckLine = t("server_recheck.failed", { error: e instanceof Error ? e.message : String(e) });
        } finally {
            this.state.rechecking = false;
        }
    }

    /**
     * « Synchroniser maintenant »: syncs the stored app's server
     * (NotificationService.syncNow), whatever its automatic sync, and says
     * in one line how it went: done, out of reach, the count of errors, or
     * the failure. Offline, nothing is tried.
     */
    async syncNow(): Promise<void> {
        const target = this.chatTarget();
        if (!target || this.state.syncingNow) return;
        this.state.syncingNow = true;
        this.state.syncNowLine = "";
        try {
            if (!(await networkService.isOnline())) {
                this.state.syncNowLine = t("applications.sync_now_offline");
                return;
            }
            const result = await this.notificationService.syncNow(target.configId);
            const errors = result.errors.length;
            this.state.syncNowLine = result.unreachable ? t("applications.sync_now_unreachable")
                : errors === 0 ? t("applications.sync_now_done")
                : t(`applications.sync_now_errors_${errors === 1 ? "one" : "other"}`, { count: errors });
        } catch (e: unknown) {
            this.state.syncNowLine = t("applications.sync_now_failed", { error: e instanceof Error ? e.message : String(e) });
        } finally {
            this.state.syncingNow = false;
        }
    }

    private setParams() {
        const params = this.router.getRouteParams(window.location.pathname, "/applications/edit/:url/:username");
        this.state.app.url = decodeURIComponent(params?.get("url") || "");
        this.state.app.username = decodeURIComponent(params?.get("username") || "");
        this.state.originalAppID.url = this.state.app.url;
        this.state.originalAppID.username = this.state.app.username;
    }

    private clearFormFields(): void {
        this.state.app.url = "";
        this.state.app.username = "";
        this.state.app.password = "";
        this.state.app.database = "";
        this.state.app.odooVersion = "";
        this.state.app.autoSync = DEFAULT_AUTO_SYNC;
        this.state.app.pollIntervalMinutes = DEFAULT_POLL_MINUTES;
        this.state.app.ntfyUrl = "";
        this.state.app.ntfyTopic = "";
    }
}
