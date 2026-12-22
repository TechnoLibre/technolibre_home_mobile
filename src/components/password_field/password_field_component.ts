import { onMounted, onWillUnmount, useRef, useState, xml } from "@odoo/owl";

import { EnhancedComponent } from "../../js/enhancedComponent";

/**
 * A password input and, at its right, the 48 px eye that shows the typed
 * password as text or masks it again. The field is masked when it mounts and
 * again whenever its form submits, so a step shown anew or a password sent
 * never stays readable on screen.
 *
 * Props: `id`, the input's id, which the page's label points to and the eye
 * controls; `value`, the password, and `onInput`, called with each new value
 * (the caller keeps the password in its own state); `placeholder`, `name`,
 * `required` and `disabled`, passed to the input. The eye carries
 * aria-pressed and a label that says what a touch does (« Afficher le mot de
 * passe » or « Masquer le mot de passe »), read by TalkBack.
 */
export class PasswordFieldComponent extends EnhancedComponent {
	static template = xml`
    <div class="password-field">
      <input t-ref="input" t-att-type="state.shown ? 'text' : 'password'" t-att-id="props.id"
             t-att-name="props.name" autocomplete="off" autocapitalize="off" spellcheck="false"
             t-att-placeholder="props.placeholder" t-att-required="props.required"
             t-att-disabled="props.disabled" t-att-value="props.value" t-on-input="onInput"/>
      <button type="button" class="password-field__eye"
              t-att-aria-controls="props.id"
              t-att-aria-pressed="state.shown ? 'true' : 'false'"
              t-att-aria-label="state.shown ? t('app_form.hide_password') : t('app_form.show_password')"
              t-on-click="toggle">
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2"
             stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
          <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z"/>
          <path t-if="state.shown" d="M4 4l16 16"/>
        </svg>
      </button>
    </div>
  `;

	static props = {
		id: String,
		value: String,
		onInput: Function,
		placeholder: { type: String, optional: true },
		name: { type: String, optional: true },
		required: { type: Boolean, optional: true },
		disabled: { type: Boolean, optional: true },
	};

	private input = useRef<HTMLInputElement>("input");

	/** The form the input belongs to, listened to while mounted. */
	private form: HTMLFormElement | null = null;

	setup(): void {
		this.state = useState({ shown: false });
		onMounted(() => {
			this.form = this.input.el?.form ?? null;
			this.form?.addEventListener("submit", this.hide);
		});
		onWillUnmount(() => {
			this.form?.removeEventListener("submit", this.hide);
			this.form = null;
		});
	}

	/** Shows the password as text, or masks it again. */
	toggle(): void {
		this.state.shown = !this.state.shown;
	}

	/** Masks the password; bound so that it serves as the form's submit listener. */
	readonly hide = (): void => {
		this.state.shown = false;
	};

	onInput(ev: Event): void {
		this.props.onInput((ev.target as HTMLInputElement).value);
	}
}
