import { onMounted, onWillDestroy, useState, xml } from "@odoo/owl";

import { Capacitor } from "@capacitor/core";
import { Dialog } from "@capacitor/dialog";
import { Directory, Filesystem } from "@capacitor/filesystem";
import { VoiceRecorder } from "capacitor-voice-recorder";

import { EnhancedComponent } from "../../../js/enhancedComponent";
import { ErrorMessages } from "../../../constants/errorMessages";
import { Events } from "../../../constants/events";
import { TranslationModelMissingError } from "../../../services/translationService";

import PlayIcon from "../../../assets/icon/play.svg";
import RecordIcon from "../../../assets/icon/mic.svg";
import StopIcon from "../../../assets/icon/stop.svg";

export class NoteEntryAudioComponent extends EnhancedComponent {
    // Module-level constants exposed to the static template so the xml`...`
    // literal stays interpolation-free and AOT-precompilable.
    stopIcon = StopIcon;
    recordIcon = RecordIcon;
    playIcon = PlayIcon;

	static template = xml`
		<div class="note-entry__wrapper">
			<div class="note-entry--audio__controls" role="group" t-att-aria-label="t('aria.audio_controls')">
				<button
					type="button"
					class="note-entry--audio__control note-entry--audio__stop-recording"
					t-if="!state.isPlaying and state.isRecording"
					t-att-aria-label="t('aria.stop_recording')"
					t-on-click.stop.prevent="stopRecording"
				>
					<img t-att-src="stopIcon" alt="" aria-hidden="true" />
				</button>
				<button
					type="button"
					class="note-entry--audio__control note-entry--audio__stop-playback"
					t-if="state.isPlaying and !state.isRecording"
					t-att-aria-label="t('aria.stop_playback')"
					t-on-click.stop.prevent="stopPlayback"
				>
					<img t-att-src="stopIcon" alt="" aria-hidden="true" />
				</button>
				<button
					type="button"
					class="note-entry--audio__control note-entry--audio__record"
					t-if="!state.isPlaying and !state.isRecording and props.params.path === ''"
					t-att-aria-label="t('aria.start_recording')"
					t-on-click.stop.prevent="startRecording"
				>
					<img t-att-src="recordIcon" alt="" aria-hidden="true" />
				</button>
				<button
					type="button"
					class="note-entry--audio__control note-entry--audio__play"
					t-if="!state.isPlaying and !state.isRecording and props.params.path !== ''"
					t-att-aria-label="t('aria.play_recording')"
					t-on-click.stop.prevent="playAudio"
				>
					<img t-att-src="playIcon" alt="" aria-hidden="true" />
				</button>
				<button
					type="button"
					class="note-entry--audio__transcribe"
					t-if="props.params.path !== '' and !state.isRecording and !state.isPlaying and state.transcriptionEnabled"
					t-att-disabled="state.isTranscribing"
					t-att-aria-busy="state.isTranscribing ? 'true' : 'false'"
					t-att-aria-label="state.isTranscribing ? t('aria.transcribing') : t('aria.transcribe_recording')"
					t-on-click.stop.prevent="transcribeAudio"
				>
					<t t-if="state.isTranscribing">
						<t t-if="state.transcriptionPercent > 0">
							<t t-esc="state.transcriptionPercent"/>%
						</t>
						<t t-else="">…</t>
					</t>
					<t t-else="">T</t>
				</button>
				<button
					type="button"
					class="note-entry--audio__processes-link"
					t-if="state.isTranscribing or props.params.transcription"
					t-att-aria-label="t('aria.view_processes')"
					t-on-click.stop.prevent="goToProcesses"
				>↗</button>
			</div>
			<div t-if="props.params.transcription" class="note-entry--audio__transcription">
				<p class="note-entry--audio__transcription-text" t-esc="props.params.transcription"/>
				<div class="note-entry--audio__transcription-actions">
					<button
						type="button"
						class="note-entry--audio__add-text"
						t-att-aria-label="t('button.add_text_entry')"
						t-on-click.stop.prevent="addTextEntry"
						t-esc="t('button.add_text_entry_short')"
					/>
					<button
						type="button"
						class="note-entry--audio__translate-btn"
						t-if="state.translateReady.en"
						t-att-disabled="state.isTranslating"
						t-att-aria-busy="state.translatingTarget === 'en' ? 'true' : 'false'"
						t-att-aria-label="t('button.translate_fr_en')"
						t-on-click.stop.prevent="() => this.translateTranscription('fr', 'en')"
					>
						<t t-if="state.translatingTarget === 'en'">…</t>
						<t t-else="">FR→EN</t>
					</button>
					<button
						type="button"
						class="note-entry--audio__translate-btn"
						t-if="state.translateReady.fr"
						t-att-disabled="state.isTranslating"
						t-att-aria-busy="state.translatingTarget === 'fr' ? 'true' : 'false'"
						t-att-aria-label="t('button.translate_en_fr')"
						t-on-click.stop.prevent="() => this.translateTranscription('en', 'fr')"
					>
						<t t-if="state.translatingTarget === 'fr'">…</t>
						<t t-else="">EN→FR</t>
					</button>
				</div>
				<div t-if="props.params.transcriptionTranslation" class="note-entry--audio__translation">
					<span class="note-entry--audio__translation-lang"
					      t-esc="props.params.transcriptionTranslationLang ? props.params.transcriptionTranslationLang.toUpperCase() : ''"/>
					<p class="note-entry--audio__translation-text" t-esc="props.params.transcriptionTranslation"/>
				</div>
			</div>
		</div>
	`;

	setup() {
		this.state = useState({
			isRecording:           false,
			isPlaying:             false,
			audioRef:              undefined,
			isTranscribing:        false,
			transcriptionPercent:  0,
			transcriptionEnabled:  false,
			isTranslating:         false,
			translatingTarget:     null as "fr" | "en" | null,
			translateReady:        { en: false, fr: false },
		});

		let _unsubProgress: (() => void) | null = null;
		let _unsubDone: (() => void) | null = null;

		const stopTranscribingUI = () => {
			this.state.isTranscribing = false;
			this.state.transcriptionPercent = 0;
		};

		// Non-blocking check: the button stays hidden until it resolves.
		this.loadTranscriptionEnabled();

		onMounted(() => {
			const path = this.props.params?.path;
			if (path && this.transcriptionService.isTranscribing(path)) {
				// Reconnect to an in-progress transcription that survived navigation.
				this.state.isTranscribing = true;
				this.state.transcriptionPercent =
					this.transcriptionService.getTranscriptionProgress(path);

				_unsubProgress = this.transcriptionService.subscribeTranscriptionProgress(
					path,
					(percent) => { this.state.transcriptionPercent = percent; }
				);
				_unsubDone = this.transcriptionService.subscribeTranscription(
					path, stopTranscribingUI
				);
			}
		});

		onMounted(() => this.loadTranslateReady());

		onWillDestroy(() => {
			if (_unsubProgress) _unsubProgress();
			if (_unsubDone)     _unsubDone();
		});
	}

	private onCanPlayThrough() {
		this.state.isPlaying = true;

		this.state.audioRef.play();
		this.state.audioRef.removeEventListener("canplaythrough", this.onCanPlayThrough.bind(this));
	}

	private onEnded() {
		this.state.isPlaying = false;

		this.state.audioRef.removeEventListener("ended", this.onEnded.bind(this));
	}

	async startRecording() {
		const canVoiceRecord = await VoiceRecorder.canDeviceVoiceRecord();

		if (!canVoiceRecord.value) {
			Dialog.alert({ message: ErrorMessages.VOICE_RECORDING_INCOMPATIBLE });
			return;
		}

		const hasPermission = await VoiceRecorder.hasAudioRecordingPermission();

		if (!hasPermission.value) {
			const requestPermissions = await VoiceRecorder.requestAudioRecordingPermission();

			if (!requestPermissions.value) {
				Dialog.alert({ message: ErrorMessages.VOICE_RECORDING_PERMISSIONS });
				return;
			}
		}

		const recording = await VoiceRecorder.startRecording({
			directory: Directory.Data
		});

		if (!recording.value) {
			Dialog.alert({ message: ErrorMessages.VOICE_RECORDING_GENERIC });
			return;
		}

		this.state.isRecording = true;
	}

	async stopRecording() {
		this.state.isRecording = false;

		const recording = await VoiceRecorder.stopRecording();

		if (recording.value.path) {
			this.eventBus.trigger(Events.SET_AUDIO_RECORDING, {
				entryId: this.props.id,
				path: recording.value.path
			});
		}
	}

	stopPlayback() {
		if (!this.state.audioRef) {
			return;
		}

		this.state.audioRef.pause();
		this.state.isPlaying = false;
	}

	goToProcesses() {
		this.navigate("/options/processes");
	}

	async transcribeAudio() {
		const path = this.props.params.path;
		if (!path || this.state.isTranscribing) return;

		// Extract noteId from the current URL (/note/:id) for the process log.
		const noteId = window.location.pathname.match(/^\/note\/(.+)/)?.[1];

		this.state.isTranscribing = true;
		this.state.transcriptionPercent = 0;

		const unsubProgress = this.transcriptionService.subscribeTranscriptionProgress(
			path,
			(percent) => { this.state.transcriptionPercent = percent; }
		);

		try {
			// Pass entryId so the service can fire SET_ENTRY_TRANSCRIPTION
			// on completion regardless of whether this component is still
			// mounted by then. The previous version fired the event from
			// here, after the await — but if the user navigated away
			// (e.g. to /options/processes) the audio component was
			// destroyed, the parent NoteComponent's listener was gone, and
			// the result was silently dropped.
			await this.transcriptionService.transcribe(
				path, "fr", noteId, this.props.id,
			);
		} catch (e: unknown) {
			const msg = e instanceof Error ? e.message : String(e);
			Dialog.alert({ message: this.t("error.transcription_failed", { error: msg }) });
		} finally {
			unsubProgress();
			this.state.isTranscribing = false;
			this.state.transcriptionPercent = 0;
		}
	}

	addTextEntry() {
		const text = this.props.params?.transcription;
		if (!text) return;
		this.eventBus.trigger(Events.ADD_TRANSCRIPTION_TEXT, {
			afterEntryId: this.props.id,
			text,
		});
	}

	/**
	 * Shows the transcribe button when transcription is enabled, the app runs on
	 * the device, and a backend is ready (Groq with a key, or the selected
	 * local model downloaded). Any failure of the check leaves it hidden.
	 */
	async loadTranscriptionEnabled(): Promise<void> {
		try {
			this.state.transcriptionEnabled = Capacitor.isNativePlatform()
				&& await this.transcriptionService.isEnabled()
				&& await this.transcriptionService.isReady();
		} catch {
			this.state.transcriptionEnabled = false;
		}
	}

	/**
	 * Which translate buttons to show: en for the fr-en direction, fr for
	 * en-fr, each true only when TranslationService.isReady says that
	 * direction can answer. A failed check hides both.
	 */
	async loadTranslateReady(): Promise<void> {
		try {
			const [en, fr] = await Promise.all([
				this.translationService.isReady("fr-en"),
				this.translationService.isReady("en-fr"),
			]);
			this.state.translateReady = { en, fr };
		} catch {
			this.state.translateReady = { en: false, fr: false };
		}
	}

	async translateTranscription(source: "fr" | "en", target: "fr" | "en") {
		const text = this.props.params?.transcription;
		if (!text?.trim() || this.state.isTranslating) return;

		this.state.isTranslating     = true;
		this.state.translatingTarget = target;
		try {
			const translation = await this.translationService.translate(text, source, target);
			this.eventBus.trigger(Events.SET_ENTRY_TRANSLATION, {
				entryId: this.props.id,
				translation,
				targetLang: target,
				field: "transcription",
			});
		} catch (e: unknown) {
			// A missing model has its own message, which says what to do.
			const msg = e instanceof Error ? e.message : String(e);
			await Dialog.alert({
				message: e instanceof TranslationModelMissingError
					? msg
					: this.t("error.translation_failed", { error: msg }),
			});
		} finally {
			this.state.isTranslating     = false;
			this.state.translatingTarget = null;
		}
	}

	/**
	 * Voir la {@link https://www.npmjs.com/package/capacitor-voice-recorder | documentation NPM}
	 */
	private async getBlobURL(path: string) {
		const directory = Directory.Data;

		if (Capacitor.getPlatform() === "web") {
			const { data } = await Filesystem.readFile({ directory, path });

			if (!(data instanceof Blob)) {
				// TODO ERROR MESSAGE
				return;
			}

			return URL.createObjectURL(data);
		}

		const { uri } = await Filesystem.getUri({ directory, path });
		return Capacitor.convertFileSrc(uri);
	}

	/**
	 * Voir la {@link https://www.npmjs.com/package/capacitor-voice-recorder | documentation NPM}
	 */
	private async playAudio() {
		const path = this.props.params.path;

		if (!path) {
			// TODO ERROR MESSAGE
			return;
		}

		const url = await this.getBlobURL(path);

		if (!url) {
			// TODO ERROR MESSAGE
			return;
		}

		this.state.audioRef = new Audio(url);

		this.state.audioRef.addEventListener("canplaythrough", this.onCanPlayThrough.bind(this));
		this.state.audioRef.addEventListener("ended", this.onEnded.bind(this));

		this.state.audioRef.onended = function () {
			URL.revokeObjectURL(url);
		}

		this.state.audioRef.play();
	}
}
