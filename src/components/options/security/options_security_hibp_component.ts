import { onMounted, onWillUnmount, useRef, useState, xml } from "@odoo/owl";
import { Capacitor } from "@capacitor/core";

import { EnhancedComponent } from "../../../js/enhancedComponent";
import { HeadingComponent } from "../../heading/heading_component";
import { SecurityPlugin } from "../../../plugins/securityPlugin";
import type { HibpState, SecurityPluginInterface } from "../../../plugins/securityPlugin";
import { checkPassword, hibpEntry, storedPasswords } from "../../../services/security/hibp";
import type { HibpResult, StoredPassword } from "../../../services/security/hibp";
import { formatCount } from "../../../services/security/pwnedOffer";
import type { NewSecurityLogEntry } from "../../../services/security/securityLog";
import type { Finding } from "./findings";
import { SECURITY_ROUTE, SECURITY_SETTINGS_ID } from "./options_security_component";
import { SecurityFindingCard } from "./security_finding_card";

/** The hub's « Réglages » section, where the option of the check is. */
export const SECURITY_HIBP_SETTINGS_URL = `${SECURITY_ROUTE}#${SECURITY_SETTINGS_ID}`;

/**
 * One checked stored password, as the page keeps it: who it belongs to and
 * what the check gave, never the password itself.
 */
interface StoredCard {
    label: string;
    secret: StoredPassword["secret"];
    editRoute: string | null;
    result: HibpResult;
}

/** The finding a result shows as: to fix when leaked, OK when not found, unknown on an error. */
function resultFinding(id: string, r: HibpResult, editRoute: string | null): Finding {
    if (r.kind === "found") {
        return {
            id, status: "fix", textKey: "security.hibp.found", textParams: { count: formatCount(r.count) },
            ...(editRoute ? { link: { url: editRoute, labelKey: "security.hibp.change" } } : {}),
        };
    }
    if (r.kind === "not_found") return { id, status: "ok", textKey: "security.hibp.not_found" };
    return { id, status: "unknown", textKey: `security.hibp.error.${r.code}` };
}

/**
 * Options › Sécurité › Mot de passe divulgué: the leaked password check of
 * Have I Been Pwned, by k-anonymity (hibp.ts). The lead says what leaves
 * the phone: 5 characters of a SHA-1. In a -PnoHibp build the page says
 * « Retiré de cette version » and nothing else; with the option off it
 * links to the hub's « Réglages »; off Android it says the check runs in
 * the app. Nothing is contacted at mount.
 *
 * « Vérifier les mots de passe enregistrés » reads the Odoo records and
 * the SSH servers, checks each stored password, one range per distinct
 * prefix, and shows one card each: to fix with a link to the account's
 * edit page when leaked, OK when not found, unknown on an error. The list
 * of passwords is a local of the handler; the state keeps per card only
 * its label, its edit route and its result.
 *
 * « Vérifier un mot de passe » reads the typed password from the field's
 * DOM value, never from the state, and empties the field before the check
 * starts, whatever its result. Each result found or not found goes to the
 * security log, a stored one with its account, a typed one without.
 */
export class OptionsSecurityHibpComponent extends EnhancedComponent {
    static template = xml`
    <div id="options-security-hibp-component" class="guide security">
      <HeadingComponent title="t('security.hibp.title')" breadcrumbs="breadcrumbs"/>
      <div class="guide__body">
        <p class="guide__lead" t-esc="t('security.hibp.intro')"/>
        <p t-if="!native" class="guide__muted security__native-only" t-esc="t('security.hibp.native_only')"/>
        <p t-elif="state.hibp === undefined" class="guide__muted" t-esc="t('security.hibp.reading')"/>
        <p t-elif="state.hibp === null" class="guide__error" t-esc="t('security.hibp.read_failed')"/>
        <p t-elif="!state.hibp.inBuild" class="guide__muted security__hibp-removed" t-esc="t('security.hibp.removed')"/>
        <t t-elif="!state.hibp.option">
          <p class="guide__muted" t-esc="t('security.hibp.option_off')"/>
          <button type="button" class="guide__action guide__go" data-open-settings=""
                  t-on-click="() => this.navigate(settingsUrl)">
            <t t-esc="t('security.hibp.open_settings')"/> <span aria-hidden="true">›</span>
          </button>
        </t>
        <t t-else="">
          <section class="guide__section" aria-labelledby="security-hibp-stored">
            <h2 id="security-hibp-stored" t-esc="t('security.hibp.stored.title')"/>
            <p class="guide__muted" t-esc="t('security.hibp.stored.intro')"/>
            <button type="button" class="guide__action guide__go" data-check-stored=""
                    t-att-disabled="state.checkingStored" t-att-aria-busy="state.checkingStored ? 'true' : 'false'"
                    t-on-click="() => this.checkStored()">
              <t t-esc="t(state.checkingStored ? 'security.hibp.checking' : 'security.hibp.check_stored')"/>
            </button>
            <p t-if="state.storedFailed" class="guide__error" t-esc="t('security.hibp.stored.failed')"/>
            <p t-elif="state.stored and !state.stored.length" class="guide__muted" t-esc="t('security.hibp.stored.none')"/>
            <ul t-elif="state.stored" class="guide__checks security__findings">
              <SecurityFindingCard t-foreach="state.stored" t-as="card" t-key="card_index"
                                   finding="storedFinding(card, card_index)" level="3" scope="'hibp'"
                                   title="storedTitle(card)"/>
            </ul>
          </section>

          <section class="guide__section" aria-labelledby="security-hibp-typed">
            <h2 id="security-hibp-typed" t-esc="t('security.hibp.typed.title')"/>
            <form class="security__hibp-form" t-on-submit.prevent="() => this.checkTyped()">
              <label for="security-hibp-input" t-esc="t('security.hibp.typed.label')"/>
              <input id="security-hibp-input" type="password" autocomplete="off" t-ref="typed"/>
              <button type="button" class="guide__action guide__go" data-check-typed=""
                      t-att-disabled="state.checkingTyped" t-att-aria-busy="state.checkingTyped ? 'true' : 'false'"
                      t-on-click="() => this.checkTyped()">
                <t t-esc="t(state.checkingTyped ? 'security.hibp.checking' : 'security.hibp.check_typed')"/>
              </button>
            </form>
            <ul t-if="state.typed" class="guide__checks security__findings">
              <SecurityFindingCard finding="typedFinding" level="3" title="t('security.hibp.typed.result')"/>
            </ul>
          </section>
        </t>
        <p class="sr-only" role="status" t-esc="state.live"/>
      </div>
    </div>
  `;

    static components = { HeadingComponent, SecurityFindingCard };

    private unmounted = false;
    private typedRef!: { el: HTMLElement | null };

    setup(): void {
        this.typedRef = useRef("typed");
        this.state = useState({
            // undefined while read, null when the read failed
            hibp: undefined as HibpState | null | undefined,
            checkingStored: false,
            storedFailed: false,
            stored: null as StoredCard[] | null,
            checkingTyped: false,
            typed: null as HibpResult | null,
            live: "",
        });
        onMounted(() => {
            if (this.native) void this.readHibp();
        });
        onWillUnmount(() => {
            this.unmounted = true;
        });
    }

    get native(): boolean {
        return Capacitor.isNativePlatform();
    }

    get breadcrumbs(): Array<{ label: string; url: string }> {
        return [
            { label: this.t("options.title"), url: "/options" },
            { label: this.t("security.title"), url: SECURITY_ROUTE },
        ];
    }

    get settingsUrl(): string {
        return SECURITY_HIBP_SETTINGS_URL;
    }

    get typedFinding(): Finding {
        return resultFinding("typed", this.state.typed as HibpResult, null);
    }

    storedFinding(card: StoredCard, index: number): Finding {
        return resultFinding(`stored-${index}`, card.result, card.editRoute);
    }

    storedTitle(card: StoredCard): string {
        return card.secret === "passphrase" ? this.t("security.hibp.stored.passphrase", { label: card.label }) : card.label;
    }

    async readHibp(): Promise<void> {
        try {
            const hibp = await SecurityPlugin.getHibp();
            if (!this.unmounted) this.state.hibp = hibp;
        } catch (e) {
            console.warn("[security] leaked password option unreadable:", e instanceof Error ? e.name : typeof e);
            if (!this.unmounted) this.state.hibp = null;
        }
    }

    /** Checks every stored password; one range is fetched per distinct prefix. */
    async checkStored(): Promise<void> {
        if (this.state.checkingStored) return;
        this.state.checkingStored = true;
        this.state.storedFailed = false;
        this.state.live = this.t("security.hibp.checking");
        let list: StoredPassword[];
        try {
            list = storedPasswords(await this.appService.getApps(), await this.serverService.getServers());
        } catch (e) {
            console.warn("[security] stored passwords unreadable:", e instanceof Error ? e.name : typeof e);
            if (this.unmounted) return;
            this.state.checkingStored = false;
            this.state.storedFailed = true;
            this.state.live = this.t("security.hibp.stored.failed");
            return;
        }
        const ranges = new Map<string, Promise<{ body: string }>>();
        const plugin: Pick<SecurityPluginInterface, "pwnedRange"> = {
            pwnedRange: (o) => {
                let range = ranges.get(o.prefix);
                if (!range) {
                    range = SecurityPlugin.pwnedRange(o);
                    ranges.set(o.prefix, range);
                }
                return range;
            },
        };
        const cards: StoredCard[] = [];
        for (const item of list) {
            // A page left during the check fetches no further range; the one in flight is still logged
            if (this.unmounted) return;
            const result = await checkPassword(item.password, plugin);
            cards.push({ label: item.label, secret: item.secret, editRoute: item.editRoute, result });
            await this.logResult(hibpEntry(result, item.account, "stored", item.secret));
        }
        if (this.unmounted) return;
        this.state.checkingStored = false;
        this.state.stored = cards;
        const count = (kind: HibpResult["kind"]) => cards.filter((c) => c.result.kind === kind).length;
        this.state.live = this.t("security.score", { ok: count("not_found"), fix: count("found"), unknown: count("error") });
    }

    /** Checks the typed password; the field is emptied before the check, whatever it gives. */
    async checkTyped(): Promise<void> {
        const field = this.typedRef.el as HTMLInputElement | null;
        if (!field || this.state.checkingTyped) return;
        const password = field.value;
        field.value = "";
        if (!password) return;
        this.state.checkingTyped = true;
        this.state.live = this.t("security.hibp.checking");
        const result = await checkPassword(password, SecurityPlugin);
        await this.logResult(hibpEntry(result, null, "manual"));
        if (this.unmounted) return;
        this.state.checkingTyped = false;
        this.state.typed = result;
        const finding = resultFinding("typed", result, null);
        this.state.live = this.t(finding.textKey, finding.textParams);
    }

    private async logResult(entry: NewSecurityLogEntry | null): Promise<void> {
        if (!entry || !this.securityLog) return;
        try {
            await this.securityLog.add(entry);
        } catch (e) {
            console.warn("[security] leaked password check not logged:", e instanceof Error ? e.name : typeof e);
        }
    }
}
