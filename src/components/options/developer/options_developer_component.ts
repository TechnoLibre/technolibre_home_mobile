import { useState, xml } from "@odoo/owl";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import { HeadingComponent } from "../../heading/heading_component";
import { DEVELOPER_ROW_ID, OPTIONS_ROWS, OptionsRow } from "../optionsRegistry";
import { OptionsIconComponent } from "../optionsIcons";

/**
 * The tools developer mode reveals: every debugOnly row of the registry but
 * the developer row itself, in registry order. A build that adds a
 * debugOnly row lists it here with no code of its own.
 */
export function developerTools(rows: OptionsRow[] = OPTIONS_ROWS): OptionsRow[] {
	return rows.filter((r) => r.debugOnly && r.id !== DEVELOPER_ROW_ID);
}

/**
 * Where « Ouvrir » goes for a tool: a route row's url; for a panel or an
 * action row, its place in Options, `/options#<id>`, which unfolds a panel
 * (useFeatureSection) or scrolls to the row (OptionsComponent.scrollToHashRow).
 */
export function toolUrl(row: OptionsRow): string {
	return row.kind === "route" ? row.url! : `/options#${row.id}`;
}

/**
 * Reading page « Mode développeur », route `/options/developer`, opened by
 * the developer row of Options › À propos & maintenance.
 *
 * It says what developer mode is for, then lists its tools (developerTools):
 * each one's icon, title and one-line purpose (the row's purposeKey), and a
 * button that opens it (toolUrl), named after the tool for a screen reader.
 */
export class OptionsDeveloperComponent extends EnhancedComponent {
	static template = xml`
    <div id="options-developer-component">
      <HeadingComponent title="t('heading.developer')" breadcrumbs="breadcrumbs" />

      <div class="developer__body">
        <p class="developer__intro" t-esc="t('developer.intro')" />

        <section class="developer__tools" aria-labelledby="developer-tools-title">
          <h2 id="developer-tools-title" class="developer__title" t-esc="t('developer.tools_title')" />
          <ul t-if="tools.length" class="developer__list">
            <li t-foreach="tools" t-as="row" t-key="row.id" class="developer__tool"
                t-att-data-developer-tool="row.id">
              <OptionsIconComponent name="row.icon" />
              <div class="developer__tool-text">
                <h3 class="developer__tool-title" t-esc="t(row.titleKey)" />
                <p class="developer__tool-purpose" t-esc="t(row.purposeKey)" />
              </div>
              <button type="button" class="developer__open"
                      t-att-aria-label="t('developer.open_label', { title: t(row.titleKey) })"
                      t-on-click="() => this.openTool(row)"
                      t-esc="t('developer.open')" />
            </li>
          </ul>
          <p t-else="" class="developer__empty" t-esc="t('developer.tools_empty')" />
        </section>
      </div>
    </div>
  `;

	static components = { HeadingComponent, OptionsIconComponent };

	get breadcrumbs(): { label: string; url: string }[] {
		return [{ label: this.t("nav.options"), url: "/options" }];
	}

	tools: OptionsRow[] = developerTools();

	setup() {
		this.state = useState({});
	}

	openTool(row: OptionsRow): void {
		this.navigate(toolUrl(row));
	}
}
