/**
 * Every method is female on both pieces, so nothing protrudes. Clip outer faces are the receiver profile, so bins
 * seat as on an unsplit plate. u runs across the seam, v along it.
 */
import { countPlan } from "./planCount"
import { nutMajor } from "./thumbscrew"
import type { Manifold, ManifoldToplevel, Vec2 } from "manifold-3d"

import { formatMm, formatNumber } from "@/shared/format"
import { message, type Message, type MessageKey } from "@/shared/message"
import { loftSections, type Resolution } from "@/shared/geometry/shapes"
import {
  baseplateCellCentres,
  baseplateEnvelope,
  baseplateMountHoles,
  baseplateSplit,
  BASEPLATE_PROFILE_DEPTH,
  gridOrigin,
  plateGrid,
  plateOutlinePrism,
  JOIN_METHODS,
  joinMethodOf,
  plateFloor,
  receiverSections,
  seatedFootZOnBaseplate,
  solidCellKeys,
  type BaseplateBuild,
  type BaseplateParams,
  type JoinMethod,
  type PlateSolidCache,
} from "./baseplate"
import {
  DEFAULT_BUTTERFLY_TOLERANCE,
  DEFAULT_CLIP_APERTO,
  DEFAULT_CLIP_CLEARANCE,
  DEFAULT_JOIN_SCREW_DIAMETER,
  DEFAULT_JOIN_SCREW_HEAD,
  DEFAULT_JOIN_SCREW_SPACING,
  DEFAULT_MIN_WALL,
  DEFAULT_PIN_HOLE_DIAMETER,
  FILAMENT_DIAMETER,
  TALL_FRAME_PROFILE_START,
} from "./conventions"
import { Scope } from "@/shared/geometry/scope"
import {
  clipBottom,
  clipFitText,
  clipParamChecks,
  clipPocket,
  clipShapeOf,
  clipWallPoints,
  printOriented,
  seamChamferPrism,
  shapeClip,
  pocketHalf,
  pocketHalfAcross,
  clipHalfAcross,
  type ClipShape,
} from "./clip"
import { check, messagesOf, type Check } from "./checks"
import { circleSegments, mountDiscs } from "./mount"
import { blocked, type BlockReason, boxHitsBox, cellKey, grow, pointInSolid, TOUCH, type Box3, type FitOptions, type SolidModel } from "./obstacles"
import { lightArmHalf, lightPadRadius } from "./light"
import { cellIndex, outlineModel } from "./outline"
import type { Piece, SplitPlan } from "./split"
import { BASEPLATE_PROFILE, HOLE_OFFSET, MAGNET_HOLE_DIAMETER, PITCH, SCREW_HOLE_DIAMETER } from "./spec"

/** "x": the seam is the line x = at (runs along Y); "y": the line y = at. */
export type SeamAxis = "x" | "y"

export interface Seam {
  axis: SeamAxis
  at: number
  from: number
  to: number
  a: Piece
  b: Piece
}

export type JointKind = "intersection" | "midpoint" | "padding"

export type JointMethod = Exclude<JoinMethod, "none" | "auto">

export interface Joint {
  method: JointMethod
  seam: number
  axis: SeamAxis
  kind: JointKind
  x: number
  y: number
}

export const JOIN_LABELS: Record<Exclude<JoinMethod, "auto">, MessageKey> = {
  none: "gridfinity.options.join.none",
  butterfly: "gridfinity.options.join.butterfly",
  clip: "gridfinity.options.join.clip",
  pins: "gridfinity.options.join.pins",
  screws: "gridfinity.options.join.screws",
}

export function butterflyFit(p: BaseplateParams): { side: number; top: number } {
  return { side: p.butterflyTolerance / 2, top: p.butterflyTolerance }
}

/** The key slides c / sin α against each piece's shoulder: 2 c / sin α in total (α from the seam normal); 0.115 mm by default. */
export function butterflySeparation(p: BaseplateParams): number {
  return (2 * butterflyFit(p).side) / Math.sin((p.butterflyAngle * Math.PI) / 180)
}

/** The fit the method's clearances give, and the defaults they come from. */
export function joinFitText(p: BaseplateParams, method: JointMethod): { message: Message; source: Message } {
  switch (method) {
    case "butterfly":
      return {
        message: message("gridfinity.rules.joints.fit.butterfly.value", { side: formatNumber(butterflyFit(p).side, 3), top: formatNumber(butterflyFit(p).top, 3), opens: formatNumber(butterflySeparation(p), 3) }),
        source: message("gridfinity.rules.joints.fit.butterfly.source", { tolerance: formatNumber(DEFAULT_BUTTERFLY_TOLERANCE) }),
      }
    case "clip":
      return {
        message: clipFitText(p),
        source: message("gridfinity.rules.joints.fit.clip.source", { clearance: formatNumber(DEFAULT_CLIP_CLEARANCE, 3), aperto: formatNumber(DEFAULT_CLIP_APERTO, 3) }),
      }
    case "pins":
      return {
        message: message("gridfinity.rules.joints.fit.pins.value", { hole: formatNumber(p.pinHole, 3), filament: formatNumber(FILAMENT_DIAMETER), side: formatNumber((p.pinHole - FILAMENT_DIAMETER) / 2, 3) }),
        source: message("gridfinity.rules.joints.fit.pins.source", { hole: formatNumber(DEFAULT_PIN_HOLE_DIAMETER) }),
      }
    case "screws":
      return {
        message: message("gridfinity.rules.joints.fit.screws.value", { hole: formatNumber(p.screwHole, 3), side: formatNumber((p.screwHole - 3) / 2, 3), head: formatNumber(DEFAULT_JOIN_SCREW_HEAD) }),
        source: message("gridfinity.rules.joints.fit.screws.source", { hole: formatNumber(DEFAULT_JOIN_SCREW_DIAMETER) }),
      }
  }
}

export interface JointContext {
  p: BaseplateParams
  method: Exclude<JoinMethod, "auto">
  plan: SplitPlan
  model: SolidModel
  seams: Seam[]
  linesX: number[]
  linesY: number[]
  gridX0: number
  gridY0: number
}

export function jointContext(p: BaseplateBuild, plan: SplitPlan = baseplateSplit(p)): JointContext {
  const env = baseplateEnvelope(p)
  const o = gridOrigin(p)
  const holes = baseplateMountHoles(p, plan)
  const weighted = p.style === "weighted"
  const grid = plateGrid(p)
  const model: SolidModel = {
    outline: outlineModel(grid),
    width: env.x,
    depth: env.y,
    height: env.z,
    floor: plateFloor(p),
    profileStart: p.profileStart,
    cells: baseplateCellCentres(p),
    solidCells: solidCellKeys(holes),
    weighted: weighted
      ? {
          pocketSize: p.weightPocketSize,
          pocketDepth: p.weightPocketDepth,
          slotWidth: p.weightSlotWidth,
          slotLength: p.weightSlotLength,
          slotDepth: p.weightSlotDepth,
          slotOffset: p.weightSlotOffset,
          magnets: p.magnetHoles,
          magnetDepth: p.magnetDepth,
          magnetChamfer: p.magnetChamfer,
          thumbscrewRadius: p.thumbscrewHoles && !p.lightweight ? nutMajor(p.thumbscrewClearance) / 2 : 0,
          screws: p.screwHoles,
          light: p.lightweight ? { padRadius: lightPadRadius(p.lightWall) } : null,
        }
      : null,
    mount: mountDiscs(holes, p.mountStyle),
  }
  const linesX = plan.cutsX.map((k) => o.x + k * PITCH)
  const linesY = plan.cutsY.map((k) => o.y + k * PITCH)
  // A seam is a run of cells along a cut with occupied cells on both sides, between the same two pieces.
  const pieceOf = new Map<number, Piece>()
  for (const piece of plan.pieces) for (const i of piece.cells) pieceOf.set(i, piece)
  const seams: Seam[] = []
  const runs = (axis: SeamAxis, k: number, at: number) => {
    const n = axis === "x" ? p.cellsY : p.cellsX
    const lines = axis === "x" ? grid.ys : grid.xs
    let open: Seam | null = null
    for (let m = 0; m <= n; m++) {
      const pair =
        m < n
          ? axis === "x"
            ? [pieceOf.get(cellIndex(p, k - 1, m)), pieceOf.get(cellIndex(p, k, m))]
            : [pieceOf.get(cellIndex(p, m, k - 1)), pieceOf.get(cellIndex(p, m, k))]
          : [undefined, undefined]
      const [a, b] = pair
      if (open && (open.a !== a || open.b !== b)) {
        open.to = lines[m]
        seams.push(open)
        open = null
      }
      if (!open && a && b) open = { axis, at, from: lines[m], to: lines[m + 1], a, b }
    }
  }
  plan.cutsX.forEach((k, i) => runs("x", k, linesX[i]))
  plan.cutsY.forEach((k, j) => runs("y", k, linesY[j]))
  return { p, method: joinMethodOf(p), plan, model, seams, linesX, linesY, gridX0: o.x, gridY0: o.y }
}

function localBox(seam: Seam, along: number, u: [number, number], v: [number, number], z: [number, number]): Box3 {
  return seam.axis === "x"
    ? { x0: seam.at + u[0], x1: seam.at + u[1], y0: along + v[0], y1: along + v[1], z0: z[0], z1: z[1] }
    : { x0: along + v[0], x1: along + v[1], y0: seam.at + u[0], y1: seam.at + u[1], z0: z[0], z1: z[1] }
}

function localPoint(seam: Seam, along: number, u: number, v: number, z: number): [number, number, number] {
  return seam.axis === "x" ? [seam.at + u, along + v, z] : [along + v, seam.at + u, z]
}

const sym = (h: number): [number, number] => [-h, h]

export { clipBottom, clipWalls } from "./clip"

/** Weighted: raised to keep `minWall` above the pry slots so pins fit at edge midpoints. */
export function pinHeight(p: BaseplateParams): number {
  if (p.style !== "weighted") return p.profileStart + BASEPLATE_PROFILE.lowerChamfer + BASEPLATE_PROFILE.vertical / 2
  return p.lightweight ? plateFloor(p) / 2 : Math.max(plateFloor(p) / 2, p.weightSlotDepth + p.minWall + p.pinHole / 2)
}

export interface ScrewLayout {
  z: number
  reach: number
  offsets: number[]
  error: Message | null
  fix: Partial<BaseplateParams> | null
}

/** Frame: only the tall Frame (6.75 raise). Weighted: into the weight pocket, either side of the pry slot. */
export function screwLayout(p: BaseplateParams): ScrewLayout {
  const rs = p.screwHole / 2
  const rh = DEFAULT_JOIN_SCREW_HEAD / 2
  const m = p.minWall
  if (p.style === "weighted" && p.lightweight) {
    // Lightweight: screws at edge midpoints into the cut under each cell (2.85 in); the head stays
    // below the floor top and on the straight part of the arm end.
    const F = plateFloor(p)
    const z = Math.max(rh, m + rs)
    const n = p.screwsPerCell
    const pitch = DEFAULT_JOIN_SCREW_HEAD + DEFAULT_JOIN_SCREW_SPACING
    const offsets = Array.from({ length: n }, (_, i) => (i - (n - 1) / 2) * pitch)
    const straight = lightArmHalf(p.lightWall) - p.lightRadius
    let error: Message | null = null
    let fix: Partial<BaseplateParams> | null = null
    if (!(z + rh <= F + 1e-9 && z + rs + m <= F + 1e-9)) {
      const need = Math.ceil(Math.max(z + rh, z + rs + m) * 10 - 1e-9) / 10
      error = message("gridfinity.rules.joints.screws.lightFloor", { need: formatMm(need), head: formatNumber(2 * rh), wall: formatMm(m), floor: formatMm(F) })
      fix = { weightedFloor: need }
    } else if (!(Math.max(...offsets.map(Math.abs)) + rh <= straight + 1e-9)) {
      const fits = Math.max(1, Math.floor((2 * (straight - rh)) / pitch + 1 + 1e-9))
      error = message(fits > 1 ? "gridfinity.rules.joints.screws.lightFit.many" : "gridfinity.rules.joints.screws.lightFit.one", { count: String(fits), gap: formatMm(2 * straight) })
      fix = straight >= rh ? { screwsPerCell: fits } : null
    }
    return { z, reach: BASEPLATE_PROFILE_DEPTH, offsets, error, fix }
  }
  if (p.style === "weighted") {
    const z = Math.max(rh, m + rs)
    const need = Math.ceil((z + rh) * 10 - 1e-9) / 10
    const lo = p.weightSlotWidth / 2 + rs + m
    const hi = Math.min(HOLE_OFFSET - MAGNET_HOLE_DIAMETER / 2 - rs - m, HOLE_OFFSET - SCREW_HOLE_DIAMETER / 2 - rs - m, p.weightPocketSize / 2 - rh)
    let error: Message | null = null
    let fix: Partial<BaseplateParams> | null = null
    if (!(p.weightPocketDepth >= z + rh - 1e-9)) {
      error = message("gridfinity.rules.joints.screws.weightedPocket", { need: formatMm(need), head: formatNumber(2 * rh), wall: formatMm(m), depth: formatMm(p.weightPocketDepth) })
      fix = { weightPocketDepth: need }
    } else if (!(p.weightedFloor - p.weightPocketDepth >= m - 1e-9)) {
      error = message("gridfinity.rules.joints.screws.weightedFloor", { floor: formatMm(p.weightedFloor - p.weightPocketDepth), wall: formatMm(m) })
    } else if (!(lo <= hi)) {
      error = message("gridfinity.rules.joints.screws.weightedRoom")
    }
    const o = (lo + hi) / 2
    return { z, reach: PITCH / 2 - p.weightPocketSize / 2, offsets: [-o, o], error, fix }
  }
  const seat = seatedFootZOnBaseplate(p)
  const z = seat / 2
  const n = p.screwsPerCell
  const pitch = DEFAULT_JOIN_SCREW_HEAD + DEFAULT_JOIN_SCREW_SPACING
  const offsets = Array.from({ length: n }, (_, i) => (i - (n - 1) / 2) * pitch)
  const ok = z + rh <= seat + 1e-9 && z - rs >= m - 1e-9 && z >= rh - 1e-9
  return {
    z,
    reach: BASEPLATE_PROFILE_DEPTH,
    offsets,
    error: ok
      ? null
      : message("gridfinity.rules.joints.screws.frame", { start: formatMm(TALL_FRAME_PROFILE_START) }),
    fix: ok ? null : { profileStart: TALL_FRAME_PROFILE_START },
  }
}

/** The neck takes half of what the shoulders leave of each half-length, the head the other half. */
export function butterflyOutline(p: BaseplateParams): Vec2[] {
  const g = butterflyGeometry(p)
  const { hn, hw, x1, x2, x3 } = g
  return [
    [-x3, -hw],
    [-x2, -hw],
    [-x1, -hn],
    [x1, -hn],
    [x2, -hw],
    [x3, -hw],
    [x3, hw],
    [x2, hw],
    [x1, hn],
    [-x1, hn],
    [-x2, hw],
    [-x3, hw],
  ]
}

export function butterflyGeometry(p: BaseplateParams): { hn: number; hw: number; x1: number; x2: number; x3: number; neckArea: number } {
  const hn = p.butterflyNeck / 2
  const hw = p.butterflyWidth / 2
  const a = (p.butterflyAngle * Math.PI) / 180
  const du = p.butterflyAngle >= 90 ? 0 : (hw - hn) / Math.tan(a)
  const x3 = p.butterflyLength / 2
  const x1 = (x3 - du) / 2
  return { hn, hw, x1, x2: x1 + du, x3, neckArea: p.butterflyNeck * p.butterflyThickness }
}

interface Footprint {
  boxes: Box3[]
  points: [number, number, number][]
  opts: FitOptions
  cut: Box3
}

function rodPoints(seam: Seam, along: number, r: number, z: number, u0: number, u1: number, m: number, closedEnds: boolean): [number, number, number][] {
  const pts: [number, number, number][] = []
  const R = r + m
  const steps = Math.max(2, Math.ceil((u1 - u0) / 0.5))
  for (let i = 0; i <= steps; i++) {
    const u = u0 + ((u1 - u0) * i) / steps
    for (let k = 0; k < 32; k++) {
      const a = (2 * Math.PI * k) / 32
      pts.push(localPoint(seam, along, u, R * Math.cos(a), z + R * Math.sin(a)))
    }
  }
  if (closedEnds) {
    for (const u of [u0 - m, u1 + m]) {
      for (const f of [0, 0.5, 1]) {
        for (let k = 0; k < 16; k++) {
          const a = (2 * Math.PI * k) / 16
          pts.push(localPoint(seam, along, u, f * r * Math.cos(a), z + f * r * Math.sin(a)))
        }
      }
    }
  }
  return pts
}

function footprint(ctx: JointContext, seam: Seam, along: number, method: JointMethod, kind: JointKind): Footprint {
  const p = ctx.p
  const m = p.minWall
  switch (method) {
    case "butterfly": {
      const f = butterflyFit(p)
      const cut = localBox(seam, along, sym(p.butterflyLength / 2 + f.side), sym(p.butterflyWidth / 2 + f.side), [-1, p.butterflyThickness + f.top])
      return { boxes: [grow(cut, m)], points: [], opts: {}, cut }
    }
    case "clip": {
      const cut = localBox(seam, along, sym(pocketHalfAcross(p, kind)), sym(pocketHalf(p)), [clipBottom(p), ctx.model.height])
      const g = grow(cut, m)
      return { boxes: [{ ...g, z1: ctx.model.height }], points: clipGroovePoints(seam, along, p, kind), opts: { ignoreReceivers: true }, cut }
    }
    case "pins": {
      const r = p.pinHole / 2
      const z = pinHeight(p)
      const cut = localBox(seam, along, sym(p.pinDepth), sym(r), [z - r, z + r])
      return { boxes: [], points: rodPoints(seam, along, r, z, -p.pinDepth, p.pinDepth, m, true), opts: {}, cut }
    }
    case "screws": {
      const s = screwLayout(p)
      const r = p.screwHole / 2
      const cut = localBox(seam, along, sym(s.reach), sym(r), [s.z - r, s.z + r])
      return { boxes: [], points: rodPoints(seam, along, r, s.z, -s.reach + 0.05, s.reach - 0.05, m, false), opts: {}, cut }
    }
  }
}

function candidates(ctx: JointContext, seam: Seam, method: JointMethod): { along: number; kind: JointKind }[] {
  const g0 = seam.axis === "x" ? ctx.gridY0 : ctx.gridX0
  const n = seam.axis === "x" ? ctx.p.cellsY : ctx.p.cellsX
  const inside = (v: number) => v > seam.from + TOUCH && v < seam.to - TOUCH
  const out: { along: number; kind: JointKind }[] = []
  if (method === "screws") {
    const s = screwLayout(ctx.p)
    for (let m = 0; m < n; m++) {
      const c = g0 + (m + 0.5) * PITCH
      if (!inside(c)) continue
      for (const o of s.offsets) out.push({ along: c + o, kind: "midpoint" })
    }
    return out
  }
  const g1 = g0 + n * PITCH
  if (method !== "clip") {
    for (let m = 0; m <= n; m++) if (inside(g0 + m * PITCH)) out.push({ along: g0 + m * PITCH, kind: "intersection" })
  }
  for (let m = 0; m < n; m++) if (inside(g0 + (m + 0.5) * PITCH)) out.push({ along: g0 + (m + 0.5) * PITCH, kind: "midpoint" })
  if (method === "clip") return out
  if (g0 - seam.from > TOUCH) out.push({ along: (seam.from + g0) / 2, kind: "padding" })
  if (seam.to - g1 > TOUCH) out.push({ along: (g1 + seam.to) / 2, kind: "padding" })
  return out
}

function whyNot(ctx: JointContext, seam: Seam, along: number, method: JointMethod, kind: JointKind): JointReason | null {
  const fp = footprint(ctx, seam, along, method, kind)
  const m = ctx.p.minWall
  for (const b of [grow(fp.cut, m)]) {
    for (const x of ctx.linesX) if (!(seam.axis === "x" && x === seam.at) && b.x0 < x - TOUCH && b.x1 > x + TOUCH) return "cut"
    for (const y of ctx.linesY) if (!(seam.axis === "y" && y === seam.at) && b.y0 < y - TOUCH && b.y1 > y + TOUCH) return "cut"
  }
  if (method === "screws" && ctx.model.weighted) {
    // Both cavities must be weight pockets (not a cell kept solid for a mounting screw).
    const g0 = seam.axis === "x" ? ctx.gridY0 : ctx.gridX0
    const cellAlong = g0 + (Math.floor((along - g0) / PITCH) + 0.5) * PITCH
    for (const side of [-1, 1]) {
      const c: [number, number] = seam.axis === "x" ? [seam.at + side * PITCH / 2, cellAlong] : [cellAlong, seam.at + side * PITCH / 2]
      if (ctx.model.solidCells.has(cellKey(c))) return "solidCell"
    }
  }
  const why = blocked(ctx.model, fp.boxes, fp.opts)
  if (why) return why
  if (fp.points.some(([x, y, z]) => !pointInSolid(ctx.model, x, y, z))) return "wall"
  return null
}

export interface JointPlan {
  joints: Joint[]
  perSeam: number[]
  /** Sentences shown joined by a space (a seam failure spans several). */
  errors: Message[]
  failures: JointFailure[]
  ctx: JointContext
}

export interface JointFailure {
  /** 1-based, the lower first; seam is the first between them (ctx.seams index). */
  a: number
  b: number
  seam: number
  method: JointMethod
  reasons: JointReason[]
  /** The parameter the "wall" reason names, mm. */
  minWall: number
}

/** Why a candidate position was refused, in the order first met. */
export type JointReason = BlockReason | "cut" | "solidCell" | "wall" | "touches"

/** The failure sentence, as fragments shown joined by a space: the head, then each reason ending in ";" or ".". */
export function jointFailureText(f: Pick<JointFailure, "a" | "b" | "method" | "reasons" | "minWall">): Message[] {
  const head = message(`gridfinity.rules.joints.failure.${f.method}`, { a: String(f.a), b: String(f.b) })
  if (!f.reasons.length) return [head, message("gridfinity.rules.joints.reason.none")]
  const wall = formatMm(f.minWall)
  return [head, ...f.reasons.map((r, i) => message(`gridfinity.rules.joints.reason.${r}.${i === f.reasons.length - 1 ? "last" : "more"}`, r === "wall" ? { wall } : undefined))]
}

const finitePos = (...v: number[]) => v.every((x) => Number.isFinite(x) && x > 0)

/** The spring legs must stay inside the receiver wall and the floor under the rail must keep full minWall. */
function clipGroovePoints(seam: Seam, along: number, p: BaseplateParams, kind: JointKind): [number, number, number][] {
  const h = p.clipSize / 2
  const w = clipHalfAcross(kind, p.clipSize)
  const zc = clipBottom(p)
  const wall = clipWallPoints(p.clipClearance, p.minWall)
  const mirrored = [...wall, ...wall.map(([u, hh]) => [-u, hh] as [number, number])]
  const pts: [number, number, number][] = []
  for (let v = -h; v <= h + 1e-9; v += 0.5) {
    for (const [u, z] of mirrored) if (Math.abs(u) <= w) pts.push(localPoint(seam, along, u, v, zc + z))
  }
  return pts
}

type JoinField = keyof BaseplateParams & string

/**
 * Only on a seam: a whole plate keeps its join settings dormant. The screwed join and the Weighted thumbscrew share the
 * weight pocket, so they are refused together here.
 */
export function joinParamChecks(p: BaseplateParams): Check<JoinField>[] {
  if (!JOIN_METHODS.includes(p.joinMethod)) return [check("method", ["joinMethod"], message("gridfinity.rules.joints.params.method"))]
  if (!(Number.isInteger(p.joinMax) && p.joinMax >= 0)) return [check("max", ["joinMax"], message("gridfinity.rules.joints.params.max"))]
  if (!finitePos(p.minWall)) return [check("minWall", ["minWall"], message("gridfinity.rules.joints.params.minWall"))]
  switch (joinMethodOf(p)) {
    case "butterfly": {
      if (!finitePos(p.butterflyLength, p.butterflyWidth, p.butterflyNeck, p.butterflyThickness)) {
        return [check("butterflySize", ["butterflyLength", "butterflyWidth", "butterflyNeck", "butterflyThickness"], message("gridfinity.rules.joints.params.butterflySize"))]
      }
      if (!(Number.isFinite(p.butterflyTolerance) && p.butterflyTolerance >= 0)) return [check("butterflyTolerance", ["butterflyTolerance"], message("gridfinity.rules.joints.params.butterflyTolerance"))]
      if (!(p.butterflyNeck < p.butterflyWidth)) return [check("butterflyNeck", ["butterflyNeck", "butterflyWidth"], message("gridfinity.rules.joints.params.butterflyNeck"))]
      if (!(p.butterflyAngle > 0 && p.butterflyAngle <= 90)) return [check("butterflyAngle", ["butterflyAngle"], message("gridfinity.rules.joints.params.butterflyAngle"))]
      if (!(butterflyGeometry(p).x1 > 0)) return [check("butterflyShort", ["butterflyLength", "butterflyAngle"], message("gridfinity.rules.joints.params.butterflyShort"))]
      return []
    }
    case "clip":
      return clipParamChecks(p).map((c) => ({ ...c, id: `clip.${c.id}` }))
    case "pins":
      if (!finitePos(p.pinDepth)) return [check("pinDepth", ["pinDepth"], message("gridfinity.rules.joints.params.pinDepth"))]
      if (!(p.pinHole > FILAMENT_DIAMETER)) return [check("pinHole", ["pinHole"], message("gridfinity.rules.joints.params.pinHole", { filament: formatNumber(FILAMENT_DIAMETER) }))]
      return []
    case "screws": {
      if (!(p.screwHole > 3)) return [check("screwHole", ["screwHole"], message("gridfinity.rules.joints.params.screwHole"))]
      if ((p.style === "frame" || p.lightweight) && !(Number.isInteger(p.screwsPerCell) && p.screwsPerCell >= 1 && p.screwsPerCell <= 3)) {
        return [check("screwsPerCell", ["screwsPerCell"], message("gridfinity.rules.joints.params.screwsPerCell"))]
      }
      if (p.style === "weighted" && p.thumbscrewHoles) {
        return [
          check(
            "screwsThumbscrew",
            ["joinMethod", "thumbscrewHoles"],
            message("gridfinity.rules.joints.params.screwsThumbscrew")
          ),
        ]
      }
      const layout = screwLayout(p)
      return layout.error ? [check("screwLayout", ["joinMethod", ...(layout.fix ? (Object.keys(layout.fix) as JoinField[]) : [])], layout.error)] : []
    }
    default:
      return []
  }
}

export const joinParamErrors = (p: BaseplateParams): Message[] => messagesOf(joinParamChecks(p))

/** Intersections first, then edge midpoints, then padding, up to `joinMax` spread evenly; connectors stay `minWall` apart. */
export function planJoints(p: BaseplateBuild, plan?: SplitPlan): JointPlan {
  // Memoized: many callers ask for the same plan on each edit. The result is shared, so callers must not mutate it.
  // The plate's own (memoized) split keys by the parameters alone; another split keys by its content too.
  const own = !plan || plan === baseplateSplit(p)
  const key = own ? JSON.stringify(p) : JSON.stringify([p, plan])
  const hit = planCache.get(key)
  if (hit) {
    planCache.delete(key)
    planCache.set(key, hit)
    return hit
  }
  countPlan("planJoints")
  const out = computeJointPlan(p, own ? baseplateSplit(p) : plan)
  planCache.set(key, out)
  if (planCache.size > 16) planCache.delete(planCache.keys().next().value!)
  return out
}

const planCache = new Map<string, JointPlan>()

function computeJointPlan(p: BaseplateBuild, plan?: SplitPlan): JointPlan {
  const ctx = jointContext(p, plan)
  const perSeam = ctx.seams.map(() => 0)
  const method = ctx.method
  if (method === "none" || !ctx.seams.length) return { joints: [], perSeam, errors: [], failures: [], ctx }
  const paramErrors = joinParamErrors(p)
  if (paramErrors.length) return { joints: [], perSeam, errors: paramErrors, failures: [], ctx }
  const joints: Joint[] = []
  const placed: Box3[] = []
  const errors: Message[] = []
  const half = p.minWall / 2
  const clash = (b: Box3, others: Box3[]) => others.some((o) => boxHitsBox(grow(b, half), grow(o, half)))
  // A custom outline can break the boundary between two pieces into several seams; one connector on any of them suffices.
  const pair = (seam: Seam) => `${seam.a.number}-${seam.b.number}`
  const joined = new Set<string>()
  const failed = new Map<string, { seam: Seam; index: number; reasons: Set<JointReason> }>()
  ctx.seams.forEach((seam, i) => {
    const reasons = new Set<JointReason>()
    const ok: { along: number; kind: JointKind; cut: Box3 }[] = []
    for (const c of candidates(ctx, seam, method)) {
      const why = whyNot(ctx, seam, c.along, method, c.kind)
      if (why) {
        reasons.add(why)
        continue
      }
      const cut = footprint(ctx, seam, c.along, method, c.kind).cut
      if (clash(cut, placed)) {
        reasons.add("touches")
        continue
      }
      if (clash(cut, ok.map((x) => x.cut))) continue
      ok.push({ ...c, cut })
    }
    if (!ok.length) {
      const f = failed.get(pair(seam))
      if (f) for (const r of reasons) f.reasons.add(r)
      else failed.set(pair(seam), { seam, index: i, reasons })
      return
    }
    joined.add(pair(seam))
    ok.sort((a, b) => a.along - b.along)
    const count = p.joinMax > 0 ? Math.min(p.joinMax, ok.length) : ok.length
    const picked = Array.from({ length: count }, (_, k) => ok[Math.round(((k + 0.5) * ok.length) / count - 0.5)])
    for (const c of picked) {
      joints.push({ method, seam: i, axis: seam.axis, kind: c.kind, x: seam.axis === "x" ? seam.at : c.along, y: seam.axis === "x" ? c.along : seam.at })
      placed.push(c.cut)
    }
    perSeam[i] = count
  })
  const failures: JointFailure[] = []
  for (const [key, { seam, index, reasons }] of failed) {
    if (joined.has(key)) continue
    const [a, b] = [seam.a.number, seam.b.number].sort((x, y) => x - y)
    const f: JointFailure = { a, b, seam: index, method, reasons: [...reasons], minWall: p.minWall }
    failures.push(f)
    errors.push(...jointFailureText(f))
  }
  return { joints, perSeam, errors, failures, ctx }
}

export function jointCutBox(ctx: JointContext, j: Joint): Box3 {
  return footprint(ctx, ctx.seams[j.seam], j.axis === "x" ? j.y : j.x, j.method, j.kind).cut
}

// Built in a local frame (u = +X across the seam, v = +Y along it); a seam along X is that frame turned +90° about Z.

function place(local: Manifold, j: Joint): Manifold {
  if (j.axis === "x") return local.translate([j.x, j.y, 0])
  const turned = local.rotate([0, 0, 90])
  try {
    return turned.translate([j.x, j.y, 0])
  } finally {
    turned.delete()
  }
}

function box(wasm: ManifoldToplevel, u: [number, number], v: [number, number], z: [number, number]): Manifold {
  const raw = wasm.Manifold.cube([u[1] - u[0], v[1] - v[0], z[1] - z[0]])
  try {
    return raw.translate([u[0], v[0], z[0]])
  } finally {
    raw.delete()
  }
}

/** Mitred: every edge moves exactly `grow` outwards, so the bounds are the key's ± grow, as the analytic footprint assumes. */
function butterflyPrism(wasm: ManifoldToplevel, p: BaseplateParams, growBy: number, z0: number, z1: number): Manifold {
  const base = new wasm.CrossSection([butterflyOutline(p)])
  const cs = growBy > 0 ? base.offset(growBy, "Miter", 4) : base
  const solid = cs.extrude(z1 - z0)
  try {
    return solid.translate([0, 0, z0])
  } finally {
    if (cs !== base) cs.delete()
    base.delete()
    solid.delete()
  }
}

function rod(wasm: ManifoldToplevel, diameter: number, half: number, z: number, res: Resolution): Manifold {
  const raw = wasm.Manifold.cylinder(2 * half, diameter / 2, diameter / 2, circleSegments(res))
  const turned = raw.rotate([0, 90, 0])
  try {
    return turned.translate([-half, 0, z])
  } finally {
    raw.delete()
    turned.delete()
  }
}

export interface CutterOptions {
  grow?: number
}

/** Caller owns it. The clip cut does not depend on the clip's fit parameters. */
export function jointCutter(wasm: ManifoldToplevel, ctx: JointContext, j: Joint, res: Resolution, opts: CutterOptions = {}): Manifold {
  const p = ctx.p
  const g = opts.grow ?? 0
  let local: Manifold
  switch (j.method) {
    case "butterfly": {
      const f = butterflyFit(p)
      local = butterflyPrism(wasm, p, f.side + g, -1, p.butterflyThickness + f.top + g)
      break
    }
    case "clip":
      local = clipPocket(wasm, p, j.kind, ctx.model.height)
      break
    case "pins":
      local = rod(wasm, p.pinHole + 2 * g, p.pinDepth + g, pinHeight(p), res)
      break
    case "screws": {
      const s = screwLayout(p)
      // 1 mm into each cavity so no face is shared with the cavity wall.
      local = rod(wasm, p.screwHole + 2 * g, s.reach + 1, s.z, res)
      break
    }
  }
  try {
    return place(local, j)
  } finally {
    local.delete()
  }
}

/** One clip pocket per kind, placed at each clip; same solids as jointCutter. Caller owns them. */
export function jointCutters(wasm: ManifoldToplevel, ctx: JointContext, joints: readonly Joint[], res: Resolution): Manifold[] {
  const pockets = new Map<JointKind, Manifold>()
  const out: Manifold[] = []
  try {
    for (const j of joints) {
      if (j.method !== "clip") {
        out.push(jointCutter(wasm, ctx, j, res))
        continue
      }
      let t = pockets.get(j.kind)
      if (!t) {
        t = clipPocket(wasm, ctx.p, j.kind, ctx.model.height)
        pockets.set(j.kind, t)
      }
      out.push(place(t, j))
    }
    return out
  } catch (e) {
    for (const m of out) m.delete()
    throw e
  } finally {
    for (const t of pockets.values()) t.delete()
  }
}

/** Includes the nominal pin or shank for the fit tests and the preview. Caller owns it. */
export function jointInsert(wasm: ManifoldToplevel, ctx: JointContext, j: Joint, res: Resolution): Manifold {
  return jointInserts(wasm, ctx, [j], res)[0]
}

interface ClipShared {
  env: Manifold
  receiver: Manifold
  templates: Map<string, Manifold>
}

export interface InsertOptions {
  templates?: boolean
  /** "print": clips turned to print on end (at the origin); other connectors stay in place. */
  orient?: "place" | "print"
  clipShape?: ClipShape
  /** Built again only when what they depend on changes. The cache owns them. */
  cache?: PlateSolidCache
}

/** Interior clips are the same solid up to placement: one template per kind. Caller owns the results. */
export function jointInserts(wasm: ManifoldToplevel, ctx: JointContext, joints: readonly Joint[], res: Resolution, options: InsertOptions = {}): Manifold[] {
  let shared: ClipShared | null = null
  const out: Manifold[] = []
  const shape = options.clipShape ?? clipShapeOf(ctx.p)
  const print = options.orient === "print"
  try {
    for (const j of joints) {
      if (j.method !== "clip") {
        out.push(oneInsert(wasm, ctx, j, res))
        continue
      }
      if (!shared) {
        const sections = receiverSections(ctx.p.profileStart, ctx.model.floor)
        const env = plateOutlinePrism(wasm, ctx.model.outline, null, ctx.model.height, res)
        try {
          shared = {
            env,
            receiver: loftSections(wasm, [{ ...sections[0], z: Math.min(sections[0].z, ctx.model.floor) - 1 }, ...sections], res),
            templates: new Map(),
          }
        } catch (e) {
          env.delete()
          throw e
        }
      }
      if (options.templates !== false && clipIsInterior(ctx, j)) {
        const key = clipTemplateKey(ctx, j.kind, print, shape, res)
        const store = options.cache ? (options.cache.clips ??= new Map()) : shared.templates
        let t = store.get(key)
        if (!t) {
          const local = clipLocal(wasm, ctx, j, shared, shape, res, true)
          if (print) {
            t = printOriented(local)
            local.delete()
          } else t = local
          store.set(key, t)
        }
        options.cache?.clipsUsed?.add(key)
        out.push(print ? t.translate([0, 0, 0]) : place(t, j))
        continue
      }
      const local = clipLocal(wasm, ctx, j, shared, shape, res, false)
      try {
        out.push(print ? printOriented(local) : place(local, j))
      } finally {
        local.delete()
      }
    }
    return out
  } catch (e) {
    for (const m of out) m.delete()
    throw e
  } finally {
    if (shared) {
      shared.env.delete()
      shared.receiver.delete()
      for (const t of shared.templates.values()) t.delete()
    }
  }
}

function clipTemplateKey(ctx: JointContext, kind: JointKind, print: boolean, shape: ClipShape, res: Resolution): string {
  const p = ctx.p
  return JSON.stringify([kind, print, shape, p.clipSize, p.profileStart, ctx.model.floor, ctx.model.height, res.arcStepDeg, res.minSegment ?? null])
}

const CLIP_NEIGHBOURS: Partial<Record<JointKind, [number, number][]>> = {
  intersection: [
    [-21, -21],
    [-21, 21],
    [21, -21],
    [21, 21],
  ],
  midpoint: [
    [-21, 0],
    [21, 0],
  ],
}

const clipNear = (ctx: JointContext, x: number, y: number) => {
  const h = ctx.p.clipSize / 2
  return ctx.model.cells.filter(([cx, cy]) => Math.abs(cx - x) < PITCH / 2 + h + 1 && Math.abs(cy - y) < PITCH / 2 + h + 1)
}

const toLocal = (j: Joint, dx: number, dy: number): [number, number] => (j.axis === "x" ? [dx, dy] : [dy, -dx])

function clipIsInterior(ctx: JointContext, j: Joint): boolean {
  const canon = CLIP_NEIGHBOURS[j.kind]
  if (!canon) return false
  const h = ctx.p.clipSize / 2
  const box: Box3 = { x0: j.x - h, x1: j.x + h, y0: j.y - h, y1: j.y + h, z0: 0, z1: 0 }
  if (!boxInsideEnvelopeStrict(ctx, box)) return false
  const near = clipNear(ctx, j.x, j.y).map(([cx, cy]) => toLocal(j, cx - j.x, cy - j.y))
  if (near.length !== canon.length) return false
  // Local frame: a midpoint on a seam along X has its cells at (0, ±21) on the plate, (±21, 0) locally.
  return canon.every(([dx, dy]) => near.some(([lx, ly]) => Math.abs(lx - dx) < 1e-6 && Math.abs(ly - dy) < 1e-6))
}

function boxInsideEnvelopeStrict(ctx: JointContext, b: Box3): boolean {
  const W = ctx.model.width / 2 - 4
  const D = ctx.model.depth / 2 - 4
  return b.x0 >= -W && b.x1 <= W && b.y0 >= -D && b.y1 <= D
}

/** `interior`: the canonical cells only (a template), without the plate outline. Caller owns it. */
function clipLocal(wasm: ManifoldToplevel, ctx: JointContext, j: Joint, shared: ClipShared, shape: ClipShape, res: Resolution, interior: boolean): Manifold {
  const p = ctx.p
  const zc = clipBottom(p)
  const h = p.clipSize / 2
  const s = new Scope()
  try {
    let region = s.own(box(wasm, sym(clipHalfAcross(j.kind, p.clipSize)), sym(h), [zc, ctx.model.height]))
    const cells: [number, number][] = interior ? CLIP_NEIGHBOURS[j.kind]! : clipNear(ctx, j.x, j.y).map(([x, y]) => toLocal(j, x - j.x, y - j.y))
    if (!interior) {
      const moved = s.own(shared.env.translate([-j.x, -j.y, 0]))
      const env = j.axis === "x" ? moved : s.own(moved.rotate([0, 0, -90]))
      region = s.own(region.intersect(env))
    }
    if (cells.length) {
      const cut = s.own(wasm.Manifold.union(cells.map(([dx, dy]) => s.own(shared.receiver.translate([dx, dy, 0])))))
      region = s.own(region.subtract(cut))
    }
    return shapeClip(wasm, p, j.kind, region, shape, res)
  } finally {
    s.dispose()
  }
}

function oneInsert(wasm: ManifoldToplevel, ctx: JointContext, j: Joint, res: Resolution): Manifold {
  const p = ctx.p
  let local: Manifold
  switch (j.method) {
    case "butterfly":
      // Rests on the drawer floor, flush with the plate bottom.
      local = butterflyPrism(wasm, p, 0, 0, p.butterflyThickness)
      break
    case "pins":
      local = rod(wasm, FILAMENT_DIAMETER, p.pinDepth, pinHeight(p), res)
      break
    case "screws": {
      const s = screwLayout(p)
      local = rod(wasm, SCREW_HOLE_DIAMETER, s.reach + 1, s.z, res)
      break
    }
    case "clip":
      throw new Error("clips are built by jointInserts")
  }
  try {
    return place(local, j)
  } finally {
    local.delete()
  }
}

/** Caller owns them. */
export function seamCutters(wasm: ManifoldToplevel, ctx: JointContext): Manifold[] {
  if (ctx.method !== "clip") return []
  return ctx.seams.map((seam) => seamChamferPrism(wasm, seam.axis, seam.at, seam.from, seam.to))
}

export const PRINTED: Record<Exclude<JoinMethod, "auto">, boolean> = { none: false, butterfly: true, clip: true, pins: false, screws: false }

/** e.g. "12 pedaços de filamento 1,75 × até 16 mm". */
export function jointHardware(p: BaseplateParams, count: number): Message | null {
  if (!count) return null
  const method = joinMethodOf(p)
  if (method === "pins") return message("gridfinity.rules.joints.hardware.pins", { count: String(count), filament: formatNumber(FILAMENT_DIAMETER), length: formatNumber(2 * p.pinDepth) })
  if (method === "screws") {
    const s = screwLayout(p)
    return message("gridfinity.rules.joints.hardware.screws", { count: String(count), reach: formatMm(2 * s.reach) })
  }
  return null
}

export const MIN_WALL_DEFAULT = DEFAULT_MIN_WALL
