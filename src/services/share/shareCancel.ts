import { NOTE_SHARE_CANCELLED } from "../../plugins/noteSharePlugin";

/** The message of the rejection Share.share gives when the chooser is closed. */
const SHARE_CANCELED = "Share canceled";

/** True for the rejection of a share the user closed: the plugin's cancel code, or the chooser's own message. */
export function isShareCancelled(error: unknown): boolean {
	const failure = error as { code?: unknown; message?: unknown } | null | undefined;
	return failure?.code === NOTE_SHARE_CANCELLED || String(failure?.message ?? error) === SHARE_CANCELED;
}
