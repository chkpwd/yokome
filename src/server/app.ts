import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import type { Command, Cue, Track } from "../shared/protocol.ts";
import type { Jellyfin } from "./jellyfin.ts";
import type { Watcher } from "./watcher.ts";

const HEARTBEAT_MS = 15_000;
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
}

function parseCommand(body: unknown): Command | null {
  if (typeof body !== "object" || body === null) return null;
  const { action, positionMs } = body as Record<string, unknown>;
  if (action === "pause" || action === "play") return { action };
  if (action === "seek" && typeof positionMs === "number" && Number.isFinite(positionMs) && positionMs >= 0) {
    return { action, positionMs };
  }
  return null;
}

export function createApp(jellyfin: Pick<Jellyfin, "tracks" | "cues">, watcher: Watcher): Hono {
  const app = new Hono();
  const tracks = new Cache<Track[]>();
  const cues = new Cache<Cue[]>();

  app.get("/healthz", (c) => c.text("ok"));
  app.get("/api/time", (c) => c.json({ serverTimeMs: Date.now() }, 200, { "Cache-Control": "no-store" }));

  app.get("/api/events", (c) => {
    c.header("Cache-Control", "no-cache, no-transform");
    c.header("X-Accel-Buffering", "no");
    return streamSSE(c, async (stream) => {
      const send = (message: unknown) =>
        void stream.writeSSE({ event: "players", data: JSON.stringify(message) }).catch(() => {});
      const unsubscribe = watcher.subscribe(send);
      stream.onAbort(unsubscribe);
      try {
        while (!stream.aborted) {
          await stream.sleep(HEARTBEAT_MS);
          await stream.writeSSE({ event: "ping", data: "" });
        }
      } finally {
        unsubscribe();
      }
    });
  });

  // Subtitles are looked up by player, never by a path from the browser, so
  // this can't be used to read the rest of the library with the server's key.
  app.get("/api/players/:id/tracks", async (c) => {
    const playing = watcher.playing(c.req.param("id"));
    if (!playing || playing.itemId !== c.req.query("item")) return c.json({ error: "not playing" }, 409);
    const key = `${playing.itemId}/${playing.mediaSourceId}`;
    if (c.req.query("refresh")) tracks.delete(key);
    return c.json(await tracks.get(key, () => jellyfin.tracks(playing.itemId, playing.mediaSourceId)));
  });

  app.get("/api/players/:id/tracks/:index{[0-9]+}/cues", async (c) => {
    const playing = watcher.playing(c.req.param("id"));
    if (!playing || playing.itemId !== c.req.query("item")) return c.json({ error: "not playing" }, 409);
    const index = Number(c.req.param("index"));
    const { itemId, mediaSourceId } = playing;
    return c.json(
      await cues.get(`${itemId}/${mediaSourceId}/${index}`, () => jellyfin.cues(itemId, mediaSourceId, index)),
    );
  });

  app.post("/api/players/:id/control", async (c) => {
    // Browsers ask before sending JSON to another site, and Yokome never
    // agrees, so other pages can't control the TV through a visitor.
    if (!c.req.header("Content-Type")?.startsWith("application/json")) return c.json({ error: "send JSON" }, 415);
    const id = c.req.param("id");
    const playing = watcher.playing(id);
    if (!playing || playing.itemId !== c.req.query("item")) return c.json({ error: "not playing" }, 409);
    const command = parseCommand(await c.req.json().catch(() => null));
    if (!command) return c.json({ error: "unknown command" }, 400);
    await watcher.control(id, command);
    return c.body(null, 204);
  });

  app.onError((error, c) => {
    console.error(`${c.req.path}:`, error.message);
    return c.json({ error: "Jellyfin request failed" }, 502);
  });
  return app;
}
