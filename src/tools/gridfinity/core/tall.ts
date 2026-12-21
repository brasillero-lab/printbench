import type { Manifold, ManifoldToplevel, Mat4 } from "manifold-3d"

import { formatMm } from "@/shared/format"
import type { Scope } from "@/shared/geometry/scope"
import { arcSteps, type Resolution } from "@/shared/geometry/shapes"
import type { BinCheck, BinParams } from "./bin"
import {
  DEFAULT_MIN_WALL,
  DEFAULT_TALL_TOP,
  DEFAULT_TALL_TOP_ANGLE,
  DEFAULT_TALL_TOP_INSET,
  DEFAULT_TALL_TOP_RADIUS,
  TALL_STIFF_RATIO,
} from "./conventions"
import { WALL_SIDE_LABELS, type WallSide } from "./cutouts"
import { other, span, type Axis, type Rect, type Wall } from "./layout"
import type { WallModes } from "./removable"
import { BIN_OUTER_RADIUS, FOOT_HEIGHT } from "./spec"

// Blades join the cut body by real overlap: inside the wall's volume, never on its faces, never past the cup or lip.

export interface TallOptions {
  /** mm from the foot bottom. */
  top: number
  sides: Record<WallSide, boolean>
  /** Degrees from vertical; positive leans the top toward +Y (blades normal to Y) or +X (normal to X). */
  tilt: number
  /** Along the blade from a free end. */
  topInset: number
  /** Degrees from horizontal. */
  topAngle: number
  topRadius: number
}

export const NO_TALL_SIDES: Record<WallSide, boolean> = { front: false, back: false, left: false, right: false }

export const DEFAULT_TALL: TallOptions = {
  top: DEFAULT_TALL_TOP,
  sides: NO_TALL_SIDES,
  tilt: 0,
  topInset: DEFAULT_TALL_TOP_INSET,
  topAngle: DEFAULT_TALL_TOP_ANGLE,
  topRadius: DEFAULT_TALL_TOP_RADIUS,
}

/** Overhang of the leaning blade's underside, degrees from vertical. */
export const MAX_TALL_TILT = 45

/** Numeric construction margin, not a fit: how far a blade stays inside the wall it overlaps. */
export const TALL_JOIN = 0.02

export function tallOf(p: Pick<BinParams, "tall">): TallOptions {
  const t = p.tall
  return t ? { ...DEFAULT_TALL, ...t, sides: { ...NO_TALL_SIDES, ...t.sides } } : DEFAULT_TALL
}

export function tallIds(layoutWalls: readonly Wall[], modes: WallModes | undefined): string[] {
  if (!modes || typeof modes !== "object") return []
  return layoutWalls.filter((w) => modes[w.id] === "tall").map((w) => w.id)
}

export interface TallContext {
  walls: readonly Wall[]
  modes: WallModes
  cavity: Rect
  outer: { x: number; y: number }
  wall: number
  thickness: number
  body: number
  /** Body + lip: where the cup ends and the blades lean from. */
  rim: number
  /** The fixed walls' boxes, which each blade overlaps. */
  wallBottom: number
  wallTop: number
  /** Inner edge of the lip's 45° support chamfer, if it has one. */
  supportEdge: number | null
  /** Along the side, as `enabledCutouts`' u. */
  cutouts: readonly { side: WallSide; u0: number; u1: number }[]
  cutWalls: ReadonlySet<string>
}

export type TallEnd = "free" | "joined"

export interface TallBlade {
  id: string
  axis: Axis
  pos: number
  u0: number
  u1: number
  ends: [TallEnd, TallEnd]
  /** Outer sides its ends meet, if any. */
  sides: [WallSide | null, WallSide | null]
  /** Swept normal range above the pivot, leaning included. */
  n0: number
  n1: number
}

export interface TallRaised {
  side: WallSide
  u0: number
  u1: number
  /** Inner face, inset from the outer face. */
  inner: number
}

export interface TallPlan {
  active: boolean
  options: TallOptions
  pivot: number
  blades: TallBlade[]
  raised: TallRaised[]
  /** Overlap of the blades into their walls. */
  bladeBottom: number
}

const near = (a: number, b: number) => Math.abs(a - b) < 1e-6
const rad = (deg: number) => (deg * Math.PI) / 180
const fmt = (v: number) => formatMm(v)

const lowSide = (axis: Axis): WallSide => (axis === "x" ? "left" : "front")
const highSide = (axis: Axis): WallSide => (axis === "x" ? "right" : "back")
const sideAxis = (side: WallSide): Axis => (side === "left" || side === "right" ? "x" : "y")

const half = (c: TallContext, axis: Axis) => (axis === "x" ? c.outer.x : c.outer.y) / 2

export function raisedInner(c: Pick<TallContext, "wall" | "thickness">): number {
  return c.wall / 2 + c.thickness
}

/** A raised side spans the straight part of its wall, half a wall short of the corner arcs. */
function raisedSpan(c: TallContext, side: WallSide): [number, number] {
  const h = half(c, other(sideAxis(side))) - BIN_OUTER_RADIUS - c.wall / 2
  return [-h, h]
}

function rampHeight(o: TallOptions): number {
  return o.topInset * Math.tan(rad(o.topAngle))
}

const hasRamp = (o: TallOptions) => rampHeight(o) > 1e-9

export function tallPlan(o: TallOptions, c: TallContext): TallPlan {
  const ids = new Set(tallIds(c.walls, c.modes))
  const sides = (Object.keys(o.sides) as WallSide[]).filter((s) => o.sides[s])
  const pivot = c.rim
  const bladeBottom = c.wallTop - Math.min(1, (c.wallTop - c.wallBottom) / 2)
  const empty: TallPlan = { active: false, options: o, pivot, blades: [], raised: [], bladeBottom }
  if (!ids.size && !sides.length) return empty
  const d = c.thickness
  const t = c.wall
  const inner = raisedInner(c)
  const raised: TallRaised[] = sides.map((side) => {
    const [u0, u1] = raisedSpan(c, side)
    return { side, u0, u1, inner }
  })
  const lean = Number.isFinite(o.tilt) && Number.isFinite(o.top) ? (o.top - pivot) * Math.tan(rad(o.tilt)) : 0
  const hTop = (d / 2 - TALL_JOIN) / Math.cos(rad(Number.isFinite(o.tilt) ? o.tilt : 0))
  const blades: TallBlade[] = []
  for (const w of c.walls) {
    if (!ids.has(w.id)) continue
    const along = other(w.axis)
    const [lo, hi] = span(c.cavity, along)
    const atLow = near(w.from, lo)
    const atHigh = near(w.to, hi)
    const n0 = Math.min(w.pos - d / 2, w.pos + lean - hTop)
    const n1 = Math.max(w.pos + d / 2, w.pos + lean + hTop)
    const joined = (side: WallSide | null): TallEnd => {
      if (!side || !o.sides[side]) return "free"
      const [r0, r1] = raisedSpan(c, side)
      const flat = hasRamp(o) ? o.topInset : 0
      return n0 >= r0 + flat - 1e-9 && n1 <= r1 - flat + 1e-9 ? "joined" : "free"
    }
    const s0 = atLow ? lowSide(along) : null
    const s1 = atHigh ? highSide(along) : null
    blades.push({
      id: w.id,
      axis: w.axis,
      pos: w.pos,
      // Inside the outer wall, or past the junction wall's middle.
      u0: atLow ? lo - t / 2 + TALL_JOIN : w.from - d / 2 + TALL_JOIN,
      u1: atHigh ? hi + t / 2 - TALL_JOIN : w.to + d / 2 - TALL_JOIN,
      ends: [joined(s0), joined(s1)],
      sides: [s0, s1],
      n0,
      n1,
    })
  }
  return { active: true, options: o, pivot, blades, raised, bladeBottom }
}

export interface TallFlags {
  solid: boolean
  vaseMode: boolean
  floorFillet: number
  slidingLid: boolean
}

function bladeName(c: TallContext, b: Pick<TallBlade, "axis" | "pos">): string {
  return `Divisória alta em ${b.axis.toUpperCase()} = ${fmt(b.pos - span(c.cavity, b.axis)[0])}`
}

/** Tangent length per unit radius of a corner turning by `deg`. */
const tangent = (deg: number) => Math.tan(rad(deg) / 2)

/** The largest corner radius a profile of this length and ends takes, every fillet above the pivot. */
export function maxTopRadius(o: TallOptions, length: number, ends: readonly TallEnd[], pivot: number): number {
  const ramp = hasRamp(o)
  const free = ends.filter((e) => e === "free").length
  const limits: number[] = []
  const kEnd = tangent(90 - o.topAngle)
  const kRamp = tangent(o.topAngle)
  const kSquare = tangent(90)
  let flatTangents = 0
  for (const e of ends) {
    if (e === "free" && ramp) {
      limits.push((o.top - rampHeight(o) - pivot) / kEnd)
      limits.push(o.topInset / Math.cos(rad(o.topAngle)) / (kEnd + kRamp))
      flatTangents += kRamp
    } else {
      limits.push((o.top - pivot) / kSquare)
      flatTangents += kSquare
    }
  }
  limits.push((length - (ramp ? free * o.topInset : 0)) / flatTangents)
  return Math.max(0, Math.min(...limits))
}

export function tallChecks(o: TallOptions, c: TallContext, plan: TallPlan, flags: TallFlags): BinCheck[] {
  if (!plan.active) return []
  const out: BinCheck[] = []
  const tallWalls = plan.blades.map((b) => b.id)
  const add = (instance: string, fields: (keyof BinParams)[], text: string, extra: Partial<BinCheck> = {}) =>
    out.push({ rule: "bin.tall", instance, fields, text, ...extra })
  const all = { walls: tallWalls }
  if (flags.solid) add("solid", ["solid", "tall"], "Caixa sólida não tem divisórias altas.", all)
  if (flags.floorFillet > 0) add("tray", ["floorFillet", "tall"], "Divisórias altas ainda não combinam com o fundo arredondado.", all)
  if (flags.slidingLid) add("slidingLid", ["slidingLid", "tall"], "A tampa deslizante passa por cima da caixa; as divisórias altas a bloqueiam.", all)
  if (out.length) return out

  const finite = [o.top, o.tilt, o.topInset, o.topAngle, o.topRadius].every(Number.isFinite)
  if (!finite || o.topInset < 0 || o.topRadius < 0) {
    add("values", ["tall"], "Altura, inclinação, recuo, ângulo e raio das divisórias altas devem ser números (recuo e raio ≥ 0).")
    return out
  }
  if (!(o.topAngle > 0 && o.topAngle < 90)) add("topAngle", ["tall"], "O ângulo do topo das divisórias altas deve ficar entre 0° e 90° (exclusivos).")
  if (Math.abs(o.tilt) > MAX_TALL_TILT + 1e-9) {
    add("tilt", ["tall"], `Inclinação acima de ${MAX_TALL_TILT}° imprime com balanço demais.`, { measured: [{ key: "tilt", value: o.tilt }] })
  }
  if (c.thickness < DEFAULT_MIN_WALL - 1e-9) {
    add("thickness", ["dividerThickness", "tall"], `Divisórias altas precisam de pelo menos ${fmt(DEFAULT_MIN_WALL)} de espessura.`, {
      measured: [{ key: "min", value: DEFAULT_MIN_WALL }],
    })
  }
  if (!(o.top > plan.pivot + 1e-9)) {
    add("top", ["tall"], `As divisórias altas precisam passar da borda da caixa (${fmt(plan.pivot)}).`, { measured: [{ key: "rim", value: plan.pivot }] })
  }
  if (out.length) return out

  const ramp = hasRamp(o)
  const anyFree = plan.blades.some((b) => b.ends.includes("free")) || plan.raised.length > 0
  if (ramp && anyFree && o.top - rampHeight(o) < plan.pivot - 1e-9) {
    add("ramp", ["tall"], "O topo das divisórias altas desce abaixo da borda nas pontas: reduza o recuo ou o ângulo, ou aumente a altura.", {
      measured: [{ key: "end", value: o.top - rampHeight(o) }],
    })
    return out
  }
  const profiles: { length: number; ends: TallEnd[] }[] = [
    ...plan.blades.map((b) => ({ length: b.u1 - b.u0, ends: b.ends })),
    ...plan.raised.map((r) => ({ length: r.u1 - r.u0, ends: ["free", "free"] as TallEnd[] })),
  ]
  for (const b of plan.blades) {
    const free = b.ends.filter((e) => e === "free").length
    if (ramp && free * o.topInset >= b.u1 - b.u0 - 1e-9) {
      add(`short:${b.id}`, ["tall"], `${bladeName(c, b)}: o recuo do topo não cabe no comprimento dela (${fmt(b.u1 - b.u0)}).`, { walls: [b.id] })
    }
  }
  if (plan.raised.some((r) => ramp && 2 * o.topInset >= r.u1 - r.u0 - 1e-9)) {
    add("short:raised", ["tall"], "O recuo do topo não cabe no comprimento das paredes externas altas.")
  }
  if (!out.length && o.topRadius > 0) {
    const max = Math.min(...profiles.map((pr) => maxTopRadius(o, pr.length, pr.ends, plan.pivot)))
    if (o.topRadius > max + 1e-9) {
      add("radius", ["tall"], `Raio do topo grande demais para a parte acima da borda (máx. ${fmt(Math.floor(max * 100) / 100)}).`, {
        measured: [{ key: "max", value: max }],
      })
    }
  }

  const ids = new Set(plan.blades.map((b) => b.id))
  const d = c.thickness
  for (const b of plan.blades) {
    const w = c.walls.find((x) => x.id === b.id)!
    const along = other(b.axis)
    for (const high of [false, true]) {
      if (b.sides[high ? 1 : 0]) continue
      const at = high ? w.to : w.from
      const j = c.walls.find((x) => x.axis === along && near(high ? x.pos - d / 2 : x.pos + d / 2, at) && x.from <= w.pos + 1e-6 && x.to >= w.pos - 1e-6)
      if (!j) continue
      if (ids.has(j.id)) add(`junction:${b.id}`, ["wallModes"], "Uma divisória alta não pode terminar em outra divisória alta.", { walls: [b.id, j.id] })
      else if (c.modes[j.id] === "removable") add(`junction:${b.id}`, ["wallModes"], "Uma divisória alta não pode terminar numa divisória removível.", { walls: [b.id, j.id] })
    }
    const H = half(c, b.axis)
    const atOuter = b.sides.some((s) => s !== null)
    const limit = atOuter ? H - BIN_OUTER_RADIUS - c.wall / 2 : H - c.wall / 2
    const leanSide = b.n1 > w.pos + d / 2 + 1e-9 ? highSide(b.axis) : b.n0 < w.pos - d / 2 - 1e-9 ? lowSide(b.axis) : null
    // Touching counts: the faces would coincide.
    const raisedLimit = H - raisedInner(c) - 1e-9
    const hit = [highSide(b.axis), lowSide(b.axis)].find((s) => o.sides[s] && (s === highSide(b.axis) ? b.n1 : -b.n0) >= raisedLimit)
    if (hit) {
      add(`raised:${b.id}`, ["tall", "layout"], `${bladeName(c, b)}${hit === leanSide ? " inclinada" : ""} encosta na parede alta ${WALL_SIDE_LABELS[hit]}.`, {
        walls: [b.id],
        sides: [hit],
      })
    } else if (Math.max(b.n1, -b.n0) > limit + 1e-9) {
      const past = Math.max(b.n1, -b.n0) - limit
      const text = leanSide
        ? `${bladeName(c, b)} inclinada sai da caixa no topo (${fmt(past)} além).`
        : `${bladeName(c, b)} perto demais da parede: cai no canto arredondado.`
      add(`edge:${b.id}`, leanSide ? ["tall"] : ["layout"], text, { walls: [b.id], measured: [{ key: "past", value: past }] })
    }
    for (const side of b.sides) {
      if (!side) continue
      const cut = c.cutouts.find((x) => x.side === side && x.u0 < w.pos + d / 2 && w.pos - d / 2 < x.u1)
      if (cut && !o.sides[side]) {
        add(`cutoutEnd:${side}:${b.id}`, ["wallCutouts", "tall"], `O recorte da parede ${WALL_SIDE_LABELS[side]} passa sob a ponta da ${bladeName(c, b).toLowerCase()} (ela ficaria sem apoio).`, {
          walls: [b.id],
          sides: [side],
        })
      }
    }
    if (c.cutWalls.has(b.id)) add(`dividerCutout:${b.id}`, ["dividerCutouts"], "Recorte em divisória alta ainda não é suportado.", { walls: [b.id] })
  }
  if (o.tilt !== 0) {
    for (let i = 0; i < plan.blades.length; i++) {
      for (let j = i + 1; j < plan.blades.length; j++) {
        const a = plan.blades[i]
        const b = plan.blades[j]
        if (a.axis === b.axis) continue
        // Plan rects above the pivot: u along the blade, n swept by the lean.
        const ra = a.axis === "y" ? { x0: a.u0, x1: a.u1, y0: a.n0, y1: a.n1 } : { x0: a.n0, x1: a.n1, y0: a.u0, y1: a.u1 }
        const rb = b.axis === "y" ? { x0: b.u0, x1: b.u1, y0: b.n0, y1: b.n1 } : { x0: b.n0, x1: b.n1, y0: b.u0, y1: b.u1 }
        if (ra.x0 < rb.x1 && rb.x0 < ra.x1 && ra.y0 < rb.y1 && rb.y0 < ra.y1) {
          add(`cross:${a.id}+${b.id}`, ["tall"], `${bladeName(c, a)} inclinada cruza a ${bladeName(c, b).toLowerCase()} acima da borda.`, { walls: [a.id, b.id] })
        }
      }
    }
    const removable = c.walls.filter((w) => c.modes[w.id] === "removable").map((w) => w.id)
    if (removable.length) add("removableTilt", ["wallModes", "tall"], "Com divisórias altas inclinadas as placas removíveis não entram por cima.", { walls: removable })
  }
  for (const r of plan.raised) {
    if (c.cutouts.some((x) => x.side === r.side)) {
      add(`cutout:${r.side}`, ["wallCutouts", "tall"], `O recorte da parede ${WALL_SIDE_LABELS[r.side]} corta a parede alta.`, { sides: [r.side] })
    }
    const axis = sideAxis(r.side)
    const along = other(axis)
    const [lo, hi] = span(c.cavity, axis)
    const face = r.side === lowSide(axis) ? lo : hi
    for (const w of c.walls) {
      if (c.modes[w.id] !== "removable" || w.axis !== along) continue
      if (near(w.from, face) || near(w.to, face)) {
        add(`removableRaised:${w.id}`, ["wallModes", "tall"], `Uma divisória removível não pode terminar na parede alta ${WALL_SIDE_LABELS[r.side]}.`, { walls: [w.id], sides: [r.side] })
      }
    }
  }
  return out
}

export function tallNotes(o: TallOptions, c: TallContext, plan: TallPlan): BinCheck[] {
  if (!plan.active) return []
  const out: BinCheck[] = [
    {
      rule: "bin.tall",
      instance: "stack",
      fields: ["tall"],
      severity: "info",
      text: "Nada empilha sobre esta caixa e ela não recebe tampa: as divisórias altas passam da borda.",
    },
  ]
  const free = o.top - plan.pivot
  if (free / c.thickness > TALL_STIFF_RATIO + 1e-9) {
    out.push({
      rule: "bin.tall",
      instance: "stiffness",
      fields: ["dividerThickness", "tall"],
      severity: "warning",
      text: `Placas de ${fmt(c.thickness)} subindo ${fmt(free)} acima da borda dobram com facilidade (3 mm aguentam 50 mm).`,
      measured: [
        { key: "free", value: free },
        { key: "thickness", value: c.thickness },
      ],
    })
  }
  return out
}

type Pt = [number, number]

/** Rounds the convex corner `pts[i]` of a CCW polygon; returns the arc points. */
function fillet(pts: readonly Pt[], i: number, r: number, res: Resolution): Pt[] {
  const p = pts[i]
  const a = pts[(i + pts.length - 1) % pts.length]
  const b = pts[(i + 1) % pts.length]
  const da: Pt = [p[0] - a[0], p[1] - a[1]]
  const db: Pt = [b[0] - p[0], b[1] - p[1]]
  const la = Math.hypot(...da)
  const lb = Math.hypot(...db)
  const ia: Pt = [da[0] / la, da[1] / la]
  const ib: Pt = [db[0] / lb, db[1] / lb]
  const turn = Math.atan2(ia[0] * ib[1] - ia[1] * ib[0], ia[0] * ib[0] + ia[1] * ib[1])
  if (!(r > 0) || !(turn > 1e-9)) return [p]
  const k = r * Math.tan(turn / 2)
  const t1: Pt = [p[0] - ia[0] * k, p[1] - ia[1] * k]
  // Left normal of the incoming edge points inside a CCW polygon.
  const centre: Pt = [t1[0] - ia[1] * r, t1[1] + ia[0] * r]
  const start = Math.atan2(t1[1] - centre[1], t1[0] - centre[0])
  const n = arcSteps((turn * 180) / Math.PI, r, res)
  const out: Pt[] = []
  for (let s = 0; s <= n; s++) {
    const ang = start + (turn * s) / n
    out.push([centre[0] + r * Math.cos(ang), centre[1] + r * Math.sin(ang)])
  }
  return out
}

/** Plane of the blade: u ∈ [0, length], z from `bottom` to the top, CCW. */
export function topProfile(o: TallOptions, length: number, ends: readonly [TallEnd, TallEnd], bottom: number, res: Resolution): Pt[] {
  const ramp = hasRamp(o)
  const zEnd = o.top - rampHeight(o)
  const pts: Pt[] = [
    [0, bottom],
    [length, bottom],
  ]
  const rounded: number[] = []
  const corner = (pt: Pt) => {
    rounded.push(pts.length)
    pts.push(pt)
  }
  if (ends[1] === "free" && ramp) {
    corner([length, zEnd])
    corner([length - o.topInset, o.top])
  } else corner([length, o.top])
  if (ends[0] === "free" && ramp) {
    corner([o.topInset, o.top])
    corner([0, zEnd])
  } else corner([0, o.top])
  const out: Pt[] = []
  pts.forEach((_, i) => out.push(...(rounded.includes(i) ? fillet(pts, i, o.topRadius, res) : [pts[i]])))
  return out
}

/** (n, z) section of a blade centred on n = 0: vertical up to the pivot, then leaning with the same normal thickness. */
function leanSection(h: number, tiltDeg: number, pivot: number, bottom: number, top: number): Pt[] {
  const a = rad(tiltDeg)
  const k = h * Math.tan(a / 2)
  const above = top - pivot
  return [
    [-h, bottom],
    [h, bottom],
    [h, pivot - k],
    [h / Math.cos(a) + above * Math.tan(a), top],
    [-h / Math.cos(a) + above * Math.tan(a), top],
    [-h, pivot + k],
  ]
}

/** (q, z) section of a raised side, q inset from the outer face; a 45° support from inside the wall carries it. */
export function raisedSection(c: Pick<TallContext, "wall" | "thickness" | "body" | "supportEdge">, top: number): Pt[] {
  const t = c.wall
  const qo = t / 2
  const qi = raisedInner(c)
  const zt = top + 1
  const floor = FOOT_HEIGHT + 0.5
  if (qi <= (3 * t) / 4 + 1e-6) {
    return [
      [qo, c.body - 1],
      [qi, c.body - 1],
      [qi, zt],
      [qo, zt],
    ]
  }
  // Parallel to the lip's own support chamfer only when offset by real material, never on it.
  const lift = c.supportEdge !== null && Math.abs(qi - c.supportEdge) < 0.05 ? 0.1 : 0
  const zs = c.body - lift
  const zc = zs - (qi - t)
  const start = zc - t / 4
  if (start - 1 >= floor) {
    return [
      [qo, start - 1],
      [(3 * t) / 4, start - 1],
      [(3 * t) / 4, start],
      [qi, zs],
      [qi, zt],
      [qo, zt],
    ]
  }
  // A low cup: clip above the foot so the section stays inside the body.
  const qAt = Math.min(qi, Math.max((3 * t) / 4, t + (floor - zc)))
  return qAt >= qi - 1e-9
    ? [
        [qo, floor],
        [qi, floor],
        [qi, zt],
        [qo, zt],
      ]
    : [
        [qo, floor],
        [qAt, floor],
        [qi, zs],
        [qi, zt],
        [qo, zt],
      ]
}

export function raisedBottom(c: Pick<TallContext, "wall" | "thickness" | "body" | "supportEdge">, top: number): number {
  return Math.min(...raisedSection(c, top).map((pt) => pt[1]))
}

// Local frame: x = u along the blade, y = n (or q) across it, z up.
const SECTION_TO_LOCAL: Mat4 = [0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0, 1]

function extrudeSection(wasm: ManifoldToplevel, pts: Pt[], length: number, s: Scope): Manifold {
  const cs = s.own(new wasm.CrossSection([pts], "Positive"))
  return s.own(s.own(cs.extrude(length)).transform(SECTION_TO_LOCAL))
}

function extrudeProfile(wasm: ManifoldToplevel, pts: Pt[], n0: number, n1: number, s: Scope): Manifold {
  const cs = s.own(new wasm.CrossSection([pts], "Positive"))
  // rotate x +90: (u, z, e) → (u, −e, z), so e ∈ [0, n1 − n0] lands on y ∈ [n0, n1].
  return s.own(s.own(s.own(cs.extrude(n1 - n0)).rotate([90, 0, 0])).translate([0, n1, 0]))
}

/** Swaps x and y: a template built along x serves walls normal to X. */
const SWAP: [number, number, number] = [1, -1, 0]

/** Owned by `s`. */
export function tallSolids(wasm: ManifoldToplevel, plan: TallPlan, c: TallContext, res: Resolution, s: Scope): Manifold[] {
  if (!plan.active) return []
  const o = plan.options
  const h = c.thickness / 2 - TALL_JOIN
  const tilted = Math.abs(o.tilt) > 1e-9
  const lean = (o.top - plan.pivot) * Math.tan(rad(o.tilt))
  const templates = new Map<string, Manifold>()
  const out: Manifold[] = []
  for (const b of plan.blades) {
    const length = b.u1 - b.u0
    const key = `${b.axis}|${length}|${b.ends.join(",")}`
    let tpl = templates.get(key)
    if (!tpl) {
      const profile = topProfile(o, length, b.ends, plan.bladeBottom, res)
      let blade: Manifold
      if (!tilted) blade = extrudeProfile(wasm, profile, -h, h, s)
      else {
        const reach = h / Math.cos(rad(o.tilt)) + Math.abs(lean) + 1
        const across = extrudeProfile(wasm, profile, -reach, reach, s)
        const section = extrudeSection(wasm, leanSection(h, o.tilt, plan.pivot, plan.bladeBottom - 1, o.top + 1), length + 2, s)
        blade = s.own(across.intersect(s.own(section.translate([-1, 0, 0]))))
      }
      tpl = b.axis === "y" ? blade : s.own(blade.mirror(SWAP))
      templates.set(key, tpl)
    }
    out.push(s.own(b.axis === "y" ? tpl.translate([b.u0, b.pos, 0]) : tpl.translate([b.pos, b.u0, 0])))
  }
  const raisedTemplates = new Map<number, Manifold>()
  for (const r of plan.raised) {
    const length = r.u1 - r.u0
    let tpl = raisedTemplates.get(length)
    if (!tpl) {
      const section = raisedSection(c, o.top)
      const q0 = Math.min(...section.map((p) => p[0])) - 1
      const q1 = Math.max(...section.map((p) => p[0])) + 1
      const zb = Math.min(...section.map((p) => p[1])) - 1
      const profile = extrudeProfile(wasm, topProfile(o, length, ["free", "free"], zb, res), q0, q1, s)
      tpl = s.own(profile.intersect(extrudeSection(wasm, section, length, s)))
      raisedTemplates.set(length, tpl)
    }
    const W = c.outer.x / 2
    const D = c.outer.y / 2
    let placed: Manifold
    if (r.side === "front") placed = tpl.translate([r.u0, -D, 0])
    else if (r.side === "back") placed = s.own(tpl.mirror([0, 1, 0])).translate([r.u0, D, 0])
    else if (r.side === "left") placed = s.own(tpl.mirror(SWAP)).translate([-W, r.u0, 0])
    else placed = s.own(s.own(tpl.mirror(SWAP)).mirror([1, 0, 0])).translate([W, r.u0, 0])
    out.push(s.own(placed))
  }
  return out
}
