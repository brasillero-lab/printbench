export interface CellBounds {
  minX: number
  maxX: number
  minY: number
  maxY: number
}

export function activeCellBounds(mask: readonly boolean[], columns: number, rows: number): CellBounds | null {
  let minX = columns
  let maxX = -1
  let minY = rows
  let maxY = -1
  for (let iy = 0; iy < rows; iy++) {
    for (let ix = 0; ix < columns; ix++) {
      if (!mask[iy * columns + ix]) continue
      if (ix < minX) minX = ix
      if (ix > maxX) maxX = ix
      if (iy < minY) minY = iy
      if (iy > maxY) maxY = iy
    }
  }
  return maxX >= minX ? { minX, maxX, minY, maxY } : null
}

export function connectedComponents(mask: readonly boolean[], columns: number, rows: number): number[][] {
  const visited = new Uint8Array(columns * rows)
  const components: number[][] = []
  const queue: number[] = []
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i] || visited[i]) continue
    const comp: number[] = []
    visited[i] = 1
    queue.push(i)
    while (queue.length) {
      const cur = queue.pop()!
      comp.push(cur)
      const ix = cur % columns
      const iy = Math.floor(cur / columns)
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ] as const) {
        const nx = ix + dx
        const ny = iy + dy
        if (nx < 0 || ny < 0 || nx >= columns || ny >= rows) continue
        const ni = ny * columns + nx
        if (mask[ni] && !visited[ni]) {
          visited[ni] = 1
          queue.push(ni)
        }
      }
    }
    comp.sort((a, b) => a - b)
    components.push(comp)
  }
  components.sort((a, b) => b.length - a.length || a[0] - b[0])
  return components
}

/** Grid vertices (ix, iy) where two diagonal active cells meet only at a corner. */
export function pinchVertices(mask: readonly boolean[], columns: number, rows: number): [number, number][] {
  const out: [number, number][] = []
  for (let iy = 0; iy < rows - 1; iy++) {
    for (let ix = 0; ix < columns - 1; ix++) {
      const a = mask[iy * columns + ix]
      const b = mask[iy * columns + ix + 1]
      const c = mask[(iy + 1) * columns + ix]
      const d = mask[(iy + 1) * columns + ix + 1]
      if ((a && d && !b && !c) || (b && c && !a && !d)) out.push([ix + 1, iy + 1])
    }
  }
  return out
}

export interface MaskDiagnosis {
  active: number
  componentCount: number
  detached: number[]
  pinches: [number, number][]
}

export function maskDiagnosis(mask: readonly boolean[], columns: number, rows: number): MaskDiagnosis {
  const comps = connectedComponents(mask, columns, rows)
  let active = 0
  for (const c of comps) active += c.length
  return {
    active,
    componentCount: comps.length,
    detached: comps.length > 1 ? comps.slice(1).flat() : [],
    pinches: pinchVertices(mask, columns, rows),
  }
}

/** Half-open spans of shared cell edges along a cut, in grid coordinates. */
export function cutRuns(columns: number, rows: number, axis: "x" | "y", k: number, mask?: readonly boolean[]): [number, number][] {
  const n = axis === "x" ? rows : columns
  if (!mask) return [[0, n]]
  const runs: [number, number][] = []
  let start = -1
  for (let j = 0; j < n; j++) {
    const i = axis === "x" ? j * columns + k : k * columns + j
    const shared = mask[i] && mask[i - (axis === "x" ? 1 : columns)]
    if (shared && start < 0) start = j
    if (!shared && start >= 0) {
      runs.push([start, j])
      start = -1
    }
  }
  if (start >= 0) runs.push([start, n])
  return runs
}
