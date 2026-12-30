import { describe, expect, it } from "vitest";
import { MOST, parseWords, withWord, type Looked } from "../web/history.ts";

const word = (text: string, atMs = 0): Looked => ({ word: text, reading: text, line: text, itemId: "i", title: "t", atMs });

describe("word history", () => {
  it("puts the newest first and each word once", () => {
    const list = withWord(withWord([word("猫")], word("犬")), word("猫", 5));
    expect(list.map((item) => [item.word, item.atMs])).toEqual([["猫", 5], ["犬", 0]]);
  });

  it("forgets the oldest", () => {
    let list: Looked[] = [];
    for (let i = 0; i <= MOST; i++) list = withWord(list, word(String(i)));
    expect(list).toHaveLength(MOST);
    expect(list.at(-1)!.word).toBe("1");
  });

  it("ignores what is damaged in storage", () => {
    expect(parseWords("not json")).toEqual([]);
    expect(parseWords('{"a":1}')).toEqual([]);
    expect(parseWords(JSON.stringify([null, { word: "猫" }, word("犬")]))).toEqual([word("犬")]);
  });
});
