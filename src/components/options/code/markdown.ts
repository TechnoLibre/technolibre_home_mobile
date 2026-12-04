/**
 * Markdown rendering for the code viewer: enough to read a repository's
 * documentation, not an implementation of CommonMark. It covers headings,
 * paragraphs, lists, quotes, rules, fences and pipe tables.
 *
 * No dependency: the HTML produced is escaped first, and the `md-*` classes
 * are styled in options_code_component.scss.
 */

export function escHtml(s: string): string {
	return s
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;");
}

export function applyInline(s: string): string {
	return s
		.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
		.replace(/\*(.+?)\*/g, "<em>$1</em>")
		.replace(/`(.+?)`/g, '<code class="md-inline-code">$1</code>')
		.replace(/\[([^\]]+)\]\([^)]+\)/g, '<span class="md-link">$1</span>');
}

/** `| a | b |` — one row, edge bars optional. */
function splitRow(line: string): string[] {
	let s = line.trim();
	if (s.startsWith("|")) s = s.slice(1);
	if (s.endsWith("|")) s = s.slice(0, -1);
	return s.split("|").map((c) => c.trim());
}

/** `|---|:--:|---:|` — the row that makes a table a table. */
function alignments(line: string): string[] | null {
	const cells = splitRow(line);
	if (cells.length === 0) return null;
	const out: string[] = [];
	for (const c of cells) {
		if (!/^:?-{1,}:?$/.test(c)) return null;
		if (c.startsWith(":") && c.endsWith(":")) out.push("center");
		else if (c.endsWith(":")) out.push("right");
		else out.push("left");
	}
	return out;
}

function renderTable(head: string[], align: string[], body: string[][]): string {
	const cell = (tag: string, text: string, i: number) => {
		const a = align[i] ?? "left";
		return `<${tag} class="md-td md-td--${a}">${applyInline(escHtml(text))}</${tag}>`;
	};
	const rows = body
		.map(
			(r) =>
				"<tr>" +
				head.map((_, i) => cell("td", r[i] ?? "", i)).join("") +
				"</tr>",
		)
		.join("");
	return (
		'<div class="md-table-wrap"><table class="md-table"><thead><tr>' +
		head.map((h, i) => cell("th", h, i)).join("") +
		`</tr></thead><tbody>${rows}</tbody></table></div>`
	);
}

/** Nesting depth of a list item, two spaces per level. */
function bulletDepth(raw: string): number {
	const lead = raw.match(/^([ \t]*)/)?.[1] ?? "";
	return Math.floor(lead.replace(/\t/g, "  ").length / 2);
}

const HEADINGS: Array<[string, number]> = [
	["###### ", 6],
	["##### ", 5],
	["#### ", 4],
	["### ", 3],
	["## ", 2],
	["# ", 1],
];

/**
 * A block whose text may continue on the next lines: a paragraph or a list
 * item. `text` holds the escaped lines, joined by a space when the block
 * is written, so inline markup may span a line break.
 */
interface OpenBlock {
	open: string;
	close: string;
	text: string[];
}

/** Indentation of a list item, two spaces per level. */
function liOpen(raw: string, marker: string): string {
	const depth = bulletDepth(raw);
	return `<div class="md-li" style="padding-left:${0.3 + depth * 1.1}rem">${marker}&nbsp;`;
}

/**
 * Renders Markdown to escaped HTML. Consecutive text lines form one
 * paragraph, as in CommonMark: a blank line, a heading, a list item, a
 * quote, a rule, a table or a fence ends it. A text line right after a list
 * item continues that item.
 */
export function renderMarkdown(text: string): string {
	const lines = text.split("\n");
	const out: string[] = [];
	let inCode = false;
	let codeLines: string[] = [];
	let codeLang = "";
	let block: OpenBlock | null = null;

	const flush = () => {
		if (block) out.push(block.open + applyInline(block.text.join(" ")) + block.close);
		block = null;
	};

	for (let i = 0; i < lines.length; i += 1) {
		const raw = lines[i];

		if (raw.startsWith("```")) {
			flush();
			if (inCode) {
				out.push(
					`<pre class="md-code-block" data-lang="${escHtml(codeLang)}">` +
						`<code>${escHtml(codeLines.join("\n"))}</code></pre>`,
				);
				codeLines = [];
				codeLang = "";
				inCode = false;
			} else {
				codeLang = raw.slice(3).trim();
				inCode = true;
			}
			continue;
		}
		if (inCode) {
			codeLines.push(raw);
			continue;
		}

		// Table: a row, then the alignment row. Without the second, the
		// first is only a paragraph holding bars.
		const trimmed = raw.trim();
		if (trimmed.includes("|") && i + 1 < lines.length) {
			const align = alignments(lines[i + 1]);
			const head = splitRow(raw);
			if (align && align.length === head.length && head.length > 1) {
				const body: string[][] = [];
				let j = i + 2;
				while (j < lines.length && lines[j].trim().includes("|")) {
					body.push(splitRow(lines[j]));
					j += 1;
				}
				flush();
				out.push(renderTable(head, align, body));
				i = j - 1;
				continue;
			}
		}

		const l = escHtml(raw);
		const heading = HEADINGS.find(([p]) => l.startsWith(p));
		if (heading) {
			flush();
			const [prefix, level] = heading;
			out.push(
				`<h${level} class="md-h${level}">` +
					`${applyInline(l.slice(prefix.length))}</h${level}>`,
			);
			continue;
		}
		const bare = l.trim();
		const numbered = bare.match(/^(\d+)\. (.*)/);
		if (bare === "---" || bare === "***" || bare === "___") {
			flush();
			out.push('<hr class="md-hr" />');
		} else if (/^[-*] /.test(bare)) {
			flush();
			block = { open: liOpen(raw, "•"), close: "</div>", text: [bare.slice(2)] };
		} else if (numbered) {
			flush();
			block = { open: liOpen(raw, `${numbered[1]}.`), close: "</div>", text: [numbered[2]] };
		} else if (bare.startsWith("&gt; ")) {
			flush();
			out.push(
				`<blockquote class="md-blockquote">` +
					`${applyInline(bare.slice(5))}</blockquote>`,
			);
		} else if (bare === "") {
			flush();
			out.push('<div class="md-spacer"></div>');
		} else if (block) {
			block.text.push(bare);
		} else {
			block = { open: '<p class="md-p">', close: "</p>", text: [bare] };
		}
	}
	flush();
	if (inCode && codeLines.length > 0) {
		out.push(
			`<pre class="md-code-block"><code>` +
				`${escHtml(codeLines.join("\n"))}</code></pre>`,
		);
	}
	return out.join("");
}
