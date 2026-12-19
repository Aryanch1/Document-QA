export interface Page {
  /** 1-based page number inside its document. */
  pageNumber: number;
  text: string;
}

export interface DocumentInput {
  /** Display name, usually the file name. */
  name: string;
  pages: Page[];
}

export interface Chunk {
  id: string;
  document: string;
  /** 1-based page this chunk came from. Chunks never span pages. */
  pageNumber: number;
  /** 0-based position of the chunk within its page. */
  chunkOnPage: number;
  text: string;
  tokens: string[];
}

export interface ScoredChunk {
  chunk: Chunk;
  score: number;
  /** Fraction of distinct query terms present in this chunk (0..1). */
  coverage: number;
}

export interface Citation {
  document: string;
  pageNumber: number;
  quote: string;
}

export interface Answer {
  question: string;
  found: boolean;
  /** Human readable answer; every quoted passage ends with [p. N]. */
  text: string;
  citations: Citation[];
  /** 0..1, derived from query-term coverage and BM25 score saturation. */
  confidence: number;
  mode: "extractive" | "llm";
  retrieved: ScoredChunk[];
}

export interface IndexStats {
  documents: number;
  pages: number;
  chunks: number;
  vocabulary: number;
  averageChunkTokens: number;
}
