import { $ } from "./dom.ts";

type Press = Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">;

/** Command and ? on Apple's systems, Ctrl and ? elsewhere. Some browsers report the ? as a shifted /. */
export function isHelpKey(event: Press, mac: boolean): boolean {
  const held = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  return held && !event.altKey && (event.key === "?" || (event.key === "/" && event.shiftKey));
}

/** The list of hotkeys, behind the ? in the corner. */
export function setUpHelp(enabled: boolean): void {
  if (!enabled) return;
  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  const dialog = $<HTMLDialogElement>("help");
  const open = $("help-open");
  const combination = mac ? "⌘ ?" : "Ctrl ?";
  $("help-combination").textContent = combination;
  open.title = `Keyboard shortcuts (${combination})`;
  open.hidden = false;
  open.addEventListener("click", () => dialog.showModal());
  $("help-close").addEventListener("click", () => dialog.close());
  document.addEventListener("keydown", (event) => {
    if (!isHelpKey(event, mac)) return;
    event.preventDefault();
    if (dialog.open) dialog.close();
    else if (!document.querySelector("dialog[open]")) dialog.showModal();
  });
}
