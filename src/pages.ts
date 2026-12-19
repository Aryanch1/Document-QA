import { Page } from "./types";

/**
 * Split plain text / markdown into pages.
 *
 * Supported page boundaries, in priority order:
 *  - explicit markers:  "--- page 3 ---", "[page 3]", "<!-- page 3 -->"
 *  - form feed characters (\f), the classic plain-text page break
 *  - otherwise the whole file is page 1
 *
 * Explicit marker numbers are honoured, so a document whose first marker is
 * "--- page 4 ---" keeps citing p. 4. Text before the first marker becomes
 * the page just before that marker (or page 1 when there is no marker text
 * before it and the first marker is page 1).
 */
const MARKER = /^[ \t]*(?:---[ \t]*page[ \t]+(\d+)[ \t]*---|<!--\s*page\s+(\d+)\s*-->|\[page\s+(\d+)\])[ \t]*$/im;

export function parseTextPages(content: string): Page[] {
  const text = content.replace(/\r\n?/g, "\n");

  if (MARKER.test(text)) {
    const pages: Page[] = [];
    const lines = text.split("\n");
    let currentNumber: number | null = null;
    let buffer: string[] = [];
    const flush = (nextNumber: number | null): void => {
      const body = buffer.join("\n").trim();
      buffer = [];
      if (currentNumber === null) {
        if (body) {
          const n = nextNumber !== null && nextNumber > 1 ? nextNumber - 1 : 1;
          pages.push({ pageNumber: n, text: body });
        }
      } else if (body) {
        pages.push({ pageNumber: currentNumber, text: body });
      } else {
        // Keep empty marked pages so page numbers stay truthful.
        pages.push({ pageNumber: currentNumber, text: "" });
      }
    };
    for (const line of lines) {
      const m = line.match(/^[ \t]*(?:---[ \t]*page[ \t]+(\d+)[ \t]*---|<!--\s*page\s+(\d+)\s*-->|\[page\s+(\d+)\])[ \t]*$/i);
      if (m) {
        const n = Number(m[1] ?? m[2] ?? m[3]);
        flush(n);
        currentNumber = n;
      } else {
        buffer.push(line);
      }
    }
    flush(null);
    return pages.length > 0 ? pages : [{ pageNumber: 1, text: text.trim() }];
  }

  if (text.includes("\f")) {
    return text
      .split("\f")
      .map((part, i) => ({ pageNumber: i + 1, text: part.trim() }))
      .filter((p, i, all) => p.text.length > 0 || i === all.length - 1);
  }

  return [{ pageNumber: 1, text: text.trim() }];
}
