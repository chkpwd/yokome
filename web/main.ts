import { ClockOffset } from "../src/shared/clock-offset.ts";
import { positionAt, type Cue, type Player, type PlayersMessage, type Track } from "../src/shared/protocol.ts";
import { linesAt } from "./cues.ts";
import { chooseTrack, load, save } from "./settings.ts";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const ui = {
  title: $("title"),
  detail: $("detail"),
  connection: $("connection"),
  notice: $("notice"),
  players: $("players"),
  lines: $("lines"),
  previous: $("previous"),
  current: $("current"),
  next: $("next"),
  controls: $("controls"),
  track: $<HTMLSelectElement>("track"),
  earlier: $("earlier"),
  offset: $("offset"),
  later: $("later"),
  switch: $("switch"),
};

let players: Player[] = [];
let chosenId: string | null = null;
let player: Player | null = null;
let tracks: Track[] = [];
let cues: Cue[] = [];
let trackIndex: number | null = null;
let offsetMs = 0;
let notice = "";
/** Goes up whenever older subtitle requests stop mattering. */
let request = 0;
const clock = new ClockOffset(40);

// --- Connection -----------------------------------------------------------

let events: EventSource | null = null;
let lastHeard = 0;

function connect(): void {
  events?.close();
  setConnection("connecting", "Connecting");
  clock.clear();
  void measureClock();
  lastHeard = Date.now();
  events = new EventSource("/api/events");
  events.addEventListener("players", (event) => {
    lastHeard = Date.now();
    receive(JSON.parse(event.data) as PlayersMessage);
  });
  events.addEventListener("ping", () => (lastHeard = Date.now()));
  // The browser retries by itself unless the server refused outright.
  events.addEventListener("error", () => setConnection("offline", "Reconnecting"));
}

/** Compares clocks using the quickest of a few round trips. */
async function measureClock(): Promise<void> {
  let best = Infinity;
  for (let i = 0; i < 5; i++) {
    try {
      const sent = Date.now();
      const reply = (await (await fetch("/api/time", { cache: "no-store" })).json()) as { serverTimeMs: number };
      const received = Date.now();
      if (received - sent < best) {
        best = received - sent;
        clock.add(received - best / 2 - reply.serverTimeMs);
      }
    } catch {
      return; // the event stream reports connection trouble
    }
  }
}

function setConnection(state: "connecting" | "live" | "offline", label: string): void {
  if (ui.connection.dataset.state === state && ui.connection.textContent === label) return;
  ui.connection.dataset.state = state;
  ui.connection.textContent = label;
}

setInterval(() => {
  if (document.visibilityState === "visible" && Date.now() - lastHeard > 40_000) connect();
}, 5_000);

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible") return;
  connect(); // iOS drops the stream silently while the phone is locked
  void keepAwake();
});

// --- Players and tracks ---------------------------------------------------

function receive(message: PlayersMessage): void {
  clock.add(Date.now() - message.serverTimeMs);
  players = message.players;
  if (message.jellyfinOk) setConnection("live", "Live");
  else setConnection("offline", "Jellyfin unreachable");

  const stillThere = players.find((candidate) => candidate.id === chosenId);
  const next = stillThere ?? (players.length === 1 ? players[0]! : null);
  const changed = next?.id !== player?.id || next?.itemId !== player?.itemId;
  player = next;
  if (changed) void open();
  render();
}

async function open(): Promise<void> {
  const mine = ++request;
  tracks = [];
  cues = [];
  trackIndex = null;
  ui.track.replaceChildren();
  if (!player) return;
  offsetMs = load(player.id).offsetMs;
  renderOffset();
  notice = "Looking for subtitles…";
  const { id, itemId } = player;
  try {
    const found = await getJson<Track[]>(`/api/players/${id}/tracks?item=${itemId}`);
    if (mine !== request) return;
    tracks = found;
  } catch {
    if (mine === request) retry("Couldn't load the subtitle tracks.", open);
    return;
  }
  fillTracks();
  const choice = chooseTrack(tracks, load(id).track);
  if (choice) await show(choice.index);
  else {
    notice = tracks.some((track) => track.text)
      ? "No Japanese subtitles found. You can pick another track below."
      : tracks.length > 0
        ? "This video only has image subtitles, which can't be read as text."
        : "This video has no subtitles.";
    render();
  }
}

async function show(index: number): Promise<void> {
  if (!player) return;
  const mine = ++request;
  cues = [];
  trackIndex = index;
  ui.track.value = String(index);
  notice = "Loading subtitles. The first time can take a minute or two.";
  render();
  try {
    const found = await getJson<Cue[]>(
      `/api/players/${player.id}/tracks/${index}/cues?item=${player.itemId}`,
    );
    if (mine !== request) return;
    cues = found;
    notice = cues.length > 0 ? "" : "This track is empty.";
    render();
  } catch {
    if (mine === request) retry("Couldn't load this subtitle track.", () => show(index));
  }
}

function retry(message: string, action: () => Promise<void>): void {
  notice = `${message} Trying again…`;
  render();
  const mine = request;
  setTimeout(() => {
    if (mine === request) void action();
  }, 5_000);
}

async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(String(response.status));
  return response.json() as Promise<T>;
}

function languageName(code: string | null): string {
  if (!code || code === "und") return "Unknown language";
  try {
    return new Intl.DisplayNames(["en"], { type: "language" }).of(code) ?? code;
  } catch {
    return code;
  }
}

function fillTracks(): void {
  const placeholder = new Option("Choose a track", "", true, true);
  placeholder.disabled = true;
  ui.track.replaceChildren(
    placeholder,
    ...tracks.map((track) => {
      const codec = track.codec === "subrip" ? "SRT" : track.codec.toUpperCase();
      const format = track.external ? `${codec} file` : codec;
      const label = [languageName(track.language), track.title, format].filter(Boolean).join(" · ");
      const option = new Option(track.text ? label : `${label} (images, not supported)`, String(track.index));
      option.disabled = !track.text;
      return option;
    }),
  );
}

ui.track.addEventListener("change", () => {
  const track = tracks.find((candidate) => String(candidate.index) === ui.track.value);
  if (!track || !player) return;
  save(player.id, { track: { language: track.language, title: track.title, codec: track.codec } });
  void show(track.index);
});

ui.switch.addEventListener("click", () => {
  chosenId = null;
  player = null;
  void open();
  render();
});

// --- Timing control -------------------------------------------------------

function setOffset(ms: number): void {
  if (!player) return;
  offsetMs = Math.round(Math.max(-30_000, Math.min(30_000, ms)) / 100) * 100;
  save(player.id, { offsetMs });
  renderOffset();
}

function renderOffset(): void {
  const sign = offsetMs > 0 ? "+" : offsetMs < 0 ? "−" : "";
  ui.offset.textContent = `${sign}${(Math.abs(offsetMs) / 1000).toFixed(1)} s`;
}

/** One step per tap, and repeated steps while held. */
function stepper(button: HTMLElement, stepMs: number): void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let repeated = false;
  const stop = () => clearTimeout(timer);
  const repeat = () => {
    repeated = true;
    setOffset(offsetMs + stepMs);
    timer = setTimeout(repeat, 100);
  };
  button.addEventListener("pointerdown", () => {
    repeated = false;
    stop();
    timer = setTimeout(repeat, 450);
  });
  for (const event of ["pointerup", "pointercancel", "pointerleave"]) button.addEventListener(event, stop);
  button.addEventListener("contextmenu", (event) => event.preventDefault());
  button.addEventListener("click", () => {
    if (!repeated) setOffset(offsetMs + stepMs);
    repeated = false;
  });
}
stepper(ui.earlier, -100);
stepper(ui.later, 100);
ui.offset.addEventListener("click", () => setOffset(0));

// --- Drawing --------------------------------------------------------------

function setText(element: HTMLElement, text: string): void {
  if (element.textContent !== text) element.textContent = text;
}

function render(): void {
  const choosing = !player && players.length > 1;
  setText(ui.title, player?.title ?? "Yokome");
  setText(ui.detail, player ? [player.detail, player.device].filter(Boolean).join(" · ") : "");
  setText(
    ui.notice,
    player ? notice : choosing ? "Which one are you watching?" : "Play something on Jellyfin and it will show up here.",
  );
  ui.controls.hidden = !player;
  ui.lines.hidden = !player || cues.length === 0;
  ui.switch.hidden = players.length < 2;
  ui.players.hidden = !choosing;
  if (choosing) {
    ui.players.replaceChildren(
      ...players.map((candidate) => {
        const button = document.createElement("button");
        button.type = "button";
        const name = document.createElement("strong");
        name.textContent = candidate.device;
        const what = document.createElement("span");
        what.textContent = [candidate.title, candidate.detail].filter(Boolean).join(" · ");
        button.append(name, what);
        button.addEventListener("click", () => {
          chosenId = candidate.id;
          player = players.find((current) => current.id === candidate.id) ?? null;
          void open();
          render();
        });
        return button;
      }),
    );
  } else {
    ui.players.replaceChildren();
  }
}

function draw(): void {
  if (player && cues.length > 0) {
    const serverNow = Date.now() - (clock.valueMs ?? 0);
    // A positive offset shows lines later, so it looks further back.
    const lines = linesAt(cues, positionAt(player.anchor, serverNow) - offsetMs);
    setText(ui.previous, lines.previous);
    setText(ui.current, lines.current);
    setText(ui.next, lines.next);
  }
  requestAnimationFrame(draw);
}

// --- Keeping the screen on ------------------------------------------------

let lock: WakeLockSentinel | null = null;

async function keepAwake(): Promise<void> {
  if (!("wakeLock" in navigator) || (lock && !lock.released)) return;
  try {
    lock = await navigator.wakeLock.request("screen");
  } catch {
    // Refused, for example in Low Power Mode. The next tap tries again.
  }
}
document.addEventListener("click", () => void keepAwake());

render();
connect();
void keepAwake();
requestAnimationFrame(draw);
