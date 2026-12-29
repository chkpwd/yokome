/** Talks to the AnkiConnect add-on. */
export class Anki {
  readonly #url: string;
  readonly #key: string | undefined;

  constructor(url: string, key: string | undefined) {
    this.#url = url;
    this.#key = key;
  }

  async call<T>(action: string, params: Record<string, unknown> = {}): Promise<T> {
    const response = await fetch(this.#url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, version: 6, key: this.#key, params }),
      // Anki answers nobody while it syncs.
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) throw new Error(`Anki answered ${response.status}`);
    const { result, error } = (await response.json()) as { result: T; error: string | null };
    if (error !== null) throw new Error(`Anki: ${error}`);
    return result;
  }
}

/** Puts a value in quotes for Anki's search, where some characters are special. */
export const quote = (field: string, value: string) =>
  `"${field}:${value.replace(/[\\"*_:]/g, (char) => `\\${char}`)}"`;
