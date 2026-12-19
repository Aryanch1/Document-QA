import { readFileSync, statSync } from "node:fs";
import { basename, extname } from "node:path";
import { parseTextPages } from "./pages";
import { extractPdfPages, isPdf } from "./pdf";
import { DocumentInput } from "./types";

export function ingestBuffer(name: string, buffer: Buffer): DocumentInput {
  if (isPdf(buffer) || extname(name).toLowerCase() === ".pdf") {
    return { name, pages: extractPdfPages(buffer) };
  }
  const ext = extname(name).toLowerCase();
  if (ext !== ".txt" && ext !== ".md" && ext !== ".markdown" && ext !== "") {
    throw new Error(
      `Unsupported file type "${ext}" for ${name}. Supported: .pdf, .txt, .md.`,
    );
  }
  return { name, pages: parseTextPages(buffer.toString("utf8")) };
}

export function ingestFile(path: string): DocumentInput {
  const stat = statSync(path);
  if (!stat.isFile()) throw new Error(`${path} is not a file.`);
  return ingestBuffer(basename(path), readFileSync(path));
}

export function ingestText(name: string, content: string): DocumentInput {
  return { name, pages: parseTextPages(content) };
}
