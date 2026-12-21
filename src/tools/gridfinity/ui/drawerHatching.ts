import { baseplateHeight, gridOrigin, gridSize, plateGrid, type BaseplateParams } from "../core/baseplate"
import { isOn } from "../core/outline"

type Point = [number, number, number]

// Short diagonal marks identify the margins, including on a lightweight plate with openings.
export function drawerHatching(params: BaseplateParams): Point[] {
  const grid = plateGrid(params)
  const { cellsX, cellsY, xs, ys } = grid
  const { x: left, y: front } = gridOrigin(params)
  const right = left + gridSize(cellsX)
  const back = front + gridSize(cellsY)
  const top = baseplateHeight(params) + 0.08
  const points: Point[] = []

  function hatch(x0: number, y0: number, x1: number, y1: number) {
    const w = x1 - x0
    const h = y1 - y0
    if (w <= 0 || h <= 0) return
    const count = Math.min(160, Math.ceil((w + h) / 6))
    for (let i = 0; i < count; i++) {
      const offset = (w + h) * ((i + 0.5) / count)
      points.push(
        [x0 + Math.max(0, offset - h), y1 - Math.min(offset, h), top],
        [x0 + Math.min(w, offset), y1 - Math.max(0, offset - w), top]
      )
    }
  }

  for (let y = 0; y < cellsY; y++) {
    if (isOn(grid, 0, y)) hatch(xs[0], ys[y], left, ys[y + 1])
    if (isOn(grid, cellsX - 1, y)) hatch(right, ys[y], xs[cellsX], ys[y + 1])
  }
  for (let x = 0; x < cellsX; x++) {
    const start = Math.max(left, xs[x])
    const end = Math.min(right, xs[x + 1])
    if (isOn(grid, x, 0)) hatch(start, ys[0], end, front)
    if (isOn(grid, x, cellsY - 1)) hatch(start, back, end, ys[cellsY])
  }
  return points
}
