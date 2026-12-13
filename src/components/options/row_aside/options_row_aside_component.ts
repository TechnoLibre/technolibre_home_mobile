import { xml } from "@odoo/owl";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import { OptionsIconComponent } from "../optionsIcons";

/**
 * The right-hand side of an Options row, given to a row component through
 * its `aside` slot, or placed by the page in a route row. It sits beside the
 * row's header, never inside a link or a `role="button"`, so that its own
 * controls are not nested in another one.
 *
 * Props: `row`, the OptionsRow it belongs to; `title`, its translated
 * title; `status`, its short state (« Activée », a language…), or
 * null/undefined for none; `pinned`, whether it is a favourite;
 * `onTogglePin(id)`, called by the star.
 *
 * The star says what a touch does, « Épingler : title » or « Retirer des
 * favoris : title », and whether the row is pinned through `aria-pressed`;
 * the stylesheet fills it when pressed.
 */
export class OptionsRowAsideComponent extends EnhancedComponent {
	static template = xml`
    <span class="options-row-aside" t-att-data-options-aside="props.row.id">
      <span t-if="props.status" class="options-row-aside__status" t-esc="props.status"/>
      <button t-if="props.onTogglePin"
              type="button"
              class="options-row-aside__star"
              t-att-aria-pressed="props.pinned ? 'true' : 'false'"
              t-att-aria-label="t(props.pinned ? 'options.unpin' : 'options.pin', { title: props.title })"
              t-on-click="() => props.onTogglePin(props.row.id)">
        <OptionsIconComponent name="'star'"/>
      </button>
    </span>
  `;

	static components = { OptionsIconComponent };
}
