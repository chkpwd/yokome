import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { JellyfinSession, LibraryVideo } from "../src/server/jellyfin.ts";
import { isWithin, parseHours, Preparer } from "../src/server/prepare.ts";
import { Subtitles } from "../src/server/subtitles.ts";

const track = { index: 2, language: "jpn", title: "", codec: "subrip", external: false, text: true, suggested: true };
const video = (n: number): LibraryVideo => ({ key: `v${n}/1`, itemId: `v${n}`, mediaSourceId: `v${n}`, track: 2 });
const at = (hour: number, minute = 0, second = 0) => new Date(2026, 0, 5, hour, minute, second);
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

function playing(itemId: string, paused = false): JellyfinSession {
  return {
    Id: "tv",
    LastActivityDate: "",
    LastPlaybackCheckIn: "",
    PlayState: { IsPaused: paused, MediaSourceId: itemId },
    NowPlayingItem: { Id: itemId, SeriesId: "show", MediaType: "Video" },
  };
}

function fake(videos: LibraryVideo[] = []) {
  return {
    sessions: vi.fn(async (): Promise<JellyfinSession[]> => []),
    tracks: vi.fn(async () => [track]),
    cues: vi.fn(async (_item: string, _source: string, _track: number) => [{ startMs: 0, endMs: 1, text: "a" }]),
    nextEpisode: vi.fn(async (_show: string, itemId: string) =>
      itemId === "e1" ? { itemId: "e2", mediaSourceId: "e2" } : null,
    ),
    library: vi.fn(async () => ({ total: videos.length, videos })),
  };
}
const asked = (jellyfin: ReturnType<typeof fake>) => jellyfin.cues.mock.calls.map(([item]) => item);

describe("preparing subtitles", () => {
  it("asks for a video once when it starts, and for the next one after two minutes", async () => {
    const jellyfin = fake();
    const subtitles = new Subtitles(jellyfin);
    const preparer = new Preparer(jellyfin, subtitles);
    jellyfin.sessions.mockResolvedValue([playing("e1")]);
    await preparer.check(at(20));
    await preparer.check(at(20, 1));
    await settle();
    expect(asked(jellyfin)).toEqual(["e1"]);
    await preparer.check(at(20, 2));
    await settle();
    await preparer.check(at(20, 5));
    await settle();
    expect(asked(jellyfin)).toEqual(["e1", "e2"]);
    await subtitles.cues("e2", "e2", 2); // what the page asks for later
    expect(asked(jellyfin)).toEqual(["e1", "e2"]);
  });

  it("tries again later after a failure", async () => {
    const jellyfin = fake();
    jellyfin.cues.mockRejectedValueOnce(new Error("no"));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const preparer = new Preparer(jellyfin, new Subtitles(jellyfin));
    jellyfin.sessions.mockResolvedValue([playing("film")]);
    for (const minute of [0, 1, 10]) {
      await preparer.check(at(20, minute));
      await settle();
    }
    expect(asked(jellyfin)).toEqual(["film", "film"]);
    expect(error).toHaveBeenCalledOnce();
    error.mockRestore();
  });

  it("goes through the library only at night while nothing plays, and remembers it", async () => {
    const file = join(await mkdtemp(join(tmpdir(), "yokome-")), "prepared.json");
    const jellyfin = fake([video(1), video(2)]);
    const preparer = new Preparer(jellyfin, new Subtitles(jellyfin), { hours: parseHours("1-7"), file });
    await preparer.check(at(0, 59));
    await settle();
    expect(asked(jellyfin)).toEqual([]);
    await preparer.check(at(1));
    await settle();
    expect(asked(jellyfin)).toEqual(["v1"]);
    jellyfin.sessions.mockResolvedValue([playing("e9")]);
    await preparer.check(at(1, 1));
    await settle();
    expect(asked(jellyfin)).toEqual(["v1", "e9"]);
    jellyfin.sessions.mockResolvedValue([]);
    await preparer.check(at(1, 2));
    await settle();
    expect(asked(jellyfin)).toEqual(["v1", "e9", "v2"]);
    expect(JSON.parse(await readFile(file, "utf8"))).toEqual(["v1/1", "v2/1"]);

    const later = fake([video(1), video(2), video(3)]);
    const restarted = new Preparer(later, new Subtitles(later), { hours: parseHours("1-7"), file });
    await restarted.check(at(2));
    await settle();
    expect(asked(later)).toEqual(["v3"]);
  });

  it("rests between files", async () => {
    const jellyfin = fake([video(1), video(2)]);
    jellyfin.cues.mockImplementation(() => new Promise((resolve) => setTimeout(() => resolve([]), 100)));
    const preparer = new Preparer(jellyfin, new Subtitles(jellyfin), { hours: parseHours("1-7") });
    const start = at(1).getTime();
    await preparer.check(new Date(start));
    await new Promise((resolve) => setTimeout(resolve, 150));
    await preparer.check(new Date(start + 300));
    await settle();
    expect(asked(jellyfin)).toEqual(["v1"]);
    await preparer.check(new Date(start + 1_000));
    await settle();
    expect(asked(jellyfin)).toEqual(["v1", "v2"]);
  });

  it("reads hours, also past midnight", () => {
    expect([22, 23, 0, 5].map((hour) => isWithin(parseHours("23-5"), hour))).toEqual([false, true, true, false]);
    expect(() => parseHours("night")).toThrow();
    expect(() => parseHours("5-5")).toThrow();
  });
});
