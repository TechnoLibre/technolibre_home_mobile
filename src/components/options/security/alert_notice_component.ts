import { onMounted, onWillUnmount, useState, xml } from "@odoo/owl";
import { LocalNotifications } from "@capacitor/local-notifications";

import { EnhancedComponent } from "../../../js/enhancedComponent";
import { SecurityPlugin } from "../../../plugins/securityPlugin";
import { alertNotice } from "../../../services/security/deviceWatch";

/**
 * The line that says the security alerts cannot show, on the hub under
 * the log's tool and at the top of the log page: rendered only while
 * alertNotice answers `ask` or `settings`. Its button asks for the
 * notification permission (`ask`), or opens this app's page in Android's
 * settings (`settings`: a refused permission, notifications turned off or
 * the alert channel blocked), where Android no longer shows its question.
 *
 * It reads at mount, after its button, and each time the app comes back
 * to the screen, so a change made in the settings shows on return. The
 * parent renders it on Android only.
 */
export class AlertNoticeComponent extends EnhancedComponent {
    static template = xml`
    <div t-if="state.notice === 'ask' || state.notice === 'settings'" class="security__alert-notice" role="status">
      <p class="guide__muted" t-esc="t('security.log.notifications_off')"/>
      <button type="button" class="guide__action" data-notify=""
              t-on-click="() => this.act()"
              t-esc="t(state.notice === 'ask' ? 'security.log.notifications_allow' : 'security.log.notifications_settings')"/>
    </div>
  `;

    declare state: { notice: "ok" | "ask" | "settings" | null };

    private unmounted = false;
    private readonly onVisible = (): void => {
        if (document.visibilityState === "visible") void this.read();
    };

    setup(): void {
        this.state = useState({ notice: null });
        onMounted(() => {
            document.addEventListener("visibilitychange", this.onVisible);
            void this.read();
        });
        onWillUnmount(() => {
            this.unmounted = true;
            document.removeEventListener("visibilitychange", this.onVisible);
        });
    }

    async read(): Promise<void> {
        const notice = await alertNotice(SecurityPlugin, LocalNotifications);
        if (!this.unmounted) this.state.notice = notice;
    }

    /** Asks for the permission, or opens the app's settings page; then reads again. */
    async act(): Promise<void> {
        try {
            if (this.state.notice === "ask") {
                await LocalNotifications.requestPermissions();
            } else {
                await SecurityPlugin.openSettings({ screen: "app_details" });
            }
        } catch (e) {
            console.warn("[security] notifications not opened:", e instanceof Error ? e.name : typeof e);
        }
        await this.read();
    }
}
