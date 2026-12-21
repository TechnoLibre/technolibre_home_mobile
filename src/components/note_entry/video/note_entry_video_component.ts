import { onMounted, onWillDestroy, useState, xml } from "@odoo/owl";

import { Capacitor } from "@capacitor/core";
import { Dialog } from "@capacitor/dialog";
import { NoteEntryVideoParams } from "../../../models/note";

import { EnhancedComponent } from "../../../js/enhancedComponent";
import { Events } from "../../../constants/events";
import { TranslationModelMissingError } from "../../../services/translationService";
import { noteFileAvailable } from "../../../plugins/noteFilePlugin";
import type { FileInfo } from "../../../plugins/noteFilePlugin";
import { isFileGone, playsInApp } from "../../../services/note/noteFileEntry";

import { NoteEntryMissingComponent, openWithOtherApp } from "../missing/note_entry_missing_component";

import AttachFileIcon from "../../../assets/icon/attach_file.svg";
import CameraIcon from "../../../assets/icon/flip_camera_android.svg";
import PlayIcon from "../../../assets/icon/play.svg";
import VideoOffIcon from "../../../assets/icon/video_off.svg";
import CloseIcon from "../../../assets/icon/close.svg";

export class NoteEntryVideoComponent extends EnhancedComponent {
    // Module-level constants exposed to the static template so the xml`...`
    // literal stays interpolation-free and AOT-precompilable.
    videoOffIcon = VideoOffIcon;
    cameraIcon = CameraIcon;
    attachFileIcon = AttachFileIcon;
    playIcon = PlayIcon;
    closeIcon = CloseIcon;

	static template = xml`
		<div
			class="note-entry__wrapper"
			t-att-class="{
				'not-empty': props.params.path
			}"
		>
			<div class="note-entry__video__thumbnail__wrapper">
				<NoteEntryMissingComponent
					t-if="isGone"
					id="props.id"
					params="props.params"
					fileInfo="props.fileInfo"
				/>
				<div t-elif="isBroken" class="note-entry__video__fallback">
					<NoteEntryMissingComponent
						id="props.id"
						params="props.params"
						fileInfo="props.fileInfo"
						kind="'video'"
					/>
				</div>
				<div t-else="" class="note-entry__video__thumbnail">
					<img
						t-if="getThumbnailSrc()"
						t-att-src="getThumbnailSrc()"
						class="note-entry__video__thumbnail__img"
					/>
					<img t-else="" t-att-src="videoOffIcon" />
				</div>
			</div>
			<div class="note-entry__video__data">
				<div class="note-entry__video__controls">
					<t t-if="isPicked">
						<button
							t-if="available"
							class="note-entry__video__button note-entry__video__pick"
							t-att-aria-label="t('note_file.relink')"
							t-on-click.stop.prevent="onClickPick"
						>
							<img t-att-src="attachFileIcon" alt="" aria-hidden="true" />
							<span t-esc="t('label.video')"/>
						</button>
					</t>
					<button
						t-else=""
						class="note-entry__video__button note-entry__video__open-camera"
						t-on-click.stop.prevent="onClickOpenCamera"
					>
						<img t-att-src="cameraIcon" />
						<span t-esc="t('label.video')"/>
					</button>
					<button
						class="note-entry__video__button note-entry__video__open-video"
						t-if="isPlayable"
						t-on-click.stop.prevent="onClickOpenVideo"
					>
						<img t-att-src="playIcon" />
						<span t-esc="t('button.play')"/>
					</button>
					<button
						type="button"
						class="note-entry__video__button note-entry__video__open-with"
						t-if="isPlayable and props.params.linked and available"
						t-on-click.stop.prevent="onClickOpenWith"
						t-esc="t('note_file.open_with')"
					/>
					<button
						type="button"
						class="note-entry__video__transcribe"
						t-if="props.params.path and !isGone and state.transcriptionEnabled"
						t-att-disabled="state.isTranscribing"
						t-on-click.stop.prevent="transcribeVideo"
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
						class="note-entry__video__processes-link"
						t-if="state.isTranscribing or props.params.transcription"
						t-on-click.stop.prevent="goToProcesses"
						t-att-title="t('button.view_processes')"
					>↗</button>
				</div>
				<div t-if="props.params.transcription" class="note-entry__video__transcription">
					<p class="note-entry__video__transcription-text" t-esc="props.params.transcription"/>
					<div class="note-entry__video__transcription-actions">
						<button
							type="button"
							class="note-entry__video__add-text"
							t-att-aria-label="t('button.add_text_entry')"
							t-on-click.stop.prevent="addTextEntry"
							t-esc="t('button.add_text_entry_short')"
						/>
						<button
							type="button"
							class="note-entry__video__translate-btn"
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
							class="note-entry__video__translate-btn"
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
					<div t-if="props.params.transcriptionTranslation" class="note-entry__video__translation">
						<span class="note-entry__video__translation-lang"
						      t-esc="props.params.transcriptionTranslationLang ? props.params.transcriptionTranslationLang.toUpperCase() : ''"/>
						<p class="note-entry__video__translation-text" t-esc="props.params.transcriptionTranslation"/>
					</div>
				</div>
			</div>
		</div>
		<div t-if="state.showVideo" class="note-entry__video__overlay">
			<button class="note-entry__video__overlay__close" t-on-click.stop.prevent="onClickCloseVideo">
				<img t-att-src="closeIcon" />
			</button>
			<video
				class="note-entry__video__overlay__player"
				t-att-src="state.videoSrc"
				t-on-error="onVideoError"
				autoplay="true"
				controls="true"
				playsinline="true"
			/>
		</div>
	`;

	static components = { NoteEntryMissingComponent };

	setup() {
		this.state = useState({
			showVideo:             false,
			videoSrc:              "",
			// The path whose <video> failed to load; a relinked entry
			// gets a new path, so it is tried again.
			brokenPath:            "",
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
			const raw = this.props.params?.path;
			if (!raw) return;
			const path = this.toNativePath(raw);
			if (this.transcriptionService.isTranscribing(path)) {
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
			if (_unsubDone) _unsubDone();
		});
	}

	goToProcesses() {
		this.navigate("/options/processes");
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

	async onClickOpenCamera() {
		this.eventBus.trigger(Events.OPEN_CAMERA, {
			entryId: this.props.id
		});
	}

	/** A picked video's edit button asks the note to pick a new file for this entry. */
	onClickPick() {
		this.eventBus.trigger(Events.RELINK_ENTRY, { entryId: this.props.id });
	}

	/** Picked from the device (source "gallery") rather than recorded by the camera. */
	get isPicked(): boolean {
		return this.props.params?.source === "gallery";
	}

	get available(): boolean {
		return noteFileAvailable();
	}

	/** The probe finds the file gone or its access removed. */
	get isGone(): boolean {
		return isFileGone(this.props.fileInfo as FileInfo | undefined);
	}

	/** The WebView's player failed to load the current path. */
	get isBroken(): boolean {
		return !!this.props.params.path && this.state.brokenPath === this.props.params.path;
	}

	get isPlayable(): boolean {
		return !!this.props.params.path && !this.isGone && !this.isBroken;
	}

	/**
	 * Plays the video in the overlay when playsInApp allows it; a linked
	 * video too large for the WebView goes to another app instead.
	 */
	async onClickOpenVideo() {
		const params = this.props.params as NoteEntryVideoParams;
		if (!playsInApp(params, this.props.fileInfo as FileInfo | undefined)) {
			await openWithOtherApp(params);
			return;
		}
		this.state.videoSrc = Capacitor.convertFileSrc(params.path);
		this.state.showVideo = true;
	}

	async onClickOpenWith() {
		await openWithOtherApp(this.props.params as NoteEntryVideoParams);
	}

	/** Closes the player and shows the fallback (or the missing block) in its place. */
	onVideoError() {
		this.state.brokenPath = this.props.params.path;
		this.onClickCloseVideo();
	}

	onClickCloseVideo() {
		this.state.showVideo = false;
		this.state.videoSrc = "";
	}

	/**
	 * The poster's URL. A relinked video's thumbnail is written to the same
	 * file, which the WebView serves from its cache under the same URL:
	 * thumbnailVersion, appended as ?v=, makes the URL change with it.
	 */
	getThumbnailSrc(): string | undefined {
		const params = this.props.params as NoteEntryVideoParams;
		if (!params.thumbnailPath) return undefined;
		const src = Capacitor.convertFileSrc(params.thumbnailPath);
		if (params.thumbnailVersion === undefined) return src;
		return `${src}${src.includes("?") ? "&" : "?"}v=${params.thumbnailVersion}`;
	}

	/**
	 * Convert a Capacitor WebView URL or file:// URI back to a native
	 * absolute path that the Java plugin can open with File().
	 *
	 * Handles:
	 *   https://localhost/_capacitor_file_/storage/…  →  /storage/…
	 *   https://localhost/_capacitor_file/storage/…   →  /storage/…
	 *   file:///storage/…                             →  /storage/…
	 *   /storage/…                                    →  /storage/…  (no-op)
	 */
	private toNativePath(src: string): string {
		// Capacitor uses _capacitor_file_ (with trailing underscore) by default;
		// _capacitor_file (without underscore) appears in some builds — handle both.
		const capacitorMatch = src.match(/https?:\/\/[^/]+\/_capacitor_file_?(\/.*)/);
		if (capacitorMatch) return capacitorMatch[1];
		if (src.startsWith("file://")) return src.slice("file://".length);
		return src;
	}

	async transcribeVideo() {
		const rawPath = this.props.params.path;
		const path = this.toNativePath(rawPath);
		if (!path || this.state.isTranscribing) return;

		const noteId = window.location.pathname.match(/^\/note\/(.+)/)?.[1];

		this.state.isTranscribing = true;
		this.state.transcriptionPercent = 0;

		const unsubProgress = this.transcriptionService.subscribeTranscriptionProgress(
			path,
			(percent) => { this.state.transcriptionPercent = percent; }
		);

		try {
			// Given the entry id, the service fires SET_ENTRY_TRANSCRIPTION on
			// success, whether or not this component is still mounted: the
			// note screen's listener stores the text while the note is open,
			// the app's boot listener once it is closed.
			await this.transcriptionService.transcribe(path, "fr", noteId, this.props.id, rawPath);
		} catch (e: unknown) {
			const msg = e instanceof Error ? e.message : String(e);
			Dialog.alert({ message: this.t("error.transcription_failed", { error: msg }) });
		} finally {
			unsubProgress();
			this.state.isTranscribing = false;
			this.state.transcriptionPercent = 0;
		}
	}
}
