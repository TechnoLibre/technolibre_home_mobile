import { onMounted, useState, xml } from "@odoo/owl";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import { useFeatureSection } from "../../../utils/featureSection";
import { useOptionsFold, type OptionsFold } from "../fold/optionsFold";
import { OptionsHelpComponent } from "../help/options_help_component";
import { OptionsIconComponent } from "../optionsIcons";
import { CODE_STYLE_ENTRIES } from "../../../services/codeStyleService";

interface CodeStyleRow {
    prefKey: string;
    cssVar: string;
    label: string;
    defaultValue: string;
    /** Currently active value (override if any, otherwise default). */
    current: string;
    /** True iff a user override is in effect. */
    overridden: boolean;
}

/**
 * Collapsible Options panel that lets the user customize the colors used by
 * the Code tool's edit-mode UI (Edit/commit buttons, baseline-drift warning,
 * git file color coding, diff pane, …). Each row is a `<input type="color">`
 * picker tied to a `user_graphic_prefs` row via CodeStyleService.
 *
 * Empty value means "use the SCSS fallback" — i.e. inherit the active theme.
 * The body opens on one intro line; how ↶ resets a colour is behind its ⓘ.
 */
export class OptionsCodeStyleComponent extends EnhancedComponent {
    static template = xml`
        <li id="code-style" class="options-list__item options-fold options-code-style" t-att-class="{ 'options-fold--open': state.expanded }" t-att-hidden="props.hidden">
          <div class="options-fold__header" role="button" tabindex="0"
               t-att-aria-expanded="state.expanded ? 'true' : 'false'" aria-controls="options-code-style__body"
               t-on-click="() => this.fold.toggle()" t-on-keydown="(ev) => this.fold.onKey(ev)">
            <t t-slot="icon"/>
            <span class="options-fold__title" t-esc="t('section.code_style')"/>
            <span t-if="props.status" class="options-fold__status" t-esc="props.status"/>
            <span class="options-fold__chevron" aria-hidden="true"><OptionsIconComponent name="'chevron'"/></span>
          </div>
          <t t-slot="aside"/>

          <div t-if="state.expanded" id="options-code-style__body" class="options-fold__body options-code-style__body">
            <div class="options-code-style__intro">
              <p class="options-fold__intro" t-esc="t('options.intro.code-style')"/>
              <OptionsHelpComponent id="'options-code-style__help'" title="t('section.code_style')" text="t('code_style.reset_help')"/>
            </div>

            <t t-foreach="state.rows" t-as="row" t-key="row.prefKey">
              <div class="options-code-style__row">
                <label class="options-code-style__label" t-esc="row.label" />
                <input
                    type="color"
                    class="options-code-style__picker"
                    t-att-value="row.current"
                    t-on-input="(ev) => this.onChange(row.prefKey, ev.target.value)" />
                <span class="options-code-style__hex" t-esc="row.current" />
                <button
                    type="button"
                    class="options-code-style__reset"
                    t-att-disabled="!row.overridden"
                    t-on-click="() => this.onReset(row.prefKey)">↶</button>
              </div>
            </t>

            <button
                type="button"
                class="options-code-style__reset-all"
                t-on-click="() => this.onResetAll()"
                t-esc="t('code_style.reset_all')"/>
          </div>
        </li>
    `;

    static components = { OptionsHelpComponent, OptionsIconComponent };

    state = useState({
        expanded: false,
        rows: [] as CodeStyleRow[],
    });

    fold!: OptionsFold;

    setup(): void {
        this.fold = useOptionsFold("code-style", {
            isOpen: () => this.state.expanded,
            setOpen: (open) => { this.state.expanded = open; },
        });
        useFeatureSection("code-style", () => this.fold.open(false));
        onMounted(async () => {
            await this._reload();
        });
    }

    toggle(): void { this.fold.toggle(); }

    private async _reload(): Promise<void> {
        const codeStyle = this.env.codeStyleService;
        const rows: CodeStyleRow[] = [];
        for (const entry of CODE_STYLE_ENTRIES) {
            const stored = await this.env.databaseService.getUserGraphicPref(entry.prefKey);
            const overridden = !!stored && /^#[0-9a-fA-F]{3,8}$/.test(stored);
            rows.push({
                prefKey: entry.prefKey,
                cssVar: entry.cssVar,
                label: entry.label,
                defaultValue: entry.defaultValue,
                current: overridden ? stored! : entry.defaultValue,
                overridden,
            });
        }
        this.state.rows = rows;
        // touch codeStyle so TS doesn't complain about an unused local; the real
        // work happens via the service when the user changes a value.
        void codeStyle;
    }

    async onChange(prefKey: string, value: string): Promise<void> {
        await this.env.codeStyleService.setColor(prefKey, value);
        const row = this.state.rows.find((r) => r.prefKey === prefKey);
        if (row) {
            row.current = value;
            row.overridden = true;
        }
    }

    async onReset(prefKey: string): Promise<void> {
        await this.env.codeStyleService.resetColor(prefKey);
        const row = this.state.rows.find((r) => r.prefKey === prefKey);
        if (row) {
            row.current = row.defaultValue;
            row.overridden = false;
        }
    }

    async onResetAll(): Promise<void> {
        await this.env.codeStyleService.resetAll();
        for (const row of this.state.rows) {
            row.current = row.defaultValue;
            row.overridden = false;
        }
    }
}
