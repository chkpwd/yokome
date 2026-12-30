import { $ } from "./dom.ts";

/** Sizes that a person has dragged, in pixels. */
interface Sizes {
  /** Height of the line at the top. */
  line?: number;
  /** Width of the right half on wide screens. */
  side?: number;
}

const KEY = "yokome-layout";
const line = $("line");
const root = document.documentElement.style;
let sizes: Sizes = read();

function read(): Sizes {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Sizes;
    return Object.fromEntries(Object.entries(saved).filter(([, value]) => Number.isFinite(value)));
  } catch {
    return {};
  }
}

function resize(change: Sizes): void {
  sizes = { ...sizes, ...change };
  apply();
  try {
    localStorage.setItem(KEY, JSON.stringify(sizes));
  } catch {
    // Private browsing can refuse storage. The sizes then last until reload.
  }
}

/** The style sheet keeps these within what the window has room for. */
function apply(): void {
  for (const name of ["line", "side"] as const) {
    if (sizes[name] === undefined) root.removeProperty(`--${name}`);
    else root.setProperty(`--${name}`, `${sizes[name]}px`);
  }
  fitLine();
}

/** Makes the text of the line as large as fits. A taller area than usual allows larger text. */
export function fitLine(): void {
  if (line.hidden) return;
  line.style.setProperty("--fit", "1");
  const largest = sizes.line ? Math.max(line.clientHeight / (parseFloat(getComputedStyle(line).fontSize) * 3.6), 1) : 1;
  for (let fit = Math.min(largest, 3); ; fit *= 0.9) {
    line.style.setProperty("--fit", fit.toFixed(3));
    if (line.scrollHeight <= line.clientHeight || fit < 0.5) return;
  }
}

/** Lets a divider be dragged, or moved with the arrow keys. A double click puts it back. */
function divider(name: keyof Sizes, keys: [less: string, more: string], current: () => number, at: (event: PointerEvent) => number): void {
  const handle = $(`${name}-divider`);
  let from: { pointer: number; size: number } | null = null;
  handle.addEventListener("pointerdown", (event) => {
    from = { pointer: at(event), size: current() };
    handle.setPointerCapture(event.pointerId);
    event.preventDefault(); // no selecting of text on the way
  });
  handle.addEventListener("pointermove", (event) => {
    if (from) resize({ [name]: Math.round(from.size + at(event) - from.pointer) });
  });
  for (const event of ["pointerup", "pointercancel"]) {
    handle.addEventListener(event, () => {
      if (from) resize({ [name]: Math.round(current()) }); // not further than it could go
      from = null;
    });
  }
  handle.addEventListener("dblclick", () => resize({ [name]: undefined }));
  handle.addEventListener("keydown", (event) => {
    const step = event.key === keys[0] ? -24 : event.key === keys[1] ? 24 : 0;
    if (step === 0) return;
    event.preventDefault();
    resize({ [name]: Math.round(current() + step) });
  });
}

export function setUpLayout(): void {
  divider("line", ["ArrowUp", "ArrowDown"], () => line.offsetHeight, (event) => event.clientY);
  divider("side", ["ArrowRight", "ArrowLeft"], () => innerWidth - line.getBoundingClientRect().right, (event) => -event.clientX);
  apply();
  new ResizeObserver(fitLine).observe(line);
  document.fonts.addEventListener("loadingdone", fitLine);
}
