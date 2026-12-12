import { App } from "@capacitor/app";
import type { PluginListenerHandle } from "@capacitor/core";
import { onMounted, onWillUnmount, xml } from "@odoo/owl";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import { KeepAwakePlugin } from "../../../plugins/keepAwakePlugin";
import { ScreenHold } from "../../../services/card/screenHold";
import { BackEntry } from "../../chat/chatBackEntry";

/**
 * The QR code made over the whole screen, white, as the largest square
 * that fits above its title, with ✕ to close. It asks nothing about
 * secrets: the image stays on this phone's screen.
 *
 * While it shows, a ScreenHold keeps the screen on at full brightness:
 * held on mount and on the app's resume, released on its pause, and when
 * the layer goes (✕, Android's back, or the screen removed), which gives
 * back the system brightness and the keep-awake state from before. A
 * resume that reaches it after it closed does nothing.
 *
 * The layer holds its own history entry (BackEntry, mark qrFullscreen), so
 * Android's back closes it rather than the QR screen; ✕ goes back over
 * that entry, whose popstate calls `onClose`.
 */
export class QrFullscreenComponent extends EnhancedComponent {
	static template = xml`
    <div class="qr-full" role="dialog" aria-modal="true" t-att-aria-label="props.title">
      <button type="button" class="qr-full__close" t-att-aria-label="t('qr.full.close')"
              t-on-click="() => this.close()">✕</button>
      <img class="qr-full__img" t-att-src="props.dataUrl" t-att-alt="props.title" />
      <p class="qr-full__title" t-esc="props.title" />
    </div>
  `;

	static props = {
		dataUrl: String,
		title: String,
		onClose: Function,
	};

	private entry!: BackEntry;
	private screen!: ScreenHold;
	private listeners: Promise<PluginListenerHandle>[] = [];
	private closed = false;

	setup() {
		this.screen = new ScreenHold(KeepAwakePlugin);
		this.entry = new BackEntry("qrFullscreen", () => {
			void this.screen.release();
			this.props.onClose();
		});
		onMounted(() => this.opened());
		onWillUnmount(() => this.closing());
	}

	/** Shown: takes a history entry, holds the screen, follows pause and resume. */
	opened(): void {
		this.entry.open();
		void this.screen.hold();
		this.keep(App.addListener("pause", () => {
			if (!this.closed) void this.screen.release();
		}));
		this.keep(App.addListener("resume", () => {
			if (!this.closed) void this.screen.hold();
		}));
	}

	/**
	 * Gone: stops following pause and resume and releases the screen.
	 * Removed while its entry is still the current one, the entry loses its
	 * mark (BackEntry.dispose).
	 */
	closing(): void {
		this.closed = true;
		for (const handle of this.listeners) {
			void handle.then((h) => h.remove()).catch(() => undefined);
		}
		this.listeners = [];
		void this.screen.release();
		this.entry.dispose();
	}

	/** ✕: back over the layer's entry; its popstate closes the layer. */
	close(): void {
		this.entry.close();
	}

	/** Keeps a listener's handle for closing; a listener that fails is logged. */
	private keep(handle: Promise<PluginListenerHandle>): void {
		handle.catch((error) => console.warn("[qr] app listener failed:", error));
		this.listeners.push(handle);
	}
}
