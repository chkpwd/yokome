import { describe, expect, it, vi } from "vitest";
import { pageDefaults } from "../src/server/defaults.ts";
import { BUILT_IN } from "../src/shared/config.ts";

describe("page defaults from the environment", () => {
  it("are built in when nothing is set", () => {
    expect(pageDefaults({})).toEqual(BUILT_IN);
  });

  it("can all be changed", () => {
    const env = { DEFAULT_THEME: "Mocha", DEFAULT_FONT: "round", AUTO_FOLLOW: "false", KEYBOARD_SHORTCUTS: "false", SIDE_PANEL: "false", LISTENING_MODE: "true", SCENE_FRAME: "true", MARK_WORDS: "true" };
    expect(pageDefaults(env)).toEqual({ theme: "mocha", font: "round", autoFollow: false, keyboard: false, sidePanel: false, listening: true, sceneFrame: true, markWords: true });
  });

  it("report and ignore a mistake", () => {
    const warn = vi.fn();
    expect(pageDefaults({ DEFAULT_THEME: "pink", AUTO_FOLLOW: "no" }, warn)).toEqual(BUILT_IN);
    expect(warn).toHaveBeenCalledTimes(2);
  });
});
