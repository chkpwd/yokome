import { describe, expect, it } from "vitest";
import { byVideo, MOST, parseLines, toggled, type SavedLine } from "../web/saved.ts";

const line = (text: string, atMs = 0, itemId = "i"): SavedLine => ({ line: text, itemId, title: "t", atMs });

describe("saved lines", () => {
  it("puts the newest first, and takes a saved line out again", () => {
    const list = toggled(toggled([], [line("一", 1)]), [line("二", 2)]);
    expect(list.map((item) => item.line)).toEqual(["二", "一"]);
    expect(toggled(list, [line("一", 1)])).toEqual([line("二", 2)]);
  });

  it("adds what is missing when only some of the lines are saved", () => {
    const both = [line("一", 1), line("二", 1)];
    const list = toggled([both[0]!], both);
    expect(list).toHaveLength(2);
    expect(toggled(list, both)).toEqual([]);
  });

  it("tells apart the same words said at another time or in another video", () => {
    const list = [line("はい", 1), line("はい", 2), line("はい", 1, "other")];
    expect(toggled(list, [line("はい", 1)])).toEqual(list.slice(1));
  });

  it("forgets the oldest", () => {
    const full = Array.from({ length: MOST }, (_, i) => line(String(i), i));
    const list = toggled(full, [line("new", -1)]);
    expect(list).toHaveLength(MOST);
    expect([list[0]!.line, list.at(-1)!.line]).toEqual(["new", String(MOST - 2)]);
  });

  it("lists each video's lines in the order they are said", () => {
    const groups = byVideo([line("c", 3, "b"), line("b", 9, "a"), line("a", 1, "b")]);
    expect(groups.map((group) => group.map((item) => item.line))).toEqual([["a", "c"], ["b"]]);
  });

  it("ignores what is damaged in storage", () => {
    expect(parseLines("not json")).toEqual([]);
    expect(parseLines('{"a":1}')).toEqual([]);
    expect(parseLines(JSON.stringify([null, { line: "猫" }, line("犬")]))).toEqual([line("犬")]);
  });
});
