import { describe, expect, it } from "vitest"

import {
  computeLabelBasis,
  computeSplitLine,
  computeUnsplitLabelPosition,
  dimensionFrontClearance,
  dimensionLabelHeight,
  dimensionLineOffset,
  type Bounds3,
  type DimAxis,
} from "./DimensionOverlay"
import { GIZMO_AXIS_COLORS, GIZMO_GEOMETRY_LABELS, frontMarkerLayout, partPosition } from "./Viewport"

function dot(a: readonly [number, number, number], b: readonly [number, number, number]): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

function det3(r: readonly [number, number, number], u: readonly [number, number, number], n: readonly [number, number, number]): number {
  return (
    r[0] * (u[1] * n[2] - u[2] * n[1]) -
    r[1] * (u[0] * n[2] - u[2] * n[0]) +
    r[2] * (u[0] * n[1] - u[1] * n[0])
  )
}

describe("DimensionOverlay inline 3D math", () => {
  it("splits a dimension line symmetrically around its midpoint when space permits", () => {
    const segs = computeSplitLine([0, -10, 0], [100, -10, 0], 20)
    expect(segs).toHaveLength(2)
    expect(segs[0]).toEqual([
      [0, -10, 0],
      [40, -10, 0],
    ])
    expect(segs[1]).toEqual([
      [60, -10, 0],
      [100, -10, 0],
    ])
  })

  it("keeps the line intact when the span is too narrow for a gap", () => {
    expect(computeSplitLine([0, 0, 0], [10, 0, 0], 12)).toEqual([[[0, 0, 0], [10, 0, 0]]])
    expect(computeSplitLine([0, 0, 0], [100, 0, 0], 0)).toEqual([[[0, 0, 0], [100, 0, 0]]])
  })

  it("produces a right-handed orthonormal basis facing the camera without mirroring on every axis and view", () => {
    const views: { name: string; pos: [number, number, number]; right: [number, number, number]; up: [number, number, number] }[] = [
      { name: "front 3/4", pos: [120, -150, 110], right: [0.78, 0.62, 0], up: [-0.34, 0.43, 0.84] },
      { name: "rear 3/4", pos: [-120, 150, 110], right: [-0.78, -0.62, 0], up: [0.34, -0.43, 0.84] },
      { name: "top", pos: [0, -0.01, 200], right: [1, 0, 0], up: [0, 1, 0] },
      { name: "bottom", pos: [0, -0.01, -200], right: [1, 0, 0], up: [0, -1, 0] },
    ]
    const axes: DimAxis[] = ["x", "y", "z"]
    for (const v of views) {
      for (const axis of axes) {
        const b = computeLabelBasis(axis, [0, 0, 0], v.pos, v.right, v.up)
        expect(Math.hypot(...b.right), `${v.name} ${axis} right`).toBeCloseTo(1, 5)
        expect(Math.hypot(...b.up), `${v.name} ${axis} up`).toBeCloseTo(1, 5)
        expect(Math.hypot(...b.normal), `${v.name} ${axis} normal`).toBeCloseTo(1, 5)
        expect(dot(b.right, b.up)).toBeCloseTo(0, 5)
        expect(dot(b.right, b.normal)).toBeCloseTo(0, 5)
        expect(dot(b.up, b.normal)).toBeCloseTo(0, 5)
        expect(det3(b.right, b.up, b.normal), `${v.name} ${axis} det`).toBeCloseTo(1, 5)
        // Normal must never face away from the camera.
        expect(dot(b.normal, v.pos), `${v.name} ${axis} faces camera`).toBeGreaterThanOrEqual(-1e-3)
        // Horizontal text along X/Y must never read backwards relative to camera right.
        if (axis !== "z") {
          expect(dot(b.right, v.right), `${v.name} ${axis} readable L-to-R`).toBeGreaterThanOrEqual(-1e-3)
        }
      }
    }
  })
})

describe("Viewport partPosition (drawer close reset)", () => {
  it("returns explicit [0, 0, 0] when offset is undefined so R3F resets moved meshes back to origin", () => {
    expect(partPosition([0, -80, 0])).toEqual([0, -80, 0])
    expect(partPosition(undefined)).toEqual([0, 0, 0])
  })
})

describe("DimensionOverlay clearance and Viewport gizmo alignment", () => {
  it("offsets unsplit labels past the tick and half the label extent", () => {
    const zPos = computeUnsplitLabelPosition("z", [50, -10, 2.5], [1, 0, 0], 14, 5, 2)
    expect(zPos[0]).toBeGreaterThanOrEqual(50 + 2 + 7)
    const xPos = computeUnsplitLabelPosition("x", [0, -10, 0], [0, -1, 0], 14, 5, 2)
    expect(xPos[1]).toBeLessThanOrEqual(-10 - 2 - 2.5)
  })

  it("shifts the FRENTE marker below the X dimension label so they never overlap", () => {
    const binBounds: Bounds3 = { min: [-41.75, -20.75, 0], max: [41.75, 20.75, 24.8] }
    const dimBottomY = binBounds.min[1] - dimensionLineOffset(binBounds) - dimensionLabelHeight(binBounds) / 2
    const markerWithDims = frontMarkerLayout(binBounds, dimensionFrontClearance(binBounds))
    expect(markerWithDims.maxY).toBeLessThan(dimBottomY)
  })

  it("aligns GizmoViewport labels and CAD axis colors with geometry Z-up under [-PI/2, 0, 0]", () => {
    expect(GIZMO_GEOMETRY_LABELS).toEqual(["X", "Z", "−Y"])
    // Index 0 = X (red), index 1 = world +Y = geo +Z (blue), index 2 = world +Z = geo -Y (green).
    expect(GIZMO_AXIS_COLORS.light).toEqual(["#dc2626", "#2563eb", "#16a34a"])
    expect(GIZMO_AXIS_COLORS.dark).toEqual(["#f87171", "#60a5fa", "#4ade80"])
  })
})
