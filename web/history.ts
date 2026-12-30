/** Words that were looked up, kept in this browser. */
export interface Looked {
  word: string;
  reading: string;
  /** The text it was found in. */
  line: string;
  itemId: string;
  title: string;
  /** When the line starts in the subtitle track. */
  atMs: number;
}

const KEY = "yokome-words";
export const MOST = 200;

/** Newest first. A word looked up again moves to the top, with where it was found this time. */
export function withWord(list: Looked[], looked: Looked): Looked[] {
  return [looked, ...list.filter((other) => other.word !== looked.word)].slice(0, MOST);
}

const isLooked = (item: unknown): item is Looked => {
  const { word, reading, line, itemId, title, atMs } = (item ?? {}) as Record<string, unknown>;
  return [word, reading, line, itemId, title].every((value) => typeof value === "string") && Number.isFinite(atMs);
};

/** What storage holds, leaving out anything that isn't a word. */
export function parseWords(text: string | null): Looked[] {
  try {
    const saved: unknown = JSON.parse(text ?? "[]");
    return Array.isArray(saved) ? saved.filter(isLooked).slice(0, MOST) : [];
  } catch {
    return [];
  }
}

export function loadWords(): Looked[] {
  try {
    return parseWords(localStorage.getItem(KEY));
  } catch {
    return [];
  }
}

export function saveWords(list: Looked[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    // Private browsing can refuse storage. The words then last until reload.
  }
}
