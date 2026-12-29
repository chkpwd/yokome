/** Card messages between the server and the phone. */

export interface CardRequest {
  /** The subtitle track, and which of its lines the card is about. */
  track: number;
  cues: number[];
  offsetMs: number;
  /** Where the word is in those lines, which are joined by line breaks. */
  start: number;
  length: number;
  word: string;
  reading: string;
}

/** Whether a word has a card made by Yokome, a card from elsewhere, or none. */
export type CardState = "made" | "known" | "none";
