/**
 * All four magnet sites of a cell are the same up to a rotation of the cell, so the site at (+13, +13) stands for
 * all. The analytic circle encloses the builder's polygon, so a clearance measured here is a lower bound of the built one.
 */
import type { CrossSection, Manifold, ManifoldToplevel } from "manifold-3d"

import { formatCount, formatMm } from "@/shared/format"
import { IntegrityError } from "@/shared/geometry/mesh"
import {
  receiverSections,
  baseplateEnvelope,
  baseplateMountHoles,
  cellCentre,
  gridOrigin,
  gridSize,
  occupiedMask,
  solidCellKeys,
  type BaseplateBuild,
  type BaseplateParams,
} from "./baseplate"
import { EXPORT_RESOLUTION, PREVIEW_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import { LIGHT_OPENING_HALF } from "./light"
import { ribPoints } from "./magnets"
import { cellKey } from "./obstacles"
import { cellIndex, cellOf } from "./outline"
import { HOLE_OFFSET, MAGNET_HOLE_DIAMETER, PITCH, SCREW_HOLE_DIAMETER } from "./spec"

/** Spec: Ø6.5; a ribbed hole's ribs only reach inwards. */
const R = MAGNET_HOLE_DIAMETER / 2

/** mm, numeric handling, not a printing tolerance: the default Weighted plate keeps 0.0027 between pocket corner and magnet circle. */
export const MIN_SEPARATION = 0.001

/** mm, numeric handling (the oracle samples the skin halfway): a thinner skin is an opening. */
export const MIN_SKIN = 0.01

/** Two perimeters of a 0.4 nozzle. */
export const THIN_WALL = 0.9

/** Decimal inputs: 2 − 1.1 < 0.9. */
const NUM = 1e-9

function holeRadius(p: Pick<BaseplateParams, "weightedFloor" | "magnetChamfer">, z: number): number {
  const c = p.magnetChamfer > 0 ? p.magnetChamfer : 0
  const zc = p.weightedFloor - c
  return z <= zc ? R : R + (z - zc)
}

interface BottomCut {
  kind: "pocket" | "slot"
  /** Plan distance from the magnet axis to the cut's footprint (0 when the axis is inside it). */
  d: number
  top: number
  under: boolean
  gap: number
}

type Sdf = (x: number, y: number) => number

function cutShapes(p: BaseplateParams): { kind: "pocket" | "slot"; top: number; sdf: Sdf; parts: { kind: "rect" | "disc"; c: [number, number]; corners?: [number, number][] }[] }[] {
  const h = p.weightPocketSize / 2
  const rectSdf = (x: number, y: number, x0: number, x1: number, y0: number, y1: number) => {
    const dx = Math.max(x0 - x, 0, x - x1)
    const dy = Math.max(y0 - y, 0, y - y1)
    if (dx > 0 || dy > 0) return Math.hypot(dx, dy)
    return -Math.min(x - x0, x1 - x, y - y0, y1 - y)
  }
  const w = p.weightSlotWidth / 2
  const y0 = p.weightSlotOffset - p.weightSlotLength / 2
  const y1 = p.weightSlotOffset + p.weightSlotLength / 2
  const pocket = {
    kind: "pocket" as const,
    top: p.weightPocketDepth,
    sdf: (x: number, y: number) => rectSdf(x, y, -h, h, -h, h),
    parts: [{ kind: "rect" as const, c: [0, 0] as [number, number], corners: [[-h, -h], [h, -h], [h, h], [-h, h]] as [number, number][] }],
  }
  const slots = [0, 1, 2, 3].map((k) => {
    const c = Math.cos((k * Math.PI) / 2)
    const sn = Math.sin((k * Math.PI) / 2)
    const back = (x: number, y: number): [number, number] => [c * x + sn * y, -sn * x + c * y]
    const fwd = (x: number, y: number): [number, number] => [c * x - sn * y, sn * x + c * y]
    return {
      kind: "slot" as const,
      top: p.weightSlotDepth,
      sdf: (x: number, y: number) => {
        const [u, v] = back(x, y)
        return Math.min(rectSdf(u, v, -w, w, y0, y1), Math.hypot(u, v - y1) - w)
      },
      parts: [
        { kind: "rect" as const, c: fwd(0, (y0 + y1) / 2), corners: [fwd(-w, y0), fwd(w, y0), fwd(w, y1), fwd(-w, y1)] },
        { kind: "disc" as const, c: fwd(0, y1) },
      ],
    }
  })
  return [pocket, ...slots]
}

/** A multiple of 4, as the plate builder counts them: vertices on the axes. */
const segmentsOf = (res: { arcStepDeg: number }) => 4 * Math.ceil(360 / res.arcStepDeg / 4)

/** Ribs reach inwards, so near a rib tip a cut can come closer than the Ø6.5 circle allows. */
function seatOutlines(p: BaseplateParams): [number, number][][] | null {
  if (p.magnetStyle !== "ribs") return null
  return [PREVIEW_RESOLUTION, EXPORT_RESOLUTION].map((res) => ribPoints(MAGNET_HOLE_DIAMETER, p.magnetRibDiameter, p.magnetRibCount, segmentsOf(res)))
}

function polygonToCut(poly: readonly [number, number][], cut: ReturnType<typeof cutShapes>[number]): number {
  let best = Infinity
  const n = poly.length
  for (let i = 0; i < n; i++) {
    const [ax, ay] = poly[i]
    const [bx, by] = poly[(i + 1) % n]
    const ex = bx - ax
    const ey = by - ay
    const len2 = ex * ex + ey * ey || 1
    const at = (t: number) => cut.sdf(ax + ex * t, ay + ey * t)
    best = Math.min(best, at(0))
    for (const part of cut.parts) {
      for (const [qx, qy] of [part.c, ...(part.corners ?? [])]) {
        const t = Math.min(1, Math.max(0, ((qx - ax) * ex + (qy - ay) * ey) / len2))
        best = Math.min(best, at(t))
      }
    }
  }
  return best
}

function bottomCuts(p: BaseplateParams, sx = 1, sy = 1): BottomCut[] {
  const x = sx * HOLE_OFFSET
  const y = sy * HOLE_OFFSET
  const outlines = seatOutlines(p)
  return cutShapes(p).map((cut) => {
    const d = Math.max(0, cut.sdf(x, y))
    if (!outlines || d - R >= THIN_WALL) return { kind: cut.kind, d, top: cut.top, under: d < R, gap: Math.max(0, d - R) }
    let least = Infinity
    for (const o of outlines) least = Math.min(least, polygonToCut(o.map(([u, v]) => [u + x, v + y] as [number, number]), cut))
    const under = least < -NUM || cut.sdf(x, y) < 0
    return { kind: cut.kind, d, top: cut.top, under, gap: under ? 0 : Math.max(0, least) }
  })
}

/** Both terms are convex in z on each segment, so the minimum is at a segment end, a kink or the stationary point. */
export function cutDistance(p: Pick<BaseplateParams, "weightedFloor" | "magnetChamfer" | "magnetDepth">, d: number, top: number, gapBelow = d - R): number {
  const F = p.weightedFloor
  const zb = F - p.magnetDepth
  const c = p.magnetChamfer > 0 ? p.magnetChamfer : 0
  const zc = F - c
  const gap = (z: number) => (z < zc ? gapBelow : d - holeRadius(p, z))
  const f = (z: number) => Math.hypot(Math.max(0, gap(z)), Math.max(0, z - top))
  const clamp = (z: number, a: number, b: number) => Math.min(b, Math.max(a, z))
  const zs = [zb, clamp(zc - 1e-12, zb, F), zc, F, clamp(top, zb, zc), clamp(top, zc, F)]
  if (c > 0) {
    // Stationary at t = (a − zc + top)/2, with t = z − zc.
    const a = d - R
    zs.push(clamp(zc + (a - zc + top) / 2, zc, F), clamp(zc + a, zc, F))
  }
  return Math.min(...zs.map(f))
}

export interface SeatIssue {
  cut: "pocket" | "slot"
  where: "under" | "side"
  /** mm; ≤ 0 when it opens. */
  thickness: number
  /** True: the cavities communicate (an error); false: a thin wall or skin (a warning). */
  opens: boolean
}

/** Checks all four sites: a ribbed seat is the same at each site while the cuts turn around the cell. */
export function seatIssue(p: BaseplateParams): SeatIssue | null {
  const zb = p.weightedFloor - p.magnetDepth
  const issues: SeatIssue[] = []
  const sites = p.magnetStyle === "ribs" ? [[1, 1], [-1, 1], [-1, -1], [1, -1]] : [[1, 1]]
  for (const [sx, sy] of sites) {
    for (const cut of bottomCuts(p, sx, sy)) {
      if (cut.under) {
        const skin = zb - cut.top
        if (skin < THIN_WALL - NUM) issues.push({ cut: cut.kind, where: "under", thickness: skin, opens: skin < MIN_SKIN - NUM })
        continue
      }
      const wall = cutDistance(p, cut.d, cut.top, cut.gap)
      if (wall < MIN_SEPARATION - NUM) issues.push({ cut: cut.kind, where: "side", thickness: wall, opens: true })
      else if (wall < THIN_WALL - NUM && cut.top > zb + NUM) issues.push({ cut: cut.kind, where: "side", thickness: wall, opens: false })
    }
  }
  issues.sort((a, b) => Number(b.opens) - Number(a.opens) || a.thickness - b.thickness)
  return issues[0] ?? null
}

export function pocketCells(p: BaseplateBuild): number[] {
  if (p.style !== "weighted" || p.lightweight) return []
  const on = occupiedMask(p)
  const solid = p.mountStyle !== "none" && p.mountCells !== "none" ? solidCellKeys(baseplateMountHoles(p)) : new Set<string>()
  const out: number[] = []
  on.forEach((v, i) => {
    if (v && !solid.has(cellKey(cellCentre(p, i)))) out.push(i)
  })
  return out
}

/** Exclusive: the receiver opening's edge is 21 − 2.85 − 13 = 5.15 from the hole axis (spec), so r + c < 5.15. */
export const CHAMFER_RECEIVER_LIMIT = LIGHT_OPENING_HALF - HOLE_OFFSET - R

export interface ChamferIssue {
  kind: "side" | "receiver" | "thin"
  cells: number[]
  limit: number
  wall?: number
}

function padding(p: BaseplateParams): [number, number, number, number] {
  const env = baseplateEnvelope(p)
  const o = gridOrigin(p)
  return [o.x + env.x / 2, env.x / 2 - (o.x + gridSize(p.cellsX)), o.y + env.y / 2, env.y / 2 - (o.y + gridSize(p.cellsY))]
}

/** The side comes first (it opens the plate), then the receiver, then a thin wall to the lightweight cut. */
export function chamferIssue(p: BaseplateParams): ChamferIssue | null {
  const c = p.magnetChamfer
  if (!(c > 0)) return null
  const [px0, px1, py0, py1] = padding(p)
  const on = occupiedMask(p)
  const isOn = (ix: number, iy: number) => ix >= 0 && iy >= 0 && ix < p.cellsX && iy < p.cellsY && on[cellIndex(p, ix, iy)]
  const light = p.lightweight
  const side: { cell: number; room: number }[] = []
  on.forEach((v, i) => {
    if (!v) return
    const [ix, iy] = cellOf(p, i)
    let room = Infinity
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        const axis = (n: boolean, outside: boolean, pad: number) => (n ? PITCH / 2 - HOLE_OFFSET : PITCH / 2 - HOLE_OFFSET + (outside ? (light ? Math.min(pad, p.lightWall) : pad) : 0))
        const x = axis(isOn(ix + sx, iy), ix + sx < 0 || ix + sx >= p.cellsX, sx < 0 ? px0 : px1)
        const y = axis(isOn(ix, iy + sy), iy + sy < 0 || iy + sy >= p.cellsY, sy < 0 ? py0 : py1)
        room = Math.min(room, x, y)
      }
    }
    if (light) room = Math.min(room, R + p.lightWall)
    side.push({ cell: i, room })
  })
  const limitOf = (room: number) => room - R
  const broken = side.filter((s) => R + c > s.room - MIN_SEPARATION + NUM)
  const receiverLimit = CHAMFER_RECEIVER_LIMIT
  const sideLimit = Math.min(...side.map((s) => limitOf(s.room)))
  const limit = Math.min(receiverLimit, sideLimit)
  if (broken.length) return { kind: "side", cells: broken.map((s) => s.cell), limit }
  if (c > receiverLimit - MIN_SEPARATION + NUM) return { kind: "receiver", cells: side.map((s) => s.cell), limit }
  const thin = side.filter((s) => s.room - R - c < THIN_WALL - NUM)
  if (thin.length) return { kind: "thin", cells: thin.map((s) => s.cell), limit, wall: Math.min(...thin.map((s) => s.room - R - c)) }
  return null
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many)

export function seatText(issue: SeatIssue, n: number): string {
  const count = `${formatCount(n)} ${plural(n, "furo", "furos")} de ímã`
  if (issue.opens) {
    const cut = issue.cut === "slot" ? "As fendas do bolso do peso abrem" : "O bolso do peso abre"
    return `${cut} ${issue.where === "under" ? "o fundo" : "a parede"} de ${count}.`
  }
  const what = issue.where === "under" ? "O fundo" : "A parede"
  const cut = issue.cut === "slot" ? "as fendas do bolso do peso" : "o bolso do peso"
  return `${what} de ${count} sobre ${cut} mede ${formatMm(Math.max(0, issue.thickness), 3)}, abaixo de 2 perímetros com bico de 0,4 mm.`
}

export function chamferText(issue: ChamferIssue, p: Pick<BaseplateParams, "cellsX" | "magnetChamfer">): string {
  if (issue.kind === "side") {
    const [x, y] = cellOf(p, issue.cells[0])
    const n = issue.cells.length
    const more = n > 1 ? ` e em mais ${formatCount(n - 1)} ${plural(n - 1, "célula", "células")}` : ""
    return `O chanfro do ímã atravessa a lateral da base na célula [${x + 1}, ${y + 1}]${more}.`
  }
  if (issue.kind === "receiver") return `O chanfro do ímã (${formatMm(p.magnetChamfer)}) passa da abertura do receptor e corta a base da parede do encaixe: precisa ser menor que ${formatMm(issue.limit)}.`
  return `Entre o chanfro do ímã e o vão da base leve sobra ${formatMm(issue.wall ?? 0, 3)}, abaixo de 2 perímetros com bico de 0,4 mm.`
}

export function weightedSeatErrors(p: BaseplateBuild): string[] {
  if (p.style !== "weighted" || !p.magnetHoles) return []
  const out: string[] = []
  const seat = p.lightweight ? null : seatIssue(p)
  if (seat?.opens) {
    const n = 4 * pocketCells(p).length
    if (n) out.push(seatText(seat, n))
  }
  const chamfer = chamferIssue(p)
  if (chamfer && chamfer.kind !== "thin") out.push(chamferText(chamfer, p))
  return out
}

const PROBE = MIN_SKIN / 2
const PLANE = 1e-6
const SLACK = 1e-3

type Polygon = readonly (readonly [number, number])[]

function area(pl: Polygon): number {
  let a = 0
  for (let i = 0; i < pl.length; i++) {
    const [x0, y0] = pl[i]
    const [x1, y1] = pl[(i + 1) % pl.length]
    a += x0 * y1 - x1 * y0
  }
  return a / 2
}

function contains(pl: Polygon, x: number, y: number): boolean {
  let inside = false
  for (let i = 0, j = pl.length - 1; i < pl.length; j = i++) {
    const [xi, yi] = pl[i]
    const [xj, yj] = pl[j]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

interface Section {
  contours: { pl: Polygon; area: number; box: [number, number, number, number] }[]
}

function section(solid: Manifold, z: number): Section {
  const cs: CrossSection = solid.slice(z)
  try {
    const contours = cs.toPolygons().map((raw) => {
      const pl = raw.map((v) => [v[0], v[1]] as const)
      let x0 = Infinity
      let x1 = -Infinity
      let y0 = Infinity
      let y1 = -Infinity
      for (const [x, y] of pl) {
        x0 = Math.min(x0, x)
        x1 = Math.max(x1, x)
        y0 = Math.min(y0, y)
        y1 = Math.max(y1, y)
      }
      return { pl, area: area(pl), box: [x0, x1, y0, y1] as [number, number, number, number] }
    })
    return { contours }
  } finally {
    cs.delete()
  }
}

const inBox = (b: [number, number, number, number], x: number, y: number) => x >= b[0] && x <= b[1] && y >= b[2] && y <= b[3]

function material(s: Section, x: number, y: number): boolean {
  let inside = false
  for (const c of s.contours) if (inBox(c.box, x, y) && contains(c.pl, x, y)) inside = !inside
  return inside
}

function enclosing(s: Section, x: number, y: number): Section["contours"][number] | null {
  let best: Section["contours"][number] | null = null
  for (const c of s.contours) {
    if (!inBox(c.box, x, y) || !contains(c.pl, x, y)) continue
    if (!best || Math.abs(c.area) < Math.abs(best.area)) best = c
  }
  return best
}

/**
 * Float32, as the file writes it. Read from getMesh, not warpBatch, which rebuilds the solid (30 ms against 2.5 ms on
 * 42 000 vertices).
 */
function heightsBetween(m: Manifold, lo: number, hi: number): number[] {
  const mesh = m.getMesh()
  const v = mesh.vertProperties
  const k = mesh.numProp
  const zs: number[] = []
  for (let i = 2; i < v.length; i += k) if (v[i] >= lo && v[i] <= hi) zs.push(v[i])
  zs.sort((a, b) => a - b)
  const out: number[] = []
  for (const z of zs) if (!out.length || z !== out[out.length - 1]) out.push(z)
  return out
}

const AREA_EPS = 1e-6

function receiverAt(p: BaseplateParams, z: number): { width: number; depth: number; radius: number } {
  const secs = receiverSections(p.profileStart, p.weightedFloor)
  if (z <= secs[0].z) return secs[0]
  for (let k = 0; k + 1 < secs.length; k++) {
    const a = secs[k]
    const b = secs[k + 1]
    if (z <= b.z) {
      const t = b.z > a.z ? (z - a.z) / (b.z - a.z) : 1
      const lerp = (u: number, v: number) => u + (v - u) * t
      return { width: lerp(a.width, b.width), depth: lerp(a.depth, b.depth), radius: lerp(a.radius, b.radius) }
    }
  }
  return secs[secs.length - 1]
}

const asRegions = (polys: readonly Polygon[]) => polys.map((pl) => (area(pl) < 0 ? [...pl].reverse() : [...pl]) as [number, number][])

/**
 * Independent of the analytic rules: it reads only the built solid and the nominal cutter and receiver profiles.
 * The screw pilot is the one communication the design allows under a seat.
 */
export function checkWeightedSeats(wasm: ManifoldToplevel, solid: Manifold, p: BaseplateParams, cells: readonly number[]): void {
  if (p.style !== "weighted" || !p.magnetHoles) return
  const F = p.weightedFloor
  const zb = F - p.magnetDepth
  const inner = p.screwHoles ? SCREW_HOLE_DIAMETER / 2 : 0
  const on = occupiedMask(p)
  const sites: { cell: number; x: number; y: number; cx: number; cy: number }[] = []
  for (const i of cells) {
    if (!on[i]) continue
    const [cx, cy] = cellCentre(p, i)
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) sites.push({ cell: i, x: cx + sx * HOLE_OFFSET, y: cy + sy * HOLE_OFFSET, cx, cy })
  }
  if (!sites.length) return
  const fail = (what: string, cell: number, z: number): never => {
    const [ix, iy] = cellOf(p, cell)
    throw new IntegrityError("baseplate.weighted.seat", `${what} na célula ${ix + 1}, ${iy + 1} (a ${formatMm(z, 3)} do fundo)`, `cell=${ix},${iy};z=${+z.toFixed(4)}`)
  }
  const owned: CrossSection[] = []
  const own = <T extends CrossSection>(c: T): T => (owned.push(c), c)
  const nearest = (cs: CrossSection, pick: (x: number, y: number) => number) => {
    const [first] = cs.toPolygons()
    const [x, y] = first?.[0] ?? [0, 0]
    return pick(x, y)
  }
  try {
    const levels: number[] = []
    for (const z of heightsBetween(solid, zb - 50, F + 1)) if (!levels.length || z - levels[levels.length - 1] > PLANE) levels.push(z)
    const below = levels.filter((z) => z < zb - PLANE)
    const at = levels.findIndex((z) => Math.abs(z - zb) <= PLANE)
    const inside = levels.filter((z) => z > zb + PLANE && z < F - PLANE)
    const bounds = [at >= 0 ? levels[at] : zb, ...inside, F]
    let seats: Polygon[] = []
    for (let k = 0; k + 1 < bounds.length; k++) {
      const z = (bounds[k] + bounds[k + 1]) / 2
      const s = section(solid, z)
      const r = holeRadius(p, z) + SLACK
      const holes: Polygon[] = []
      for (const site of sites) {
        const hole = enclosing(s, site.x, site.y)
        if (material(s, site.x, site.y) || !hole || hole.pl.some(([x, y]) => Math.hypot(x - site.x, y - site.y) > r)) {
          fail("o furo do ímã se abriu para outro corte ou para a lateral", site.cell, z)
        }
        holes.push(hole!.pl)
      }
      if (k === 0) {
      // When the chamfer begins within PLANE of zb, interval 0 is slanted and its midpoint is wider than the seat bottom.
        if (holeRadius(p, bounds[1]) > holeRadius(p, bounds[0]) + 1e-9) {
          const zSeat = bounds[0] + Math.min(1e-4, (bounds[1] - bounds[0]) / 2)
          const ss = section(solid, zSeat)
          const rs = holeRadius(p, zSeat) + SLACK
          seats = sites.map((site) => {
            const hole = enclosing(ss, site.x, site.y)
            if (material(ss, site.x, site.y) || !hole || hole.pl.some(([x, y]) => Math.hypot(x - site.x, y - site.y) > rs)) {
              fail("o furo do ímã se abriu para outro corte ou para a lateral", site.cell, zSeat)
            }
            return hole!.pl
          })
        } else {
          seats = holes
        }
      }
    }
    {
      const z = below.length ? (below[below.length - 1] + zb) / 2 : zb - PROBE
      const seat = own(new wasm.CrossSection(asRegions(seats), "Positive"))
      const under = own(solid.slice(z))
      let leak = own(seat.subtract(under))
      if (inner > 0) {
      // Circumscribed: the pilot polygon has its vertices on the Ø3 circle.
        const n = 128
        const pilots = own(wasm.CrossSection.union(sites.map((site) => own(own(wasm.CrossSection.circle((inner + SLACK) / Math.cos(Math.PI / n), n)).translate([site.x, site.y])))))
        leak = own(leak.subtract(pilots))
      }
      if (leak.area() > AREA_EPS) {
        const cell = nearest(leak, (x, y) => sites.reduce((b, s) => (Math.hypot(s.x - x, s.y - y) < Math.hypot(b.x - x, b.y - y) ? s : b)).cell)
        fail("o furo do ímã ficou sem fundo", cell, z)
      }
    }
    {
      const above = levels.filter((z) => z > F + PLANE && z < F + 1 - PLANE)
      const rb = [F, ...above, F + 1]
      const cellsSeen = [...new Map(sites.map((s) => [s.cell, s])).values()]
      for (let k = 0; k + 1 < rb.length; k++) {
        const z = (rb[k] + rb[k + 1]) / 2
        const s = section(solid, z)
        const rec = receiverAt(p, z)
        const openings: Polygon[] = []
        for (const site of cellsSeen) {
          const hole = enclosing(s, site.cx, site.cy)
          if (!hole || material(s, site.cx, site.cy)) fail("o chanfro do ímã cortou a base da parede do receptor", site.cell, z)
          openings.push(hole!.pl)
        }
        const core = own(wasm.CrossSection.square([Math.max(1e-6, rec.width - 2 * rec.radius), Math.max(1e-6, rec.depth - 2 * rec.radius)], true))
        const one = own(core.offset(rec.radius + RECEIVER_SLACK, "Round", 2, 256))
        const nominal = own(wasm.CrossSection.union(cellsSeen.map((site) => own(one.translate([site.cx, site.cy])))))
        const leak = own(own(new wasm.CrossSection(asRegions(openings), "Positive")).subtract(nominal))
        if (leak.area() > AREA_EPS) {
          const cell = nearest(leak, (x, y) => cellsSeen.reduce((b, c) => (Math.hypot(c.cx - x, c.cy - y) < Math.hypot(b.cx - x, b.cy - y) ? c : b)).cell)
          fail("o chanfro do ímã cortou a base da parede do receptor", cell, z)
        }
      }
    }
  } finally {
    for (const c of owned) c.delete()
  }
}

/** mm: corner chords at 10° steps sag 0.0044 on R1.15. */
const RECEIVER_SLACK = 0.01
