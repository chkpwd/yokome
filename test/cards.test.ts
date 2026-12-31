import { describe, expect, it, vi } from "vitest";
import type { Anki } from "../src/server/cards/anki.ts";
import { quote } from "../src/server/cards/anki.ts";
import { Cards, fill, plainText } from "../src/server/cards/cards.ts";
import { furigana, furiganaInText } from "../src/server/cards/furigana.ts";
import { meaning } from "../src/server/cards/meaning.ts";
import { japaneseAudio } from "../src/server/jellyfin.ts";
import type { Entry } from "../src/shared/dictionary.ts";

const entry = (expression: string, reading: string, glossary: unknown[] = ["meaning"]): Entry => ({
  expression,
  reading,
  length: expression.length,
  inflections: [],
  definitions: [{ dictionaryId: "d", tags: [], glossary }],
  frequencies: [],
  pitches: [],
});

describe("furigana", () => {
  it.each([
    ["天気", "てんき", "天気[てんき]"],
    ["食べる", "たべる", "食[た]べる"],
    ["お母さん", "おかあさん", "お 母[かあ]さん"],
    ["取り出す", "とりだす", "取[と]り 出[だ]す"],
    ["ほら", "ほら", "ほら"],
    ["消しゴム", "けしごむ", "消[け]しゴム"],
    ["今日", "", "今日"],
  ])("marks %s", (word, reading, marked) => expect(furigana(word, reading)).toBe(marked));

  it("keeps the ending of a conjugated form", () => {
    expect(furiganaInText("行きましょう", "行く", "いく")).toBe("行[い]きましょう");
    expect(furiganaInText("取り出した", "取り出す", "とりだす")).toBe("取[と]り 出[だ]した");
  });

  it("leaves out readings it can't be sure of", () => {
    expect(furiganaInText("来ます", "来る", "くる")).toBe("来ます");
    expect(furiganaInText("いきます", "行く", "いく")).toBe("いきます");
  });
});

describe("meaning", () => {
  const sense = (...words: string[]) => ({
    tag: "li",
    content: [
      { tag: "ul", data: { content: "glossary" }, content: words.map((content) => ({ tag: "li", content })) },
      { tag: "div", data: { content: "extra-info" }, content: "An example." },
    ],
  });

  it("takes only the translations from Jitendex", () => {
    const content = [{ tag: "span", content: "noun" }, { tag: "ol", content: [sense("weather"), sense("fair weather", "fine weather")] }];
    expect(meaning([{ type: "structured-content", content }])).toBe("1. weather<br>2. fair weather, fine weather");
  });

  it("reads plain dictionaries and escapes them", () => {
    expect(meaning(["a <b> & c"])).toBe("a &lt;b&gt; &amp; c");
    expect(meaning([{ type: "structured-content", content: [{ tag: "ruby", content: ["天", { tag: "rt", content: "てん" }] }, "の川"] }])).toBe("天の川");
  });
});

it("finds the Japanese sound, counted within the file", () => {
  const streams = [
    { Index: 0, Type: "Subtitle", Language: "jpn", IsExternal: true },
    { Index: 1, Type: "Video" },
    { Index: 2, Type: "Audio", Language: "eng", IsDefault: true },
    { Index: 3, Type: "Audio", Language: "jpn" },
  ];
  expect(japaneseAudio(streams)).toBe(1);
  expect(japaneseAudio(streams.slice(0, 3))).toBe(0);
  expect(japaneseAudio([])).toBe(0);
});

it("marks the word in the sentence", () => {
  const content = fill(entry("行く", "いく"), "散歩に行きましょう\n<ね>", { start: 3, length: 6 }, {
    audio: "a.mp3", picture: "a.jpg", source: "Show · 1:13",
  });
  expect(content.sentence).toBe("散歩に<b>行きましょう</b><br>&lt;ね&gt;");
  expect(content.sentenceFurigana).toBe("散歩に<b>行[い]きましょう</b><br>&lt;ね&gt;");
  expect(content.audio).toBe("[sound:a.mp3]");
});

it("escapes what Anki's search treats specially", () => {
  expect(quote("Word", 'a*b_"c:')).toBe('"Word:a\\*b\\_\\"c\\:"');
});

describe("which words have cards", () => {
  const note = (modelName: string, word: string, reading: string) => ({
    modelName,
    fields: { Word: { value: word }, "Word Reading": { value: reading } },
  });
  const cards = (notes: unknown[]) => {
    const call = vi.fn(async (action: string) => (action === "findNotes" ? notes.map((_, i) => i) : notes));
    const settings = { deck: "D", noteType: "Yokome", copyFrom: "Kaishi", syncAfterMs: null };
    return new Cards({ call } as unknown as Anki, settings);
  };

  it("tells its own cards from others", async () => {
    const all = cards([note("Yokome", "天気", "てんき"), note("Kaishi", "今日", "きょう")]);
    expect(await all.check([{ word: "天気", reading: "てんき" }, { word: "今日", reading: "きょう" }, { word: "雨", reading: "あめ" }])).toEqual(["made", "known", "none"]);
  });

  it("allows the same spelling with another reading", async () => {
    expect(await cards([note("Yokome", "辛い", "からい")]).check([{ word: "辛い", reading: "つらい" }])).toEqual(["none"]);
  });
});

describe("today's cards", () => {
  const note = (noteId: number, word: string) => ({
    noteId,
    modelName: "Yokome",
    fields: { Word: { value: word }, Sentence: { value: `a &lt;<b>${word}</b><br>b` } },
  });
  const setUp = () => {
    const call = vi.fn(async (action: string, _params?: unknown) =>
      action === "findNotes" ? [1, 2] : action === "notesInfo" ? [note(1, "雨"), note(2, "雪")] : null,
    );
    const settings = { deck: "D", noteType: "Yokome", copyFrom: "Kaishi", syncAfterMs: null };
    return { call, cards: new Cards({ call } as unknown as Anki, settings) };
  };

  it("lists its own cards, newest first, as plain text", async () => {
    const { call, cards } = setUp();
    expect(await cards.today()).toEqual([
      { id: 2, word: "雪", sentence: "a <雪 b" },
      { id: 1, word: "雨", sentence: "a <雨 b" },
    ]);
    expect(call).toHaveBeenCalledWith("findNotes", { query: '"note:Yokome" tag:yokome added:1' });
  });

  it("deletes only a card in that list", async () => {
    const { call, cards } = setUp();
    expect(await cards.remove(99)).toBe(false);
    expect(call).not.toHaveBeenCalledWith("deleteNotes", expect.anything());
    expect(await cards.remove(2)).toBe(true);
    expect(call).toHaveBeenCalledWith("deleteNotes", { notes: [2] });
  });

  it("does not unescape twice", () => {
    expect(plainText("&amp;lt;")).toBe("&lt;");
  });
});

it("puts the word's sound in its own field, or leaves it empty", () => {
  const media = { audio: "s.mp3", picture: "p.jpg", source: "x" };
  const content = fill(entry("雨", "あめ"), "雨だ", { start: 0, length: 1 }, { ...media, wordAudio: "w.mp3" });
  expect([content.wordAudio, content.audio]).toEqual(["[sound:w.mp3]", "[sound:s.mp3]"]);
  expect(fill(entry("雨", "あめ"), "雨だ", { start: 0, length: 1 }, media).wordAudio).toBe("");
});
