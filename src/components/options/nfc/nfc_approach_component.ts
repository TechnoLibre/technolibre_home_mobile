import { onMounted, onPatched, useRef, xml } from "@odoo/owl";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import type { ApproachPhase, ApproachState } from "../../../services/nfc/approach";

const PHASES: ApproachPhase[] = ["detected", "writing", "verifying"];

/** Where the run stands: still waiting or writing, or its outcome once ended. */
export type ApproachOutcome = "running" | "written" | "unverified" | "failed";

/** The user asked the system to cut animations; false where there is no matchMedia. */
function reducedMotion(): boolean {
	return (
		typeof window !== "undefined" &&
		typeof window.matchMedia === "function" &&
		window.matchMedia("(prefers-reduced-motion: reduce)").matches
	);
}

/**
 * Step 3 of a write: a full-screen dark overlay that renders
 * `props.approach` as is. It shows the card-on-phone illustration, the
 * three phases with their status, what goes on the card, the outcome and
 * what to do after a failure. The buttons call back the tool screen: while
 * armed, Cancel (`onCancel`); during a serial copy, the count and Stop
 * (`onCancel`); once a write has ended, Done or Back (`onClose`) and Write
 * another card or Try again (`onRetry`). A copy run ends only when it is
 * stopped (the plugin refused to arm it); otherwise each card re-arms it,
 * its result staying for one line.
 *
 * The title and the line under it follow `outcome`: the approach request
 * while the run is going, then the outcome itself, with a check or a cross,
 * so a card left on the phone after the write is never asked for again.
 * When the run ends, the overlay scrolls its buttons to the bottom edge
 * (`revealOutcome`): they are the last block, right under the result, so
 * both come into view on a screen too short for the whole overlay.
 */
export class NfcApproachComponent extends EnhancedComponent {
	static template = xml`
    <div class="nfc-approach" role="dialog" aria-modal="true" aria-labelledby="nfc-approach-title">
      <header class="nfc-approach__head">
        <button type="button" class="nfc-approach__cancel" t-if="!ended" t-on-click="cancel"
                t-esc="props.approach.mode === 'copy' ? t('nfc.copy.stop') : t('nfc.write.cancel')" />
      </header>

      <main class="nfc-approach__main">
        <div class="nfc-approach__art" aria-hidden="true">
          <span class="nfc-approach__ripple" t-if="!ended" />
          <span class="nfc-approach__ripple nfc-approach__ripple--late" t-if="!ended" />
          <svg width="170" height="170" viewBox="0 0 170 170" fill="none">
            <rect x="45" y="12" width="80" height="146" rx="14" stroke="#c9d6f2" stroke-width="3" />
            <g transform="rotate(-12 70 103)">
              <rect x="18" y="70" width="104" height="66" rx="8" fill="#1d4fc4" stroke="#9db6ef"
                    stroke-width="2" />
              <path d="M58 98c6-6 6-16 0-22M68 104c10-10 10-26 0-36" stroke="#ffffff"
                    stroke-width="3" stroke-linecap="round" />
            </g>
          </svg>
        </div>

        <div class="nfc-approach__intro">
          <span class="nfc-approach__badge" t-if="outcome !== 'running'"
                t-att-class="'nfc-approach__badge--' + outcome" aria-hidden="true">
            <svg t-if="outcome === 'failed'" width="22" height="22" viewBox="0 0 24 24" fill="none"
                 stroke="currentColor" stroke-width="3" stroke-linecap="round">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
            <svg t-else="" width="22" height="22" viewBox="0 0 24 24" fill="none"
                 stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
              <path d="M5 12l5 5 9-10" />
            </svg>
          </span>
          <h1 id="nfc-approach-title" class="nfc-approach__title" t-esc="titleText" />
          <p class="nfc-approach__instruction" t-if="instructionText" t-esc="instructionText" />
        </div>

        <ol class="nfc-approach__phases" t-att-aria-label="t('nfc.approach.progress')" aria-live="polite">
          <t t-foreach="phases" t-as="phase" t-key="phase">
            <li class="nfc-approach__phase"
                t-att-class="'nfc-approach__phase--' + props.approach.phases[phase]"
                t-att-aria-current="props.approach.phases[phase] === 'active' ? 'step' : false">
              <span class="nfc-approach__mark" aria-hidden="true">
                <svg t-if="props.approach.phases[phase] === 'done'" width="14" height="14"
                     viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"
                     stroke-linecap="round" stroke-linejoin="round">
                  <path d="M5 12l5 5 9-10" />
                </svg>
                <svg t-elif="props.approach.phases[phase] === 'failed'" width="14" height="14"
                     viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"
                     stroke-linecap="round">
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
                <svg t-elif="props.approach.phases[phase] === 'skipped'" width="14" height="14"
                     viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"
                     stroke-linecap="round">
                  <path d="M6 12h12" />
                </svg>
              </span>
              <span class="nfc-approach__phase-label" t-esc="phaseLabel(phase)" />
            </li>
          </t>
        </ol>

        <div class="nfc-approach__summary">
          <span class="nfc-approach__summary-text">
            <span class="nfc-approach__summary-head" t-esc="t('nfc.approach.on_card')" />
            <span class="nfc-approach__summary-label" t-esc="props.approach.summary.label" />
          </span>
          <span class="nfc-approach__summary-size" t-esc="t('nfc.size_short', { size: props.approach.summary.size })" />
        </div>

        <div class="nfc-approach__result" t-if="resultText"
             t-att-class="{ 'nfc-approach__result--failed': !props.approach.result.ok }"
             t-att-role="props.approach.result.ok ? 'status' : 'alert'">
          <p class="nfc-approach__result-text" t-esc="resultText" />
          <p class="nfc-approach__result-next" t-if="nextText" t-esc="nextText" />
        </div>

        <t t-if="props.approach.mode === 'copy'">
          <p class="nfc-approach__count" role="status"
             t-esc="t('nfc.copy.count', { count: props.approach.copyCount })" />
          <p class="nfc-approach__already" t-if="props.approach.copyAlready" t-esc="t('nfc.copy.already')" />
        </t>

        <div class="nfc-approach__actions" t-if="ended" t-ref="actions">
          <t t-if="props.approach.result.ok">
            <button type="button" class="nfc-approach__primary" t-on-click="close"
                    t-esc="t('nfc.approach.done')" />
            <button type="button" class="nfc-approach__secondary" t-on-click="retry"
                    t-esc="t('nfc.approach.again')" />
          </t>
          <t t-else="">
            <button type="button" class="nfc-approach__primary" t-on-click="retry"
                    t-esc="t('nfc.approach.retry')" />
            <button type="button" class="nfc-approach__secondary" t-on-click="close"
                    t-esc="t('nfc.wizard.back')" />
          </t>
        </div>
      </main>
    </div>
  `;

	static props = {
		approach: Object,
		onCancel: Function,
		onClose: Function,
		onRetry: Function,
	};

	/** The action buttons, present once the run has ended. */
	actionsRef = useRef("actions");

	/** Whether the outcome on screen has been scrolled to; reset while a run goes on. */
	private outcomeRevealed = false;

	setup(): void {
		onMounted(() => this.revealOutcome());
		onPatched(() => this.revealOutcome());
	}

	private get approach(): ApproachState {
		return this.props.approach;
	}

	get phases(): ApproachPhase[] {
		return PHASES;
	}

	/** A write that has its outcome, or a copy run stopped with one; a
	 *  running copy is re-armed after each card. */
	get ended(): boolean {
		const { mode, result, stopped } = this.approach;
		return result !== null && (mode === "write" || stopped);
	}

	/**
	 * The line of a phase. `detected` waits for the card until a chip is
	 * known, then names it with its capacity, or calls it blank when it is
	 * being formatted (no capacity).
	 */
	phaseLabel(phase: ApproachPhase): string {
		if (phase === "writing") return this.t("nfc.approach.writing");
		if (phase === "verifying") return this.t("nfc.approach.verifying");
		const { chip, maxSize } = this.approach;
		if (chip === null) return this.t("nfc.approach.waiting");
		if (maxSize === null) return this.t("nfc.approach.detected_blank", { chip });
		return this.t("nfc.approach.detected", { chip, max: maxSize });
	}

	/** `running` until the run has ended (see `ended`), then how it ended. */
	get outcome(): ApproachOutcome {
		const result = this.approach.result;
		if (!this.ended || !result) return "running";
		if (!result.ok) return "failed";
		return result.verified ? "written" : "unverified";
	}

	/** The heading: the approach request while running, then the outcome. */
	get titleText(): string {
		switch (this.outcome) {
			case "written":
				return this.t("nfc.approach.written_title");
			case "unverified":
				return this.t("nfc.approach.unverified_title");
			case "failed":
				return this.t("nfc.approach.failed_title");
			default:
				return this.t("nfc.approach.title");
		}
	}

	/**
	 * The line under the heading: how to hold the card while running, that
	 * it can be taken away once written; none after a failure, whose result
	 * block says the reason and what to do.
	 */
	get instructionText(): string | null {
		switch (this.outcome) {
			case "written":
				return this.t("nfc.approach.written_hint");
			case "unverified":
				return this.t("nfc.approach.unverified_hint");
			case "failed":
				return null;
			default:
				return this.t("nfc.approach.instruction");
		}
	}

	/**
	 * Once per ended run, scrolls the action buttons to the bottom edge of
	 * the overlay, which brings the result block above them into view too;
	 * smoothly, unless the system asks for reduced motion. Runs after each
	 * render: a run going on again (Try again, Write another card) re-arms it.
	 */
	revealOutcome(): void {
		const ended = this.ended;
		if (ended && !this.outcomeRevealed) {
			const el = this.actionsRef.el as HTMLElement | null;
			el?.scrollIntoView?.({ block: "end", behavior: reducedMotion() ? "auto" : "smooth" });
		}
		this.outcomeRevealed = ended;
	}

	/** Outcome line: written (checked or not), or the failure; null before any outcome. */
	get resultText(): string | null {
		const result = this.approach.result;
		if (!result) return null;
		if (result.ok) return this.t(result.verified ? "nfc.result.written" : "nfc.approach.unverified");
		return this.t(`nfc.result.${result.reason}`);
	}

	/** What to do after a failure; null otherwise. */
	get nextText(): string | null {
		const result = this.approach.result;
		if (!result || result.ok) return null;
		return this.t(`nfc.approach.next.${result.reason}`);
	}

	cancel(): void {
		this.props.onCancel();
	}

	close(): void {
		this.props.onClose();
	}

	retry(): void {
		this.props.onRetry();
	}
}
