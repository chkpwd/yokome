/** Messages between the server and the phone. Times are milliseconds. */

/** Where a player is: at `positionMs` when the server clock read `atMs`. */
export interface Anchor {
  positionMs: number;
  atMs: number;
  paused: boolean;
  /** True while this is a guess that the TV itself has not confirmed. */
  provisional: boolean;
}

export interface Player {
  id: string;
  device: string;
  client: string;
  itemId: string;
  title: string;
  detail: string;
  /** Whether the TV app takes remote commands. */
  controllable: boolean;
  /** Whether a second video, or a copy of this one, is open in the same browser. */
  openTwice: boolean;
  anchor: Anchor;
}

export type Command = { action: "pause" } | { action: "play" } | { action: "seek"; positionMs: number };

export interface PlayersMessage {
  serverTimeMs: number;
  /** False while Jellyfin can't be reached. */
  jellyfinOk: boolean;
  players: Player[];
}

export interface Track {
  index: number;
  language: string | null;
  title: string;
  codec: string;
  external: boolean;
  /** False for image formats such as PGS, which hold no text. */
  text: boolean;
  /** The track to show when the person has not chosen one. */
  suggested: boolean;
}

export interface Cue {
  startMs: number;
  endMs: number;
  text: string;
}

export function positionAt(anchor: Anchor, nowMs: number): number {
  return anchor.paused ? anchor.positionMs : anchor.positionMs + (nowMs - anchor.atMs);
}
