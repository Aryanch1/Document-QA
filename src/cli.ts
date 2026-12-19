#!/usr/bin/env node
import { existsSync } from "node:fs";
import { ingestFile } from "./ingest";
import { answerWithProvider, providerFromEnv } from "./provider";
import { answerQuestion } from "./qa";
import { DocumentIndex } from "./store";

const DEFAULT_INDEX = ".document-qa-index.json";

function usage(): string {
  return [
    "Document-QA: ask questions over a document, answers cite the page.",
    "",
    "Usage:",
    "  document-qa ingest <file.pdf|file.txt|file.md> [more files...] [--index <path>]",
    "  document-qa ask \"<question>\" [--index <path>] [--top <n>] [--json] [--llm]",
    "  document-qa pages [--index <path>]",
    "  document-qa stats [--index <path>]",
    "",
    "Text and markdown files mark pages with --- page N ---, [page N],",
    "<!-- page N -->, or a form feed character. PDFs use the built-in",
    "extractor for simple uncompressed or FlateDecode text PDFs.",
    "",
    "Optional model answers: set DOCQA_API_KEY (or OPENAI_API_KEY),",
    "DOCQA_BASE_URL, DOCQA_MODEL, and pass --llm. Default is offline",
    "extractive answers with [p. N] citations; no key required.",
  ].join("\n");
}

interface ParsedArgs {
  positional: string[];
  indexPath: string;
  top: number;
  json: boolean;
  llm: boolean;
}

function parseArgs(argv: string[]): ParsedArgs {
  const parsed: ParsedArgs = {
    positional: [],
    indexPath: DEFAULT_INDEX,
    top: 5,
    json: false,
    llm: process.env.DOCQA_USE_LLM === "1",
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--index") parsed.indexPath = argv[++i] ?? DEFAULT_INDEX;
    else if (arg === "--top") parsed.top = Number(argv[++i] ?? 5) || 5;
    else if (arg === "--json") parsed.json = true;
    else if (arg === "--llm") parsed.llm = true;
    else parsed.positional.push(arg);
  }
  return parsed;
}

function loadIndex(path: string): DocumentIndex {
  if (!existsSync(path)) {
    throw new Error(`No index at ${path}. Run: document-qa ingest <file> --index ${path}`);
  }
  return DocumentIndex.load(path);
}

export async function run(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  const args = parseArgs(rest);
  try {
    switch (command) {
      case "ingest": {
        if (args.positional.length === 0) throw new Error("ingest needs at least one file.");
        const documents = args.positional.map((path) => ingestFile(path));
        const index = DocumentIndex.fromDocuments(documents);
        index.save(args.indexPath);
        const stats = index.stats();
        for (const doc of documents) {
          console.log(`Ingested ${doc.name}: ${doc.pages.length} page(s)`);
        }
        console.log(
          `Index saved to ${args.indexPath}: ${stats.documents} document(s), ` +
            `${stats.pages} page(s), ${stats.chunks} chunk(s), vocabulary ${stats.vocabulary}.`,
        );
        return 0;
      }
      case "ask": {
        const question = args.positional.join(" ").trim();
        if (!question) throw new Error("ask needs a question.");
        const index = loadIndex(args.indexPath);
        let answer = answerQuestion(index.bm25, question, { topK: args.top });
        if (args.llm) {
          const provider = providerFromEnv();
          if (!provider) {
            throw new Error("--llm needs DOCQA_API_KEY or OPENAI_API_KEY in the environment.");
          }
          answer = await answerWithProvider(provider, answer);
        }
        if (args.json) {
          console.log(
            JSON.stringify(
              {
                question: answer.question,
                found: answer.found,
                answer: answer.text,
                confidence: answer.confidence,
                mode: answer.mode,
                citations: answer.citations,
              },
              null,
              2,
            ),
          );
        } else {
          console.log(answer.text);
          console.log(`Confidence: ${answer.confidence.toFixed(2)} (${answer.mode})`);
        }
        return answer.found ? 0 : 2;
      }
      case "pages": {
        const index = loadIndex(args.indexPath);
        for (const page of index.pageSummaries()) {
          console.log(
            `${page.document} p. ${page.pageNumber} (${page.characters} chars): ${page.preview}`,
          );
        }
        return 0;
      }
      case "stats": {
        const index = loadIndex(args.indexPath);
        const stats = index.stats();
        console.log(`Documents: ${stats.documents}`);
        console.log(`Pages: ${stats.pages}`);
        console.log(`Chunks: ${stats.chunks}`);
        console.log(`Vocabulary terms: ${stats.vocabulary}`);
        console.log(`Average chunk tokens: ${stats.averageChunkTokens}`);
        return 0;
      }
      case undefined:
      case "help":
      case "--help":
      case "-h":
        console.log(usage());
        return 0;
      default:
        console.error(`Unknown command: ${command}\n\n${usage()}`);
        return 1;
    }
  } catch (error) {
    console.error(`Error: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
}

if (require.main === module) {
  run(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
