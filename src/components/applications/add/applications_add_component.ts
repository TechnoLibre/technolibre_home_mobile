import { useState, xml } from "@odoo/owl";

import { Dialog } from "@capacitor/dialog";

import { BiometryUtils } from "../../../utils/biometryUtils";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import { defaultOfferDeps, offerPwnedCheck } from "../../../services/security/pwnedOffer";
import { ErrorMessages } from "../../../constants/errorMessages";

import { HeadingComponent } from "../../heading/heading_component";
import { OptionsHelpComponent } from "../../options/help/options_help_component";
import { OptionsIconComponent } from "../../options/optionsIcons";
import { DEFAULT_AUTO_SYNC, DEFAULT_POLL_MINUTES, PASSWORD_MODE } from "../../../models/application";

/**
 * The Ajouter page of Applications: pairing first (scan a QR, log in), then
 * the manual form folded under « ou saisir manuellement ».
 *
 * The root is a full-height column: the heading, then .app-add__scroll, the
 * only part that scrolls, then the action bar (Annuler, Ajouter). The bar
 * shows while the manual block is open (state.manualOpen, kept by
 * onManualToggle) and sits outside the scroll, so the page's shrink above
 * the soft keyboard keeps it right over the keyboard. Its Ajouter submits
 * the form through the form attribute. The eye of the password field flips
 * state.showPassword, which switches the field between password and text.
 * Odoo sync and NTFY are two sibling collapsible rows of one card.
 */
export class ApplicationsAddComponent extends EnhancedComponent {
	static template = xml`
    <div id="applications-add-component">
      <HeadingComponent title="t('heading.add_application')" />
      <div class="app-add__scroll">
        <div class="app-add__pair-actions">
          <button type="button" id="app-add__pair-scan" t-on-click="() => this.navigate('/applications/pair/scan')">
            <t t-esc="t('pairing.add.scan')"/>
          </button>
          <button type="button" id="app-add__pair-login" t-on-click="() => this.navigate('/applications/pair/login')">
            <t t-esc="t('pairing.add.login')"/>
          </button>
        </div>
        <details class="app-add__manual-section" t-on-toggle="onManualToggle">
          <summary class="app-add__manual-summary">
            <span class="app-add__manual-label" t-esc="t('app_form.or_manual')"/>
            <span class="app-add__chevron" aria-hidden="true"><OptionsIconComponent name="'chevron'"/></span>
          </summary>
          <form
            id="app-add__form"
            t-on-submit="event => this.onAppAddFormSubmit(event)"
          >
            <div class="app-add__form-group">
              <label for="app-add__url"><t t-esc="t('label.website_address')"/></label>
              <input type="text" name="url" id="app-add__url" autocomplete="off" autocapitalize="off" t-att-placeholder="t('placeholder.example_url')" required="true" t-model="state.app.url" />
            </div>
            <div class="app-add__form-group">
              <label for="app-add__username"><t t-esc="t('label.username')"/></label>
              <input type="text" name="username" id="app-add__username" autocomplete="off" autocapitalize="off" t-att-placeholder="t('placeholder.username')" required="true" t-model="state.app.username" />
            </div>
            <div class="app-add__form-group">
              <label for="app-add__password"><t t-esc="t('label.password')"/></label>
              <div class="app-add__password-row">
                <input t-att-type="state.showPassword ? 'text' : 'password'" name="password" id="app-add__password" autocomplete="off" autocapitalize="off" t-att-placeholder="t('placeholder.password')" required="true" t-model="state.app.password" />
                <button type="button" class="app-add__eye"
                        t-att-aria-pressed="state.showPassword ? 'true' : 'false'"
                        t-att-aria-label="state.showPassword ? t('app_form.hide_password') : t('app_form.show_password')"
                        t-on-click="togglePassword">
                  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2"
                       stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
                    <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z"/>
                    <path t-if="state.showPassword" d="M4 4l16 16"/>
                  </svg>
                </button>
              </div>
              <div class="app-add__hint-row">
                <p class="app-add__hint" t-esc="t('app_form.password_short')"/>
                <OptionsHelpComponent id="'app-add__password-help'" title="t('label.password')" text="t('pairing.password_warning')"/>
              </div>
            </div>

            <div class="app-add__optional">
              <details class="app-add__sync-section">
                <summary class="app-add__optional-row app-add__sync-summary">
                  <OptionsIconComponent name="'sync'"/>
                  <span class="app-add__optional-title" t-esc="t('app_form.sync_title')"/>
                  <span class="app-add__optional-tag" t-esc="t('app_form.optional')"/>
                  <span class="app-add__chevron" aria-hidden="true"><OptionsIconComponent name="'chevron'"/></span>
                </summary>
                <div class="app-add__optional-body">
                  <div class="app-add__form-group">
                    <label for="app-add__database"><t t-esc="t('label.odoo_database')"/></label>
                    <div class="app-add__db-row">
                      <input type="text" id="app-add__database" autocomplete="off" autocapitalize="off"
                             t-att-placeholder="t('placeholder.database')" t-model="state.app.database" />
                      <button type="button" class="app-add__autocomplete-btn"
                              t-on-click="autocompleteDatabase"
                              t-att-disabled="state.isLoadingDb || !state.app.url">
                        <t t-if="state.isLoadingDb">…</t>
                        <t t-else=""><t t-esc="t('button.autocomplete')"/></t>
                      </button>
                    </div>
                    <t t-if="state.detectedVersion">
                      <span class="app-add__detected-version" t-esc="state.detectedVersion" />
                    </t>
                  </div>

                  <label class="options-check"><input type="checkbox" id="app-add__auto_sync" t-model="state.app.autoSync" aria-describedby="app-add__sync-manual"/><t t-esc="t('label.auto_sync')"/></label>
                  <!-- Always in the page: unticking fills it, and a live region inserted with its text is often not read -->
                  <div id="app-add__sync-manual" role="status" aria-live="polite">
                    <p class="app-add__sync-manual" t-if="!state.app.autoSync" t-esc="t('applications.sync_manual')"/>
                  </div>

                  <t t-if="state.app.autoSync">
                    <div class="app-add__form-group">
                      <label for="app-add__poll_interval"><t t-esc="t('label.sync_interval')"/></label>
                      <select id="app-add__poll_interval" t-model="state.app.pollIntervalMinutes">
                        <option value="1"><t t-esc="t('sync_interval.1_min')"/></option>
                        <option value="5"><t t-esc="t('sync_interval.5_min')"/></option>
                        <option value="15"><t t-esc="t('sync_interval.15_min')"/></option>
                        <option value="30"><t t-esc="t('sync_interval.30_min')"/></option>
                      </select>
                    </div>
                  </t>
                </div>
              </details>

              <details class="app-add__ntfy-section">
                <summary class="app-add__optional-row app-add__ntfy-summary">
                  <OptionsIconComponent name="'bell'"/>
                  <span class="app-add__optional-title" t-esc="t('app_form.ntfy_title')"/>
                  <span class="app-add__optional-tag" t-esc="t('app_form.optional')"/>
                  <span class="app-add__chevron" aria-hidden="true"><OptionsIconComponent name="'chevron'"/></span>
                </summary>
                <div class="app-add__optional-body">
                  <div class="app-add__form-group">
                    <label for="app-add__ntfy_url"><t t-esc="t('label.ntfy_server_url')"/></label>
                    <input type="url" id="app-add__ntfy_url" autocomplete="off"
                           t-att-placeholder="t('placeholder.ntfy_url')" t-model="state.app.ntfyUrl" />
                  </div>
                  <div class="app-add__form-group">
                    <label for="app-add__ntfy_topic"><t t-esc="t('label.ntfy_topic')"/></label>
                    <input type="text" id="app-add__ntfy_topic" autocomplete="off"
                           t-att-placeholder="t('placeholder.ntfy_topic')" t-model="state.app.ntfyTopic" />
                  </div>
                  <p class="app-add__ntfy-hint" t-esc="t('app_form.ntfy_hint')"/>
                </div>
              </details>
            </div>
          </form>
        </details>
      </div>
      <div class="app-add__actions" t-if="state.manualOpen">
        <button type="button" id="app-add__cancel" t-on-click="onCancelClick"><t t-esc="t('button.cancel')"/></button>
        <button type="submit" id="app-add__submit" form="app-add__form"><t t-esc="t('app_form.add')"/></button>
      </div>
    </div>
  `;

	static components = { HeadingComponent, OptionsIconComponent, OptionsHelpComponent };

	setup() {
		this.state = useState({
			app: {
				url: "",
				username: "",
				password: "",
				database: "",
				odooVersion: "",
				autoSync: DEFAULT_AUTO_SYNC,
				pollIntervalMinutes: DEFAULT_POLL_MINUTES,
				ntfyUrl: "",
				ntfyTopic: "",
				...PASSWORD_MODE,
			},
			isLoadingDb: false,
			detectedVersion: "",
			manualOpen: false,
			showPassword: false,
		});
	}

	/** Follows the manual block's open state, which shows or hides the action bar. */
	onManualToggle(ev: Event): void {
		this.state.manualOpen = ((ev.currentTarget ?? ev.target) as HTMLDetailsElement).open;
	}

	/** Shows the password as text, or masks it again. */
	togglePassword(): void {
		this.state.showPassword = !this.state.showPassword;
	}

	async autocompleteDatabase(): Promise<void> {
		const url = this.state.app.url;
		if (!url) return;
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

	async onAppAddFormSubmit(event: Pick<Event, "preventDefault">): Promise<void> {
		event.preventDefault();

		if (this.state.app.url === "" || this.state.app.username === "" || this.state.app.password === "") {
			Dialog.alert({ message: ErrorMessages.EMPTY_FIELDS });
			return;
		}

		const isBiometricAuthSuccessful: boolean = await BiometryUtils.authenticateIfAvailable();

		if (!isBiometricAuthSuccessful) {
			Dialog.alert({ message: ErrorMessages.BIOMETRIC_AUTH });
			return;
		}

		// Settings changed from the app's defaults are a choice of this phone,
		// kept should the record later pair and follow Odoo.
		const newApp = Object.assign({}, this.state.app, {
			syncPrefsLocal: !!this.state.app.autoSync !== DEFAULT_AUTO_SYNC
				|| Number(this.state.app.pollIntervalMinutes) !== DEFAULT_POLL_MINUTES,
		});

		let saveSucceeded: boolean = false;

		try {
			saveSucceeded = await this.appService.add(newApp);
		} catch (error: unknown) {
			if (error instanceof Error) {
				Dialog.alert({ message: error.message });
				return;
			}
		}

		if (!saveSucceeded) {
			return;
		}

		// Offered before the form is cleared, which empties the password
		await offerPwnedCheck(
			{ password: newApp.password, account: `${newApp.url}|${newApp.username}` },
			defaultOfferDeps({ securityLog: this.securityLog }),
		);
		this.notificationService.reload();
		this.clearFormFields();
		window.history.back();
	}

	onCancelClick(): void {
		this.clearFormFields();
		window.history.back();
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
