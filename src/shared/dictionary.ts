/** Dictionary messages between the server and the phone. */

export interface DictionaryInfo {
  id: string;
  title: string;
  terms: number;
  /** Entries that hold pitch accents or frequencies. */
  meta: number;
}

export interface Import {
  id: string;
  name: string;
  state: "waiting" | "importing" | "failed";
  /** From 0 to 1. */
  progress: number;
  error: string | null;
}

export interface DictionaryList {
  /** In the order that their definitions are shown. */
  dictionaries: DictionaryInfo[];
  imports: Import[];
}

export interface Definition {
  dictionaryId: string;
  tags: string[];
  /** Yomitan glossary items: strings, structured content and so on. */
  glossary: unknown[];
}

export interface Pitch {
  dictionary: string;
  /** The mora after which the pitch drops, or a pattern such as "LHHL". */
  position: number | string;
}

export interface Entry {
  expression: string;
  reading: string;
  /** How many characters of the line this entry covers. */
  length: number;
  /** The forms that lead from the dictionary form to the text, in that order. */
  inflections: { name: string; description?: string }[];
  definitions: Definition[];
  frequencies: { dictionary: string; value: string }[];
  pitches: Pitch[];
}

export interface Lookup {
  /** Where the word starts in the text. */
  start: number;
  length: number;
  entries: Entry[];
}
