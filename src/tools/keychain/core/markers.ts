/** Blanks and the invisible marks that chats put around the items of a list. */
const GAP = String.raw`[\s\p{Cf}\uFE0F]`
/** A dash before a blank or a word. -5 and 1-A are text. */
const DASH = String.raw`[-–—](?=${GAP}|\p{L}{2})`
/** What a list puts before each item. 1.5 is text. */
const MARKERS = {
  numbers: new RegExp(String.raw`^${GAP}*(\d{1,3})${GAP}*(?:[.)](?!\d)|${DASH}|(\t))${GAP}*(?=\S)`, "u"),
  bullets: new RegExp(String.raw`^${GAP}*(?:[•▪●◦‣·]|${DASH}|\*(?=${GAP}))${GAP}*(?=\S)`, "u"),
}

export type MarkerKind = keyof typeof MARKERS

/** Numbers that count the lines, and not apartments or the quantities of an order. */
function counts(found: readonly RegExpExecArray[]) {
  const numbers = found.map(([, n]) => Number(n))
  const follows = numbers.map((n, i) => i > 0 && n === numbers[i - 1] + 1)
  // A column of a sheet with any other number is of quantities.
  if (found.some(([, , tab], i) => tab && i > 0 && !follows[i])) return []
  if (!follows.includes(true) && numbers.some((n) => n !== 1)) return []
  return numbers.filter((n, i) => i === 0 || follows[i] || n === 1)
}

/** How most lines of a pasted list are marked, and the text without the marks. Undefined for a plain list. */
export function markersOf(text: string): { kind: MarkerKind; clean: string } | undefined {
  const rows = text.split(/\r?\n/)
  const written = rows.filter((row) => row.trim()).length
  for (const kind of ["numbers", "bullets"] as const) {
    const found = rows.map((row) => MARKERS[kind].exec(row)).filter((match) => match !== null)
    const hits = kind === "numbers" ? counts(found).length : found.length
    if (hits > 1 && 2 * hits > written) return { kind, clean: rows.map((row) => row.replace(MARKERS[kind], "")).join("\n") }
  }
}
