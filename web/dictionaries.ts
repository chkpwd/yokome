import type { DictionaryInfo, DictionaryList, Import } from "../src/shared/dictionary.ts";
import { $, button, element, getJson } from "./dom.ts";

const dialog = $<HTMLDialogElement>("dictionaries");
const list = $("dictionary-list");
const picker = $<HTMLInputElement>("dictionary-files");
const styles = document.head.appendChild(document.createElement("style"));

interface Upload {
  name: string;
  progress: number;
  error: string | null;
}

let current: DictionaryList = { dictionaries: [], imports: [] };
let uploads: Upload[] = [];
let problem = "";
let loaded = false;
let styled = "";
let timer: ReturnType<typeof setTimeout> | undefined;
/** The dictionary whose Remove button was tapped once. */
let removing: string | null = null;

/** True until the list is known, so that a slow start doesn't claim there are none. */
export const hasDictionaries = () => !loaded || current.dictionaries.length > 0;

export function openDictionaries(): void {
  removing = null;
  draw();
  dialog.showModal();
  void refresh();
}

export async function refresh(): Promise<void> {
  clearTimeout(timer);
  try {
    current = await getJson<DictionaryList>("/api/dictionaries");
    loaded = true;
    problem = "";
    await loadStyles();
  } catch {
    problem = "Couldn't reach Yokome. Trying again…";
  }
  draw();
  const busy = current.imports.some(({ state }) => state !== "failed");
  if (busy || (problem && dialog.open)) timer = setTimeout(() => void refresh(), 1_000);
}

/** Dictionaries bring styles for their own definitions, and nothing else on the page. */
async function loadStyles(): Promise<void> {
  const ids = current.dictionaries.map(({ id }) => id).join();
  if (ids === styled) return;
  const sheets = await getJson<Record<string, string>>("/api/dictionaries/styles");
  styles.textContent = Object.entries(sheets)
    .map(([id, css]) => `[data-dictionary="${id}"] {\n${css}\n}`)
    .join("\n");
  styled = ids;
}

async function change(url: string, init: RequestInit): Promise<void> {
  try {
    const response = await fetch(url, init);
    if (!response.ok && response.status !== 404) throw new Error(String(response.status));
    await refresh();
  } catch {
    problem = "That didn't work. Try again.";
    draw();
  }
}

function row(name: string, detail: string | Node, ...actions: Node[]): HTMLLIElement {
  return element("li", "", element("div", "", element("strong", "", name), detail), ...actions);
}

function progress(value: number): HTMLProgressElement {
  const bar = document.createElement("progress");
  if (value > 0) bar.value = value;
  return bar;
}

function drawDictionary({ id, title, terms, meta }: DictionaryInfo, index: number): HTMLLIElement {
  const count = [terms && `${terms.toLocaleString("en")} words`, meta && `${meta.toLocaleString("en")} pitch or frequency entries`];
  const up = button("↑", () => {
    const ids = current.dictionaries.map((dictionary) => dictionary.id);
    ids.splice(index - 1, 0, ids.splice(index, 1)[0]!);
    void change("/api/dictionaries/order", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(ids),
    });
  });
  up.setAttribute("aria-label", `Move ${title} up`);
  up.disabled = index === 0;
  const remove = button(removing === id ? "Really remove?" : "Remove", () => {
    if (removing === id) void change(`/api/dictionaries/${id}`, { method: "DELETE" });
    removing = removing === id ? null : id;
    draw();
  });
  if (removing === id) remove.classList.add("bad");
  return row(title, element("span", "", count.filter(Boolean).join(" · ") || "Empty"), up, remove);
}

function drawImport({ id, name, state, progress: done, error }: Import): HTMLLIElement {
  if (state !== "failed") return row(name, progress(done), element("span", "", state === "waiting" ? "Waiting" : "Importing"));
  return row(
    name,
    element("span", "bad", error ?? "The import failed."),
    button("Dismiss", () => void change(`/api/dictionaries/${id}`, { method: "DELETE" })),
  );
}

function drawUpload(upload: Upload): HTMLLIElement {
  if (!upload.error) return row(upload.name, progress(upload.progress), element("span", "", "Uploading"));
  return row(
    upload.name,
    element("span", "bad", upload.error),
    button("Dismiss", () => {
      uploads = uploads.filter((other) => other !== upload);
      draw();
    }),
  );
}

function draw(): void {
  $("dictionary-problem").textContent = problem;
  $("dictionary-empty").hidden = !loaded || current.dictionaries.length + current.imports.length + uploads.length > 0;
  list.replaceChildren(
    ...current.dictionaries.map(drawDictionary),
    ...current.imports.map(drawImport),
    ...uploads.map(drawUpload),
  );
}

/** `fetch` can't report how far an upload has come. */
function send(file: File): Promise<void> {
  const upload: Upload = { name: file.name, progress: 0, error: null };
  uploads.push(upload);
  draw();
  return new Promise((resolve) => {
    const request = new XMLHttpRequest();
    request.open("POST", `/api/dictionaries?${new URLSearchParams({ name: file.name })}`);
    request.setRequestHeader("Content-Type", "application/zip");
    request.upload.addEventListener("progress", (event) => {
      upload.progress = event.loaded / event.total;
      draw();
    });
    request.addEventListener("loadend", () => {
      if (request.status === 202) uploads = uploads.filter((other) => other !== upload);
      else upload.error = "The upload failed. Check the connection and try again.";
      void refresh().then(resolve);
    });
    request.send(file);
  });
}

picker.addEventListener("change", async () => {
  const files = [...(picker.files ?? [])];
  picker.value = "";
  for (const file of files) await send(file);
});
$("dictionaries-close").addEventListener("click", () => dialog.close());
$("dictionaries-open").addEventListener("click", openDictionaries);
