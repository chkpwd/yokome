export type Action = "back" | "replay" | "forward" | "playpause" | "follow" | "earlier" | "later" | "panel" | "listening" | "save";

/** Vim's j and k move down and up the transcript, which is forward and back in time. */
const KEYS: Record<string, Action> = {
  j: "forward",
  k: "back",
  l: "forward",
  h: "back",
  r: "replay",
  " ": "playpause",
  f: "follow",
  s: "panel",
  b: "listening",
  m: "save",
  "[": "earlier",
  "]": "later",
};

export function actionFor(event: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey" | "repeat">): Action | null {
  // The browser's own shortcuts stay as they are, and a held key does not flood the TV.
  if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return null;
  return Object.hasOwn(KEYS, event.key) ? KEYS[event.key]! : null;
}
