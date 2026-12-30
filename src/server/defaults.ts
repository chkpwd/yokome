import { BUILT_IN, FONT_IDS, THEME_IDS, type PageDefaults } from "../shared/config.ts";

/** A mistyped value is reported and ignored: it is not worth failing to start over. */
export function pageDefaults(env: Record<string, string | undefined>, warn = console.warn): PageDefaults {
  function read<T extends string>(name: string, allowed: readonly T[], fallback: T): T {
    const value = env[name]?.trim().toLowerCase();
    if (!value) return fallback;
    const found = allowed.find((candidate) => candidate === value);
    if (!found) warn(`${name} is ${env[name]}, but must be one of ${allowed.join(", ")}. Using ${fallback}.`);
    return found ?? fallback;
  }
  const flag = (name: string, fallback: boolean) => read(name, ["true", "false"], `${fallback}`) === "true";
  return {
    theme: read("DEFAULT_THEME", THEME_IDS, BUILT_IN.theme),
    font: read("DEFAULT_FONT", FONT_IDS, BUILT_IN.font),
    autoFollow: flag("AUTO_FOLLOW", BUILT_IN.autoFollow),
    keyboard: flag("KEYBOARD_SHORTCUTS", BUILT_IN.keyboard),
    sidePanel: flag("SIDE_PANEL", BUILT_IN.sidePanel),
    listening: flag("LISTENING_MODE", BUILT_IN.listening),
    sceneFrame: flag("SCENE_FRAME", BUILT_IN.sceneFrame),
    markWords: flag("MARK_WORDS", BUILT_IN.markWords),
  };
}
