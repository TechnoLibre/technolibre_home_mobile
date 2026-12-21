import { xml } from "@odoo/owl";

import { ConfirmResult, Dialog } from "@capacitor/dialog";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import { getCurrentLocale } from "../../../i18n";
import { deleteConfirmText } from "../../../services/note/noteFileCleanup";

// @ts-ignore
import DeleteIcon from "../../../assets/icon/delete.svg";

const ENV = {
    // @ts-ignore
    TITLE: import.meta.env.VITE_TITLE ?? "TITLE",
    // @ts-ignore
    LABEL_NOTE: import.meta.env.VITE_LABEL_NOTE ?? "Note",
    // @ts-ignore
    LOGO_KEY: import.meta.env.VITE_LOGO_KEY ?? "techno",
    // @ts-ignore
    WEBSITE_URL: import.meta.env.VITE_WEBSITE_URL ?? "https://erplibre.ca",
};

export class NoteEntryDeleteComponent extends EnhancedComponent {
    // Module-level constants exposed to the static template so the xml`...`
    // literal stays interpolation-free and AOT-precompilable.
    deleteIcon = DeleteIcon;

	static template = xml`
		<div
			class="note-entry-delete-component"
			t-att-class="{
				'active': props.editMode
			}"
		>
			<button
				class="note-entry__delete"
				t-att-aria-label="t('aria.delete_entry')"
				t-on-click.stop.prevent="onNoteEntryDeleteClick"
			>
				<img t-att-src="deleteIcon" alt="" aria-hidden="true" />
			</button>
		</div>
	`;

	/**
	 * Asks before deleting the entry. props.copyNotice(id), when given,
	 * answers the app copies the deletion frees: the question then names
	 * their size (deleteConfirmText); a count that fails asks the plain
	 * question.
	 */
	async onNoteEntryDeleteClick() {
		let freed = { count: 0, bytes: 0 };
		try {
			if (this.props.copyNotice) freed = await this.props.copyNotice(this.props.id);
		} catch (e: unknown) {
			console.warn("[note] copies freed unknown:", e);
		}
		const confirm: ConfirmResult = await Dialog.confirm({
			message: deleteConfirmText("entry", `Supprimer cette entrée de ${ENV.LABEL_NOTE}?`, freed, getCurrentLocale()),
			okButtonTitle: this.t("button.confirm"),
			cancelButtonTitle: this.t("button.cancel"),
		});
		if (confirm.value) {
			this.props.deleteEntry(this.props.id);
		}
	}
}
