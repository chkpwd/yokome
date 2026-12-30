import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import type { ReadableStream } from "node:stream/web";
import type { CardRequest } from "../shared/cards.ts";
import { BUILT_IN, type PageDefaults } from "../shared/config.ts";
import type { Command } from "../shared/protocol.ts";
import { UnknownVideo, type Bazarr } from "./bazarr.ts";
import { DuplicateError, type Cards } from "./cards/cards.ts";
import { Frames, Superseded } from "./frames.ts";
import type { Library } from "./dictionary/library.ts";
import { lookup } from "./dictionary/lookup.ts";
import type { Jellyfin } from "./jellyfin.ts";
import { unstudied } from "./marks.ts";
import { Subtitles } from "./subtitles.ts";
import type { Watcher } from "./watcher.ts";

const HEARTBEAT_MS = 15_000;
const MAX_LINE = 2_000;

const CONTENT_POLICY = [
  "default-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
].join("; ");

function parseCommand(body: unknown): Command | null {
  if (typeof body !== "object" || body === null) return null;
  const { action, positionMs } = body as Record<string, unknown>;
  if (action === "pause" || action === "play") return { action };
  if (action === "seek" && typeof positionMs === "number" && Number.isFinite(positionMs) && positionMs >= 0) {
    return { action, positionMs };
  }
  return null;
}

function parseCard(body: unknown): CardRequest | null {
  if (typeof body !== "object" || body === null) return null;
  const { track, cues, offsetMs, start, length, word, reading } = body as Record<string, unknown>;
  const whole = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0;
  if (!whole(track) || !whole(start) || !whole(length) || !Number.isFinite(offsetMs)) return null;
  if (!Array.isArray(cues) || cues.length === 0 || cues.length > 20 || !cues.every(whole)) return null;
  if (typeof word !== "string" || typeof reading !== "string" || !word || word.length > 100) return null;
  return { track, cues, offsetMs: offsetMs as number, start, length, word, reading };
}

/** `cards` is null without Anki. */
export function createApp(
  jellyfin: Pick<Jellyfin, "tracks" | "cues" | "image" | "media" | "identify" | "rescan">,
  watcher: Watcher,
  library: Library,
  cards: Cards | null = null,
  subtitles = new Subtitles(jellyfin),
  defaults: PageDefaults = BUILT_IN,
  bazarr: Bazarr | null = null,
): Hono {
  const app = new Hono();
  const frames = new Frames(jellyfin);

  app.use("*", async (c, next) => {
    await next();
    // Vite puts a hash in these names, so they never change.
    if (c.req.path.startsWith("/assets/") && c.res.ok) {
      c.header("Cache-Control", "public, max-age=31536000, immutable");
    }
    // Dictionaries bring their own markup and styles, which must not reach other sites.
    c.header("Content-Security-Policy", CONTENT_POLICY);
  });

  app.get("/healthz", (c) => c.text("ok"));
  app.get("/api/time", (c) => c.json({ serverTimeMs: Date.now() }, 200, { "Cache-Control": "no-store" }));

  app.get("/api/config", (c) => c.json({ ...defaults, findSubtitles: bazarr !== null }, 200, { "Cache-Control": "no-store" }));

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
    const refresh = Boolean(c.req.query("refresh"));
    // After a search, Jellyfin may not have noticed the new file yet. The next look will.
    if (refresh && bazarr) await jellyfin.rescan(playing.itemId).catch((error: Error) => console.error("Rescan:", error.message));
    return c.json(await subtitles.tracks(playing.itemId, playing.mediaSourceId, refresh));
  });

  app.get("/api/players/:id/tracks/:index{[0-9]+}/cues", async (c) => {
    const playing = watcher.playing(c.req.param("id"));
    if (!playing || playing.itemId !== c.req.query("item")) return c.json({ error: "not playing" }, 409);
    const index = Number(c.req.param("index"));
    const { itemId, mediaSourceId } = playing;
    return c.json(await subtitles.cues(itemId, mediaSourceId, index));
  });

  app.get("/api/players/:id/tracks/:index{[0-9]+}/unstudied", async (c) => {
    const playing = watcher.playing(c.req.param("id"));
    if (!playing || playing.itemId !== c.req.query("item")) return c.json({ error: "not playing" }, 409);
    // Without Anki or a dictionary there is nothing to tell words apart with.
    if (!cards || !library.dictionaries.some(({ info }) => info.terms > 0)) return c.json(null);
    const { itemId, mediaSourceId } = playing;
    const lines = await subtitles.cues(itemId, mediaSourceId, Number(c.req.param("index")));
    return c.json(await unstudied(library.dictionaries, lines, await cards.studied()));
  });

  app.post("/api/players/:id/subtitles", async (c) => {
    if (!bazarr) return c.json({ error: "Bazarr isn't set up" }, 404);
    if (!c.req.header("Content-Type")?.startsWith("application/json")) return c.json({ error: "send JSON" }, 415);
    const playing = watcher.playing(c.req.param("id"));
    if (!playing || playing.itemId !== c.req.query("item")) return c.json({ error: "not playing" }, 409);
    const video = await jellyfin.identify(playing.itemId);
    try {
      if (!video) throw new UnknownVideo();
      await bazarr.search(video);
    } catch (error) {
      if (error instanceof UnknownVideo) return c.json({ error: "unknown video" }, 404);
      throw error;
    }
    return c.body(null, 202);
  });

  app.get("/api/players/:id/image", async (c) => {
    const playing = watcher.playing(c.req.param("id"));
    if (!playing || playing.itemId !== c.req.query("item")) return c.json({ error: "not playing" }, 409);
    const image = await jellyfin.image(playing.itemId);
    if (!image) return c.json({ error: "no image" }, 404);
    return c.body(image.data, 200, { "Content-Type": image.type, "Cache-Control": "private, max-age=86400" });
  });

  // Only of what is playing, like the subtitles.
  app.get("/api/players/:id/frame", async (c) => {
    const playing = watcher.playing(c.req.param("id"));
    if (!playing || playing.itemId !== c.req.query("item")) return c.json({ error: "not playing" }, 409);
    const at = Number(c.req.query("at") ?? NaN);
    if (!Number.isInteger(at) || at < 0 || at > 24 * 60 * 60_000) return c.json({ error: "say when" }, 400);
    try {
      const picture = await frames.get(playing.itemId, playing.mediaSourceId, at);
      return c.body(new Uint8Array(picture), 200, { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=86400" });
    } catch (error) {
      if (error instanceof Superseded) return c.json({ error: "skipped" }, 503);
      throw error;
    }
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

  app.post("/api/cards/check", async (c) => {
    if (!cards) return c.json(null);
    if (!c.req.header("Content-Type")?.startsWith("application/json")) return c.json({ error: "send JSON" }, 415);
    const words: unknown = await c.req.json().catch(() => null);
    const valid = (item: unknown): item is { word: string; reading: string } =>
      typeof (item as { word?: unknown })?.word === "string" && typeof (item as { reading?: unknown }).reading === "string";
    if (!Array.isArray(words) || words.length > 20 || !words.every(valid)) return c.json({ error: "send words" }, 400);
    return c.json(await cards.check(words));
  });

  app.get("/api/cards/today", async (c) =>
    c.json(cards ? await cards.today() : null, 200, { "Cache-Control": "no-store" }),
  );

  // Browsers ask before another site may send DELETE, and Yokome never agrees.
  app.delete("/api/cards/:id{[0-9]+}", async (c) =>
    cards && (await cards.remove(Number(c.req.param("id")))) ? c.body(null, 204) : c.json({ error: "not found" }, 404),
  );

  app.post("/api/players/:id/cards", async (c) => {
    if (!cards) return c.json({ error: "Anki isn't set up" }, 404);
    if (!c.req.header("Content-Type")?.startsWith("application/json")) return c.json({ error: "send JSON" }, 415);
    const playing = watcher.playing(c.req.param("id"));
    if (!playing || playing.itemId !== c.req.query("item")) return c.json({ error: "not playing" }, 409);
    const request = parseCard(await c.req.json().catch(() => null));
    if (!request) return c.json({ error: "unknown card" }, 400);
    const { itemId, mediaSourceId, player } = playing;
    const all = await subtitles.cues(itemId, mediaSourceId, request.track);
    const lines = request.cues.map((index) => all[index]).filter((cue) => cue !== undefined);
    const entry = lookup(library.dictionaries, request.word, 0, true)?.entries.find(
      ({ expression, reading }) => expression === request.word && reading === request.reading,
    );
    if (lines.length !== request.cues.length || !entry) return c.json({ error: "unknown card" }, 400);
    const title = [player.title, player.detail].filter(Boolean).join(" · ");
    try {
      const media = await jellyfin.media(itemId, mediaSourceId);
      await cards.make(entry, { itemId, title, cues: lines, ...media }, request);
    } catch (error) {
      if (error instanceof DuplicateError) return c.json({ error: "duplicate" }, 409);
      throw error;
    }
    return c.body(null, 201);
  });

  app.get("/api/lookup", (c) => {
    const text = c.req.query("text") ?? "";
    const index = Number(c.req.query("index") ?? 0);
    if (!text || text.length > MAX_LINE || !Number.isInteger(index) || index < 0 || index >= text.length) {
      return c.json({ error: "nothing to look up" }, 400);
    }
    return c.json(lookup(library.dictionaries, text, index, c.req.query("exact") === "1"));
  });

  app.get("/api/dictionaries", (c) => c.json(library.list(), 200, { "Cache-Control": "no-store" }));

  app.get("/api/dictionaries/styles", (c) =>
    c.json(Object.fromEntries(library.dictionaries.map(({ id, info }) => [id, info.styles]))),
  );

  app.post("/api/dictionaries", async (c) => {
    // As for playback control, a type that other sites can't send unasked.
    if (c.req.header("Content-Type") !== "application/zip") return c.json({ error: "send a zip file" }, 415);
    const { body } = c.req.raw;
    if (!body) return c.json({ error: "the file is empty" }, 400);
    return c.json(await library.add(c.req.query("name") ?? "Dictionary", body as ReadableStream), 202);
  });

  app.put("/api/dictionaries/order", async (c) => {
    const ids: unknown = await c.req.json().catch(() => null);
    if (!Array.isArray(ids) || !ids.every((id) => typeof id === "string")) return c.json({ error: "send ids" }, 400);
    library.reorder(ids);
    return c.body(null, 204);
  });

  app.delete("/api/dictionaries/:id", (c) =>
    library.remove(c.req.param("id")) ? c.body(null, 204) : c.json({ error: "not found" }, 404),
  );

  app.onError((error, c) => {
    console.error(`${c.req.path}:`, error.message);
    return c.json({ error: "request failed" }, 502);
  });
  return app;
}
