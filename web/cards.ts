import type { CardRequest, CardState } from "../src/shared/cards.ts";
import type { Entry } from "../src/shared/dictionary.ts";
import { button, element } from "./dom.ts";

/** The lines a word was looked up in, kept so that a card can be made later. */
export interface Scene {
  playerId: string;
  itemId: string;
  track: number;
  cues: number[];
  offsetMs: number;
}

const post = (url: string, body: unknown) =>
  fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

/** Adds a button to each entry, once Anki has said which words it knows. */
export async function addCardButtons(
  entries: { entry: Entry; place: HTMLElement; start: number; length: number }[],
  scene: Scene,
): Promise<void> {
  let states: CardState[] | null;
  try {
    const words = entries.map(({ entry }) => ({ word: entry.expression, reading: entry.reading }));
    const response = await post("/api/cards/check", words);
    if (!response.ok) throw new Error(String(response.status));
    states = (await response.json()) as CardState[] | null;
  } catch {
    entries[0]?.place.append(element("span", "bad", "Can't reach Anki."));
    return;
  }
  if (!states) return; // no Anki
  entries.forEach(({ entry, place, start, length }, i) => {
    const note = element("span", "", states[i] === "known" ? "You already have a card for this in another deck." : "");
    note.setAttribute("role", "status");
    const add = button("Add to Anki", () => void make());
    const done = () => {
      add.textContent = "In Anki";
      add.disabled = true;
      note.textContent = "";
    };
    const made = () => {
      done();
      document.dispatchEvent(new Event("card-made"));
    };
    async function make(): Promise<void> {
      add.disabled = true;
      add.textContent = "Adding…";
      note.className = note.textContent = "";
      const request: CardRequest = {
        track: scene.track, cues: scene.cues, offsetMs: scene.offsetMs, start, length,
        word: entry.expression, reading: entry.reading,
      };
      let problem = "Couldn't make the card. Try again.";
      try {
        const response = await post(`/api/players/${scene.playerId}/cards?item=${scene.itemId}`, request);
        if (response.ok) return made();
        const { error } = (await response.json()) as { error: string };
        if (error === "duplicate") return done();
        if (error === "not playing") problem = "This episode isn't playing any more.";
      } catch {
        // Offline. The message below says enough.
      }
      add.disabled = false;
      add.textContent = "Add to Anki";
      note.className = "bad";
      note.textContent = problem;
    }
    place.append(add, note);
    if (states[i] === "made") done();
  });
}
