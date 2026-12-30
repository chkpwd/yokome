import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/server/app.ts";
import type { Library } from "../src/server/dictionary/library.ts";
import type { JellyfinSession } from "../src/server/jellyfin.ts";
import { Watcher } from "../src/server/watcher.ts";
import { positionAt } from "../src/shared/protocol.ts";

const noMedia = async () => ({ source: { url: "", headers: {} }, audioTrack: 0 });

const START = 1_800_000_000_000;

function setup() {
  const control = vi.fn(async () => {});
  const watcher = new Watcher({ sessions: async () => [], control });
  const app = createApp({ tracks: async () => [], cues: async () => [], media: noMedia, identify: async () => null, rescan: async () => {}, image: async () => null }, watcher, {} as Library);

  /** The TV reports a position, and Yokome sees it 100 ms later. */
  const report = (positionMs: number, paused = false, itemId = "episode") => {
    const at = new Date(Date.now()).toISOString();
    vi.advanceTimersByTime(100);
    const session: JellyfinSession = {
      Id: "tv",
      SupportsRemoteControl: true,
      LastActivityDate: at,
      LastPlaybackCheckIn: at,
      PlayState: { PositionTicks: positionMs * 10_000, IsPaused: paused },
      NowPlayingItem: { Id: itemId, MediaType: "Video" },
    };
    watcher.apply([session], Date.now());
  };
  const send = (body: unknown, { item = "episode", type = "application/json" } = {}) =>
    app.request(`/api/players/tv/control?item=${item}`, {
      method: "POST",
      headers: { "Content-Type": type },
      body: JSON.stringify(body),
    });
  const anchor = () => watcher.message().players[0]!.anchor;
  const position = () => positionAt(anchor(), Date.now());
  const openTwice = () => watcher.message().players[0]!.openTwice;
  const item = () => watcher.message().players[0]?.itemId;
  const stop = () =>
    void watcher.apply(
      [{ Id: "tv", LastActivityDate: new Date().toISOString(), LastPlaybackCheckIn: new Date().toISOString() }],
      Date.now(),
    );
  return { control, report, send, anchor, position, openTwice, item, stop };
}

beforeEach(() => void vi.useFakeTimers({ now: START }));
afterEach(() => void vi.useRealTimers());

describe("controlling a player", () => {
  it("shows a pause at once and keeps it when an older report arrives late", async () => {
    const { control, report, send, anchor } = setup();
    report(60_000);
    vi.advanceTimersByTime(1_900);
    expect((await send({ action: "pause" })).status).toBe(204);
    expect(control).toHaveBeenCalledWith("tv", { action: "pause" });
    expect(anchor().paused).toBe(true);

    vi.advanceTimersByTime(300);
    report(62_100, false);
    expect(anchor().paused).toBe(true);
  });

  it("goes back to what the TV says when a command had no effect", async () => {
    const { report, send, anchor, position } = setup();
    report(60_000);
    await send({ action: "seek", positionMs: 300_000 });
    expect(position()).toBe(300_000);
    vi.advanceTimersByTime(5_000);
    report(65_100);
    expect(position()).toBeLessThan(66_000);

    await send({ action: "pause" });
    vi.advanceTimersByTime(5_000);
    report(70_200, false);
    expect(anchor().paused).toBe(false);
  });

  it("does not repeat a state, because some TV apps toggle", async () => {
    const { control, report, send } = setup();
    report(60_000, true);
    expect((await send({ action: "pause" })).status).toBe(204);
    expect(control).not.toHaveBeenCalled();
    await send({ action: "play" });
    expect(control).toHaveBeenCalledTimes(1);
  });

  it("refuses bad requests", async () => {
    const { control, report, send } = setup();
    report(60_000);
    expect((await send({ action: "stop" })).status).toBe(400);
    expect((await send({ action: "seek", positionMs: -5 })).status).toBe(400);
    expect((await send({ action: "seek" })).status).toBe(400);
    expect((await send({ action: "pause" }, { item: "other" })).status).toBe(409);
    expect((await send({ action: "pause" }, { type: "text/plain" })).status).toBe(415);
    expect(control).not.toHaveBeenCalled();
  });
});

it("tells the first phone when nothing is playing", async () => {
  const watcher = new Watcher({ sessions: async () => [], control: async () => {} });
  const listener = vi.fn();
  const unsubscribe = watcher.subscribe(listener);
  await vi.advanceTimersByTimeAsync(2_000);
  unsubscribe();
  expect(listener).toHaveBeenCalledTimes(1);
  expect(listener).toHaveBeenCalledWith(expect.objectContaining({ jellyfinOk: true, players: [] }));
});

it("serves the picture only for what is playing", async () => {
  const watcher = new Watcher({ sessions: async () => [], control: async () => {} });
  const at = new Date(Date.now()).toISOString();
  watcher.apply(
    [
      {
        Id: "tv",
        LastActivityDate: at,
        LastPlaybackCheckIn: at,
        PlayState: { PositionTicks: 0, IsPaused: false },
        NowPlayingItem: { Id: "episode", MediaType: "Video" },
      },
    ],
    Date.now(),
  );
  const image = vi.fn(async () => ({ type: "image/jpeg", data: new Uint8Array([1, 2]).buffer }));
  const app = createApp({ tracks: async () => [], cues: async () => [], media: noMedia, identify: async () => null, rescan: async () => {}, image }, watcher, {} as Library);
  const found = await app.request("/api/players/tv/image?item=episode");
  expect(found.headers.get("Content-Type")).toBe("image/jpeg");
  expect((await app.request("/api/players/tv/image?item=other")).status).toBe(409);
  expect(image).toHaveBeenCalledTimes(1);
});

describe("the same video open in two tabs", () => {
  /** As logged from Firefox: one copy plays, the other stays paused at 520 s. */
  const mix = (report: (positionMs: number, paused?: boolean) => void, rounds: number, from = 357_000) => {
    for (let i = 0; i < rounds; i++) {
      report(from + i * 10_000);
      vi.advanceTimersByTime(7_000);
      report(520_000, true);
      vi.advanceTimersByTime(2_800);
    }
  };

  it("follows the copy that plays and says that there are two", () => {
    const { report, anchor, position, openTwice } = setup();
    mix(report, 2);
    for (let i = 2; i < 6; i++) {
      mix(report, 1, 357_000 + i * 10_000);
      expect(anchor().paused).toBe(false);
      expect(Math.abs(position() - (367_000 + i * 10_000))).toBeLessThan(500);
    }
    expect(openTwice()).toBe(true);
  });

  it("still sends a pause, and keeps it while the other copy reports", async () => {
    const { control, report, send, anchor, position } = setup();
    mix(report, 4);
    await send({ action: "pause" });
    expect(control).toHaveBeenCalledWith("tv", { action: "pause" });
    const held = position();
    vi.advanceTimersByTime(3_000);
    for (let i = 0; i < 4; i++) {
      report(held, true);
      vi.advanceTimersByTime(5_000);
      report(520_000, true);
      vi.advanceTimersByTime(5_000);
      expect(anchor()).toMatchObject({ paused: true, positionMs: held });
    }
  });

  it("drops the warning once the other copy is closed", () => {
    const { report, openTwice } = setup();
    mix(report, 4);
    expect(openTwice()).toBe(true);
    for (let i = 0; i < 4; i++) {
      report(397_000 + i * 10_000);
      vi.advanceTimersByTime(9_900);
    }
    expect(openTwice()).toBe(false);
  });

  it("follows the paused copy when the other one is closed", () => {
    const { report, anchor, position, openTwice } = setup();
    mix(report, 4);
    for (let i = 0; i < 3; i++) {
      vi.advanceTimersByTime(9_900);
      report(520_000, true);
    }
    expect(anchor().paused).toBe(true);
    expect(position()).toBe(520_000);
    expect(openTwice()).toBe(false);
  });

  it("is not mistaken for pausing twice in one place", () => {
    const { report, anchor, openTwice } = setup();
    report(60_000, true);
    vi.advanceTimersByTime(5_000);
    report(60_000);
    vi.advanceTimersByTime(4_900);
    report(65_000, true);
    expect(anchor()).toMatchObject({ paused: true, positionMs: 65_000 });
    expect(openTwice()).toBe(false);
  });
});

describe("two different videos open in one browser", () => {
  const wait = () => vi.advanceTimersByTime(4_900);

  it("stays with the one that plays", () => {
    const { report, item, anchor, openTwice } = setup();
    report(520_000, true, "leftover");
    wait();
    for (let i = 0; i < 5; i++) {
      report(60_000 + i * 10_000, false, "episode");
      expect(item()).toBe("episode");
      expect(anchor().paused).toBe(false);
      wait();
      report(520_000, true, "leftover");
      expect(item()).toBe("episode");
      expect(openTwice()).toBe(true);
      wait();
    }
  });

  it("does not flip when both are paused", () => {
    const { report, item } = setup();
    report(520_000, true, "leftover");
    wait();
    report(86_147, true, "episode");
    wait();
    for (let i = 0; i < 5; i++) {
      report(520_000, true, "leftover");
      expect(item()).toBe("episode");
      wait();
      report(86_147, true, "episode");
      expect(item()).toBe("episode");
      wait();
    }
  });

  it("switches when the other one starts to play", () => {
    const { report, item } = setup();
    for (let i = 0; i < 3; i++) {
      report(520_000, true, "leftover");
      wait();
      report(86_147, true, "episode");
      wait();
    }
    report(520_100, false, "leftover");
    expect(item()).toBe("leftover");
    wait();
    report(86_147, true, "episode");
    expect(item()).toBe("leftover");
  });

  it("switches once the one it followed is closed, and drops the warning", () => {
    const { report, item, openTwice } = setup();
    for (let i = 0; i < 2; i++) {
      report(520_000, true, "leftover");
      wait();
      report(86_147, false, "episode");
      wait();
    }
    for (let i = 0; i < 3; i++) {
      wait();
      report(520_000, true, "leftover");
      wait();
    }
    expect(item()).toBe("leftover");
    expect(openTwice()).toBe(false);
  });

  it("moves to the next episode and back at once", () => {
    const { report, item, stop, openTwice } = setup();
    report(1_400_000, false, "one");
    wait();
    report(0, false, "two");
    expect(item()).toBe("two");
    wait();
    stop();
    report(1_300_000, false, "one");
    expect(item()).toBe("one");
    expect(openTwice()).toBe(false);
  });
});
