import type { CrossSection, Manifold, ManifoldToplevel } from "manifold-3d"

import { formatMm } from "@/shared/format"
import type { Scope } from "@/shared/geometry/scope"
import type { Resolution } from "@/shared/geometry/shapes"
import { other, span, walls, type Axis, type Layout, type LayoutContext, type Rect, type Wall } from "./layout"

// The 0.95 outer wall is too thin to groove, so the rails are the support wall's
// material left between slots, only where a plate needs it. Plates drop in from above, so they stay inside the
// narrowest opening on the way. T-junction rails sit on one face of the crossing plate so it prints flat.

/** Absent: fixed. */
export type WallModes = Record<string, "removable" | "tall">

export interface RemovableOptions {
  /** Narrowest opening on the way in from above, centred on the origin: half sizes and corner radius. */
  opening: { hx: number; hy: number; r: number }
  /** Rails reach half of it into the wall. */
  wallThickness: number
  /** Total, half on each face. */
  widthClearance: number
  /** Total, half at each end. */
  lengthClearance: number
  railDepth: number
  nubInterference?: number
  /** At the rails' height: the outer wall is flat only between the corners. */
  cavityRadius: number
  railFilletRadius: number
  /** Build the largest radius that fits instead of the asked one (multiple modes); off, validation refuses it (custom). */
  railFilletClamp?: boolean
  obstacles?: readonly Rect[]
  /** No end facet overshoots into these behind a face (overshootClear). */
  wallCuts?: readonly Rect[]
  /** The same checks then pass at the radius chosen, so a layout valid without fillets stays valid. */
  filletClear?: (f: RailFillet, plates: readonly Plate[]) => boolean
}

export interface PlateEnd {
  kind: "outer" | "fixed" | "tee"
  face: number
  supportId?: string
  /** Travel towards the face: half the length clearance (a stop fills the rest); at a T the real stand-off. */
  gap: number
  /** Rail depth plus the worst travel apart, so at least the rail depth stays engaged wherever the plate slides. */
  reach: number
}

export interface Plate {
  /** 1-based, in layout order of the plate's first wall. */
  index: number
  wallIds: string[]
  /** Split axis: the plate is perpendicular to it, its thickness runs along it. */
  axis: Axis
  pos: number
  start: number
  end: number
  ends: [PlateEnd, PlateEnd]
  lowNotches: number[]
  highNotches: number[]
  teeRails: Rect[]
  /** +1 or −1 along `axis` (0: none); it goes up when the plate lies flat. */
  railSide: 1 | -1 | 0
}

export interface RailFillet {
  plate: number
  owner: number | null
  supportId?: string
  axis: Axis
  across: number
  along: number
  out: 1 | -1
  into: 1 | -1
  /** Overlap behind the support face and into the rail, for the union. */
  behind: number
  inside: number
  /** With `railFilletClamp`, the largest that fits. */
  radius: number
  /** Less than `radius`: validation refuses. */
  fit: number
  /** On a crossing plate, so its keep-out covers the fillet wherever the plate sits. */
  travel?: { across: number; along: number }
  length: number
  overshoot?: boolean
}

export function filletFootprint(f: RailFillet): Rect {
  const a: [number, number] = f.out > 0 ? [f.across, f.across + f.radius] : [f.across - f.radius, f.across]
  const b: [number, number] = f.into > 0 ? [f.along, f.along + f.radius] : [f.along - f.radius, f.along]
  return rectFor(f.axis, a, b)
}

export interface Channel {
  plate: number
  owner: number | null
  end: 0 | 1
  axis: Axis
  pos: number
  along: [number, number]
}

export interface RemovablePlan {
  plates: Plate[]
  rails: Rect[]
  channels: Channel[]
  fillets: RailFillet[]
  /** The channel filled where the lip keeps the plate end further off, so it can't slide under the lip. */
  stops: Rect[]
  keepOut: Rect[]
  teeKeepOut: { plate: number; rect: Rect }[]
  /** With a lite floor these become solid pads where the floor is hollow. */
  pads: Rect[]
  errors: string[]
  /** Same order as the texts, one per text. */
  issues: PlateIssue[]
}

export interface PlateIssue {
  plate: number
  walls: string[]
  kind: "end" | "parallel" | "short" | "teeOrphan" | "teeSides" | "teeEnd" | "teeTravel" | "rails" | "teeLip"
  text: string
  measured?: { key: string; value: number }[]
}

const near = (a: number, b: number) => Math.abs(a - b) < 1e-6
const fmt = (v: number) => formatMm(v)

function rectFor(axis: Axis, across: [number, number], along: [number, number]): Rect {
  return axis === "x"
    ? { x0: across[0], x1: across[1], y0: along[0], y1: along[1] }
    : { x0: along[0], x1: along[1], y0: across[0], y1: across[1] }
}

const overlaps = (a: Rect, b: Rect) => a.x0 < b.x1 - 1e-9 && b.x0 < a.x1 - 1e-9 && a.y0 < b.y1 - 1e-9 && b.y0 < a.y1 - 1e-9

function sweepPlateTravel(plate: Plate, rect: Rect, c: number): Rect {
  const [low, high] = plate.ends
  return plate.axis === "x"
    ? { x0: rect.x0 - c, x1: rect.x1 + c, y0: rect.y0 - low.gap, y1: rect.y1 + high.gap }
    : { x0: rect.x0 - low.gap, x1: rect.x1 + high.gap, y0: rect.y0 - c, y1: rect.y1 + c }
}

const grow = (q: Rect, g: number): Rect => ({ x0: q.x0 - g, y0: q.y0 - g, x1: q.x1 + g, y1: q.y1 + g })

const wallRect = (w: Wall, d: number) => rectFor(w.axis, [w.pos - d / 2, w.pos + d / 2], [w.from, w.to])

export function removablePlan(layout: Layout, ctx: LayoutContext, modes: WallModes, o: RemovableOptions): RemovablePlan {
  const d = ctx.thickness
  const ws = walls(layout, ctx)
  const isRem = (w: Wall) => modes[w.id] === "removable"
  const empty: RemovablePlan = { plates: [], rails: [], channels: [], fillets: [], stops: [], keepOut: [], teeKeepOut: [], pads: [], errors: [], issues: [] }
  if (!ws.some(isRem)) return empty

  type Support = { kind: "outer" } | { kind: "wall"; wall: Wall } | null
  const support = (w: Wall, high: boolean): Support => {
    const u = other(w.axis)
    const c = high ? w.to : w.from
    const [lo, hi] = span(ctx.rect, u)
    if (near(c, high ? hi : lo)) return { kind: "outer" }
    const v = ws.find(
      (x) => x.axis === u && near(high ? x.pos - d / 2 : x.pos + d / 2, c) && x.from <= w.pos + 1e-6 && x.to >= w.pos - 1e-6
    )
    return v ? { kind: "wall", wall: v } : null
  }

  const used = new Set<string>()
  const chains: { walls: Wall[]; crossings: { through: Wall }[] }[] = []
  for (const w of ws) {
    if (!isRem(w) || used.has(w.id)) continue
    used.add(w.id)
    const chain = [w]
    const crossings: { through: Wall }[] = []
    for (const high of [false, true]) {
      let cur = w
      for (;;) {
        const s = support(cur, high)
        if (!s || s.kind !== "wall" || !isRem(s.wall)) break
        const v = s.wall
        const partner = ws.find(
          (x) => x !== cur && x.axis === w.axis && near(x.pos, w.pos) && near(high ? x.from : x.to, high ? v.pos + d / 2 : v.pos - d / 2)
        )
        if (!partner || !isRem(partner) || used.has(partner.id)) break
        used.add(partner.id)
        crossings.push({ through: v })
        if (high) chain.push(partner)
        else chain.unshift(partner)
        cur = partner
      }
    }
    chains.push({ walls: chain, crossings })
  }

  const issues: PlateIssue[] = []
  const wallsOf = (index: number) => chains[index - 1]?.walls.map((w) => w.id) ?? []
  const issue = (plate: number, kind: PlateIssue["kind"], text: string, measured?: PlateIssue["measured"]) => issues.push({ plate, walls: wallsOf(plate), kind, text, ...(measured ? { measured } : {}) })
  const c = o.widthClearance / 2
  const e = o.lengthClearance / 2
  const nub = o.nubInterference ? c + o.nubInterference : 0
  const rw = d
  const { hx, hy, r } = o.opening
  const passes = (q: Rect) =>
    [q.x0, q.x1].every((x) =>
      [q.y0, q.y1].every((y) => {
        const ox = Math.abs(x) - (hx - r)
        const oy = Math.abs(y) - (hy - r)
        return Math.abs(x) <= hx + 1e-9 && Math.abs(y) <= hy + 1e-9 && (ox <= 0 || oy <= 0 || Math.hypot(ox, oy) <= r + 1e-9)
      })
    )
  const chainOf = new Map<string, number>()
  chains.forEach((chain, i) => chain.walls.forEach((w) => chainOf.set(w.id, i + 1)))
  const plates: Plate[] = []
  const rails: Rect[] = []
  const guideRails: Rect[] = []
  const channels: Channel[] = []
  const stops: Rect[] = []
  const pads: Rect[] = []
  const railOwners: { plate: number; supportId?: string }[] = []
  const overlap = (q: PlateEnd) => (q.kind === "outer" ? o.wallThickness / 2 : d / 2)
  const tees: { stem: Plate; end: 0 | 1; through: Wall }[] = []
  chains.forEach((chain, i) => {
    const first = chain.walls[0]
    const last = chain.walls[chain.walls.length - 1]
    const index = i + 1
    const ends: PlateEnd[] = []
    for (const [w, high] of [
      [first, false],
      [last, true],
    ] as const) {
      const s = support(w, high)
      const face = high ? w.to : w.from
      if (s?.kind === "outer") ends.push({ kind: "outer", face, gap: e, reach: o.railDepth })
      else if (s?.kind === "wall") {
        const tee = isRem(s.wall)
        ends.push({ kind: tee ? "tee" : "fixed", face, supportId: s.wall.id, gap: tee ? c + e : e, reach: o.railDepth })
      }
      else {
        issue(index, "end", `Divisória removível ${index}: não encontrei onde ela termina; deixe-a fixa.`)
        return
      }
    }
    const pos = first.pos
    const a = Math.max(Math.abs(pos - d / 2 - c), Math.abs(pos + d / 2 + c))
    const [hAcross, hAlong] = first.axis === "x" ? [hx, hy] : [hy, hx]
    if (!(a < hAcross)) {
      issue(index, "parallel", `Divisória removível ${index}: perto demais da parede paralela; não passa pela abertura do topo (lip) para encaixar. Afaste-a da parede ou deixe-a fixa.`)
      return
    }
    const limit = a <= hAcross - r ? hAlong : hAlong - r + Math.sqrt(r * r - (a - (hAcross - r)) ** 2)
    const start = ends[0].kind === "outer" ? -limit + e : Math.max(ends[0].face + ends[0].gap, -limit + e)
    const end = ends[1].kind === "outer" ? limit - e : Math.min(ends[1].face - ends[1].gap, limit - e)
    // Half a rail into each rail so the union has no coplanar faces.
    const channelAcross: [number, number] = [pos - d / 2 - c - rw / 2, pos + d / 2 + c + rw / 2]
    const endStops: Rect[] = []
    const real = [start - ends[0].face, ends[1].face - end]
    for (const k of [0, 1] as const) {
      const q = ends[k]
      if (q.kind === "tee" || real[k] <= q.gap + 1e-9) {
        q.gap = real[k]
        continue
      }
      const along: [number, number] = k === 0 ? [q.face - overlap(q), start - q.gap] : [end + q.gap, q.face + overlap(q)]
      endStops.push(rectFor(first.axis, channelAcross, along))
    }
    // Each end also reaches past the far end's worst travel, so the plate stays engaged by at least railDepth.
    for (const k of [0, 1] as const) {
      const far = ends[1 - k]
      ends[k].reach = o.railDepth + (ends[k].kind === "tee" ? c : 0) + far.gap + (far.kind === "tee" ? c : 0)
    }
    if (!(end - start > ends[0].reach + ends[1].reach)) {
      issue(
        index,
        "short",
        `Divisória removível ${index}: curta demais (${fmt(Math.max(0, end - start))}) para os trilhos das duas pontas (${fmt(ends[0].reach + ends[1].reach)}: o encaixe mais o quanto a placa anda no comprimento).`,
        [
          { key: "length", value: end - start },
          { key: "need", value: ends[0].reach + ends[1].reach },
        ]
      )
      return
    }
    const plate: Plate = {
      index,
      wallIds: chain.walls.map((w) => w.id),
      axis: first.axis,
      pos,
      start,
      end,
      ends: [ends[0], ends[1]],
      lowNotches: chain.crossings.map((x) => x.through.pos),
      highNotches: [],
      teeRails: [],
      railSide: 0,
    }
    plates.push(plate)
    const acrossLow: [number, number] = [pos - d / 2 - c - rw, pos - d / 2 - c]
    const acrossHigh: [number, number] = [pos + d / 2 + c, pos + d / 2 + c + rw]
    stops.push(...endStops)
    pads.push(rectFor(plate.axis, [pos - d / 2 - c, pos + d / 2 + c], [ends[0].face - overlap(ends[0]), ends[1].face + overlap(ends[1])]))
    const alongs: [number, [number, number]][] = [
      [0, [ends[0].face - overlap(ends[0]), start + ends[0].reach]],
      [1, [end - ends[1].reach, ends[1].face + overlap(ends[1])]],
    ]
    for (const [k, along] of alongs) {
      const q = ends[k]
      if (q.kind === "tee") {
        tees.push({ stem: plate, end: k === 0 ? 0 : 1, through: ws.find((w) => w.id === q.supportId)! })
        continue
      }
      channels.push({ plate: index, owner: null, end: k === 0 ? 0 : 1, axis: plate.axis, pos, along })
      for (const across of [acrossLow, acrossHigh]) {
        rails.push(rectFor(plate.axis, across, along))
        guideRails.push(rectFor(plate.axis, across === acrossLow ? [across[0], across[1] + nub] : [across[0] - nub, across[1]], along))
        railOwners.push({ plate: index, supportId: q.supportId })
      }
    }
  })

  const plateOf = new Map<string, Plate>()
  for (const p of plates) for (const id of p.wallIds) plateOf.set(id, p)
  chains.forEach((chain, i) => {
    const p = plates.find((x) => x.index === i + 1)
    if (!p) return
    for (const x of chain.crossings) plateOf.get(x.through.id)?.highNotches.push(p.pos)
  })

  const teeRails: { plate: number; stem: number; rect: Rect; travel: Rect }[] = []
  const teeKeepOut: RemovablePlan["teeKeepOut"] = []
  for (const { stem, end, through } of tees) {
    const bar = plateOf.get(through.id)
    if (!bar) {
      issue(stem.index, "teeOrphan", `Divisória removível ${stem.index}: termina na divisória removível ${chainOf.get(through.id)}, que não pôde virar placa (veja o erro dela).`)
      continue
    }
    // The stem sits on this side of the crossing plate (+1: beyond its high face).
    const side = end === 0 ? 1 : -1
    const reach = stem.ends[end].reach
    const along: [number, number] = end === 0 ? [bar.pos, stem.start + reach] : [stem.end - reach, bar.pos]
    channels.push({ plate: stem.index, owner: bar.index, end, axis: stem.axis, pos: stem.pos, along })
    const acrossLow: [number, number] = [stem.pos - d / 2 - c - rw, stem.pos - d / 2 - c]
    const acrossHigh: [number, number] = [stem.pos + d / 2 + c, stem.pos + d / 2 + c + rw]
    for (const across of [acrossLow, acrossHigh]) {
      const rect = rectFor(stem.axis, across, along)
      bar.teeRails.push(rect)
      const withNub = rectFor(stem.axis, across === acrossLow ? [across[0], across[1] + nub] : [across[0] - nub, across[1]], along)
      const travel = sweepPlateTravel(bar, withNub, c)
      teeRails.push({ plate: bar.index, stem: stem.index, rect, travel })
      // Leave room for the carrier's end travel as well as its slot clearance.
      const swept: [number, number] = [across[0] - Math.max(c, bar.ends[0].gap), across[1] + Math.max(c, bar.ends[1].gap)]
      teeKeepOut.push({ plate: bar.index, rect: rectFor(stem.axis, swept, [along[0] - c, along[1] + c]) })
    }
    if (bar.railSide !== 0 && bar.railSide !== side) {
      issue(
        bar.index,
        "teeSides",
        `Divisória removível ${bar.index}: tem junções em T dos dois lados; com trilhos nas duas faces a placa não imprime deitada. Alinhe as divisórias dos dois lados (vira cruzamento) ou deixe as de um lado fixas.`
      )
    }
    bar.railSide = side
    if (!(acrossLow[0] >= bar.start - 1e-9 && acrossHigh[1] <= bar.end + 1e-9)) {
      issue(
        stem.index,
        "teeEnd",
        `Divisória removível ${stem.index}: a junção em T fica perto demais da ponta da divisória ${bar.index}; os trilhos (${fmt(2 * (c + rw) + d)} de largura) não cabem nela. Afaste a junção da ponta ou deixe uma delas fixa.`
      )
    }
  }

  const keepOut = plates.map((p) => rectFor(p.axis, [p.pos - d / 2 - c, p.pos + d / 2 + c], [p.start, p.end]))

  const railError = (index: number) =>
    `Divisória removível ${index}: os trilhos (${fmt(c + d)} de cada lado) batem em outra parede; afaste as paredes ou deixe a divisória fixa.`
  rails.forEach((q, i) => {
    const owner = railOwners[i]
    const hitsWall = ws.some((w) => !isRem(w) && w.id !== owner.supportId && overlaps(q, wallRect(w, d)))
    const hitsPlate = plates.some((p, j) => p.index !== owner.plate && overlaps(q, keepOut[j]))
    const hitsTee = teeRails.some((t) => t.stem !== owner.plate && overlaps(q, t.rect))
    if (hitsWall || hitsPlate || hitsTee) issue(owner.plate, "rails", railError(owner.plate))
  })
  const guides = [...guideRails, ...stops]
  teeRails.forEach((t, i) => {
    const hitsWall = ws.some((w) => !isRem(w) && overlaps(t.rect, wallRect(w, d)))
    const hitsPlate = plates.some((p, j) => p.index !== t.plate && p.index !== t.stem && overlaps(t.rect, keepOut[j]))
    const hitsRail = rails.some((q) => overlaps(t.rect, q)) || teeRails.some((u, j) => j !== i && u.stem !== t.stem && overlaps(t.rect, u.rect))
    if (hitsWall || hitsPlate || hitsRail) issue(t.stem, "rails", railError(t.stem))
    else if (guides.some((q) => overlaps(t.travel, q))) {
      issue(
        t.plate,
        "teeTravel",
        `Divisória removível ${t.plate}: os trilhos da junção em T batem numa guia fixa ou num batente durante o curso da placa. Reduza a folga na largura ou no comprimento, ou afaste a junção desse apoio.`
      )
    } else if (!passes(t.rect)) {
      issue(
        t.plate,
        "teeLip",
        `Divisória removível ${t.plate}: os trilhos da junção em T com a divisória ${t.stem} não passam pela abertura do topo (lip) perto do canto; afaste a junção da parede ou deixe uma delas fixa.`
      )
    }
  })

  const fillets = railFillets(channels, plates, keepOut, teeKeepOut, ws.filter((w) => !isRem(w)), guides, ctx, o, overlap, passes)
  for (const f of fillets) if (f.owner !== null && f.radius > 0) for (const rect of filletKeepOut(f)) teeKeepOut.push({ plate: f.owner, rect })
  // The same rail error can come from several rails.
  const unique = issues.filter((x, i) => issues.findIndex((y) => y.text === x.text) === i)
  return { plates, rails, channels, fillets, stops, keepOut, teeKeepOut, pads, errors: unique.map((x) => x.text), issues: unique }
}

/** The export's shortest segment: below it the quarter arc is at most one segment, a chamfer, so it counts as none. */
export const MIN_FILLET_RADIUS = 0.1

/** Numeric handling, not a printing tolerance: far above 2D rounding (~1e-8), far below anything printed. */
export const TANGENT_SINK = 1e-4

/** TANGENT_SINK · cot(θ1 / 2) for the finest arc (3° steps): under 0.004. */
export const FACET_OVERSHOOT = 0.004

/** Numeric: a full-length fillet's top would share the tip's face. */
export const RAIL_TIP_GAP = 1e-3

// End facets run to TANGENT_SINK behind the faces, so no vertex lies on faces shared with tabs and scoops (it would
// leave degenerate slivers). `overshoot` false keeps the sunk vertex at R, where another fillet meets this one.
export function quarterProfile(R: number, n: number, behind: number, inside: number, qMax = Infinity, overshoot = true): [number, number][] {
  const e = TANGENT_SINK
  const t1 = Math.PI / 2 / n
  const run = overshoot ? R + e / Math.tan(t1 / 2) : R
  const pts: [number, number][] = [
    [-inside, -behind],
    [run, -behind],
    [run, -e],
  ]
  for (let k = 1; k < n; k++) {
    const t = (k / n) * (Math.PI / 2)
    pts.push([R - R * Math.sin(t), R - R * Math.cos(t)])
  }
  const top = Math.min(run, qMax)
  pts.push([-e, top], [-inside, top])
  return pts
}

/** A cutter crossing the 0.1 µm overshoot sliver leaves faces of that size and the export loses its fast weld. */
export function overshootClear(behindFace: Rect, wallCuts: readonly Rect[] | undefined): boolean {
  return !(wallCuts ?? []).some((c) => c.x0 < behindFace.x1 + 1e-9 && behindFace.x0 < c.x1 + 1e-9 && c.y0 < behindFace.y1 + 1e-9 && behindFace.y0 < c.y1 + 1e-9)
}

/** For the positive fill rule. */
export function ccw(pts: [number, number][]): [number, number][] {
  let area = 0
  for (let i = 0; i < pts.length; i++) {
    const [x0, y0] = pts[i]
    const [x1, y1] = pts[(i + 1) % pts.length]
    area += x0 * y1 - x1 * y0
  }
  return area < 0 ? pts.reverse() : pts
}

/** Smallest chord count of a quarter arc (filletSegments): the built profiles never cut deeper into the circle than its chords. */
const COARSEST_QUARTER = 2

// Chords lie at most R(1 − cos(π / 4n)) inside the circle, so the material is within R·cos(π/8); each strip reaches
// as far as that envelope does within its band's travel.
export function filletKeepOut(f: RailFillet, bands = 6): Rect[] {
  const R = f.radius
  if (!(R > 0)) return []
  const ta = f.travel?.across ?? 0
  const tb = f.travel?.along ?? 0
  const inner = R * Math.cos(Math.PI / (4 * COARSEST_QUARTER))
  const reach = (u: number) => {
    if (u > R) return 0
    const k = R - u
    return k >= inner ? R : R - Math.sqrt(inner * inner - k * k)
  }
  const out: Rect[] = []
  for (let k = 0; k < bands; k++) {
    const u0 = -tb + ((R + 2 * tb) * k) / bands
    const u1 = -tb + ((R + 2 * tb) * (k + 1)) / bands
    const e = reach(u0 - tb) + ta
    const across: [number, number] = f.out > 0 ? [f.across - ta, f.across + e] : [f.across - e, f.across + ta]
    const along: [number, number] = f.into > 0 ? [f.along + u0, f.along + u1] : [f.along - u1, f.along - u0]
    out.push(rectFor(f.axis, across, along))
  }
  return out
}

// The largest fit is found by bisection on the footprint, which only grows with the radius. Facing fillets share the
// gap between their rails.
function railFillets(
  channels: readonly Channel[],
  plates: readonly Plate[],
  keepOut: readonly Rect[],
  teeKeepOut: readonly { plate: number; rect: Rect }[],
  fixed: readonly Wall[],
  guides: readonly Rect[],
  ctx: LayoutContext,
  o: RemovableOptions,
  overlap: (q: PlateEnd) => number,
  passes: (q: Rect) => boolean
): RailFillet[] {
  const R = o.railFilletRadius
  if (!(R > 0) || !Number.isFinite(R)) return []
  const d = ctx.thickness
  const c = o.widthClearance / 2
  const byIndex = new Map(plates.map((p) => [p.index, p]))
  const railsOf = (ch: Channel) =>
    [-1, 1].map((side) => {
      const inner = ch.pos + side * (d / 2 + c)
      return rectFor(ch.axis, side > 0 ? [inner, inner + d] : [inner - d, inner], ch.along)
    })
  const allRails = channels.flatMap((ch, i) => railsOf(ch).map((rect) => ({ ch: i, rect })))
  const out: RailFillet[] = []
  channels.forEach((ch, i) => {
    const stem = byIndex.get(ch.plate)
    const bar = ch.owner === null ? null : byIndex.get(ch.owner)
    if (!stem || (ch.owner !== null && !bar)) return
    const into: 1 | -1 = ch.end === 0 ? 1 : -1
    const q = stem.ends[ch.end]
    let face: number
    let behind: number
    let flat: [number, number]
    if (bar) {
      face = bar.pos + into * (d / 2)
      behind = d / 4
      flat = [bar.start, bar.end]
    } else if (q.kind === "outer") {
      face = q.face
      behind = overlap(q) / 2
      const [lo, hi] = span(ctx.rect, ch.axis)
      const rc = Math.max(0, o.cavityRadius)
      flat = [lo + rc, hi - rc]
    } else {
      const v = fixed.find((w) => w.id === q.supportId)
      if (!v) return
      face = q.face
      behind = overlap(q) / 2
      flat = [v.from, v.to]
    }
    const length = into > 0 ? ch.along[1] - face : face - ch.along[0]
    for (const side of [-1, 1] as const) {
      const across = ch.pos + side * (d / 2 + c + d)
      const travel = bar ? { across: Math.max(c, bar.ends[0].gap, bar.ends[1].gap), along: c } : undefined
      const base: RailFillet = { plate: ch.plate, owner: ch.owner, supportId: bar ? undefined : q.supportId, axis: ch.axis, across, along: face, out: side, into, behind, inside: d / 2, radius: 0, fit: 0, travel, length }
      const fits = (r: number) => {
        if (r > length + 1e-9) return false
        // Nothing lies past a crossing plate's end, so the sunk vertex must stay inside it too.
        const run = r + (bar ? FACET_OVERSHOOT : 0)
        if (side > 0 ? across + run > flat[1] + 1e-9 : across - run < flat[0] - 1e-9) return false
        const f = filletFootprint({ ...base, radius: r })
        // The fillet moves with the carrier; guides and stops stay in the bin.
        const swept = bar && sweepPlateTravel(bar, f, c)
        if (swept && guides.some((q) => overlaps(swept, q))) return false
        if (plates.some((p, j) => p.index !== ch.plate && p.index !== ch.owner && overlaps(f, keepOut[j]))) return false
        if (teeKeepOut.some((t) => t.plate !== ch.owner && overlaps(f, t.rect))) return false
        if (allRails.some((x) => x.ch !== i && overlaps(f, grow(x.rect, r)))) return false
        if (fixed.some((w) => w.id !== q.supportId && overlaps(f, wallRect(w, d)))) return false
        if ((o.obstacles ?? []).some((x) => overlaps(f, x))) return false
        if (bar && !passes(f)) return false
        return !o.filletClear || o.filletClear({ ...base, radius: r }, plates)
      }
      let fit = R
      if (!fits(R)) {
        let lo = 0
        let hi = R
        for (let k = 0; k < 40; k++) {
          const mid = (lo + hi) / 2
          if (fits(mid)) lo = mid
          else hi = mid
        }
        fit = lo < MIN_FILLET_RADIUS ? 0 : lo
      }
      const radius = o.railFilletClamp ? fit : R
      const behindFace = rectFor(ch.axis, side > 0 ? [across + radius, across + radius + FACET_OVERSHOOT] : [across - radius - FACET_OVERSHOOT, across - radius], into > 0 ? [face - behind, face] : [face, face + behind])
      out.push({ ...base, radius, fit, overshoot: radius > 0 && fits(radius + FACET_OVERSHOOT) && overshootClear(behindFace, o.wallCuts) })
    }
  })
  return out
}

export const allKeepOut = (plan: RemovablePlan): Rect[] => [...plan.keepOut, ...plan.teeKeepOut.map((t) => t.rect)]

export function slotKeepOut(plan: RemovablePlan): Rect[] {
  const slots = plan.keepOut.map((rect, i) => {
    const { axis, start, end, ends } = plan.plates[i]
    const low = Math.max(ends[0].face, start - ends[0].gap)
    const high = Math.min(ends[1].face, end + ends[1].gap)
    return axis === "x" ? { ...rect, y0: low, y1: high } : { ...rect, x0: low, x1: high }
  })
  return [...slots, ...plan.teeKeepOut.map((t) => t.rect)]
}

export function liveRemovable(layout: Layout, ctx: LayoutContext, modes: WallModes): string[] {
  const ids = new Set(walls(layout, ctx).map((w) => w.id))
  return Object.keys(modes).filter((id) => modes[id] === "removable" && ids.has(id))
}

/** Reaches `interference` into the plate face (groove) and `clearance/2 + interference` out of the rail face (ridge). */
export interface Nub {
  z: number
  interference: number
  radius: number
  /** The same for ridge and groove, so they coincide. */
  segments: number
}

/** R = (2 + √2)·p makes the circle meet the rail face at 45°, so the ridge prints without support. */
export const nubRadius = (widthClearance: number, interference: number) => (2 + Math.SQRT2) * (widthClearance / 2 + interference)

export const nubHalfHeight = (widthClearance: number, interference: number) => nubRadius(widthClearance, interference) / Math.SQRT2

function nubCircle(wasm: ManifoldToplevel, nub: Nub, pos: number, d: number, side: 1 | -1, s: Scope): CrossSection {
  const centre = pos + side * (d / 2 - nub.interference + nub.radius)
  const circle = s.own(wasm.CrossSection.circle(nub.radius, nub.segments))
  return s.own(circle.translate([centre, nub.z]))
}

function alongPrism(axis: Axis, section: CrossSection, along: [number, number], s: Scope): Manifold {
  const m = s.own(section.extrude(along[1] - along[0])) // (across, z, t)
  const r = s.own(m.rotate([90, 0, 0])) // (across, −t, z)
  if (axis === "x") return s.own(r.translate([0, along[1], 0])) // x = across, y = along
  const q = s.own(r.rotate([0, 0, 90])) // (t, across, z)
  return s.own(q.translate([along[0], 0, 0])) // x = along, y = across
}

// Each rail and its ridge are one prism of a 2D section, so ridges add no solids. Fillets are a separate prism: a 2D
// merge moves the rail faces ~4e-9 off faces other parts share exactly, and the export loses its fast weld.
export function railSolids(
  wasm: ManifoldToplevel,
  channels: readonly Channel[],
  d: number,
  widthClearance: number,
  z0: number,
  z1: number,
  nub: Nub | null,
  s: Scope
): Manifold[] {
  const { CrossSection } = wasm
  const c = widthClearance / 2
  return channels.flatMap((ch) =>
    ([-1, 1] as const).map((side) => {
      // Computed exactly as the slot's keep-out and the pads compute it, with the rail's origin on it, so the face is that
      // very number (placed by its far corner it lands an ulp off and breaks the fast weld).
      const inner = side > 0 ? ch.pos + d / 2 + c : ch.pos - d / 2 - c
      const at: [number, number] = [inner, z0]
      const square = s.own(CrossSection.square([d, z1 - z0]))
      const rail = side > 0 ? square : s.own(square.translate([-d, 0]))
      if (!nub) return alongPrism(ch.axis, s.own(rail.translate(at)), ch.along, s)
      // Union rail and ridge in local coordinates: in place, the 2D boolean rounds faces ~1e-9 off the slot, pads, tabs and scoops.
      const local = { ...nub, z: nub.z - z0 }
      const ridge = ridgeSection(wasm, local, ch.pos - inner, d, c, side, s)
      return alongPrism(ch.axis, s.own(s.own(rail.add(ridge)).translate(at)), ch.along, s)
    })
  )
}

/** Even (a vertex on the diagonal), at least 2. Without a resolution, 16. */
export function filletSegments(radius: number, res?: Resolution): number {
  if (!res) return 16
  const byAngle = Math.ceil(90 / res.arcStepDeg)
  const min = res.minSegment ?? 0
  const byLength = min > 0 ? Math.floor(((Math.PI / 2) * radius) / min) : byAngle
  return Math.max(2, 2 * Math.round(Math.min(byAngle, byLength) / 2))
}

function ridgeSection(wasm: ManifoldToplevel, nub: Nub, pos: number, d: number, c: number, side: 1 | -1, s: Scope): CrossSection {
  const a = pos + side * (d / 2 - nub.interference - 0.01)
  const b = pos + side * (d / 2 + c + d / 2)
  const box = s.own(s.own(wasm.CrossSection.square([Math.abs(b - a), 2 * nub.radius + 2])).translate([Math.min(a, b), nub.z - nub.radius - 1]))
  return s.own(nubCircle(wasm, nub, pos, d, side, s).intersect(box))
}

/** `inside` is half a rail, so it never reaches the channel. */
export function filletPolygon(f: RailFillet, n: number): [number, number][] {
  const local = quarterProfile(f.radius, n, f.behind, f.inside, f.length - RAIL_TIP_GAP, f.overshoot ?? true)
  return ccw(local.map(([a, b]) => {
    const across = f.across + f.out * a
    const along = f.along + f.into * b
    return (f.axis === "x" ? [across, along] : [along, across]) as [number, number]
  }))
}

/** One prism for all fillets: one operand in the union. */
export function filletSolid(wasm: ManifoldToplevel, fillets: readonly RailFillet[], z0: number, z1: number, res: Resolution | undefined, s: Scope): Manifold | null {
  const built = fillets.filter((f) => f.radius > 0)
  if (!built.length) return null
  const section = s.own(new wasm.CrossSection(built.map((f) => filletPolygon(f, filletSegments(f.radius, res))), "Positive"))
  return s.own(s.own(section.extrude(z1 - z0)).translate([0, 0, z0]))
}

export interface PlateBuild {
  /** Plate thickness. */
  d: number
  z0: number
  z1: number
  widthClearance: number
  lengthClearance: number
  railDepth: number
  nub?: Nub
  cutters?: readonly Manifold[]
  teeChannels?: readonly Channel[]
  teeFillets?: readonly RailFillet[]
  resolution?: Resolution
}

export function plateSolid(wasm: ManifoldToplevel, plate: Plate, o: PlateBuild, s: Scope): Manifold {
  const { Manifold } = wasm
  const { d, z0, z1 } = o
  const box = (across: [number, number], along: [number, number], z: [number, number]) => {
    const r = rectFor(plate.axis, across, along)
    return s.own(s.own(Manifold.cube([r.x1 - r.x0, r.y1 - r.y0, z[1] - z[0]])).translate([r.x0, r.y0, z[0]]))
  }
  const body = box([plate.pos - d / 2, plate.pos + d / 2], [plate.start, plate.end], [z0, z1])
  const zm = (z0 + z1) / 2
  const half = d / 2 + o.widthClearance / 2
  const across: [number, number] = [plate.pos - d / 2 - 1, plate.pos + d / 2 + 1]
  const cuts = [
    ...plate.lowNotches.map((n) => box(across, [n - half, n + half], [z0 - 1, zm])),
    ...plate.highNotches.map((n) => box(across, [n - half, n + half], [zm, z1 + 1])),
    ...(o.cutters ?? []),
  ]
  if (o.nub) {
    const e = o.lengthClearance / 2
    const slack = (q: PlateEnd) => (q.kind === "tee" ? q.gap : e)
    const spans: [number, number][] = [
      [plate.start - 1, plate.start + plate.ends[0].reach + slack(plate.ends[0])],
      [plate.end - plate.ends[1].reach - slack(plate.ends[1]), plate.end + 1],
    ]
    for (const side of [-1, 1] as const) {
      const circle = nubCircle(wasm, o.nub, plate.pos, d, side, s)
      for (const span of spans) cuts.push(alongPrism(plate.axis, circle, span, s))
    }
  }
  const cut = cuts.length ? s.own(body.subtract(s.own(Manifold.union(cuts)))) : body
  const added = railSolids(wasm, o.teeChannels ?? [], d, o.widthClearance, z0, z1, o.nub ?? null, s)
  const fillets = filletSolid(wasm, o.teeFillets ?? [], z0, z1, o.resolution, s)
  if (fillets) added.push(fillets)
  if (!added.length) return cut
  return s.own(Manifold.union([cut, ...added]))
}

export function rectBoxes(wasm: ManifoldToplevel, rects: readonly Rect[], z0: number, z1: number, s: Scope): Manifold[] {
  const { Manifold } = wasm
  return rects.map((r) => s.own(s.own(Manifold.cube([r.x1 - r.x0, r.y1 - r.y0, z1 - z0])).translate([r.x0, r.y0, z0])))
}
