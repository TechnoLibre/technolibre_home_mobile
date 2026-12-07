import { registerPlugin } from "@capacitor/core";

interface NoteSyncPluginApi {
    /**
     * Publishes what waits for the Odoo sync (notes to send, conflicts),
     * whether the app is in the foreground, and the notification's texts
     * in the app's language, for the native NoteSyncJob: app closed, it
     * shows them and opens the app on a tap. messages: the chat posts
     * inside pending; when they are all that waits, the notice goes on the
     * channel named chatChannel and its tap opens the chat.
     */
    publish(opts: {
        pending: number; conflicts: number; foreground: boolean; title?: string; body?: string;
        messages?: number; chatChannel?: string;
    }): Promise<void>;
}

export const NoteSyncPlugin = registerPlugin<NoteSyncPluginApi>("NoteSyncPlugin");
