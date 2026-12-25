/** Blanks and the invisible marks that chats put around the items of a list. */
const GAP = String.raw`[\s\p{Cf}\uFE0F]`
/** What a list puts before each item. 1.5 and 1-A are text. */
const MARKERS = {
  numbers: new RegExp(String.raw`^${GAP}*(\d{1,3})${GAP}*(?:[.)](?!\d)|[-–—](?=${GAP})|\t)${GAP}*(?=\S)`, "u"),
  bullets: new RegExp(String.raw`^${GAP}*(?:[•▪●◦‣·]|[-–—*](?=${GAP}))${GAP}*(?=\S)`, "u"),
}

export type MarkerKind = keyof typeof MARKERS

/** How most lines of a pasted list are marked, and the text without the marks. Undefined for a plain list. */
export function markersOf(text: string): { kind: MarkerKind; clean: string } | undefined {
  const rows = text.split(/\r?\n/)
  const written = rows.filter((row) => row.trim()).length
  for (const kind of ["numbers", "bullets"] as const) {
    let hits = 0
    let last: number | undefined
    for (const row of rows) {
      const found = MARKERS[kind].exec(row)
      if (!found) continue
      const n = Number(found[1])
      // Numbers out of sequence, such as apartments, are names.
      if (kind === "bullets" || last === undefined || n === last + 1 || n === 1) hits++
      last = n
    }
    if (hits > 1 && 2 * hits > written) return { kind, clean: rows.map((row) => row.replace(MARKERS[kind], "")).join("\n") }
  }
}
