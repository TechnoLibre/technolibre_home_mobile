/** Word the user types to confirm a lock, per interface language. */
export const LOCK_WORD = { fr: "VERROUILLER", en: "LOCK" } as const;

/** True when `input`, trimmed, is the lock word of `lang`; case counts. */
export function lockWordMatches(input: string, lang: "fr" | "en"): boolean {
    return input.trim() === LOCK_WORD[lang];
}
