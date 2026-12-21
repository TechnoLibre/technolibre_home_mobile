import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

vi.mock("../services/repoFsFactory", () => ({ getRepoFs: vi.fn() }));

// Owl exports the Markup class only at runtime; its typings expose markup() alone.
import { Markup } from "../__mocks__/@odoo/owl";
import { OptionsCodeComponent } from "../components/options/code/options_code_component";
import { highlightLine, type FileLang } from "../components/options/code/syntax_highlight";
import { renderMarkdown } from "../components/options/code/markdown";

// The viewer hands the output of highlightLine and renderMarkdown to t-out as
// trusted markup: these renderers are then the only barrier between a
// repository file and the page's DOM.

const HOSTILE = [
    "<script>alert(1)</script>",
    '<img src=x onerror="alert(1)">',
];

/** True when `html` holds a tag that the renderer did not write itself. */
function hasForeignTag(html: string): boolean {
    return /<(?!\/?(span|strong|em|code|pre|div|p|h[1-6]|hr|blockquote|table|thead|tbody|tr|th|td)\b)/i
        .test(html);
}

describe("Code viewer renderers escape the file's text", () => {
    const langs: FileLang[] = ["python", "typescript", "json", "scss", "shell", ""];

    for (const lang of langs) {
        for (const payload of HOSTILE) {
            const contexts = [
                payload,
                `x = "${payload}"`,
                `x = '${payload}'`,
                `// ${payload}`,
                `# ${payload}`,
                `/* ${payload} */`,
                `@${payload}`,
                `$${payload}`,
                `\`${payload}\``,
            ];
            it(`highlightLine(${lang || "plain"}) keeps ${payload} as text`, () => {
                for (const line of contexts) {
                    const html = highlightLine(line, lang);
                    expect(hasForeignTag(html), html).toBe(false);
                    expect(html).not.toMatch(/<img|<script/i);
                }
            });
        }
    }

    for (const payload of HOSTILE) {
        it(`renderMarkdown keeps ${payload} as text in every block`, () => {
            const doc = [
                `# ${payload}`,
                `Paragraph ${payload} **${payload}** *${payload}* \`${payload}\``,
                `[${payload}](javascript:alert(1))`,
                `- ${payload}`,
                `1. ${payload}`,
                `> ${payload}`,
                `| a | ${payload} |`,
                "|---|---|",
                `| ${payload} | b |`,
                "",
                `\`\`\`"><script>alert(1)</script>`,
                payload,
                "```",
            ].join("\n");
            const html = renderMarkdown(doc);
            expect(hasForeignTag(html), html).toBe(false);
            expect(html).not.toMatch(/<img|<script|javascript:/i);
        });
    }
});

describe("Code viewer renders highlighted lines and Markdown as markup", () => {
    const SRC = resolve(dirname(fileURLToPath(import.meta.url)), "..");
    const component = readFileSync(
        resolve(SRC, "components/options/code/options_code_component.ts"), "utf-8",
    );

    it("wraps every highlightLine and renderMarkdown result in markup()", () => {
        // A bare string given to t-out is escaped by Owl and shows its tags as text.
        const calls = component.match(/[\w.]+\((?=(highlightLine|renderMarkdown)\()/g) ?? [];
        const all = component.match(/\b(highlightLine|renderMarkdown)\(/g) ?? [];
        expect(all.length).toBeGreaterThan(0);
        expect(calls).toHaveLength(all.length);
        expect(new Set(calls)).toEqual(new Set(["markup("]));
    });

    it("feeds t-out only from the markup-holding state", () => {
        const outs = [...component.matchAll(/t-out="([^"]+)"/g)].map((m) => m[1]);
        expect(outs.sort()).toEqual([
            "state.fileHighlightedLines[line_index]",
            "state.fileMarkdownHtml",
        ]);
        expect(component).toMatch(/fileHighlightedLines: \[\] as Html\[\]/);
        expect(component).toMatch(/fileMarkdownHtml: null as Html \| null/);
    });
});

describe("Code viewer opens a file into markup", () => {
    afterEach(() => vi.unstubAllGlobals());

    /** A Code component reading `files`; the Owl mock leaves hooks inert. */
    async function viewer(files: Record<string, string>) {
        vi.stubGlobal("localStorage", { getItem: () => "en", setItem: () => {} });
        vi.stubGlobal("window", { location: { search: "" } });
        vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
        const c = new (OptionsCodeComponent as any)();
        c.env = { serverService: { getServers: async () => [] }, repoEditService: {} };
        await c.setup();
        c._repoFs = { listDir: vi.fn(async () => []), readFile: vi.fn(async (p: string) => files[p]) };
        Object.assign(c.state, { phase: "browser", mode: "ssh-url", tab: "files" });
        return c;
    }

    it("holds each highlighted line as markup, the file's text escaped", async () => {
        const c = await viewer({ "metadata.json": '{"uuid": "<img src=x onerror=alert(1)>"}\n' });
        await c.onEntryClick({ type: "file", name: "metadata.json", path: "metadata.json" });
        expect(c.state.currentFilePath).toBe("metadata.json");
        const [line] = c.state.fileHighlightedLines;
        expect(line).toBeInstanceOf(Markup);
        expect(String(line)).toContain('<span class="hl-key">&quot;uuid&quot;</span>');
        expect(String(line)).toContain("&lt;img src=x onerror=alert(1)&gt;");
        expect(String(line)).not.toContain("<img");
    });

    it("holds the Markdown preview as markup", async () => {
        const c = await viewer({ "README.md": "# Title <script>x</script>\n" });
        await c.onEntryClick({ type: "file", name: "README.md", path: "README.md" });
        expect(c.state.fileMarkdownHtml).toBeInstanceOf(Markup);
        expect(String(c.state.fileMarkdownHtml))
            .toContain('<h1 class="md-h1">Title &lt;script&gt;x&lt;/script&gt;</h1>');
    });
});
