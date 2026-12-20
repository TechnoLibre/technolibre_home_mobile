import { useState, xml } from "@odoo/owl";
import { Dialog } from "@capacitor/dialog";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import { isDevBuild, lockDevMode } from "../../../services/options/devMode";
import { HeadingComponent } from "../../heading/heading_component";
import { DEVELOPER_ROW_ID, OPTIONS_ROWS, OptionsRow } from "../optionsRegistry";
import { OptionsIconComponent } from "../optionsIcons";
import { DevModeState, useDevMode } from "./useDevMode";

/**
 * The tools developer mode reveals: every debugOnly row of the registry but
 * the developer row itself, in registry order. A build that adds a
 * debugOnly row lists it here with no code of its own.
 */
export function developerTools(rows: OptionsRow[] = OPTIONS_ROWS): OptionsRow[] {
	return rows.filter((r) => r.debugOnly && r.id !== DEVELOPER_ROW_ID);
}

/**
 * Runs, in order, the onDevModeOff of each tool that has one, once developer
 * mode is off. Resolves to the tools whose hook rejected, each with the
 * reason, logged; an empty list when all went through.
 */
export async function turnOffTools(rows: OptionsRow[]): Promise<{ row: OptionsRow; reason: string }[]> {
	const failed: { row: OptionsRow; reason: string }[] = [];
	for (const row of rows) {
		if (!row.onDevModeOff) continue;
		try {
			await row.onDevModeOff();
		} catch (error) {
			console.warn(`[developer] ${row.id} not turned off with developer mode:`, error);
			failed.push({ row, reason: error instanceof Error ? error.message : String(error) });
		}
	}
	return failed;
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
 *
 * Below the list, « Désactiver le mode développeur » asks for a native
 * confirmation, then calls lockDevMode and returns to `/options#dev-unlock`,
 * where the unlock row is back and focused; a removal that fails leaves the
 * mode on and says why in an alert. A development build has no such button:
 * a sentence says the mode is always on there.
 *
 * A tool that changes when the mode goes off declares it on its row: the
 * confirmation adds its devModeOffKey line, and its onDevModeOff runs once
 * the mode is off (turnOffTools). A tool that fails is logged and named in
 * the alert, and the page stays shown, mode off, so the alert is read.
 *
 * Mounted while the mode is off (a back navigation after turning it off, a
 * direct link), the page shows its introduction and how to turn the mode on,
 * and neither tools nor button; a tool's own route shows the page in that
 * state too (DeveloperGateComponent). It follows the mode while shown
 * (useDevMode).
 */
export class OptionsDeveloperComponent extends EnhancedComponent {
	static template = xml`
    <div id="options-developer-component">
      <HeadingComponent title="t('heading.developer')" breadcrumbs="breadcrumbs" />

      <div class="developer__body">
        <p class="developer__intro" t-esc="t('developer.intro')" />
        <p t-if="devBuild" class="developer__build" role="note" t-esc="t('developer.build_always_on')" />
        <p t-if="mode.read and !mode.on" class="developer__inactive" t-esc="t('developer.inactive')" />

        <section t-if="mode.on" class="developer__tools" aria-labelledby="developer-tools-title">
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

        <section t-if="mode.on and !devBuild" class="developer__turn-off">
          <p id="developer-turn-off-hint" class="developer__turn-off-hint" t-esc="t('developer.turn_off_hint')" />
          <button type="button" id="developer-turn-off" class="developer__turn-off-button"
                  aria-describedby="developer-turn-off-hint"
                  t-att-aria-disabled="state.busy ? 'true' : undefined"
                  t-on-click="onTurnOff"
                  t-esc="t('developer.turn_off')" />
        </section>
        <p t-if="!devBuild" role="alert" class="developer__error"><t t-if="state.error" t-esc="state.error" /></p>
      </div>
    </div>
  `;

	static components = { HeadingComponent, OptionsIconComponent };

	/** Back to Options at the developer row, like a reading page's crumb; with the mode off it lands on the unlock row (scrollToHashRow). */
	get breadcrumbs(): { label: string; url: string }[] {
		return [{ label: this.t("options.title"), url: "/options#" + DEVELOPER_ROW_ID }];
	}

	tools: OptionsRow[] = developerTools();

	devBuild = isDevBuild();

	mode!: DevModeState;

	setup() {
		this.mode = useDevMode();
		this.state = useState({
			busy: false,
			error: null as string | null,
		});
	}

	/**
	 * Asks to confirm, then turns developer mode off and returns to Options.
	 * A second touch while the first is running is ignored.
	 */
	async onTurnOff(): Promise<void> {
		if (this.state.busy) return;
		this.state.busy = true;
		try {
			const answer = await Dialog.confirm({
				message: this.confirmMessage(),
				okButtonTitle: this.t("developer.turn_off_ok"),
				cancelButtonTitle: this.t("button.cancel"),
			});
			if (!answer.value) return;
			this.state.error = null;
			try {
				await lockDevMode(this.eventBus);
			} catch (error) {
				const reason = error instanceof Error ? error.message : String(error);
				this.state.error = this.t("developer.turn_off_failed", { error: reason });
				return;
			}
			const failed = await turnOffTools(this.tools);
			if (failed.length) {
				this.state.error = failed
					.map(({ row, reason }) => this.t("developer.tool_off_failed", { title: this.t(row.titleKey), error: reason }))
					.join(" ");
				return;
			}
			this.navigate("/options#dev-unlock");
		} finally {
			this.state.busy = false;
		}
	}

	/** The confirmation's text: the page's own, then the line of each tool that changes with the mode. */
	confirmMessage(): string {
		const lines = this.tools.filter((r) => r.onDevModeOff && r.devModeOffKey).map((r) => this.t(r.devModeOffKey!));
		return [this.t("developer.confirm_turn_off"), ...lines].join("\n\n");
	}

	openTool(row: OptionsRow): void {
		this.navigate(toolUrl(row));
	}
}
