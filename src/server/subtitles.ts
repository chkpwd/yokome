import type { Cue, Track } from "../shared/protocol.ts";
import type { Jellyfin } from "./jellyfin.ts";

const CACHED = 20;

/** Shares one request between callers and keeps the most recent results. */
export class Cache<T> {
  readonly #entries = new Map<string, Promise<T>>();

  get(key: string, load: () => Promise<T>): Promise<T> {
    const found = this.#entries.get(key);
    if (found) return found;
    const loading = load();
    this.#entries.set(key, loading);
    loading.catch(() => this.#entries.delete(key)); // let the next caller retry
    if (this.#entries.size > CACHED) this.#entries.delete(this.#entries.keys().next().value!);
    return loading;
  }

  delete(key: string): void {
    this.#entries.delete(key);
  }

  deleteStartingWith(start: string): void {
    for (const key of this.#entries.keys()) if (key.startsWith(start)) this.#entries.delete(key);
  }
}

/** The tracks of videos and their lines, read from Jellyfin once. */
export class Subtitles {
  readonly #jellyfin: Pick<Jellyfin, "tracks" | "cues">;
  readonly #tracks = new Cache<Track[]>();
  readonly #cues = new Cache<Cue[]>();

  constructor(jellyfin: Pick<Jellyfin, "tracks" | "cues">) {
    this.#jellyfin = jellyfin;
  }

  tracks(itemId: string, mediaSourceId: string, refresh = false): Promise<Track[]> {
    const key = `${itemId}/${mediaSourceId}`;
    if (refresh) {
      this.#tracks.delete(key);
      this.#cues.deleteStartingWith(`${key}/`); // a new file can renumber the tracks
    }
    return this.#tracks.get(key, () => this.#jellyfin.tracks(itemId, mediaSourceId));
  }

  cues(itemId: string, mediaSourceId: string, index: number): Promise<Cue[]> {
    return this.#cues.get(`${itemId}/${mediaSourceId}/${index}`, () =>
      this.#jellyfin.cues(itemId, mediaSourceId, index),
    );
  }
}
