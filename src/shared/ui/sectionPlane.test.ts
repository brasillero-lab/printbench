import * as THREE from "three"
import { describe, expect, it } from "vitest"

import {
  GEOMETRY_ROTATION,
  SECTION_EPS,
  SECTION_OFF,
  capLayout,
  displayPlane,
  keptRaycast,
  objectBounds,
  resolveSection,
  retains,
  sectionCrosses,
  sectionKey,
  sectionReducer,
  worldPlane,
  worldToDisplay,
  type SectionAxis,
  type SectionPlane,
  type SectionState,
} from "./sectionPlane"
import { SubtreeClipping } from "./Viewport"

const BOUNDS = { min: [-40, -20, 0] as [number, number, number], max: [40, 20, 24.8] as [number, number, number] }
const plane = (axis: SectionAxis, position: number, flip = false, bounds = BOUNDS): SectionPlane =>
  resolveSection({ enabled: true, settings: { axis, position, flip } }, bounds)!
const at = (axis: SectionAxis, v: number): [number, number, number] => (axis === "x" ? [v, 0, 5] : axis === "y" ? [0, v, 5] : [0, 0, v])

describe("section plane math", () => {
  it("keeps the lower side, or the upper one when flipped, cutting 0,002 mm before the position on each axis", () => {
    for (const axis of ["x", "y", "z"] as const) {
      const keepLow = plane(axis, 10)
      expect(retains(keepLow, at(axis, 9.997))).toBe(true)
      expect(retains(keepLow, at(axis, 9.999))).toBe(false)
      // No float flicker, no cap at its depth.
      expect(retains(keepLow, at(axis, 10))).toBe(false)
      const keepHigh = plane(axis, 10, true)
      expect(retains(keepHigh, at(axis, 10.003))).toBe(true)
      expect(retains(keepHigh, at(axis, 10.001))).toBe(false)
      expect(retains(keepHigh, at(axis, 10))).toBe(false)
      expect(retains(null, at(axis, 1e6))).toBe(true)
    }
  })

  it("the three.js plane keeps exactly what the predicate keeps (display and world space)", () => {
    const toWorld = new THREE.Matrix4().makeRotationX(-Math.PI / 2)
    for (const axis of ["x", "y", "z"] as const) {
      for (const flip of [false, true]) {
        const p = plane(axis, 3.5, flip)
        const display = displayPlane(p)
        const world = worldPlane(p)
        for (const v of [-30, 3.497, 3.4985, 3.5, 3.5015, 3.503, 18]) {
          const pt = at(axis, v)
          const kept = retains(p, pt)
          expect(display.distanceToPoint(new THREE.Vector3(...pt)) >= 0).toBe(kept)
          expect(world.distanceToPoint(new THREE.Vector3(...pt).applyMatrix4(toWorld)) >= 0).toBe(kept)
        }
      }
    }
  })

  it("maps to world space through the geometry group's rotation: display (x, y, z) is world (x, z, −y)", () => {
    const n = (p: THREE.Plane) => [p.normal.x, p.normal.y, p.normal.z].map((v) => Math.round(v * 1e9) / 1e9 + 0)
    // Keep x ≤ 10 − 0,002: normal −X, constant 9,998.
    const x = worldPlane(plane("x", 10))
    expect(n(x)).toEqual([-1, 0, 0])
    expect(x.constant).toBeCloseTo(9.998, 9)
    // Display −Y is world +Z; display −Z is world −Y.
    expect(n(worldPlane(plane("y", 5)))).toEqual([0, 0, 1])
    expect(n(worldPlane(plane("z", 5)))).toEqual([0, -1, 0])
    expect(worldToDisplay({ x: 1, y: 2, z: 3 }).map((v) => v + 0)).toEqual([1, -3, 2])
  })

  it("clamps to the displayed bounds when drawn and keeps the requested position for later bounds", () => {
    const state: SectionState = { enabled: true, settings: { axis: "x", position: 30, flip: false } }
    expect(resolveSection(state, { min: [-20, -20, 0], max: [20, 20, 10] })!.position).toBe(20)
    expect(resolveSection(state, BOUNDS)!.position).toBe(30)
    expect(resolveSection({ ...state, enabled: false }, BOUNDS)).toBeNull()
    expect(resolveSection(state, null)).toBeNull()
  })

  it("at the kept end of the bounds nothing is cut; at the other end everything is", () => {
    const solid = BOUNDS
    expect(sectionCrosses(plane("z", 24.8), solid)).toBe(false)
    expect(retains(plane("z", 24.8), [0, 0, 24.8])).toBe(true)
    expect(sectionCrosses(plane("x", -40, true), solid)).toBe(false)
    expect(retains(plane("x", -40, true), [-40, 0, 0])).toBe(true)
    expect(retains(plane("z", 0), [0, 0, 0])).toBe(false)
    expect(sectionCrosses(plane("z", 0), solid)).toBe(false)
  })
})

describe("section caps", () => {
  it("only objects the plane passes through get a cap; exploded offsets move their bounds", () => {
    const cube = new Float32Array([0, 0, 0, 10, 0, 0, 10, 10, 0, 0, 10, 10])
    const near = objectBounds(cube)!
    const far = objectBounds(cube, [30, 0, 0])!
    expect(far).toEqual({ min: [30, 0, 0], max: [40, 10, 10] })
    const p = plane("x", 35)
    expect(sectionCrosses(p, near)).toBe(false)
    expect(sectionCrosses(p, far)).toBe(true)
    // 35 − 0,002, 1 mm past the bounds, facing the removed side.
    const cap = capLayout(p, far)
    expect(cap.position[0]).toBeCloseTo(34.998, 9)
    expect(cap.position.slice(1)).toEqual([5, 5])
    const facing = new THREE.Vector3(0, 0, 1).applyQuaternion(new THREE.Quaternion(...cap.quaternion))
    expect(facing.x).toBeCloseTo(1, 9)
    expect([...cap.size].sort((a, b) => a - b)).toEqual([12, 12])
    // On Z it lies flat with the X and Y extents.
    expect(new THREE.Vector3(0, 0, 1).applyQuaternion(new THREE.Quaternion(...capLayout(plane("x", 35, true), far).quaternion)).x).toBeCloseTo(-1, 9)
    const z = capLayout(plane("z", 5), { min: [0, 0, 0], max: [80, 40, 10] })
    expect(z.size[0]).toBeCloseTo(82, 9)
    expect(z.size[1]).toBeCloseTo(42, 9)
  })

  it("at a seam between touching pieces only the kept piece is cut: no cap in front of a kept face", () => {
    const a = { min: [-10, 0, 0] as [number, number, number], max: [0, 10, 5] as [number, number, number] }
    const b = { min: [0, 0, 0] as [number, number, number], max: [10, 10, 5] as [number, number, number] }
    const bounds = { min: [-10, 0, 0] as [number, number, number], max: [10, 10, 5] as [number, number, number] }
    const keepA = plane("x", 0, false, bounds)
    expect([sectionCrosses(keepA, a), sectionCrosses(keepA, b)]).toEqual([true, false])
    // A's end face and B's start face (both at x = 0) are cut away: B is removed whole.
    expect(retains(keepA, [0, 5, 2])).toBe(false)
    expect(retains(keepA, [-SECTION_EPS - 1e-4, 5, 2])).toBe(true)
    const keepB = plane("x", 0, true, bounds)
    expect([sectionCrosses(keepB, a), sectionCrosses(keepB, b)]).toEqual([false, true])
  })
})

describe("section state", () => {
  const camRight = [200, -150, 120]
  it("turns on in the middle of X keeping the half away from the camera; off keeps the plane for the next time", () => {
    const on = sectionReducer(SECTION_OFF, { type: "toggle", bounds: BOUNDS, camera: camRight })
    expect(on).toEqual({ enabled: true, settings: { axis: "x", position: 0, flip: false } })
    expect(sectionReducer(SECTION_OFF, { type: "toggle", bounds: BOUNDS, camera: [-200, 0, 0] }).settings!.flip).toBe(true)
    const moved = sectionReducer(on, { type: "position", position: 12.345, bounds: BOUNDS })
    expect(moved.settings!.position).toBe(12.35)
    const off = sectionReducer(moved, { type: "toggle", bounds: BOUNDS, camera: camRight })
    expect(off).toEqual({ enabled: false, settings: { axis: "x", position: 12.35, flip: false } })
    expect(sectionReducer(off, { type: "toggle", bounds: BOUNDS, camera: [-200, 0, 0] })).toEqual({ ...off, enabled: true })
    expect(sectionReducer(SECTION_OFF, { type: "toggle", bounds: null, camera: null })).toBe(SECTION_OFF)
  })

  it("a new axis starts at its middle facing the camera; flip and positions clamp; a part change forgets it", () => {
    const on = sectionReducer(SECTION_OFF, { type: "toggle", bounds: BOUNDS, camera: [200, -150, 120] })
    const z = sectionReducer(on, { type: "axis", axis: "z", bounds: BOUNDS, camera: [200, -150, 120] })
    expect(z.settings).toEqual({ axis: "z", position: 12.4, flip: false })
    const fromBelow = sectionReducer(on, { type: "axis", axis: "z", bounds: BOUNDS, camera: [0, 0, -100] })
    expect(fromBelow.settings!.flip).toBe(true)
    expect(sectionReducer(z, { type: "flip" }).settings!.flip).toBe(true)
    expect(sectionReducer(z, { type: "position", position: 99, bounds: BOUNDS }).settings!.position).toBe(24.8)
    expect(sectionReducer(z, { type: "position", position: Number.NaN, bounds: BOUNDS })).toBe(z)
    expect(sectionReducer(z, { type: "reset" })).toBe(SECTION_OFF)
    expect(sectionKey(resolveSection(z, BOUNDS))).toBe("z:12.4:0")
    expect(sectionKey(null)).toBe("")
  })

  it("the ends of Float32 or irrational bounds are reached exactly: typed past them, typed as shown, or at the slider's end", () => {
    // Float32 noise on both ends; a 24,55147 mm Z span.
    const lid = { min: [-40, -20, 0.44999998807907104] as [number, number, number], max: [40, 20, 11.600000381469727] as [number, number, number] }
    const odd = { min: [-40, -20, 0] as [number, number, number], max: [40, 20, 24.55147] as [number, number, number] }
    const on = (_bounds: typeof lid, flip = false): SectionState => ({ enabled: true, settings: { axis: "z", position: 5, flip } })
    const atPos = (state: SectionState, position: number, bounds: typeof lid) => sectionReducer(state, { type: "position", position, bounds }).settings!.position
    // The panel's own "11,15" and anything within 0,005 mm of the end snap to it.
    for (const v of [99, 0.45 + 11.15, 11.596]) expect(atPos(on(lid), v, lid)).toBe(11.600000381469727)
    expect(atPos(on(odd), 24.55, odd)).toBe(24.55147)
    expect(atPos(on(odd), 24.545, odd)).toBe(24.55)
    // The bottom end, with the lower side kept: below it, or typed as 0.
    for (const v of [-3, 0.45, 0.452]) expect(atPos(on(lid, true), v, lid)).toBe(0.44999998807907104)
    // The plane sits past the bounds.
    const top = resolveSection(sectionReducer(on(lid), { type: "position", position: 0.45 + 11.15, bounds: lid }), lid)!
    expect(retains(top, [0, 0, 11.600000381469727])).toBe(true)
    expect(sectionCrosses(top, lid)).toBe(false)
    const bottom = resolveSection(sectionReducer(on(lid, true), { type: "position", position: 0.45, bounds: lid }), lid)!
    expect(retains(bottom, [0, 0, 0.44999998807907104])).toBe(true)
    expect(atPos(on(lid), 5.678, lid)).toBe(5.68)
  })
})

describe("keptRaycast", () => {
  const displayBox = (centre: [number, number, number], size: [number, number, number], section: SectionPlane | null) => {
    const group = new THREE.Group()
    group.rotation.set(...GEOMETRY_ROTATION)
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), new THREE.MeshBasicMaterial())
    mesh.position.set(...centre)
    mesh.raycast = keptRaycast(section)
    group.add(mesh)
    group.updateMatrixWorld(true)
    return mesh
  }
  /** Display −Z. */
  const down = (x: number, y: number) => {
    const r = new THREE.Raycaster()
    const o = new THREE.Vector3(x, y, 500).applyEuler(new THREE.Euler(...GEOMETRY_ROTATION))
    r.set(o, new THREE.Vector3(0, 0, -1).applyEuler(new THREE.Euler(...GEOMETRY_ROTATION)))
    return r
  }

  it("a hit on the cut-away part of a mesh never reaches R3F, so the kept one behind it gets the pointer", () => {
    const keepLeft = plane("x", 0)
    // Anchor kept; reaches 1,1 mm past the plane.
    const handle = displayBox([-0.5, 0, 20], [3.2, 2.2, 2.2], keepLeft)
    expect(down(-1, 0).intersectObject(handle)).toHaveLength(1)
    expect(down(0.8, 0).intersectObject(handle)).toHaveLength(0)
    expect(displayBox([-0.5, 0, 20], [3.2, 2.2, 2.2], null).raycast).toBe(THREE.Mesh.prototype.raycast)
    // Along that ray R3F gets the rear strip first and only.
    const sideways = plane("y", 0, true, { min: [-40, -40, 0], max: [40, 40, 25] })
    const front = displayBox([0, -20, 20], [30, 4, 3.4], sideways)
    const crossing = displayBox([0, 0, 20], [30, 4, 3.4], sideways)
    const rear = displayBox([0, 20, 20], [30, 4, 3.4], sideways)
    const r = new THREE.Raycaster()
    r.set(new THREE.Vector3(0, -100, 20).applyEuler(new THREE.Euler(...GEOMETRY_ROTATION)), new THREE.Vector3(0, 1, 0).applyEuler(new THREE.Euler(...GEOMETRY_ROTATION)))
    expect(r.intersectObjects([front, crossing, rear]).map((h) => h.object)).toEqual([rear])
    const unfiltered = [front, crossing, rear].map((m) => displayBox(m.position.toArray() as [number, number, number], [30, 4, 3.4], null))
    expect(r.intersectObjects(unfiltered).map((h) => unfiltered.findIndex((m) => m === h.object))).toEqual([0, 1, 2])
  })
})

describe("overlay clipping", () => {
  it("is applied when the plane changes or something mounts anywhere under the overlays, and not walked otherwise", () => {
    const root = new THREE.Group()
    const a = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial())
    root.add(a)
    const clipping = new SubtreeClipping()
    const off: THREE.Plane[] = []
    clipping.update(root, off)
    expect(clipping.walks).toBe(1)
    for (let i = 0; i < 5; i++) clipping.update(root, off)
    expect(clipping.walks).toBe(1)
    const on = [new THREE.Plane(new THREE.Vector3(1, 0, 0), 0)]
    clipping.update(root, on)
    expect(a.material.clippingPlanes).toBe(on)
    // An overlay mounted later, deep in an existing group, with a material list.
    const inner = new THREE.Group()
    root.add(inner)
    clipping.update(root, on)
    const late = new THREE.Mesh(new THREE.BufferGeometry(), [new THREE.MeshBasicMaterial(), new THREE.MeshBasicMaterial()])
    inner.add(late)
    clipping.update(root, on)
    expect(late.material.map((m) => m.clippingPlanes)).toEqual([on, on])
    const walks = clipping.walks
    clipping.update(root, on)
    expect(clipping.walks).toBe(walks)
    clipping.update(root, off)
    expect([a.material.clippingPlanes, ...late.material.map((m) => m.clippingPlanes)]).toEqual([off, off, off])
  })

  it("stops watching a removed subtree and, once disposed, the whole root", () => {
    const root = new THREE.Group()
    const inner = new THREE.Group()
    const deep = new THREE.Group()
    inner.add(deep)
    root.add(inner)
    const clipping = new SubtreeClipping()
    const on = [new THREE.Plane(new THREE.Vector3(1, 0, 0), 0)]
    clipping.update(root, on)
    const walks = clipping.walks
    // Detached, the subtree's own additions no longer mark the scope.
    root.remove(inner)
    clipping.update(root, on)
    expect(clipping.walks).toBe(walks)
    deep.add(new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial()))
    inner.add(new THREE.Group())
    clipping.update(root, on)
    expect(clipping.walks).toBe(walks)
    root.add(inner)
    clipping.update(root, on)
    expect(clipping.walks).toBe(walks + 1)
    const late = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial())
    deep.add(late)
    clipping.update(root, on)
    expect(late.material.clippingPlanes).toBe(on)
    // No listener is left anywhere under the root (three keeps them in `_listeners`).
    clipping.dispose(root)
    let listeners = 0
    root.traverse((o) => {
      listeners += Object.values((o as unknown as { _listeners?: Record<string, unknown[]> })._listeners ?? {}).reduce((n, l) => n + l.length, 0)
    })
    expect(listeners).toBe(0)
    // The walks so far: back, then `late`.
    clipping.update(root, on)
    expect(clipping.walks).toBe(walks + 3)
  })
})
