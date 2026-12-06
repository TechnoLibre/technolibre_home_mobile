/** Translation function with parameters, as `t` of src/i18n. */
type Translate = (key: string, params?: Record<string, string | number>) => string;

/**
 * The short name of a server for a narrow button: an http(s) url loses its
 * scheme, credentials, path and trailing slash ("https://odoo.example.com/"
 * → "odoo.example.com"); any other text, such as a name the user gave the
 * server, comes back trimmed and unchanged. "" for an empty value.
 */
export function serverShortName(value: string): string {
	const text = (value || "").trim();
	const match = /^https?:\/\/(?:[^@/]*@)?([^/?#]+)/i.exec(text);
	return match ? match[1] : text;
}

/**
 * A record named for a sentence, through the `label.sync_date_record_<model>`
 * keys ("la tâche #61", "task #61"); a model without a key reads as
 * "<model> #<id>".
 */
export function recordName(t: Translate, model: string, resId: number): string {
	const key = `label.sync_date_record_${model.replace(/\./g, "_")}`;
	const name = t(key, { id: resId });
	return name === key ? `${model} #${resId}` : name;
}
