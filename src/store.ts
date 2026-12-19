import { readFileSync, writeFileSync } from "node:fs";
import { Bm25Index } from "./bm25";
import { chunkDocument } from "./chunker";
import { Chunk, DocumentInput, IndexStats } from "./types";

export interface StoredIndex {
  version: 1;
  createdAt: string;
  documents: Array<{ name: string; pages: number }>;
  chunks: Chunk[];
}

export class DocumentIndex {
  readonly documents: DocumentInput[];
  readonly chunks: Chunk[];
  readonly bm25: Bm25Index;

  private constructor(documents: DocumentInput[], chunks: Chunk[]) {
    this.documents = documents;
    this.chunks = chunks;
    this.bm25 = new Bm25Index(chunks);
  }

  static fromDocuments(documents: DocumentInput[]): DocumentIndex {
    const chunks = documents.flatMap((doc) => chunkDocument(doc));
    return new DocumentIndex(documents, chunks);
  }

  stats(): IndexStats {
    return {
      documents: this.documents.length,
      pages: this.documents.reduce((sum, d) => sum + d.pages.length, 0),
      chunks: this.chunks.length,
      vocabulary: this.bm25.vocabularySize,
      averageChunkTokens: Math.round(this.bm25.averageChunkTokens * 10) / 10,
    };
  }

  pageSummaries(): Array<{ document: string; pageNumber: number; characters: number; preview: string }> {
    return this.documents.flatMap((doc) =>
      doc.pages.map((page) => ({
        document: doc.name,
        pageNumber: page.pageNumber,
        characters: page.text.length,
        preview: page.text.replace(/\s+/g, " ").trim().slice(0, 100),
      })),
    );
  }

  save(path: string): void {
    const stored: StoredIndex & { sources: DocumentInput[] } = {
      version: 1,
      createdAt: new Date().toISOString(),
      documents: this.documents.map((d) => ({ name: d.name, pages: d.pages.length })),
      chunks: this.chunks,
      sources: this.documents,
    };
    writeFileSync(path, JSON.stringify(stored, null, 2) + "\n", "utf8");
  }

  static load(path: string): DocumentIndex {
    const raw = JSON.parse(readFileSync(path, "utf8")) as StoredIndex & {
      sources?: DocumentInput[];
    };
    if (raw.version !== 1 || !Array.isArray(raw.chunks)) {
      throw new Error(`${path} is not a Document-QA index (version 1). Run ingest first.`);
    }
    const documents = raw.sources ?? [];
    return new DocumentIndex(documents, raw.chunks);
  }
}
