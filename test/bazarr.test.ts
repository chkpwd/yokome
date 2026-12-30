import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Bazarr, fileName, UnknownVideo } from "../src/server/bazarr.ts";

const asked: string[] = [];
const answers: Record<string, unknown[]> = {
  "/api/series": [{ sonarrSeriesId: 7, tvdbId: 100 }],
  "/api/episodes": [
    { sonarrEpisodeId: 71, season: 1, episode: 1, path: "/tv/Show/a.mkv" },
    { sonarrEpisodeId: 72, season: 1, episode: 2, path: "/tv/Show/b.mkv" },
  ],
  "/api/movies": [{ radarrId: 3, imdbId: "tt3", path: "/films/Film/film.mkv" }],
};
const server = createServer((request, response) => {
  const url = new URL(request.url!, "http://bazarr");
  if (request.headers["x-api-key"] !== "key") return void response.writeHead(401).end();
  if (request.method === "PATCH") {
    asked.push(`${url.pathname}${url.search}`);
    return void response.writeHead(204).end();
  }
  response.end(JSON.stringify({ data: answers[url.pathname] }));
});
let bazarr: Bazarr;

beforeAll(async () => {
  await new Promise<void>((done) => server.listen(0, done));
  bazarr = new Bazarr(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`, "key");
});
beforeEach(() => void (asked.length = 0));
afterAll(() => void server.close());

const japanese = "language=ja&forced=False&hi=False";

describe("asking Bazarr for subtitles", () => {
  it("finds an episode by its file, whatever it is numbered", async () => {
    await bazarr.search({ file: "b.mkv", tvdbId: 100, episode: { season: 2, number: 9 } });
    expect(asked).toEqual([`/api/episodes/subtitles?seriesid=7&episodeid=72&${japanese}`]);
  });

  it("or by its number", async () => {
    await bazarr.search({ file: "renamed.mkv", tvdbId: 100, episode: { season: 1, number: 1 } });
    expect(asked).toEqual([`/api/episodes/subtitles?seriesid=7&episodeid=71&${japanese}`]);
  });

  it("finds a film", async () => {
    await bazarr.search({ file: "other.mkv", imdbId: "tt3" });
    expect(asked).toEqual([`/api/movies/subtitles?radarrid=3&${japanese}`]);
  });

  it("says when it doesn't have the video", async () => {
    await expect(bazarr.search({ file: "x.mkv", tvdbId: 5, episode: { season: 1, number: 1 } })).rejects.toBeInstanceOf(UnknownVideo);
    await expect(bazarr.search({ file: "x.mkv" })).rejects.toBeInstanceOf(UnknownVideo);
    expect(asked).toEqual([]);
  });

  it("takes the name from either kind of path", () => {
    expect([fileName("/a/b.mkv"), fileName("D:\\a\\b.mkv")]).toEqual(["b.mkv", "b.mkv"]);
  });
});
