import type { BedArea } from "@/shared/bed/bedArea"
import { formatNumber } from "@/shared/format"
import { message, type Message } from "@/shared/message"

export const profiles = ["round", "bevel", "open"] as const
export const fills = ["hollow", "solid"] as const
export const mounts = ["tape", "screws"] as const
export const ranges = {
  count: [1, 16, 1],
  diameter: [3, 16, 0.1],
  opening: [1, 16, 0.1],
  wall: [0.8, 1.6, 0.1],
  web: [3, 10, 0.1],
  extension: [0, 12, 0.5],
  height: [12, 40, 0.5],
  bore: [3, 6, 0.1],
} as const
export type Measure = keyof typeof ranges
export const measures = Object.keys(ranges) as Measure[]
export type Holder = Record<Measure, number> & {
  profile: (typeof profiles)[number]
  fill: (typeof fills)[number]
  mount: (typeof mounts)[number]
}
export const defaults: Holder = {
  profile: "round",
  mount: "tape",
  count: 4,
  diameter: 8,
  opening: 1,
  fill: "hollow",
  wall: 0.8,
  web: 5.2,
  extension: 0,
  height: 20,
  bore: 4.2,
}

export type Issues = Partial<Record<Measure, Message>>
export function validate(p: Holder): Issues {
  const issues: Issues = {}
  for (const key of measures) {
    if (key === "opening" && p.profile === "open") continue
    if (key === "wall" && p.fill === "solid") continue
    if (key === "bore" && p.mount === "tape") continue
    const [min, max] = ranges[key]
    const value = p[key]
    if (key === "count") {
      if (!Number.isInteger(value) || value < min || value > max)
        issues.count = message("cables.errors.count", {
          max: formatNumber(max),
        })
    } else if (
      !Number.isFinite(value) ||
      value < min ||
      value > max ||
      !Number.isInteger(value * 10)
    ) {
      issues[key] = message("cables.errors.range", {
        min: formatNumber(min),
        max: formatNumber(max),
      })
    }
  }
  if (
    p.profile !== "open" &&
    !issues.opening &&
    !issues.diameter &&
    p.opening > p.diameter
  )
    issues.opening = message("cables.errors.opening", {
      diameter: formatNumber(p.diameter),
    })
  // Each end fin has half the gap and one curved wall. Keep 1 mm open inside it.
  if (
    p.fill === "hollow" &&
    !issues.wall &&
    !issues.web &&
    p.web * 10 < 20 * p.wall + 20
  )
    issues.web = message("cables.errors.web", {
      min: formatNumber(2 * p.wall + 2),
    })
  return issues
}

export function dimensions(p: Holder) {
  // Keep the repeated width in tenths so an exact fit stays on the bed.
  const pitchTenths = p.diameter * 10 + p.web * 10
  const pitch = pitchTenths / 10
  const radius = p.diameter / 2
  const opening = p.profile === "open" ? p.diameter : p.opening
  const tip = (pitch - opening) / 2
  // The cable and tip circles meet externally. Their centres are half a pitch apart along X.
  const rise = Math.sqrt(
    ((p.diameter - opening) / 2) * (radius + tip + pitch / 2)
  )
  const backing = p.mount === "screws" ? 4 : 2
  // The extra 0.1 mm sets the root of each hollow channel slightly deeper into the fin.
  const base =
    p.fill === "hollow" ? backing + p.wall + 0.1 : p.mount === "screws" ? 4 : 3
  const seat = base + radius
  const shoulder = seat + p.extension + (p.profile === "open" ? radius : 0)
  const throat = shoulder + rise
  const bodyTenths = p.count * pitchTenths + 40
  const tab = p.mount === "screws" ? 12 : 0
  return {
    pitch,
    radius,
    opening,
    tip,
    backing,
    base,
    seat,
    shoulder,
    throat,
    body: bodyTenths / 10,
    tab,
    width: (bodyTenths + 20 * tab) / 10,
    depth: throat + tip,
    spacing: (bodyTenths + 10 * tab) / 10,
  }
}

export function layout(p: Holder, bed: BedArea) {
  const { width, depth } = dimensions(p)
  // Allow only arithmetic noise from the tangent circles in the depth.
  const fits = (w: number, d: number) => width <= w && depth <= d + 1e-9
  const flat = fits(bed.bedWidth, bed.bedDepth)
  const turned = !flat && fits(bed.bedDepth, bed.bedWidth)
  return { width, depth, turned, overflows: !flat && !turned }
}
