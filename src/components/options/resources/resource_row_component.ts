import { Component, xml } from "@odoo/owl";
import { t } from "../../../i18n";

export type Grant = "location" | "bluetooth" | "phone";

/** One line of a Ressources section: a label and its value. */
export interface ResourceRow {
    key: string;
    label: string;
    value: string;
    /** Small text under the label. */
    hint?: string;
    /** First line of a group (a radio), set apart. */
    head?: boolean;
    /** A long list for a value: it goes under the label, left-aligned. */
    stack?: boolean;
    /** 0-100 drawn as a bar under the row. */
    gauge?: number;
    /** Four signal bars, lit or not. */
    bars?: boolean[];
    /** The measure needs this permission: the row offers to ask for it. */
    grant?: Grant;
    /** The row's element id, a target of a link to the page (RESOURCE_ANCHORS). */
    anchor?: string;
}

/** Renders a ResourceRow; its permission button calls `onGrant` with the row's `grant`. */
export class ResourceRowComponent extends Component {
    static template = xml`
        <div class="devres__row" t-att-class="{'devres__row--head': props.row.head, 'devres__row--stack': props.row.stack, 'devres__anchor': props.row.anchor}"
             t-att-id="props.row.anchor">
            <span class="devres__row-label">
                <t t-esc="props.row.label"/>
                <span t-if="props.row.hint" class="devres__row-hint" t-esc="props.row.hint"/>
            </span>
            <span class="devres__row-value">
                <span t-if="props.row.bars" class="devres__signal" aria-hidden="true">
                    <t t-foreach="props.row.bars" t-as="on" t-key="on_index">
                        <i class="devres__signal-bar" t-att-class="{'devres__signal-bar--on': on}"/>
                    </t>
                </span>
                <t t-esc="props.row.value"/>
                <button t-if="props.row.grant" type="button" class="devres__grant"
                        t-on-click="() => props.onGrant(props.row.grant)"
                        t-esc="t('resources.grant')"/>
            </span>
            <div t-if="props.row.gauge !== undefined" class="devres__bar devres__row-gauge">
                <div class="devres__bar-fill devres__bar-fill--gauge"
                     t-att-style="'width:' + gaugeWidth + '%'"/>
            </div>
        </div>
    `;

    static props = ["row", "onGrant"];

    readonly t = t;

    /** The gauge clamped to 0-100. */
    get gaugeWidth(): number {
        return Math.min(100, Math.max(0, (this.props as { row: ResourceRow }).row.gauge ?? 0));
    }
}
