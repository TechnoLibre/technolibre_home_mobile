import { xml } from "@odoo/owl";

import { EnhancedComponent } from "../../../js/enhancedComponent";
import type { Cardinal } from "../../../services/map/measures";
import { CompassRoseComponent } from "./compass_rose_component";

/**
 * Banner of measures at the bottom of the map (`MeasureCell`s already
 * formatted by the Maps screen, in the active profile's order).
 *
 * Open, it is one row: a button holding every cell (value, unit, label),
 * which calls `onOpen` (the dashboard), then, while `compassWeak`, « ⚠ »,
 * which calls `onCalibrate` (the compass calibration screen), then « ▼ »,
 * which calls `onToggle` to fold it. Speed and heading cells are drawn
 * bigger, and the heading cell adds its cardinal point and a small
 * `CompassRoseComponent`, marked when `compassWeak`. Folded, only « ▲ »
 * remains, which calls `onToggle`. The row never wraps: the cells button
 * scrolls sideways when the cells are wider than the map, while « ⚠ » and
 * « ▼ » stay pinned at the right end. The banner stores nothing: the
 * screen owns `collapsed`.
 */
export class MeasuresBannerComponent extends EnhancedComponent {
    static components = { CompassRoseComponent };

    static template = xml`
      <div class="measures-banner" t-att-class="{'measures-banner--collapsed': props.collapsed}">
        <button t-if="props.collapsed" type="button" class="measures-banner__show"
                t-att-title="t('map.measures.show')"
                t-on-click="() => props.onToggle()">
          <span aria-hidden="true">▲</span>
          <span class="measures-banner__show-text" t-esc="t('map.measures.show')"/>
        </button>
        <t t-else="">
          <button type="button" class="measures-banner__cells"
                  t-att-aria-label="t('map.measures.open')"
                  t-on-click="() => props.onOpen()">
            <span t-foreach="props.cells" t-as="cell" t-key="cell.id"
                  class="measures-banner__cell"
                  t-att-class="{'measures-banner__cell--big': cell.id === 'speed' or cell.id === 'heading'}">
              <span class="measures-banner__line">
                <CompassRoseComponent t-if="cell.id === 'heading'"
                                      deg="cell.headingDeg" weak="props.compassWeak"/>
                <span class="measures-banner__value" t-esc="cell.value"/>
                <span t-if="cell.unit" class="measures-banner__unit" t-esc="cell.unit"/>
                <span t-if="cell.cardinal" class="measures-banner__unit" t-esc="cardinalText(cell.cardinal)"/>
              </span>
              <span class="measures-banner__label" t-esc="t(cell.labelKey)"/>
            </span>
          </button>
          <button t-if="props.compassWeak" type="button" class="measures-banner__calibrate"
                  t-att-aria-label="t('map.measures.calibrate')" t-att-title="t('map.measures.calibrate')"
                  t-on-click="() => props.onCalibrate()">
            <span aria-hidden="true">⚠</span>
          </button>
          <button type="button" class="measures-banner__hide"
                  t-att-aria-label="t('map.measures.hide')" t-att-title="t('map.measures.hide')"
                  t-on-click="() => props.onToggle()">
            <span aria-hidden="true">▼</span>
          </button>
        </t>
      </div>
    `;

    static props = {
        cells: Array,
        collapsed: Boolean,
        compassWeak: Boolean,
        onToggle: Function,
        onOpen: Function,
        onCalibrate: Function,
    };

    /** The translated cardinal point; "" when the heading is unknown. */
    cardinalText(c: Cardinal | null): string {
        return c === null ? "" : this.t(`map.cardinal.${c}`);
    }
}
