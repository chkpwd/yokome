import type { Cue } from "../shared/protocol.ts";

const TIMING = /^(?:(\d+):)?(\d{2}):(\d{2})[.,](\d{3})\s+-->\s+(?:(\d+):)?(\d{2}):(\d{2})[.,](\d{3})/;

const ENTITIES: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&nbsp;": "\u00a0",
  "&lrm;": "",
  "&rlm;": "",
};

function toMs(h: string | undefined, m: string, s: string, ms: string): number {
  return (Number(h ?? 0) * 3600 + Number(m) * 60 + Number(s)) * 1000 + Number(ms);
}

function plainText(raw: string): string {
  return raw
    .replace(/\{\\[^}]*\}/g, "") // ASS override blocks that survive conversion
    .replace(/\\[Nn]/g, "\n")
    .replace(/\\h/g, "\u00a0")
    .replace(/<\/?[a-z][^>]*>/gi, "")
    .replace(/&(?:amp|lt|gt|nbsp|lrm|rlm);/g, (entity) => ENTITIES[entity] ?? entity)
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .join("\n");
}

/** Reads WebVTT into cues sorted by start time, without styling. */
export function parseVtt(source: string): Cue[] {
  const cues: Cue[] = [];
  const seen = new Set<string>();
  const blocks = source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split(/\n{2,}/);

  for (const block of blocks) {
    const lines = block.split("\n");
    const at = lines.findIndex((line) => TIMING.test(line));
    if (at < 0) continue;
    const [, h1, m1, s1, f1, h2, m2, s2, f2] = TIMING.exec(lines[at]!)!;
    const startMs = toMs(h1, m1!, s1!, f1!);
    const endMs = toMs(h2, m2!, s2!, f2!);
    const text = plainText(lines.slice(at + 1).join("\n"));
    if (!text || endMs <= startMs) continue;
    // ASS files often stack copies of a line to draw outlines and shadows.
    const key = `${startMs}|${endMs}|${text}`;
    if (seen.has(key)) continue;
    seen.add(key);
    cues.push({ startMs, endMs, text });
  }
  return cues.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
}
