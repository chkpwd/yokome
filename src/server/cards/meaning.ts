interface Content {
  tag?: string;
  content?: unknown;
  data?: Record<string, unknown>;
}

const MAX_SENSES = 3;
const MAX_WORDS = 3;

export const escapeHtml = (text: string) =>
  text.replace(/[&<>"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[char]!);

const BLOCKS = new Set(["div", "li", "tr", "p", "table", "ul", "ol"]);

function plain(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map(plain).join("");
  if (typeof content !== "object" || content === null) return "";
  const { tag = "", content: inner } = content as Content;
  if (tag === "rt" || tag === "rp") return "";
  if (tag === "br") return "\n";
  return BLOCKS.has(tag) ? `\n${plain(inner)}\n` : plain(inner);
}

const lines = (text: string) => text.split("\n").map((line) => line.trim()).filter(Boolean);

/** The translations of each sense, in dictionaries such as Jitendex that mark them. */
function senses(content: unknown): string[] {
  if (Array.isArray(content)) return content.flatMap(senses);
  if (typeof content !== "object" || content === null) return [];
  const { content: inner, data } = content as Content;
  if (data?.content === "glossary") return [lines(plain(inner)).slice(0, MAX_WORDS).join(", ")].filter(Boolean);
  return senses(inner);
}

/** A short meaning for a card, as HTML: rarer senses, examples and notes stay in the dictionary. */
export function meaning(glossary: unknown[]): string {
  const found: string[] = [];
  for (const item of glossary) {
    if (typeof item === "string") found.push(lines(item).join("; "));
    else if (typeof item === "object" && item !== null && !Array.isArray(item)) {
      const { type, text, content } = item as { type?: string; text?: string; content?: unknown };
      if (type === "text") found.push(lines(text ?? "").join("; "));
      if (type !== "structured-content") continue;
      const marked = senses(content);
      found.push(...(marked.length > 0 ? marked : lines(plain(content))));
    }
  }
  const short = found.filter(Boolean).slice(0, MAX_SENSES).map(escapeHtml);
  return short.length > 1 ? short.map((sense, i) => `${i + 1}. ${sense}`).join("<br>") : (short[0] ?? "");
}
