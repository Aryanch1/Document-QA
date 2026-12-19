import { Bm25Index } from "./bm25";
import { Answer, Citation, ScoredChunk } from "./types";
import { splitSentences, tokenize } from "./tokenizer";

export interface AskOptions {
  topK?: number;
  /** Minimum query-term coverage of the best chunk to answer. Default 0.34. */
  minCoverage?: number;
  /** Maximum quoted passages in one answer. Default 3. */
  maxQuotes?: number;
}

function bestSentences(scored: ScoredChunk, queryTerms: Set<string>, limit: number): string[] {
  const sentences = splitSentences(scored.chunk.text);
  const ranked = sentences
    .map((sentence, order) => {
      const terms = new Set(tokenize(sentence));
      let hits = 0;
      for (const term of queryTerms) if (terms.has(term)) hits += 1;
      return { sentence, order, hits };
    })
    .filter((s) => s.hits > 0)
    .sort((a, b) => b.hits - a.hits || a.order - b.order)
    .slice(0, limit)
    .sort((a, b) => a.order - b.order);
  return ranked.map((s) => s.sentence);
}

/**
 * Extractive answer composer. It only ever quotes the document itself, and
 * every quote carries its exact [p. N] citation. When retrieval is weak it
 * says so instead of inventing an answer.
 */
export function answerQuestion(index: Bm25Index, question: string, options: AskOptions = {}): Answer {
  const topK = options.topK ?? 5;
  const minCoverage = options.minCoverage ?? 0.34;
  const maxQuotes = options.maxQuotes ?? 3;
  const retrieved = index.search(question, topK);
  const queryTerms = new Set(tokenize(question));
  const best = retrieved[0];

  if (!best || best.coverage < minCoverage) {
    return {
      question,
      found: false,
      text:
        "Not found in the document. No passage covers enough of the question " +
        "terms to answer honestly. Try rephrasing with words used in the document.",
      citations: [],
      confidence: best ? Math.min(0.3, best.coverage * 0.5) : 0,
      mode: "extractive",
      retrieved,
    };
  }

  const citations: Citation[] = [];
  const seenQuotes = new Set<string>();
  for (const scored of retrieved) {
    if (citations.length >= maxQuotes) break;
    if (scored.coverage < Math.max(minCoverage, best.coverage * 0.6)) continue;
    for (const sentence of bestSentences(scored, queryTerms, 2)) {
      if (citations.length >= maxQuotes) break;
      const key = `${scored.chunk.document}|${scored.chunk.pageNumber}|${sentence}`;
      if (seenQuotes.has(key)) continue;
      seenQuotes.add(key);
      citations.push({
        document: scored.chunk.document,
        pageNumber: scored.chunk.pageNumber,
        quote: sentence,
      });
    }
  }

  const lines = citations.map((c) => `"${c.quote}" [p. ${c.pageNumber}]`);
  const pages = [...new Set(citations.map((c) => c.pageNumber))].sort((a, b) => a - b);
  const text =
    `According to the document (page${pages.length > 1 ? "s" : ""} ${pages.join(", ")}):\n` +
    lines.join("\n");

  // Confidence: coverage dominates; BM25 score saturates towards 1.
  const scoreFactor = best.score / (best.score + 4);
  const confidence = Math.round((0.65 * best.coverage + 0.35 * scoreFactor) * 100) / 100;

  return { question, found: true, text, citations, confidence, mode: "extractive", retrieved };
}
