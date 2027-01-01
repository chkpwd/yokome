import { BUILT_IN, type PageDefaults } from "../src/shared/config.ts";
import { ClockOffset } from "../src/shared/clock-offset.ts";
import { positionAt, type Command, type Cue, type Player, type PlayersMessage, type Track } from "../src/shared/protocol.ts";
import { activeAt, formatTime, lastStarted, LEAD_IN_MS, lineToPlay } from "./cues.ts";
import { hasDictionaries, openDictionaries, refresh as refreshDictionaries } from "./dictionaries.ts";
import { $, element, getJson } from "./dom.ts";
import { toFollow } from "./follow.ts";
import { setUpFonts } from "./fonts.ts";
import { showFrame } from "./frame.ts";
import { fitLine, setUpLayout } from "./layout.ts";
import { setUpThemes } from "./themes.ts";
import { setUpToday } from "./today.ts";
import { joined, pieces, type Range } from "./marks.ts";
import { setUpHelp } from "./help.ts";
import { closeLookup, lookUp, lookupOpen, setPlayable, setUpLookup, tappedIndex } from "./lookup.ts";
import { actionFor, type Action } from "./keys.ts";
import { lineSaved, setSavedPlayable, setUpSaved, toggleSaved, type SavedLine } from "./saved.ts";
import { chooseTrack, load, loadAutoFollow, loadListening, loadMarkWords, loadSceneFrame, loadSidePanel, save, saveAutoFollow, saveListening, saveMarkWords, saveSceneFrame, saveSidePanel } from "./settings.ts";

const ui = {
  title: $("title"),
  detail: $("detail"),
  connection: $("connection"),
  still: $<HTMLImageElement>("still"),
  line: $("line"),
  notice: $("notice"),
  players: $("players"),
  transcript: $("transcript"),
  follow: $("follow"),
  problem: $("problem"),
  twice: $("twice"),
  transport: $("transport"),
  back: $("back"),
  replay: $("replay"),
  playpause: $("playpause"),
  forward: $("forward"),
  save: $<HTMLButtonElement>("save-line"),
  controls: $("controls"),
  track: $<HTMLSelectElement>("track"),
  earlier: $("earlier"),
  offset: $("offset"),
  later: $("later"),
  stop: $("stop"),
  auto: $<HTMLInputElement>("auto"),
  panel: $("panel"),
  find: $<HTMLButtonElement>("find-subtitles"),
  sceneFrame: $<HTMLInputElement>("scene-frame"),
  markWords: $<HTMLInputElement>("mark-words"),
  listening: $<HTMLInputElement>("listening"),
};

let players: Player[] = [];
let chosenId: string | null = null;
let autoFollow = BUILT_IN.autoFollow;
let keyboard = BUILT_IN.keyboard;
/** Set by Stop, until something is picked. */
let stopped = false;
let player: Player | null = null;
let tracks: Track[] = [];
let cues: Cue[] = [];
let offsetMs = 0;
let notice = "";
let jellyfinOk = true;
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

function setConnection(state: "connecting" | "live" | "paused" | "offline", label: string): void {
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
  jellyfinOk = message.jellyfinOk;

  update();
}

/** Moves to whichever player should be shown now. */
function update(): void {
  const next = toFollow(players, chosenId, autoFollow && !stopped);
  const changed = next?.id !== player?.id || next?.itemId !== player?.itemId;
  player = next;
  if (changed) void open();
  render();
  showState();
}

function showState(): void {
  if (!jellyfinOk) setConnection("offline", "Jellyfin unreachable");
  else if (player?.anchor.paused) setConnection("paused", "Paused");
  else setConnection("live", player ? "Live" : "Connected");
}

async function open(): Promise<void> {
  const mine = ++request;
  tracks = [];
  looked = false;
  setSearching(false);
  setCues([]);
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
    looked = true;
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
  setCues([]);
  ui.track.value = String(index);
  notice = "Loading subtitles. The first time can take a minute or two.";
  render();
  try {
    const found = await getJson<Cue[]>(
      `/api/players/${player.id}/tracks/${index}/cues?item=${player.itemId}`,
    );
    if (mine !== request) return;
    setCues(found);
    notice = cues.length > 0 ? "" : "This track is empty.";
    render();
    void loadMarks();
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

ui.stop.addEventListener("click", () => {
  stopped = true;
  chosenId = null;
  update();
});

ui.auto.addEventListener("change", () => {
  autoFollow = ui.auto.checked;
  saveAutoFollow(autoFollow);
  if (autoFollow) stopped = false;
  else chosenId = player?.id ?? chosenId; // what is on screen stays
  update();
});

// --- Missing subtitles ----------------------------------------------------

/** Whether the server can ask Bazarr. */
let canFind = false;
/** Whether the tracks of this video are known. */
let looked = false;

const SEARCH_EVERY_MS = 10_000;
const SEARCHES = 18;

function setSearching(on: boolean): void {
  ui.find.disabled = on;
  ui.find.textContent = on ? "Searching…" : "Find Japanese subtitles";
}

/** Bazarr only says that it will search, so this looks for the track until it turns up. */
async function findSubtitles(): Promise<void> {
  if (!player) return;
  const { id, itemId } = player;
  const mine = request;
  const stale = () => mine !== request;
  const say = (text: string) => {
    notice = text;
    render();
  };
  setSearching(true);
  try {
    const response = await fetch(`/api/players/${id}/subtitles?item=${itemId}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    if (stale()) return;
    if (!response.ok) {
      setSearching(false);
      return say(response.status === 404 ? "Bazarr doesn't have this video." : "Couldn't ask Bazarr. Try again.");
    }
  } catch {
    if (!stale()) {
      setSearching(false);
      say("Couldn't ask Bazarr. Try again.");
    }
    return;
  }
  say("Bazarr is searching. This can take a few minutes.");
  for (let i = 0; i < SEARCHES; i++) {
    await new Promise((done) => setTimeout(done, SEARCH_EVERY_MS));
    if (stale()) return;
    const found = await getJson<Track[]>(`/api/players/${id}/tracks?item=${itemId}&refresh=1`).catch(() => null);
    if (stale()) return;
    const choice = found?.find((track) => track.suggested);
    if (found && choice) {
      tracks = found;
      fillTracks();
      setSearching(false);
      await show(choice.index);
      return;
    }
  }
  setSearching(false);
  say("No subtitles turned up. Bazarr's history says what it found.");
}

ui.find.addEventListener("click", () => void findSubtitles());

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

/** The picture of what is playing. Many videos have none. */
function showStill(image: HTMLImageElement, of: Player | null): void {
  const source = of ? `/api/players/${of.id}/image?item=${of.itemId}` : "";
  if (image.dataset.source === source) return;
  image.dataset.source = source;
  if (image === ui.still) {
    image.hidden = true;
    image.onload = () => (image.hidden = false);
  }
  if (source) image.src = source;
  else image.removeAttribute("src");
}

function render(): void {
  const choosing = !player && players.length > 0;
  setText(ui.title, player?.title ?? "Yokome");
  setText(ui.detail, player ? [player.detail, player.device].filter(Boolean).join(" · ") : "");
  setText(
    ui.notice,
    player ? notice : choosing ? "Which one are you watching?" : "Play something on Jellyfin and it will show up here.",
  );
  document.body.classList.toggle("idle", !player);
  document.body.classList.toggle("choosing", choosing);
  showStill(ui.still, player);
  setPlayable(player?.controllable ? player.itemId : null);
  setSavedPlayable(player?.controllable ? player.itemId : null);
  ui.find.hidden = !canFind || !player || !looked || tracks.some((track) => track.suggested);
  ui.line.hidden = !player || cues.length === 0;
  ui.controls.hidden = !player;
  ui.transcript.hidden = !player || cues.length === 0;
  ui.transport.hidden = !player?.controllable;
  ui.twice.hidden = !player?.openTwice;
  setText(
    ui.twice,
    player?.openTwice
      ? `Two videos are open in ${player.device}. Close the other one, or pausing and jumping may not reach the one you're watching.`
      : "",
  );
  const paused = player?.anchor.paused ?? false;
  ui.playpause.dataset.paused = String(paused);
  ui.playpause.setAttribute("aria-label", paused ? "Play" : "Pause");
  for (const button of [ui.back, ui.replay, ui.forward]) {
    (button as HTMLButtonElement).disabled = cues.length === 0;
  }
  if (ui.transcript.dataset.controllable !== String(player?.controllable ?? false)) {
    ui.transcript.dataset.controllable = String(player?.controllable ?? false);
    for (const row of rows) row.querySelector("button")!.disabled = !player?.controllable;
  }
  ui.stop.hidden = !player;
  ui.players.hidden = !choosing;
  if (choosing) {
    ui.players.replaceChildren(
      ...players.map((candidate) => {
        const button = element("button");
        button.type = "button";
        const still = element("img");
        still.alt = "";
        showStill(still, candidate);
        const what = [candidate.title, candidate.detail].filter(Boolean).join(" · ");
        button.append(still, element("div", "", element("strong", "", candidate.device), element("span", "", what)));
        button.addEventListener("click", () => {
          stopped = false;
          chosenId = candidate.id;
          update();
        });
        return button;
      }),
    );
  } else {
    ui.players.replaceChildren();
  }
}

/** The position in the subtitle track, which the offset shifts from the video's. */
function subtitlePosition(): number {
  if (!player) return 0;
  // A positive offset shows lines later, so it looks further back.
  return positionAt(player.anchor, Date.now() - (clock.valueMs ?? 0)) - offsetMs;
}

function draw(): void {
  if (player && cues.length > 0) {
    const position = subtitlePosition();
    const active = activeAt(cues, position);
    if (active.join() !== shown.join()) {
      for (const index of shown) rows[index]?.classList.remove("active");
      for (const index of active) rows[index]?.classList.add("active");
      shown = active;
    }
    const latest = lastStarted(cues, position);
    if (active.length > 0) spoken = active;
    else if (!spoken.includes(latest)) spoken = latest >= 0 ? [latest] : [];
    if (!lookupOpen()) {
      showLine(spoken);
      ui.line.classList.toggle("past", active.length === 0);
    }
    const target = Math.max(active[0] ?? latest, 0);
    if (following && target !== centred) centre(target);
  }
  followPicture();
  requestAnimationFrame(draw);
}

// --- The picture of the moment --------------------------------------------

let sceneFrame = BUILT_IN.sceneFrame;

/** Asks for the picture of the current line, but only while the panel shows it. */
function followPicture(): void {
  const cue = cues[spoken[0] ?? -1];
  const seen = sidePanel && ui.panel.offsetParent !== null && !lookupOpen() && document.visibilityState === "visible";
  if (!sceneFrame || !player || !cue || !seen) return showFrame(ui.still, null);
  const at = Math.max(Math.round((cue.startMs + cue.endMs) / 2 + offsetMs), 0);
  showFrame(ui.still, `/api/players/${player.id}/frame?item=${player.itemId}&at=${at}`);
}

ui.sceneFrame.addEventListener("change", () => {
  sceneFrame = ui.sceneFrame.checked;
  saveSceneFrame(sceneFrame);
  if (sceneFrame) return;
  showFrame(ui.still, null);
  ui.still.dataset.source = ""; // brings back the picture of the video
  showStill(ui.still, player);
});

// --- Words not studied yet ------------------------------------------------

let markWords = BUILT_IN.markWords;
/** For each line of the track, where its unstudied words are. */
let unstudied: Range[][] = [];

/** Writes a text into an element, with its unstudied words underlined. */
function underline(into: HTMLElement, text: string, ranges: Range[]): void {
  into.replaceChildren(...pieces(text, ranges).map((part) => (part.marked ? element("span", "unstudied", part.text) : part.text)));
}

function drawMarks(): void {
  rows.forEach((row, index) => underline(row.querySelector("p")!, cues[index]!.text, unstudied[index] ?? []));
  // The line at the top is drawn again on the next frame, unless a word is being looked up in it.
  if (!lookupOpen()) lineShown = [];
}

/** Asked for after the lines, which mustn't wait for it. */
async function loadMarks(): Promise<void> {
  unstudied = [];
  const mine = request;
  if (!markWords || !player || cues.length === 0) return drawMarks();
  try {
    const found = await getJson<Range[][] | null>(
      `/api/players/${player.id}/tracks/${Number(ui.track.value)}/unstudied?item=${player.itemId}`,
    );
    if (mine !== request || !markWords) return;
    unstudied = found ?? [];
    drawMarks();
  } catch {
    // The lines stay without underlines.
  }
}

ui.markWords.addEventListener("change", () => {
  markWords = ui.markWords.checked;
  saveMarkWords(markWords);
  void loadMarks();
});

// --- The line being said --------------------------------------------------

/** The latest lines to be said, which stay up in the pause after them. */
let spoken: number[] = [];
/** The lines at the top of the page: the spoken ones, or the ones being looked up. */
let lineShown: number[] = [];

function showLine(indexes: number[]): void {
  if (indexes.join() === lineShown.join() && ui.line.querySelector("mark") === null) return;
  lineShown = indexes;
  const texts = indexes.map((index) => cues[index]!.text);
  underline(ui.line, texts.join("\n"), joined(texts, indexes.map((index) => unstudied[index] ?? [])));
  showRevealed();
  showSaveButton();
  fitLine();
  ui.line.scrollTop = 0;
}

ui.line.addEventListener("click", (event) => {
  if (reveal(lineShown)) return;
  const at = tappedIndex(ui.line, event);
  if (at !== null) startLookup(lineShown, at);
});

// --- Listening mode -------------------------------------------------------

let listening = BUILT_IN.listening;
/** Lines that were tapped to be read, by number. */
const revealed = new Set<number>();

function showRevealed(): void {
  rows.forEach((row, index) => row.classList.toggle("revealed", revealed.has(index)));
  ui.line.classList.toggle("revealed", lineShown.length > 0 && lineShown.every((index) => revealed.has(index)));
}

/** Shows hidden lines. True when there was something to show, so the tap is used up. */
function reveal(indexes: number[]): boolean {
  if (!listening || indexes.every((index) => revealed.has(index))) return false;
  for (const index of indexes) revealed.add(index);
  showRevealed();
  return true;
}

function setListening(on: boolean): void {
  listening = on;
  ui.listening.checked = on;
  document.body.classList.toggle("listening", on);
  revealed.clear();
  showRevealed();
}

ui.listening.addEventListener("change", () => {
  setListening(ui.listening.checked);
  saveListening(listening);
});

// --- Lines saved for later ------------------------------------------------

const videoTitle = (of: Player) => [of.title, of.detail].filter(Boolean).join(" · ");

function toSave(indexes: number[]): SavedLine[] {
  if (!player) return [];
  const { itemId } = player;
  const title = videoTitle(player);
  return indexes.map((index) => ({ line: cues[index]!.text, itemId, title, atMs: cues[index]!.startMs }));
}

function showSaveButton(): void {
  const lines = toSave(lineShown);
  ui.save.disabled = lines.length === 0;
  ui.save.setAttribute("aria-pressed", String(lines.length > 0 && lines.every(lineSaved)));
}

function showSaved(): void {
  toSave(cues.map((_, index) => index)).forEach((line, index) => rows[index]?.classList.toggle("saved", lineSaved(line)));
  showSaveButton();
}

// The video plays on. Pausing for every word is what this is there to avoid.
ui.save.addEventListener("click", () => toggleSaved(toSave(lineShown)));

// --- Transcript -----------------------------------------------------------

let rows: HTMLLIElement[] = [];
let shown: number[] = [];
let following = true;
let centred = -1;

function setCues(next: Cue[]): void {
  closeLookup(false);
  cues = next;
  shown = [];
  spoken = [];
  revealed.clear();
  unstudied = [];
  showLine([]);
  centred = -1;
  setFollowing(true);
  rows = cues.map((cue, index) => {
    const row = document.createElement("li");
    const seek = document.createElement("button");
    seek.type = "button";
    seek.className = "seek";
    seek.disabled = !player?.controllable;
    const time = document.createElement("time");
    time.textContent = formatTime(cue.startMs);
    seek.append(time);
    seek.setAttribute("aria-label", `Play from ${formatTime(cue.startMs)}`);
    seek.addEventListener("click", () => playLine(cue));
    const text = document.createElement("p");
    text.textContent = cue.text;
    row.append(seek, text);
    row.addEventListener("click", (event) => {
      if (seek.contains(event.target as Node) || !getSelection()?.isCollapsed) return;
      if (reveal([index])) return;
      const at = tappedIndex(text, event);
      if (at === null) return playLine(cue);
      const elsewhere = !spoken.includes(index);
      const paused = startLookup([index], at);
      if (elsewhere) void paused.then(() => moveTo(cue));
    });
    return row;
  });
  ui.transcript.replaceChildren(...rows);
  showRevealed();
  showSaved();
}

function centre(index: number): void {
  const row = rows[index];
  if (!row || ui.transcript.hidden) return;
  const top = row.offsetTop - (ui.transcript.clientHeight - row.offsetHeight) / 2;
  // Gliding is for the next line or so. Longer trips would only blur past.
  const near = centred >= 0 && Math.abs(top - ui.transcript.scrollTop) < ui.transcript.clientHeight;
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  ui.transcript.scrollTo({ top, behavior: near && !calm ? "smooth" : "instant" });
  centred = index;
}

function setFollowing(on: boolean): void {
  following = on;
  ui.follow.hidden = on;
  if (on) centred = -1;
}

// Only a person's own scrolling stops the transcript from following.
for (const event of ["wheel", "touchmove"]) {
  ui.transcript.addEventListener(event, () => setFollowing(false), { passive: true });
}
ui.transcript.addEventListener("keydown", (event) => {
  if (["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End"].includes(event.key)) setFollowing(false);
});
ui.follow.addEventListener("click", () => setFollowing(true));
window.addEventListener("resize", () => (centred = -1));

// --- Looking up words -----------------------------------------------------

/** Whether the lookup paused the player, so that closing it should resume. */
let pausedForLookup = false;

async function pauseForLookup(): Promise<void> {
  if (hasDictionaries() && player?.controllable && !player.anchor.paused) {
    pausedForLookup = true;
    await control({ action: "pause" });
  }
}

/** Resolves when the player has been told to pause. */
function startLookup(indexes: number[], at: number): Promise<void> {
  const paused = pauseForLookup();
  showLine(indexes);
  ui.line.classList.remove("past");
  const track = Number(ui.track.value);
  const scene =
    player && tracks.some((candidate) => candidate.index === track)
      ? { playerId: player.id, itemId: player.itemId, track, cues: indexes, offsetMs }
      : null;
  const first = cues[indexes[0]!];
  const origin = player && first ? { itemId: player.itemId, title: videoTitle(player), atMs: first.startMs } : null;
  void lookUp(ui.line.textContent!, at, scene, origin);
  return paused;
}

setUpLookup({
  ready: hasDictionaries,
  addDictionary: openDictionaries,
  onReopen: () => void pauseForLookup(),
  play: (atMs) => playLine({ startMs: atMs, endMs: atMs, text: "" }),
  mark: (start, end) => {
    const text = ui.line.textContent!;
    ui.line.replaceChildren(text.slice(0, start), element("mark", "", text.slice(start, end)), text.slice(end));
  },
  onClose: (resume) => {
    if (resume && pausedForLookup && player?.anchor.paused) void control({ action: "play" });
    pausedForLookup = false;
  },
});

// --- Playback control -----------------------------------------------------

let problemTimer: ReturnType<typeof setTimeout> | undefined;

async function control(command: Command): Promise<void> {
  if (!player) return;
  try {
    const response = await fetch(`/api/players/${player.id}/control?item=${player.itemId}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(command),
    });
    if (!response.ok) throw new Error(String(response.status));
    ui.problem.hidden = true;
  } catch {
    ui.problem.textContent = `Couldn't reach ${player?.device ?? "the player"}. Try again.`;
    ui.problem.hidden = false;
    clearTimeout(problemTimer);
    problemTimer = setTimeout(() => (ui.problem.hidden = true), 5_000);
  }
}

/** Goes to a line without starting the player. Just inside it, so that it counts as the current one. */
function moveTo(cue: Cue): void {
  if (!player?.controllable) return;
  setFollowing(true);
  void control({ action: "seek", positionMs: Math.max(cue.startMs + offsetMs + 50, 0) });
}

function playLine(cue: Cue | undefined): void {
  if (!cue || !player?.controllable) return;
  closeLookup(false);
  setFollowing(true);
  const { paused } = player.anchor;
  void control({ action: "seek", positionMs: Math.max(cue.startMs + offsetMs - LEAD_IN_MS, 0) }).then(() => {
    if (paused) return control({ action: "play" });
  });
}

ui.playpause.addEventListener("click", () => {
  if (!player) return;
  const { paused } = player.anchor;
  if (paused) closeLookup(false);
  void control({ action: paused ? "play" : "pause" });
});
ui.back.addEventListener("click", () => playLine(lineToPlay(cues, subtitlePosition(), -1)));
ui.replay.addEventListener("click", () => playLine(lineToPlay(cues, subtitlePosition(), 0)));
ui.forward.addEventListener("click", () => playLine(lineToPlay(cues, subtitlePosition(), 1)));

// --- The panel beside the script ------------------------------------------

let sidePanel = BUILT_IN.sidePanel;

function showSidePanel(open: boolean): void {
  sidePanel = open;
  document.body.classList.toggle("no-side", !open);
  ui.panel.textContent = open ? "Hide panel" : "Show panel";
  ui.panel.setAttribute("aria-expanded", String(open));
  centred = -1; // the lines wrap differently now
}

ui.panel.addEventListener("click", () => {
  showSidePanel(!sidePanel);
  saveSidePanel(sidePanel);
});

// --- Keyboard ---------------------------------------------------------------

const press: Record<Action, () => void> = {
  back: () => ui.back.click(),
  replay: () => ui.replay.click(),
  forward: () => ui.forward.click(),
  playpause: () => ui.playpause.click(),
  follow: () => setFollowing(true),
  earlier: () => setOffset(offsetMs - 100),
  later: () => setOffset(offsetMs + 100),
  listening: () => ui.listening.click(),
  save: () => ui.save.click(),
  panel: () => {
    // Only where the button is, so that a key can't change what isn't on screen.
    if (ui.panel.offsetParent) ui.panel.click();
  },
};

document.addEventListener("keydown", (event) => {
  const action = keyboard ? actionFor(event) : null;
  if (!action || !player || document.querySelector("dialog[open]")) return;
  const at = event.target as Element;
  if (at.closest("select, textarea, input:not([type=checkbox])")) return;
  // Space already presses whatever button or box has the focus.
  if (event.key === " " && at.closest("button, input")) return;
  if (["back", "replay", "forward", "playpause"].includes(action) && ui.transport.hidden) return;
  event.preventDefault();
  press[action]();
});

// --- Start ----------------------------------------------------------------

/** Waits for the server's defaults, which decide whether a video is followed at once. */
async function start(): Promise<void> {
  const defaults = await getJson<PageDefaults>("/api/config").catch(() => BUILT_IN);
  setUpThemes(defaults.theme);
  setUpFonts(defaults.font);
  autoFollow = loadAutoFollow(defaults.autoFollow);
  ui.auto.checked = autoFollow;
  keyboard = defaults.keyboard;
  canFind = "findSubtitles" in defaults && defaults.findSubtitles === true;
  showSidePanel(loadSidePanel(defaults.sidePanel));
  setListening(loadListening(defaults.listening));
  sceneFrame = loadSceneFrame(defaults.sceneFrame);
  ui.sceneFrame.checked = sceneFrame;
  markWords = loadMarkWords(defaults.markWords);
  ui.markWords.checked = markWords;
  setUpHelp(keyboard);
  connect();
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

setUpLayout();
setUpToday();
setUpSaved({
  play: (atMs) => playLine({ startMs: atMs, endMs: atMs, text: "" }),
  onChange: showSaved,
});
render();
void start();
void refreshDictionaries();
void keepAwake();
requestAnimationFrame(draw);
