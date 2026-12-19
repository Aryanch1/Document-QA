import { inflateSync } from "node:zlib";
import { Page } from "./types";

/**
 * Minimal built-in PDF text extractor (zero dependencies).
 *
 * Handles the common simple cases: uncompressed content streams and
 * FlateDecode streams, text shown with Tj, TJ, ' and " operators, literal
 * strings with escapes, and hex strings. Each text-bearing content stream
 * is treated as one page, in file order, which matches how simple PDF
 * generators lay out pages.
 *
 * Limits (stated honestly): encrypted PDFs, object streams / xref streams
 * with compressed page trees, Type3/CID fonts with custom encodings, and
 * scanned image PDFs are out of scope. For those, extract text with a full
 * PDF tool first and ingest the .txt/.md result with page markers.
 */

function decodeLiteral(raw: string): string {
  let out = "";
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch !== "\\") {
      out += ch;
      continue;
    }
    const next = raw[++i];
    if (next === undefined) break;
    switch (next) {
      case "n": out += "\n"; break;
      case "r": out += "\r"; break;
      case "t": out += "\t"; break;
      case "b": out += "\b"; break;
      case "f": out += "\f"; break;
      case "(": out += "("; break;
      case ")": out += ")"; break;
      case "\\": out += "\\"; break;
      case "\n": break; // line continuation
      case "\r": if (raw[i + 1] === "\n") i++; break;
      default:
        if (next >= "0" && next <= "7") {
          let octal = next;
          for (let k = 0; k < 2 && raw[i + 1] >= "0" && raw[i + 1] <= "7"; k++) {
            octal += raw[++i];
          }
          out += String.fromCharCode(parseInt(octal, 8));
        } else {
          out += next;
        }
    }
  }
  return out;
}

function decodeHex(raw: string): string {
  const clean = raw.replace(/\s+/g, "");
  const padded = clean.length % 2 === 1 ? clean + "0" : clean;
  let out = "";
  for (let i = 0; i < padded.length; i += 2) {
    out += String.fromCharCode(parseInt(padded.slice(i, i + 2), 16));
  }
  // UTF-16BE with BOM, used by some generators for hex strings.
  if (out.charCodeAt(0) === 0xfe && out.charCodeAt(1) === 0xff) {
    let decoded = "";
    for (let i = 2; i + 1 < out.length; i += 2) {
      decoded += String.fromCharCode((out.charCodeAt(i) << 8) | out.charCodeAt(i + 1));
    }
    return decoded;
  }
  return out;
}

/** Extract shown text from one PDF content stream. */
export function extractTextFromContentStream(content: string): string {
  const pieces: string[] = [];
  // Token scan: literal strings, hex strings, arrays, and text operators.
  const tokenRe = /\((?:\\.|[^\\()])*\)|<([0-9A-Fa-f\s]+)>|\[((?:[^\[\]]|\((?:\\.|[^\\()])*\))*)\]\s*TJ|\b(Tj|TJ|'|")\b|\b(Td|TD|T\*)\b/g;
  let pending: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(content)) !== null) {
    const token = match[0];
    if (token.startsWith("(")) {
      pending.push(decodeLiteral(token.slice(1, -1)));
    } else if (match[1] !== undefined) {
      pending.push(decodeHex(match[1]));
    } else if (match[2] !== undefined) {
      // TJ array: strings plus kerning numbers; large negative kern = space.
      const inner = match[2];
      const partRe = /\((?:\\.|[^\\()])*\)|<([0-9A-Fa-f\s]+)>|(-?\d+(?:\.\d+)?)/g;
      let part: RegExpExecArray | null;
      let line = "";
      while ((part = partRe.exec(inner)) !== null) {
        if (part[0].startsWith("(")) line += decodeLiteral(part[0].slice(1, -1));
        else if (part[1] !== undefined) line += decodeHex(part[1]);
        else if (part[2] !== undefined && Number(part[2]) < -120) line += " ";
      }
      pieces.push(line);
      pending = [];
    } else if (match[3] !== undefined) {
      if (pending.length > 0) {
        pieces.push(pending.join(""));
        pending = [];
      }
      if (match[3] === "'" || match[3] === '"') pieces.push("\n");
    } else if (match[4] !== undefined) {
      pieces.push("\n");
    }
  }
  return pieces
    .join(" ")
    .replace(/[ \t]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

interface PdfStream {
  dictionary: string;
  data: Buffer;
}

function findStreams(buffer: Buffer): PdfStream[] {
  const streams: PdfStream[] = [];
  const latin = buffer.toString("latin1");
  let cursor = 0;
  for (;;) {
    const start = latin.indexOf("stream", cursor);
    if (start === -1) break;
    // Skip the "stream" inside "endstream".
    if (start >= 3 && latin.slice(start - 3, start) === "end") {
      cursor = start + 6;
      continue;
    }
    let dataStart = start + 6;
    if (latin[dataStart] === "\r" && latin[dataStart + 1] === "\n") dataStart += 2;
    else if (latin[dataStart] === "\n" || latin[dataStart] === "\r") dataStart += 1;
    const end = latin.indexOf("endstream", dataStart);
    if (end === -1) break;
    let dataEnd = end;
    if (latin[dataEnd - 1] === "\n") dataEnd -= 1;
    if (latin[dataEnd - 1] === "\r") dataEnd -= 1;
    const dictStart = latin.lastIndexOf("<<", start);
    const dictionary = dictStart === -1 ? "" : latin.slice(dictStart, start);
    streams.push({ dictionary, data: buffer.subarray(dataStart, dataEnd) });
    cursor = end + 9;
  }
  return streams;
}

export function isPdf(buffer: Buffer): boolean {
  return buffer.subarray(0, 5).toString("latin1") === "%PDF-";
}

export function extractPdfPages(buffer: Buffer): Page[] {
  if (!isPdf(buffer)) {
    throw new Error("Not a PDF file (missing %PDF- header).");
  }
  const pages: Page[] = [];
  for (const stream of findStreams(buffer)) {
    let content: string;
    if (/FlateDecode/.test(stream.dictionary)) {
      try {
        content = inflateSync(stream.data).toString("latin1");
      } catch {
        continue; // Not a readable text stream; skip rather than guess.
      }
    } else if (/\/Filter/.test(stream.dictionary)) {
      continue; // Unsupported filter (image data, etc.).
    } else {
      content = stream.data.toString("latin1");
    }
    if (!/\b(BT|Tj|TJ)\b/.test(content)) continue;
    const text = extractTextFromContentStream(content);
    pages.push({ pageNumber: pages.length + 1, text });
  }
  if (pages.length === 0) {
    throw new Error(
      "No extractable text found in this PDF. It may be scanned images, " +
        "encrypted, or use compressed object streams. Extract its text with " +
        "a full PDF tool and ingest the .txt/.md file with page markers instead.",
    );
  }
  return pages;
}
