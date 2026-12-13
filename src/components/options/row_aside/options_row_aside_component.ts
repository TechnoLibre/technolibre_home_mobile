import { xml } from "@odoo/owl";
import { EnhancedComponent } from "../../../js/enhancedComponent";

/**
 * The right-hand side of an Options row, given to a row component through
 * its `aside` slot, or placed by the page in a route row. It sits beside the
 * row's header, never inside a link or a `role="button"`, so that its own
 * controls are not nested in another one.
 *
 * Props: `row`, the OptionsRow it belongs to; `status`, its short state
 * (« Activée », a language…), or null/undefined for none.
 */
export class OptionsRowAsideComponent extends EnhancedComponent {
	static template = xml`
    <span class="options-row-aside" t-att-data-options-aside="props.row.id">
      <span t-if="props.status" class="options-row-aside__status" t-esc="props.status"/>
    </span>
  `;
}
