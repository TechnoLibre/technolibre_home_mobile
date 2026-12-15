import { onMounted, onWillUnmount, useState, xml } from "@odoo/owl";

import { EnhancedComponent } from "../../../js/enhancedComponent";
import { HeadingComponent } from "../../heading/heading_component";
import { copyText } from "../reader/readerText";
import { streamDeckEventLog, type StreamDeckEventLogEntry } from "../../../services/streamDeckEventLog";

/**
 * The reading page of the Stream Deck event journal, /options/streamdeck/log:
 * the entries of streamDeckEventLog, newest first, one « time text » line
 * each in monospace, followed live while the page is open (subscribed on
 * mount, unsubscribed on unmount). Above the text, « Copier le texte » copies
 * every line and « Agrandir le texte » toggles a larger size, side by side,
 * and « Vider » under them empties the journal.
 */
export class OptionsStreamDeckLogComponent extends EnhancedComponent {
	static template = xml`
    <div id="options-streamdeck-log-component" class="streamdeck-log">
      <HeadingComponent title="t('streamdeck.log_title', { count: state.events.length })" breadcrumbs="breadcrumbs"/>
      <div class="streamdeck-log__body">
        <div class="streamdeck-log__actions">
          <button type="button" class="streamdeck-log__action" t-on-click="() => this.onCopy()" t-esc="t('options.licenses_copy')"/>
          <button type="button" class="streamdeck-log__action" t-att-aria-pressed="state.large ? 'true' : 'false'"
                  t-on-click="() => this.toggleLarge()" t-esc="t('options.licenses_larger')"/>
          <button type="button" class="streamdeck-log__action streamdeck-log__clear" t-on-click="() => this.onClear()" t-esc="t('streamdeck.log_clear')"/>
        </div>
        <p class="streamdeck-log__status" role="status" t-esc="state.status"/>
        <div class="streamdeck-log__text" t-att-class="{ 'streamdeck-log__text--large': state.large }">
          <p t-if="state.events.length === 0" t-esc="t('streamdeck.log_empty')"/>
          <p t-foreach="state.events" t-as="ev" t-key="ev_index" class="streamdeck-log__row">
            <span class="streamdeck-log__ts" t-esc="ev.ts"/>
            <t t-esc="' '"/>
            <span t-esc="ev.text"/>
          </p>
        </div>
      </div>
    </div>
  `;

	static components = { HeadingComponent };

	private _unsubscribe?: () => void;

	setup(): void {
		this.state = useState({ events: [] as StreamDeckEventLogEntry[], large: false, status: "" });
		onMounted(() => {
			this.state.events = streamDeckEventLog.getAll();
			this._unsubscribe = streamDeckEventLog.subscribe(() => {
				this.state.events = streamDeckEventLog.getAll();
			});
		});
		onWillUnmount(() => {
			this._unsubscribe?.();
			this._unsubscribe = undefined;
		});
	}

	get breadcrumbs(): Array<{ label: string; url: string }> {
		return [
			{ label: this.t("options.title"), url: "/options" },
			{ label: this.t("options.streamdeck"), url: "/options#streamdeck" },
		];
	}

	/** The journal as shown, one « ts text » line per entry, newest first. */
	text(): string {
		return (this.state.events as StreamDeckEventLogEntry[]).map((e) => e.ts + " " + e.text).join("\n");
	}

	/** Copies every line and says on the status line whether the clipboard took them. */
	async onCopy(): Promise<void> {
		const result = await copyText(this.text());
		this.state.status = result === "copied" ? this.t("options.licenses_copied") : this.t("options.licenses_copy_failed");
	}

	toggleLarge(): void {
		this.state.large = !this.state.large;
	}

	/** Empties the journal for every reader; the subscription redraws the page. */
	onClear(): void {
		streamDeckEventLog.clear();
		this.state.status = "";
	}
}
