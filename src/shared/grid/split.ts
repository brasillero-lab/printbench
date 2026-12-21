import { activeCellBounds, cutRuns } from "./mask"

export type SplitPrefer = "equal" | "full"

export const SPLIT_PREFERS: readonly SplitPrefer[] = ["equal", "full"]

const EPS = 1e-6

export function fitsBedRect(w: number, d: number, bedW: number, bedD: number): boolean {
  return (w <= bedW + EPS && d <= bedD + EPS) || (w <= bedD + EPS && d <= bedW + EPS)
}

function spanWidth(a: number, b: number, n: number, pitch: number, padStart: number, padEnd: number): number {
  return (b - a) * pitch + (a === 0 ? padStart : 0) + (b === n ? padEnd : 0)
}

function minPieces(a: number, n: number, pitch: number, padStart: number, padEnd: number, bed: number): number {
  let count = 0
  let i = a
  while (i < n) {
    let b = i
    while (b < n && spanWidth(i, b + 1, n, pitch, padStart, padEnd) <= bed + EPS) b++
    if (b === i) return Infinity
    count++
    i = b
  }
  return count
}

/**
 * Splits `n` cells of step `pitch` (with optional outer padding) into the fewest pieces that fit `bed`.
 * `"full"` packs as many cells as fit from the start side; `"equal"` minimizes squared piece widths.
 */
export function partitionAxis(
  n: number,
  pitch: number,
  padStart: number,
  padEnd: number,
  bed: number,
  prefer: SplitPrefer
): number[] | null {
  if (!Number.isInteger(n) || n < 1 || !(pitch > 0) || !(bed > 0)) return null
  const k = minPieces(0, n, pitch, padStart, padEnd, bed)
  if (!Number.isFinite(k)) return null
  if (prefer === "full") {
    const out: number[] = []
    let a = 0
    for (let i = 0; i < k - 1; i++) {
      let c = 0
      for (let t = 1; a + t < n; t++) {
        if (spanWidth(a, a + t, n, pitch, padStart, padEnd) > bed + EPS) break
        if (minPieces(a + t, n, pitch, padStart, padEnd, bed) <= k - 1 - i) c = t
      }
      out.push(c)
      a += c
    }
    out.push(n - a)
    return out
  }
  const best: number[][] = Array.from({ length: k + 1 }, () => Array(n + 1).fill(Infinity))
  best[0][n] = 0
  for (let j = 1; j <= k; j++) {
    for (let a = 0; a < n; a++) {
      for (let b = a + 1; b <= n; b++) {
        if (best[j - 1][b] === Infinity) continue
        const w = spanWidth(a, b, n, pitch, padStart, padEnd)
        if (w > bed + EPS) break
        best[j][a] = Math.min(best[j][a], best[j - 1][b] + w * w)
      }
    }
  }
  const out: number[] = []
  let a = 0
  for (let j = k; j > 0; j--) {
    let pick = -1
    for (let b = a + 1; b <= n; b++) {
      if (best[j - 1][b] === Infinity) continue
      const w = spanWidth(a, b, n, pitch, padStart, padEnd)
      if (w > bed + EPS) break
      if (Math.abs(best[j - 1][b] + w * w - best[j][a]) <= 1e-6 * Math.max(1, best[j][a])) pick = b
    }
    out.push(pick - a)
    a = pick
  }
  return out
}

function countsToCuts(counts: readonly number[], offset: number): number[] {
  const cuts: number[] = []
  let acc = offset
  for (const c of counts.slice(0, -1)) {
    acc += c
    cuts.push(acc)
  }
  return cuts
}

export interface AutoCutInput {
  cellsX: number
  cellsY: number
  pitch: number
  /** Row-major. Padding applies to the occupied footprint. */
  mask?: readonly boolean[]
  padX?: readonly [number, number]
  padY?: readonly [number, number]
  bedWidth: number
  bedDepth: number
  prefer: SplitPrefer
}

export interface EffectiveAutoBounds {
  minX: number
  minY: number
  maxX: number
  maxY: number
  spanX: number
  spanY: number
  padX: [number, number]
  padY: [number, number]
  irregular: boolean
}

/** Occupied cell span and the outer padding still attached to surviving outer edges. */
export function effectiveAutoBounds(
  cellsX: number,
  cellsY: number,
  mask?: readonly boolean[],
  padX: readonly [number, number] = [0, 0],
  padY: readonly [number, number] = [0, 0]
): EffectiveAutoBounds | null {
  const irregular = !!mask?.includes(false)
  const bounds = mask && irregular ? activeCellBounds(mask, cellsX, cellsY) : { minX: 0, minY: 0, maxX: cellsX - 1, maxY: cellsY - 1 }
  if (!bounds) return null
  const { minX, minY, maxX, maxY } = bounds
  return {
    minX,
    minY,
    maxX,
    maxY,
    spanX: maxX - minX + 1,
    spanY: maxY - minY + 1,
    padX: [minX === 0 ? padX[0] : 0, maxX === cellsX - 1 ? padX[1] : 0],
    padY: [minY === 0 ? padY[0] : 0, maxY === cellsY - 1 ? padY[1] : 0],
    irregular,
  }
}

/** Tries both bed orientations (as-is first on ties) and picks the fewest total pieces. */
export function solveAutoCuts(input: AutoCutInput): { cutsX: number[]; cutsY: number[] } | null {
  const eff = effectiveAutoBounds(input.cellsX, input.cellsY, input.mask, input.padX, input.padY)
  if (!eff) return { cutsX: [], cutsY: [] }
  const { minX, minY, spanX, spanY, padX: effPadX, padY: effPadY, irregular } = eff
  let best: { cutsX: number[]; cutsY: number[]; n: number } | null = null
  const orientations = [[input.bedWidth, input.bedDepth]]
  if (input.bedWidth !== input.bedDepth) orientations.push([input.bedDepth, input.bedWidth])
  for (const [bx, by] of orientations) {
    const px = partitionAxis(spanX, input.pitch, effPadX[0], effPadX[1], bx, input.prefer)
    const py = partitionAxis(spanY, input.pitch, effPadY[0], effPadY[1], by, input.prefer)
    if (!px || !py) continue
    const cutsX = countsToCuts(px, minX)
    const cutsY = countsToCuts(py, minY)
    if (!cutsX.length && !cutsY.length) return { cutsX, cutsY }
    // One rectangular region can hold several disconnected arms of a U.
    const n = irregular && orientations.length > 1
      ? buildGridSplitPlan({ ...input, cutsX, cutsY }).pieces.length
      : px.length * py.length
    if (!best || n < best.n) best = { cutsX, cutsY, n }
  }
  return best && { cutsX: best.cutsX, cutsY: best.cutsY }
}

export interface GridSplitPiece {
  col: number
  row: number
  /** 1-based piece index. */
  number: number
  /** Active cell bounds within the full grid, [start, end) exclusive. */
  cellX: [number, number]
  cellY: [number, number]
  /** Occupied cells in global grid coordinates [ix, iy]. */
  cells: [number, number][]
  /** Bounds in centred grid coordinates (mm). */
  x0: number
  x1: number
  y0: number
  y1: number
  width: number
  depth: number
  fits: boolean
}

export interface GridSplitPlan {
  cutsX: number[]
  cutsY: number[]
  cols: number
  rows: number
  pieces: GridSplitPiece[]
}

export interface GridSplitInput {
  cellsX: number
  cellsY: number
  pitch: number
  cutsX: readonly number[]
  cutsY: readonly number[]
  bedWidth: number
  bedDepth: number
  padX?: readonly [number, number]
  padY?: readonly [number, number]
  /** Optional row-major cell mask (`iy * cellsX + ix`). Omitted means all cells active. */
  mask?: readonly boolean[]
}

/** Cell-boundary coordinates along one centred axis (mm), carrying optional outer padding on the first and last edge. */
export function gridAxisLines(cells: number, pitch: number, pad: readonly [number, number] = [0, 0]): number[] {
  const total = cells * pitch + pad[0] + pad[1]
  const g0 = pad[0] - total / 2
  return Array.from({ length: cells + 1 }, (_, k) => (k === 0 ? -total / 2 : k === cells ? total / 2 : g0 + k * pitch))
}

function connectedComponents(
  cellsX: number,
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  mask?: readonly boolean[]
): [number, number][][] {
  const active = (ix: number, iy: number) => !mask || mask[iy * cellsX + ix]
  const visited = new Set<number>()
  const key = (ix: number, iy: number) => iy * cellsX + ix
  const groups: [number, number][][] = []
  for (let iy = y0; iy < y1; iy++) {
    for (let ix = x0; ix < x1; ix++) {
      const k = key(ix, iy)
      if (!active(ix, iy) || visited.has(k)) continue
      const comp: [number, number][] = []
      const queue: [number, number][] = [[ix, iy]]
      visited.add(k)
      for (let head = 0; head < queue.length; head++) {
        const [cx, cy] = queue[head]
        comp.push([cx, cy])
        for (const [dx, dy] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ]) {
          const nx = cx + dx
          const ny = cy + dy
          if (nx < x0 || nx >= x1 || ny < y0 || ny >= y1) continue
          const nk = key(nx, ny)
          if (!active(nx, ny) || visited.has(nk)) continue
          visited.add(nk)
          queue.push([nx, ny])
        }
      }
      groups.push(comp)
    }
  }
  return groups
}

/** Builds every 4-connected sub-piece formed by cutting the grid along `cutsX` and `cutsY`. */
export function buildGridSplitPlan(input: GridSplitInput): GridSplitPlan {
  const { cellsX, cellsY, pitch, bedWidth, bedDepth, mask } = input
  const activeCuts = (cuts: readonly number[], axis: "x" | "y", limit: number) =>
    [...new Set(cuts)]
      .filter((k) => Number.isInteger(k) && k >= 1 && k < limit && cutRuns(cellsX, cellsY, axis, k, mask).length)
      .sort((a, b) => a - b)
  const cutsX = activeCuts(input.cutsX, "x", cellsX)
  const cutsY = activeCuts(input.cutsY, "y", cellsY)
  const bx = [0, ...cutsX, cellsX]
  const by = [0, ...cutsY, cellsY]
  const cols = bx.length - 1
  const rows = by.length - 1
  const xs = gridAxisLines(cellsX, pitch, input.padX)
  const ys = gridAxisLines(cellsY, pitch, input.padY)
  const pieces: GridSplitPiece[] = []

  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      for (const cells of connectedComponents(cellsX, bx[col], bx[col + 1], by[row], by[row + 1], mask)) {
        let minX = Infinity
        let maxX = -Infinity
        let minY = Infinity
        let maxY = -Infinity
        for (const [ix, iy] of cells) {
          if (ix < minX) minX = ix
          if (ix > maxX) maxX = ix
          if (iy < minY) minY = iy
          if (iy > maxY) maxY = iy
        }
        const x0 = xs[minX]
        const x1 = xs[maxX + 1]
        const y0 = ys[minY]
        const y1 = ys[maxY + 1]
        const width = x1 - x0
        const depth = y1 - y0
        pieces.push({
          col,
          row,
          number: pieces.length + 1,
          cellX: [minX, maxX + 1],
          cellY: [minY, maxY + 1],
          cells,
          x0,
          x1,
          y0,
          y1,
          width,
          depth,
          fits: fitsBedRect(width, depth, bedWidth, bedDepth),
        })
      }
    }
  }
  return { cutsX, cutsY, cols, rows, pieces }
}
