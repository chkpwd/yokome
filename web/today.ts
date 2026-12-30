import type { MadeCard } from "../src/shared/cards.ts";
import { $, button, element, getJson } from "./dom.ts";

/** The two tabs of the panel: looked up words, and the cards made today. */
const tabs = { words: $("tab-words"), cards: $("tab-cards") };
const panes = { words: $("words-pane"), cards: $("cards-pane") };
let open: keyof typeof tabs = "words";

function select(tab: keyof typeof tabs): void {
  open = tab;
  for (const name of ["words", "cards"] as const) {
    tabs[name].setAttribute("aria-pressed", String(name === tab));
    panes[name].hidden = name !== tab;
  }
  if (tab === "cards") void refresh();
}

function note(text: string, className = ""): void {
  const node = $("cards-note");
  node.textContent = text;
  node.className = className;
  node.hidden = text === "";
}

async function refresh(): Promise<void> {
  const list = panes.cards.querySelector("ul")!;
  try {
    const cards = await getJson<MadeCard[] | null>("/api/cards/today");
    // Without Anki there is nothing to switch to.
    $("tabs").hidden = cards === null;
    if (cards === null) return;
    note(cards.length === 0 ? "No cards made today." : "");
    list.replaceChildren(...cards.map(draw));
  } catch {
    list.replaceChildren();
    note("Can't reach Anki.", "bad");
  }
}

function draw(card: MadeCard): HTMLLIElement {
  const word = element("strong", "", card.word);
  const undo = button("Undo", () => void remove(), "undo");
  undo.setAttribute("aria-label", `Delete the card for ${card.word}`);
  async function remove(): Promise<void> {
    if (!confirm(`Delete the card for ${card.word} from Anki? Any reviews of it are lost too.`)) return;
    undo.disabled = true;
    try {
      const response = await fetch(`/api/cards/${card.id}`, { method: "DELETE" });
      // 404: it has gone already.
      if (!response.ok && response.status !== 404) throw new Error(String(response.status));
      await refresh();
    } catch {
      undo.disabled = false;
      note("Couldn't delete the card. Try again.", "bad");
    }
  }
  return element("li", "", element("div", "", word, element("span", "", card.sentence)), undo);
}

export function setUpToday(): void {
  tabs.words.addEventListener("click", () => select("words"));
  tabs.cards.addEventListener("click", () => select("cards"));
  document.addEventListener("card-made", () => {
    if (open === "cards") void refresh();
  });
  void refresh(); // says whether there is an Anki
}
