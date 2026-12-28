import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { createApp } from "./app.ts";
import { Library } from "./dictionary/library.ts";
import { Jellyfin } from "./jellyfin.ts";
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

const library = new Library(process.env.DATA_DIR ?? "./data");
const app = createApp(jellyfin, watcher, library);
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
