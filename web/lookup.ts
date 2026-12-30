import type { Entry, Lookup, Pitch } from "../src/shared/dictionary.ts";
import { addCardButtons, type Scene } from "./cards.ts";
import { $, button, element, getJson } from "./dom.ts";
import { glossary } from "./glossary.ts";
import { loadWords, saveWords, withWord, type Looked } from "./history.ts";
import { dropsAfterEnd, highMorae, morae } from "./pitch.ts";

const panel = $("lookup");
const results = $("results");
const back = $<HTMLButtonElement>("lookup-back");
const words = $("words");

interface Options {
  /** Whether any dictionary has been added. */
  ready: () => boolean;
  addDictionary: () => void;
  /** Underlines a part of the line being looked up. */
  mark: (start: number, end: number) => void;
  /** A word from the list of earlier ones is being shown again. */
  onReopen: () => void;
  /** Plays a line of the video that is on, given where it starts. */
  play: (atMs: number) => void;
  onClose: (resume: boolean) => void;
}

/** A looked up word, and where it came from. */
interface Shown {
  found: Lookup;
  scene: Scene | null;
  /** False for a word reached through a link in a definition. */
  inLine: boolean;
}

let options: Options;
let current: { text: string; start: number; end: number } | null = null;
let history: Shown[] = [];
let request = 0;
let saved: Looked[] = loadWords();
/** Words of this visit, which can still have a card made. */
const visit = new Map<string, Shown>();
/** The video that can be jumped around in, if any. */
let playable: string | null = null;

export function setUpLookup(given: Options): void {
  options = given;
  $("lookup-close").addEventListener("click", () => closeLookup(true));
  back.addEventListener("click", () => {
    history.pop();
    show(history.at(-1)!);
  });
  $("words-clear").addEventListener("click", () => {
    if (!confirm("Forget all looked up words?")) return;
    saved = [];
    visit.clear();
    saveWords(saved);
    drawWords();
  });
  drawWords();
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !document.querySelector("dialog[open]")) closeLookup(true);
  });
}

export const lookupOpen = () => !panel.hidden;

export function closeLookup(resume: boolean): void {
  if (panel.hidden) return;
  request++;
  panel.hidden = true;
  current = null;
  options.onClose(resume);
}

/** The position in the line of the character that was tapped. */
export function tappedIndex(line: HTMLElement, { clientX: x, clientY: y }: MouseEvent): number | null {
  if (!getSelection()?.isCollapsed) return null; // selecting text, not tapping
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

/** Where a tapped line comes from, to remember with the word. */
export type Origin = Pick<Looked, "itemId" | "title" | "atMs">;

export async function lookUp(text: string, index: number, scene: Scene | null, origin: Origin | null): Promise<void> {
  // A second tap on the same word asks for exactly the part that was tapped.
  const again = current?.text === text && index >= current.start && index < current.end;
  const mine = ++request;
  history = [];
  if (panel.hidden) results.replaceChildren();
  back.hidden = true;
  panel.hidden = false;
  if (!options.ready()) {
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
    const start = found?.start ?? index;
    current = { text, start, end: start + (found?.length ?? 1) };
    options.mark(current.start, current.end);
    if (found) {
      const shown = { found, scene, inLine: true };
      history = [shown];
      if (origin) remember(shown, text, origin);
      show(shown);
    } else message("No dictionary has this word.");
  } catch {
    if (mine === request) message("Couldn't look this up. Try again.");
  }
}

function remember(shown: Shown, line: string, origin: Origin): void {
  const [entry] = shown.found.entries;
  if (!entry) return;
  visit.set(entry.expression, shown);
  saved = withWord(saved, { word: entry.expression, reading: entry.reading, line, ...origin });
  saveWords(saved);
  drawWords();
}

/** Lets the words from the video that is on be played from. */
export function setPlayable(itemId: string | null): void {
  if (itemId === playable) return;
  playable = itemId;
  drawWords();
}

/** The list beside the script on wide screens, newest first. */
function drawWords(): void {
  words.querySelector("p")!.hidden = saved.length > 0;
  $("words-clear").hidden = saved.length === 0;
  words.querySelector("ul")!.replaceChildren(
    ...saved.map((looked) => {
      const again = button(looked.word, () => void reopen(looked));
      if (looked.reading !== looked.word) again.append(element("small", "", looked.reading));
      again.title = `${looked.title}\n${looked.line}`;
      const item = element("li", "", again);
      if (looked.itemId === playable) {
        const play = button("▶", () => options.play(looked.atMs), "play-line");
        play.setAttribute("aria-label", `Play the line with ${looked.word}`);
        item.append(play);
      }
      return item;
    }),
  );
}

async function reopen(looked: Looked): Promise<void> {
  options.onReopen();
  const mine = ++request;
  panel.hidden = false;
  let shown = visit.get(looked.word);
  if (!shown) {
    history = [];
    back.hidden = true;
    results.replaceChildren();
    try {
      const found = await getJson<Lookup | null>(`/api/lookup?${new URLSearchParams({ text: looked.word, exact: "1" })}`);
      if (mine !== request) return;
      if (!found) return message("No dictionary has this word.");
      shown = { found, scene: null, inLine: false };
    } catch {
      if (mine === request) message("Couldn't look this up. Try again.");
      return;
    }
  }
  history = [shown];
  show(shown);
}

async function follow(word: string): Promise<void> {
  const mine = ++request;
  try {
    const found = await getJson<Lookup | null>(`/api/lookup?${new URLSearchParams({ text: word, exact: "1" })}`);
    if (mine !== request || !found) return;
    const shown = { found, scene: history.at(-1)?.scene ?? null, inLine: false };
    history.push(shown);
    show(shown);
  } catch {
    // The link stays on screen, so it can be tapped again.
  }
}

function message(text: string): void {
  results.replaceChildren(element("p", "message", text));
}

// --- Entries --------------------------------------------------------------

function show({ found, scene, inLine }: Shown): void {
  back.hidden = history.length < 2;
  const drawn = found.entries.map((entry) => {
    const place = element("p", "card");
    const node = drawEntry(entry, place);
    return { entry, place, node, start: inLine ? found.start : 0, length: inLine ? entry.length : 0 };
  });
  results.replaceChildren(...drawn.map(({ node }) => node));
  panel.scrollTop = 0;
  if (scene) void addCardButtons(drawn, scene);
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

function drawEntry(entry: Entry, card: HTMLElement): HTMLElement {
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
  node.append(card);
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
