import { beforeAll, it, expect } from "vitest"
import type { ManifoldToplevel } from "manifold-3d"
import { loadKernel } from "@/shared/geometry/kernel"
import { scoped } from "@/shared/geometry/scope"
import { isClosedManifold, toMeshData } from "@/shared/geometry/mesh"
import { createAssemblyPreview } from "../worker/build"
import { buildPanel, buildInsert, buildScrew } from "./assembly"
import { buildPull } from "./build"
import { defaults } from "./params"
import { selectThread } from "./fasteners"

let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
})

it("seats the board on both feet with 160 mm centres and clearance for two M4 screws", () => {
  scoped((s) => {
    const board = s.own(buildPanel(wasm, defaults)!)
    expect(board.status()).toBe("NoError")
    expect(board.genus()).toBe(2)
    expect(isClosedManifold(toMeshData(board))).toBe(true)
    expect(board.boundingBox().max.slice(1)).toEqual([15, 32])
    expect(s.own(board.slice(16)).numContour()).toBe(3)
    expect(s.own(board.slice(19)).numContour()).toBe(1)
    const handle = s.own(buildPull(wasm, defaults, "preview"))
    const seated = s.own(handle.translate([0, -16, 10]))
    expect(s.own(board.intersect(seated)).volume()).toBeCloseTo(0, 5)
    const shifted = s.own(seated.translate([0, 0.1, 0]))
    expect(s.own(board.intersect(shifted)).volume()).toBeGreaterThan(10)
    const screw = s.own(buildScrew(wasm, defaults))
    expect(screw.status()).toBe("NoError")
    expect(screw.genus()).toBe(0)
    expect(isClosedManifold(toMeshData(screw))).toBe(true)
    expect(screw.boundingBox().min[1]).toBeCloseTo(-25, 5)
    for (const x of [-80, 80]) {
      const aligned = s.own(screw.translate([x, 15, 16]))
      expect(s.own(board.intersect(aligned)).volume()).toBeCloseTo(0, 5)
      const offset = s.own(aligned.translate([0.5, 0, 0]))
      expect(s.own(board.intersect(offset)).volume()).toBeGreaterThan(0.01)
    }
  })
})

it("leaves the insert open along the screw axis even without a board", () => {
  scoped((s) => {
    const p = {
      ...defaults,
      panel: 0,
      insertLength: 5,
      mounting: "insert" as const,
    }
    expect(buildPanel(wasm, p)).toBeUndefined()
    const insert = s.own(buildInsert(wasm, "M4"))
    expect(insert.status()).toBe("NoError")
    expect(insert.genus()).toBe(1)
    expect(isClosedManifold(toMeshData(insert))).toBe(true)
    const slice = s.own(insert.slice(0))
    expect(slice.numContour()).toBe(2)
    expect(slice.bounds().max[0]).toBeCloseTo(3.15, 4)
    expect(slice.bounds().min[1]).toBeCloseTo(-4, 4)
    const screw = s.own(buildScrew(wasm, p))
    expect(s.own(insert.intersect(screw)).volume()).toBeCloseTo(0, 5)
    const offset = s.own(screw.translate([0.2, 0, 0]))
    expect(s.own(insert.intersect(offset)).volume()).toBeGreaterThan(0.01)
  })
})

it("reuses the screw only while its length and thread stay the same", () => {
  const render = createAssemblyPreview()
  const first = render(wasm, defaults)
  expect(first.insert).toBeUndefined()
  const next = render(wasm, { ...defaults, panel: 0, spacing: 192 })
  expect(next.screw).toBe(first.screw)
  expect(next.panel).toBeUndefined()
  const short = render(wasm, { ...defaults, directLength: 10, panel: 0 })
  expect(short.screw).not.toBe(first.screw)
  const auto = render(
    wasm,
    selectThread({ ...defaults, directLength: 10, panel: 0 }, "Ø 4")
  )
  expect(auto.screw).not.toBe(short.screw)
  expect(isClosedManifold(auto.screw)).toBe(true)
})
