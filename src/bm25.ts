import { Chunk, ScoredChunk } from "./types";
import { tokenize } from "./tokenizer";

/**
 * BM25 retrieval implemented from scratch (Robertson/Spärck Jones).
 * score(q, d) = sum over query terms of
 *   idf(t) * tf(t,d) * (k1 + 1) / (tf(t,d) + k1 * (1 - b + b * |d| / avgdl))
 * with the non-negative idf variant log(1 + (N - n + 0.5) / (n + 0.5)).
 */
export class Bm25Index {
  private readonly chunks: Chunk[];
  private readonly documentFrequency = new Map<string, number>();
  private readonly termFrequencies: Array<Map<string, number>> = [];
  private readonly averageLength: number;
  private readonly k1: number;
  private readonly b: number;

  constructor(chunks: Chunk[], options: { k1?: number; b?: number } = {}) {
    this.chunks = chunks;
    this.k1 = options.k1 ?? 1.5;
    this.b = options.b ?? 0.75;
    let totalLength = 0;
    for (const chunk of chunks) {
      totalLength += chunk.tokens.length;
      const tf = new Map<string, number>();
      for (const token of chunk.tokens) tf.set(token, (tf.get(token) ?? 0) + 1);
      this.termFrequencies.push(tf);
      for (const term of tf.keys()) {
        this.documentFrequency.set(term, (this.documentFrequency.get(term) ?? 0) + 1);
      }
    }
    this.averageLength = chunks.length > 0 ? totalLength / chunks.length : 0;
  }

  get size(): number {
    return this.chunks.length;
  }

  get vocabularySize(): number {
    return this.documentFrequency.size;
  }

  get averageChunkTokens(): number {
    return this.averageLength;
  }

  idf(term: string): number {
    const n = this.documentFrequency.get(term) ?? 0;
    const total = this.chunks.length;
    return Math.log(1 + (total - n + 0.5) / (n + 0.5));
  }

  search(query: string, topK = 5): ScoredChunk[] {
    const queryTerms = [...new Set(tokenize(query))];
    if (queryTerms.length === 0 || this.chunks.length === 0) return [];
    const results: ScoredChunk[] = [];
    for (let i = 0; i < this.chunks.length; i++) {
      const chunk = this.chunks[i];
      const tf = this.termFrequencies[i];
      let score = 0;
      let matched = 0;
      for (const term of queryTerms) {
        const freq = tf.get(term) ?? 0;
        if (freq === 0) continue;
        matched += 1;
        const lengthNorm = 1 - this.b + this.b * (chunk.tokens.length / (this.averageLength || 1));
        score += (this.idf(term) * freq * (this.k1 + 1)) / (freq + this.k1 * lengthNorm);
      }
      if (score > 0) {
        results.push({ chunk, score, coverage: matched / queryTerms.length });
      }
    }
    results.sort((a, b2) => b2.score - a.score || a.chunk.pageNumber - b2.chunk.pageNumber);
    return results.slice(0, Math.max(1, topK));
  }
}
