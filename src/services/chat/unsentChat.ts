import type { ChatService } from "./chatService";
import { t } from "../../i18n";

/** Chat posts and files of one account not sent yet. */
export interface UnsentChat {
  posts: number;
  files: number;
}

/**
 * What an account's chat still has to send: its posts in the outbox, and
 * its files in the outbox or kept in drafts. Both 0 when the counts cannot
 * be read.
 */
export async function unsentChat(chat: Pick<ChatService, "queue" | "repo">, configId: string): Promise<UnsentChat> {
  try {
    const files = (await chat.queue.pendingUploadCount(configId)) + (await chat.repo.draftFileCount(configId));
    return { posts: await chat.queue.pendingPostCount(configId), files };
  } catch {
    return { posts: 0, files: 0 };
  }
}

/**
 * The lines that announce what an erased chat loses, each after a blank
 * line: the posts, told by postsKey, then the files; "" when nothing
 * waits.
 */
export function unsentChatLines(unsent: UnsentChat, postsKey: string): string {
  return (unsent.posts > 0 ? "\n\n" + t(postsKey, { count: unsent.posts }) : "")
    + (unsent.files > 0 ? "\n\n" + t("dialog.confirm_delete_app_chat_files", { count: unsent.files }) : "");
}
