import { toHiragana } from "../dictionary/lookup.ts";

const KANJI = /[\p{Script=Han}々〆ヶ]+/gu;

/** Anki's notation for furigana: 食[た]べる. A space separates the kanji from text before them. */
export function furigana(word: string, reading: string): string {
  const runs = word.match(KANJI);
  if (!runs || !reading) return word;
  // The kana of the word say which part of the reading belongs to which kanji.
  const pattern = word.split(KANJI).map((kana) => toHiragana(kana).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("(.+?)");
  const parts = new RegExp(`^${pattern}$`, "u").exec(toHiragana(reading))?.slice(1);
  if (!parts) return `${word}[${reading}]`;
  let i = 0;
  return word.replace(KANJI, (run, at: number) => `${at > 0 ? " " : ""}${run}[${parts[i++]}]`);
}

/** Furigana for a conjugated form, when its kanji are read as in the dictionary form. */
export function furiganaInText(surface: string, word: string, reading: string): string {
  const head = /^.*[\p{Script=Han}々〆ヶ]/u.exec(word)?.[0];
  // 来る is read く, き or こ.
  if (!head || !surface.startsWith(head) || (word.endsWith("来る") && surface !== word)) return surface;
  const marked = furigana(word, reading);
  return marked.slice(0, marked.lastIndexOf("]") + 1) + surface.slice(head.length);
}
