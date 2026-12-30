import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { Dictionary, INDEXES, SCHEMA } from "../src/server/dictionary/store.ts";
import { unstudied } from "../src/server/marks.ts";
import { joined, pieces } from "../web/marks.ts";

function dictionary(terms: [expression: string, reading: string, rules: string][]): Dictionary {
  const path = join(mkdtempSync(join(tmpdir(), "marks-")), "d.db");
  const db = new DatabaseSync(path);
  db.exec(SCHEMA);
  db.prepare("INSERT INTO info VALUES ('d', ?, 0, 1, NULL, '')").run(terms.length);
  const add = db.prepare("INSERT INTO terms (expression, reading, rules, score, tags, glossary) VALUES (?, ?, ?, 0, '', '[]')");
  for (const term of terms) add.run(...term);
  db.exec(INDEXES);
  db.close();
  return new Dictionary("d", path);
}

const words = [dictionary([["猫", "ねこ", "n"], ["犬", "いぬ", "n"], ["食べる", "たべる", "v1"], ["は", "は", ""]])];
const cue = (text: string) => ({ startMs: 0, endMs: 1, text });
const surfaces = async (text: string, studied: string[]) =>
  (await unstudied(words, [cue(text)], new Set(studied)))[0]!.map(([start, length]) => text.slice(start, start + length));

describe("words not studied yet", () => {
  it("are marked, particles aside", async () => {
    expect(await surfaces("猫は食べました\n犬", [])).toEqual(["猫", "食べました", "犬"]);
  });

  it("leaves what was studied, in any form", async () => {
    expect(await surfaces("猫は食べました\n犬", ["食べる", "猫"])).toEqual(["犬"]);
    expect(await surfaces("ねこ", ["猫"])).toEqual([]);
  });
});

describe("drawing the marks", () => {
  it("cuts a text into parts", () => {
    expect(pieces("猫は犬", [[0, 1], [2, 1], [9, 1]])).toEqual([
      { text: "猫", marked: true },
      { text: "は", marked: false },
      { text: "犬", marked: true },
    ]);
  });

  it("moves ranges along when lines are joined", () => {
    expect(joined(["猫は", "犬"], [[[0, 1]], [[0, 1]]])).toEqual([[0, 1], [3, 1]]);
  });
});
