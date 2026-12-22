import { onMounted, onWillUnmount, onWillUpdateProps, useState, xml } from "@odoo/owl";
import type { PermissionState, PluginListenerHandle } from "@capacitor/core";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import { HardwarePlugin, LOOP_SECONDS, micRefusal, speakerFailure } from "../../../plugins/hardwarePlugin";
import type {
    SoundSettings,
    SpeakerFailure,
    SpeakerPhase,
    SpeakerTestEvent,
    TestSound,
} from "../../../plugins/hardwarePlugin";
import { SPEAKER_TESTS, hasEarpiece, heardSummary, loudWarning } from "./speaker_view";
import type { SpeakerTestId } from "./speaker_view";

interface SpeakerState {
    /** The sound settings read last; null until read, or when the read failed. */
    settings: SoundSettings | null;
    /** The phone lists a built-in earpiece: its test is shown. */
    earpiece: boolean;
    /** The test under way, from the touch to its end; null when none. */
    running: SpeakerTestId | null;
    /** The phase native reported last for the running test. */
    phase: SpeakerPhase | null;
    /** The test whose sound ended, waiting for « Oui » or « Non ». */
    question: SpeakerTestId | null;
    heard: Partial<Record<SpeakerTestId, boolean>>;
    failure: SpeakerFailure | "failed" | null;
}

/** Wait, in ms, before the loop's start refused `paused` is tried again on a page that stayed active. */
export const PAUSED_RETRY_MS = 300;

interface ResultView {
    id: SpeakerTestId;
    label: string;
    text: string;
}

/**
 * The « Test des haut-parleurs » card of Options › Ressources › Son et
 * micros: one button per test — Gauche, Droite, Les deux, Écouteur d'appel
 * (only when listAudioDevices lists a built-in earpiece), the 100 Hz →
 * 10 kHz sweep and the microphone loop — then « Avez-vous entendu le
 * son ? » with Oui / Non after each, and the answers listed in the tests'
 * order. The reminder to turn the volume down shows always; a louder
 * warning shows when the music stream, or the call stream for the
 * earpiece, is above half its range. getSoundSettings and listAudioDevices
 * are read at mount, the settings again at each test and each return of
 * the page; a failed read leaves no warning and no earpiece button.
 *
 * A test runs through HardwarePlugin.playTestSound or startLoopback; its
 * `speakerTest` events carry the run number the start resolved, so an
 * event of an older run changes nothing, and the events that come before
 * the start resolves are kept until it does. While a test runs the test
 * buttons are disabled and « Arrêter » stops it. A live region
 * (role=status) says each phase, the question, then a refusal or a test
 * that failed, whose message also stays on the card.
 *
 * The loop asks RECORD_AUDIO at its touch only, as MicrophonesComponent
 * does. Android's permission dialog pauses the app, so the page's
 * `active` turns false while it is up, and its answer comes before the
 * resume: the loop stays wanted through both and starts once `active` is
 * true again. A `paused` refusal of the start that follows a grant keeps
 * it wanted for the next activation; on a page still active, which no
 * activation follows, the start is tried once more after
 * PAUSED_RETRY_MS, and a second `paused` refusal shows. Any other
 * refusal, another test, « Arrêter » and the unmount drop it. Any other
 * deactivation of the page stops the running test, as does the unmount
 * when the section closes.
 */
export class SpeakerTestComponent extends EnhancedComponent {
    static template = xml`
        <section class="devres__card devres__speaker" aria-labelledby="devres-speaker-title">
            <div class="devres__card-header">
                <span id="devres-speaker-title" class="devres__card-title" t-esc="t('resources.speaker.title')"/>
            </div>
            <p id="devres-speaker-reminder" class="devres__note" t-esc="t('resources.speaker.reminder')"/>
            <p t-foreach="loudTexts" t-as="text" t-key="text" class="devres__note devres__speaker-loud" t-esc="text"/>
            <p class="devres__note" t-esc="t('resources.speaker.mono_note')"/>
            <div class="devres__speaker-tests">
                <button t-foreach="tests" t-as="id" t-key="id" type="button" class="devres__test-action"
                        t-att-data-test="id" t-att-disabled="state.running !== null"
                        aria-describedby="devres-speaker-reminder"
                        t-on-click="() => this.onTest(id)" t-esc="label(id)"/>
            </div>
            <p class="devres__note" t-esc="t('resources.speaker.loop_note', { s: loopSeconds })"/>
            <button t-if="state.running" type="button" class="devres__test-action devres__speaker-stop" data-stop=""
                    t-att-aria-label="t('resources.speaker.stop') + ' · ' + label(state.running)"
                    t-on-click="onStop" t-esc="t('resources.speaker.stop')"/>
            <div t-if="state.question" class="devres__speaker-question" role="group"
                 aria-labelledby="devres-speaker-question">
                <p id="devres-speaker-question" class="devres__row-value">
                    <t t-esc="label(state.question)"/> · <t t-esc="t('resources.speaker.heard_question')"/>
                </p>
                <div class="devres__speaker-answers">
                    <button type="button" class="devres__test-action" data-heard="yes"
                            t-att-aria-label="t('resources.speaker.yes') + ' · ' + label(state.question)"
                            t-on-click="() => this.onHeard(true)" t-esc="t('resources.speaker.yes')"/>
                    <button type="button" class="devres__test-action" data-heard="no"
                            t-att-aria-label="t('resources.speaker.no') + ' · ' + label(state.question)"
                            t-on-click="() => this.onHeard(false)" t-esc="t('resources.speaker.no')"/>
                </div>
            </div>
            <ul t-if="results.length" class="devres__speaker-results">
                <li t-foreach="results" t-as="r" t-key="r.id" class="devres__speaker-result" t-att-data-test="r.id">
                    <span class="devres__row-label" t-esc="r.label"/>
                    <span class="devres__row-value" t-esc="r.text"/>
                </li>
            </ul>
            <p t-if="failureText" class="devres__note" role="status" t-esc="failureText"/>
            <p class="sr-only" role="status" t-esc="liveText"/>
        </section>
    `;

    static props = ["active"];

    private s!: SpeakerState;
    private unmounted = false;
    private active = false;
    /** True while the RECORD_AUDIO dialog is up: the pause it causes keeps the loop wanted. */
    private asking = false;
    /** The loop is granted and waits for an active page to start. */
    private loopWanted = false;
    /** The loop's next start follows a grant: a `paused` refusal then waits for the next activation. */
    private afterGrant = false;
    /** Number of the native run whose events count; 0 when none. */
    private run = 0;
    /** A start is sent and not answered yet. */
    private starting = false;
    /** Bumped by each start and stop: an answer of an older one changes nothing. */
    private seq = 0;
    /** Events received while a start is not answered yet, kept for its run. */
    private early: SpeakerTestEvent[] = [];
    /** The loop's second start, pending after a `paused` refusal on an active page. */
    private retry: ReturnType<typeof setTimeout> | null = null;
    private handle: PluginListenerHandle | null = null;
    private loggedFailures = new Set<string>();

    setup() {
        this.state = this.s = useState<SpeakerState>({
            settings: null,
            earpiece: false,
            running: null,
            phase: null,
            question: null,
            heard: {},
            failure: null,
        });

        onMounted(() => {
            this.active = !!(this.props as { active: boolean }).active;
            void this.listen();
            void this.readSettings();
            void this.readDevices();
        });
        onWillUpdateProps((next: { active: boolean }) => this.setActive(!!next.active));
        onWillUnmount(() => {
            this.unmounted = true;
            this.cancelRetry();
            if (this.run !== 0 || this.starting) this.stopNative();
            this.loopWanted = false;
            const h = this.handle;
            this.handle = null;
            if (h) void h.remove();
        });
    }

    // ── Reads ────────────────────────────────────────────────────────────────

    private async listen(): Promise<void> {
        try {
            const h = await HardwarePlugin.addListener("speakerTest", (ev) => this.onEvent(ev));
            if (this.unmounted) void h.remove();
            else this.handle = h;
        } catch (e) {
            this.logOnce("listener", e);
        }
    }

    /** Reads the volumes; a failed read keeps the settings read before. */
    private async readSettings(): Promise<void> {
        try {
            const settings = await HardwarePlugin.getSoundSettings();
            if (!this.unmounted) this.s.settings = settings;
        } catch (e) {
            this.logOnce("sound settings", e);
        }
    }

    private async readDevices(): Promise<void> {
        try {
            const { devices } = await HardwarePlugin.listAudioDevices();
            if (!this.unmounted) this.s.earpiece = hasEarpiece(devices);
        } catch (e) {
            this.logOnce("audio devices", e);
        }
    }

    // ── Tests ────────────────────────────────────────────────────────────────

    /**
     * Active: reads the volumes again and starts a loop still wanted.
     * Inactive: stops the running test, unless the permission dialog is what
     * paused the app or the loop only waits for its start.
     */
    private setActive(on: boolean): void {
        if (on === this.active || this.unmounted) return;
        this.active = on;
        if (on) {
            void this.readSettings();
            if (this.loopWanted && this.run === 0 && !this.starting) void this.startLoop();
        } else {
            // The activation that follows starts the loop still wanted
            this.cancelRetry();
            if (!this.asking && (this.run !== 0 || this.starting)) this.stopRunning();
        }
    }

    /** A test button: starts that test; the buttons are disabled while one runs. */
    async onTest(id: SpeakerTestId): Promise<void> {
        if (this.s.running !== null) return;
        this.s.running = id;
        this.s.phase = null;
        this.s.question = null;
        this.s.failure = null;
        this.loopWanted = false;
        this.afterGrant = false;
        this.seq++;
        void this.readSettings();
        if (id === "loop") await this.askLoop();
        else await this.startSound(id);
    }

    /** « Arrêter »: stops the running test, or the loop waiting for its permission or its start. */
    onStop(): void {
        this.stopRunning();
    }

    /** « Oui » / « Non »: keeps the answer for the test asked about. */
    onHeard(yes: boolean): void {
        const id = this.s.question;
        if (!id) return;
        this.s.heard = { ...this.s.heard, [id]: yes };
        this.s.question = null;
    }

    private async startSound(id: TestSound): Promise<void> {
        const seq = ++this.seq;
        this.starting = true;
        this.early = [];
        try {
            const r = await HardwarePlugin.playTestSound({ sound: id });
            if (seq !== this.seq) return;
            this.starting = false;
            this.accept(r.run);
        } catch (e) {
            if (seq !== this.seq) return;
            this.starting = false;
            this.fail(speakerFailure(e), e);
        }
    }

    /** The loop's touch: the permission first, then the start once the page is active. */
    private async askLoop(): Promise<void> {
        const seq = this.seq;
        const granted = await this.ensurePermission();
        if (this.unmounted || seq !== this.seq || this.s.running !== "loop") return;
        if (!granted) {
            this.s.running = null;
            return;
        }
        this.loopWanted = true;
        if (this.active) await this.startLoop();
    }

    /** True once RECORD_AUDIO is granted, asking for it when it is not; a refusal leaves its message. */
    private async ensurePermission(): Promise<boolean> {
        let before: PermissionState = "prompt";
        try {
            before = (await HardwarePlugin.checkPermissions()).microphone;
        } catch (e) {
            this.logOnce("permission state", e);
        }
        if (before === "granted") return true;
        this.asking = true;
        let after: PermissionState = "denied";
        try {
            after = (await HardwarePlugin.requestPermissions({ permissions: ["microphone"] })).microphone;
        } catch (e) {
            this.logOnce("permission", e);
        } finally {
            this.asking = false;
        }
        if (after === "granted") {
            this.afterGrant = true;
            return true;
        }
        if (!this.unmounted) this.s.failure = micRefusal(before, after);
        return false;
    }

    private async startLoop(): Promise<void> {
        const followsGrant = this.afterGrant;
        const seq = ++this.seq;
        this.starting = true;
        this.early = [];
        try {
            const r = await HardwarePlugin.startLoopback();
            if (seq !== this.seq) return;
            this.starting = false;
            this.loopWanted = false;
            this.afterGrant = false;
            this.accept(r.run);
        } catch (e) {
            if (seq !== this.seq) return;
            this.starting = false;
            const kind = speakerFailure(e);
            // Native may still be paused when the grant comes back: the next activation starts it
            if (kind === "paused" && followsGrant) {
                if (this.active) this.retryLoop();
                return;
            }
            this.loopWanted = false;
            this.afterGrant = false;
            this.fail(kind, e);
        }
    }

    /**
     * Tries the loop's start once more after PAUSED_RETRY_MS, as a start
     * that no longer follows a grant: a second `paused` refusal shows.
     */
    private retryLoop(): void {
        this.afterGrant = false;
        this.cancelRetry();
        this.retry = setTimeout(() => {
            this.retry = null;
            if (this.unmounted || !this.active || !this.loopWanted) return;
            if (this.run === 0 && !this.starting) void this.startLoop();
        }, PAUSED_RETRY_MS);
    }

    private cancelRetry(): void {
        if (this.retry !== null) clearTimeout(this.retry);
        this.retry = null;
    }

    /** The start answered: its run counts, with the events that came before the answer. */
    private accept(run: number): void {
        if (this.unmounted || this.s.running === null) {
            this.stopNative();
            return;
        }
        this.run = run;
        const early = this.early;
        this.early = [];
        for (const ev of early) this.onEvent(ev);
    }

    private fail(kind: SpeakerFailure, e: unknown): void {
        if (kind !== "paused") this.logOnce("start", e);
        if (this.unmounted) return;
        this.s.failure = kind;
        this.s.running = null;
    }

    /** Ends the test on the card and stops native's run, without asking anything. */
    private stopRunning(): void {
        const native = this.run !== 0 || this.starting;
        this.cancelRetry();
        this.loopWanted = false;
        this.afterGrant = false;
        if (native) this.stopNative();
        else this.seq++;
        if (this.unmounted) return;
        this.s.running = null;
        this.s.phase = null;
    }

    /** Forgets the run and any start in flight, and stops native's run. */
    private stopNative(): void {
        this.seq++;
        this.run = 0;
        this.starting = false;
        this.early = [];
        HardwarePlugin.stopSpeakerTest().catch((e: unknown) => this.logOnce("stop", e));
    }

    private onEvent(ev: SpeakerTestEvent): void {
        if (this.unmounted || this.s.running === null) return;
        if (this.starting) {
            this.early.push(ev);
            return;
        }
        if (ev.run !== this.run) return;
        if (ev.phase === "recording" || ev.phase === "playing") {
            this.s.phase = ev.phase;
            return;
        }
        const id = this.s.running;
        this.run = 0;
        this.s.running = null;
        this.s.phase = null;
        if (ev.phase === "done") {
            this.s.question = id;
        } else {
            this.s.failure = "failed";
        }
    }

    private logOnce(kind: string, e: unknown): void {
        if (this.loggedFailures.has(kind)) return;
        this.loggedFailures.add(kind);
        console.warn(`[resources] speaker test ${kind} unavailable:`, e);
    }

    // ── View ─────────────────────────────────────────────────────────────────

    get loopSeconds(): number {
        return LOOP_SECONDS;
    }

    get tests(): SpeakerTestId[] {
        return SPEAKER_TESTS.filter((id) => id !== "earpiece" || this.s.earpiece);
    }

    label(id: SpeakerTestId): string {
        return this.t(`resources.speaker.test.${id}`);
    }

    /** The music warning, then the call warning when the earpiece test shows. */
    get loudTexts(): string[] {
        const out: string[] = [];
        const media = loudWarning(this.s.settings, "left");
        if (media) out.push(this.t("resources.speaker.loud", { pct: media.pct }));
        const call = this.s.earpiece ? loudWarning(this.s.settings, "earpiece") : null;
        if (call) out.push(this.t("resources.speaker.loud_call", { pct: call.pct }));
        return out;
    }

    get results(): ResultView[] {
        const { heard, missed } = heardSummary(this.s.heard);
        return SPEAKER_TESTS.filter((id) => heard.includes(id) || missed.includes(id)).map((id) => ({
            id,
            label: this.label(id),
            text: heard.includes(id) ? this.t("resources.speaker.result.heard") : this.t("resources.speaker.result.missed"),
        }));
    }

    get failureText(): string | null {
        const f = this.s.failure;
        return f ? this.t(`resources.speaker.fail.${f}`) : null;
    }

    /**
     * What the live region says: the phase of the running test, then the
     * question, then the failure. The failure's own role=status paragraph
     * appears with its text already in it, which a screen reader may not
     * announce; this region is always in the page, so its change is.
     */
    get liveText(): string {
        const { running, phase, question } = this.s;
        if (running && phase === "recording") return this.t("resources.speaker.phase.recording", { s: LOOP_SECONDS });
        if (running && phase === "playing") {
            return running === "loop" ? this.t("resources.speaker.phase.replay") : this.t("resources.speaker.phase.playing");
        }
        if (question) return this.t("resources.speaker.heard_question");
        return this.failureText ?? "";
    }
}
