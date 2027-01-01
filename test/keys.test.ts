import { describe, expect, it } from "vitest";
import { actionFor } from "../web/keys.ts";

const press = (key: string, held: Partial<Record<"ctrlKey" | "metaKey" | "altKey" | "repeat", boolean>> = {}) =>
  actionFor({ key, ctrlKey: false, metaKey: false, altKey: false, repeat: false, ...held });

describe("keyboard shortcuts", () => {
  it("move through lines as Vim moves", () => {
    expect([press("j"), press("k"), press("l"), press("h")]).toEqual(["forward", "back", "forward", "back"]);
  });

  it("save a line with m, as Vim sets a mark", () => {
    expect(press("m")).toBe("save");
  });

  it("leave the browser's shortcuts alone", () => {
    expect(press("r", { ctrlKey: true })).toBeNull();
    expect(press("f", { metaKey: true })).toBeNull();
  });

  it("act once however long a key is held", () => {
    expect(press("j", { repeat: true })).toBeNull();
  });

  it("ignore other keys", () => {
    expect([press("x"), press("toString")]).toEqual([null, null]);
  });
});
