/** Start and length, counted in the text of one line. */
export type Range = [start: number, length: number];

/** The text cut into plain parts and marked ones. */
export function pieces(text: string, ranges: Range[]): { text: string; marked: boolean }[] {
  const parts: { text: string; marked: boolean }[] = [];
  let at = 0;
  for (const [start, length] of ranges) {
    if (start < at || start + length > text.length) continue; // not of this text
    if (start > at) parts.push({ text: text.slice(at, start), marked: false });
    parts.push({ text: text.slice(start, start + length), marked: true });
    at = start + length;
  }
  if (at < text.length) parts.push({ text: text.slice(at), marked: false });
  return parts;
}

/** The ranges of several lines, once they are joined by line breaks. */
export function joined(texts: string[], ranges: Range[][]): Range[] {
  let offset = 0;
  return texts.flatMap((text, i) => {
    const shifted = (ranges[i] ?? []).map(([start, length]): Range => [start + offset, length]);
    offset += text.length + 1;
    return shifted;
  });
}
