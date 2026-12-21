export interface PackItem {
  width: number
  depth: number
}

export interface PackedPlacement {
  bed: number
  /** Lower-left corner on the bed (origin at bed corner, 0..bedW × 0..bedD). */
  x: number
  y: number
  rotated: boolean
  fits: boolean
}

const EPS = 1e-6

/**
 * First-Fit Decreasing Height shelf packing across one or more beds of size `bedW × bedD`.
 * Items larger than the bed get their own bed with `fits: false` so callers can still inspect or lay out a single 3MF.
 */
export function packBeds(items: readonly PackItem[], bedW: number, bedD: number, gap: number): PackedPlacement[] {
  interface Shelf {
    y: number
    height: number
    x: number
  }
  const beds: { shelves: Shelf[]; top: number }[] = []
  const order = items.map((item, idx) => ({ idx, ...item })).sort((a, b) => Math.max(b.width, b.depth) - Math.max(a.width, a.depth))
  const out: PackedPlacement[] = new Array(items.length)

  const tryBed = (bed: { shelves: Shelf[]; top: number }, w: number, d: number): { x: number; y: number } | null => {
    for (const s of bed.shelves) {
      if (d <= s.height + EPS && s.x + (s.x > 0 ? gap : 0) + w <= bedW + EPS) {
        const x = s.x > 0 ? s.x + gap : 0
        s.x = x + w
        return { x, y: s.y }
      }
    }
    const y = bed.top > 0 ? bed.top + gap : 0
    if (w <= bedW + EPS && y + d <= bedD + EPS) {
      bed.shelves.push({ y, height: d, x: w })
      bed.top = y + d
      return { x: 0, y }
    }
    return null
  }

  for (const it of order) {
    const orientations: [number, number, boolean][] = []
    if (it.width <= bedW + EPS && it.depth <= bedD + EPS) orientations.push([it.width, it.depth, false])
    if (Math.abs(it.width - it.depth) > EPS && it.depth <= bedW + EPS && it.width <= bedD + EPS) orientations.push([it.depth, it.width, true])
    if (!orientations.length) {
      beds.push({ shelves: [], top: bedD })
      out[it.idx] = { bed: beds.length - 1, x: 0, y: 0, rotated: false, fits: false }
      continue
    }
    let placed = false
    for (let b = 0; b < beds.length && !placed; b++) {
      for (const [w, d, rotated] of orientations) {
        const at = tryBed(beds[b], w, d)
        if (at) {
          out[it.idx] = { bed: b, ...at, rotated, fits: true }
          placed = true
          break
        }
      }
    }
    if (!placed) {
      beds.push({ shelves: [], top: 0 })
      const [w, d, rotated] = orientations[0]
      const at = tryBed(beds[beds.length - 1], w, d)!
      out[it.idx] = { bed: beds.length - 1, ...at, rotated, fits: true }
    }
  }
  return out
}

/**
 * Lays out every item onto a single unbounded plane (centred on the origin) for a single-3MF export,
 * wrapping rows near a square aspect ratio.
 */
export function packSingleSheet(items: readonly PackItem[], gap: number): { placements: { x: number; y: number }[]; size: [number, number] } {
  if (!items.length) return { placements: [], size: [0, 0] }
  const totalArea = items.reduce((sum, it) => sum + (it.width + gap) * (it.depth + gap), 0)
  const maxW = Math.max(...items.map((it) => it.width))
  const targetW = Math.max(maxW, Math.sqrt(totalArea) * 1.15)
  const order = items.map((it, idx) => ({ idx, ...it })).sort((a, b) => b.depth - a.depth || b.width - a.width)
  const raw: { x: number; y: number; w: number; d: number }[] = new Array(items.length)
  let x = 0
  let y = 0
  let rowH = 0
  let maxX = 0
  for (const it of order) {
    if (x > 0 && x + gap + it.width > targetW + EPS) {
      y += rowH + gap
      x = 0
      rowH = 0
    }
    const px = x > 0 ? x + gap : 0
    raw[it.idx] = { x: px, y, w: it.width, d: it.depth }
    x = px + it.width
    if (x > maxX) maxX = x
    if (it.depth > rowH) rowH = it.depth
  }
  const totalH = y + rowH
  const placements = raw.map((r) => ({
    x: r.x + r.w / 2 - maxX / 2,
    y: totalH / 2 - (r.y + r.d / 2),
  }))
  return { placements, size: [maxX, totalH] }
}
