/**
 * The editable_repos table as the edit-mode services see it: the two SQLite
 * calls they need, the editability check and its error.
 *
 * app.ts wires DbLike onto DatabaseService.rawRun / rawQuery; RepoEditService
 * and every EditableCodeService share that one instance.
 */
export interface DbLike {
    run(sql: string, params?: unknown[]): Promise<unknown>;
    all<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
}

/** A write or a commit aimed at a slug that has no editable_repos row. */
export class RepoNotEditableError extends Error {
    constructor(slug: string) {
        super(`Repository ${slug} is not in edit mode`);
        this.name = "RepoNotEditableError";
    }
}

/** True when `slug` has a row in editable_repos. */
export async function isEditableSlug(db: DbLike, slug: string): Promise<boolean> {
    const rows = await db.all<{ slug: string }>(
        "SELECT slug FROM editable_repos WHERE slug = ? LIMIT 1",
        [slug],
    );
    return rows.length > 0;
}
