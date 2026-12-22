import { getCurrentLocale, t } from "../i18n";

/**
 * Boot-screen reporter of the migration run, for runMigrations' onProgress.
 *
 * #boot-screen is a polite live region (role=status): every change of its
 * text is read aloud by a screen reader, so a line rewritten at each of
 * several dozen migrations would queue as many announcements. The step
 * line (`setStep`, #boot-step) therefore changes twice, when the first
 * migration starts and in done(), with the number of migrations; the rank
 * of the one under way goes to #boot-progress, which is aria-hidden: shown,
 * never announced. The migration descriptions are written in French, so a
 * screen in another language shows the rank only. done() announces
 * nothing when no migration ran.
 */
export function migrationBootProgress(
	doc: Document,
	setStep: (msg: string) => void,
): { onProgress: (current: number, total: number, description: string) => void; done: () => void } {
	let ran = 0;
	const setProgress = (msg: string) => {
		const el = doc.getElementById("boot-progress");
		if (el) el.textContent = msg;
	};
	return {
		onProgress(current, total, description) {
			if (current === 1) {
				setStep(total === 1 ? t("boot.migrations_started_one", { total }) : t("boot.migrations_started", { total }));
			}
			const text = description && getCurrentLocale() === "fr"
				? t("boot.running_migration_described", { current, total, description })
				: t("boot.running_migration", { current, total });
			console.log(`[boot] ${text}`);
			setProgress(text);
			ran = current;
		},
		done() {
			if (ran === 0) return;
			setProgress("");
			setStep(ran === 1 ? t("boot.migrations_done_one", { total: ran }) : t("boot.migrations_done", { total: ran }));
		},
	};
}
