import { join } from "node:path";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { createApp } from "./app.ts";
import { Bazarr } from "./bazarr.ts";
import { Anki } from "./cards/anki.ts";
import { Cards } from "./cards/cards.ts";
import { pronunciation } from "./cards/pronunciation.ts";
import { pageDefaults } from "./defaults.ts";
import { Library } from "./dictionary/library.ts";
import { Jellyfin } from "./jellyfin.ts";
import { parseHours, Preparer } from "./prepare.ts";
import { Subtitles } from "./subtitles.ts";
import { Watcher } from "./watcher.ts";

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(`Set ${name}. See the README for all settings.`);
    process.exit(1);
  }
  return value;
}

const jellyfin = new Jellyfin(required("JELLYFIN_URL"), required("JELLYFIN_API_KEY"));
const watcher = new Watcher(jellyfin, {
  onReport:
    process.env.LOG_REPORTS === "true" ? (report) => console.log(JSON.stringify(report)) : undefined,
});

const { env } = process;
const dataDir = env.DATA_DIR ?? "./data";
const library = new Library(dataDir);
const subtitles = new Subtitles(jellyfin);
new Preparer(jellyfin, subtitles, {
  hours: env.PREPARE_LIBRARY ? parseHours(env.PREPARE_LIBRARY) : null,
  file: join(dataDir, "prepared.json"),
}).start();

const cards = env.ANKI_URL
  ? new Cards(new Anki(env.ANKI_URL, env.ANKI_API_KEY), {
      deck: env.ANKI_DECK ?? "Japanese::Mining",
      noteType: env.ANKI_NOTE_TYPE ?? "Yokome",
      copyFrom: env.ANKI_COPY_FROM ?? "Kaishi 1.5k",
      fields: env.ANKI_FIELDS ? JSON.parse(env.ANKI_FIELDS) : undefined,
      syncAfterMs: env.ANKI_SYNC === "true" ? 60_000 : null,
      wordAudio: env.WORD_AUDIO === "true" ? pronunciation : undefined,
    })
  : null;
const bazarr = env.BAZARR_URL && env.BAZARR_API_KEY ? new Bazarr(env.BAZARR_URL, env.BAZARR_API_KEY) : null;
const app = createApp(jellyfin, watcher, library, cards, subtitles, pageDefaults(env), bazarr);
app.use("*", serveStatic({ root: process.env.WEB_ROOT ?? "./dist/web" }));

const port = Number(process.env.PORT ?? 8080);
const server = serve({ fetch: app.fetch, port }, () => console.log(`Yokome is listening on port ${port}`));

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
    // Live event streams never end by themselves.
    if ("closeAllConnections" in server) server.closeAllConnections();
  });
}
