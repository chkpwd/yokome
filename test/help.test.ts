import { describe, expect, it } from "vitest";
import { isHelpKey } from "../web/help.ts";

const press = (key: string, held: string[] = []) => ({
  key,
  ctrlKey: held.includes("ctrl"),
  metaKey: held.includes("meta"),
  altKey: held.includes("alt"),
  shiftKey: held.includes("shift"),
});

describe("the key for the list of hotkeys", () => {
  it("is Command and ? on a Mac", () => {
    expect(isHelpKey(press("?", ["meta", "shift"]), true)).toBe(true);
    expect(isHelpKey(press("/", ["meta", "shift"]), true)).toBe(true);
    expect(isHelpKey(press("?", ["ctrl", "shift"]), true)).toBe(false);
  });

  it("is Ctrl and ? elsewhere", () => {
    expect(isHelpKey(press("?", ["ctrl", "shift"]), false)).toBe(true);
    expect(isHelpKey(press("?", ["meta", "shift"]), false)).toBe(false);
  });

  it("is not a ? or a / alone", () => {
    expect(isHelpKey(press("?", ["shift"]), false)).toBe(false);
    expect(isHelpKey(press("/", ["ctrl"]), false)).toBe(false);
  });
});
