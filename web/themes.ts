import { THEME_IDS } from "../src/shared/config.ts";
import { $, element } from "./dom.ts";

/** The colours of each are in the style sheet, under its id. */
const THEMES: { id: (typeof THEME_IDS)[number]; name: string; about: string }[] = [
  { id: "blackboard", name: "Blackboard", about: "chalk on green" },
  { id: "latte", name: "Latte", about: "Catppuccin, light" },
  { id: "frappe", name: "Frappé", about: "Catppuccin, soft dark" },
  { id: "macchiato", name: "Macchiato", about: "Catppuccin, darker" },
  { id: "mocha", name: "Mocha", about: "Catppuccin, darkest" },
];
const KEY = "yokome-theme";

let fallback: string = THEME_IDS[0];

function saved(): string {
  try {
    const id = localStorage.getItem(KEY);
    return THEMES.find((theme) => theme.id === id)?.id ?? fallback;
  } catch {
    return fallback;
  }
}

function use(id: string): void {
  const root = document.documentElement;
  root.dataset.theme = id;
  // The browser's own bars take the colour of the page.
  const board = getComputedStyle(root).getPropertyValue("--board").trim();
  document.querySelector('meta[name="theme-color"]')!.setAttribute("content", board);
}

function choose(id: string): void {
  use(id);
  try {
    localStorage.setItem(KEY, id);
  } catch {
    // The choice then lasts until reload.
  }
}

export function setUpThemes(preset: string): void {
  fallback = preset;
  use(saved());
  $("fonts-open").addEventListener("click", () => {
    const current = saved();
    $("theme-list").replaceChildren(
      ...THEMES.map((theme) => {
        const radio = element("input");
        radio.type = "radio";
        radio.name = "theme";
        radio.checked = theme.id === current;
        radio.addEventListener("change", () => choose(theme.id));
        const swatch = element("span", "swatch", "あ");
        swatch.dataset.theme = theme.id;
        return element("label", "", radio, swatch, element("span", "name", element("b", "", theme.name), ` ${theme.about}`));
      }),
    );
  });
}
