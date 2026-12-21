import type { ManifoldToplevel, Vec2 } from "manifold-3d"
import { scoped } from "@/shared/geometry/scope"
import {
  inserts,
  lengthKey,
  screws,
  threadOf,
  type InsertThread,
} from "./fasteners"
import { dimensions, type Pull } from "./params"

// The display models share a local origin on the seating face, with the axis pointing into the pull.
function turn(wasm: ManifoldToplevel, profile: Vec2[]) {
  return scoped((s) => {
    const section = s.own(new wasm.CrossSection([profile]))
    const turned = s.own(section.revolve(20))
    return s.keep(s.own(turned.rotate([90, 0, 0])))
  })
}

export function buildScrew(wasm: ManifoldToplevel, p: Pull) {
  const { diameter, pitch, auto } = screws[threadOf(p)]
  const r = diameter / 2,
    length = p[lengthKey(p)],
    head = 1.65 * r
  const root = auto ? 0.67 * r : r - 0.57 * pitch
  const tip = auto
    ? Math.min(length * 0.45, 2.6 * r)
    : Math.min(0.27 * r, length * 0.1)
  const profile: Vec2[] = [
    [0, -head],
    [1.46 * r, -head],
    [1.76 * r, -0.8 * head],
    [1.76 * r, 0],
    [r, 0],
  ]
  // Concentric crests indicate thread pitch without modelling a printable helix.
  for (let i = 1; i * pitch < length - tip; i++) {
    profile.push([root, (i - 0.5) * pitch], [r, i * pitch])
  }
  profile.push([r, length - tip])
  if (!auto) profile.push([0.69 * r, length])
  profile.push([0, length])
  return scoped((s) => {
    const screw = s.own(turn(wasm, profile))
    const socket = s.own(
      wasm.Manifold.cylinder(head * 0.55, 0.8 * r, 0.8 * r, 6)
    )
    const facing = s.own(socket.rotate([90, 0, 0]))
    const driver = s.own(facing.translate([0, head + 0.01, 0]))
    return s.keep(s.own(screw.subtract(driver)))
  })
}

export function buildInsert(wasm: ManifoldToplevel, thread: InsertThread) {
  const { diameter, length: l } = inserts[thread]
  const r = diameter / 2,
    inside = screws[thread].diameter / 2
  return turn(wasm, [
    [inside, 0],
    [r, 0],
    [r, 0.13 * l],
    [r - 0.18, 0.17 * l],
    [r, 0.21 * l],
    [r, 0.42 * l],
    [r - 0.24, 0.46 * l],
    [r - 0.24, 0.54 * l],
    [r, 0.58 * l],
    [r, 0.82 * l],
    [r - 0.18, 0.86 * l],
    [r, 0.9 * l],
    [r - 0.2, l],
    [inside, l],
  ])
}

export const panelMargin = 10

export function buildPanel(wasm: ManifoldToplevel, p: Pull) {
  if (!p.panel) return
  return scoped((s) => {
    const width = dimensions(p).width + 2 * panelMargin,
      height = p.height + 2 * panelMargin
    const box = s.own(wasm.Manifold.cube([width, p.panel, height], true))
    const board = s.own(box.translate([0, p.panel / 2, height / 2]))
    const r = screws[threadOf(p)].diameter / 2 + 0.25
    const drill = s.own(wasm.Manifold.cylinder(p.panel + 2, r, r, 24, true))
    const axis = s.own(drill.rotate([90, 0, 0]))
    const holes = [-1, 1].map((side) =>
      s.own(axis.translate([(side * p.spacing) / 2, p.panel / 2, height / 2]))
    )
    return s.keep(s.own(wasm.Manifold.difference([board, ...holes])))
  })
}
