import { $, button, element } from "./dom.ts";
import { formatTime } from "./cues.ts";

/** A line put aside while watching, to look at afterwards. Kept in this browser. */
export interface SavedLine {
  line: string;
  itemId: string;
  title: string;
  /** When the line starts in the subtitle track. */
  atMs: number;
}

const KEY = "yokome-saved-lines";
export const MOST = 500;

const same = (a: SavedLine, b: SavedLine) => a.itemId === b.itemId && a.atMs === b.atMs && a.line === b.line;

export const isSaved = (list: SavedLine[], line: SavedLine) => list.some((other) => same(other, line));

/** Newest first. Lines that are all saved already are taken out, otherwise the missing ones are added. */
export function toggled(list: SavedLine[], lines: SavedLine[]): SavedLine[] {
  const missing = lines.filter((line) => !isSaved(list, line));
  if (missing.length === 0) return list.filter((line) => !isSaved(lines, line));
  return [...missing, ...list].slice(0, MOST);
}

/** One group for each video, the last one saved from first, with its lines in the order they are said. */
export function byVideo(list: SavedLine[]): SavedLine[][] {
  const groups = new Map<string, SavedLine[]>();
  for (const line of list) groups.set(line.itemId, [...(groups.get(line.itemId) ?? []), line]);
  return [...groups.values()].map((lines) => lines.sort((a, b) => a.atMs - b.atMs));
}

const isLine = (item: unknown): item is SavedLine => {
  const { line, itemId, title, atMs } = (item ?? {}) as Record<string, unknown>;
  return [line, itemId, title].every((value) => typeof value === "string") && Number.isFinite(atMs);
};

/** What storage holds, leaving out anything that isn't a line. */
export function parseLines(text: string | null): SavedLine[] {
  try {
    const saved: unknown = JSON.parse(text ?? "[]");
    return Array.isArray(saved) ? saved.filter(isLine).slice(0, MOST) : [];
  } catch {
    return [];
  }
}

function read(): SavedLine[] {
  try {
    return parseLines(localStorage.getItem(KEY));
  } catch {
    return [];
  }
}

interface Options {
  /** Plays a line of the video that is on, given where it starts. */
  play: (atMs: number) => void;
  onChange: () => void;
}

let options: Options;
let saved: SavedLine[] = read();
/** The video that can be jumped around in, if any. */
let playable: string | null = null;

export const lineSaved = (line: SavedLine) => isSaved(saved, line);

function change(next: SavedLine[]): void {
  saved = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(saved));
  } catch {
    // Private browsing can refuse storage. The lines then last until reload.
  }
  drawSaved();
  options.onChange();
}

export function toggleSaved(lines: SavedLine[]): void {
  if (lines.length > 0) change(toggled(saved, lines));
}

/** Lets the lines from the video that is on be played. */
export function setSavedPlayable(itemId: string | null): void {
  if (itemId === playable) return;
  playable = itemId;
  drawSaved();
}

function drawSaved(): void {
  const open = $("saved-open");
  open.textContent = `Saved lines (${saved.length})`;
  open.hidden = saved.length === 0;
  $("saved-clear").hidden = saved.length === 0;
  $("saved-empty").hidden = saved.length > 0;
  $("saved-list").replaceChildren(
    ...byVideo(saved).flatMap((lines) => {
      const list = element("ul", "", ...lines.map(drawLine));
      list.lang = "ja";
      return [element("h3", "", lines[0]!.title), list];
    }),
  );
}

function drawLine(line: SavedLine): HTMLLIElement {
  const play = button("", () => {
    $<HTMLDialogElement>("saved").close();
    options.play(line.atMs);
  }, "play");
  play.append(element("time", "", formatTime(line.atMs)), element("span", "", line.line));
  play.disabled = line.itemId !== playable;
  const remove = button("Remove", () => change(saved.filter((other) => !same(other, line))));
  remove.setAttribute("aria-label", `Remove the line at ${formatTime(line.atMs)}`);
  return element("li", "", play, remove);
}

export function setUpSaved(given: Options): void {
  options = given;
  const dialog = $<HTMLDialogElement>("saved");
  $("saved-open").addEventListener("click", () => dialog.showModal());
  $("saved-close").addEventListener("click", () => dialog.close());
  $("saved-clear").addEventListener("click", () => {
    if (confirm("Forget all saved lines?")) change([]);
  });
  drawSaved();
}
