import { formatMm } from "@/shared/format"
import { message, type Message } from "@/shared/message"
import type { Affine } from "@/shared/geometry/stl"
import { bedLabel, type BedArea } from "@/shared/bed/bedArea"
import { SET_PART_GAP } from "./conventions"
import { chainBarSpan, chainRailOverhang, type ChainParams, type TrayParams } from "./params"

const FIT_EPS = 1e-6

export interface Footprint3 {
  x: number
  y: number
  z: number
}

/** mm */
export function trayFootprint(p: TrayParams): Footprint3 {
  return { x: p.width, y: p.length, z: p.thickness }
}

/** mm, including protruding rails. */
export function chainFootprint(p: ChainParams): Footprint3 {
  const rails = chainRailOverhang(p)
  return { x: chainBarSpan(p) + rails.start + rails.end, y: p.length, z: p.thickness }
}

export interface BedFit {
  fits: boolean
  rotated: boolean
  /** Null when it fits as-is. */
  message: Message | null
}

export type FitSubject = "tray" | "chain" | "part"

/** As-is or rotated 90°. */
export function checkBedFit(footprint: Pick<Footprint3, "x" | "y">, bedArea: BedArea, subject: FitSubject = "part"): BedFit {
  const values = { width: formatMm(footprint.x), depth: formatMm(footprint.y), bed: bedLabel(bedArea) }
  const fitsAsIs = footprint.x <= bedArea.bedWidth + FIT_EPS && footprint.y <= bedArea.bedDepth + FIT_EPS
  if (fitsAsIs) return { fits: true, rotated: false, message: null }
  const fitsRot = footprint.y <= bedArea.bedWidth + FIT_EPS && footprint.x <= bedArea.bedDepth + FIT_EPS
  if (fitsRot) {
    return {
      fits: true,
      rotated: true,
      message: message(`sofa.bedFit.rotated.${subject}`, values),
    }
  }
  return {
    fits: false,
    rotated: false,
    message: message(`sofa.bedFit.overflow.${subject}`, values),
  }
}

export interface PlacedItem {
  kind: "tray" | "chain"
  name: string
  transform: Affine
  /** [minX, minY, maxX, maxY], mm. */
  bounds: [number, number, number, number]
}

export type SetLayoutResult =
  | { ok: true; items: PlacedItem[]; width: number; depth: number }
  | { ok: false; message: Message }

/** Row-vector: rotate 0° or 90° CCW about Z, then move the original XY box to `[targetX, targetX + w] × [targetY, targetY + d]`. */
function placeBox(
  origMinX: number,
  origMaxX: number,
  origMinY: number,
  origMaxY: number,
  targetX: number,
  targetY: number,
  rot90: boolean
): { transform: Affine; bounds: [number, number, number, number] } {
  if (!rot90) {
    const tx = targetX - origMinX
    const ty = targetY - origMinY
    const w = origMaxX - origMinX
    const d = origMaxY - origMinY
    return {
      transform: [1, 0, 0, 0, 1, 0, 0, 0, 1, tx, ty, 0],
      bounds: [targetX, targetY, targetX + w, targetY + d],
    }
  }
  // Row-vector 90° CCW about Z: (x, y, z) -> (-y, x, z).
  const tx = targetX - -origMaxY
  const ty = targetY - origMinX
  const w = origMaxY - origMinY
  const d = origMaxX - origMinX
  return {
    transform: [0, 1, 0, -1, 0, 0, 0, 0, 1, tx, ty, 0],
    bounds: [targetX, targetY, targetX + w, targetY + d],
  }
}

interface Candidate {
  items: PlacedItem[]
  width: number
  depth: number
}

interface PartBox {
  kind: "tray" | "chain"
  name: string
  origMinX: number
  origMaxX: number
  origMinY: number
  origMaxY: number
}

/** Tries 0°/90° Z-rotations per part across row, column and L-shaped placements; the tightest that fits wins. */
export function planSetLayout(tray: TrayParams, chain: ChainParams, bedArea: BedArea): SetLayoutResult {
  const tw = tray.width
  const tl = tray.length
  const barHalf = chainBarSpan(chain) / 2
  const rails = chainRailOverhang(chain)
  const cMinX = -barHalf - rails.start
  const cMaxX = barHalf + rails.end
  const cMinY = -chain.length / 2
  const cMaxY = chain.length / 2
  const gap = SET_PART_GAP

  const parts: readonly [PartBox, PartBox, PartBox] = [
    { kind: "tray", name: "Bandeja", origMinX: -tw / 2, origMaxX: tw / 2, origMinY: -tl / 2, origMaxY: tl / 2 },
    { kind: "chain", name: "Aba articulada 1", origMinX: cMinX, origMaxX: cMaxX, origMinY: cMinY, origMaxY: cMaxY },
    { kind: "chain", name: "Aba articulada 2", origMinX: cMinX, origMaxX: cMaxX, origMinY: cMinY, origMaxY: cMaxY },
  ]

  const candidates: Candidate[] = []

  const pushCandidate = (
    rots: readonly [boolean, boolean, boolean],
    positions: readonly [[number, number], [number, number], [number, number]],
    totalW: number,
    totalD: number
  ) => {
    // Centred on the origin: a nice default placement in slicers.
    const ox = -totalW / 2
    const oy = -totalD / 2
    const items: PlacedItem[] = parts.map((p, idx) => {
      const placed = placeBox(
        p.origMinX,
        p.origMaxX,
        p.origMinY,
        p.origMaxY,
        positions[idx][0] + ox,
        positions[idx][1] + oy,
        rots[idx]
      )
      return { kind: p.kind, name: p.name, ...placed }
    })
    candidates.push({ items, width: totalW, depth: totalD })
  }

  for (const r0 of [false, true]) {
    for (const r1 of [false, true]) {
      for (const r2 of [false, true]) {
        const rots: readonly [boolean, boolean, boolean] = [r0, r1, r2]
        const dims = parts.map((p, i) => {
          const w0 = p.origMaxX - p.origMinX
          const d0 = p.origMaxY - p.origMinY
          return rots[i] ? ([d0, w0] as const) : ([w0, d0] as const)
        })

        pushCandidate(
          rots,
          [
            [0, 0],
            [dims[0][0] + gap, 0],
            [dims[0][0] + gap + dims[1][0] + gap, 0],
          ],
          dims[0][0] + dims[1][0] + dims[2][0] + 2 * gap,
          Math.max(dims[0][1], dims[1][1], dims[2][1])
        )

        pushCandidate(
          rots,
          [
            [0, 0],
            [0, dims[0][1] + gap],
            [0, dims[0][1] + gap + dims[1][1] + gap],
          ],
          Math.max(dims[0][0], dims[1][0], dims[2][0]),
          dims[0][1] + dims[1][1] + dims[2][1] + 2 * gap
        )

        // L-placements: solo part `s`, the other two stacked beside it or side by side above it.
        for (const [s, a, b] of [
          [0, 1, 2],
          [1, 0, 2],
          [2, 0, 1],
        ] as const) {
          const [ws, ds] = dims[s]
          const [wa, da] = dims[a]
          const [wb, db] = dims[b]

          const posRight: [[number, number], [number, number], [number, number]] = [
            [0, 0],
            [0, 0],
            [0, 0],
          ]
          posRight[s] = [0, 0]
          posRight[a] = [ws + gap, 0]
          posRight[b] = [ws + gap, da + gap]
          pushCandidate(rots, posRight, ws + gap + Math.max(wa, wb), Math.max(ds, da + gap + db))

          const posTop: [[number, number], [number, number], [number, number]] = [
            [0, 0],
            [0, 0],
            [0, 0],
          ]
          posTop[s] = [0, 0]
          posTop[a] = [0, ds + gap]
          posTop[b] = [wa + gap, ds + gap]
          pushCandidate(rots, posTop, Math.max(ws, wa + gap + wb), ds + gap + Math.max(da, db))
        }
      }
    }
  }

  const fitting = candidates.filter(
    (c) => c.width <= bedArea.bedWidth + FIT_EPS && c.depth <= bedArea.bedDepth + FIT_EPS
  )
  if (!fitting.length) {
    const smallest = [...candidates].sort((a, b) => Math.max(a.width, a.depth) - Math.max(b.width, b.depth))[0]
    return {
      ok: false,
      message: message("sofa.bedFit.set", {
        width: formatMm(smallest.width),
        depth: formatMm(smallest.depth),
        bed: bedLabel(bedArea),
      }),
    }
  }

  // Tie-break by the smaller max dimension.
  fitting.sort((a, b) => a.width * a.depth - b.width * b.depth || Math.max(a.width, a.depth) - Math.max(b.width, b.depth))
  const best = fitting[0]
  return { ok: true, items: best.items, width: best.width, depth: best.depth }
}
