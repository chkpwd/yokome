import { positionAt, type Anchor } from "../shared/protocol.ts";

/** One reading of a Jellyfin session. Remote times are on Jellyfin's clock. */
export interface Observation {
  positionMs: number;
  paused: boolean;
  /** `LastPlaybackCheckIn`: when the TV last reported its real position. */
  checkInMs: number;
  /** `LastActivityDate`: also moves when Jellyfin adds a guessed second. */
  activityMs: number;
  receivedAtMs: number;
}

/** Jellyfin adds its first guessed second 1000 ms after a real report. */
const GUESS_AFTER_MS = 950;
/** Errors at least this large are a seek, not jitter. */
const JUMP_MS = 1000;
/** A report this soon after a command may still describe the time before it. */
const COMMAND_GRACE_MS = 1500;
/** A paused player repeats its position exactly, give or take rounding. */
const SAME_SPOT_MS = 20;
/** This many reports in a row from a second copy mean that it is the real one. */
const TAKE_OVER_REPORTS = 3;
/** A second copy reports every ten seconds or so while it is open. */
const SECOND_COPY_GONE_MS = 30_000;
/** Weight of a new report once the estimate has settled. */
const SETTLED_GAIN = 0.25;

/**
 * Follows the playback position of one item on one player.
 *
 * Between real reports Jellyfin advances the position by a guessed second at a
 * time, so only readings taken right after a report are used as measurements.
 */
export class PlaybackSync {
  #anchor: Anchor | null = null;
  #lastCheckInMs: number | null = null;
  #reportsSinceJump = 0;
  #graceUntilMs = 0;
  /** Where the player was last paused before a report from somewhere else. */
  #leftPausedAtMs: number | null = null;
  #ignoredInARow = 0;
  #ignored = 0;
  #lastIgnoredMs = 0;

  get anchor(): Anchor | null {
    return this.#anchor;
  }

  /**
   * True while a paused copy of the video is open beside the one followed.
   * Two tabs of one browser share a Jellyfin session, so their reports mix.
   */
  openTwice(nowMs: number): boolean {
    return this.#ignored >= 2 && nowMs - this.#lastIgnoredMs < SECOND_COPY_GONE_MS;
  }

  /**
   * Assumes that a command just sent to the TV worked, because its own report
   * can be seconds away. If it did not work, that report puts things right.
   */
  expect(change: { positionMs?: number; paused?: boolean }, nowMs: number): void {
    if (!this.#anchor) return;
    this.#jump(
      change.positionMs ?? positionAt(this.#anchor, nowMs),
      nowMs,
      change.paused ?? this.#anchor.paused,
      true,
    );
    this.#graceUntilMs = nowMs + COMMAND_GRACE_MS;
  }

  /** Returns true when the anchor changed. */
  observe(seen: Observation, clockOffsetMs: number): boolean {
    const isNewReport = seen.checkInMs !== this.#lastCheckInMs;
    const isFirst = this.#anchor === null;
    if (!isNewReport && !isFirst) return false;
    this.#lastCheckInMs = seen.checkInMs;

    if (seen.receivedAtMs < this.#graceUntilMs && this.#contradicts(seen)) return false;
    if (isNewReport && this.#isSecondCopy(seen)) return false;

    if (seen.paused) {
      // Nothing is guessed while paused, so the position is always real.
      this.#jump(seen.positionMs, seen.receivedAtMs, true, false);
      return true;
    }

    const checkInLocalMs = seen.checkInMs + clockOffsetMs;
    const ageMs = seen.receivedAtMs - checkInLocalMs;
    const guessed = ageMs >= GUESS_AFTER_MS || seen.activityMs - seen.checkInMs >= GUESS_AFTER_MS;

    if (guessed) {
      if (!isFirst) return false;
      // Joined between reports. The guess was right at the last activity, to
      // within a second, which is good enough until the next real report.
      const sinceActivityMs = Math.min(
        Math.max(seen.receivedAtMs - (seen.activityMs + clockOffsetMs), 0),
        1000,
      );
      this.#jump(seen.positionMs + sinceActivityMs, seen.receivedAtMs, false, true);
      return true;
    }

    const measuredMs = seen.positionMs + Math.max(ageMs, 0);
    const previous = this.#anchor;
    if (previous === null || previous.paused || previous.provisional) {
      this.#jump(measuredMs, seen.receivedAtMs, false, false);
      return true;
    }

    const expectedMs = positionAt(previous, seen.receivedAtMs);
    const errorMs = measuredMs - expectedMs;
    if (Math.abs(errorMs) >= JUMP_MS) {
      this.#jump(measuredMs, seen.receivedAtMs, false, false);
      return true;
    }

    // Average the first few reports, then keep following slowly.
    this.#reportsSinceJump += 1;
    const gain = Math.max(1 / this.#reportsSinceJump, SETTLED_GAIN);
    this.#anchor = {
      positionMs: expectedMs + errorMs * gain,
      atMs: seen.receivedAtMs,
      paused: false,
      provisional: false,
    };
    return true;
  }

  /**
   * Spots a paused copy by its return to exactly the place that was left behind.
   * A person who winds back to that place is believed after a few reports.
   */
  #isSecondCopy(seen: Observation): boolean {
    const anchor = this.#anchor;
    if (!anchor) return false;
    const elsewhere = Math.abs(seen.positionMs - positionAt(anchor, seen.receivedAtMs)) >= JUMP_MS;
    const known =
      this.#leftPausedAtMs !== null && Math.abs(seen.positionMs - this.#leftPausedAtMs) <= SAME_SPOT_MS;
    if (seen.paused && elsewhere && known && this.#ignoredInARow < TAKE_OVER_REPORTS - 1) {
      this.#ignoredInARow++;
      this.#ignored++;
      this.#lastIgnoredMs = seen.receivedAtMs;
      return true;
    }
    if (seen.paused && elsewhere && known) this.#ignored = 0; // it was the real one after all
    this.#ignoredInARow = 0;
    if (anchor.paused && !anchor.provisional && elsewhere) this.#leftPausedAtMs = anchor.positionMs;
    return false;
  }

  #contradicts(seen: Observation): boolean {
    const anchor = this.#anchor;
    if (!anchor) return false;
    const errorMs = seen.positionMs - positionAt(anchor, seen.receivedAtMs);
    return seen.paused !== anchor.paused || Math.abs(errorMs) >= JUMP_MS;
  }

  #jump(positionMs: number, atMs: number, paused: boolean, provisional: boolean): void {
    this.#reportsSinceJump = 1;
    this.#anchor = { positionMs, atMs, paused, provisional };
  }
}
