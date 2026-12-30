import { $, element } from "./dom.ts";

interface Preset {
  id: string;
  name: string;
  about: string;
  /** The line being said, titles and headwords. */
  line: string;
  /** Everything else. */
  text: string;
  /** Loads the font faces. The browser then fetches only the characters it needs. */
  faces?: () => Promise<unknown>;
}

const BIZ = "BIZ UDPGothic";

/** Only fonts made for Japanese: others draw some kanji in their Chinese form. */
const PRESETS: Preset[] = [
  { id: "blackboard", name: "Blackboard", about: "Zen Old Mincho", line: "Zen Old Mincho", text: BIZ },
  {
    id: "textbook",
    name: "Textbook",
    about: "Klee One, close to handwriting",
    line: "Klee One",
    text: BIZ,
    faces: () => import("./fonts/textbook.css"),
  },
  {
    id: "novel",
    name: "Novel",
    about: "Shippori Mincho",
    line: "Shippori Mincho",
    text: BIZ,
    faces: () => import("./fonts/novel.css"),
  },
  { id: "clear", name: "Clear", about: "BIZ UDPGothic, made to be easy to read", line: BIZ, text: BIZ },
  {
    id: "round",
    name: "Round",
    about: "Zen Maru Gothic",
    line: "Zen Maru Gothic",
    text: "Zen Maru Gothic",
    faces: () => import("./fonts/round.css"),
  },
];
const KEY = "yokome-font";
const SAMPLE = "今日はいい天気ですね。";

const dialog = $<HTMLDialogElement>("fonts");
const list = $("font-list");

let fallback: string | null = null;

function saved(): Preset {
  let id: string | null = null;
  try {
    id = localStorage.getItem(KEY);
  } catch {
    // Storage can be refused. The first preset is the default.
  }
  const find = (wanted: string | null) => PRESETS.find((preset) => preset.id === wanted);
  return find(id) ?? find(fallback) ?? PRESETS[0]!;
}

function use(preset: Preset): void {
  void preset.faces?.();
  const { style } = document.documentElement;
  style.setProperty("--line-font", `"${preset.line}", var(--mincho)`);
  style.setProperty("--text-font", `"${preset.text}", var(--gothic)`);
}

function choose(preset: Preset): void {
  use(preset);
  try {
    localStorage.setItem(KEY, preset.id);
  } catch {
    // The choice then lasts until reload.
  }
}

export function setUpFonts(preset: string): void {
  fallback = preset;
  use(saved());
  $("fonts-open").addEventListener("click", () => {
    const current = saved();
    list.replaceChildren(
      ...PRESETS.map((preset) => {
        void preset.faces?.();
        const radio = element("input");
        radio.type = "radio";
        radio.name = "font";
        radio.checked = preset === current;
        radio.addEventListener("change", () => choose(preset));
        const sample = element("span", "sample", SAMPLE);
        sample.lang = "ja";
        sample.style.fontFamily = `"${preset.line}", var(--mincho)`;
        return element("label", "", radio, sample, element("span", "name", element("b", "", preset.name), ` ${preset.about}`));
      }),
    );
    dialog.showModal();
  });
  $("fonts-close").addEventListener("click", () => dialog.close());
}
