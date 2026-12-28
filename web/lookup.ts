import type { Entry, Lookup, Pitch } from "../src/shared/dictionary.ts";
import { $, button, element, getJson } from "./dom.ts";
import { glossary } from "./glossary.ts";
import { dropsAfterEnd, highMorae, morae } from "./pitch.ts";

const panel = $("lookup");
const results = $("results");
const back = $<HTMLButtonElement>("lookup-back");

interface Options {
  /** Whether any dictionary has been added. */
  ready: () => boolean;
  addDictionary: () => void;
  onOpen: (row: HTMLElement, pause: boolean) => void;
  onClose: (resume: boolean) => void;
}

let options: Options;
/** The highlighted word in the transcript. */
let marked: { line: HTMLElement; start: number; end: number } | null = null;
let history: Lookup[] = [];
let request = 0;

export function setUpLookup(given: Options): void {
  options = given;
  $("lookup-close").addEventListener("click", () => closeLookup(true));
  back.addEventListener("click", () => {
    history.pop();
    show(history.at(-1)!);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !document.querySelector("dialog[open]")) closeLookup(true);
  });
}

/** The transcript row that holds the highlighted word. */
export const markedRow = () => marked?.line.closest("li") ?? null;

export const lookupOpen = () => !panel.hidden;

/** How much of the transcript the panel hides from below. In landscape it sits beside it. */
export function lookupHeight(): number {
  return panel.hidden || panel.offsetTop === 0 ? 0 : panel.offsetHeight;
}

export function closeLookup(resume: boolean): void {
  if (panel.hidden) return;
  request++;
  panel.hidden = true;
  document.body.classList.remove("looking-up");
  unmark();
  options.onClose(resume);
}

/** The position in the line of the character that was tapped. */
function tappedIndex(line: HTMLElement, x: number, y: number): number | null {
  const range = document.createRange();
  const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
  let before = 0;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    let offset = 0;
    for (const char of node.textContent!) {
      range.setStart(node, offset);
      range.setEnd(node, offset + char.length);
      for (const box of range.getClientRects()) {
        if (x >= box.left && x < box.right && y >= box.top && y < box.bottom) {
          return /[\p{L}\p{N}ー々〆]/u.test(char) ? before + offset : null;
        }
      }
      offset += char.length;
    }
    before += offset;
  }
  return null;
}

export async function tapLine(line: HTMLElement, event: MouseEvent): Promise<void> {
  if (!getSelection()?.isCollapsed) return; // selecting text, not tapping
  const index = tappedIndex(line, event.clientX, event.clientY);
  if (index === null) return;
  // A second tap on the same word asks for exactly the part that was tapped.
  const again = marked?.line === line && index >= marked.start && index < marked.end;
  const text = line.textContent!;
  const mine = ++request;
  history = [];
  open(line);
  if (!options.ready()) {
    unmark();
    results.replaceChildren(
      element("p", "message", "To look up words, add a Yomitan dictionary first."),
      button("Add a dictionary", options.addDictionary, "main"),
    );
    return;
  }
  try {
    const found = await getJson<Lookup | null>(
      `/api/lookup?${new URLSearchParams({ text, index: String(index), exact: again ? "1" : "0" })}`,
    );
    if (mine !== request) return;
    mark(line, found?.start ?? index, found?.length ?? 1);
    if (found) {
      history = [found];
      show(found);
    } else message("No dictionary has this word.");
  } catch {
    if (mine === request) message("Couldn't look this up. Try again.");
  }
}

async function follow(word: string): Promise<void> {
  const mine = ++request;
  try {
    const found = await getJson<Lookup | null>(`/api/lookup?${new URLSearchParams({ text: word, exact: "1" })}`);
    if (mine !== request || !found) return;
    history.push(found);
    show(found);
  } catch {
    // The link stays on screen, so it can be tapped again.
  }
}

function open(line: HTMLElement): void {
  if (panel.hidden) results.replaceChildren();
  back.hidden = true;
  panel.hidden = false;
  document.body.classList.add("looking-up");
  options.onOpen(line.closest("li")!, options.ready());
}

function message(text: string): void {
  results.replaceChildren(element("p", "message", text));
}

function unmark(): void {
  if (!marked) return;
  marked.line.textContent = marked.line.textContent;
  marked = null;
}

function mark(line: HTMLElement, start: number, length: number): void {
  unmark();
  const text = line.textContent!;
  const end = start + length;
  line.replaceChildren(text.slice(0, start), element("mark", "", text.slice(start, end)), text.slice(end));
  marked = { line, start, end };
}

// --- Entries --------------------------------------------------------------

function show(found: Lookup): void {
  back.hidden = history.length < 2;
  results.replaceChildren(...found.entries.map(drawEntry));
  panel.scrollTop = 0;
}

function drawPitch(reading: string, { position, dictionary }: Pitch): HTMLElement {
  const sounds = morae(reading);
  const high = highMorae(sounds.length, position);
  const node = element("span", "pitch");
  node.title = dictionary;
  sounds.forEach((sound, i) => {
    const drops = high[i] && (i + 1 < sounds.length ? !high[i + 1] : dropsAfterEnd(sounds.length, position));
    node.append(element("span", [high[i] && "high", drops && "drop"].filter(Boolean).join(" "), sound));
  });
  if (typeof position === "number") node.append(element("small", "", String(position)));
  return node;
}

function drawEntry(entry: Entry): HTMLElement {
  const head = element("h2", "", entry.expression);
  head.lang = "ja";
  const node = element("article", "", head);
  if (entry.reading !== entry.expression || entry.pitches.length > 0) {
    const reading = element("p", "reading");
    reading.lang = "ja";
    if (entry.pitches.length > 0) reading.append(...entry.pitches.map((pitch) => drawPitch(entry.reading, pitch)));
    else reading.append(entry.reading);
    node.append(reading);
  }
  if (entry.inflections.length > 0) {
    const chain = element("p", "inflections");
    entry.inflections.forEach(({ name, description }, i) => {
      const form = element("span", "", name);
      if (description) form.title = description;
      chain.append(...(i > 0 ? [" › ", form] : [form]));
    });
    node.append(chain);
  }
  if (entry.frequencies.length > 0) {
    node.append(
      element(
        "p",
        "frequencies",
        ...entry.frequencies.map(({ dictionary, value }) => element("span", "", element("b", "", dictionary), ` ${value}`)),
      ),
    );
  }
  for (const definition of entry.definitions) {
    const body = element("div", "definition");
    body.dataset.dictionary = definition.dictionaryId;
    // Jitendex and similar mark common words with symbols that mean little here.
    const tags = definition.tags.filter((tag) => /^[\p{L}\p{N}]/u.test(tag));
    if (tags.length > 0) body.append(element("p", "tags", ...tags.map((tag) => element("span", "", tag))));
    body.append(glossary(definition.glossary, (word) => void follow(word)));
    node.append(body);
  }
  return node;
}
