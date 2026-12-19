import { onMounted, useState, xml } from "@odoo/owl";
import { EnhancedComponent } from "../js/enhancedComponent";
import { useFeatureSection } from "../utils/featureSection";
import { SpikeCallPlugin } from "./spikeCallPlugin";
import { CALL_PROBE_ROUTE } from "./routes";
import { probeActive } from "./state";

/**
 * Options › Call probe (bench), a developer row of a CALL_SPIKE=1 build:
 * the probe's switch, off until turned on. The switch is stored on the
 * native side (SpikeCallPlugin.enabled / setEnabled), where the launch
 * intent reads it too; the boot reads it once (bootCallProbe), so a change
 * takes effect at the next start, which the line under the box recalls
 * with this session's state. The box's aria-describedby names both lines,
 * so a screen reader reads them with the box.
 *
 * Under the switch, a button opens the probe's page, CALL_PROBE_ROUTE. The
 * page draws only in a session whose boot found the switch on (probeActive),
 * so the button is disabled otherwise, and the line that says how to get
 * there describes it.
 */
export class OptionsCallProbeComponent extends EnhancedComponent {
    static template = xml`
        <li id="call-probe" class="options-list__item" t-att-hidden="props.hidden">
          <div
              class="options-camera-stream__header"
              role="button"
              tabindex="0"
              t-att-aria-expanded="state.expanded ? 'true' : 'false'"
              t-on-click="toggle"
              t-on-keydown="onHeaderKey">
            <t t-slot="icon"/>
            <span t-esc="t('options.call_probe')"/>
            <span t-esc="state.expanded ? '▲' : '▼'"/>
          </div>
          <t t-slot="aside"/>
          <div t-if="state.expanded" class="options-camera-stream__body">
            <div class="options-camera-stream__setting">
              <label class="options-check">
                <input type="checkbox"
                       id="call-probe-enabled"
                       aria-describedby="call-probe-hint call-probe-session"
                       t-att-checked="state.enabled"
                       t-att-disabled="!state.read"
                       t-on-change="onToggle" />
                <t t-esc="t('call_probe.enable')"/>
              </label>
              <p id="call-probe-hint" class="options-check__hint" t-esc="t('call_probe.hint')"/>
              <p id="call-probe-session" class="options-check__hint"
                 t-esc="t(state.active ? 'call_probe.session_on' : 'call_probe.session_off')"/>
            </div>
            <div class="options-camera-stream__setting">
              <div class="options-camera-stream__row">
                <button type="button"
                        id="call-probe-open"
                        class="options-camera-stream__button"
                        t-att-disabled="!state.active"
                        t-att-aria-describedby="state.active ? undefined : 'call-probe-open-hint'"
                        t-on-click="onOpen">
                  <t t-esc="t('call_probe.open')"/>
                </button>
              </div>
              <p t-if="!state.active" id="call-probe-open-hint" class="options-camera-stream__setting-hint"
                 t-esc="t('call_probe.open_hint')"/>
            </div>
            <p t-if="state.error" class="options-camera-stream__error" t-esc="state.error"/>
          </div>
        </li>
    `;

    state = useState({
        expanded: false,
        /** The stored switch, false until read. */
        enabled: false,
        /** True once the stored switch is read: the box stays disabled before. */
        read: false,
        /** This session's state, as the boot read the switch. */
        active: probeActive(),
        error: "",
    });

    setup(): void {
        useFeatureSection("call-probe", () => { this.state.expanded = true; });
        onMounted(async () => {
            try {
                this.state.enabled = (await SpikeCallPlugin.enabled()).enabled === true;
                this.state.read = true;
            } catch (e) {
                this.state.error = e instanceof Error ? e.message : String(e);
            }
        });
    }

    toggle(): void {
        this.state.expanded = !this.state.expanded;
    }

    onHeaderKey(ev: KeyboardEvent): void {
        if (ev.key === "Enter" || ev.key === " ") {
            ev.preventDefault();
            this.toggle();
        }
    }

    /** Opens the probe's page, through the router like every other row. */
    onOpen(): void {
        if (this.state.active) this.navigate(CALL_PROBE_ROUTE);
    }

    /** Stores the box's new state; a refused write puts the box back. */
    async onToggle(ev: Event): Promise<void> {
        const box = ev.target as HTMLInputElement;
        const checked = box.checked;
        this.state.error = "";
        try {
            await SpikeCallPlugin.setEnabled({ enabled: checked });
            this.state.enabled = checked;
        } catch (e) {
            this.state.error = e instanceof Error ? e.message : String(e);
            box.checked = this.state.enabled;
        }
    }
}
