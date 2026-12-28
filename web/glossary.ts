import { element } from "./dom.ts";

/**
 * Draws definitions in Yomitan's format. Dictionaries come from anywhere, so
 * only known tags, attributes and styles are used, and never raw HTML.
 */
const TAGS = new Set([
  "br", "ruby", "rt", "rp", "table", "thead", "tbody", "tfoot", "tr", "td", "th",
  "span", "div", "ol", "ul", "li", "details", "summary",
]);
const STYLES = new Set([
  "fontStyle", "fontWeight", "fontSize", "color", "backgroundColor", "textDecorationLine",
  "textDecorationStyle", "textDecorationColor", "borderColor", "borderStyle", "borderRadius", "borderWidth",
  "verticalAlign", "textAlign", "textEmphasis", "margin", "marginTop", "marginLeft", "marginRight",
  "marginBottom", "padding", "paddingTop", "paddingLeft", "paddingRight", "paddingBottom", "wordBreak",
  "whiteSpace", "listStyleType",
]);

interface Content {
  tag?: string;
  content?: unknown;
  data?: Record<string, unknown>;
  style?: Record<string, unknown>;
  lang?: unknown;
  title?: unknown;
  href?: unknown;
  alt?: unknown;
  colSpan?: unknown;
  rowSpan?: unknown;
  open?: unknown;
}

type LookUp = (word: string) => void;

function structured(content: unknown, lookUp: LookUp): Node {
  if (typeof content === "string") return document.createTextNode(content);
  if (Array.isArray(content)) {
    const all = document.createDocumentFragment();
    for (const part of content) all.append(structured(part, lookUp));
    return all;
  }
  if (typeof content !== "object" || content === null) return document.createTextNode("");
  const { tag = "", content: inner, data, style, ...rest } = content as Content;
  if (tag === "img") return document.createTextNode(String(rest.alt ?? rest.title ?? ""));

  let node: HTMLElement;
  if (tag === "a") {
    const href = String(rest.href ?? "");
    const link = document.createElement("a");
    if (href.startsWith("?")) {
      const word = new URLSearchParams(href).get("query") ?? "";
      link.href = "#";
      link.addEventListener("click", (event) => {
        event.preventDefault();
        if (word) lookUp(word);
      });
    } else if (/^https?:\/\//i.test(href)) {
      link.href = href;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
    }
    node = link;
  } else {
    node = document.createElement(TAGS.has(tag) ? tag : "span");
  }
  node.classList.add(`gloss-sc-${node.localName}`);
  if (typeof rest.lang === "string") node.lang = rest.lang;
  if (typeof rest.title === "string") node.title = rest.title;
  if (node instanceof HTMLTableCellElement) {
    if (typeof rest.colSpan === "number") node.colSpan = rest.colSpan;
    if (typeof rest.rowSpan === "number") node.rowSpan = rest.rowSpan;
  }
  if (rest.open === true && node instanceof HTMLDetailsElement) node.open = true;
  for (const [key, value] of Object.entries(data ?? {})) {
    const name = key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
    if (/^[a-z0-9-]+$/.test(name)) node.setAttribute(`data-sc-${name}`, String(value));
  }
  for (const [key, value] of Object.entries(style ?? {})) {
    if (!STYLES.has(key)) continue;
    const css = Array.isArray(value) ? value.join(" ") : typeof value === "number" && key !== "fontWeight" ? `${value}em` : String(value);
    node.style.setProperty(key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`), css);
  }
  if (inner !== undefined) node.append(structured(inner, lookUp));
  return node;
}

export function glossary(items: unknown[], lookUp: LookUp): Node {
  const nodes: Node[] = [];
  for (const item of items) {
    if (typeof item === "string") {
      nodes.push(document.createTextNode(item));
    } else if (Array.isArray(item)) {
      // This entry is a form of another word: ["食べる", ["past"]].
      const [word, forms] = item as [unknown, unknown];
      const label = Array.isArray(forms) && forms.length > 0 ? ` (${forms.join(", ")})` : "";
      nodes.push(structured([{ tag: "a", href: `?query=${encodeURIComponent(String(word))}`, content: `→ ${word}` }, label], lookUp));
    } else if (typeof item === "object" && item !== null) {
      const { type, text, content } = item as { type?: string; text?: string; content?: unknown };
      if (type === "text") nodes.push(document.createTextNode(text ?? ""));
      else if (type === "structured-content") nodes.push(structured(content, lookUp));
    }
  }
  if (nodes.length <= 1) return nodes[0] ?? document.createTextNode("");
  return element("ul", "plain", ...nodes.map((node) => element("li", "", node)));
}
