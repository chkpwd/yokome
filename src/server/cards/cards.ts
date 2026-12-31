import { createHash } from "node:crypto";
import type { CardRequest, CardState, MadeCard } from "../../shared/cards.ts";
import type { Entry } from "../../shared/dictionary.ts";
import type { Cue } from "../../shared/protocol.ts";
import { quote, type Anki } from "./anki.ts";
import { audioClip, still, type Source } from "./clip.ts";
import { furigana, furiganaInText } from "./furigana.ts";
import { escapeHtml, meaning } from "./meaning.ts";

/** Which field of the note type holds what. The defaults are those of Kaishi 1.5k. */
const FIELDS = {
  word: "Word",
  reading: "Word Reading",
  meaning: "Word Meaning",
  wordFurigana: "Word Furigana",
  sentence: "Sentence",
  sentenceFurigana: "Sentence Furigana",
  audio: "Sentence Audio",
  wordAudio: "Word Audio",
  picture: "Picture",
  source: "Notes",
  pitch: "Pitch Accent",
  frequency: "Frequency",
};
type Content = Record<keyof typeof FIELDS, string>;

export interface CardSettings {
  deck: string;
  noteType: string;
  /** Copied to make the note type the first time. */
  copyFrom: string;
  fields?: Partial<Record<keyof typeof FIELDS, string>>;
  /** How long after the last card to sync with AnkiWeb, or null for never. */
  syncAfterMs: number | null;
  /** Fetches a recording of the word, or leaves cards without one. */
  wordAudio?: (word: string, reading: string) => Promise<Buffer | null>;
}

export interface Scene {
  /** Names the media files. */
  itemId: string;
  source: Source;
  audioTrack: number;
  /** Such as "Aggretsuko · S1 E2". */
  title: string;
  cues: Cue[];
}

const STUDIED_FOR_MS = 5 * 60_000;

/** The sound of a line often starts a little before its subtitle. */
const MARGIN_MS = 250;

export function describeTime(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

export function fill(
  entry: Entry,
  lines: string,
  request: Pick<CardRequest, "start" | "length">,
  media: { audio: string; picture: string; source: string; wordAudio?: string },
): Content {
  const html = (text: string) => escapeHtml(text).replace(/\n/g, "<br>");
  const before = html(lines.slice(0, request.start));
  const surface = lines.slice(request.start, request.start + request.length);
  const after = html(lines.slice(request.start + request.length));
  // A word reached through a link in a definition isn't in the line.
  const bold = (text: string) => (text ? `<b>${html(text)}</b>` : "");
  return {
    word: escapeHtml(entry.expression),
    reading: escapeHtml(entry.reading),
    meaning: entry.definitions.map(({ glossary }) => meaning(glossary)).find(Boolean) ?? "",
    wordFurigana: escapeHtml(furigana(entry.expression, entry.reading)),
    sentence: before + bold(surface) + after,
    sentenceFurigana: before + bold(furiganaInText(surface, entry.expression, entry.reading)) + after,
    audio: `[sound:${media.audio}]`,
    wordAudio: media.wordAudio ? `[sound:${media.wordAudio}]` : "",
    picture: `<img src="${media.picture}">`,
    source: escapeHtml(media.source),
    pitch: entry.pitches.map(({ position }) => escapeHtml(`${entry.reading} [${position}]`)).join(", "),
    frequency: escapeHtml(entry.frequencies[0]?.value ?? ""),
  };
}

export class DuplicateError extends Error {}

/** The text of a field, without the markup that `fill` gave it. */
export const plainText = (html: string) =>
  html
    .replace(/<br\s*\/?>/g, " ")
    .replace(/<[^>]*>/g, "")
    .replace(/&(lt|gt|quot|amp);/g, (_, name: "lt" | "gt" | "quot" | "amp") => ({ lt: "<", gt: ">", quot: '"', amp: "&" })[name]);

interface NoteInfo {
  noteId: number;
  modelName: string;
  fields: Record<string, { value: string }>;
}

export class Cards {
  readonly #anki: Anki;
  readonly #settings: CardSettings;
  readonly #fields: typeof FIELDS;
  /** One card at a time, so that two quick taps can't make the same one. */
  #last: Promise<unknown> = Promise.resolve();
  #sync: NodeJS.Timeout | null = null;

  constructor(anki: Anki, settings: CardSettings) {
    this.#anki = anki;
    this.#settings = settings;
    this.#fields = { ...FIELDS, ...settings.fields };
  }

  async check(words: { word: string; reading: string }[]): Promise<CardState[]> {
    if (words.length === 0) return [];
    const { noteType, copyFrom } = this.#settings;
    const types = [...new Set([noteType, copyFrom])].map((name) => quote("note", name)).join(" or ");
    const searches = words.map(({ word }) => quote(this.#fields.word, escapeHtml(word))).join(" or ");
    const ids = await this.#anki.call<number[]>("findNotes", { query: `(${types}) (${searches})` });
    const notes = ids.length > 0 ? await this.#anki.call<NoteInfo[]>("notesInfo", { notes: ids }) : [];
    const value = (note: NoteInfo, field: string) => note.fields[field]?.value ?? "";
    return words.map(({ word, reading }) => {
      const same = notes.filter((note) => {
        const known = value(note, this.#fields.reading);
        return value(note, this.#fields.word) === escapeHtml(word) && (!known || known === escapeHtml(reading));
      });
      if (same.some((note) => note.modelName === noteType)) return "made";
      return same.length > 0 ? "known" : "none";
    });
  }

  #studied: { atMs: number; words: Promise<Set<string>> } | null = null;

  /** The words whose card has been studied, in its own note type or the one it copies. Kept for a while. */
  studied(nowMs = Date.now()): Promise<Set<string>> {
    if (this.#studied && nowMs - this.#studied.atMs < STUDIED_FOR_MS) return this.#studied.words;
    const words = this.#readStudied();
    this.#studied = { atMs: nowMs, words };
    words.catch(() => (this.#studied = null));
    return words;
  }

  async #readStudied(): Promise<Set<string>> {
    const { noteType, copyFrom } = this.#settings;
    const types = [...new Set([noteType, copyFrom])].map((name) => quote("note", name)).join(" or ");
    const ids = await this.#anki.call<number[]>("findNotes", { query: `(${types}) -is:new` });
    const notes = ids.length > 0 ? await this.#anki.call<NoteInfo[]>("notesInfo", { notes: ids }) : [];
    return new Set(notes.map((note) => plainText(note.fields[this.#fields.word]?.value ?? "")).filter(Boolean));
  }

  /** The cards made today, newest first. Anki decides when a day starts. */
  async today(): Promise<MadeCard[]> {
    const query = `${quote("note", this.#settings.noteType)} tag:yokome added:1`;
    const ids = await this.#anki.call<number[]>("findNotes", { query });
    const notes = ids.length > 0 ? await this.#anki.call<NoteInfo[]>("notesInfo", { notes: ids }) : [];
    const value = (note: NoteInfo, field: string) => plainText(note.fields[field]?.value ?? "");
    return notes
      .map((note) => ({ id: note.noteId, word: value(note, this.#fields.word), sentence: value(note, this.#fields.sentence) }))
      .sort((a, b) => b.id - a.id);
  }

  /** Deletes a card, but only one that is in today's list. False when it isn't. */
  remove(id: number): Promise<boolean> {
    const removing = this.#last.then(async () => {
      if (!(await this.today()).some((card) => card.id === id)) return false;
      await this.#anki.call("deleteNotes", { notes: [id] });
      this.#syncLater();
      return true;
    });
    this.#last = removing.catch(() => {});
    return removing;
  }

  make(entry: Entry, scene: Scene, request: CardRequest): Promise<void> {
    const making = this.#last.then(() => this.#make(entry, scene, request));
    this.#last = making.catch(() => {});
    return making;
  }

  async #make(entry: Entry, scene: Scene, request: CardRequest): Promise<void> {
    const [state] = await this.check([{ word: entry.expression, reading: entry.reading }]);
    if (state === "made") throw new DuplicateError();
    const fieldNames = await this.#prepare();

    const startMs = Math.min(...scene.cues.map((cue) => cue.startMs)) + request.offsetMs;
    const endMs = Math.max(...scene.cues.map((cue) => cue.endMs)) + request.offsetMs;
    const [sound, picture, spoken] = await Promise.all([
      audioClip(scene.source, scene.audioTrack, startMs - MARGIN_MS, endMs + MARGIN_MS),
      still(scene.source, (startMs + endMs) / 2),
      this.#settings.wordAudio?.(entry.expression, entry.reading) ?? null,
    ]);
    const name = `yokome-${scene.itemId}-${Math.round(startMs)}`;
    const media = { audio: `${name}.mp3`, picture: `${name}.jpg` };
    await this.#anki.call("storeMediaFile", { filename: media.audio, data: sound.toString("base64") });
    await this.#anki.call("storeMediaFile", { filename: media.picture, data: picture.toString("base64") });
    let wordAudio: string | undefined;
    if (spoken) {
      // Named for the word, so that every card of it shares the file.
      const id = createHash("sha256").update(`${entry.expression}\n${entry.reading}`).digest("hex").slice(0, 16);
      wordAudio = `yokome-word-${id}.mp3`;
      await this.#anki.call("storeMediaFile", { filename: wordAudio, data: spoken.toString("base64") });
    }

    const lines = scene.cues.map((cue) => cue.text).join("\n");
    const content = fill(entry, lines, request, { ...media, wordAudio, source: `${scene.title} · ${describeTime(startMs)}` });
    const fields: Record<string, string> = {};
    for (const [role, field] of Object.entries(this.#fields)) {
      if (fieldNames.includes(field)) fields[field] = content[role as keyof Content];
    }
    await this.#anki.call("addNote", {
      note: {
        deckName: this.#settings.deck,
        modelName: this.#settings.noteType,
        fields,
        tags: ["yokome"],
        // Checked above, where words with another reading count as different.
        options: { allowDuplicate: true },
      },
    });
    this.#syncLater();
  }

  /** Makes the deck and the note type if they're missing. Returns the names of the fields. */
  async #prepare(): Promise<string[]> {
    const { deck, noteType, copyFrom } = this.#settings;
    await this.#anki.call("createDeck", { deck });
    const types = await this.#anki.call<string[]>("modelNames");
    if (!types.includes(noteType)) {
      if (!types.includes(copyFrom)) throw new Error(`Anki has no note type called ${noteType} or ${copyFrom}`);
      const modelName = copyFrom;
      const inOrderFields = await this.#anki.call<string[]>("modelFieldNames", { modelName });
      const { css } = await this.#anki.call<{ css: string }>("modelStyling", { modelName });
      const templates = await this.#anki.call<Record<string, { Front: string; Back: string }>>("modelTemplates", { modelName });
      const cardTemplates = Object.entries(templates).map(([Name, sides]) => ({ Name, ...sides }));
      await this.#anki.call("createModel", { modelName: noteType, inOrderFields, css, isCloze: false, cardTemplates });
    }
    return this.#anki.call<string[]>("modelFieldNames", { modelName: noteType });
  }

  /** Anki answers nobody during a sync, so this waits until no more cards come. */
  #syncLater(): void {
    const { syncAfterMs } = this.#settings;
    if (syncAfterMs === null) return;
    if (this.#sync) clearTimeout(this.#sync);
    this.#sync = setTimeout(() => {
      this.#last = this.#last
        .then(() => this.#anki.call("sync"))
        .catch((error: Error) => console.error("Anki sync:", error.message));
    }, syncAfterMs);
    this.#sync.unref();
  }
}
