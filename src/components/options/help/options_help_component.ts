import { useState, xml } from "@odoo/owl";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import { OptionsIconComponent } from "../optionsIcons";

/**
 * The ⓘ of an Options row or group: a 48 px button, then the long help it
 * shows and hides below it, so a section opens on one intro line and keeps
 * its explanations one touch away.
 *
 * Props: `id`, the help paragraph's id, unique on the page (the button's
 * aria-controls); `title`, the row's or group's own title, which names the
 * button « Aide : title »; `text`, the help. Renders two roots, the button
 * and the paragraph, so the caller places them, the button typically at the
 * right of a group title and the paragraph under it. The paragraph stays
 * rendered, hidden by its attribute while closed.
 */
export class OptionsHelpComponent extends EnhancedComponent {
	static template = xml`
    <button type="button" class="options-help"
            t-att-aria-expanded="state.open ? 'true' : 'false'"
            t-att-aria-controls="props.id"
            t-att-aria-label="t('options.help', { title: props.title })"
            t-on-click="toggle">
      <OptionsIconComponent name="'info'"/>
    </button>
    <p t-att-id="props.id" class="options-help__text" t-att-hidden="!state.open" t-esc="props.text"/>
  `;

	static props = { id: String, title: String, text: String };

	static components = { OptionsIconComponent };

	setup(): void {
		this.state = useState({ open: false });
	}

	/** Shows the help when hidden, hides it when shown. */
	toggle(): void {
		this.state.open = !this.state.open;
	}
}
