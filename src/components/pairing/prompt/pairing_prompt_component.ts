import { onWillDestroy, useEffect, useRef, useState, xml } from "@odoo/owl";

import { EnhancedComponent } from "../../../js/enhancedComponent";
import { promptMaySend, PromptRequest, TOTP_PATTERN } from "../../../services/pairing/promptService";

/**
 * Modal that answers the prompt at the head of the PromptService queue.
 * It renders nothing while no prompt is pending. Every change of the
 * current prompt clears the field and the send-code state, so a typed
 * secret never carries over to the next prompt. A request that names its
 * server shows the host, the database and the login above the field; an
 * http:// server adds a cleartext warning and, unless the request carries
 * an earlier consent, a confirmation box that both the answer and "Send
 * me a code" wait for.
 */
export class PairingPromptComponent extends EnhancedComponent {
	static template = xml`
		<t t-if="state.req">
			<div class="pairing-prompt" role="dialog" aria-modal="true" aria-labelledby="pairing-prompt__title">
				<form class="pairing-prompt__box" t-on-submit.prevent="onSubmit">
					<h2 id="pairing-prompt__title" class="pairing-prompt__title" t-esc="state.req.title"/>
					<div t-if="state.req.server" class="pairing-prompt__server">
						<p class="pairing-prompt__host" t-esc="state.req.server.host"/>
						<p class="pairing-prompt__account"
						   t-esc="t('pairing.server.account', { database: state.req.server.database, login: state.req.server.login })"/>
					</div>
					<p t-if="state.req.message" class="pairing-prompt__message" t-esc="state.req.message"/>
					<t t-if="state.req.server and state.req.server.cleartext">
						<p class="pairing-prompt__cleartext" role="alert" t-esc="t('pairing.cleartext.warning')"/>
						<label t-if="!state.req.cleartextConsented" class="pairing-prompt__confirm">
							<input type="checkbox" class="pairing-prompt__confirm-input" t-model="state.cleartextOk"/>
							<span t-esc="t('pairing.cleartext.confirm', { host: state.req.server.host })"/>
						</label>
					</t>
					<label class="pairing-prompt__label" for="pairing-prompt__input">
						<t t-if="state.req.kind === 'totp'"><t t-esc="t('pairing.prompt.code_label')"/></t>
						<t t-else=""><t t-esc="t('pairing.prompt.password_label')"/></t>
					</label>
					<t t-if="state.req.kind === 'totp'">
						<input
							id="pairing-prompt__input"
							class="pairing-prompt__input"
							t-ref="input"
							type="text"
							inputmode="numeric"
							maxlength="6"
							autocomplete="one-time-code"
							t-model="state.value"
						/>
					</t>
					<t t-else="">
						<input
							id="pairing-prompt__input"
							class="pairing-prompt__input"
							t-ref="input"
							type="password"
							autocomplete="off"
							t-model="state.value"
						/>
					</t>
					<p t-if="state.req.error" class="pairing-prompt__error" role="alert" t-esc="state.req.error"/>
					<p t-if="state.sendError" class="pairing-prompt__error" role="alert" t-esc="state.sendError"/>
					<p t-if="state.req.storageWarning" class="pairing-prompt__warning" t-esc="t('pairing.password_warning')"/>
					<t t-if="state.req.sendCode">
						<p t-if="state.codeSent" class="pairing-prompt__sent" role="status" t-esc="t('pairing.prompt.code_sent')"/>
						<button
							type="button"
							class="pairing-prompt__send"
							t-att-disabled="state.sending or !maySend()"
							t-on-click="onSendCode"
						><t t-esc="t('pairing.prompt.send_code')"/></button>
					</t>
					<div class="pairing-prompt__actions">
						<button type="button" class="pairing-prompt__cancel" t-on-click="onCancel">
							<t t-esc="t('pairing.prompt.cancel')"/>
						</button>
						<button type="submit" class="pairing-prompt__submit" t-att-disabled="!canSubmit()">
							<t t-esc="t('pairing.prompt.submit')"/>
						</button>
					</div>
				</form>
			</div>
		</t>
	`;

	private input = useRef("input");

	setup() {
		this.state = useState({
			req: null as PromptRequest | null,
			value: "",
			sending: false,
			codeSent: false,
			sendError: "",
			cleartextOk: false,
		});
		const sync = () => {
			this.state.req = this.promptService.current();
			this.reset();
		};
		sync();
		onWillDestroy(this.promptService.onChange(sync));
		useEffect(
			() => {
				this.input.el?.focus();
			},
			() => [this.state.req]
		);
	}

	/** False while an http:// server waits for the cleartext confirmation. */
	maySend(): boolean {
		const req = this.state.req;
		return req !== null && promptMaySend(req, this.state.cleartextOk);
	}

	/** A TOTP code needs six digits; a password needs at least one character. */
	canSubmit(): boolean {
		const req = this.state.req;
		if (!req || !this.maySend()) return false;
		if (req.kind === "totp") return TOTP_PATTERN.test(this.state.value);
		return this.state.value !== "";
	}

	onSubmit() {
		if (!this.canSubmit()) return;
		const value = this.state.value;
		this.reset();
		this.promptService.answer(value);
	}

	onCancel() {
		this.reset();
		this.promptService.answer(null);
	}

	/** Runs the request's sendCode; the button stays disabled until it settles. */
	async onSendCode() {
		const req = this.state.req;
		if (!req?.sendCode || this.state.sending || !this.maySend()) return;
		this.state.sending = true;
		this.state.codeSent = false;
		this.state.sendError = "";
		try {
			await req.sendCode();
			if (this.state.req === req) this.state.codeSent = true;
		} catch (e: any) {
			if (this.state.req === req) this.state.sendError = String(e?.message ?? e);
		} finally {
			if (this.state.req === req) this.state.sending = false;
		}
	}

	private reset() {
		this.state.value = "";
		this.state.sending = false;
		this.state.codeSent = false;
		this.state.sendError = "";
		this.state.cleartextOk = false;
	}
}
