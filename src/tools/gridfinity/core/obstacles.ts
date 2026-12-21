/**
 * Analytic model of where a baseplate is solid (fast enough for validation and UI); tests check every placement against
 * the real solid. Plate coordinates: mm, envelope centred, z = 0 at the bottom.
 */
import { LIGHT_OPENING_HALF } from "./light"
import { pointInOutline, rectInOutline, type OutlineModel } from "./outline"
import { BASEPLATE_OUTER_RADIUS, BASEPLATE_PROFILE, HOLE_OFFSET, MAGNET_HOLE_DIAMETER, PITCH, SCREW_HOLE_DIAMETER } from "./spec"

export interface Box3 {
  x0: number
  x1: number
  y0: number
  y1: number
  z0: number
  z1: number
}

export interface Disc {
  cx: number
  cy: number
  r: number
  z0: number
  z1: number
}

/** Numeric slack, not a printing tolerance. */
export const TOUCH = 1e-6

export interface SolidModel {
  width: number
  depth: number
  height: number
  floor: number
  profileStart: number
  outline: OutlineModel
  cells: [number, number][]
  solidCells: Set<string>
  weighted: {
    pocketSize: number
    pocketDepth: number
    slotWidth: number
    slotLength: number
    slotDepth: number
    slotOffset: number
    magnets: boolean
    magnetDepth: number
    magnetChamfer: number
    thumbscrewRadius: number
    screws: boolean
    /** Ignores the cut's rounded corners, which only leave more material. */
    light: { padRadius: number } | null
  } | null
  mount: Disc[]
}

export const cellKey = (c: readonly [number, number]) => `${c[0].toFixed(4)},${c[1].toFixed(4)}`

/** Null where the cell has no opening (inside a Weighted floor). Non-increasing in z. */
export function receiverInset(m: Pick<SolidModel, "floor" | "profileStart" | "height" | "weighted">, z: number): number | null {
  const { lowerChamfer, vertical, upperChamfer } = BASEPLATE_PROFILE
  const s = m.profileStart
  const d0 = lowerChamfer + upperChamfer
  const zr = z - m.floor
  if (m.weighted && zr < 0) return null
  if (zr <= s) return d0
  if (zr <= s + lowerChamfer) return d0 - (zr - s)
  if (zr <= s + lowerChamfer + vertical) return upperChamfer
  return Math.max(0, upperChamfer - (zr - s - lowerChamfer - vertical))
}

function rectDistance(a: { x0: number; x1: number; y0: number; y1: number }, b: { x0: number; x1: number; y0: number; y1: number }): number {
  const dx = Math.max(0, a.x0 - b.x1, b.x0 - a.x1)
  const dy = Math.max(0, a.y0 - b.y1, b.y0 - a.y1)
  return Math.hypot(dx, dy)
}

const zOverlap = (a: { z0: number; z1: number }, b: { z0: number; z1: number }) => a.z0 < b.z1 - TOUCH && b.z0 < a.z1 - TOUCH

export function boxHitsBox(a: Box3, b: Box3): boolean {
  return zOverlap(a, b) && a.x0 < b.x1 - TOUCH && b.x0 < a.x1 - TOUCH && a.y0 < b.y1 - TOUCH && b.y0 < a.y1 - TOUCH
}

export function boxHitsDisc(a: Box3, d: Disc): boolean {
  if (!zOverlap(a, d)) return false
  const px = Math.min(Math.max(d.cx, a.x0), a.x1)
  const py = Math.min(Math.max(d.cy, a.y0), a.y1)
  return Math.hypot(px - d.cx, py - d.cy) < d.r - TOUCH
}

/** Opening: 17 mm core square ⊕ disc 4 − d. */
export function boxHitsReceivers(m: SolidModel, b: Box3): boolean {
  const top = Math.min(b.z1, m.height)
  if (top <= b.z0) return false
  const d = receiverInset(m, top - TOUCH)
  if (d === null) return false
  const r = Math.max(0, BASEPLATE_OUTER_RADIUS - d)
  const core = PITCH / 2 - d - r
  for (const [cx, cy] of cellsNear(m, (b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, PITCH / 2 + (b.x1 - b.x0) / 2, PITCH / 2 + (b.y1 - b.y0) / 2)) {
    const dist = rectDistance(b, { x0: cx - core, x1: cx + core, y0: cy - core, y1: cy + core })
    if (dist < r - TOUCH || (r === 0 && dist === 0 && core > 0)) return true
  }
  return false
}

function inPad(padRadius: number, x: number, y: number): boolean {
  return Math.hypot(Math.max(0, HOLE_OFFSET - Math.abs(x)), Math.max(0, HOLE_OFFSET - Math.abs(y))) <= padRadius + TOUCH
}

function boxHitsLightCut(m: SolidModel, cx: number, cy: number, b: Box3): boolean {
  const light = m.weighted?.light
  if (!light || m.solidCells.has(cellKey([cx, cy]))) return false
  if (!(b.z0 < m.floor - TOUCH && b.z1 > -1 + TOUCH)) return false
  const h = LIGHT_OPENING_HALF
  // Strictly: touching the opening's edge is not a hit.
  const x0 = Math.max(b.x0 - cx, -h)
  const x1 = Math.min(b.x1 - cx, h)
  const y0 = Math.max(b.y0 - cy, -h)
  const y1 = Math.min(b.y1 - cy, h)
  if (!(x1 - x0 > TOUCH && y1 - y0 > TOUCH)) return false
  // Pads are convex and in separate quadrants: the clipped box is uncut only when its four corners lie in one pad.
  if (!(Math.sign(x0 + TOUCH) === Math.sign(x1 - TOUCH) && Math.sign(y0 + TOUCH) === Math.sign(y1 - TOUCH))) return true
  return ![x0, x1].every((x) => [y0, y1].every((y) => inPad(light.padRadius, x, y)))
}

function inLightCut(m: SolidModel, cx: number, cy: number, x: number, y: number, z: number): boolean {
  const light = m.weighted?.light
  if (!light || m.solidCells.has(cellKey([cx, cy]))) return false
  const h = LIGHT_OPENING_HALF
  return z < m.floor && Math.abs(x - cx) < h && Math.abs(y - cy) < h && !inPad(light.padRadius, x - cx, y - cy)
}

function weightedObstacles(m: SolidModel, cx: number, cy: number): { boxes: Box3[]; discs: Disc[] } {
  const w = m.weighted!
  const boxes: Box3[] = []
  const discs: Disc[] = []
  const F = m.floor
  if (!w.light && !m.solidCells.has(cellKey([cx, cy]))) {
    const h = w.pocketSize / 2
    boxes.push({ x0: cx - h, x1: cx + h, y0: cy - h, y1: cy + h, z0: -1, z1: w.pocketDepth })
    const r = w.slotWidth / 2
    const a = w.slotOffset - w.slotLength / 2
    const b = w.slotOffset + w.slotLength / 2
    for (const [ux, uy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const xs = [cx + ux * a, cx + ux * b]
      const ys = [cy + uy * a, cy + uy * b]
      boxes.push({
        x0: ux === 0 ? cx - r : Math.min(...xs),
        x1: ux === 0 ? cx + r : Math.max(...xs),
        y0: uy === 0 ? cy - r : Math.min(...ys),
        y1: uy === 0 ? cy + r : Math.max(...ys),
        z0: -1,
        z1: w.slotDepth,
      })
      discs.push({ cx: cx + ux * b, cy: cy + uy * b, r, z0: -1, z1: w.slotDepth })
    }
    if (w.thumbscrewRadius > 0) discs.push({ cx, cy, r: w.thumbscrewRadius, z0: w.pocketDepth - 1, z1: F + 1 })
  }
  for (const [sx, sy] of [
    [-1, -1],
    [-1, 1],
    [1, -1],
    [1, 1],
  ]) {
    const hx = cx + sx * HOLE_OFFSET
    const hy = cy + sy * HOLE_OFFSET
    if (w.magnets) {
      discs.push({ cx: hx, cy: hy, r: MAGNET_HOLE_DIAMETER / 2, z0: F - w.magnetDepth, z1: F + 1 })
      // The widest disc over the whole height: a superset of the cone.
      if (w.magnetChamfer > 0) discs.push({ cx: hx, cy: hy, r: MAGNET_HOLE_DIAMETER / 2 + w.magnetChamfer, z0: F - w.magnetChamfer, z1: F + 1 })
    }
    if (w.screws) discs.push({ cx: hx, cy: hy, r: SCREW_HOLE_DIAMETER / 2, z0: -1, z1: F + 1 })
  }
  return { boxes, discs }
}

export function boxInsideEnvelope(m: SolidModel, b: Box3): boolean {
  return rectInOutline(m.outline, b.x0, b.x1, b.y0, b.y1, TOUCH)
}

export interface FitOptions {
  ignoreReceivers?: boolean
}

export function grow(b: Box3, m: number): Box3 {
  return { x0: b.x0 - m, x1: b.x1 + m, y0: b.y0 - m, y1: b.y1 + m, z0: b.z0 - m, z1: b.z1 + m }
}

/** pt-BR fragment. Each box is already grown by the wall it needs. */
export function blocked(m: SolidModel, boxes: readonly Box3[], opts: FitOptions = {}): string | null {
  for (const b of boxes) {
    if (!boxInsideEnvelope(m, b)) return "fica perto demais da borda"
    if (b.z1 > m.height + TOUCH) return "passa do topo"
    if (!opts.ignoreReceivers && boxHitsReceivers(m, b)) return "deixa parede fina demais junto ao encaixe das caixas"
    if (m.weighted && cellObstacles(m, (b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, b).some((o) => ("r" in o ? boxHitsDisc(b, o) : boxHitsBox(b, o)))) {
      return "fica perto demais do bolso do peso ou dos furos"
    }
    if (m.weighted?.light && cellsNear(m, (b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, PITCH / 2 + (b.x1 - b.x0) / 2, PITCH / 2 + (b.y1 - b.y0) / 2).some(([cx, cy]) => boxHitsLightCut(m, cx, cy, b))) {
      return "cai no vão da base leve"
    }
    if (m.mount.some((d) => boxHitsDisc(b, d))) return "fica perto demais de um furo de fixação"
  }
  return null
}

const cellIndex = new WeakMap<SolidModel, { ox: number; oy: number; at: Map<number, [number, number]> }>()
const gridKey = (i: number, j: number) => (i + 4096) * 8192 + (j + 4096)

/** The same cells a scan of m.cells finds, without the scan. */
export function cellsNear(m: SolidModel, x: number, y: number, rx: number, ry: number): [number, number][] {
  if (!m.cells.length) return []
  let idx = cellIndex.get(m)
  if (!idx) {
    const [ox, oy] = m.cells[0]
    const at = new Map<number, [number, number]>()
    for (const c of m.cells) at.set(gridKey(Math.round((c[0] - ox) / PITCH), Math.round((c[1] - oy) / PITCH)), c)
    idx = { ox, oy, at }
    cellIndex.set(m, idx)
  }
  const out: [number, number][] = []
  for (let i = Math.floor((x - rx - idx.ox) / PITCH); i <= Math.ceil((x + rx - idx.ox) / PITCH); i++) {
    for (let j = Math.floor((y - ry - idx.oy) / PITCH); j <= Math.ceil((y + ry - idx.oy) / PITCH); j++) {
      const c = idx.at.get(gridKey(i, j))
      if (c && Math.abs(c[0] - x) <= rx && Math.abs(c[1] - y) <= ry) out.push(c)
    }
  }
  return out
}

function cellObstacles(m: SolidModel, x: number, y: number, b: { x0: number; x1: number; y0: number; y1: number }): (Box3 | Disc)[] {
  const out: (Box3 | Disc)[] = []
  for (const [cx, cy] of cellsNear(m, x, y, PITCH + (b.x1 - b.x0) / 2, PITCH + (b.y1 - b.y0) / 2)) {
    const o = weightedObstacles(m, cx, cy)
    out.push(...o.boxes, ...o.discs)
  }
  return out
}

export function pointInSolid(m: SolidModel, x: number, y: number, z: number): boolean {
  if (z < 0 || z > m.height) return false
  const pt: Box3 = { x0: x, x1: x, y0: y, y1: y, z0: z, z1: z }
  if (!pointInOutline(m.outline, x, y, TOUCH)) return false
  const d = receiverInset(m, z)
  if (d !== null) {
    const r = Math.max(0, BASEPLATE_OUTER_RADIUS - d)
    const core = PITCH / 2 - d - r
    // A cell's opening lies inside its own 42 mm square.
    for (const [cx, cy] of cellsNear(m, x, y, PITCH / 2, PITCH / 2)) {
      const dist = rectDistance(pt, { x0: cx - core, x1: cx + core, y0: cy - core, y1: cy + core })
      if (dist < r) return false
    }
  }
  const inside = (o: Box3 | Disc) =>
    z > o.z0 && z < o.z1 && ("r" in o ? Math.hypot(x - o.cx, y - o.cy) < o.r : x > o.x0 && x < o.x1 && y > o.y0 && y < o.y1)
  if (m.weighted && cellObstacles(m, x, y, pt).some(inside)) return false
  if (m.weighted?.light && cellsNear(m, x, y, PITCH / 2, PITCH / 2).some(([cx, cy]) => inLightCut(m, cx, cy, x, y, z))) return false
  return !m.mount.some(inside)
}
