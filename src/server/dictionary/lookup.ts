import type { Entry, Lookup } from "../../shared/dictionary.ts";
import { japaneseTransforms } from "../yomitan/japanese-transforms.js";
import { LanguageTransformer, type TransformedText } from "../yomitan/language-transformer.js";
import type { Dictionary, TermRow } from "./store.ts";

const MAX_LENGTH = 24;
const MAX_ENTRIES = 8;
const MAX_EARLIER_STARTS = 6;

const transformer = new LanguageTransformer();
transformer.addDescriptor(japaneseTransforms);
const segmenter = new Intl.Segmenter("ja", { granularity: "word" });

const JAPANESE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー々〆\p{L}\p{N}]/u;

export const toHiragana = (text: string) =>
  text.replace(/[ァ-ヶ]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0x60));

/** Other ways the same word may be written in a dictionary. */
function variants(text: string): string[] {
  const normal = text.normalize("NFKC"); // half-width katakana, full-width letters
  const hiragana = toHiragana(normal);
  // すごーい and すっっごい
  const calm = hiragana.replace(/[ー〜~]+/g, "").replace(/っ+/g, "っ");
  return [...new Set([text, normal, hiragana, calm])].filter(Boolean);
}

interface Candidate {
  length: number;
  form: TransformedText;
}

interface Match {
  dictionary: Dictionary;
  order: number;
  row: TermRow;
  candidate: Candidate;
  /** Shown last: it probably isn't what the line says. */
  unlikely: boolean;
}

function better(a: Candidate, b: Candidate): number {
  return b.length - a.length || a.form.trace.length - b.form.trace.length;
}

/** Every dictionary word that the text could start with, the best match first. */
function scan(dictionaries: readonly Dictionary[], text: string): Match[] {
  const candidates = new Map<string, Candidate[]>();
  let length = 0;
  for (const char of text) {
    if (length + char.length > MAX_LENGTH || !JAPANESE.test(char)) break;
    length += char.length;
    for (const variant of variants(text.slice(0, length))) {
      for (const form of transformer.transform(variant)) {
        if (!form.text) continue;
        const known = candidates.get(form.text);
        if (known) known.push({ length, form });
        else candidates.set(form.text, [{ length, form }]);
      }
    }
  }
  if (candidates.size === 0) return [];
  for (const list of candidates.values()) list.sort(better);

  const words = [...candidates.keys()];
  const matches: Match[] = [];
  dictionaries.forEach((dictionary, order) => {
    if (dictionary.info.terms === 0) return;
    for (const row of dictionary.find(words)) {
      const conditions = transformer.getConditionFlagsFromPartsOfSpeech(row.rules.split(" "));
      const fits = ({ form }: Candidate) =>
        LanguageTransformer.conditionsMatch(form.conditions, conditions) || !dictionary.info.has_rules;
      const found = [candidates.get(row.expression)?.find(fits), candidates.get(row.reading)?.find(fits)]
        .filter((candidate) => candidate !== undefined)
        .sort(better)[0];
      if (found) matches.push({ dictionary, order, row, candidate: found, unlikely: false });
    }
  });
  return matches.sort(
    (a, b) =>
      better(a.candidate, b.candidate) ||
      Number(b.row.expression === b.candidate.form.text) - Number(a.row.expression === a.candidate.form.text) ||
      a.order - b.order ||
      b.row.score - a.row.score,
  );
}

/** Whether several words only happen to sound like one, as は and いい do like 廃位. */
function isCoincidence({ row, candidate }: Match, wordLength: number): boolean {
  const { text, trace } = candidate.form;
  return candidate.length > wordLength && trace.length === 0 && row.expression !== text;
}

interface Frequency {
  value?: number;
  displayValue?: string;
}

function readFrequency(data: unknown): { reading: string | null; text: string; value: number | null } {
  let reading: string | null = null;
  let frequency = data;
  if (typeof data === "object" && data !== null && "frequency" in data) {
    reading = (data as { reading?: string }).reading ?? null;
    frequency = data.frequency;
  }
  if (typeof frequency === "object" && frequency !== null) {
    const { value, displayValue } = frequency as Frequency;
    return { reading, text: displayValue ?? String(value ?? ""), value: value ?? null };
  }
  const digits = /\d+/.exec(String(frequency))?.[0];
  return { reading, text: String(frequency ?? ""), value: digits ? Number(digits) : null };
}

const sameReading = (a: string, b: string) => toHiragana(a) === toHiragana(b);

/** Adds frequencies and pitch accents. Returns a rank for each entry, where lower is more common. */
function addMeta(dictionaries: readonly Dictionary[], entries: Entry[]): Map<Entry, number> {
  const ranks = new Map<Entry, number>();
  const words = [...new Set(entries.map((entry) => entry.expression))];
  for (const dictionary of dictionaries) {
    if (dictionary.info.meta === 0) continue;
    const { title, frequency_mode } = dictionary.info;
    for (const row of dictionary.meta(words)) {
      const data: unknown = JSON.parse(row.data);
      for (const entry of entries) {
        if (entry.expression !== row.expression) continue;
        if (row.mode === "freq") {
          const { reading, text, value } = readFrequency(data);
          if (!text || (reading && !sameReading(reading, entry.reading))) continue;
          entry.frequencies.push({ dictionary: title, value: text });
          if (value !== null) {
            const rank = frequency_mode === "occurrence-based" ? -value : value;
            // Different dictionaries count differently, so only the first one ranks.
            if (!ranks.has(entry)) ranks.set(entry, rank);
          }
        } else {
          const { reading, pitches } = data as { reading: string; pitches: { position: number | string }[] };
          if (!sameReading(reading, entry.reading)) continue;
          for (const { position } of pitches) {
            const known = entry.pitches.some((pitch) => pitch.position === position);
            if (!known) entry.pitches.push({ dictionary: title, position });
          }
        }
      }
    }
  }
  return ranks;
}

function toEntries(dictionaries: readonly Dictionary[], matches: Match[]): Entry[] {
  const groups = new Map<string, Match[]>();
  for (const match of matches) {
    const key = `${match.row.expression}\n${match.row.reading}`;
    const group = groups.get(key);
    if (group) group.push(match);
    else if (groups.size < MAX_ENTRIES * 3) groups.set(key, [match]);
  }
  const drafts = [...groups.values()].map((group) => {
    const { row, candidate } = group[0]!;
    const entry: Entry = {
      expression: row.expression,
      reading: row.reading,
      length: candidate.length,
      inflections: transformer.getUserFacingInflectionRules(candidate.form.trace.map((frame) => frame.transform)),
      definitions: [],
      frequencies: [],
      pitches: [],
    };
    return { entry, group };
  });
  const ranks = addMeta(dictionaries, drafts.map(({ entry }) => entry));
  const rank = (entry: Entry) => ranks.get(entry) ?? Infinity;
  drafts.sort((a, b) => {
    const [first, second] = [a.group[0]!, b.group[0]!];
    const exact = ({ row, candidate }: Match) => Number(row.expression === candidate.form.text);
    const [x, y] = [rank(a.entry), rank(b.entry)];
    return Number(first.unlikely) - Number(second.unlikely) || better(first.candidate, second.candidate) || exact(second) - exact(first) || (x === y ? 0 : x - y);
  });
  return drafts.slice(0, MAX_ENTRIES).map(({ entry, group }) => {
    group.sort((a, b) => a.order - b.order || b.row.score - a.row.score);
    for (const { dictionary, row } of group) {
      const { tags, glossary } = dictionary.content(row.id);
      entry.definitions.push({
        dictionaryId: dictionary.id,
        tags: tags.split(" ").filter(Boolean),
        glossary: JSON.parse(glossary) as unknown[],
      });
    }
    return entry;
  });
}

/** A word of a line, and the dictionary forms it could be. */
export interface Word {
  start: number;
  length: number;
  forms: string[];
}

/** Splits one line into the words a dictionary knows, taking the longest from each place. */
export function words(dictionaries: readonly Dictionary[], line: string): Word[] {
  const found: Word[] = [];
  let end = 0;
  for (const { index, segment, isWordLike } of segmenter.segment(line)) {
    if (index < end || !isWordLike) continue;
    const all = scan(dictionaries, line.slice(index));
    const likely = all.filter((match) => !isCoincidence(match, segment.length));
    const matches = likely.length > 0 ? likely : all;
    if (matches.length === 0) continue;
    const length = Math.max(...matches.map((match) => match.candidate.length));
    const forms = matches.filter((match) => match.candidate.length === length).map((match) => match.row.expression);
    found.push({ start: index, length, forms: [...new Set(forms)] });
    end = index + length;
  }
  return found;
}

/**
 * Finds the word at `index`. A tap often lands in the middle of a word, so
 * this also tries earlier word boundaries, and keeps the longest match that
 * covers the whole tapped part. `exact` starts at `index` and nowhere else.
 */
export function lookup(
  dictionaries: readonly Dictionary[],
  text: string,
  index: number,
  exact = false,
): Lookup | null {
  const lineStart = text.lastIndexOf("\n", index - 1) + 1;
  const line = text.slice(lineStart).split("\n", 1)[0]!;
  const at = index - lineStart;
  let best: { start: number; matches: Match[] } | null = null;

  if (!exact) {
    const segments = [...segmenter.segment(line)];
    const tapped = segments.findIndex((segment) => at < segment.index + segment.segment.length);
    if (tapped < 0) return null;
    const end = segments[tapped]!.index + segments[tapped]!.segment.length;
    for (let i = tapped; i >= 0 && i > tapped - MAX_EARLIER_STARTS; i--) {
      if (!segments[i]!.isWordLike) break;
      const start = segments[i]!.index;
      const wordLength = segments[i]!.segment.length;
      const all = scan(dictionaries, line.slice(start));
      const likely = all.filter((match) => !isCoincidence(match, wordLength));
      for (const match of all) match.unlikely = likely.length > 0 && !likely.includes(match);
      const matches = all.sort((a, b) => Number(a.unlikely) - Number(b.unlikely));
      const length = matches[0]?.candidate.length ?? 0;
      if (start + length >= end && length >= (best?.matches[0]!.candidate.length ?? 0)) best = { start, matches };
      // Endings belong to the word before them, but the 天気 in いい天気 stands alone.
      const previous = segments[i - 1]?.segment ?? "";
      if (!/^\p{Script=Hiragana}/u.test(line.slice(start)) && /^\p{Script=Hiragana}+$/u.test(previous)) break;
    }
  }
  if (!best) {
    const matches = scan(dictionaries, line.slice(at));
    if (matches.length === 0) return null;
    best = { start: at, matches };
  }
  return {
    start: lineStart + best.start,
    length: best.matches[0]!.candidate.length,
    entries: toEntries(dictionaries, best.matches),
  };
}
