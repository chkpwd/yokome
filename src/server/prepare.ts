import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { Jellyfin, JellyfinSession, LibraryVideo } from "./jellyfin.ts";
import type { Subtitles } from "./subtitles.ts";

const POLL_MS = 5_000;
/** Lets the player fill its buffer before another file is read. */
const NEXT_AFTER_MS = 2 * 60_000;
const RETRY_MS = 10 * 60_000;
const REMEMBERED = 200;
/** How often the library is searched for new videos during the night. */
const SEARCH_MS = 60 * 60_000;
const PAGE = 200;
/** Rests this many times as long as a file took, to leave the network to others. */
const REST = 3;

type Source = Pick<Jellyfin, "sessions" | "nextEpisode" | "library" | "cues">;

export interface PreparerOptions {
  /** The hours in which to prepare the whole library, or null not to. */
  hours?: { from: number; to: number } | null;
  /** Remembers which videos of the library are done. */
  file?: string;
}

/** Reads "1-7" as from 1:00 until 7:00. The night may include midnight. */
export function parseHours(text: string): { from: number; to: number } {
  const [, from, to] = /^(\d{1,2})-(\d{1,2})$/.exec(text.trim()) ?? [];
  const hours = { from: Number(from), to: Number(to) };
  if (!(hours.from < 24 && hours.to <= 24 && hours.from !== hours.to)) {
    throw new Error(`"${text}" is not a range of hours such as 1-7`);
  }
  return hours;
}

export function isWithin({ from, to }: { from: number; to: number }, hour: number): boolean {
  return from < to ? hour >= from && hour < to : hour >= from || hour < to;
}

/**
 * Has Jellyfin take subtitles out of video files before anybody waits for them.
 * It must read a whole file for that, but keeps the result.
 */
export class Preparer {
  readonly #jellyfin: Source;
  readonly #subtitles: Subtitles;
  readonly #hours: PreparerOptions["hours"];
  readonly #file: string | undefined;

  /** By video: when it may be tried again. */
  readonly #seen = new Map<string, number>();
  /** When each session started its video. */
  #started = new Map<string, { itemId: string; atMs: number }>();
  #busy = false;

  #done: Set<string> | null = null;
  #waiting: LibraryVideo[] = [];
  #searchedAtMs = -Infinity;
  #restUntilMs = -Infinity;
  #failed = false;

  constructor(jellyfin: Source, subtitles: Subtitles, options: PreparerOptions = {}) {
    this.#jellyfin = jellyfin;
    this.#subtitles = subtitles;
    this.#hours = options.hours;
    this.#file = options.file;
  }

  start(): void {
    const run = async () => {
      try {
        await this.check(new Date());
        this.#failed = false;
      } catch (error) {
        if (!this.#failed) console.error("Can't prepare subtitles:", error instanceof Error ? error.message : error);
        this.#failed = true;
      }
      setTimeout(run, POLL_MS).unref();
    };
    void run();
  }

  /** Looks at what is playing now, and prepares at most one more video for later. */
  async check(now: Date): Promise<void> {
    const nowMs = now.getTime();
    const sessions = (await this.#jellyfin.sessions()).filter(
      ({ NowPlayingItem: item }) => item && (!item.MediaType || item.MediaType === "Video"),
    );
    const started = new Map<string, { itemId: string; atMs: number }>();
    for (const session of sessions) {
      const itemId = session.NowPlayingItem!.Id;
      const old = this.#started.get(session.Id);
      started.set(session.Id, old?.itemId === itemId ? old : { itemId, atMs: nowMs });
      // Somebody may be waiting for this one, so it doesn't wait for others.
      void this.#prepare(itemId, session.PlayState?.MediaSourceId || itemId, nowMs);
    }
    this.#started = started;
    if (this.#busy) return;

    const settled = sessions.find((session) => {
      const { itemId, atMs } = started.get(session.Id)!;
      return nowMs - atMs >= NEXT_AFTER_MS && this.#may(`next of ${itemId}`, nowMs);
    });
    if (settled) return this.#alone(() => this.#prepareNext(settled, nowMs));

    const quiet = sessions.every((session) => session.PlayState?.IsPaused);
    if (this.#hours && quiet && nowMs >= this.#restUntilMs && isWithin(this.#hours, now.getHours())) {
      return this.#alone(() => this.#prepareLibrary(nowMs));
    }
  }

  /** Runs in the background, so that new videos are still noticed. */
  #alone(work: () => Promise<void>): void {
    this.#busy = true;
    work()
      .catch((error) => console.error("Can't prepare subtitles:", error instanceof Error ? error.message : error))
      .finally(() => (this.#busy = false));
  }

  #may(key: string, nowMs: number): boolean {
    return (this.#seen.get(key) ?? -Infinity) <= nowMs;
  }

  #remember(key: string, untilMs: number): void {
    this.#seen.delete(key);
    this.#seen.set(key, untilMs);
    if (this.#seen.size > REMEMBERED) this.#seen.delete(this.#seen.keys().next().value!);
  }

  async #prepare(itemId: string, mediaSourceId: string, nowMs: number): Promise<void> {
    const key = `${itemId}/${mediaSourceId}`;
    if (!this.#may(key, nowMs)) return;
    this.#remember(key, Infinity);
    try {
      const track = (await this.#subtitles.tracks(itemId, mediaSourceId)).find(({ suggested }) => suggested);
      if (!track) return this.#remember(key, nowMs + RETRY_MS); // a file may still be added
      const startedMs = Date.now();
      await this.#subtitles.cues(itemId, mediaSourceId, track.index);
      console.log(`Prepared the subtitles of ${itemId} in ${Date.now() - startedMs} ms`);
    } catch (error) {
      this.#remember(key, nowMs + RETRY_MS);
      console.error(`Can't prepare the subtitles of ${itemId}:`, error instanceof Error ? error.message : error);
    }
  }

  async #prepareNext(session: JellyfinSession, nowMs: number): Promise<void> {
    const { Id: itemId, SeriesId: seriesId } = session.NowPlayingItem!;
    const key = `next of ${itemId}`;
    this.#remember(key, nowMs + RETRY_MS);
    const next = seriesId ? await this.#jellyfin.nextEpisode(seriesId, itemId) : null;
    this.#remember(key, Infinity);
    if (next) await this.#prepare(next.itemId, next.mediaSourceId, nowMs);
  }

  async #prepareLibrary(nowMs: number): Promise<void> {
    this.#done ??= await this.#load();
    if (this.#waiting.length === 0) {
      if (nowMs - this.#searchedAtMs < SEARCH_MS) return;
      this.#searchedAtMs = nowMs;
      for (let start = 0; ; start += PAGE) {
        const page = await this.#jellyfin.library(start, PAGE);
        this.#waiting.push(...page.videos.filter((video) => !this.#done!.has(video.key)));
        if (start + PAGE >= page.total) break;
      }
      if (this.#waiting.length > 0) console.log(`Preparing the subtitles of ${this.#waiting.length} videos`);
    }
    const video = this.#waiting.shift();
    if (!video) return;
    // Past the memory of recent subtitles, which holds what people are watching.
    // A video that fails is tried again after the next search.
    const startedMs = Date.now();
    try {
      await this.#jellyfin.cues(video.itemId, video.mediaSourceId, video.track);
    } finally {
      this.#restUntilMs = nowMs + (Date.now() - startedMs) * (1 + REST);
    }
    this.#done.add(video.key);
    await this.#save(this.#done);
  }

  async #load(): Promise<Set<string>> {
    if (!this.#file) return new Set();
    try {
      return new Set(JSON.parse(await readFile(this.#file, "utf8")) as string[]);
    } catch {
      return new Set(); // asking again for what is done costs little
    }
  }

  async #save(done: Set<string>): Promise<void> {
    if (!this.#file) return;
    await mkdir(dirname(this.#file), { recursive: true });
    await writeFile(`${this.#file}.new`, JSON.stringify([...done]));
    await rename(`${this.#file}.new`, this.#file);
  }
}
