# Document-QA

Ask questions over a document and get answers that cite the exact page.
Ingest a PDF, text, or markdown file, build a local BM25 index, and ask
questions in plain words. Every quoted passage in an answer ends with its
`[p. N]` page citation, and when the document does not cover a question the
tool says so instead of inventing an answer.

Built by Aryanmouli Cherupalli. TypeScript (strict), Node.js, zero runtime
dependencies. No API key is required: retrieval and answer composition run
fully offline.

## Why page citations

Most document chat tools answer from chunks and cite a file name, if they
cite anything. Document-QA keeps page structure end to end: pages are
parsed first, chunks never span a page boundary, retrieval scores chunks,
and the answer composer quotes sentences with the page each one came from.
A reader can open the document at that page and verify every claim.

## Features

- **Ingest with page structure**
  - `.txt` / `.md` with explicit page markers: `--- page N ---`, `[page N]`,
    `<!-- page N -->`, or form feed characters. Marker numbers are honoured,
    so an excerpt starting at page 7 keeps citing p. 7.
  - `.pdf` through a built-in zero-dependency extractor for simple PDFs:
    uncompressed and FlateDecode content streams, `Tj` / `TJ` / `'` / `"`
    text operators, literal strings with escapes, and hex strings.
- **Page-preserving chunking**: sentence packing with same-page overlap;
  a chunk never crosses a page, so citations are exact.
- **BM25 retrieval from scratch**: tokenizer with stopwords and light
  stemming, document frequencies, length normalization (k1 = 1.5, b = 0.75).
- **Extractive answers**: quoted supporting passages with `[p. N]`
  citations, a confidence score from query-term coverage and BM25 score,
  and an honest "Not found in the document" when retrieval is weak.
- **Optional model answers**: an OpenAI-compatible provider hook enabled
  only through environment variables. The model sees only the retrieved
  passages with their page numbers and must cite `[p. N]`; it is never
  called when retrieval found nothing.
- **CLI + library**: `ingest`, `ask`, `pages`, and `stats` commands, plus a
  typed API (`DocumentIndex`, `answerQuestion`, `Bm25Index`, ...).
- **Bundled samples**: a 6-page markdown handbook and a 3-page sample PDF
  (with a FlateDecode page) plus the script that generates it.

## Architecture

```
 files (.pdf / .txt / .md)
        |
        v
 +-------------------+     pages.ts   page markers / form feeds
 |  Ingest           |     pdf.ts     built-in PDF text extractor
 |  name + pages[]   |     ingest.ts  file routing
 +-------------------+
        |
        v
 +-------------------+     chunker.ts sentence packing per page,
 |  Chunks           |                never across a page boundary
 |  pageNumber kept  |
 +-------------------+
        |
        v
 +-------------------+     bm25.ts    inverted statistics, BM25 scoring
 |  BM25 index       |     store.ts   JSON index save / load, stats
 +-------------------+
        |
        v
 question --> retrieve top chunks --> qa.ts extractive composer
                                          quotes + [p. N] + confidence
                                          or "Not found in the document"
                                          |
                                          +--> provider.ts (optional,
                                               env-configured model,
                                               cited passages only)
```

## How to run

Requires Node.js 20 or newer.

```bash
npm install
npm run build

# Ingest the bundled samples
node dist/src/cli.js ingest examples/sample-handbook.md examples/sample.pdf

# Ask questions (answers cite the page)
node dist/src/cli.js ask "How many days of annual leave do employees get?"
node dist/src/cli.js ask "What gives winter birds the most energy?"

# Inspect the index
node dist/src/cli.js pages
node dist/src/cli.js stats

# Machine readable answer
node dist/src/cli.js ask "What is the learning budget?" --json
```

The index is saved to `.document-qa-index.json` by default; pass
`--index <path>` to any command to use a different location. `ask` exits
with code 2 when the answer is not found, so scripts can branch on it.

Regenerate the sample PDF with `node examples/make-sample-pdf.js`.

### Optional model answers

```bash
export DOCQA_API_KEY="your key"        # or OPENAI_API_KEY
export DOCQA_BASE_URL="https://api.openai.com/v1"   # any compatible endpoint
export DOCQA_MODEL="gpt-4o-mini"
node dist/src/cli.js ask "How many days of annual leave?" --llm
```

The key is read from the environment only. It is never written to code,
the index, or logs. Without `--llm` (or `DOCQA_USE_LLM=1`) everything runs
offline and extractively.

### Library use

```ts
import { DocumentIndex, answerQuestion, ingestFile } from "document-qa";

const index = DocumentIndex.fromDocuments([ingestFile("handbook.pdf")]);
const answer = answerQuestion(index.bm25, "How many days of annual leave?");
console.log(answer.text);       // quoted passages with [p. N] citations
console.log(answer.confidence); // 0..1
console.log(answer.citations);  // [{ document, pageNumber, quote }]
```

## Real demo output

Captured from an actual run over the bundled samples:

```text
$ node dist/src/cli.js ingest examples/sample-handbook.md examples/sample.pdf
Ingested sample-handbook.md: 6 page(s)
Ingested sample.pdf: 3 page(s)
Index saved to .document-qa-index.json: 2 document(s), 9 page(s), 9 chunk(s), vocabulary 184.

$ node dist/src/cli.js ask "How many days of annual leave do employees get?"
According to the document (page 3):
"Annual leave is 25 days per year for full time employees, plus public holidays." [p. 3]
"Unused annual leave carries over up to five days into the next year." [p. 3]
Confidence: 0.67 (extractive)

$ node dist/src/cli.js ask "What gives winter birds the most energy?"
According to the document (page 2):
"Feeding Birds in Winter Sunflower seeds give winter birds the most energy." [p. 2]
Confidence: 0.76 (extractive)

$ node dist/src/cli.js ask "What is the stock option vesting schedule?"
Not found in the document. No passage covers enough of the question terms to answer honestly. Try rephrasing with words used in the document.
Confidence: 0.00 (extractive)

$ node dist/src/cli.js stats
Documents: 2
Pages: 9
Chunks: 9
Vocabulary terms: 184
Average chunk tokens: 27.2
```

## PDF extractor scope

The built-in extractor covers simple text PDFs (uncompressed or
FlateDecode streams, standard text operators). Encrypted PDFs, compressed
object streams, custom CID font encodings, and scanned image PDFs are out
of scope; for those, extract text with a full PDF tool first and ingest
the `.txt` / `.md` result with page markers. The tool fails loudly with
that guidance instead of returning empty pages.

## Tests

```bash
npm test        # builds, then runs node:test suites
npm run typecheck
```

27 tests cover page-marker parsing, page-preserving chunking, BM25 ranking,
citation correctness (every quote verified against its cited page),
not-found honesty, uncompressed and FlateDecode PDF extraction, index
save/load, the provider hook with a fake fetch, and a CLI end-to-end smoke
test. All 27 pass; TypeScript strict typecheck is clean.

## Tech stack

- TypeScript (strict mode), Node.js, CommonJS output
- BM25 implemented from scratch; `node:zlib` for FlateDecode streams
- `node:test` for tests; zero runtime dependencies
- Dev dependencies only: `typescript`, `@types/node`

## License

MIT License. Copyright (c) 2026 Aryanmouli Cherupalli. See [LICENSE](LICENSE).
