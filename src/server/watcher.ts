import { ClockOffset } from "../shared/clock-offset.ts";
import type { Command, Player, PlayersMessage } from "../shared/protocol.ts";
import { TICKS_PER_MS, type Jellyfin, type JellyfinSession } from "./jellyfin.ts";
import { PlaybackSync } from "./sync.ts";

const POLL_MS = 500;
const RETRY_MS = 3_000;

interface Tracked {
  itemId: string;
  mediaSourceId: string;
  sync: PlaybackSync;
  player: Player;
}

export interface WatcherOptions {
  /** Called for every real position report, to judge a TV app's reporting. */
  onReport?: (report: Record<string, string | number | boolean>) => void;
}

/** This many reports in a row about another video mean that it is the only one left. */
const TAKE_OVER_REPORTS = 3;
/** Every open video reports each ten seconds or so. */
const OTHER_GONE_MS = 30_000;

/** Another video whose reports are mixed with those of the video followed. */
interface Other {
  itemId: string;
  ignoredInARow: number;
  lastIgnoredMs: number;
}

/** Follows what is playing on Jellyfin, but only while somebody is listening. */
export class Watcher {
  readonly #jellyfin: Pick<Jellyfin, "sessions" | "control">;
  readonly #onReport: WatcherOptions["onReport"];
  readonly #listeners = new Set<(message: PlayersMessage) => void>();
  #tracked = new Map<string, Tracked>();
  #offset = new ClockOffset();
  #lastActivity = new Map<string, number>();
  #lastCheckIn = new Map<string, number>();
  /** By session: the video that was left for the one followed now. */
  #others = new Map<string, Other>();
  #timer: NodeJS.Timeout | null = null;
  #polling = false;
  #ok = true;

  constructor(jellyfin: Pick<Jellyfin, "sessions" | "control">, options: WatcherOptions = {}) {
    this.#jellyfin = jellyfin;
    this.#onReport = options.onReport;
  }

  /** The item a player is showing, or undefined when it has stopped. */
  playing(playerId: string): { itemId: string; mediaSourceId: string; player: Player } | undefined {
    return this.#tracked.get(playerId);
  }

  /** True until the first listener hears something, even that nothing is playing. */
  #unannounced = false;

  subscribe(listener: (message: PlayersMessage) => void): () => void {
    this.#listeners.add(listener);
    if (this.#listeners.size === 1) this.#start();
    else listener(this.message());
    return () => {
      this.#listeners.delete(listener);
      if (this.#listeners.size === 0) this.#stop();
    };
  }

  /** Sends a command to a player, and shows its effect without waiting for a report. */
  async control(playerId: string, command: Command): Promise<void> {
    const tracked = this.#tracked.get(playerId);
    if (!tracked) return;
    const { itemId, sync } = tracked;
    const paused = command.action === "pause";
    if (command.action !== "seek") {
      // The official Android TV app toggles on both Pause and Unpause, so
      // repeating a state would undo it.
      if (sync.anchor?.paused === paused) return;
    }
    await this.#jellyfin.control(playerId, command);

    const now = this.#tracked.get(playerId);
    if (now?.itemId !== itemId) return; // it moved on in the meantime
    now.sync.expect(command.action === "seek" ? { positionMs: command.positionMs } : { paused }, Date.now());
    now.player = { ...now.player, anchor: now.sync.anchor! };
    this.#publish();
  }

  message(): PlayersMessage {
    return {
      serverTimeMs: Date.now(),
      jellyfinOk: this.#ok,
      players: [...this.#tracked.values()].map((tracked) => tracked.player),
    };
  }

  #start(): void {
    // Old positions are stale after a break with nobody listening.
    this.#tracked.clear();
    this.#lastActivity.clear();
    this.#lastCheckIn.clear();
    this.#others.clear();
    this.#offset.clear();
    this.#ok = true;
    this.#unannounced = true;
    if (!this.#polling) void this.#poll();
  }

  #stop(): void {
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
  }

  async #poll(): Promise<void> {
    this.#polling = true;
    let delayMs = POLL_MS * (0.7 + Math.random() * 0.6); // avoid locking step with the reports
    try {
      const sessions = await this.#jellyfin.sessions();
      const changed = this.apply(sessions, Date.now());
      if (changed || !this.#ok || this.#unannounced) {
        this.#ok = true;
        this.#publish();
      }
    } catch (error) {
      delayMs = RETRY_MS;
      if (this.#ok) {
        console.error("Can't read Jellyfin sessions:", error instanceof Error ? error.message : error);
        this.#ok = false;
        this.#publish();
      }
    }
    this.#polling = false;
    if (this.#listeners.size > 0) this.#timer = setTimeout(() => void this.#poll(), delayMs);
  }

  #publish(): void {
    this.#unannounced = false;
    const message = this.message();
    for (const listener of this.#listeners) listener(message);
  }

  /** Takes in one reading of all sessions. Returns true when players changed. */
  apply(sessions: JellyfinSession[], receivedAtMs: number): boolean {
    const next = new Map<string, Tracked>();
    let changed = false;

    // Every new timestamp says something about the clocks, so read them first.
    for (const session of sessions) {
      const activityMs = Date.parse(session.LastActivityDate);
      const known = this.#lastActivity.get(session.Id);
      if (known !== undefined && known !== activityMs) this.#offset.add(receivedAtMs - activityMs);
      this.#lastActivity.set(session.Id, activityMs);
    }

    for (const session of sessions) {
      const item = session.NowPlayingItem;
      if (!item || (item.MediaType && item.MediaType !== "Video")) {
        this.#others.delete(session.Id);
        continue;
      }

      const mediaSourceId = session.PlayState?.MediaSourceId || item.Id;
      const old = this.#tracked.get(session.Id);

      const seen = {
        positionMs: (session.PlayState?.PositionTicks ?? 0) / TICKS_PER_MS,
        paused: session.PlayState?.IsPaused ?? false,
        checkInMs: Date.parse(session.LastPlaybackCheckIn),
        activityMs: Date.parse(session.LastActivityDate),
        receivedAtMs,
      };
      const isNewReport = this.#lastCheckIn.get(session.Id) !== seen.checkInMs;
      if (old && this.#isOther(session.Id, old, item.Id, seen.paused, isNewReport, receivedAtMs)) {
        this.#lastCheckIn.set(session.Id, seen.checkInMs);
        changed ||= !old.player.openTwice;
        next.set(session.Id, { ...old, player: { ...old.player, openTwice: true } });
        continue;
      }
      const same = old?.itemId === item.Id && old.mediaSourceId === mediaSourceId;
      const sync = same ? old.sync : new PlaybackSync();
      // Before any clock sample, assume the latest activity has only just happened.
      const offsetMs = this.#offset.valueMs ?? receivedAtMs - seen.activityMs;
      const moved = sync.observe(seen, offsetMs);
      if (this.#onReport && this.#lastCheckIn.get(session.Id) !== seen.checkInMs) {
        this.#onReport({
          client: `${session.Client ?? "?"} ${session.ApplicationVersion ?? ""}`.trim(),
          sinceLastReportMs: seen.checkInMs - (this.#lastCheckIn.get(session.Id) ?? seen.checkInMs),
          positionMs: Math.round(seen.positionMs),
          paused: seen.paused,
          seenAfterMs: Math.round(receivedAtMs - seen.checkInMs - offsetMs),
        });
      }
      this.#lastCheckIn.set(session.Id, seen.checkInMs);

      const controllable = session.SupportsRemoteControl ?? false;
      const ignoredMs = this.#others.get(session.Id)?.lastIgnoredMs ?? -Infinity;
      const openTwice = sync.openTwice(receivedAtMs) || receivedAtMs - ignoredMs < OTHER_GONE_MS;
      if (same && !moved && old.player.controllable === controllable && old.player.openTwice === openTwice) {
        next.set(session.Id, old);
        continue;
      }
      changed = true;
      next.set(session.Id, {
        itemId: item.Id,
        mediaSourceId,
        sync,
        player: {
          id: session.Id,
          device: session.DeviceName ?? "Unknown device",
          client: session.Client ?? "",
          itemId: item.Id,
          title: item.SeriesName ?? item.Name ?? "Untitled",
          detail: describe(item),
          controllable,
          openTwice,
          anchor: sync.anchor!,
        },
      });
    }

    for (const id of this.#others.keys()) if (!next.has(id)) this.#others.delete(id);
    changed ||= next.size !== this.#tracked.size;
    this.#tracked = next;
    return changed;
  }

  /**
   * Whether a report is about another video, open in a second tab of the same
   * browser. Such tabs share one session, which shows whichever reported last,
   * so a session that returns to a video it just left has both open.
   */
  #isOther(
    sessionId: string,
    followed: Tracked,
    itemId: string,
    paused: boolean,
    isNewReport: boolean,
    nowMs: number,
  ): boolean {
    const other = this.#others.get(sessionId);
    if (itemId === followed.itemId) {
      if (other) other.ignoredInARow = 0;
      return false;
    }
    const playsInstead = !paused && followed.sync.anchor!.paused;
    if (other?.itemId === itemId && !playsInstead) {
      if (isNewReport) {
        other.ignoredInARow++;
        other.lastIgnoredMs = nowMs;
      }
      if (other.ignoredInARow < TAKE_OVER_REPORTS) return true;
      // Nothing more from the video followed: its tab was closed.
      this.#others.delete(sessionId);
      return false;
    }
    this.#others.set(sessionId, {
      itemId: followed.itemId,
      ignoredInARow: 0,
      lastIgnoredMs: other?.lastIgnoredMs ?? -Infinity,
    });
    return false;
  }
}

function describe(item: NonNullable<JellyfinSession["NowPlayingItem"]>): string {
  if (!item.SeriesName) return item.ProductionYear ? String(item.ProductionYear) : "";
  const number =
    item.ParentIndexNumber != null && item.IndexNumber != null
      ? `S${item.ParentIndexNumber} E${item.IndexNumber}`
      : "";
  return [number, item.Name].filter(Boolean).join(" · ");
}
