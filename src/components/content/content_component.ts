import { onError, onMounted, onWillUnmount, useRef, useState, xml } from "@odoo/owl";

import { EnhancedComponent } from "../../js/enhancedComponent";
import { Events } from "../../constants/events";
import { KeyboardInset } from "../chat/chatKeyboardInset";
import { clearContentInset, contentInsetHost, watchFocus } from "./contentKeyboardInset";

export class ContentComponent extends EnhancedComponent {
	static template = xml`
		<div id="content-component" t-ref="contentRoot">
			<section id="content">
				<t t-if="state.hasError">
					<div class="content-error">
						<p class="content-error__msg" t-esc="t('message.component_error')"/>
						<button class="content-error__home" t-on-click="onGoHomeClick"
						        t-esc="t('button.go_home')"/>
					</div>
				</t>
				<t t-else="">
					<t t-component="getRouteComponent()" t-key="state.currentRoute" />
				</t>
			</section>
		</div>
	`;

	/** The page shell, padded at its bottom by the keyboard's height while it shows. */
	contentRoot = useRef("contentRoot");

	setup() {
		this.state = useState({ currentRoute: this.currentPath(), params: {}, hasError: false });
		this.listenForEvents();
		this.keepAboveKeyboard();
		onError((error) => {
			console.error("[ContentComponent] Child component error:", error);
			this.state.hasError = true;
		});
	}

	onGoHomeClick() {
		this.state.hasError = false;
		this.navigate("/");
	}

	getRouteComponent() {
		const getComponentResult = this.router.getComponent(this.state.currentRoute);
		return getComponentResult.component;
	}

	/**
	 * From mount to unmount, pads the shell by the height the soft keyboard
	 * covers of it and keeps the focused field in view (contentKeyboardInset).
	 */
	private keepAboveKeyboard() {
		let inset: KeyboardInset | null = null;
		let stopFocus: (() => void) | null = null;
		onMounted(() => {
			const el = this.contentRoot.el as HTMLElement | null;
			if (!el) return;
			inset = new KeyboardInset(contentInsetHost(() => this.contentRoot.el as HTMLElement | null));
			inset.start();
			stopFocus = watchFocus(el);
		});
		onWillUnmount(() => {
			inset?.dispose();
			stopFocus?.();
			inset = null;
			stopFocus = null;
		});
	}

	private listenForEvents() {
		this.eventBus.addEventListener(Events.ROUTER_NAVIGATION, () => {
			this.state.hasError = false;
			clearContentInset(this.contentRoot.el as HTMLElement | null);
			this._resetScroll();
			this.state.currentRoute = this.currentPath();
		});

		window.addEventListener("popstate", () => {
			this.state.hasError = false;
			clearContentInset(this.contentRoot.el as HTMLElement | null);
			this._resetScroll();
			this.state.currentRoute = this.currentPath();
		});
	}

	/**
	 * The path to show: the address bar's, or the page that replaces an
	 * earlier address (SimpleRouter.redirectOf). In that case the current
	 * history entry takes the new address, its state kept, so Back and a
	 * reload both lead to the page's own address.
	 */
	private currentPath(): string {
		const { pathname, search, hash } = window.location;
		const target = this.router.redirectOf(pathname + search + hash);
		if (target === null) return pathname;
		history.replaceState(history.state, "", target);
		return window.location.pathname;
	}

	private _resetScroll() {
		const el = document.getElementById("content-component");
		if (el) el.scrollTop = 0;
	}
}
