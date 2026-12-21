export type PickMode = "single" | "toggle" | "range" | "extendRange"

// Keep the start of a range first so successive Shift clicks can shrink it too.
export function pickCells(
  all: readonly string[],
  columns: number,
  selected: string[],
  name: string,
  mode: PickMode
) {
  if (mode === "single" || !selected.length) return [name]
  if (mode === "toggle")
    return selected.includes(name)
      ? selected.filter((cell) => cell !== name)
      : [name, ...selected]

  const from = all.indexOf(selected[0])
  const to = all.indexOf(name)
  const x = from % columns
  const y = Math.floor(from / columns)
  const endX = to % columns
  const endY = Math.floor(to / columns)
  const cells = new Set(mode === "extendRange" ? selected : [selected[0]])
  for (let row = Math.min(y, endY); row <= Math.max(y, endY); row++)
    for (let col = Math.min(x, endX); col <= Math.max(x, endX); col++)
      cells.add(all[row * columns + col])
  return [...cells]
}
