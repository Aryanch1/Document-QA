const STOPWORDS = new Set([
  "a", "an", "the", "is", "are", "was", "were", "be", "been", "being",
  "of", "to", "in", "on", "at", "for", "with", "by", "from", "as", "and",
  "or", "but", "if", "then", "than", "so", "such", "into", "over", "under",
  "what", "which", "who", "whom", "when", "where", "why", "how", "do",
  "does", "did", "can", "could", "should", "would", "will", "shall", "may",
  "might", "must", "i", "you", "he", "she", "it", "we", "they", "me", "him",
  "her", "us", "them", "my", "your", "his", "its", "our", "their", "this",
  "that", "these", "those", "am", "have", "has", "had", "not", "no", "yes",
  "about", "there", "here", "any", "all", "each", "per",
]);

/** Light suffix stemming so "policies" matches "policy" and "leaves" ~ "leave". */
export function stem(word: string): string {
  if (word.length > 4 && word.endsWith("ies")) return word.slice(0, -3) + "y";
  if (word.length > 5 && word.endsWith("ing")) return word.slice(0, -3);
  if (word.length > 4 && word.endsWith("ed")) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith("es")) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith("s") && !word.endsWith("ss")) return word.slice(0, -1);
  return word;
}

export function tokenize(text: string): string[] {
  const raw = text.toLowerCase().match(/[a-z0-9][a-z0-9'-]*/g) ?? [];
  const out: string[] = [];
  for (const token of raw) {
    const cleaned = token.replace(/^'+|'+$/g, "");
    if (!cleaned || STOPWORDS.has(cleaned)) continue;
    out.push(stem(cleaned));
  }
  return out;
}

export function splitSentences(text: string): string[] {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (!normalized) return [];
  const parts = normalized.match(/[^.!?]+[.!?]+["')\]]*|[^.!?]+$/g) ?? [normalized];
  return parts.map((p) => p.trim()).filter((p) => p.length > 0);
}
