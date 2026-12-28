import type { Cue } from "../src/shared/protocol.ts";

/** Seeks land a little before the line, so its first sound isn't cut off. */
export const LEAD_IN_MS = 250;

/** Index of the last cue that has started, or -1. `cues` must be sorted by start time. */
export function lastStarted(cues: Cue[], positionMs: number): number {
  let low = 0;
  let high = cues.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (cues[middle]!.startMs <= positionMs) low = middle + 1;
    else high = middle;
  }
  return low - 1;
}

/** Indexes of the cues on screen at a position. */
export function activeAt(cues: Cue[], positionMs: number): number[] {
  const active: number[] = [];
  const last = lastStarted(cues, positionMs);
  // Signs can stay up under many lines of dialogue, so look back a while.
  for (let i = last; i >= 0 && i > last - 60; i--) {
    if (cues[i]!.endMs > positionMs) active.unshift(i);
  }
  return active;
}

/**
 * The line to jump to: 0 replays the current or latest line, -1 and 1 go to
 * the one before or after it. Lines that start together count as one.
 */
export function lineToPlay(cues: Cue[], positionMs: number, step: -1 | 0 | 1): Cue | undefined {
  // Just after a jump the position is still inside the lead-in of its line.
  const at = lastStarted(cues, positionMs + LEAD_IN_MS + 50);
  if (step === 1) return cues[at + 1];
  let first = Math.max(at, 0);
  const rewind = () => {
    while (first > 0 && cues[first - 1]!.startMs === cues[first]!.startMs) first--;
  };
  rewind();
  if (step === -1 && first > 0) {
    first--;
    rewind();
  }
  return cues[first];
}

export function formatTime(ms: number): string {
  const total = Math.floor(ms / 1000);
  const minutes = Math.floor(total / 60) % 60;
  const seconds = String(total % 60).padStart(2, "0");
  const hours = Math.floor(total / 3600);
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}` : `${minutes}:${seconds}`;
}
