package ca.erplibre.home.chatpush;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationChannelGroup;
import android.app.NotificationManager;
import android.content.Context;
import android.os.Build;
import android.provider.Settings;
import android.service.notification.StatusBarNotification;
import androidx.core.app.NotificationCompat;
import androidx.core.app.Person;
import androidx.core.app.RemoteInput;
import java.util.EnumSet;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Consumer;

/**
 * Draws what PushEngine decides, through the NotificationManager. Every
 * notification is posted under its model tag and the one id ID, so the
 * tags of this class are told apart from the app's other notifications.
 *
 * Channels are per server: "chat.&lt;h&gt;" (high importance) and
 * "inbox.&lt;h&gt;" (default) inside group "server.&lt;h&gt;" named by the
 * account label, plus the shared low-importance "status". syncChannels
 * aligns them with the mirrored accounts; deleting a server's group
 * deletes its channels and their notifications.
 *
 * The Notifier methods run with the engine's monitor held: they only talk
 * to Android and read the mirrored strings, never call the engine. The
 * methods that read a drawn notification back and post it again hold this
 * object's monitor and start from the copy this object last posted under
 * the tag (LastPosted), not from Android's read-back, which can miss a
 * post still being applied. After a process death the read-back is all
 * there is: a post applied late then can still be missed once.
 *
 * A chat notification offers its actions (« Répondre », « Marquer lu »,
 * « Muet 1 h », « 👍 ») as buttons whose broadcasts ChatActionIntent builds;
 * they ask for an unlocked device except on an « always » server. Mark
 * read and 👍 target the newest stacked message that has an id: the
 * user's own reply on top has none. Every re-post keeps the when of the
 * send time it was drawn with: inbox_done compares it.
 *
 * A chat or inbox notification records the server's lock-screen choice it
 * was last posted under (EXTRA_LOCK) and whether it was drawn generic
 * (EXTRA_GENERIC). A re-post decides its visibility from the server's
 * choice now (NotificationModel.repostVisibility), and relock applies a
 * changed choice to every notification of the server already drawn.
 */
final class ChatNotifier implements PushEngine.Notifier {

    static final int ID = 0x43485054;

    /**
     * What a notifier last posted under each tag, and when. NotificationManager applies a post
     * asynchronously, so a read-back right after it may still return the copy before it, or none. pick
     * prefers the copy posted here while Android shows the tag, and for APPLY_MS after the post while it
     * does not show it yet; a tag gone from Android past that was dismissed, and is forgotten. Process
     * memory only: after a death, the read-back is Android's alone.
     */
    static final class LastPosted<T> {
        static final long APPLY_MS = 2_000L;

        private final Map<String, T> values = new HashMap<>();
        private final Map<String, Long> times = new HashMap<>();

        synchronized void put(String tag, T value, long at) {
            values.put(tag, value);
            times.put(tag, at);
        }

        synchronized void remove(String tag) {
            values.remove(tag);
            times.remove(tag);
        }

        synchronized Set<String> tags() {
            return new HashSet<>(values.keySet());
        }

        /** The copy to start a re-post from: drawn is what Android shows under tag (null: nothing). */
        synchronized T pick(String tag, T drawn, long now) {
            T mine = values.get(tag);
            if (mine == null) return drawn;
            if (drawn != null || now - times.get(tag) <= APPLY_MS) return mine;
            remove(tag);
            return null;
        }
    }

    /** long[]: the message ids of a chat notification's stack, in order, 0 for a message without id. */
    static final String EXTRA_MESSAGE_IDS = "erplibre.message_ids";

    /** String[]: the ActionKind names a chat notification offers, so a re-post offers them again. */
    static final String EXTRA_ACTIONS = "erplibre.actions";

    /** String: the LockScreenMode key a chat or inbox notification was last posted under. */
    static final String EXTRA_LOCK = "erplibre.lock_screen";

    /** boolean: a chat or inbox notification drawn under NEVER, without its message; kept by every re-post. */
    static final String EXTRA_GENERIC = "erplibre.generic";

    private final Context context;
    private final NotificationManager manager;
    private final PushSettingsStore settings;
    private final LastPosted<Notification> posted = new LastPosted<>();
    private volatile Consumer<HealthSnapshot> statusSink;

    ChatNotifier(Context context, PushSettingsStore settings) {
        this.context = context.getApplicationContext();
        this.manager = this.context.getSystemService(NotificationManager.class);
        this.settings = settings;
    }

    /**
     * Creates or renames the channels of every account and the status
     * channel, and deletes the groups and channels of servers no longer
     * mirrored. Importance is fixed at creation: Android keeps what the user
     * set afterwards.
     */
    void syncChannels(List<AccountView> accounts, PushStrings s) {
        if (manager == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        Set<String> groups = new HashSet<>();
        Set<String> channels = new HashSet<>();
        for (AccountView a : accounts) {
            String group = NotificationModel.groupId(a.configId);
            groups.add(group);
            manager.createNotificationChannelGroup(new NotificationChannelGroup(group,
                    a.label.isEmpty() ? a.configId : a.label));
            channels.add(createChannel(NotificationModel.chatChannelId(a.configId), s.get("channel_chat"),
                    NotificationManager.IMPORTANCE_HIGH, group));
            channels.add(createChannel(NotificationModel.inboxChannelId(a.configId), s.get("channel_inbox"),
                    NotificationManager.IMPORTANCE_DEFAULT, group));
        }
        createChannel(NotificationModel.STATUS_CHANNEL, s.get("channel_status"), NotificationManager.IMPORTANCE_LOW,
                null);
        for (NotificationChannel c : manager.getNotificationChannels()) {
            String id = c.getId();
            if ((id.startsWith("chat.") || id.startsWith("inbox.")) && !channels.contains(id)) {
                manager.deleteNotificationChannel(id);
            }
        }
        for (NotificationChannelGroup g : manager.getNotificationChannelGroups()) {
            if (g.getId().startsWith("server.") && !groups.contains(g.getId())) {
                manager.deleteNotificationChannelGroup(g.getId());
            }
        }
    }

    private String createChannel(String id, String name, int importance, String group) {
        NotificationChannel c = new NotificationChannel(id, name, importance);
        if (group != null) c.setGroup(group);
        manager.createNotificationChannel(c);
        return id;
    }

    /**
     * Posts n under its tag. A conversation is drawn as MessagingStyle: the
     * style of the notification of the same tag still shown is taken back
     * and the new message appended, so the stack survives a process death;
     * a replay of the last message is not appended twice. A silent n
     * updates without sound, vibration or heads-up.
     *
     * A chat notification, drawn as a conversation or not (« Jamais
     * affiché »), keeps its stack's message ids under EXTRA_MESSAGE_IDS
     * (stack order, 0 for a message without id), the previous array
     * extended. The array is the only record of the ids: Android does not
     * keep a MessagingStyle message's extras. A private notification always
     * carries its public version, so a re-post can choose between PRIVATE
     * and SECRET again.
     */
    @Override
    public synchronized void show(NotificationModel.Shown n) {
        if (manager == null) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && manager.getNotificationChannel(n.channelId) == null) {
            syncChannels(settings.accounts(), settings.strings());
        }
        long when = n.at > 0 ? n.at : System.currentTimeMillis();
        NotificationCompat.Builder b = new NotificationCompat.Builder(context, n.channelId)
                .setSmallIcon(android.R.drawable.stat_notify_chat)
                .setContentIntent(ChatPushOpen.intent(context, n.openUrl))
                .setAutoCancel(true)
                .setShowWhen(true)
                .setWhen(when);
        if (n.groupId != null) b.setGroup(n.groupId);
        boolean chat = n.tag.startsWith("chat:");
        Notification prev = chat || n.messaging ? drawn(n.tag) : null;
        long[] prevIds = prev == null ? null : prev.extras.getLongArray(EXTRA_MESSAGE_IDS);
        long[] ids;
        if (n.messaging) {
            NotificationCompat.MessagingStyle style = prev == null ? null
                    : NotificationCompat.MessagingStyle.extractMessagingStyleFromNotification(prev);
            if (style == null) {
                style = new NotificationCompat.MessagingStyle(
                        new Person.Builder().setName(settings.strings().get("you")).build());
            }
            style.setConversationTitle(n.conversationTitle);
            style.setGroupConversation(!n.conversationTitle.equals(n.author));
            ids = aligned(prevIds, style.getMessages().size());
            if (repeatsLast(style, n)) {
                // drawn again as it was, without alerting a second time
                b.setOnlyAlertOnce(true);
            } else {
                Person author = new Person.Builder().setName(authorOf(n)).build();
                style.addMessage(new NotificationCompat.MessagingStyle.Message(n.text, when, author));
                ids = extended(ids, n.messageId);
            }
            b.setStyle(style).setCategory(NotificationCompat.CATEGORY_MESSAGE);
        } else {
            b.setContentTitle(n.conversationTitle);
            if (!n.text.isEmpty()) b.setContentText(n.text);
            boolean replay = n.messageId > 0 && prevIds != null && prevIds.length > 0
                    && prevIds[prevIds.length - 1] == n.messageId;
            ids = replay ? prevIds : extended(prevIds, n.messageId);
        }
        if (chat) {
            b.getExtras().putLongArray(EXTRA_MESSAGE_IDS, ids);
            setActions(b, n.tag, ids, when, n.actions);
        }
        if (n.lockScreen != null) {
            b.getExtras().putString(EXTRA_LOCK, n.lockScreen.key);
            b.getExtras().putBoolean(EXTRA_GENERIC, n.lockScreen == LockScreenMode.NEVER);
        }
        if (n.privateVisibility) {
            b.setPublicVersion(new NotificationCompat.Builder(context, n.channelId)
                    .setSmallIcon(android.R.drawable.stat_notify_chat)
                    .setContentTitle(n.publicTitle)
                    .build());
        }
        switch (NotificationModel.visibility(n, redaction())) {
            case PRIVATE:
                b.setVisibility(NotificationCompat.VISIBILITY_PRIVATE);
                break;
            case SECRET:
                b.setVisibility(NotificationCompat.VISIBILITY_SECRET);
                break;
            default:
                b.setVisibility(NotificationCompat.VISIBILITY_PUBLIC);
                break;
        }
        if (NotificationModel.STATUS_CHANNEL.equals(n.channelId)) {
            b.setPriority(NotificationCompat.PRIORITY_LOW);
        } else if (n.channelId.startsWith("chat.")) {
            b.setPriority(NotificationCompat.PRIORITY_HIGH);
        }
        if (n.silent) b.setOnlyAlertOnce(true).setSilent(true);
        post(n.tag, b.build());
    }

    /**
     * Trims the conversation tagged tag after a « read » push: the messages
     * whose id is above lastMessageId stay, the others (those without id
     * included) go. None left cancels the notification; an unchanged stack
     * is left alone; else it is re-posted silently from itself, its text
     * unchanged otherwise (a « Jamais affiché » one stays generic), its
     * lock-screen visibility decided again.
     */
    @Override
    public synchronized void trimRead(String tag, long lastMessageId) {
        if (manager == null) return;
        Notification old = drawn(tag);
        if (old == null) return;
        long[] ids = old.extras.getLongArray(EXTRA_MESSAGE_IDS);
        NotificationCompat.MessagingStyle style =
                NotificationCompat.MessagingStyle.extractMessagingStyleFromNotification(old);
        // a conversation's ids follow its drawn messages; a « Jamais affiché » one has only the array
        long[] stack = style != null ? aligned(ids, style.getMessages().size()) : ids == null ? new long[0] : ids;
        long[] kept = keptIds(stack, lastMessageId);
        if (kept.length == 0) {
            cancel(tag);
            return;
        }
        if (kept.length == stack.length) return;
        NotificationCompat.MessagingStyle trimmed = null;
        if (style != null) {
            List<NotificationCompat.MessagingStyle.Message> messages = style.getMessages();
            trimmed = new NotificationCompat.MessagingStyle(style.getUser());
            trimmed.setConversationTitle(style.getConversationTitle());
            trimmed.setGroupConversation(style.isGroupConversation());
            for (int i = 0; i < messages.size(); i++) {
                if (NotificationModel.keptAfterRead(stack[i], lastMessageId)) trimmed.addMessage(messages.get(i));
            }
        }
        repost(tag, old, trimmed, kept, offered(old, kept));
    }

    /**
     * After « Répondre »: the reply appended to the conversation tagged tag
     * as the user's own message (no id, so the next read push trims it),
     * silently, the actions kept. A « Jamais affiché » notification, or one
     * of a server now « never », is re-posted silently unchanged: the text
     * never shows there. A blank text re-posts unchanged too. Nothing when
     * the tag is not drawn.
     */
    synchronized void appendOwnReply(String tag, String text) {
        if (manager == null) return;
        Notification old = drawn(tag);
        if (old == null) return;
        long[] ids = old.extras.getLongArray(EXTRA_MESSAGE_IDS);
        NotificationCompat.MessagingStyle style =
                NotificationCompat.MessagingStyle.extractMessagingStyleFromNotification(old);
        AccountView a = settings.account(configOf(tag));
        boolean hidden = a != null && a.lockScreen == LockScreenMode.NEVER;
        if (style == null || hidden || text == null || text.trim().isEmpty()) {
            long[] same = ids == null ? new long[0] : ids;
            repost(tag, old, null, same, offered(old, same));
            return;
        }
        long[] stack = extended(aligned(ids, style.getMessages().size()), 0);
        style.addMessage(new NotificationCompat.MessagingStyle.Message(text, System.currentTimeMillis(),
                (Person) null));
        long[] kept = aligned(stack, style.getMessages().size());
        repost(tag, old, style, kept, offered(old, kept));
    }

    /**
     * The conversation tagged tag re-posted silently as it is: a reply
     * field waiting on its broadcast stops waiting. Nothing when not drawn.
     */
    synchronized void refresh(String tag) {
        if (manager == null) return;
        Notification old = drawn(tag);
        if (old == null) return;
        long[] ids = old.extras.getLongArray(EXTRA_MESSAGE_IDS);
        long[] same = ids == null ? new long[0] : ids;
        repost(tag, old, null, same, offered(old, same));
    }

    /** NotificationModel.unsent for the account; nothing for an account no longer mirrored. */
    synchronized void unsent(String configId) {
        if (manager == null) return;
        AccountView a = settings.account(configId);
        if (a != null) show(NotificationModel.unsent(a, settings.strings()));
    }

    /** After « 👍 »: the conversation tagged tag re-posted silently without « 👍 », « Muet 1 h » in its place. */
    synchronized void withoutReact(String tag) {
        if (manager == null) return;
        Notification old = drawn(tag);
        if (old == null) return;
        long[] ids = old.extras.getLongArray(EXTRA_MESSAGE_IDS);
        EnumSet<ActionKind> kinds = offered(old, ids);
        kinds.remove(ActionKind.REACT);
        repost(tag, old, null, ids == null ? new long[0] : ids, kinds);
    }

    /**
     * The server's handoff notification, tag "handoff:&lt;configId&gt;" on
     * its chat channel: « Ouvrez l'app pour terminer une action — server »
     * (or n actions), no message content, public, alerting only when first
     * drawn, opening the conversation list. A count of 0 cancels it.
     */
    synchronized void handoff(String configId, int count) {
        handoff(configId, count, true);
    }

    /**
     * handoff(configId, count), silent even when not drawn unless alert:
     * a prompt lost to a death or swiped away comes back without a sound.
     */
    synchronized void handoff(String configId, int count, boolean alert) {
        if (manager == null) return;
        String tag = NotificationModel.handoffTag(configId);
        if (count <= 0) {
            cancel(tag);
            return;
        }
        AccountView a = settings.account(configId);
        if (a == null) return;
        NotificationModel.Shown n = NotificationModel.handoff(a, count, settings.strings());
        n.silent = !alert || drawn(tag) != null;
        show(n);
    }

    /**
     * Applies the lock-screen choice of the server configId now to its chat
     * and inbox notifications drawn or just posted, as
     * NotificationModel.relock decides: re-posted silently with the
     * visibility and buttons of that choice, or cancelled. Nothing for a
     * server no longer mirrored: the engine cancels its notifications.
     */
    synchronized void relock(String configId) {
        if (manager == null) return;
        AccountView a = settings.account(configId);
        if (a == null) return;
        Set<String> tags = shownTags();
        tags.addAll(posted.tags());
        Map<String, Notification> olds = new HashMap<>();
        Map<String, NotificationModel.Drawn> drawn = new HashMap<>();
        for (String tag : tags) {
            if (!NotificationModel.isContentOf(tag, configId)) continue;
            Notification old = drawn(tag);
            if (old == null) continue;
            olds.put(tag, old);
            String key = old.extras.getString(EXTRA_LOCK);
            drawn.put(tag, new NotificationModel.Drawn(key == null ? null : LockScreenMode.fromKey(key),
                    old.extras.getBoolean(EXTRA_GENERIC, false), visibilityOf(old)));
        }
        NotificationModel.Relock plan = NotificationModel.relock(configId, a.lockScreen, redaction(), drawn);
        for (String tag : plan.cancel) cancel(tag);
        for (String tag : plan.repost.keySet()) {
            Notification old = olds.get(tag);
            long[] ids = old.extras.getLongArray(EXTRA_MESSAGE_IDS);
            long[] same = ids == null ? new long[0] : ids;
            repost(tag, old, null, same, offered(old, same));
        }
    }

    private static NotificationModel.Visibility visibilityOf(Notification n) {
        if (n.visibility == Notification.VISIBILITY_PUBLIC) return NotificationModel.Visibility.PUBLIC;
        if (n.visibility == Notification.VISIBILITY_SECRET) return NotificationModel.Visibility.SECRET;
        return NotificationModel.Visibility.PRIVATE;
    }

    /**
     * Posts old again under tag, silently: style when given (else old's), ids
     * as its message ids, the actions of kinds rebuilt for the newest id, its
     * when kept. Its lock-screen visibility comes from its server's choice
     * now and the redaction read now (NotificationModel.repostVisibility),
     * whatever old was drawn with; a private one gets the server's public
     * line. One showing its message on a server now « Jamais affiché » is
     * cancelled instead.
     */
    private void repost(String tag, Notification old, NotificationCompat.Style style, long[] ids,
            EnumSet<ActionKind> kinds) {
        AccountView a = settings.account(accountOf(tag));
        LockScreenMode now = a == null ? null : a.lockScreen;
        boolean generic = old.extras.getBoolean(EXTRA_GENERIC, false);
        NotificationModel.Visibility v = NotificationModel.repostVisibility(now, generic, redaction());
        if (v == null) {
            cancel(tag);
            return;
        }
        NotificationCompat.Builder b = new NotificationCompat.Builder(context, old);
        if (style != null) b.setStyle(style);
        b.setWhen(old.when).setShowWhen(true);
        b.getExtras().putLongArray(EXTRA_MESSAGE_IDS, ids);
        b.getExtras().putBoolean(EXTRA_GENERIC, generic);
        if (now != null) b.getExtras().putString(EXTRA_LOCK, now.key);
        setActions(b, tag, ids, old.when, kinds);
        switch (v) {
            case PRIVATE:
                b.setVisibility(NotificationCompat.VISIBILITY_PRIVATE);
                break;
            case SECRET:
                b.setVisibility(NotificationCompat.VISIBILITY_SECRET);
                break;
            default:
                b.setVisibility(NotificationCompat.VISIBILITY_PUBLIC);
                break;
        }
        if (v != NotificationModel.Visibility.PUBLIC && a != null) {
            b.setPublicVersion(new NotificationCompat.Builder(context, NotificationCompat.getChannelId(old))
                    .setSmallIcon(android.R.drawable.stat_notify_chat)
                    .setContentTitle(NotificationModel.hiddenTitle(a, settings.strings()))
                    .build());
        }
        b.setOnlyAlertOnce(true).setSilent(true);
        post(tag, b.build());
    }

    /** Posts n under tag and keeps it as the tag's last post (LastPosted). */
    private void post(String tag, Notification n) {
        manager.notify(tag, ID, n);
        posted.put(tag, n, System.currentTimeMillis());
    }

    /**
     * The buttons a re-post draws from the kinds the notification offered:
     * none when it offered none, else NotificationModel.chatActions for the
     * newest stacked id, « 👍 » kept only while kinds still holds it (a
     * reaction sent drops it, and « Muet 1 h » takes its place).
     */
    static EnumSet<ActionKind> offerFor(EnumSet<ActionKind> kinds, long newestMessageId) {
        if (kinds == null || kinds.isEmpty()) return EnumSet.noneOf(ActionKind.class);
        return NotificationModel.chatActions(newestMessageId, kinds.contains(ActionKind.REACT));
    }

    /**
     * The actions old offers (EXTRA_ACTIONS); a chat notification drawn
     * without that extra offers every kind, which offerFor narrows to three.
     */
    private static EnumSet<ActionKind> offered(Notification old, long[] ids) {
        EnumSet<ActionKind> out = EnumSet.noneOf(ActionKind.class);
        String[] names = old.extras.getStringArray(EXTRA_ACTIONS);
        if (names == null) {
            out.add(ActionKind.REPLY);
            out.add(ActionKind.READ);
            out.add(ActionKind.MUTE);
            out.add(ActionKind.REACT);
            return out;
        }
        for (String name : names) {
            try {
                out.add(ActionKind.valueOf(name));
            } catch (IllegalArgumentException e) {
                // a kind of another version: not offered
            }
        }
        return out;
    }

    /**
     * Replaces b's actions by those offerFor draws from kinds on the
     * conversation tagged tag ("chat:&lt;configId&gt;:&lt;channelId&gt;"),
     * the newest non-zero entry of ids naming the message (no 👍 when none) and
     * when (epoch ms) bounding mark read. Records the kinds offered under
     * EXTRA_ACTIONS.
     */
    private void setActions(NotificationCompat.Builder b, String tag, long[] ids, long when,
            EnumSet<ActionKind> kinds) {
        b.clearActions();
        NotificationModel.Shown target = targetOf(tag, ids, when);
        EnumSet<ActionKind> offer = target == null ? EnumSet.noneOf(ActionKind.class) : offerFor(kinds, target.messageId);
        String[] names = new String[offer.size()];
        int i = 0;
        for (ActionKind k : offer) names[i++] = k.name();
        b.getExtras().putStringArray(EXTRA_ACTIONS, names);
        if (offer.isEmpty()) return;
        AccountView a = settings.account(target.configId);
        boolean unlock = a == null || a.lockScreen != LockScreenMode.ALWAYS;
        PushStrings s = settings.strings();
        for (ActionKind k : offer) {
            NotificationCompat.Action.Builder ab = new NotificationCompat.Action.Builder(iconOf(k), labelOf(k, s),
                    ChatActionIntent.pending(context, target, k))
                    .setShowsUserInterface(false)
                    .setAuthenticationRequired(unlock);
            switch (k) {
                case REPLY:
                    ab.addRemoteInput(new RemoteInput.Builder(ChatActionIntent.KEY_REPLY)
                                    .setLabel(s.get("action_reply_hint")).build())
                            .setAllowGeneratedReplies(false)
                            .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_REPLY);
                    break;
                case READ:
                    ab.setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_MARK_AS_READ);
                    break;
                case MUTE:
                    ab.setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_MUTE);
                    break;
                default:
                    ab.setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_THUMBS_UP);
                    break;
            }
            b.addAction(ab.build());
        }
    }

    /**
     * The action target of the conversation tagged tag: its account and
     * channel from the tag, the newest non-zero entry of ids as message (0
     * when none: the user's own reply has no id), when as the send time;
     * null for a tag that is not a conversation's.
     */
    static NotificationModel.Shown targetOf(String tag, long[] ids, long when) {
        String config = configOf(tag);
        if (config == null) return null;
        long channel;
        try {
            channel = Long.parseLong(tag.substring(tag.lastIndexOf(':') + 1));
        } catch (NumberFormatException e) {
            return null;
        }
        NotificationModel.Shown t = new NotificationModel.Shown();
        t.tag = tag;
        t.configId = config;
        t.discussChannelId = channel;
        t.messageId = 0;
        for (int i = ids == null ? -1 : ids.length - 1; i >= 0; i--) {
            if (ids[i] > 0) {
                t.messageId = ids[i];
                break;
            }
        }
        t.at = when;
        return t;
    }

    /**
     * The configId of a chat tag (configOf) or of an
     * "inbox:&lt;configId&gt;:&lt;model&gt;:&lt;resId&gt;" tag, or null.
     */
    static String accountOf(String tag) {
        if (tag == null) return null;
        if (tag.startsWith("chat:")) return configOf(tag);
        if (!tag.startsWith("inbox:")) return null;
        int last = tag.lastIndexOf(':');
        int model = last < 0 ? -1 : tag.lastIndexOf(':', last - 1);
        return model <= 6 ? null : tag.substring(6, model);
    }

    /** The configId of a "chat:&lt;configId&gt;:&lt;channelId&gt;" tag, or null. */
    static String configOf(String tag) {
        if (tag == null || !tag.startsWith("chat:")) return null;
        int last = tag.lastIndexOf(':');
        return last <= 5 ? null : tag.substring(5, last);
    }

    private static int iconOf(ActionKind k) {
        switch (k) {
            case REPLY:
                return android.R.drawable.ic_menu_send;
            case READ:
                return android.R.drawable.ic_menu_view;
            case MUTE:
                return android.R.drawable.ic_lock_silent_mode;
            default:
                return android.R.drawable.star_on;
        }
    }

    private static String labelOf(ActionKind k, PushStrings s) {
        switch (k) {
            case REPLY:
                return s.get("action_reply");
            case READ:
                return s.get("action_mark_read");
            case MUTE:
                return s.get("action_mute");
            default:
                return s.get("action_react");
        }
    }

    /** Most messages a stack keeps, as MessagingStyle does: its ids array stays aligned on them. */
    static final int MAX_STACK = NotificationCompat.MessagingStyle.MAXIMUM_RETAINED_MESSAGES;

    /**
     * The ids of the last count messages of a stack from its ids array: the
     * array's last count entries, 0 for each message drawn without one.
     */
    static long[] aligned(long[] ids, int count) {
        long[] out = new long[count];
        int have = ids == null ? 0 : ids.length;
        for (int i = 0; i < count; i++) {
            int j = have - count + i;
            out[i] = j >= 0 ? ids[j] : 0;
        }
        return out;
    }

    /** ids with id appended, its oldest entries dropped beyond MAX_STACK. */
    static long[] extended(long[] ids, long id) {
        int have = ids == null ? 0 : ids.length;
        int keep = Math.min(have, MAX_STACK - 1);
        long[] out = new long[keep + 1];
        if (keep > 0) System.arraycopy(ids, have - keep, out, 0, keep);
        out[keep] = id;
        return out;
    }

    /** The entries of ids that stay after a « read » push up to lastMessageId, in order. */
    static long[] keptIds(long[] ids, long lastMessageId) {
        int n = 0;
        long[] out = new long[ids.length];
        for (long id : ids) {
            if (NotificationModel.keptAfterRead(id, lastMessageId)) out[n++] = id;
        }
        return java.util.Arrays.copyOf(out, n);
    }

    /**
     * The lock-screen redaction of the user's settings, read at each post
     * (the user may change it at any time); a setting that cannot be read
     * counts as unknown.
     */
    private NotificationModel.Redaction redaction() {
        return NotificationModel.redactionOf(secureInt("lock_screen_show_notifications"),
                secureInt("lock_screen_allow_private_notifications"));
    }

    private Integer secureInt(String name) {
        try {
            return Settings.Secure.getInt(context.getContentResolver(), name);
        } catch (Settings.SettingNotFoundException | RuntimeException e) {
            return null;
        }
    }

    private static boolean repeatsLast(NotificationCompat.MessagingStyle style, NotificationModel.Shown n) {
        List<NotificationCompat.MessagingStyle.Message> messages = style.getMessages();
        if (messages.isEmpty()) return false;
        NotificationCompat.MessagingStyle.Message last = messages.get(messages.size() - 1);
        Person p = last.getPerson();
        return repeats(last.getText(), p == null ? null : p.getName(), last.getTimestamp(), n);
    }

    /**
     * The notification drawn under tag, or null: the copy this object last
     * posted under it while Android shows it or is still applying the post
     * (LastPosted), else Android's.
     */
    private Notification drawn(String tag) {
        Notification shown = null;
        for (StatusBarNotification sbn : active()) {
            if (sbn.getId() == ID && tag.equals(sbn.getTag())) {
                shown = sbn.getNotification();
                break;
            }
        }
        return posted.pick(tag, shown, System.currentTimeMillis());
    }

    /**
     * Whether n is the message last appended to the stack (same text, author
     * and send time): a message replayed after a death between the drawing
     * and the saving of its id. A message without a send time is never one.
     */
    static boolean repeats(CharSequence lastText, CharSequence lastAuthor, long lastAt, NotificationModel.Shown n) {
        if (n.at <= 0 || lastAt != n.at || lastText == null || lastAuthor == null) return false;
        return lastText.toString().equals(n.text) && lastAuthor.toString().equals(authorOf(n));
    }

    private static String authorOf(NotificationModel.Shown n) {
        return n.author.isEmpty() ? n.conversationTitle : n.author;
    }

    @Override
    public void cancel(String tag) {
        posted.remove(tag);
        if (manager != null) manager.cancel(tag, ID);
    }

    /**
     * Cancels every tag "&lt;kind&gt;:&lt;configId&gt;" or
     * "&lt;kind&gt;:&lt;configId&gt;:...", shown or just posted.
     */
    @Override
    public void cancelAll(String configId) {
        Set<String> tags = shownTags();
        tags.addAll(posted.tags());
        for (String tag : tags) {
            int colon = tag.indexOf(':');
            if (colon < 0) continue;
            String rest = tag.substring(colon + 1);
            if (rest.equals(configId) || rest.startsWith(configId + ":")) cancel(tag);
        }
    }

    @Override
    public Set<String> shownTags() {
        Set<String> out = new HashSet<>();
        for (StatusBarNotification sbn : active()) {
            if (sbn.getId() == ID && sbn.getTag() != null) out.add(sbn.getTag());
        }
        return out;
    }

    @Override
    public Map<String, Long> shownAt() {
        Map<String, Long> out = new HashMap<>();
        for (StatusBarNotification sbn : active()) {
            if (sbn.getId() == ID && sbn.getTag() != null) out.put(sbn.getTag(), sbn.getPostTime());
        }
        return out;
    }

    /** The when of each notification of shownTags: the send time show() drew it with. */
    @Override
    public Map<String, Long> shownSentAt() {
        Map<String, Long> out = new HashMap<>();
        for (StatusBarNotification sbn : active()) {
            if (sbn.getId() == ID && sbn.getTag() != null) out.put(sbn.getTag(), sbn.getNotification().when);
        }
        return out;
    }

    /**
     * Sets who receives the engine's state; null drops it. The sink runs with
     * the engine's monitor held, as status() does.
     */
    void onStatus(Consumer<HealthSnapshot> sink) {
        statusSink = sink;
    }

    /** The permanent notification line belongs to the permanent service: the state goes to its sink, if any. */
    @Override
    public void status(HealthSnapshot h) {
        Consumer<HealthSnapshot> sink = statusSink;
        if (sink != null) sink.accept(h);
    }

    /** Whether the user lets the app post notifications at all. */
    boolean allowed() {
        return manager != null && manager.areNotificationsEnabled();
    }

    private StatusBarNotification[] active() {
        if (manager == null) return new StatusBarNotification[0];
        try {
            return manager.getActiveNotifications();
        } catch (RuntimeException e) {
            // the notification service can be unreachable while the system restarts it
            return new StatusBarNotification[0];
        }
    }
}
