import type { ManifoldToplevel, Vec2 } from "manifold-3d"
import { MessageError } from "@/shared/errors"
import { scoped } from "@/shared/geometry/scope"
import { dimensions, validate, type Holder } from "./params"

const quarter = Math.PI / 2

// The end cavities close against a straight side. Interior cavities share a crown between two seats.
function flank(p: Holder, segments: number, inset = 0, endFin = false) {
  const { pitch, radius, tip, seat, shoulder, throat, backing } = dimensions(p)
  const angle = Math.atan2(throat - shoulder, pitch / 2)
  const points: Vec2[] = []
  function arc(cx: number, cy: number, r: number, start: number, end: number) {
    const steps = r < 0.5 ? segments / 2 : segments
    const n = Math.ceil((Math.abs(end - start) / quarter) * steps)
    for (let i = 1; i <= n; i++) {
      const a = start + ((end - start) * i) / n
      points.push([cx + r * Math.cos(a), cy + r * Math.sin(a)])
    }
  }
  // Offsetting the two tangent arcs in opposite directions preserves their common tangent.
  const fillet = 0.35
  const inner = radius + inset
  const outer = tip - inset
  if (inset) {
    // Blend the cavity into the backing without a sharp notch at the fin root.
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
  const centre = pitch / 2
  if (p.profile === "bevel") {
    // This setback makes the 45° face tangent to the same circle as the flats.
    const flat = (Math.SQRT2 - 1) * outer
    points.push(
      [centre - outer, throat + flat],
      [centre - flat, throat + outer],
      [centre - (endFin ? fillet : 0), throat + outer]
    )
    if (endFin)
      arc(centre - fillet, throat + outer - fillet, fillet, quarter, 0)
  } else if (endFin) {
    // The end cavity turns down the straight side before the crown. Keep both arcs tangent.
    const stop = quarter + Math.asin(fillet / (outer - fillet))
    const endY = throat + (outer - fillet) * Math.sin(stop)
    arc(centre, throat, outer, Math.PI, stop)
    arc(centre - fillet, endY, fillet, stop, 0)
  } else arc(centre, throat, outer, Math.PI, quarter)
  if (endFin) {
    points.push([centre, backing + fillet])
    arc(centre - fillet, backing + fillet, fillet, 0, -quarter)
  }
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
  function corner(
    x: number,
    y: number,
    r: number,
    start: number,
    turn: number
  ) {
    for (let i = 0; i <= segments / 2; i++) {
      const a = quarter * (start + (turn * 2 * i) / segments)
      end.push([x + r * Math.cos(a), y + r * Math.sin(a)])
    }
  }
  corner(width / 2 - 1, 1, 1, -1, 1)
  if (tab) {
    // The 12 mm tab needs a flat seat for a 10 mm head between the two blends.
    const root = 0.8
    corner(width / 2 - 1, backing - 1, 1, 0, 1)
    corner(body / 2 + root, backing + root, root, -1, -1)
  }
  corner(body / 2 - 1, depth - 1, 1, 0, 1)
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
    const last = flank(p, segments, p.wall, true)
    const edge = ((p.count - 1) * pitch) / 2
    contours.push(last.map(([x, y]) => [-edge - x, y]))
    const loop = [...side, ...left.slice(0, -1).reverse()]
    for (let i = 1; i < p.count; i++) {
      const centre = (i - p.count / 2) * pitch
      contours.push(loop.map(([x, y]) => [centre + x, y]))
    }
    contours.push(last.reverse().map(([x, y]) => [edge + x, y]))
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
