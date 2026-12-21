import { onMounted, onWillUnmount, useRef, useState, xml } from "@odoo/owl";

import { EnhancedComponent } from "../../js/enhancedComponent";
import { openRecordInApp } from "../../utils/openRecordInApp";
import type { ChatProfiles } from "../../services/chat/chatProfile";
import type { ChatSource } from "../../services/chat/chatSources";
import { t } from "../../i18n";
import { avatarHue } from "../../services/chat/chatAvatars";
import { mailHref, telHref, type ProfileRead, type ProfileView } from "../../services/chat/chatProfile";
import { BackEntry } from "./chatBackEntry";
import { SheetFocus } from "./chatSheetFocus";
import { initialsOf } from "./chat_list_component";

/** The person a profile card is open for, as its host knows them: the name shows until the phone's is read. */
export interface ProfilePerson {
    configId: string;
    partnerId: number;
    name: string;
    /** The account's own user: neither « Écrire un message » nor « Appeler ». */
    self: boolean;
}

/** What a profile card reads, bound to its person by the host (profileSheet). */
export interface ProfileSheet {
    cached: () => Promise<ProfileView | null>;
    /** The server's read; null without a source to ask (the card shows the phone's alone, as offline). */
    read: () => Promise<ProfileRead> | null;
    avatar: () => Promise<string | null>;
}

/** The sheet of a person over ChatService.profiles: the server is asked only with a source. */
export function profileSheetOf(profiles: ChatProfiles, source: ChatSource | null, person: ProfilePerson): ProfileSheet {
    return {
        cached: () => profiles.cached(person.configId, person.partnerId),
        read: () => (source ? profiles.read(source, person.partnerId) : null),
        avatar: () => profiles.avatarUrl(person.configId, source, person.partnerId),
    };
}

/**
 * « Ouvrir dans Odoo » of a card: the person's contact form in the web
 * view (openRecordInApp, its http policy and login kept), as Odoo opens
 * the person's profile. Nothing opens without a source.
 */
export async function openProfileInOdoo(source: ChatSource | null, person: ProfilePerson): Promise<void> {
    if (!source) return;
    await openRecordInApp({
        label: person.name || source.label,
        appUrl: source.app.url,
        username: source.app.username,
        password: source.app.password,
        model: "res.partner",
        resId: person.partnerId,
    });
}

/** One contact line of the card: its label key, the value shown, and its link (null: text only). */
interface ContactLine {
    kind: "email" | "phone" | "mobile";
    label: string;
    value: string;
    href: string | null;
}

interface ProfileState {
    name: string;
    job: string;
    presence: "online" | "away" | "offline" | null;
    avatar: string | null;
    lines: ContactLine[];
    /** The server answered and gave no contact detail the user may read. */
    none: boolean;
    /** The server was out of reach: "stale" when the phone has an older read, "unread" when it has none. */
    offline: "" | "stale" | "unread";
    error: string;
}

/**
 * Odoo's im_status as the card shows it: online, away (Odoo's leave_*
 * included), else offline; null when unknown or for a contact without a
 * user (im_partner), who has no presence.
 */
export function presenceOf(imStatus: string | null): "online" | "away" | "offline" | null {
    if (!imStatus || imStatus === "im_partner") return null;
    if (imStatus === "online" || imStatus === "leave_online") return "online";
    if (imStatus === "away" || imStatus === "leave_away") return "away";
    return "offline";
}

/**
 * « Ouvrir le profil »: a person's card, a sheet over the screen (over the
 * whole window with `fixed`). It shows the phone's copy at once (name,
 * presence, avatar, and the contact details of the last read), then the
 * server's read: email, phone and mobile as links (mailto:, tel:), the
 * job title. Offline it says the details are the phone's, or that none
 * was read yet. Its buttons: « Écrire un message » and « Appeler » (the
 * latter only with `calls`), neither on the user's own card, and « Ouvrir
 * dans Odoo »; each calls its host. Closing goes over its own history
 * entry (BackEntry), so Android's back closes it; onClose comes with the
 * popstate. The focus moves to the sheet and comes back on close.
 */
export class ChatProfileComponent extends EnhancedComponent {
    static props = {
        person: Object, sheet: Object, calls: Boolean, fixed: { type: Boolean, optional: true },
        onWrite: Function, onCall: Function, onOdoo: Function, onClose: Function,
    };

    static template = xml`
    <div class="chat-sheet" t-att-class="{'chat-sheet--fixed': props.fixed}" t-on-pointerdown.self="onShadeDown" t-on-click.self="onShade">
      <div class="chat-sheet__panel chat-profile" role="dialog" aria-modal="true" tabindex="-1" t-ref="panel"
           t-att-aria-label="t('chat.profile_title', {name: state.name})">
        <div class="chat-profile__head">
          <span class="chat-profile__avatar" aria-hidden="true" t-att-style="'background-color: hsl(' + hue() + ', 40%, 42%)'">
            <img t-if="state.avatar" class="chat-profile__img" t-att-src="state.avatar" alt="" decoding="async"
                 width="64" height="64" t-on-error="onAvatarError"/>
            <t t-else="" t-esc="initials()"/>
          </span>
          <div class="chat-profile__who">
            <h3 class="chat-profile__name">
              <t t-esc="state.name"/>
              <span t-if="props.person.self" class="chat-profile__you" t-esc="' ' + t('chat.info_you')"/>
            </h3>
            <p t-if="state.job" class="chat-profile__job" t-esc="state.job"/>
            <p t-if="state.presence" class="chat-profile__presence">
              <span class="chat-profile__dot" t-att-class="'chat-profile__dot--' + state.presence" aria-hidden="true"/>
              <t t-esc="t('chat.presence_' + state.presence)"/>
            </p>
          </div>
        </div>
        <p t-if="state.offline" class="chat-profile__offline" role="status"
           t-esc="state.offline === 'stale' ? t('chat.profile_offline') : t('chat.profile_offline_unread')"/>
        <p t-if="state.error" class="chat-profile__error" role="alert" t-esc="state.error"/>
        <dl t-if="state.lines.length" class="chat-profile__lines">
          <t t-foreach="state.lines" t-as="line" t-key="line.kind">
            <dt class="chat-profile__label" t-esc="t(line.label)"/>
            <dd class="chat-profile__value" t-att-class="'chat-profile__value--' + line.kind">
              <a t-if="line.href" class="chat-profile__link" t-att-href="line.href" t-esc="line.value"/>
              <t t-else="" t-esc="line.value"/>
            </dd>
          </t>
        </dl>
        <p t-if="state.none" class="chat-profile__none" t-esc="t('chat.profile_none')"/>
        <div class="chat-profile__actions">
          <button t-if="!props.person.self" type="button" class="chat-profile__btn chat-profile__write"
                  t-on-click="() => this.props.onWrite()" t-esc="t('chat.profile_write')"/>
          <button t-if="props.calls and !props.person.self" type="button" class="chat-profile__btn chat-profile__call"
                  t-on-click="() => this.props.onCall()" t-esc="t('chat.profile_call')"/>
          <button type="button" class="chat-profile__btn chat-profile__odoo"
                  t-on-click="() => this.props.onOdoo()" t-esc="t('chat.profile_odoo')"/>
        </div>
        <button type="button" class="chat-menu__item chat-menu__close" t-on-click="() => this.close()" t-esc="t('chat.menu_close')"/>
      </div>
    </div>`;

    declare state: ProfileState;
    private panel = useRef("panel");
    private entry!: BackEntry;
    private focus = new SheetFocus();
    private destroyed = false;
    /** The press on the shade started there (not the tap that opened the card). */
    shadeDown = false;
    private _onKey = (ev: KeyboardEvent) => {
        if (ev.key === "Escape") this.close();
    };

    setup() {
        this.state = useState<ProfileState>({
            name: this.props.person.name,
            job: "",
            presence: null,
            avatar: null,
            lines: [],
            none: false,
            offline: "",
            error: "",
        });
        this.entry = new BackEntry("chatProfile", () => this.props.onClose());
        onMounted(() => {
            this.entry.open();
            document.addEventListener("keydown", this._onKey);
            this.focus.take(this.panel.el);
            void this.load();
        });
        onWillUnmount(() => {
            this.destroyed = true;
            document.removeEventListener("keydown", this._onKey);
            this.entry.dispose();
            this.focus.give(this.panel.el);
        });
    }

    /** The phone's copy, then the server's read; the avatar beside them. A failed read keeps the phone's and says so. */
    async load(): Promise<void> {
        const sheet = this.props.sheet as ProfileSheet;
        void sheet.avatar().then((url) => {
            if (!this.destroyed && url) this.state.avatar = url;
        }).catch((e: unknown) => console.warn("chat profile: no avatar", e));
        let cached: ProfileView | null = null;
        try {
            cached = await sheet.cached();
            if (this.destroyed) return;
            this.show(cached);
            const asked = sheet.read();
            const read: ProfileRead = asked ? await asked : { profile: cached, offline: true };
            if (this.destroyed) return;
            this.show(read.profile);
            const details = read.profile?.details ?? null;
            this.state.offline = read.offline ? (details ? "stale" : "unread") : "";
            this.state.none = !read.offline && this.state.lines.length === 0;
        } catch (e) {
            console.warn("chat profile: read failed", e);
            if (!this.destroyed) this.state.error = t("chat.action_error");
        }
    }

    /** Shows a person: the name when it has one, the presence, the job title and the contact lines of its details. */
    private show(p: ProfileView | null): void {
        if (!p) return;
        const s = this.state;
        if (p.name) s.name = p.name;
        s.presence = presenceOf(p.imStatus);
        const d = p.details;
        s.job = d?.job ?? "";
        const lines: ContactLine[] = [];
        if (d?.email) lines.push({ kind: "email", label: "chat.profile_email", value: d.email, href: mailHref(d.email) });
        if (d?.phone) lines.push({ kind: "phone", label: "chat.profile_phone", value: d.phone, href: telHref(d.phone) });
        if (d?.mobile) lines.push({ kind: "mobile", label: "chat.profile_mobile", value: d.mobile, href: telHref(d.mobile) });
        s.lines = lines;
    }

    hue(): number {
        return avatarHue(this.props.person.partnerId);
    }

    initials(): string {
        return initialsOf(this.state.name);
    }

    /** The avatar's file did not display: the initials show instead. */
    onAvatarError(): void {
        this.state.avatar = null;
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
