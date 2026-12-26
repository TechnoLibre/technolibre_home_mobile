import { useState, xml } from "@odoo/owl";

import { Capacitor } from "@capacitor/core";
import { Camera, CameraResultType, CameraSource } from "@capacitor/camera";
import { Dialog } from "@capacitor/dialog";

import { EnhancedComponent } from "../../../js/enhancedComponent";
import { Events } from "../../../constants/events";
import { noteFileAvailable } from "../../../plugins/noteFilePlugin";
import type { FileInfo } from "../../../plugins/noteFilePlugin";
import { isFileGone } from "../../../services/note/noteFileEntry";
import { nfcTransferAvailable } from "../../../plugins/nfcTransferPlugin";
import { nativeUri, putSendRequest } from "../../../services/nfcTransfer/sendRequest";

import { NoteEntryMissingComponent } from "../missing/note_entry_missing_component";

import CameraIcon from "../../../assets/icon/flip_camera_android.svg";
import ImageIcon from "../../../assets/icon/image.svg";
import OpenIcon from "../../../assets/icon/open.svg";
import PhotoOffIcon from "../../../assets/icon/photo_off.svg";
import CloseIcon from "../../../assets/icon/close.svg";

export class NoteEntryPhotoComponent extends EnhancedComponent {
    // Module-level constants exposed to the static template so the xml`...`
    // literal stays interpolation-free and AOT-precompilable.
    photoOffIcon = PhotoOffIcon;
    cameraIcon = CameraIcon;
    imageIcon = ImageIcon;
    openIcon = OpenIcon;
    closeIcon = CloseIcon;

	static template = xml`
		<div
			class="note-entry__wrapper"
			t-att-class="{
				'not-empty': props.params.path
			}"
		>
			<div class="note-entry__photo__thumbnail__wrapper">
				<t t-if="!props.params.path">
					<div class="note-entry__photo__thumbnail--empty">
						<img t-att-src="photoOffIcon" alt="" aria-hidden="true" />
					</div>
				</t>
				<NoteEntryMissingComponent
					t-elif="isGone"
					id="props.id"
					params="props.params"
					fileInfo="props.fileInfo"
				/>
				<div t-elif="isBroken" class="note-entry__photo__fallback">
					<NoteEntryMissingComponent
						id="props.id"
						params="props.params"
						fileInfo="props.fileInfo"
						kind="'image'"
					/>
				</div>
				<img
					t-else=""
					class="note-entry__photo__thumbnail"
					t-att-alt="t('aria.photo_preview')"
					t-att-src="image"
					t-on-error="onImageError"
				/>
			</div>
			<div class="note-entry__photo__data">
				<button
					t-if="isGallery"
					class="note-entry__photo__button note-entry__photo__open-gallery"
					t-att-aria-label="t('aria.pick_image_from_gallery')"
					t-on-click.stop.prevent="onClickPickImage"
				>
					<img t-att-src="imageIcon" alt="" aria-hidden="true" />
					<span>Image</span>
				</button>
				<button
					t-else=""
					class="note-entry__photo__button note-entry__photo__open-camera"
					t-att-aria-label="t('aria.take_photo')"
					t-on-click.stop.prevent="onClickOpenCamera"
				>
					<img t-att-src="cameraIcon" alt="" aria-hidden="true" />
					<span>Photo</span>
				</button>
				<button
					class="note-entry__photo__button note-entry__photo__open-photo"
					t-if="props.params.path and !isGone and !isBroken"
					t-att-aria-label="t('aria.view_photo_fullscreen')"
					t-on-click.stop.prevent="onClickOpenPhoto"
				>
					<img t-att-src="openIcon" alt="" aria-hidden="true" />
					<span>Voir</span>
				</button>
			</div>
		</div>
		<div
			t-if="state.showPhoto"
			class="note-entry__photo__overlay"
			role="dialog"
			aria-modal="true"
			t-att-aria-label="t('aria.fullscreen_photo')"
		>
			<button
				class="note-entry__photo__overlay__close"
				t-att-aria-label="t('aria.close_photo')"
				t-on-click.stop.prevent="onClickClosePhoto"
			>
				<img t-att-src="closeIcon" alt="" aria-hidden="true" />
			</button>
			<button
				type="button"
				class="note-entry__photo__overlay__send"
				t-if="sendable"
				t-on-click.stop.prevent="onClickSendPhoto"
				t-esc="t('nfc_transfer.send_by_nfc')"
			/>
			<img
				class="note-entry__photo__overlay__img"
				t-att-alt="t('dialog.fullscreen_photo')"
				t-att-src="image"
			/>
		</div>
	`;

	static components = { NoteEntryMissingComponent };

	setup() {
		// brokenPath: the path whose <img> failed to decode; a relinked
		// entry gets a new path, so its image is tried again.
		this.state = useState({ showPhoto: false, brokenPath: "" });
	}

	/** The probe finds the file gone or its access removed. */
	get isGone(): boolean {
		return isFileGone(this.props.fileInfo as FileInfo | undefined);
	}

	/** The WebView failed to decode the current path (e.g. a HEIC image). */
	get isBroken(): boolean {
		return !!this.props.params.path && this.state.brokenPath === this.props.params.path;
	}

	onImageError() {
		this.state.brokenPath = this.props.params.path;
	}

	async onClickOpenCamera() {
		try {
			const { camera } = await Camera.requestPermissions({ permissions: ["camera"] });
			if (camera !== "granted") {
				Dialog.alert({ message: "Permission caméra refusée." });
				return;
			}

			const photo = await Camera.getPhoto({
				quality: 90,
				allowEditing: false,
				resultType: CameraResultType.Uri,
				source: CameraSource.Camera,
			});

			if (!photo.path) return;

			this.eventBus.trigger(Events.SET_PHOTO, {
				entryId: this.props.id,
				path: photo.path,
			});
		} catch {
			// User cancelled — no alert needed
		}
	}

	async onClickPickImage() {
		// Where the native plugin exists, the note picks a durable link
		// for this entry (RELINK_ENTRY); elsewhere the Camera plugin's
		// photo picker gives a copy of the image.
		if (noteFileAvailable()) {
			this.eventBus.trigger(Events.RELINK_ENTRY, { entryId: this.props.id });
			return;
		}
		// Gallery-source entries skip the camera permission prompt —
		// CameraSource.Photos drives the system photo picker, which
		// has its own per-pick consent UI on Android 14+ and needs no
		// runtime permission of ours.
		try {
			const photo = await Camera.getPhoto({
				quality: 90,
				allowEditing: false,
				resultType: CameraResultType.Uri,
				source: CameraSource.Photos,
			});
			if (!photo.path) return;
			this.eventBus.trigger(Events.SET_PHOTO, {
				entryId: this.props.id,
				path: photo.path,
			});
		} catch {
			// User cancelled — nothing to do
		}
	}

	/** Does this entry hold a gallery-picked image (vs a camera shot)?
	 *  Drives which edit button the template renders. Undefined source
	 *  is treated as "camera" — pre-existing photo entries had no
	 *  source field and we don't migrate them. */
	get isGallery(): boolean {
		return this.props.params?.source === "gallery";
	}

	onClickOpenPhoto() {
		this.state.showPhoto = true;
	}

	onClickClosePhoto() {
		this.state.showPhoto = false;
	}

	/** The full-screen view offers « Send by NFC » where the transfer
	 *  exists and the photo's path names a file the native side opens
	 *  (nativeUri): a relative path has nothing to send. */
	get sendable(): boolean {
		return nfcTransferAvailable() && nativeUri(this.props.params.path ?? "") !== null;
	}

	/** Hands the photo to the NFC send screen, closes the view and opens
	 *  the send screen, which prepares the file. */
	onClickSendPhoto() {
		const uri = nativeUri(this.props.params.path ?? "");
		if (uri === null) return;
		putSendRequest({ uri, origin: "note" });
		this.state.showPhoto = false;
		this.eventBus.trigger(Events.ROUTER_NAVIGATION, { url: "/nfc_transfer/send" });
	}

	get image(): string {
		return Capacitor.convertFileSrc(this.props.params.path);
	}
}
