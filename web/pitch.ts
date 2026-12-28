/** The sounds that carry pitch: きょう is きょ and う. */
export function morae(reading: string): string[] {
  return reading.match(/.[ァィゥェォャュョヮぁぃぅぇぉゃゅょゎ]?/gu) ?? [];
}

/** Whether each mora is high. `position` is the mora before the drop, or a pattern such as "LHHL". */
export function highMorae(count: number, position: number | string): boolean[] {
  return Array.from({ length: count }, (_, i) => {
    if (typeof position === "string") return position[i] === "H";
    if (position === 0) return i > 0;
    if (position === 1) return i === 0;
    return i > 0 && i < position;
  });
}

/** Whether the pitch drops after the last mora, on the particle that follows. */
export function dropsAfterEnd(count: number, position: number | string): boolean {
  return typeof position === "string" ? position[count - 1] === "H" && position[count] === "L" : position === count;
}
