import { describe, expect, it } from "vitest";
import { ClockOffset } from "../src/shared/clock-offset.ts";
import { positionAt } from "../src/shared/protocol.ts";
import { Watcher } from "../src/server/watcher.ts";
import type { JellyfinSession } from "../src/server/jellyfin.ts";

/** Repeatable random numbers, so a failure can be reproduced. */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

/**
 * Plays a video on a simulated TV and Jellyfin server, polls the server as
 * Yokome does, and measures how far the estimate is from the truth.
 *
 * Jellyfin's part copies its SessionInfo timer: the first guessed second comes
 * 1000 ms after a report, then one each second, and only while playing.
 */
function simulate(options: {
  reportEveryMs: number;
  jellyfinAheadMs?: number;
  seed?: number;
  joinAtMs?: number;
  durationMs?: number;
  /** Changes made on the TV. The TV reports them at its next regular report. */
  events?: { atMs: number; seekToMs?: number; paused?: boolean }[];
  reportEventsAtOnce?: boolean;
}) {
  const { reportEveryMs, jellyfinAheadMs = 0, joinAtMs = 0, durationMs = 120_000 } = options;
  const next = random(options.seed ?? 1);
  const events = [...(options.events ?? [])];

  const start = 1_800_000_000_000;
  let truth = 600_000;
  let paused = false;
  let nextReport = 0;
  let inFlight: { arrives: number; position: number; paused: boolean }[] = [];
  const server = { position: 0, paused: false, checkIn: 0, activity: 0, nextTick: Infinity };
  let nextPoll = joinAtMs;
  let response: { arrives: number; sessions: JellyfinSession[] } | null = null;

  const watcher = new Watcher({ sessions: async () => [], control: async () => {} });
  const errors: { atMs: number; errorMs: number; paused: boolean }[] = [];

  for (let now = 0; now < durationMs; now++) {
    if (!paused) truth += 1;
    if (events[0]?.atMs === now) {
      const event = events.shift()!;
      if (event.seekToMs !== undefined) truth = event.seekToMs;
      if (event.paused !== undefined) paused = event.paused;
      if (options.reportEventsAtOnce) nextReport = now;
    }
    if (now >= nextReport) {
      inFlight.push({ arrives: now + 5 + Math.floor(next() * 60), position: truth, paused });
      nextReport = now + reportEveryMs + Math.floor(next() * 40);
    }
    for (const report of inFlight.filter((candidate) => candidate.arrives === now)) {
      Object.assign(server, {
        position: report.position,
        paused: report.paused,
        checkIn: now + jellyfinAheadMs,
        activity: now + jellyfinAheadMs,
        nextTick: now + 1000,
      });
    }
    inFlight = inFlight.filter((report) => report.arrives > now);
    if (now === server.nextTick) {
      server.nextTick += 1000;
      if (!server.paused) {
        server.position += 1000;
        server.activity = now + jellyfinAheadMs;
      }
    }

    if (now >= nextPoll && !response && server.checkIn !== 0) {
      response = {
        arrives: now + 2 + Math.floor(next() * 25),
        sessions: [
          {
            Id: "tv",
            LastActivityDate: new Date(start + server.activity).toISOString(),
            LastPlaybackCheckIn: new Date(start + server.checkIn).toISOString(),
            PlayState: { PositionTicks: server.position * 10_000, IsPaused: server.paused },
            NowPlayingItem: { Id: "episode", MediaType: "Video" },
          },
        ],
      };
    }
    if (response?.arrives === now) {
      watcher.apply(response.sessions, start + now);
      response = null;
      nextPoll = now + 350 + Math.floor(next() * 300);
    }

    const player = watcher.message().players[0];
    if (player) {
      errors.push({ atMs: now, errorMs: positionAt(player.anchor, start + now) - truth, paused });
    }
  }
  return {
    worst: (fromMs: number, toMs = durationMs) => {
      const window = errors.filter((entry) => entry.atMs >= fromMs && entry.atMs < toMs);
      expect(window.length).toBeGreaterThan(0);
      return Math.max(...window.map((entry) => Math.abs(entry.errorMs)));
    },
  };
}

const seeds = [1, 2, 3, 4, 5, 6, 7, 8];

describe.each([3000, 5000])("a TV that reports every %i ms", (reportEveryMs) => {
  it.each(seeds)("stays within 0.25 s once settled (seed %i)", (seed) => {
    const run = simulate({ reportEveryMs, seed });
    expect(run.worst(20_000)).toBeLessThan(250);
  });

  it.each([-90_000, 90_000])("copes with a Jellyfin clock %i ms off", (jellyfinAheadMs) => {
    const run = simulate({ reportEveryMs, jellyfinAheadMs });
    expect(run.worst(20_000)).toBeLessThan(250);
  });

  it.each(seeds)("is close at once when joining mid-episode (seed %i)", (seed) => {
    const joinAtMs = 30_000 + seed * 613;
    const run = simulate({ reportEveryMs, joinAtMs, seed });
    expect(run.worst(joinAtMs + 1_000)).toBeLessThan(1_100);
    expect(run.worst(joinAtMs + 20_000)).toBeLessThan(250);
  });

  it("follows seeks in both directions by the next report", () => {
    const run = simulate({
      reportEveryMs,
      events: [
        { atMs: 40_000, seekToMs: 900_000 },
        { atMs: 70_000, seekToMs: 300_000 },
      ],
    });
    const settledMs = reportEveryMs + 1_000;
    expect(run.worst(40_000 + settledMs, 70_000)).toBeLessThan(600);
    expect(run.worst(70_000 + settledMs)).toBeLessThan(600);
    expect(run.worst(90_000)).toBeLessThan(250);
  });

  it("freezes while paused and carries on after", () => {
    const run = simulate({
      reportEveryMs,
      events: [
        { atMs: 40_000, paused: true },
        { atMs: 80_000, paused: false },
      ],
    });
    const settledMs = reportEveryMs + 1_000;
    expect(run.worst(40_000 + settledMs, 80_000)).toBeLessThan(5);
    expect(run.worst(80_000 + settledMs)).toBeLessThan(600);
    expect(run.worst(105_000)).toBeLessThan(250);
  });

  it("reacts within a second when the TV reports a pause at once", () => {
    const run = simulate({
      reportEveryMs,
      reportEventsAtOnce: true,
      events: [{ atMs: 40_000, paused: true }],
    });
    expect(run.worst(41_000)).toBeLessThan(5);
  });
});

it("estimates a clock offset from its quickest sample", () => {
  const offset = new ClockOffset(3);
  expect(offset.valueMs).toBeNull();
  for (const sample of [80, 12, 300]) offset.add(sample);
  expect(offset.valueMs).toBe(12);
  offset.add(90);
  offset.add(95); // the 12 has now dropped out
  expect(offset.valueMs).toBe(90);
});
