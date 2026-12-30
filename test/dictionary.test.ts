import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32 } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.ts";
import { importDictionary } from "../src/server/dictionary/import.ts";
import { Library } from "../src/server/dictionary/library.ts";
import { lookup } from "../src/server/dictionary/lookup.ts";
import { Watcher } from "../src/server/watcher.ts";
import { dropsAfterEnd, highMorae, morae } from "../web/pitch.ts";

const noMedia = async () => ({ source: { url: "", headers: {} }, audioTrack: 0 });

/** A zip file without compression. */
function zip(files: Record<string, unknown>): Uint8Array<ArrayBuffer> {
  const parts: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = Buffer.from(typeof content === "string" ? content : JSON.stringify(content));
    const fields = Buffer.alloc(26);
    fields.writeUInt16LE(20, 0);
    fields.writeUInt32LE(crc32(data), 10);
    fields.writeUInt32LE(data.length, 14);
    fields.writeUInt32LE(data.length, 18);
    fields.writeUInt16LE(name.length, 22);
    const local = Buffer.concat([Buffer.from("PK\x03\x04"), fields, Buffer.from(name), data]);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(offset, 10);
    directory.push(Buffer.concat([Buffer.from("PK\x01\x02\x14\x00"), fields, tail, Buffer.from(name)]));
    parts.push(local);
    offset += local.length;
  }
  const central = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.write("PK\x05\x06", "latin1");
  end.writeUInt16LE(directory.length, 8);
  end.writeUInt16LE(directory.length, 10);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...parts, central, end]));
}

const term = (expression: string, reading: string, rules = "", score = 0, meaning = expression) => [
  expression, reading, "", rules, score, [meaning], 1, "",
];
const words = (title: string, ...extra: unknown[][]) =>
  zip({
    "index.json": { title, format: 3, revision: "1" },
    "styles.css": "li { color: red; }",
    "term_bank_1.json": [
      term("食べる", "たべる", "v1", 100, "to eat"),
      term("食", "しょく"),
      term("行く", "いく", "v5"),
      term("来る", "くる", "vk"),
      term("する", "", "vs"),
      term("美味しい", "おいしい", "adj-i"),
      term("言う", "いう", "v5"),
      term("待つ", "まつ", "v5"),
      term("読む", "よむ", "v5"),
      term("飲む", "のむ", "v5"),
      term("いい", "", "adj-i"),
      term("廃位", "はいい"),
      term("は", ""),
      term("走り出す", "はしりだす", "v5"),
      term("出す", "だす", "v5"),
      term("天気", "てんき"),
      term("いい天気", "いいてんき"),
      term("日本", "にほん"),
      term("日本語", "にほんご"),
      term("語", "ご"),
      term("テレビ", ""),
      term("橋", "はし", "", 1),
      term("箸", "はし", "", 2),
      term("たべ", "", "", 0, "not a verb"),
      ...extra,
    ],
  });
const common = zip({
  "index.json": { title: "Common", format: 3, revision: "1", frequencyMode: "rank-based" },
  "term_meta_bank_1.json": [
    ["橋", "freq", { reading: "はし", frequency: { value: 900, displayValue: "900㋕" } }],
    ["箸", "freq", 5000],
    ["橋", "pitch", { reading: "はし", pitches: [{ position: 2 }] }],
    ["箸", "pitch", { reading: "はし", pitches: [{ position: 1 }] }],
    ["橋", "pitch", { reading: "きょう", pitches: [{ position: 0 }] }],
  ],
});

let dir: string;
let library: Library;
const direct = (path: string, out: string, onProgress: (progress: number) => void) =>
  importDictionary(path, out, onProgress);
const stream = (data: Uint8Array<ArrayBuffer>) => new Blob([data]).stream() as never;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "yokome-"));
  library = new Library(dir, direct);
  await library.add("words.zip", stream(words("Words [2026-01-01]")));
  await library.add("common.zip", stream(common));
  await library.idle();
});
afterAll(() => {
  library.close();
  rmSync(dir, { recursive: true });
});

/** Looks up the character in brackets: 食べ[ら]れる. */
function tap(marked: string, exact = false) {
  const index = marked.indexOf("[");
  const text = marked.replace(/[[\]]/g, "");
  const found = lookup(library.dictionaries, text, index, exact);
  return found && { word: text.slice(found.start, found.start + found.length), entries: found.entries };
}

describe("looking up a tapped word", () => {
  it.each([
    ["[食]べた", "食べた", "食べる"],
    ["もう食べ[ち]ゃったの", "食べちゃった", "食べる"],
    ["食べられな[か]った", "食べられなかった", "食べる"],
    ["食べさせ[ら]れました", "食べさせられました", "食べる"],
    ["行[か]なければならない", "行かなければ", "行く"],
    ["行こ[う]ぜ", "行こう", "行く"],
    ["来[な]かった", "来なかった", "来る"],
    ["勉強し[て]います", "しています", "する"],
    ["しな[き]ゃ", "しなきゃ", "する"],
    ["美味し[く]なかったです", "美味しくなかった", "美味しい"],
    ["言わ[れ]たくない", "言われたくない", "言う"],
    ["待っ[て]いられません", "待っていられません", "待つ"],
    ["[読]んでください", "読んで", "読む"],
    ["飲み[す]ぎた", "飲みすぎた", "飲む"],
    ["日本[語]を", "日本語", "日本語"],
    ["走り[出]した", "走り出した", "走り出す"],
    ["いい天[気]ですね", "天気", "天気"],
    ["[ﾃ]ﾚﾋﾞを見る", "ﾃﾚﾋﾞ", "テレビ"],
    ["おい[し]ーい", "おいしーい", "美味しい"],
  ])("%s", (text, word, expression) => {
    const found = tap(text);
    expect(found?.word).toBe(word);
    expect(found?.entries[0]?.expression).toBe(expression);
  });

  it("starts at the tapped character when asked for exactly that", () => {
    expect(tap("日本[語]", true)).toMatchObject({ word: "語" });
  });

  it("doesn't join words that only sound like another one", () => {
    const found = tap("今日[は]いい天気")!;
    expect(found.word).toBe("は");
    expect(found.entries.map((entry) => entry.expression)).toEqual(["は", "廃位"]);
  });

  it("only undoes a conjugation that fits the kind of word", () => {
    const expressions = tap("[食]べて")!.entries.map((entry) => entry.expression);
    expect(expressions).toEqual(["食べる", "食"]);
    expect(tap("[た]べた")!.entries.map((entry) => entry.expression)).toEqual(["食べる", "たべ"]);
  });

  it("names the forms from the dictionary form outwards", () => {
    expect(tap("[食]べなかった")!.entries[0]!.inflections.map(({ name }) => name)).toEqual(["negative", "-た"]);
  });

  it("finds nothing in punctuation and unknown words, and stays on one line", () => {
    expect(tap("[。]食べる")).toBeNull();
    expect(tap("[鑿]")).toBeNull();
    expect(tap("[食]\nべる")).toMatchObject({ word: "食" });
  });

  it("puts common words first and adds frequency and pitch for the right reading", () => {
    const { entries } = tap("[は]し", true)!;
    expect(entries.map((entry) => entry.expression)).toEqual(["橋", "箸", "は"]);
    expect(entries[0]).toMatchObject({
      frequencies: [{ dictionary: "Common", value: "900㋕" }],
      pitches: [{ position: 2 }],
      definitions: [{ glossary: ["橋"] }],
    });
  });
});

describe("the library", () => {
  it("keeps dictionaries and their order over a restart", () => {
    const [first, second] = library.dictionaries.map(({ id }) => id);
    library.reorder([second!, first!]);
    const again = new Library(dir, direct);
    expect(again.list().dictionaries.map(({ title }) => title)).toEqual(["Common", "Words [2026-01-01]"]);
    again.close();
    library.reorder([first!, second!]);
  });

  it("replaces an older release in place", async () => {
    await library.add("words.zip", stream(words("Words [2026-02-01]", term("新語", "しんご"))));
    await library.idle();
    expect(library.list().dictionaries.map(({ title }) => title)).toEqual(["Words [2026-02-01]", "Common"]);
    expect(tap("[新]語")?.word).toBe("新語");
    expect(readdirSync(join(dir, "dictionaries")).filter((file) => file.endsWith(".db"))).toHaveLength(2);
  });

  it.each([
    ["not a zip file", new TextEncoder().encode("hello"), "This is not a zip file."],
    ["no index", zip({ "a.txt": "a" }), "it has no index.json"],
    ["an old format", zip({ "index.json": { title: "Old", format: 1 } }), "old format"],
    ["no words", zip({ "index.json": { title: "None", format: 3 } }), "no words"],
    ["damaged words", zip({ "index.json": { title: "Bad", format: 3 }, "term_bank_1.json": "[[" }), "is damaged"],
  ])("explains a failed import: %s", async (_, data, message) => {
    const before = library.dictionaries.length;
    const job = await library.add("bad.zip", stream(data as Uint8Array<ArrayBuffer>));
    await library.idle();
    expect(job).toMatchObject({ state: "failed", error: expect.stringContaining(message) });
    expect(library.dictionaries).toHaveLength(before);
    expect(library.remove(job.id)).toBe(true);
    expect(readdirSync(join(dir, "dictionaries")).some((file) => /\.(zip|tmp)$/.test(file))).toBe(false);
  });

  it("clears what a restart cut off", () => {
    writeFileSync(join(dir, "dictionaries", "x.tmp"), "");
    new Library(dir, direct).close();
    expect(readdirSync(join(dir, "dictionaries"))).not.toContain("x.tmp");
  });
});

describe("dictionary requests", () => {
  const app = () =>
    createApp(
      { tracks: async () => [], cues: async () => [], media: noMedia, identify: async () => null, rescan: async () => {}, image: async () => null },
      new Watcher({ sessions: async () => [], control: async () => {} }),
      library,
    );

  it("looks up, and refuses bad positions", async () => {
    const get = (text: string, index: string) => app().request(`/api/lookup?${new URLSearchParams({ text, index })}`);
    expect(await (await get("天気", "1")).json()).toMatchObject({ start: 0, length: 2 });
    expect(await (await get("。", "0")).json()).toBeNull();
    for (const index of ["2", "-1", "x"]) expect((await get("天気", index)).status).toBe(400);
  });

  it("takes uploads only as a type that other sites can't send", async () => {
    const send = (type: string) =>
      app().request("/api/dictionaries?name=a.zip", { method: "POST", headers: { "Content-Type": type }, body: common });
    expect((await send("text/plain")).status).toBe(415);
    expect((await send("application/zip")).status).toBe(202);
    await library.idle();
    expect(library.dictionaries).toHaveLength(2);
  });

  it("removes a dictionary", async () => {
    const { id } = library.dictionaries.at(-1)!;
    expect((await app().request(`/api/dictionaries/${id}`, { method: "DELETE" })).status).toBe(204);
    expect((await app().request("/api/dictionaries/..%2Fx", { method: "DELETE" })).status).toBe(404);
    expect(library.dictionaries).toHaveLength(1);
  });
});

describe("pitch accent", () => {
  it("splits a reading into the sounds that carry pitch", () => {
    expect(morae("きょうしつ")).toEqual(["きょ", "う", "し", "つ"]);
    expect(morae("がっこー")).toEqual(["が", "っ", "こ", "ー"]);
  });

  it.each([
    [0, [false, true, true], false],
    [1, [true, false, false], false],
    [2, [false, true, false], false],
    [3, [false, true, true], true],
    ["LHHL", [false, true, true], true],
  ])("position %s", (position, high, drops) => {
    expect(highMorae(3, position)).toEqual(high);
    expect(dropsAfterEnd(3, position)).toBe(drops);
  });
});
