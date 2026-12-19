import { Chunk, DocumentInput } from "./types";
import { splitSentences, tokenize } from "./tokenizer";

export interface ChunkOptions {
  /** Soft maximum characters per chunk. Default 700. */
  maxChars?: number;
  /** Sentences repeated from the previous chunk on the same page. Default 1. */
  overlapSentences?: number;
}

/**
 * Chunk a document page by page. A chunk NEVER spans a page boundary, so a
 * citation [p. N] is always exact. Long pages are packed sentence by
 * sentence with a small same-page overlap for context.
 */
export function chunkDocument(doc: DocumentInput, options: ChunkOptions = {}): Chunk[] {
  const maxChars = options.maxChars ?? 700;
  const overlap = options.overlapSentences ?? 1;
  const chunks: Chunk[] = [];

  for (const page of doc.pages) {
    const sentences = splitSentences(page.text);
    if (sentences.length === 0) continue;
    let current: string[] = [];
    let currentLength = 0;
    let chunkOnPage = 0;

    const emit = (): void => {
      const text = current.join(" ").trim();
      if (!text) return;
      chunks.push({
        id: `${doc.name}#p${page.pageNumber}c${chunkOnPage}`,
        document: doc.name,
        pageNumber: page.pageNumber,
        chunkOnPage,
        text,
        tokens: tokenize(text),
      });
      chunkOnPage += 1;
    };

    for (const sentence of sentences) {
      if (current.length > 0 && currentLength + sentence.length + 1 > maxChars) {
        emit();
        current = overlap > 0 ? current.slice(-overlap) : [];
        currentLength = current.join(" ").length;
      }
      current.push(sentence);
      currentLength += sentence.length + 1;
    }
    emit();
  }
  return chunks;
}
