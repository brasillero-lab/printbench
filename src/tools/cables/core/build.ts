import type { ManifoldToplevel, Vec2 } from "manifold-3d"
import { MessageError } from "@/shared/errors"
import { scoped } from "@/shared/geometry/scope"
import { dimensions, validate, type Holder } from "./params"

const quarter = Math.PI / 2

// Each half goes from the bottom of a seat to the crown of the neighbouring fin.
function flank(p: Holder, segments: number, inset = 0) {
  const { pitch, radius, tip, seat, shoulder, throat, backing } = dimensions(p)
  const angle = Math.atan2(throat - shoulder, pitch / 2)
  const points: Vec2[] = []
  function arc(cx: number, cy: number, r: number, start: number, end: number) {
    const n = Math.ceil((Math.abs(end - start) / quarter) * segments)
    for (let i = 1; i <= n; i++) {
      const a = start + ((end - start) * i) / n
      points.push([cx + r * Math.cos(a), cy + r * Math.sin(a)])
    }
  }
  // Offsetting the two tangent arcs in opposite directions preserves their common tangent.
  const inner = radius + inset
  const outer = tip - inset
  if (inset) {
    // Blend the cavity into the backing without a sharp notch at the fin root.
    const fillet = 0.35
    const y = backing + fillet
    const tilt = Math.asin((seat - y) / (inner + fillet))
    const x = (inner + fillet) * Math.cos(tilt)
    points.push([x, y - fillet])
    arc(x, y, fillet, -quarter, -Math.PI - tilt)
    arc(0, seat, inner, -tilt, 0)
  } else {
    points.push([0, seat - radius])
    arc(0, seat, inner, -quarter, 0)
  }
  if (shoulder > seat) points.push([inner, shoulder])
  arc(0, shoulder, inner, 0, angle)
  arc(pitch / 2, throat, outer, Math.PI + angle, Math.PI)
  if (p.profile === "bevel") {
    // This setback makes the 45° face tangent to the same circle as the flats.
    const flat = (Math.SQRT2 - 1) * outer
    points.push(
      [pitch / 2 - outer, throat + flat],
      [pitch / 2 - flat, throat + outer],
      [pitch / 2, throat + outer]
    )
  } else arc(pitch / 2, throat, outer, Math.PI, quarter)
  return points
}

export function buildHolder(
  wasm: ManifoldToplevel,
  p: Holder,
  resolution: "preview" | "export"
) {
  const [issue] = Object.values(validate(p))
  if (issue) throw new MessageError(issue)
  const segments = resolution === "preview" ? 8 : 24
  const { width, body, depth, pitch, backing, tab, spacing } = dimensions(p)
  const half = flank(p, segments)
  const end: Vec2[] = []
  for (let i = 0; i <= segments; i++) {
    const a = (quarter * i) / segments
    end.push([width / 2 - 1 + Math.sin(a), 1 - Math.cos(a)])
  }
  if (tab) end.push([width / 2, backing], [body / 2, backing])
  end.push([body / 2, depth - 1])
  for (let i = 1; i <= segments; i++) {
    const a = (quarter * i) / segments
    end.push([body / 2 - 1 + Math.cos(a), depth - 1 + Math.sin(a)])
  }
  const points: Vec2[] = end.map(([x, y]) => [-x, y])
  for (let i = 0; i < p.count; i++) {
    const x = (i - (p.count - 1) / 2) * pitch
    for (let j = half.length - 1; j > 0; j--)
      points.push([x - half[j][0], half[j][1]])
    for (const [dx, y] of half.slice(0, -1)) points.push([x + dx, y])
  }
  points.push([(p.count * pitch) / 2, depth])
  points.push(...end.reverse())
  const contours = [points]
  if (p.fill === "hollow") {
    const inside = flank(p, segments, p.wall)
    const side: Vec2[] = inside.map(([x, y]) => [pitch / 2 - x, y])
    const left: Vec2[] = side.map(([x, y]) => [-x, y])
    const straight: Vec2[] = [
      [0, backing],
      [0, depth - p.wall],
    ]
    for (let i = 0; i <= p.count; i++) {
      const centre = (i - p.count / 2) * pitch
      const up = i === p.count ? straight : side
      const down = i === 0 ? straight : left
      const loop = [...up, ...down.slice(0, -1).reverse()]
      contours.push(loop.map(([x, y]) => [centre + x, y]))
    }
  }
  // The flat mounting face is at +Y, with the slots facing the camera.
  return scoped((s) => {
    const section = s.own(
      new wasm.CrossSection(
        contours.map((loop) => loop.map(([x, y]): Vec2 => [x, depth / 2 - y]))
      )
    )
    const solid = s.own(section.extrude(p.height))
    if (!tab) return s.keep(solid)
    // Tangent 45° roof above the round shank for printing horizontal holes.
    const r = p.bore / 2
    const hole: Vec2[] = [[0, r * Math.SQRT2]]
    for (let i = 0; i <= 3 * segments; i++) {
      const a = Math.PI * 0.75 + (quarter * i) / segments
      hole.push([r * Math.cos(a), r * Math.sin(a)])
    }
    const cut = s.own(new wasm.CrossSection([hole]))
    const tool = s.own(cut.extrude(backing + 2))
    const drill = s.own(tool.rotate([90, 0, 0]))
    const bores = [-1, 1].map((side) =>
      s.own(
        drill.translate([(side * spacing) / 2, depth / 2 + 1, p.height / 2])
      )
    )
    return wasm.Manifold.difference([solid, ...bores])
  })
}
