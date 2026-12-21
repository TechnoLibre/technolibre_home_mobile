/**
 * The actions of a conversation's header, as Odoo 18 Discuss offers them
 * on a channel, a group or a direct chat, in Discuss's order. A
 * phone-width screen shows the two call buttons as icons and lists the
 * others in the ⋮ menu; a screen of WIDE_QUERY or more shows them all as
 * an icon bar (headerLayout). The call actions follow the call kinds the
 * account offers (chatCallKinds): without any, nothing else of the header
 * changes.
 */
import type { CallKinds } from "../../services/chat/call/callKinds";

/** The width from which the header is an icon bar, as the note screens' breakpoint. */
export const WIDE_QUERY = "(min-width: 48rem)";

export type HeaderActionId =
    | "video_call"
    | "voice_call"
    | "notifications"
    | "invite"
    | "search"
    | "attachments"
    | "pinned"
    | "call_settings"
    | "profile"
    | "info";

export interface HeaderAction {
    id: HeaderActionId;
    /** The glyph of its icon button; the label is its accessible name. */
    icon: string;
    /** The i18n key of its name. */
    label: string;
    /** Part of calls: hidden while the conversation offers no call kind it needs (headerActions). */
    call: boolean;
    /** An icon on every width (the call buttons); the others go to the ⋮ menu on a phone-width screen. */
    always: boolean;
}

/** Every action in Odoo Discuss's order; « Infos » last, the app's own conversation screen. */
export const HEADER_ACTIONS: readonly HeaderAction[] = [
    { id: "video_call", icon: "🎥", label: "chat.header_video_call", call: true, always: true },
    { id: "voice_call", icon: "📞", label: "chat.header_voice_call", call: true, always: true },
    { id: "notifications", icon: "🔔", label: "chat.header_notifications", call: false, always: false },
    { id: "invite", icon: "➕", label: "chat.header_invite", call: false, always: false },
    { id: "search", icon: "🔍", label: "chat.header_search", call: false, always: false },
    { id: "attachments", icon: "📎", label: "chat.header_attachments", call: false, always: false },
    { id: "pinned", icon: "📌", label: "chat.pinned_messages", call: false, always: false },
    { id: "call_settings", icon: "⚙️", label: "chat.header_call_settings", call: true, always: false },
    { id: "profile", icon: "👤", label: "chat.header_profile", call: false, always: false },
    { id: "info", icon: "ℹ️", label: "chat.info", call: false, always: false },
];

/** What decides the actions a conversation offers. */
export interface HeaderContext {
    /** The kinds of call the account offers (chatCallKinds). */
    callKinds: CallKinds;
    /** A call runs in this conversation that the user is not in. */
    liveCall: boolean;
    /** The conversation is on the phone (not left nor deleted). */
    found: boolean;
    /** The user is a member and the conversation is not refused by the server: its settings and invites apply. */
    member: boolean;
    /** A direct chat with a known correspondent: « Ouvrir le profil » names that person. */
    direct: boolean;
}

/**
 * The actions offered, in HEADER_ACTIONS order: the call ones only for a
 * conversation a member writes in, « Démarrer un appel vidéo » with video
 * calls, « Démarrer un appel » with voice calls, « Paramètres de l'appel »
 * with either;
 * notifications and invite for a member; search, attachments and pinned
 * while the conversation is on the phone; the profile for a direct chat;
 * « Infos » always, as the screen it opens says what is gone.
 */
export function headerActions(ctx: HeaderContext): HeaderAction[] {
    return HEADER_ACTIONS.filter((a) => {
        if (a.call) return ctx.found && ctx.member && offersCall(a.id, ctx.callKinds);
        switch (a.id) {
            case "notifications":
            case "invite":
                return ctx.found && ctx.member;
            case "search":
            case "attachments":
            case "pinned":
                return ctx.found;
            case "profile":
                return ctx.found && ctx.direct;
            default:
                return true;
        }
    });
}

/** Whether the call kinds offer a call action. */
function offersCall(id: HeaderActionId, kinds: CallKinds): boolean {
    switch (id) {
        case "video_call":
            return kinds.video;
        case "voice_call":
            return kinds.voice;
        default:
            return kinds.voice || kinds.video;
    }
}

/**
 * Where each action shows: on a wide screen every action is an icon of
 * the bar and the ⋮ menu lists none of them; on a phone-width screen the
 * two call buttons are icons and the others, « Paramètres de l'appel »
 * included, are the menu's items, in order.
 */
export function headerLayout(actions: HeaderAction[], wide: boolean): { bar: HeaderAction[]; menu: HeaderAction[] } {
    if (wide) return { bar: actions, menu: [] };
    return { bar: actions.filter((a) => a.always), menu: actions.filter((a) => !a.always) };
}
