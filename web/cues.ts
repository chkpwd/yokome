import type { Cue } from "../src/shared/protocol.ts";

export interface Lines {
  previous: string;
  current: string;
  next: string;
}

/** The lines around a position. `cues` must be sorted by start time. */
export function linesAt(cues: Cue[], positionMs: number): Lines {
  // First cue that has not started yet.
  let low = 0;
  let high = cues.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (cues[middle]!.startMs <= positionMs) low = middle + 1;
    else high = middle;
  }

  const active: string[] = [];
  let previous = "";
  // Signs can stay up under many lines of dialogue, so look back a while.
  for (let i = low - 1; i >= 0 && i >= low - 60; i--) {
    const cue = cues[i]!;
    if (cue.endMs > positionMs) active.unshift(cue.text);
    else if (!previous) previous = cue.text;
  }
  return { previous, current: active.join("\n"), next: cues[low]?.text ?? "" };
}
