/**
 * Replaces line `lineIndex` (0-based) of `content` with `value`, the way
 * the Code viewer shows lines: split on "\n", so a CRLF line keeps its
 * "\r" and the trailing newline, present or absent, stays as it was.
 * Throws RangeError when the index is outside the file's lines.
 */
export function replaceLine(content: string, lineIndex: number, value: string): string {
    const lines = content.split("\n");
    const shown = lines[lines.length - 1] === "" ? lines.length - 1 : lines.length;
    if (!Number.isInteger(lineIndex) || lineIndex < 0 || lineIndex >= shown) {
        throw new RangeError(`line ${lineIndex + 1} is outside the file (${shown} lines)`);
    }
    const cr = lines[lineIndex].endsWith("\r") && !value.endsWith("\r") ? "\r" : "";
    lines[lineIndex] = value + cr;
    return lines.join("\n");
}

/**
 * The value with its line breaks removed, as a single-line text input keeps
 * it: what the line editor saves stays one line of the file.
 */
export function singleLine(value: string): string {
    return value.replace(/[\r\n]/g, "");
}
