/**
 * Estimates how far this clock is ahead of a remote one from one-way messages.
 *
 * Every sample is `local receive time - remote timestamp`, which is the true
 * offset plus however long the message took to be seen. The smallest recent
 * sample is therefore the closest to the truth.
 */
export class ClockOffset {
  #samples: number[] = [];
  readonly #size: number;

  constructor(size = 120) {
    this.#size = size;
  }

  add(sampleMs: number): void {
    this.#samples.push(sampleMs);
    if (this.#samples.length > this.#size) this.#samples.shift();
  }

  clear(): void {
    this.#samples = [];
  }

  /** Null until there is a sample. */
  get valueMs(): number | null {
    return this.#samples.length === 0 ? null : Math.min(...this.#samples);
  }
}
