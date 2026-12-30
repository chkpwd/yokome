import type { Track } from "../src/shared/protocol.ts";

/** What this phone remembers about one TV. */
interface Settings {
  offsetMs: number;
  /** The last track chosen by hand, to pick its twin in the next episode. */
  track?: Pick<Track, "language" | "title" | "codec">;
}

const key = (playerId: string) => `yokome:${playerId}`;

export function load(playerId: string): Settings {
  try {
    const saved = JSON.parse(localStorage.getItem(key(playerId)) ?? "{}") as Partial<Settings>;
    return { ...saved, offsetMs: Number(saved.offsetMs) || 0 };
  } catch {
    return { offsetMs: 0 };
  }
}

export function save(playerId: string, change: Partial<Settings>): void {
  try {
    localStorage.setItem(key(playerId), JSON.stringify({ ...load(playerId), ...change }));
  } catch {
    // Private browsing can refuse storage. The setting then lasts until reload.
  }
}

export function chooseTrack(tracks: Track[], wanted: Settings["track"]): Track | undefined {
  const usable = tracks.filter((track) => track.text);
  const twin =
    wanted &&
    usable.find(
      (track) =>
        track.language === wanted.language && track.title === wanted.title && track.codec === wanted.codec,
    );
  return twin ?? usable.find((track) => track.suggested);
}

const AUTO_KEY = "yokome-auto-follow";

/** Whether to show a video as soon as it starts, without being asked. */
export function loadAutoFollow(fallback: boolean): boolean {
  try {
    const saved = localStorage.getItem(AUTO_KEY);
    return saved === null ? fallback : saved !== "off";
  } catch {
    return fallback;
  }
}

export function saveAutoFollow(on: boolean): void {
  try {
    localStorage.setItem(AUTO_KEY, on ? "on" : "off");
  } catch {
    // As above, it then lasts until reload.
  }
}

const SIDE_KEY = "yokome-side";

/** Whether the panel beside the script is open. */
export function loadSidePanel(fallback: boolean): boolean {
  try {
    const saved = localStorage.getItem(SIDE_KEY);
    return saved === null ? fallback : saved !== "closed";
  } catch {
    return fallback;
  }
}

export function saveSidePanel(open: boolean): void {
  try {
    localStorage.setItem(SIDE_KEY, open ? "open" : "closed");
  } catch {
    // As above, it then lasts until reload.
  }
}

const LISTENING_KEY = "yokome-listening";

/** Whether the lines are hidden until tapped. */
export function loadListening(fallback: boolean): boolean {
  try {
    const saved = localStorage.getItem(LISTENING_KEY);
    return saved === null ? fallback : saved === "on";
  } catch {
    return fallback;
  }
}

export function saveListening(on: boolean): void {
  try {
    localStorage.setItem(LISTENING_KEY, on ? "on" : "off");
  } catch {
    // As above, it then lasts until reload.
  }
}

const FRAME_KEY = "yokome-scene-frame";

/** Whether the picture follows the current line. */
export function loadSceneFrame(fallback: boolean): boolean {
  try {
    const saved = localStorage.getItem(FRAME_KEY);
    return saved === null ? fallback : saved === "on";
  } catch {
    return fallback;
  }
}

export function saveSceneFrame(on: boolean): void {
  try {
    localStorage.setItem(FRAME_KEY, on ? "on" : "off");
  } catch {
    // As above, it then lasts until reload.
  }
}

const MARKS_KEY = "yokome-mark-words";

/** Whether words not studied yet are underlined. */
export function loadMarkWords(fallback: boolean): boolean {
  try {
    const saved = localStorage.getItem(MARKS_KEY);
    return saved === null ? fallback : saved === "on";
  } catch {
    return fallback;
  }
}

export function saveMarkWords(on: boolean): void {
  try {
    localStorage.setItem(MARKS_KEY, on ? "on" : "off");
  } catch {
    // As above, it then lasts until reload.
  }
}
