import { still, type Source } from "./cards/clip.ts";
import type { Jellyfin } from "./jellyfin.ts";
import { Cache } from "./subtitles.ts";

/** Lines this close together share a picture. */
const STEP_MS = 500;

/** A newer picture was asked for before this one's turn. */
export class Superseded extends Error {}

/**
 * Pictures of moments in a video. Each takes an ffmpeg that reads the file over
 * the network, so only one runs at a time, and only the newest request waits.
 */
export class Frames {
  readonly #jellyfin: Pick<Jellyfin, "media">;
  readonly #cut: typeof still;
  readonly #sources = new Cache<Source>();
  readonly #pictures = new Cache<Buffer>();
  #busy = false;
  #next: { start: () => void; drop: () => void } | null = null;

  constructor(jellyfin: Pick<Jellyfin, "media">, cut: typeof still = still) {
    this.#jellyfin = jellyfin;
    this.#cut = cut;
  }

  get(itemId: string, mediaSourceId: string, atMs: number): Promise<Buffer> {
    const at = Math.round(atMs / STEP_MS) * STEP_MS;
    const video = `${itemId}/${mediaSourceId}`;
    return this.#pictures.get(`${video}/${at}`, async () => {
      await this.#turn();
      try {
        const source = await this.#sources.get(video, async () => (await this.#jellyfin.media(itemId, mediaSourceId)).source);
        return await this.#cut(source, at);
      } finally {
        this.#done();
      }
    });
  }

  #turn(): Promise<void> {
    if (!this.#busy) {
      this.#busy = true;
      return Promise.resolve();
    }
    this.#next?.drop();
    return new Promise((start, reject) => {
      this.#next = { start, drop: () => reject(new Superseded()) };
    });
  }

  #done(): void {
    const next = this.#next;
    this.#next = null;
    if (next) next.start();
    else this.#busy = false;
  }
}
