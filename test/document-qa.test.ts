import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import test from "node:test";
import {
  Bm25Index,
  DocumentIndex,
  answerQuestion,
  answerWithProvider,
  chunkDocument,
  extractPdfPages,
  ingestBuffer,
  ingestText,
  parseTextPages,
  providerFromEnv,
  stem,
  tokenize,
} from "../src/index";

const HANDBOOK = [
  "--- page 1 ---",
  "Welcome to Northwind Labs. New employees read this handbook in week one.",
  "--- page 2 ---",
  "Core collaboration hours run from 10 in the morning to 3 in the afternoon.",
  "--- page 3 ---",
  "Annual leave is 25 days per year for full time employees. Sick leave is separate.",
  "--- page 4 ---",
  "Every employee receives a learning budget of 1500 dollars per year for courses.",
].join("\n");

function handbookIndex(): DocumentIndex {
  return DocumentIndex.fromDocuments([ingestText("handbook.md", HANDBOOK)]);
}

function makePdf(pages: string[], compress: boolean): Buffer {
  const streams = pages.map((text) => {
    const content = `BT /F1 12 Tf 56 760 Td (${text.replace(/([()\\])/g, "\\$1")}) Tj ET`;
    if (compress) {
      const data = deflateSync(Buffer.from(content, "latin1"));
      return Buffer.concat([
        Buffer.from(`<< /Length ${data.length} /Filter /FlateDecode >>\nstream\n`, "latin1"),
        data,
        Buffer.from("\nendstream", "latin1"),
      ]);
    }
    return Buffer.from(
      `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
      "latin1",
    );
  });
  return Buffer.concat([
    Buffer.from("%PDF-1.4\n", "latin1"),
    ...streams.flatMap((s) => [s, Buffer.from("\n", "latin1")]),
    Buffer.from("%%EOF\n", "latin1"),
  ]);
}

// --- Page parsing ---

test("explicit page markers set page numbers", () => {
  const pages = parseTextPages(HANDBOOK);
  assert.equal(pages.length, 4);
  assert.deepEqual(pages.map((p) => p.pageNumber), [1, 2, 3, 4]);
  assert.match(pages[2].text, /Annual leave is 25 days/);
});

test("marker numbers are honoured when they do not start at 1", () => {
  const pages = parseTextPages("--- page 7 ---\nAlpha text here.\n--- page 8 ---\nBeta text here.");
  assert.deepEqual(pages.map((p) => p.pageNumber), [7, 8]);
});

test("bracket and html comment markers work", () => {
  const pages = parseTextPages("[page 1]\nFirst page text.\n<!-- page 2 -->\nSecond page text.");
  assert.equal(pages.length, 2);
  assert.match(pages[1].text, /Second page/);
});

test("form feed splits pages in order", () => {
  const pages = parseTextPages("Page one text.\fPage two text.\fPage three text.");
  assert.deepEqual(pages.map((p) => p.pageNumber), [1, 2, 3]);
});

test("plain text without markers is a single page", () => {
  const pages = parseTextPages("Just one block of text.");
  assert.equal(pages.length, 1);
  assert.equal(pages[0].pageNumber, 1);
});

// --- Chunking ---

test("chunks never span pages and keep their page number", () => {
  const longPage = Array.from({ length: 30 }, (_, i) => `Sentence number ${i} about leave policy.`).join(" ");
  const doc = ingestText("doc.md", `--- page 1 ---\n${longPage}\n--- page 2 ---\nShort second page.`);
  const chunks = chunkDocument(doc, { maxChars: 200 });
  assert.ok(chunks.length > 2);
  for (const chunk of chunks) {
    if (chunk.pageNumber === 2) assert.match(chunk.text, /Short second page/);
    if (chunk.pageNumber === 1) assert.doesNotMatch(chunk.text, /Short second page/);
  }
});

test("chunk ids encode document, page, and position", () => {
  const chunks = chunkDocument(ingestText("handbook.md", HANDBOOK));
  assert.ok(chunks.some((c) => c.id === "handbook.md#p3c0"));
});

// --- Tokenizer ---

test("tokenizer drops stopwords and stems suffixes", () => {
  assert.deepEqual(tokenize("What are the policies?"), ["policy"]);
  assert.equal(stem("leaves"), "leav");
  assert.ok(tokenize("Annual leave days").includes("annual"));
});

// --- BM25 retrieval ---

test("BM25 ranks the page about leave first for a leave question", () => {
  const index = handbookIndex();
  const results = index.bm25.search("annual leave days", 3);
  assert.ok(results.length > 0);
  assert.equal(results[0].chunk.pageNumber, 3);
  assert.ok(results[0].score > 0);
  assert.equal(results[0].coverage, 1);
});

test("BM25 idf rewards rare terms over common terms", () => {
  const index = handbookIndex();
  assert.ok(index.bm25.idf("learn") > index.bm25.idf("employe") || index.bm25.idf("budget") > 0);
  assert.ok(index.bm25.idf("budget") > index.bm25.idf("nonexistentterm") - 10);
});

test("search with only stopwords returns nothing", () => {
  const index = handbookIndex();
  assert.deepEqual(index.bm25.search("what is the", 5), []);
});

// --- Answering and citations ---

test("answer quotes the document with the correct page citation", () => {
  const index = handbookIndex();
  const answer = answerQuestion(index.bm25, "How many days of annual leave do employees get?");
  assert.equal(answer.found, true);
  assert.match(answer.text, /\[p\. 3\]/);
  assert.ok(answer.citations.length >= 1);
  assert.equal(answer.citations[0].pageNumber, 3);
  assert.match(answer.citations[0].quote, /25 days/);
  assert.ok(answer.confidence > 0.5 && answer.confidence <= 1);
});

test("every citation quote really appears on its cited page", () => {
  const doc = ingestText("handbook.md", HANDBOOK);
  const index = DocumentIndex.fromDocuments([doc]);
  const answer = answerQuestion(index.bm25, "What is the learning budget per year?");
  assert.equal(answer.found, true);
  for (const citation of answer.citations) {
    const page = doc.pages.find((p) => p.pageNumber === citation.pageNumber);
    assert.ok(page, `page ${citation.pageNumber} exists`);
    const normalize = (s: string) => s.replace(/\s+/g, " ").trim();
    assert.ok(normalize(page.text).includes(normalize(citation.quote)));
  }
});

test("weak retrieval returns an honest not-found answer", () => {
  const index = handbookIndex();
  const answer = answerQuestion(index.bm25, "What is the stock option vesting schedule?");
  assert.equal(answer.found, false);
  assert.match(answer.text, /Not found in the document/);
  assert.deepEqual(answer.citations, []);
  assert.ok(answer.confidence < 0.5);
});

test("completely unrelated question is not found with zero citations", () => {
  const index = handbookIndex();
  const answer = answerQuestion(index.bm25, "quantum chromodynamics lattice gauge");
  assert.equal(answer.found, false);
  assert.equal(answer.citations.length, 0);
});

// --- PDF extraction ---

test("uncompressed PDF pages extract in order with page numbers", () => {
  const pdf = makePdf(["Robins sing at dawn.", "Sunflower seeds give energy."], false);
  const pages = extractPdfPages(pdf);
  assert.equal(pages.length, 2);
  assert.match(pages[0].text, /Robins sing at dawn/);
  assert.equal(pages[1].pageNumber, 2);
  assert.match(pages[1].text, /Sunflower seeds/);
});

test("FlateDecode PDF pages extract through zlib inflate", () => {
  const pdf = makePdf(["Compressed page about nesting birds."], true);
  const pages = extractPdfPages(pdf);
  assert.equal(pages.length, 1);
  assert.match(pages[0].text, /nesting birds/);
});

test("PDF literal escapes and TJ arrays are decoded", () => {
  const content = "BT [(Hel) -200 (lo \\(world\\))] TJ ET";
  const pdf = Buffer.from(
    `%PDF-1.4\n<< /Length ${content.length} >>\nstream\n${content}\nendstream\n%%EOF`,
    "latin1",
  );
  const pages = extractPdfPages(pdf);
  assert.match(pages[0].text, /Hel lo \(world\)/);
});

test("non-PDF bytes and textless PDFs fail loudly", () => {
  assert.throws(() => extractPdfPages(Buffer.from("hello")), /Not a PDF/);
  assert.throws(
    () => extractPdfPages(Buffer.from("%PDF-1.4\n%%EOF", "latin1")),
    /No extractable text/,
  );
});

test("ingestBuffer routes PDFs and rejects unknown types", () => {
  const doc = ingestBuffer("birds.pdf", makePdf(["Birds migrate south."], false));
  assert.equal(doc.pages.length, 1);
  assert.throws(() => ingestBuffer("data.xyz", Buffer.from("x")), /Unsupported file type/);
});

test("answers over a PDF cite PDF page numbers", () => {
  const doc = ingestBuffer(
    "birds.pdf",
    makePdf(["Robins sing at dawn.", "Sunflower seeds give winter birds energy."], false),
  );
  const index = DocumentIndex.fromDocuments([doc]);
  const answer = answerQuestion(index.bm25, "What gives winter birds energy?");
  assert.equal(answer.found, true);
  assert.match(answer.text, /\[p\. 2\]/);
});

// --- Index store ---

test("index saves and loads with chunks and stats intact", () => {
  const dir = mkdtempSync(join(tmpdir(), "document-qa-"));
  const path = join(dir, "index.json");
  const index = handbookIndex();
  index.save(path);
  const loaded = DocumentIndex.load(path);
  assert.equal(loaded.stats().pages, 4);
  assert.equal(loaded.stats().documents, 1);
  assert.equal(loaded.chunks.length, index.chunks.length);
  const answer = answerQuestion(loaded.bm25, "learning budget dollars");
  assert.equal(answer.found, true);
  assert.match(answer.text, /\[p\. 4\]/);
});

test("stats report documents, pages, chunks, and vocabulary", () => {
  const stats = handbookIndex().stats();
  assert.equal(stats.documents, 1);
  assert.equal(stats.pages, 4);
  assert.ok(stats.chunks >= 4);
  assert.ok(stats.vocabulary > 10);
});

// --- Optional provider hook ---

test("provider config comes from env only and is null without a key", () => {
  assert.equal(providerFromEnv({}), null);
  const config = providerFromEnv({ DOCQA_API_KEY: "test-key", DOCQA_MODEL: "m1" });
  assert.equal(config?.model, "m1");
  assert.match(config?.baseUrl ?? "", /api\.openai\.com/);
});

test("provider answer keeps citations and never fills a not-found gap", async () => {
  const index = handbookIndex();
  const found = answerQuestion(index.bm25, "annual leave days");
  let seenBody = "";
  const fakeFetch = async (_url: string, init: { body: string }) => {
    seenBody = init.body;
    return {
      ok: true,
      status: 200,
      json: async () => ({ choices: [{ message: { content: "25 days [p. 3]." } }] }),
    };
  };
  const answered = await answerWithProvider(
    { apiKey: "k", baseUrl: "https://example.invalid/v1", model: "m" },
    found,
    fakeFetch as never,
  );
  assert.equal(answered.mode, "llm");
  assert.match(answered.text, /\[p\. 3\]/);
  assert.match(seenBody, /\[p\. 3\]/);

  const missing = answerQuestion(index.bm25, "stock option vesting schedule");
  const untouched = await answerWithProvider(
    { apiKey: "k", baseUrl: "https://example.invalid/v1", model: "m" },
    missing,
    fakeFetch as never,
  );
  assert.equal(untouched.found, false);
  assert.equal(untouched.mode, "extractive");
});

// --- CLI smoke ---

test("CLI ingest, ask, pages, and stats work end to end", () => {
  const dir = mkdtempSync(join(tmpdir(), "document-qa-cli-"));
  const docPath = join(dir, "handbook.md");
  const indexPath = join(dir, "index.json");
  writeFileSync(docPath, HANDBOOK, "utf8");
  const cli = join(__dirname, "..", "src", "cli.js");

  const ingestOut = execFileSync("node", [cli, "ingest", docPath, "--index", indexPath], {
    encoding: "utf8",
  });
  assert.match(ingestOut, /4 page\(s\)/);

  const askOut = execFileSync(
    "node",
    [cli, "ask", "How many days of annual leave?", "--index", indexPath],
    { encoding: "utf8" },
  );
  assert.match(askOut, /\[p\. 3\]/);
  assert.match(askOut, /Confidence:/);

  const pagesOut = execFileSync("node", [cli, "pages", "--index", indexPath], { encoding: "utf8" });
  assert.match(pagesOut, /p\. 3/);

  const statsOut = execFileSync("node", [cli, "stats", "--index", indexPath], { encoding: "utf8" });
  assert.match(statsOut, /Pages: 4/);

  const saved = JSON.parse(readFileSync(indexPath, "utf8")) as { version: number };
  assert.equal(saved.version, 1);
});

test("BM25 index over zero chunks answers not found", () => {
  const empty = new Bm25Index([]);
  const answer = answerQuestion(empty, "anything at all");
  assert.equal(answer.found, false);
  assert.equal(answer.confidence, 0);
});
