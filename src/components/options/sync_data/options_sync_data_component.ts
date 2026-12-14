import { xml } from "@odoo/owl";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import { HeadingComponent } from "../../heading/heading_component";

const BREADCRUMBS = [{ label: "Options", url: "/options" }];

/**
 * The actions the guide explains, in display order. Each id names the pair
 * `data_map.action.<id>.title` / `data_map.action.<id>.text` of the
 * dictionaries.
 */
export const GUIDE_ACTIONS = [
	"sync",
	"offline",
	"blocked",
	"delete_everywhere",
	"forget",
	"delete_track",
	"upload_off",
	"no_server",
] as const;

export type GuideAction = (typeof GUIDE_ACTIONS)[number];

/**
 * Guide page « Où sont mes données ? », route `/options/sync_data`.
 *
 * It renders static text only: an introduction, a diagram in plain HTML
 * where the phone, the outbox and the Odoo servers are three boxes joined by
 * arrows hidden from assistive technologies (the order of the boxes already
 * reads as the path), the two notes on what lives on one side only, then one
 * definition list whose `<dt>` is an action's title and `<dd>` its effect on
 * where the data lives.
 */
export class OptionsSyncDataComponent extends EnhancedComponent {
	static template = xml`
    <div id="options-sync-data-component">
      <HeadingComponent title="t('heading.sync_data')" breadcrumbs="breadcrumbs" />

      <div class="sync-data__body">
        <p class="sync-data__intro" t-esc="t('data_map.intro')" />

        <div class="sync-data__diagram">
          <div class="sync-data__path">
            <div class="sync-data__box sync-data__box--phone" t-esc="t('data_map.diagram.phone')" />
            <span class="sync-data__arrow" aria-hidden="true">→</span>
            <div class="sync-data__box sync-data__box--queue" t-esc="t('data_map.diagram.queue')" />
            <span class="sync-data__arrow" aria-hidden="true">→</span>
            <div class="sync-data__box sync-data__box--odoo" t-esc="t('data_map.diagram.odoo')" />
          </div>
          <p class="sync-data__note sync-data__note--phone-only" t-esc="t('data_map.diagram.phone_only')" />
          <p class="sync-data__note sync-data__note--odoo-only" t-esc="t('data_map.diagram.odoo_only')" />
        </div>

        <dl class="sync-data__actions">
          <t t-foreach="actions" t-as="id" t-key="id">
            <dt class="sync-data__action-title" t-esc="t('data_map.action.' + id + '.title')" />
            <dd class="sync-data__action-text" t-esc="t('data_map.action.' + id + '.text')" />
          </t>
        </dl>
      </div>
    </div>
  `;

	static components = { HeadingComponent };

	get breadcrumbs() {
		return BREADCRUMBS;
	}

	get actions(): readonly GuideAction[] {
		return GUIDE_ACTIONS;
	}
}
