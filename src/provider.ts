import { Answer } from "./types";

/**
 * Optional OpenAI-compatible provider hook.
 *
 * Off by default: the extractive answer needs no key and no network. Set
 * these environment variables to enable it (the key is read from the
 * environment only and is never stored in code or in the index):
 *   DOCQA_API_KEY    (or OPENAI_API_KEY)
 *   DOCQA_BASE_URL   default https://api.openai.com/v1
 *   DOCQA_MODEL      default gpt-4o-mini
 *   DOCQA_USE_LLM=1  or pass --llm to the CLI
 *
 * The model is given only the retrieved passages with their page numbers
 * and instructed to cite [p. N] and to say when the answer is absent.
 */
export interface ProviderConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
}

export function providerFromEnv(env: NodeJS.ProcessEnv = process.env): ProviderConfig | null {
  const apiKey = env.DOCQA_API_KEY ?? env.OPENAI_API_KEY;
  if (!apiKey) return null;
  return {
    apiKey,
    baseUrl: (env.DOCQA_BASE_URL ?? "https://api.openai.com/v1").replace(/\/+$/, ""),
    model: env.DOCQA_MODEL ?? "gpt-4o-mini",
  };
}

export type FetchFn = (url: string, init: {
  method: string;
  headers: Record<string, string>;
  body: string;
}) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

export async function answerWithProvider(
  config: ProviderConfig,
  extractive: Answer,
  fetchFn: FetchFn = globalThis.fetch as unknown as FetchFn,
): Promise<Answer> {
  if (!extractive.found) return extractive; // Never let a model fill a gap.
  const context = extractive.citations
    .map((c) => `[p. ${c.pageNumber}] (${c.document}) ${c.quote}`)
    .join("\n");
  const response = await fetchFn(`${config.baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${config.apiKey}`,
    },
    body: JSON.stringify({
      model: config.model,
      temperature: 0,
      messages: [
        {
          role: "system",
          content:
            "Answer only from the provided document passages. Cite every claim " +
            "with its [p. N] page citation exactly as given. If the passages do " +
            "not answer the question, say it is not found in the document.",
        },
        {
          role: "user",
          content: `Passages:\n${context}\n\nQuestion: ${extractive.question}`,
        },
      ],
    }),
  });
  if (!response.ok) {
    throw new Error(`Provider request failed with HTTP ${response.status}.`);
  }
  const data = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = data.choices?.[0]?.message?.content?.trim();
  if (!content) throw new Error("Provider returned an empty answer.");
  return { ...extractive, text: content, mode: "llm" };
}
