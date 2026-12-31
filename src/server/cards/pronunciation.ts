import { createHash } from "node:crypto";

/** The one Yomitan uses. It takes the word, and its reading to tell spellings apart. */
const URL_BASE = "https://assets.languagepod101.com/dictionary/japanese/audiomp3.php";
/** What it sends for a word it has no recording of. */
export const NO_RECORDING = "ae6398b5a27bc8c0a771df6c907ade794be15518174773c58c7c7ddd17098906";
const MAX_BYTES = 1_000_000;

const KANA = /^[\p{Script=Hiragana}\p{Script=Katakana}ー]+$/u;

export function recordingUrl(word: string, reading: string): string {
  const params = new URLSearchParams();
  // A word written only in kana has no kanji to give.
  if (!(word === reading && KANA.test(word))) params.set("kanji", word);
  if (reading) params.set("kana", reading);
  return `${URL_BASE}?${params}`;
}

/** An MP3 of somebody saying the word, or null when there is none to be had. */
export async function pronunciation(word: string, reading: string, get: typeof fetch = fetch): Promise<Buffer | null> {
  try {
    const response = await get(recordingUrl(word, reading), { signal: AbortSignal.timeout(8_000) });
    if (!response.ok || !response.headers.get("Content-Type")?.startsWith("audio/")) return null;
    const data = Buffer.from(await response.arrayBuffer());
    if (data.length === 0 || data.length > MAX_BYTES) return null;
    return createHash("sha256").update(data).digest("hex") === NO_RECORDING ? null : data;
  } catch (error) {
    // A card without the word's sound is better than no card.
    console.error("Word audio:", error instanceof Error ? error.message : error);
    return null;
  }
}
