import type { Cue } from "../shared/protocol.ts";
import { words } from "./dictionary/lookup.ts";
import type { Dictionary } from "./dictionary/store.ts";

/** Where in a line a word is: its start and its length. */
export type Range = [start: number, length: number];

/** Lines split before others get a turn: following the TV mustn't wait. */
const BATCH = 20;

/** Particles, endings and numbers: marking them would only be noise. */
const NOT_WORTH_MARKING = /^(\p{Script=Hiragana}{1,2}|[\p{N}]+)$/u;

/** For each line, the words that are not among the studied ones. */
export async function unstudied(
  dictionaries: readonly Dictionary[],
  cues: Cue[],
  studied: ReadonlySet<string>,
): Promise<Range[][]> {
  const marked: Range[][] = [];
  for (const [number, { text }] of cues.entries()) {
    if (number % BATCH === BATCH - 1) await new Promise(setImmediate);
    const ranges: Range[] = [];
    let offset = 0;
    for (const line of text.split("\n")) {
      for (const { start, length, forms } of words(dictionaries, line)) {
        const surface = line.slice(start, start + length);
        if (NOT_WORTH_MARKING.test(surface) || [surface, ...forms].some((form) => studied.has(form))) continue;
        ranges.push([offset + start, length]);
      }
      offset += line.length + 1;
    }
    marked.push(ranges);
  }
  return marked;
}
