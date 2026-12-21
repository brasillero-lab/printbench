import type { BedArea } from "@/shared/bed/bedArea"
import { formatMm, formatNumber } from "@/shared/format"
import {
  assembly,
  lengthKey,
  lengthRange,
  screws,
  threadOf,
  defaultHardware,
  type Hardware,
  defaultHoles,
  inserts,
  matchingThread,
} from "./fasteners"

export const ranges = {
  spacing: [32, 480, 1],
  height: [6, 40, 0.5],
  depth: [16, 80, 0.5],
  thickness: [6, 32, 0.5],
  taper: [0, 20, 0.5],
  angle: [0, 40, 1],
  radius: [1, 32, 0.5],
  chamfer: [0, 1, 0.1],
  fillet: [0, 1, 0.1],
  pilotDiameter: [1, 10, 0.1],
  socketDiameter: [2, 14, 0.1],
} as const

export type Measure = keyof typeof ranges
export type Pull = Record<Measure, number> &
  Hardware & { mounting: "direct" | "insert" }

export const defaults: Pull = {
  spacing: 160,
  height: 12,
  depth: 32,
  thickness: 12,
  taper: 4,
  angle: 12,
  radius: 6,
  chamfer: 0.6,
  fillet: 0.8,
  mounting: "direct",
  ...defaultHoles,
  ...defaultHardware,
}

export function edgeProfile(p: Pull) {
  const radius = p.chamfer === 0 ? 0 : p.fillet
  // The circle centre is one radius from both the vertical face and the 45° cut.
  const centreZ = p.chamfer + (Math.SQRT2 - 1) * radius
  return { radius, centreZ, tangentZ: centreZ - radius * Math.SQRT1_2 }
}

export function dimensions(p: Pull) {
  const angle = (p.angle * Math.PI) / 180
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  const bendDepth = p.depth - p.thickness - p.radius
  const bendRadius = p.radius + p.thickness / 2
  // The feet end on the drawer plane even when the arms lean inwards.
  const halfGrip = p.spacing / 2 - (bendDepth * sin + bendRadius) / cos
  const insert = p.mounting === "insert"
  const diameter = insert ? p.socketDiameter : p.pilotDiameter
  const { boreDepth } = assembly(p)
  return {
    angle,
    cos,
    sin,
    bendDepth,
    bendRadius,
    halfGrip,
    width: p.spacing + p.thickness / cos,
    gap: p.depth - p.thickness + p.taper,
    diameter,
    boreDepth,
    boreSpan: 2 * boreDepth * sin + diameter * cos,
  }
}

const boreWall = 1.5

export function drillInfo(p: Pull) {
  const thread = matchingThread(p)
  const insert = p.mounting === "insert" ? inserts[p.insertThread] : undefined
  const { diameter, boreDepth, boreSpan, sin, cos } = dimensions(p)
  if (!insert) return { thread, diameter, boreDepth }
  // The insert wall applies along its body. The deeper relief still needs the full bore wall.
  const bodySpan = 2 * insert.length * sin + diameter * cos
  const width = Math.max(bodySpan + 2 * insert.wall, boreSpan + 2 * boreWall)
  const up = (v: number, step: number) => Math.ceil(v / step - 1e-9) * step
  return {
    thread,
    insert,
    diameter,
    boreDepth,
    recommended: up(width, ranges.thickness[2]),
    recommendedHeight: up(diameter + 2 * insert.wall, ranges.height[2]),
  }
}

// The maker's insert wall is advice for strength, so falling short warns without blocking.
export function insertWallNote(p: Pull) {
  const { recommended, recommendedHeight } = drillInfo(p)
  if (recommended === undefined) return undefined
  const short = [
    p.thickness < recommended && `${formatMm(recommended)} de espessura`,
    p.height < recommendedHeight && `${formatMm(recommendedHeight)} de altura`,
  ].filter(Boolean)
  return short.length
    ? `Para a parede mínima deste inserto, use pelo menos ${short.join(" e ")}.`
    : undefined
}

export function layout(p: Pull, bed: BedArea) {
  const { width } = dimensions(p)
  const fits = width <= bed.bedWidth && p.depth <= bed.bedDepth
  const turned = !fits && width <= bed.bedDepth && p.depth <= bed.bedWidth
  return { width, turned, overflows: !fits && !turned }
}

export const measures = Object.keys(ranges) as Measure[]
export type Issues = Partial<Record<Measure | "boreDepth", string>>

export function validate(p: Pull): Issues {
  const issues: Issues = {}
  const insert = p.mounting === "insert"
  for (const key of measures) {
    if (key.startsWith(insert ? "pilot" : "socket")) continue
    if (key === "fillet" && p.chamfer === 0) continue
    const [low, high] = ranges[key]
    if (!Number.isFinite(p[key]) || p[key] < low || p[key] > high)
      issues[key] =
        `Use um valor entre ${formatNumber(low)} e ${formatNumber(high)}${key === "angle" ? "°" : " mm"}.`
  }
  // The fastening rules need no handle measures, so the screw dialog sees them even while one is out of range.
  const outOfRange = Object.keys(issues).length > 0
  const diameterKey = insert ? "socketDiameter" : "pilotDiameter"
  const { issue, boreDepth } = assembly(p)
  if (issue) issues.boreDepth = issue
  else if (!Number.isFinite(boreDepth) || boreDepth > 40)
    issues.boreDepth =
      "O furo pode ter até 40 mm. Escolha um parafuso mais curto."
  if (
    insert &&
    !issues.socketDiameter &&
    p.socketDiameter <= screws[p.insertThread].diameter
  )
    issues.socketDiameter =
      "O alojamento precisa ser mais largo que o parafuso, que passa do inserto."
  if (outOfRange) return issues
  const d = dimensions(p)
  const edge = edgeProfile(p)
  if (p.chamfer > 0 && p.chamfer < 0.1)
    issues.chamfer = "Use pelo menos 0,1 mm ou zero para remover o chanfro."
  if (edge.radius > 0 && edge.radius < 0.1)
    issues.fillet = "Use pelo menos 0,1 mm ou zero para remover o filete."
  if (p.chamfer > 0 && edge.tangentZ < 0.01)
    issues.fillet =
      "Reduza o raio do filete ou aumente o chanfro para manter a parte reta a 45°."
  // Two 1 mm chamfers still leave a 1 mm flat at the narrowest section.
  if (p.thickness - p.taper < 3)
    issues.taper = "Reduza o afinamento para manter pelo menos 3 mm no centro."
  if (d.halfGrip < 4)
    issues.spacing =
      "Aumente a distância entre furos ou reduza a inclinação e o raio dos cantos para deixar 8 mm de barra reta."
  if (
    !issues.boreDepth &&
    d.bendDepth + p.radius * d.sin < d.boreDepth + boreWall
  )
    issues.boreDepth =
      "O furo chega à curva da alça. Use um parafuso mais curto ou aumente a profundidade da alça."
  if (d.diameter + 2 * Math.max(boreWall, edge.centreZ) > p.height)
    issues.height =
      "Aumente a altura para acomodar o furo entre as bordas arredondadas."
  if (!issues[diameterKey] && d.boreSpan + 2 * boreWall > p.thickness)
    issues[diameterKey] =
      "O furo fica perto demais da lateral. Aumente a espessura ou reduza o comprimento do parafuso, o diâmetro do furo ou a inclinação."
  return issues
}

// Lengths are measured under the head. Only offer a length that fits the current assembly.
export function suggestedLength(p: Pull) {
  const imperial = !!screws[threadOf(p)].tpi
  const { insert } = assembly(p)
  const target =
    p.panel + (insert ? insert.length + 1 : screws[threadOf(p)].pilotDepth - 2)
  let best: number | undefined
  const { min, max, step } = lengthRange(imperial)
  for (let n = min; n <= max; n++) {
    const mm = +(n * step).toFixed(4)
    if (Object.keys(validate({ ...p, [lengthKey(p)]: mm })).length) continue
    if (best === undefined || Math.abs(mm - target) < Math.abs(best - target))
      best = mm
  }
  return best
}
