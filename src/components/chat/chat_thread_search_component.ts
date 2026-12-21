import { onMounted, onWillUnmount, useRef, useState, xml } from "@odoo/owl";

import { EnhancedComponent } from "../../js/enhancedComponent";
import { t } from "../../i18n";
import { isSearchTerm, markParts, mergeHits, type MarkPart, type SearchHit, type ServerResults } from "../../services/chat/chatSearch";
import { BackEntry } from "./chatBackEntry";
import { SheetFocus } from "./chatSheetFocus";
import { formatListTime } from "./chat_list_component";
import { SEARCH_DEBOUNCE_MS } from "./chat_new_component";
import type { ServerSearchState } from "./chat_search_results_component";

/** The searches of one conversation: the phone's cache, then the server's pages (ChatSearch.localIn and serverIn). */
export interface ThreadSearch {
    local(term: string): Promise<SearchHit[]>;
    server(term: string, before?: number): Promise<ServerResults>;
}

interface SearchState {
    term: string;
    /** The hits shown, the phone's then the server's merged (mergeHits); null while the term is not a search term. */
    hits: SearchHit[] | null;
    server: ServerSearchState;
    /** The server's number of matches while no page left a message out; null otherwise. */
    count: number | null;
    more: boolean;
}

/**
 * « Rechercher des messages »: a sheet over the thread with a search field
 * whose term searches this conversation only, as Odoo's thread search.
 * From SEARCH_MIN characters, SEARCH_DEBOUNCE_MS after the last key, the
 * phone's cache answers first; online, the server's first page follows and
 * « More results » asks the next one, below the oldest id of the pages
 * already read. Each hit names its author (`author`), its date and the
 * start of its text with every place of the term marked, as text nodes. A
 * tap calls onOpen with the hit, then the sheet closes over its own history
 * entry (BackEntry), so Android's back closes it too; onClose comes with
 * the popstate. An answer of an older term is dropped. The sheet stays
 * above the soft keyboard its field opens (the thread's keyboard inset).
 */
export class ChatThreadSearchComponent extends EnhancedComponent {
    static props = { search: Object, author: Function, onOpen: Function, onClose: Function };

    static template = xml`
    <div class="chat-sheet chat-sheet--search" t-on-pointerdown.self="onShadeDown" t-on-click.self="onShade">
      <div class="chat-sheet__panel chat-thread-search" role="dialog" aria-modal="true" tabindex="-1" t-ref="panel"
           t-att-aria-label="t('chat.header_search')">
        <h3 class="chat-thread-search__title" t-esc="t('chat.header_search')"/>
        <input class="chat-thread-search__input" type="search" t-ref="input" enterkeyhint="search"
               t-att-placeholder="t('chat.thread_search_placeholder')" t-att-aria-label="t('chat.thread_search_placeholder')"
               t-att-value="state.term" t-on-input="onInput"/>
        <p t-if="statusText()" class="chat-thread-search__status" role="status" t-esc="statusText()"/>
        <p t-if="isEmpty()" class="chat-thread-search__none" t-esc="t('chat.search_none')"/>
        <ul t-if="state.hits and state.hits.length" class="chat-thread-search__list">
          <li t-foreach="state.hits" t-as="h" t-key="hitKey(h)">
            <button type="button" class="chat-thread-search__hit" t-on-click="() => this.open(h)">
              <span class="chat-thread-search__meta">
                <span class="chat-thread-search__author" t-esc="props.author(h.authorPartnerId)"/>
                <span class="chat-thread-search__date" t-esc="dateOf(h)"/>
              </span>
              <span class="chat-thread-search__snippet">
                <span t-if="h.fileName" aria-hidden="true">📎 </span>
                <t t-foreach="parts(h.snippet)" t-as="x" t-key="x_index"><mark t-if="x.mark" t-esc="x.text"/><t t-else="" t-esc="x.text"/></t>
              </span>
            </button>
          </li>
        </ul>
        <button t-if="state.more" type="button" class="chat-thread-search__more" t-on-click="() => this.onMore()" t-esc="t('chat.search_more')"/>
        <button type="button" class="chat-menu__item chat-menu__close" t-on-click="() => this.close()" t-esc="t('chat.menu_close')"/>
      </div>
    </div>`;

    declare state: SearchState;
    private panel = useRef("panel");
    private input = useRef("input");
    private entry!: BackEntry;
    private focus = new SheetFocus();
    /** Bumped by every keystroke; an answer started under an older value is dropped. */
    private gen = 0;
    private timer: ReturnType<typeof setTimeout> | null = null;
    /** The smallest id of the server pages read for the current term; null before the first page. */
    private before: number | null = null;
    /** The messages the server pages held, the ones left out included, and whether one was left out. */
    private shown = 0;
    private dropped = 0;
    /** The press on the shade started there (not the tap that opened the panel). */
    shadeDown = false;
    private _onKey = (ev: KeyboardEvent) => {
        if (ev.key === "Escape") this.close();
    };

    setup() {
        this.state = useState<SearchState>({ term: "", hits: null, server: "idle", count: null, more: false });
        this.entry = new BackEntry("chatThreadSearch", () => this.props.onClose());
        onMounted(() => {
            this.entry.open();
            document.addEventListener("keydown", this._onKey);
            this.focus.take(this.panel.el);
            (this.input.el as HTMLInputElement | null)?.focus();
        });
        onWillUnmount(() => {
            this.gen++;
            if (this.timer !== null) clearTimeout(this.timer);
            document.removeEventListener("keydown", this._onKey);
            this.entry.dispose();
            this.focus.give(this.panel.el);
        });
    }

    onInput(ev: Event): void {
        this.setTerm((ev.target as HTMLInputElement).value);
    }

    /** A new term: the wait restarts; a term that is not a search term clears the hits at once. */
    setTerm(term: string): void {
        this.state.term = term;
        if (this.timer !== null) clearTimeout(this.timer);
        this.timer = null;
        const gen = ++this.gen;
        if (!isSearchTerm(term)) {
            this.state.hits = null;
            this.state.server = "idle";
            this.state.more = false;
            this.state.count = null;
            return;
        }
        this.timer = setTimeout(() => {
            this.timer = null;
            void this.run(gen, term);
        }, SEARCH_DEBOUNCE_MS);
    }

    /** The phone's hits, shown at once (none when the cache fails), then the server's first page. */
    async run(gen: number, term: string): Promise<void> {
        let hits: SearchHit[];
        try {
            hits = await this.props.search.local(term);
        } catch (e) {
            console.warn("chat thread search: cache search failed", e);
            hits = [];
        }
        if (gen !== this.gen) return;
        this.state.hits = hits;
        this.state.count = null;
        this.state.more = false;
        this.before = null;
        this.shown = 0;
        this.dropped = 0;
        await this.page(gen, term);
    }

    /**
     * Asks the server for the page below the pages read and merges its
     * hits after the shown ones (mergeHits). « More results » stays while
     * a page brings messages and fewer than the server's count were read;
     * the count shows while no page left a message out.
     */
    private async page(gen: number, term: string): Promise<void> {
        this.state.server = "loading";
        this.state.more = false;
        let r: ServerResults;
        try {
            r = await this.props.search.server(term, this.before ?? undefined);
        } catch (e) {
            if (gen !== this.gen) return;
            console.warn("chat thread search: server search failed", e);
            this.state.server = "error";
            return;
        }
        if (gen !== this.gen) return;
        if (r.offline) {
            this.state.server = "offline";
            return;
        }
        if (r.oldestId !== null) this.before = Math.min(this.before ?? Infinity, r.oldestId);
        this.shown += r.scanned;
        this.dropped += r.dropped;
        this.state.hits = mergeHits(this.state.hits ?? [], r.hits);
        this.state.server = "done";
        this.state.count = this.dropped === 0 ? r.count : null;
        this.state.more = r.scanned > 0 && r.count !== null && this.shown < r.count;
    }

    onMore(): Promise<void> {
        if (!isSearchTerm(this.state.term)) return Promise.resolve();
        return this.page(this.gen, this.state.term);
    }

    statusText(): string {
        switch (this.state.server) {
            case "loading":
                return t("chat.search_server_loading");
            case "offline":
                return t("chat.search_server_offline");
            case "error":
                return t("chat.search_server_error");
            case "done":
                return this.state.count === null
                    ? ""
                    : t(this.state.count === 1 ? "chat.search_server_count_one" : "chat.search_server_count_other", { count: this.state.count });
            default:
                return "";
        }
    }

    /** A term searched, no hit, and nothing more to wait for from the server. */
    isEmpty(): boolean {
        return this.state.hits !== null && this.state.hits.length === 0 && this.state.server !== "loading";
    }

    parts(text: string): MarkPart[] {
        return markParts(text, this.state.term);
    }

    hitKey(h: SearchHit): string {
        return h.messageId !== null ? "m" + h.messageId : "u" + h.clientUuid;
    }

    dateOf(h: SearchHit): string {
        return h.date ? formatListTime(h.date) : "";
    }

    /** A hit tapped: the thread goes to its message, then the sheet closes. */
    open(h: SearchHit): void {
        this.props.onOpen(h);
        this.close();
    }

    onShadeDown(): void {
        this.shadeDown = true;
    }

    /** A tap on the shade closes, when the press started there. */
    onShade(): void {
        if (this.shadeDown) this.close();
        this.shadeDown = false;
    }

    close(): void {
        this.entry.close();
    }
}
