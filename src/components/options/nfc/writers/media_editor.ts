import { onMounted, useState, xml } from "@odoo/owl";
import { EnhancedComponent } from "../../../../js/enhancedComponent";
import { mediaLibraryAvailable } from "../../../../plugins/mediaLibraryPlugin";
import { fileStem, fillMediaAlbum, mediaActionLabel } from "../../../../services/card/writers/media";
import type { MediaDraft } from "../../../../services/card/writers/media";
import { albumMeta, trackLabel } from "../../../../services/media/mediaFormat";
import { albumMatches } from "../../../../services/media/mediaIndex";
import type { MediaAlbum, MediaTrack } from "../../../../services/media/mediaLibraryStore";
import type { MediaTagAction, MediaTagMode } from "../../../../services/media/mediaTag";
import { NfcFillBannerComponent } from "../nfc_fill_banner_component";

export interface MediaEditorState {
	/** The album picker is shown; true while the draft holds no album. */
	picking: boolean;
	/** The library has been read once, successfully or not. */
	loaded: boolean;
	/** The last read of the library failed. */
	failed: boolean;
	albums: MediaAlbum[];
	/** Root id → root name, for the album rows. */
	rootNames: Record<string, string>;
	/** The tracks of the draft's album in the store's order; empty while unknown. */
	tracks: MediaTrack[];
	query: string;
}

/** One choice of a radio group. */
export interface MediaChoice<T extends string> {
	id: T;
	label: string;
}

/** One option of the track select; value "" is the album's first track. */
export interface MediaTrackOption {
	value: string;
	label: string;
}

const ACTIONS: MediaTagAction[] = ["toggle", "next", "previous", "volume_down", "volume_up", "album"];

/** At most this many albums are listed; the search narrows the rest. */
const MAX_SHOWN = 50;

/** Numbers the editors, so two media contents keep separate radio groups. */
let editorCount = 0;

/** Logs a failure by its kind only: a message can carry a URI. */
function warn(what: string, e: unknown): void {
	console.warn(`[nfc] ${what} failed:`, e instanceof Error ? e.name : typeof e);
}

/**
 * Editor of the Media writer: the six actions as one radio group, then, for
 * « play an album », the album, its track and the mode.
 *
 * Without an album the editor shows the picker: a search through
 * albumMatches over the library's albums in the store's order, at most 50
 * rows. Once an album is picked, the fill banner (its « Change » reopens the
 * picker), the track select (first option the album's first track, then
 * the album's tracks in the store's order) and the two modes. A draft read
 * back from a card keeps its track even when the library does not hold it,
 * as an extra option. Off Android, or with an empty library, a note says
 * why no album is listed; off Android the store is never read. The editor
 * mutates `props.draft` in place and owns only the state above.
 */
export class MediaWriterEditor extends EnhancedComponent {
	static template = xml`
    <div class="nfc-media-editor">
      <section class="nfc-wizard__section">
        <h2 class="nfc-wizard__question" t-esc="t('nfc.media.action_title')" />
        <div class="nfc-formats" role="radiogroup" t-att-aria-label="t('nfc.media.action_title')">
          <t t-foreach="actions" t-as="choice" t-key="choice.id">
            <label t-att-class="{ 'nfc-format': true, 'nfc-format--on': props.draft.action === choice.id }">
              <input type="radio" t-att-id="'nfc-media-action-' + choice.id" t-att-name="actionName"
                     t-att-value="choice.id" t-att-checked="props.draft.action === choice.id"
                     t-on-change="() => this.setAction(choice.id)" />
              <span class="nfc-format__text">
                <span class="nfc-format__label" t-esc="choice.label" />
              </span>
            </label>
          </t>
        </div>
      </section>

      <t t-if="props.draft.action === 'album'">
        <section class="nfc-wizard__section">
          <h2 class="nfc-wizard__question" t-esc="t('nfc.media.album_title')" />
          <t t-if="state.picking">
            <p class="nfc__note" id="nfc-media-note" t-if="!available" t-esc="t('media.android_only')" />
            <p class="nfc__note" role="alert" t-elif="state.failed">
              <button type="button" class="nfc-wizard__link" t-on-click="() => this.load()"
                      t-esc="t('nfc.media.load_failed')" />
            </p>
            <p class="nfc__note" id="nfc-media-note" t-elif="state.loaded and !state.albums.length"
               t-esc="t('nfc.media.empty')" />
            <div class="nfc-card nfc-media-picker" t-elif="state.loaded">
              <input type="search" id="nfc-media-search" t-att-value="state.query"
                     t-att-placeholder="t('media.search')" t-att-aria-label="t('media.search')"
                     t-on-input="(ev) => this.setQuery(ev.target.value)" />
              <ul class="nfc-media-picker__list" t-if="shown.length">
                <t t-foreach="shown" t-as="album" t-key="album.id">
                  <li>
                    <button type="button" class="nfc-media-album" t-att-data-album="album.id"
                            t-on-click="() => this.pick(album)">
                      <span class="nfc-media-album__name" t-esc="album.name" />
                      <span class="nfc-media-album__meta" t-esc="metaOf(album)" />
                    </button>
                  </li>
                </t>
              </ul>
              <p class="nfc__note" t-else="" t-esc="t('media.albums.no_match', { term: state.query })" />
              <button type="button" class="nfc__btn" t-if="props.draft.album" t-on-click="cancelPick"
                      t-esc="t('nfc.write.cancel')" />
            </div>
          </t>
          <NfcFillBannerComponent t-elif="props.draft.album" source="t('nfc.media.source')"
                                  name="props.draft.album.name" detail="bannerDetail"
                                  onChange.bind="changeAlbum" />
        </section>

        <t t-if="!state.picking and props.draft.album">
          <section class="nfc-wizard__section">
            <label class="nfc-wizard__question nfc-media-editor__track-title" for="nfc-media-track"
                   t-esc="t('nfc.media.track_title')" />
            <select id="nfc-media-track" class="nfc-media-editor__track"
                    t-on-change="(ev) => this.setTrack(ev.target.value)">
              <t t-foreach="trackOptions" t-as="option" t-key="option.value">
                <option t-att-value="option.value" t-att-selected="(props.draft.file or '') === option.value"
                        t-esc="option.label" />
              </t>
            </select>
          </section>
          <section class="nfc-wizard__section">
            <h2 class="nfc-wizard__question" t-esc="t('nfc.media.mode_title')" />
            <div class="nfc-formats" role="radiogroup" t-att-aria-label="t('nfc.media.mode_title')">
              <t t-foreach="modes" t-as="choice" t-key="choice.id">
                <label t-att-class="{ 'nfc-format': true, 'nfc-format--on': props.draft.mode === choice.id }">
                  <input type="radio" t-att-id="'nfc-media-mode-' + choice.id" t-att-name="modeName"
                         t-att-value="choice.id" t-att-checked="props.draft.mode === choice.id"
                         t-on-change="() => this.setMode(choice.id)" />
                  <span class="nfc-format__text">
                    <span class="nfc-format__label" t-esc="choice.label" />
                  </span>
                </label>
              </t>
            </div>
          </section>
        </t>
      </t>
    </div>
  `;

	static components = { NfcFillBannerComponent };

	static props = {
		draft: Object,
		ctx: Object,
	};

	declare state: MediaEditorState;
	readonly available = mediaLibraryAvailable();
	/** `name` of this editor's two radio groups, unique per editor instance. */
	actionName = "";
	modeName = "";
	/** Numbers the track reads, so only the answer for the album last picked is kept. */
	private trackRead = 0;

	setup() {
		const n = ++editorCount;
		this.actionName = `nfc-media-action-${n}`;
		this.modeName = `nfc-media-mode-${n}`;
		this.state = useState<MediaEditorState>({
			picking: !this.props.draft.album,
			loaded: false,
			failed: false,
			albums: [],
			rootNames: {},
			tracks: [],
			query: "",
		});
		onMounted(() => {
			if (this.available) void this.load();
		});
	}

	private get draft(): MediaDraft {
		return this.props.draft;
	}

	get actions(): MediaChoice<MediaTagAction>[] {
		return ACTIONS.map((id) => ({ id, label: mediaActionLabel(id, this.t) }));
	}

	get modes(): MediaChoice<MediaTagMode>[] {
		return [
			{ id: "continue", label: this.t("nfc.media.mode.continue") },
			{ id: "single", label: this.t("nfc.media.mode.single") },
		];
	}

	/** The albums matching the search, in the store's order, at most 50. */
	get shown(): MediaAlbum[] {
		const query = this.state.query;
		const albums = query.trim() === "" ? this.state.albums : this.state.albums.filter((a) => albumMatches(a, query));
		return albums.slice(0, MAX_SHOWN);
	}

	/** "<root name> · <tracks · length>", the root left out when unknown. */
	metaOf(album: MediaAlbum): string {
		const root = this.state.rootNames[album.rootId];
		return root ? `${root} · ${albumMeta(album)}` : albumMeta(album);
	}

	/** The library album the draft names, by root and path; null when the library does not hold it. */
	private get draftAlbum(): MediaAlbum | null {
		const album = this.draft.album;
		if (!album) return null;
		return this.state.albums.find((a) => a.rootId === album.rootId && a.relPath === album.relPath) ?? null;
	}

	/** The banner's detail: the root and the album's meta, "" while the library does not hold it. */
	get bannerDetail(): string {
		const album = this.draftAlbum;
		return album ? this.metaOf(album) : "";
	}

	/**
	 * The first track, then the album's tracks, then the draft's file when
	 * none of them is it, labelled by its file stem.
	 */
	get trackOptions(): MediaTrackOption[] {
		const options: MediaTrackOption[] = [{ value: "", label: this.t("media.tag.first_track") }];
		for (const track of this.state.tracks) options.push({ value: track.fileName, label: trackLabel(track) });
		const file = this.draft.file;
		if (file && !this.state.tracks.some((track) => track.fileName === file)) {
			options.push({ value: file, label: fileStem(file) });
		}
		return options;
	}

	/** Reads the roots and the albums, then the tracks of the draft's album when the library holds it. */
	async load(): Promise<void> {
		try {
			const [roots, albums] = await Promise.all([
				this.mediaLibraryStore.listRoots(),
				this.mediaLibraryStore.listAlbums(),
			]);
			this.state.rootNames = Object.fromEntries(roots.map((root) => [root.id, root.name]));
			this.state.albums = albums;
			this.state.failed = false;
		} catch (e) {
			warn("media library read", e);
			this.state.albums = [];
			this.state.failed = true;
		} finally {
			this.state.loaded = true;
		}
		const album = this.draftAlbum;
		if (album) await this.loadTracks(album.id);
	}

	/** Reads the tracks of `albumId`; an answer for an album no longer picked is dropped. */
	private async loadTracks(albumId: string): Promise<void> {
		const read = ++this.trackRead;
		this.state.tracks = [];
		try {
			const tracks = await this.mediaLibraryStore.listTracks(albumId);
			if (read === this.trackRead) this.state.tracks = tracks;
		} catch (e) {
			warn("media tracks read", e);
		}
	}

	setAction(action: MediaTagAction): void {
		this.draft.action = action;
	}

	setQuery(value: string): void {
		this.state.query = value;
	}

	/** Binds the draft to `album`, its first track, and lists its tracks. */
	pick(album: MediaAlbum): void {
		fillMediaAlbum(this.draft, album);
		this.state.picking = false;
		void this.loadTracks(album.id);
	}

	/** "Change" of the banner: the picker again, the current album kept until another is picked. */
	changeAlbum(): void {
		this.state.picking = true;
	}

	/** "Cancel" of the picker: back to the current album; without one the picker stays. */
	cancelPick(): void {
		this.state.picking = !this.draft.album;
	}

	/** "" is the album's first track. */
	setTrack(value: string): void {
		this.draft.file = value === "" ? null : value;
	}

	setMode(mode: MediaTagMode): void {
		this.draft.mode = mode;
	}
}
