import { onMounted, onPatched, onWillStart, onWillUnmount, useState, useRef, xml } from "@odoo/owl";

import { Sortable } from "sortablejs";

import { EnhancedComponent } from "../../../js/enhancedComponent";
import { Events } from "../../../constants/events";
import { NoteEntry } from "../../../models/note";
import { Tag } from "../../../models/tag";

import { NoteEntryComponent } from "../../note_entry/note_entry_component";

export class NoteContentComponent extends EnhancedComponent {
	static template = xml`
		<div id="note__content__wrapper">
			<section
				id="note__content"
				t-on-input.stop.prevent="props.saveNoteData"
			>
				<t t-set="resolvedTagList" t-value="resolvedTags()" />
				<ul
					id="note__tags__list"
					t-if="resolvedTagList.length !== 0"
				>
					<li
						class="note__tag"
						t-foreach="resolvedTagList"
						t-as="rt"
						t-key="rt.id"
						t-att-style="'background-color:' + rt.color"
					>
						<t t-esc="rt.name"></t>
					</li>
				</ul>
				<textarea
					type="text"
					t-ref="note-title"
					id="note__title"
					t-att-class="{ 'note__title--awaiting-input': !(props.note.title and props.note.title.trim()), 'note__title--pulled': props.pulledTitle }"
					t-att-placeholder="t('placeholder.title')"
					t-att-aria-label="t('aria.note_title')"
					t-on-input="onTitleInput"
					t-on-keydown="onTitleKeydown"
				/>
				<div id="note__draggables" t-ref="note-entries">
					<NoteEntryComponent
						t-foreach="props.note.entries"
						t-as="entry"
						t-key="entry.id"
						type="entry.type"
						id="entry.id"
						params="entry.params"
						fileInfo="props.files ? props.files[entry.id] : undefined"
						editMode="props.editMode"
						deleteEntry.bind="props.deleteEntry"
						noteId="props.note.id"
						noteTitle="props.note.title"
						pulled="!!(props.pulledIds and props.pulledIds.includes(entry.id))"
						copyNotice="props.copyNotice"
					/>
				</div>
			</section>
		</div>
	`;

	static components = { NoteEntryComponent };

	sortable: any = undefined;
	entries = useRef("note-entries");
	private didAutoFocus = false;
	titleRef = useRef("note-title");
	declare state: { tagMap: Record<string, Tag> };

	resolvedTags(): Tag[] {
		return this.props.note.tags
			.map((id: string) => this.state.tagMap[id])
			.filter((t: Tag | undefined): t is Tag => t !== undefined);
	}

	private async getTags() {
		try {
			const tags = await this.tagService.getAllTags();
			this.state.tagMap = Object.fromEntries(tags.map((t) => [t.id, t]));
		} catch { /* non-critical */ }
	}

	setup() {
		this.state = useState({ tagMap: {} as Record<string, Tag> });
		onWillStart(() => this.getTags());
		onMounted(this.onMounted.bind(this));

		// Persistent focus loop. Android WebView frequently refuses to
		// render the caret on a programmatic focus (gesture trust). The
		// reliable path is to keep re-focusing every animation frame
		// until either:
		//   - document.activeElement === titleRef.el (focus took), AND
		//   - the user actually starts typing (value becomes non-empty)
		// or
		//   - we hit the hard timeout (3 s) — give up so we don't
		//     monopolize focus forever.
		//
		// As a UX backup, the .note__title--awaiting-input CSS class
		// pulses a colored border on the empty title so the user can
		// see WHERE to tap even when the system caret stays invisible.
		let focusInterval: ReturnType<typeof setInterval> | null = null;
		let focusStartedAt = 0;
		const stopFocusLoop = () => {
			if (focusInterval !== null) {
				clearInterval(focusInterval);
				focusInterval = null;
			}
		};
		const startFocusLoop = () => {
			stopFocusLoop();
			focusStartedAt = Date.now();
			focusInterval = setInterval(() => {
				const el = this.titleRef.el as HTMLTextAreaElement | null;
				if (!el) return;
				const val = (el.value || "").trim();
				if (val !== "") {
					stopFocusLoop();
					return;
				}
				if (Date.now() - focusStartedAt > 3000) {
					stopFocusLoop();
					return;
				}
				if (document.activeElement === el) {
					// Focus state is on us already — let it ride.
					return;
				}
				try { el.setSelectionRange(0, 0); } catch {}
				el.focus({ preventScroll: true });
				try {
					const opts = { bubbles: true, cancelable: true };
					el.dispatchEvent(new MouseEvent("mousedown", opts));
					el.dispatchEvent(new MouseEvent("mouseup", opts));
					el.dispatchEvent(new MouseEvent("click", opts));
				} catch {}
				try { el.setSelectionRange(0, 0); } catch {}
			}, 120);
		};

		onMounted(() => {
			this.showTitle();
			if (!this.props.note?.title || !this.props.note.title.trim()) {
				startFocusLoop();
			}
		});
		onPatched(() => {
			this.showTitle();
			if (focusInterval !== null) return;
			if (!this.didAutoFocus
				&& (!this.props.note?.title || !this.props.note.title.trim())) {
				this.didAutoFocus = true;
				startFocusLoop();
			}
		});
		onWillUnmount(() => {
			stopFocusLoop();
			for (const [event, listener] of this._listeners) this.eventBus.removeEventListener(event, listener);
		});
	}

	/**
	 * The title field's value, put in place after a render only when the
	 * title changed other than by typing (a pull, a merge), with the title as
	 * it is then. Bound by t-model, a render computed before a keystroke and
	 * applied after it would put the older title back; written at every
	 * render, a word the keyboard is still composing, not yet an input
	 * event, would be lost.
	 */
	private showTitle() {
		const el = this.titleRef.el as HTMLTextAreaElement | null;
		const title = this.props.note?.title ?? "";
		if (!el || title === this.shownTitle) return;
		this.shownTitle = title;
		if (el.value !== title) el.value = title;
	}

	/** The title the field last showed or sent: see showTitle. */
	private shownTitle: string | null = null;

	private onTitleInput(ev: Event) {
		this.shownTitle = (ev.target as HTMLTextAreaElement).value;
		this.props.note.title = this.shownTitle;
	}

	private onTitleKeydown(ev: KeyboardEvent) {
		// Create a new text instead of accept enter into title
		if ((ev as any).isComposing) return;

		if (ev.key === "Enter" && !ev.shiftKey) {
			ev.preventDefault(); // ignore enter into textarea
			this.props.addText?.();
		}
	}

	private onMounted() {
		// The template renders the ref unconditionally: it is set once mounted.
		this.sortable = Sortable.create(this.entries.el!, {
			animation: 150,
			easing: "cubic-bezier(0.37, 0, 0.63, 1)",
			ghostClass: "sortable-ghost",
			handle: ".note-entry-drag-component",
			onSort: this.onSort.bind(this)
		});
		this._listeners = [
			[Events.FOCUS_LAST_ENTRY, this.focusLastEntry.bind(this)],
			[Events.SCROLL_TO_LAST_ENTRY, this.scrollToLastEntry.bind(this)],
			[Events.TAGS_UPDATED, () => this.getTags()],
			// A pull may create the app's tags for the server's names
			[Events.NOTE_PULLED, () => this.getTags()],
		];
		for (const [event, listener] of this._listeners) this.eventBus.addEventListener(event, listener);
	}

	/** The bus listeners added on mount, removed on unmount: each opened note adds its own. */
	private _listeners: Array<[string, (e: any) => void]> = [];

	private onSort() {
		this.reorderEntries();
		this.props.saveNoteData();
	}

	private reorderEntries() {
		const entries = this.entries.el;

		if (!entries) {
			return;
		}

		const entryElements = entries.querySelectorAll(".note-entry-component[data-id]");
		const entryIds = Array.from(entryElements).map(entry => (entry as HTMLElement).dataset.id);

		const entryIndexMap = new Map(entryIds.map((id, index) => [id, index]));
		this.props.note.entries.sort(this.sortEntriesCallback.bind(this, entryIndexMap));
	}

	// Keys come from `dataset.id`, typed string | undefined even though the
	// `[data-id]` selector only matches elements that carry one.
	private sortEntriesCallback(entryIndexMap: Map<string | undefined, number>, entryOne: NoteEntry, entryTwo: NoteEntry) {
		const indexOne = entryIndexMap.get(entryOne.id);
		const indexTwo = entryIndexMap.get(entryTwo.id);

		if (indexOne === undefined && indexTwo === undefined) {
			return 0;
		} else if (indexOne === undefined) {
			return 1;
		} else if (indexTwo === undefined) {
			return -1;
		}

		return indexOne - indexTwo;
	}

	private scrollToLastEntry() {
		if (!this.entries.el) return;
		const lastEntry: NoteEntry | undefined = this.props.note.entries.at(-1);
		if (!lastEntry) return;

		const selector = `.note-entry-component[data-id='${lastEntry.id}']`;
		const existing = this.entries.el.querySelector(selector);
		if (existing) {
			existing.scrollIntoView({ behavior: "smooth", block: "nearest" });
			return;
		}

		const observer = new MutationObserver((_mutations, obs) => {
			if (!this.entries.el) { obs.disconnect(); return; }
			const el = this.entries.el.querySelector(selector);
			if (el) {
				el.scrollIntoView({ behavior: "smooth", block: "nearest" });
				obs.disconnect();
			}
		});
		observer.observe(this.entries.el, { childList: true });
	}

	private focusLastEntry() {
		if (!this.entries.el) {
			return;
		}

		const numEntries = this.props.note.entries.length;
		const lastEntry: NoteEntry = this.props.note.entries?.[numEntries - 1];

		const observer = new MutationObserver(this.entryMutationCallback.bind(this, lastEntry));

		observer.observe(this.entries.el, { childList: true });
	}

	private entryMutationCallback(lastEntry: NoteEntry, mutationList: MutationRecord[], observer: MutationObserver) {
		if (!this.entries.el) {
			return;
		}

		if (mutationList?.[0].type === "childList") {
			const matchingEl = this.entries.el.querySelector(`textarea[id='${lastEntry.id}']`);

			if (!matchingEl) {
				return;
			}

			const textAreaEl: HTMLTextAreaElement = matchingEl as HTMLTextAreaElement;
			textAreaEl.focus();
			observer.disconnect();
		}
	}
}
