import * as THREE from "three"
import { shownText } from "@/tools/gridfinity/core/textTesting"
import { describe, expect, it } from "vitest"

import { mapCutoutDrag, pointerGeoRay, projectGeoToClient, type CutoutView, type GeoRay } from "./CutoutOverlay"
import { DragController } from "@/shared/ui/dragSession"
import {
  RESIZE_AXIS_COLORS,
  geoViewForward,
  keptResizeHover,
  pickResizeHandle,
  pointerOnVerticalPlane,
  resizeHandleColor,
  resizeHandleRotation,
  resizeHandleShown,
  resizeViewChanged,
  resizeViewKey,
  shownResizeHover,
} from "./ResizeOverlay"
import {
  MIN_HEIGHT_VIEW_TILT_DEG,
  MIN_RESIZE_STEP_PX,
  RESIZE_DRAG_POLICY,
  applyBinResize,
  binResizeModel,
  commitResize,
  resizeCorner,
  resizeFrameBounds,
  resizeGrip,
  resizeHandleUsable,
  resizeHandles,
  resizeRelease,
  resizeStepPx,
  resizeTop,
  resizeTravel,
  type ResizeGesture,
  type ResizeHandleSpec,
} from "./resizeHandles"
import { GEOMETRY_ROTATION, resolveSection } from "@/shared/ui/sectionPlane"
import { computeCameraPose } from "@/shared/ui/Viewport"
import { historyReducer, type State } from "@/shared/ui/useHistory"
import { DEFAULT_BIN, binEnvelope, cavityContext, limitFloorToHeight, pruneCompartmentOverrides, withHeightMode, withHeightUnits, type BinParams } from "@/tools/gridfinity/core/bin"
import { compartments, splitEqual, walls, withIds } from "@/tools/gridfinity/core/layout"
import { DEFAULT_POCKET_ITEM } from "@/tools/gridfinity/core/pockets"
import { DEFAULT_BED_AREA } from "@/shared/bed/bedArea"
import { binEditKey } from "@/tools/gridfinity/core/project/binRules"
import { analyze } from "@/tools/gridfinity/core/project/rules"

/** Outer 83,5 × 83,5 mm; rim at 21 + 3,8 = 24,8 mm (4,4 lip, flat top). */
const BIN: BinParams = { ...DEFAULT_BIN, cellsX: 2, cellsY: 2, heightUnits: 3 }
const handle = (bin: BinParams, key: ResizeHandleSpec["key"]) => resizeHandles(binResizeModel(bin)).find((h) => h.key === key)!

/** 2 px per mm, looking straight down. */
const TOP_PROJECT = (p: readonly number[]): [number, number] => [300 + 2 * p[0], 300 - 2 * p[1]]
const downAt = (x: number, y: number): GeoRay => ({ origin: [x, y, 500], dir: [0, 0, -1] })
const DOWN = [0, 0, -1]
const AHEAD = [0, 1, 0]
const TILTED = [0, Math.sin(Math.PI / 6), -Math.cos(Math.PI / 6)]

function dragFromAbove(bin: BinParams, key: ResizeHandleSpec["key"], dx: number, dy: number): number {
  const m = binResizeModel(bin)
  const h = handle(bin, key)
  const [x, y] = h.position
  const grip = resizeGrip(downAt(x, y), TOP_PROJECT([x, y]), TOP_PROJECT, h, resizeTop(m), m.step(h.axis), DOWN)!
  expect(grip.mapping.kind).toBe("plane")
  const du = resizeTravel(grip, h, resizeTop(m), downAt(x + dx, y + dy), TOP_PROJECT([x + dx, y + dy]), TOP_PROJECT)!
  return m.snap(h.axis, m.values[h.axis], du)
}

describe("resize handles: where they sit and how they snap", () => {
  it("sit at the four face midpoints of the envelope, at the rim; ±X are the width, ±Y the depth", () => {
    const m = binResizeModel({ ...BIN, cellsX: 3 })
    // 42n − 0,5: 125,5 × 83,5 mm; rim = body 3 × 7 + lip as built 3,8.
    expect(resizeTop(m)).toBeCloseTo(24.8, 9)
    expect(resizeHandles(m).map((h) => [h.key, h.position, shownText(h.label)])).toEqual([
      ["x+", [62.75, 0], "Redimensionar largura"],
      ["x-", [-62.75, 0], "Redimensionar largura"],
      ["y+", [0, 41.75], "Redimensionar profundidade"],
      ["y-", [0, -41.75], "Redimensionar profundidade"],
      // Body top (21 mm, under the lip) at the front-right corner.
      ["z+", [62.75, -41.75], "Redimensionar altura"],
    ])
    expect(resizeHandles(binResizeModel({ ...BIN, cellsX: Number.NaN })).map((h) => h.key)).toEqual(["y+", "y-"])
    expect(shownText(m.readout([3, 2, 3], 0))).toBe("3 × 2 u · 125,5 × 83,5 mm")
    expect(shownText(m.readout([7 / 3, 0.25, 3], 1))).toBe("2,33 × 0,25 u · 97,5 × 10 mm")
  })

  it("keep the part centred: 21 mm outward on either face is one grid unit (42 mm) on the whole width, on whole feet", () => {
    const outer = (cells: number) => 42 * cells - 0.5
    // Whole feet: 21 mm out → 3 u (125,5 mm); 21 mm in → 1 u (41,5 mm).
    expect(outer(dragFromAbove(BIN, "x+", 21, 0))).toBe(125.5)
    expect(outer(dragFromAbove(BIN, "x-", -21, 0))).toBe(125.5)
    expect(outer(dragFromAbove(BIN, "x+", -21, 0))).toBe(41.5)
    expect(outer(dragFromAbove(BIN, "x-", 21, 0))).toBe(41.5)
    expect(outer(dragFromAbove(BIN, "y+", 30, 42))).toBe(167.5)
    expect(outer(dragFromAbove(BIN, "y-", 0, -42))).toBe(167.5)
    // 10 mm out = 2,48 u → 2; 10,6 mm = 2,505 u → 3.
    expect(dragFromAbove(BIN, "x+", 10, 0)).toBe(2)
    expect(dragFromAbove(BIN, "x+", 10.6, 0)).toBe(3)
    expect(dragFromAbove(BIN, "x+", -200, 0)).toBe(1)
  })

  it("snap to the foot subdivision: half, third and quarter feet (outer 42n − 0,5 mm), one foot at least", () => {
    const outer = (cells: number) => Math.round((42 * cells - 0.5) * 1e9) / 1e9
    const k = (footDivision: number): BinParams => ({ ...BIN, footDivision })
    // ½: 10,5 mm out → 2,5 u = 104,5 mm; 31,5 mm in → ½ u = 20,5 mm, the minimum.
    expect(outer(dragFromAbove(k(2), "x+", 10.5, 0))).toBe(104.5)
    expect(outer(dragFromAbove(k(2), "x-", 31.5, 0))).toBe(20.5)
    expect(outer(dragFromAbove(k(2), "y-", 0, 200))).toBe(20.5)
    // ⅓: 7 mm out → 2⅓ u = 97,5 mm; 35 mm in → ⅓ u = 13,5 mm, the minimum.
    expect(outer(dragFromAbove(k(3), "x+", 7, 0))).toBe(97.5)
    expect(outer(dragFromAbove(k(3), "x-", 35, 0))).toBe(13.5)
    expect(outer(dragFromAbove(k(3), "x-", 100, 0))).toBe(13.5)
    // ¼: 5,25 mm out → 2¼ u = 94 mm; −Y 15,75 mm out → 2¾ u = 115 mm; far in → ¼ u = 10 mm.
    expect(outer(dragFromAbove(k(4), "x+", 5.25, 0))).toBe(94)
    expect(outer(dragFromAbove(k(4), "y-", 0, -15.75))).toBe(115)
    expect(outer(dragFromAbove(k(4), "y+", 0, -100))).toBe(10)
    expect(dragFromAbove(k(3), "x+", 7, 0)).toBe(7 / 3)
  })

  it("keep an off-grid stored size until the pointer travels (the sidebar's rule only applies to a change)", () => {
    const m = binResizeModel({ ...BIN, cellsX: 2.2 })
    expect(m.snap(0, 2.2, 0)).toBe(2.2)
    expect(m.snap(0, 2.2, 0.5)).toBe(2)
  })
})

describe("resize handles: the pointer mapping", () => {
  it("edge-on, the screen projection of the axis carries the drag; an axis seen end-on is suppressed", () => {
    const bin = { ...BIN, cellsX: 3 }
    const m = binResizeModel(bin)
    // Looking along +Y: X runs 3 px per mm across the screen, Y not at all.
    const side = (x: number): GeoRay => ({ origin: [x, -400, resizeTop(m)], dir: [0, 1, 0] })
    const project = (p: readonly number[]): [number, number] => [700 + 3 * p[0], 400 - 3 * p[2]]
    const right = handle(bin, "x+")
    const g = resizeGrip(side(62.75), project([62.75, 0, resizeTop(m)]), project, right, resizeTop(m), m.step(0), AHEAD)!
    expect(g.mapping).toMatchObject({ kind: "screen", axis: "u" })
    // 63 px = 21 mm = one unit more: 167,5 mm.
    const du = resizeTravel(g, right, resizeTop(m), null, [700 + 3 * 62.75 + 63, 400 - 3 * resizeTop(m)], project)!
    expect(du).toBeCloseTo(21, 9)
    expect(42 * m.snap(0, 3, du) - 0.5).toBe(167.5)
    expect(resizeGrip(side(0), project([0, 41.75, resizeTop(m)]), project, handle(bin, "y+"), resizeTop(m), m.step(1), AHEAD)).toBeNull()
    expect(resizeGrip(side(0), project([0, -41.75, resizeTop(m)]), project, handle(bin, "y-"), resizeTop(m), m.step(1), AHEAD)).toBeNull()
  })

  it("a step shorter than 6 px on screen is not offered; a longer one is", () => {
    const m = binResizeModel(BIN)
    const h = handle(BIN, "y+")
    // One whole-foot step is 21 mm of handle travel.
    const tilted = (s: number) => (p: readonly number[]): [number, number] => [300 + 3 * p[0], 300 - s * p[1] - 3 * p[2]]
    const ray: GeoRay = { origin: [0, -400, resizeTop(m)], dir: [0, 1, 0] }
    expect(MIN_RESIZE_STEP_PX).toBe(6)
    expect(resizeGrip(ray, [300, 300], tilted(5.9 / 21), h, resizeTop(m), m.step(1), AHEAD)).toBeNull()
    expect(resizeGrip(ray, [300, 300], tilted(6.1 / 21), h, resizeTop(m), m.step(1), AHEAD)).not.toBeNull()
    // Quarter feet: a step is 5,25 mm, so the same view needs four times the scale.
    const q = binResizeModel({ ...BIN, footDivision: 4 })
    expect(resizeGrip(ray, [300, 300], tilted(6.1 / 21), h, resizeTop(q), q.step(1), AHEAD)).toBeNull()
  })

  it("in a real side view (perspective camera at the rim's height), X is usable and Y is suppressed", () => {
    const bin = { ...BIN, cellsX: 3 }
    const m = binResizeModel(bin)
    const camera = new THREE.PerspectiveCamera(35, 1400 / 850, 1, 5000)
    camera.position.set(0, resizeTop(m), 300)
    camera.lookAt(0, resizeTop(m), 0)
    camera.updateMatrixWorld()
    const view: CutoutView = { camera, groupMatrixWorld: new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...GEOMETRY_ROTATION)), rect: { left: 0, top: 0, width: 1400, height: 850 } }
    const project = (p: [number, number, number]) => {
      const v = new THREE.Vector3(...p).applyMatrix4(view.groupMatrixWorld).project(camera)
      return [((v.x + 1) / 2) * 1400, ((1 - v.y) / 2) * 850] as [number, number]
    }
    const x = handle(bin, "x+")
    const y = handle(bin, "y-")
    const rayAt = (p: [number, number, number]): GeoRay => {
      const d = new THREE.Vector3(p[0], p[1] + 300, p[2] - resizeTop(m)).normalize()
      return { origin: [0, -300, resizeTop(m)], dir: [d.x, d.y, d.z] }
    }
    const xa: [number, number, number] = [x.position[0], x.position[1], resizeTop(m)]
    const ya: [number, number, number] = [y.position[0], y.position[1], resizeTop(m)]
    expect(resizeGrip(rayAt(xa), project(xa), project, x, resizeTop(m), m.step(0), geoViewForward(view))?.mapping.kind).toBe("screen")
    expect(resizeGrip(rayAt(ya), project(ya), project, y, resizeTop(m), m.step(1), geoViewForward(view))).toBeNull()
  })
})

function perspectiveView(eye: [number, number, number], at: [number, number, number]): CutoutView {
  const camera = new THREE.PerspectiveCamera(35, 1400 / 850, 1, 5000)
  aim(camera, eye, at)
  return { camera, groupMatrixWorld: new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...GEOMETRY_ROTATION)), rect: { left: 0, top: 0, width: 1400, height: 850 } }
}
/** Geometry (x, y, z) is world (x, z, −y). */
function aim(camera: THREE.PerspectiveCamera, eye: [number, number, number], at: [number, number, number]) {
  camera.position.set(eye[0], eye[2], -eye[1])
  camera.up.set(0, 1, 0)
  if (eye[0] === at[0] && eye[1] === at[1]) camera.up.set(0, 0, -1)
  camera.lookAt(at[0], at[2], -at[1])
  camera.updateMatrixWorld()
}

describe("resize handles: moves the mapping cannot use keep the last valid size", () => {
  it("a drag towards the horizon never runs away: the plane hit does, the travel stops while a step is still seen", () => {
    const m = binResizeModel(BIN)
    const view = perspectiveView([0, -300, 80], [0, 0, 24.8])
    const project = (p: [number, number, number]) => projectGeoToClient(view, p)
    const sweep = (key: ResizeHandleSpec["key"], sideways: number) => {
      const h = handle(BIN, key)
      const press = project([h.position[0], h.position[1], resizeTop(m)])!
      const grip = resizeGrip(pointerGeoRay(view, ...press)!, press, project, h, resizeTop(m), m.step(h.axis), geoViewForward(view))!
      expect(grip.mapping.kind).toBe("plane")
      let raw = 0
      let kept = 0
      for (let dy = 1; dy < 900; dy++) {
        const p: [number, number] = [press[0] + sideways * dy, press[1] - dy]
        const ray = pointerGeoRay(view, ...p)
        const hit = ray && mapCutoutDrag(grip.mapping, { origin: [0, 0, 0], uAxis: [h.dir[0], h.dir[1], 0] }, { u: grip.startU, z: resizeTop(m) }, ray, p)
        if (hit) raw = Math.max(raw, m.snap(h.axis, 2, hit.u - grip.startU))
        const du = resizeTravel(grip, h, resizeTop(m), ray, p, project)
        if (du !== null) kept = Math.max(kept, m.snap(h.axis, 2, du))
      }
      return { raw, kept }
    }
    const far = sweep("y+", 0)
    expect(far.raw).toBeGreaterThan(1000)
    expect(far.kept).toBeLessThanOrEqual(10)
    const side = sweep("x+", 0.6)
    expect(side.raw).toBeGreaterThan(1000)
    expect(side.kept).toBeLessThanOrEqual(7)
  })

  it("a ray grazing the handles' plane is refused on every move, not only at the press", () => {
    const m = binResizeModel(BIN)
    const h = handle(BIN, "x+")
    const grip = resizeGrip(downAt(41.75, 0), TOP_PROJECT([41.75, 0]), TOP_PROJECT, h, resizeTop(m), m.step(0), DOWN)!
    // |cos| 0,07 then 0,09 against the plane's normal (GRAZING_DOT is 0,08).
    const slanted = (dz: number): GeoRay => {
      const d: [number, number, number] = [Math.sqrt(1 - dz * dz), 0, -dz]
      return { origin: [51.75 - 100 * d[0], 0, resizeTop(m) + 100 * dz], dir: d }
    }
    const pointer = TOP_PROJECT([51.75, 0])
    expect(resizeTravel(grip, h, resizeTop(m), slanted(0.07), pointer, TOP_PROJECT)).toBeNull()
    expect(resizeTravel(grip, h, resizeTop(m), slanted(0.09), pointer, TOP_PROJECT)).toBeCloseTo(10, 9)
  })

  it("a usable press always shrinks: the step's screen length is checked only for travel past the press (re-check)", () => {
    // Quarter feet: a step is 5,25 mm. Screen y = 300 − 410·ln((y + 400) / 400), so a step spans fewer px farther +Y.
    const bin = { ...BIN, footDivision: 4 }
    const m = binResizeModel(bin)
    const h = handle(bin, "y-")
    const project = (p: readonly number[]): [number, number] => [300 + 2 * p[0], 300 - 410 * Math.log((p[1] + 400) / 400)]
    const at = (y: number) => project([0, y])
    // One step out spans 410·ln(358,25 / 353) = 6,05 px.
    const grip = resizeGrip(downAt(0, -41.75), at(-41.75), project, h, resizeTop(m), m.step(1), DOWN)!
    expect(grip).not.toBeNull()
    // One step in spans 410·ln(363,5 / 358,25) = 5,96 px, under the 6 px rule: still allowed.
    const inward = resizeTravel(grip, h, resizeTop(m), downAt(0, -36.5), at(-36.5), project)!
    expect(inward).toBeCloseTo(-5.25, 9)
    expect(m.snap(1, 2, inward)).toBe(1.75)
    // Two steps in: 5,88 px; one step out: 6,14 px.
    expect(m.snap(1, 2, resizeTravel(grip, h, resizeTop(m), downAt(0, -31.25), at(-31.25), project)!)).toBe(1.5)
    expect(m.snap(1, 2, resizeTravel(grip, h, resizeTop(m), downAt(0, -47), at(-47), project)!)).toBe(2.25)
    expect(resizeTravel(grip, h, resizeTop(m), downAt(0, 58.25), at(-36.5), project)).toBeNull()
  })

  it("a hit far past what the pointer travelled on screen is a jump, refused", () => {
    const m = binResizeModel(BIN)
    const h = handle(BIN, "x+")
    const grip = resizeGrip(downAt(41.75, 0), TOP_PROJECT([41.75, 0]), TOP_PROJECT, h, resizeTop(m), m.step(0), DOWN)!
    // The pointer moved 10 mm at the press's rate; the ray says 50 mm (≤ 4 · 10 + 21: kept) or 100 mm (a jump).
    const pointer = TOP_PROJECT([51.75, 0])
    expect(resizeTravel(grip, h, resizeTop(m), downAt(91.75, 0), pointer, TOP_PROJECT)).toBeCloseTo(50, 9)
    expect(resizeTravel(grip, h, resizeTop(m), downAt(141.75, 0), pointer, TOP_PROJECT)).toBeNull()
  })

  it("any view change since the press cancels the gesture; a render that only refreshes the matrices does not (re-check)", () => {
    const view = perspectiveView([0, 0, 400], [0, 0, 0])
    const camera = view.camera as THREE.PerspectiveCamera
    const atPress = resizeViewKey(view)
    camera.updateMatrixWorld(true)
    expect(resizeViewChanged(atPress, resizeViewKey(view))).toBe(false)
    // A camera fit sets the position before the next render updates the matrices.
    camera.position.set(0, -400, 0)
    expect(resizeViewChanged(atPress, resizeViewKey(view))).toBe(true)
    aim(camera, [0, 0, 400], [0, 0, 0])
    expect(resizeViewChanged(atPress, resizeViewKey(view))).toBe(false)
    aim(camera, [0, 0, 400], [30, 0, 0])
    expect(resizeViewChanged(atPress, resizeViewKey(view))).toBe(true)
    aim(camera, [0, 0, 400], [0, 0, 0])
    camera.aspect = 1000 / 850
    camera.updateProjectionMatrix()
    expect(resizeViewChanged(atPress, resizeViewKey(view))).toBe(true)
    camera.aspect = 1400 / 850
    camera.updateProjectionMatrix()
    expect(resizeViewChanged(atPress, resizeViewKey(view))).toBe(false)
    expect(resizeViewChanged(atPress, resizeViewKey({ ...view, rect: { left: 0, top: 0, width: 1000, height: 850 } }))).toBe(true)
    expect(resizeViewChanged(atPress, resizeViewKey({ ...view, rect: { left: 0, top: 40, width: 1400, height: 850 } }))).toBe(true)
  })

  it("the view buttons frame the requested size with the shown mesh (an over-budget size keeps the old mesh)", () => {
    const shown = { min: [-41.75, -41.75, 0] as [number, number, number], max: [41.75, 41.75, 24.8] as [number, number, number] }
    // 20 × 2 requested (839,5 × 83,5 mm) over the 2 × 2 mesh.
    expect(resizeFrameBounds(shown, binResizeModel({ ...BIN, cellsX: 20 }))).toEqual({ min: [-419.75, -41.75, 0], max: [419.75, 41.75, 24.8] })
    expect(resizeFrameBounds(shown, binResizeModel({ ...BIN, cellsX: 1, cellsY: 1 }))).toEqual(shown)
    expect(resizeFrameBounds(null, binResizeModel({ ...BIN, cellsX: 1, cellsY: 1 }))).toEqual({ min: [-20.75, -20.75, 0], max: [20.75, 20.75, 24.8] })
    expect(resizeFrameBounds(shown, binResizeModel({ ...BIN, cellsX: Number.NaN }))).toBe(shown)
  })
})

describe("resize handles under the section plane", () => {
  const bounds = { min: [-41.75, -41.75, 0] as [number, number, number], max: [41.75, 41.75, 24.8] as [number, number, number] }
  const view: CutoutView = {
    // 2 px per mm: client = (300 + 2x, 300 − 2y).
    camera: (() => {
      const c = new THREE.OrthographicCamera(-150, 150, 150, -150, 0.1, 2000)
      c.position.set(0, 500, 0)
      c.up.set(0, 0, -1)
      c.lookAt(0, 0, 0)
      c.updateMatrixWorld()
      return c
    })(),
    groupMatrixWorld: new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...GEOMETRY_ROTATION)),
    rect: { left: 0, top: 0, width: 600, height: 600 },
  }
  const slots = resizeHandles(binResizeModel(BIN))
  const z = 24.8

  it("a handle whose anchor is cut away is neither shown nor picked; flipped, it is back", () => {
    const keepLeft = resolveSection({ enabled: true, settings: { axis: "x", position: 30, flip: false } }, bounds)
    const shown = slots.map((h) => resizeHandleShown(h, true, z, keepLeft))
    expect(shown).toEqual([false, true, true, true, false])
    // The +X anchor (41,75 mm) is at client x 383,5.
    expect(pickResizeHandle(view, slots, shown, z, 383.5, 300, "mouse", keepLeft)).toBeNull()
    const keepRight = resolveSection({ enabled: true, settings: { axis: "x", position: 30, flip: true } }, bounds)
    const back = slots.map((h) => resizeHandleShown(h, true, z, keepRight))
    expect(pickResizeHandle(view, slots, back, z, 383.5, 300, "mouse", keepRight)).toBe(0)
    expect(pickResizeHandle(view, slots, slots.map(() => true), z, 216.5, 300, "mouse", null)).toBe(1)
  })

  it("the pick radius around a kept handle never reaches across the plane: the point under the pointer decides", () => {
    // Keep x ≤ 42: the +X anchor (41,75) is kept, the plane 0,5 px past it on screen.
    const plane = resolveSection({ enabled: true, settings: { axis: "x", position: 42, flip: false } }, { ...bounds, max: [60, 41.75, 24.8] })
    const shown = slots.map((h) => resizeHandleShown(h, true, z, plane))
    expect(shown[0]).toBe(true)
    // 3 px left (x = 40,25 mm) grabs; 3 px right (x = 43,25 mm, removed) does not, within the 10 px radius.
    expect(pickResizeHandle(view, slots, shown, z, 380.5, 300, "mouse", plane)).toBe(0)
    expect(pickResizeHandle(view, slots, shown, z, 386.5, 300, "mouse", plane)).toBeNull()
    // Touch reaches 22 px: 18 px left still grabs, a mouse does not.
    expect(pickResizeHandle(view, slots, shown, z, 365.5, 300, "touch", plane)).toBe(0)
    expect(pickResizeHandle(view, slots, shown, z, 365.5, 300, "mouse", plane)).toBeNull()
  })

  it("an unusable axis hides its handles", () => {
    expect(resizeHandleShown(slots[2], false, z, null)).toBe(false)
    expect(resizeHandleShown(null, true, z, null)).toBe(false)
  })

  it("a hover lasts only while its handle is usable and shown, and the height's only while its corner stays", () => {
    const all = { "x+": true, "x-": true, "y+": true, "y-": true, "z+": true }
    const hz = { key: "z+" as const, cursor: "ns-resize" }
    const hx = { key: "x+" as const, cursor: "ew-resize" }
    expect(keptResizeHover(hz, all, true)).toBeNull()
    expect(keptResizeHover(hx, all, true)).toBe(hx)
    expect(keptResizeHover(hz, all, false)).toBe(hz)
    expect(keptResizeHover(hz, { ...all, "z+": false }, false)).toBeNull()
    expect(keptResizeHover(hx, { ...all, "z+": false }, false)).toBe(hx)
    expect(shownResizeHover(hz, [true, true, true, true, false])).toBeNull()
    expect(shownResizeHover(hx, [true, true, true, true, false])).toBe(hx)
    expect(shownResizeHover(null, [true, true, true, true, true])).toBeNull()
  })
})

function editor(params: BinParams) {
  let h: State<BinParams> = { past: [], present: params, future: [], base: undefined, lastKey: undefined, lastAt: 0 }
  const keys: (string | undefined)[] = []
  let now = 0
  const dispatch = (a: Parameters<typeof historyReducer<BinParams>>[1]) => (h = historyReducer(h, a))
  const set = (update: (p: BinParams) => BinParams, mergeKey?: string) => {
    keys.push(binEditKey(mergeKey))
    dispatch({ type: "set", update: (p) => pruneCompartmentOverrides(update(p)), mergeKey, at: now })
  }
  const history = { begin: () => dispatch({ type: "begin" }), commit: () => dispatch({ type: "commit" }) }
  return {
    get h() {
      return h
    },
    keys,
    set,
    history,
    tick: (ms: number) => (now += ms),
    undo: () => dispatch({ type: "undo" }),
    redo: () => dispatch({ type: "redo" }),
  }
}

function gesture(ed: ReturnType<typeof editor>, g: ResizeGesture, currentRevision: () => number) {
  const target = new EventTarget()
  const ctrl = new DragController(
    (fx) => {
      if (fx !== "commit") return
      const edit = resizeRelease(g, currentRevision())
      if (edit) commitResize(ed.history, ed.set, edit, applyBinResize)
    },
    () => {},
    RESIZE_DRAG_POLICY
  )
  ctrl.down(0, 0, 1, target)
  return {
    ctrl,
    to: (value: number) => {
      ctrl.move(40, 0)
      g.value = value
    },
    end: (type: "pointerup" | "pointercancel" | "lostpointercapture" = "pointerup") => target.dispatchEvent(Object.assign(new Event(type), { pointerId: 1 })),
  }
}

describe("resize history", () => {
  it("one release that changed the size is one undo step, with the field as the last edit", () => {
    const ed = editor(BIN)
    const d = gesture(ed, { field: "cellsX", initial: 2, value: 2, revision: 1 }, () => 1)
    d.to(3)
    expect(ed.h.present.cellsX).toBe(2)
    d.end()
    expect(ed.h.present.cellsX).toBe(3)
    expect(ed.h.past).toHaveLength(1)
    expect(ed.keys).toEqual(["bin.cellsX"])
    ed.undo()
    expect(ed.h.present.cellsX).toBe(2)
    ed.redo()
    expect(ed.h.present.cellsX).toBe(3)
  })

  it("Escape, pointercancel, a lost capture, an unmount and an unchanged release record nothing", () => {
    const ed = editor(BIN)
    const g = (): ResizeGesture => ({ field: "cellsY", initial: 2, value: 2, revision: 1 })
    const esc = gesture(ed, g(), () => 1)
    esc.to(4)
    esc.ctrl.escape()
    const cancel = gesture(ed, g(), () => 1)
    cancel.to(4)
    cancel.end("pointercancel")
    const lost = gesture(ed, g(), () => 1)
    lost.to(4)
    lost.end("lostpointercapture")
    expect(lost.ctrl.phase).toBe("idle")
    const gone = gesture(ed, g(), () => 1)
    gone.to(4)
    gone.ctrl.dispose()
    const back = gesture(ed, g(), () => 1)
    back.to(4)
    back.to(2)
    back.end()
    expect(ed.h.past).toHaveLength(0)
    expect(ed.h.present).toBe(BIN)
    expect(ed.keys).toEqual([])
  })

  it("two quick drags on the same axis are two undo steps (the sidebar's 1 s merge does not join them)", () => {
    const ed = editor(BIN)
    const first = gesture(ed, { field: "cellsX", initial: 2, value: 2, revision: 1 }, () => 1)
    first.to(3)
    first.end()
    ed.tick(200)
    const second = gesture(ed, { field: "cellsX", initial: 3, value: 3, revision: 2 }, () => 2)
    second.to(4)
    second.end()
    expect(ed.h.past).toHaveLength(2)
    ed.undo()
    expect(ed.h.present.cellsX).toBe(3)
    ed.undo()
    expect(ed.h.present.cellsX).toBe(2)
    // Plain field changes 200 ms apart merge: the transaction is what keeps them apart.
    const plain = editor(BIN)
    plain.set((p) => ({ ...p, cellsX: 3 }), "cellsX")
    plain.tick(200)
    plain.set((p) => ({ ...p, cellsX: 4 }), "cellsX")
    expect(plain.h.past).toHaveLength(1)
    plain.tick(200)
    const third = gesture(plain, { field: "cellsX", initial: 4, value: 4, revision: 3 }, () => 3)
    third.to(5)
    third.end()
    expect(plain.h.past).toHaveLength(2)
  })

  it("a gesture whose editor revision moved underneath it (an undo, a sidebar edit) is dropped", () => {
    expect(resizeRelease({ field: "cellsX", initial: 2, value: 3, revision: 4 }, 4)).toEqual({ field: "cellsX", value: 3 })
    expect(resizeRelease({ field: "cellsX", initial: 2, value: 3, revision: 4 }, 5)).toBeNull()
    const ed = editor(BIN)
    let revision = 1
    const d = gesture(ed, { field: "cellsX", initial: 2, value: 2, revision: 1 }, () => revision)
    d.to(3)
    revision = 2
    d.end()
    expect(ed.h.past).toHaveLength(0)
    expect(ed.h.present.cellsX).toBe(2)
  })
})

describe("what a resize changes", () => {
  it("a shrink keeps the layout's compartment and wall ids and their settings; a free pocket keeps its mm position and is reported", () => {
    // Free pocket at x = 45 mm, inside 125,5 mm.
    const base: BinParams = { ...BIN, cellsX: 3, floorTop: 12, tabStyle: "none", scoopStyle: "none" }
    const layout = splitEqual(withIds(base.layout), [], "x", 3, cavityContext(base))
    const comps0 = compartments(layout, cavityContext(base))
    const last = comps0[2].id
    const params: BinParams = { ...base, layout, tabOverrides: { [last]: "full" }, pocketItems: [{ ...DEFAULT_POCKET_ITEM, id: "p1", x: 45, y: 0, rotation: 0 }] }
    expect(analyze({ kind: "bin", params }, DEFAULT_BED_AREA).diagnostics.filter((d) => d.severity === "error")).toEqual([])
    const ed = editor(params)
    const shrink = gesture(ed, { field: "cellsX", initial: 3, value: 3, revision: 1 }, () => 1)
    shrink.to(2)
    shrink.end()
    const after = ed.h.present
    expect(after.cellsX).toBe(2)
    const ctx = cavityContext(after)
    expect(compartments(withIds(after.layout), ctx).map((c) => c.id)).toEqual(comps0.map((c) => c.id))
    expect(walls(withIds(after.layout), ctx).map((w) => w.id)).toEqual(walls(layout, cavityContext(base)).map((w) => w.id))
    expect(after.tabOverrides).toEqual({ [last]: "full" })
    expect(after.pocketItems[0]).toMatchObject({ id: "p1", x: 45, y: 0 })
    // 2 u is 83,5 mm wide: the pocket at 45 mm is outside.
    const errors = analyze({ kind: "bin", params: after }, DEFAULT_BED_AREA).diagnostics.filter((d) => d.severity === "error")
    const pocket = errors.find((d) => d.entities.some((e) => e.kind === "pocket" && e.id === "p1"))
    expect(pocket && shownText(pocket.message)).toMatch(/bolsão livre 1/i)
    ed.undo()
    expect(ed.h.present).toBe(params)
  })
})

describe("the height handle (Z): where it sits and how it snaps", () => {
  // 3 px per mm: client = (700 + 3x, 400 − 3z).
  const FRONT = (p: readonly number[]): [number, number] => [700 + 3 * p[0], 400 - 3 * p[2]]
  const ahead = (x: number, z: number): GeoRay => ({ origin: [x, -400, z], dir: [0, 1, 0] })
  function lift(bin: BinParams, dz: number): number {
    const m = binResizeModel(bin)
    const h = handle(bin, "z+")
    const [x, y] = h.position
    const z0 = h.z!
    const grip = resizeGrip(ahead(x, z0), FRONT([x, y, z0]), FRONT, h, resizeTop(m), m.step(2), AHEAD)!
    expect(grip.mapping).toMatchObject({ kind: "plane", normal: [0, 1, 0] })
    const du = resizeTravel(grip, h, resizeTop(m), ahead(x, z0 + dz), FRONT([x, y, z0 + dz]), FRONT)!
    return m.snap(2, m.values[2], du)
  }

  it("sits on the body top (lip excluded) at the near corner; the foot stays at z = 0", () => {
    const m = binResizeModel(BIN)
    const z = handle(BIN, "z+")
    // Body top 3 × 7 = 21 mm; the lip (3,8 as built) is above the handle.
    expect(z).toMatchObject({ axis: 2, dir: [0, 0, 1], reach: 21, z: 21, position: [41.75, -41.75] })
    expect(resizeTop(m)).toBeCloseTo(24.8, 9)
    // 7N + lip, as the built envelope.
    for (const n of [1, 4, 9]) expect(resizeTop(m, [2, 2, n])).toBeCloseTo(binEnvelope(withHeightUnits(BIN, n)).z, 9)
    expect(resizeTop(m, [2, 2, 4])).toBeCloseTo(28 + 3.8, 9)
  })

  it("7 mm up is one unit more, 7 mm down one less, to the nearest whole unit, one unit at least", () => {
    const body = (units: number) => 7 * units
    expect(body(lift(BIN, 7))).toBe(28)
    expect(body(lift(BIN, 14))).toBe(35)
    expect(body(lift(BIN, -7))).toBe(14)
    expect(body(lift(BIN, -14))).toBe(7)
    // 3,4 mm up stays at 21; 3,6 mm is 28.
    expect(body(lift(BIN, 3.4))).toBe(21)
    expect(body(lift(BIN, 3.6))).toBe(28)
    // Never below one unit (7 mm); no upper bound.
    expect(body(lift(BIN, -100))).toBe(7)
    expect(body(lift(BIN, 140))).toBe(161)
    expect(lift({ ...BIN, footDivision: 4 }, 7)).toBe(4)
    expect(lift({ ...BIN, lip: false }, 7)).toBe(4)
    const m = binResizeModel({ ...BIN, heightUnits: 3.5 })
    expect(m.snap(2, 3.5, 0)).toBe(3.5)
    expect(m.snap(2, 3.5, 1)).toBe(4)
  })

  it("the readout: units and the body in mm, the lip apart and only when there is one", () => {
    const m = binResizeModel(BIN)
    expect(shownText(m.readout([2, 2, 4], 2))).toBe("4 u · 28 mm de corpo + lip 3,8 mm")
    expect(shownText(m.readout([2, 2, 1], 2))).toBe("1 u · 7 mm de corpo + lip 3,8 mm")
    expect(shownText(binResizeModel({ ...BIN, lip: false }).readout([2, 2, 4], 2))).toBe("4 u · 28 mm de corpo")
    // 4,4 − 0,6·√2 = 3,55 as built.
    expect(shownText(binResizeModel({ ...BIN, lipTop: "rounded", lipFilletRadius: 0.6 }).readout([2, 2, 4], 2))).toBe("4 u · 28 mm de corpo + lip 3,55 mm")
    expect(shownText(m.readout([3, 2, 4], 0))).toBe("3 × 2 u · 125,5 × 83,5 mm")
  })

  it("only in the units mode: no height handle with a height in mm (external or internal)", () => {
    for (const mode of ["external", "internal"] as const) {
      const bin = withHeightMode(BIN, mode)
      const m = binResizeModel(bin)
      expect(m.fields[2]).toBeNull()
      expect(resizeHandles(m).map((h) => h.key)).toEqual(["x+", "x-", "y+", "y-"])
      // The 21 mm body plus the 3,8 lip.
      expect(resizeTop(m)).toBeCloseTo(24.8, 9)
      expect(m.snap(2, m.values[2], 7)).toBe(m.values[2])
    }
    // 24,5 + 3,8.
    expect(resizeTop(binResizeModel({ ...withHeightMode(BIN, "external"), heightMm: 24.5 }))).toBeCloseTo(28.3, 9)
    expect(resizeHandles(binResizeModel(withHeightMode(withHeightMode(BIN, "external"), "units"))).map((h) => h.key)).toContain("z+")
  })

  it("vase mode and solid bins keep it: the units are the same 7N there", () => {
    for (const bin of [{ ...BIN, vaseMode: true }, { ...BIN, solid: true }]) {
      const h = handle(bin, "z+")
      expect(h.z).toBe(21)
      expect(lift(bin, 7)).toBe(4)
    }
  })

  it("the corner faces the camera, gives way to a kept corner under the section, ties go front-right", () => {
    const half: [number, number] = [41.75, 41.75]
    expect(resizeCorner([200, -300], half)).toEqual([1, -1])
    expect(resizeCorner([-200, 300], half)).toEqual([-1, 1])
    expect(resizeCorner([-10, -300], half)).toEqual([-1, -1])
    expect(resizeCorner([0, 0], half)).toEqual([1, -1])
    // Keep x ≤ 30: the front-right corner is cut away, the front-left one takes it.
    expect(resizeCorner([200, -300], half, (c) => c[0] * half[0] <= 30)).toEqual([-1, -1])
    expect(resizeCorner([200, -300], half, () => false)).toEqual([1, -1])
    expect(resizeHandles(binResizeModel(BIN), undefined, [-1, 1]).find((h) => h.key === "z+")?.position).toEqual([-41.75, 41.75])
  })
})

/** The screenshot size, and a 320 px phone (canvas 280 px wide). */
const APP_RECT = { left: 0, top: 0, width: 1400, height: 850 }
const PHONE_RECT = { left: 0, top: 0, width: 280, height: 420 }
function appView(pose: { position: THREE.Vector3; target: THREE.Vector3 }, rect: { left: number; top: number; width: number; height: number }): CutoutView {
  const camera = new THREE.PerspectiveCamera(35, rect.width / rect.height, 1, 5000)
  camera.position.copy(pose.position)
  camera.lookAt(pose.target)
  camera.updateMatrixWorld()
  return { camera, groupMatrixWorld: new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...GEOMETRY_ROTATION)), rect }
}

describe("the height handle (Z): the pointer mapping", () => {
  it("in a real 3/4 view, the vertical plane facing the camera carries Z: the pointer over 7 mm up is one unit", () => {
    const m = binResizeModel(BIN)
    const h = handle(BIN, "z+")
    const view = perspectiveView([220, -300, 200], [0, 0, 12])
    const project = (p: [number, number, number]) => projectGeoToClient(view, p)
    const at: [number, number, number] = [h.position[0], h.position[1], 21]
    const press = project(at)!
    const grip = resizeGrip(pointerGeoRay(view, ...press)!, press, project, h, resizeTop(m), m.step(2), geoViewForward(view))!
    expect(grip.mapping.kind).toBe("plane")
    if (grip.mapping.kind !== "plane") return
    expect(grip.mapping.normal[2]).toBe(0)
    // 7 mm of travel → 4 u; 14 mm → 2 u.
    const to = (zz: number) => {
      const p = project([at[0], at[1], zz])!
      return resizeTravel(grip, h, resizeTop(m), pointerGeoRay(view, ...p), p, project)!
    }
    expect(to(28)).toBeCloseTo(7, 6)
    expect(m.snap(2, 3, to(28))).toBe(4)
    expect(m.snap(2, 3, to(14))).toBe(2)
  })

  it("in the app's \"Vista de cima\" and \"De baixo\" framings it is never offered, at any corner", () => {
    for (const [w, d, n] of [[2, 2, 3], [1, 1, 1], [4, 3, 6], [6, 1, 2]] as const) {
      const bin: BinParams = { ...BIN, cellsX: w, cellsY: d, heightUnits: n }
      const m = binResizeModel(bin)
      const half = [m.size(0, w) / 2, m.size(1, d) / 2]
      const top = resizeTop(m)
      for (const [mode, rect] of [["top", APP_RECT], ["bottom", APP_RECT], ["top", PHONE_RECT], ["bottom", PHONE_RECT]] as const) {
        const view = appView(computeCameraPose({ min: [-half[0], -half[1], 0], max: [half[0], half[1], top] }, mode, 35, rect.width / rect.height), rect)
        const project = (p: [number, number, number]) => projectGeoToClient(view, p)
        const forward = geoViewForward(view)
        expect(Math.abs(forward[2])).toBeGreaterThan(0.99)
        let longest = 0
        for (const c of [[1, -1], [1, 1], [-1, -1], [-1, 1]] as const) {
          const h = resizeHandles(m, m.values, c).find((x) => x.key === "z+")!
          const zz = mode === "top" ? top : 0
          longest = Math.max(longest, resizeStepPx(project, [h.position[0], h.position[1], h.z!], h.dir, 7))
          expect(resizeHandleUsable(project, h, zz, m.step(2), forward)).toBe(false)
          const press = project([h.position[0], h.position[1], h.z!])!
          expect(resizeGrip(pointerGeoRay(view, ...press)!, press, project, h, zz, m.step(2), forward)).toBeNull()
        }
        // Perspective makes a corner's 7 mm step 11–32 px on the full canvas, well past the 6 px rule: only the tilt
        // check refuses it.
        if (rect === APP_RECT) expect(longest).toBeGreaterThan(10)
      }
    }
  })

  it("orbiting from pole to pole: whenever it is offered, dragging up grows, down shrinks, the cursor is vertical", () => {
    const m = binResizeModel(BIN)
    const half: [number, number] = [41.75, 41.75]
    const bounds = { min: [-41.75, -41.75, 0] as [number, number, number], max: [41.75, 41.75, 24.8] as [number, number, number] }
    const fit = computeCameraPose(bounds, "orbit", 35, APP_RECT.width / APP_RECT.height)
    const target = fit.target
    const radius = fit.position.distanceTo(target)
    expect(MIN_HEIGHT_VIEW_TILT_DEG).toBe(20)
    let offered = 0
    let checked = 0
    for (const r of [radius * 0.5, radius, radius * 2]) {
      for (const azimuth of [0, 30, 45, 100, 200, 315]) {
        for (let polar = 0.5; polar < 180; polar += 0.5) {
          // OrbitControls' spherical coordinates: polar from world +Y (geometry +Z), azimuth about it.
          const ph = (polar * Math.PI) / 180
          const th = (azimuth * Math.PI) / 180
          const eye = new THREE.Vector3(Math.sin(ph) * Math.sin(th), Math.cos(ph), Math.sin(ph) * Math.cos(th)).multiplyScalar(r).add(target)
          const view = appView({ position: eye, target }, APP_RECT)
          const project = (p: [number, number, number]) => projectGeoToClient(view, p)
          const forward = geoViewForward(view)
          const camGeo: [number, number] = [eye.x, -eye.z]
          const h = resizeHandles(m, m.values, resizeCorner(camGeo, half)).find((x) => x.key === "z+")!
          const zz = eye.y > 0 ? resizeTop(m) : 0
          const usable = resizeHandleUsable(project, h, zz, m.step(2), forward)
          if (polar < MIN_HEIGHT_VIEW_TILT_DEG || polar > 180 - MIN_HEIGHT_VIEW_TILT_DEG) expect(usable).toBe(false)
          if (!usable) continue
          offered++
          const at: [number, number, number] = [h.position[0], h.position[1], h.z!]
          const a = project(at)!
          const b = project([at[0], at[1], at[2] + 1])!
          expect(Math.abs(b[1] - a[1])).toBeGreaterThan(Math.abs(b[0] - a[0]))
          const grip = resizeGrip(pointerGeoRay(view, ...a)!, a, project, h, zz, m.step(2), forward)!
          expect(grip).not.toBeNull()
          for (const dy of [-12, 12]) {
            const p: [number, number] = [a[0], a[1] + dy]
            const du = resizeTravel(grip, h, zz, pointerGeoRay(view, ...p), p, project)
            if (du === null) continue
            checked++
            expect(Math.sign(du)).toBe(dy < 0 ? 1 : -1)
          }
        }
      }
    }
    // Most of the 20°–160° band offers the handle.
    expect(offered).toBeGreaterThan(2000)
    expect(checked).toBeGreaterThan(2 * offered - 50)
    const three4 = appView(fit, APP_RECT)
    const p34 = (p: [number, number, number]) => projectGeoToClient(three4, p)
    expect(resizeHandleUsable(p34, handle(BIN, "z+"), resizeTop(m), 7, geoViewForward(three4))).toBe(true)
  })

  it("the tilt threshold and the 6 px rule at their edges", () => {
    const m = binResizeModel(BIN)
    const h = handle(BIN, "z+")
    // The 6 px rule: 5,9 px per step refused, 6,1 taken.
    expect(resizeGrip(downAt(41.75, -41.75), TOP_PROJECT([41.75, -41.75]), TOP_PROJECT, h, resizeTop(m), m.step(2), DOWN)).toBeNull()
    const tilted = (s: number) => (p: readonly number[]): [number, number] => [300 + 3 * p[0], 300 - 3 * p[1] - s * p[2]]
    const steep: GeoRay = { origin: [41.75, -41.75, 500], dir: [0.05, 0, -Math.sqrt(1 - 0.0025)] }
    expect(MIN_RESIZE_STEP_PX).toBe(6)
    expect(resizeGrip(steep, [425.25, 425.25], tilted(5.9 / 7), h, resizeTop(m), m.step(2), TILTED)).toBeNull()
    expect(resizeGrip(steep, [425.25, 425.25], tilted(6.1 / 7), h, resizeTop(m), m.step(2), TILTED)).not.toBeNull()
    // 19° or 21° off straight down (MIN_HEIGHT_VIEW_TILT_DEG = 20), and from below.
    const off = (deg: number, sign = -1) => [0, Math.sin((deg * Math.PI) / 180), sign * Math.cos((deg * Math.PI) / 180)]
    expect(resizeHandleUsable(tilted(3), h, resizeTop(m), 7, off(19))).toBe(false)
    expect(resizeHandleUsable(tilted(3), h, resizeTop(m), 7, off(21))).toBe(true)
    expect(resizeHandleUsable(tilted(3), h, 0, 7, off(19, 1))).toBe(false)
    expect(resizeHandleUsable(tilted(3), h, 0, 7, off(21, 1))).toBe(true)
    const down = (p: readonly number[]): [number, number] => [300 + 3 * p[0], 300 - 3 * p[1] + 3 * p[2]]
    const sideways = (p: readonly number[]): [number, number] => [300 + 3 * p[0] + 3 * p[2], 300 - 3 * p[1] - 2.9 * p[2]]
    expect(resizeHandleUsable(down, h, resizeTop(m), 7, TILTED)).toBe(false)
    expect(resizeHandleUsable(sideways, h, resizeTop(m), 7, TILTED)).toBe(false)
    expect(resizeHandleUsable(TOP_PROJECT, handle(BIN, "x+"), resizeTop(m), m.step(0), DOWN)).toBe(true)
  })

  it("looking almost straight down, the screen projection of Z carries the drag (the vertical plane is ill-conditioned)", () => {
    const m = binResizeModel(BIN)
    const h = handle(BIN, "z+")
    // 3 px per mm of Z; the ray only 0,05 off vertical (under GRAZING_DOT 0,08).
    const project = (p: readonly number[]): [number, number] => [300 + 3 * p[0], 300 - 3 * p[1] - 3 * p[2]]
    const ray: GeoRay = { origin: [41.75, -41.75, 500], dir: [0.05, 0, -Math.sqrt(1 - 0.0025)] }
    const press = project([41.75, -41.75, 21])
    const grip = resizeGrip(ray, press, project, h, resizeTop(m), m.step(2), TILTED)!
    expect(grip.mapping).toMatchObject({ kind: "screen", axis: "z" })
    // 21 px up = 7 mm = 4 u; 42 px down = 14 mm = 1 u.
    expect(m.snap(2, 3, resizeTravel(grip, h, resizeTop(m), null, [press[0], press[1] - 21], project)!)).toBe(4)
    expect(m.snap(2, 3, resizeTravel(grip, h, resizeTop(m), null, [press[0], press[1] + 42], project)!)).toBe(1)
  })

  it("every move passes the grazing check and the jump guard on the vertical plane", () => {
    const m = binResizeModel(BIN)
    const h = handle(BIN, "z+")
    const FRONT = (p: readonly number[]): [number, number] => [700 + 3 * p[0], 400 - 3 * p[2]]
    const grip = resizeGrip({ origin: [41.75, -400, 21], dir: [0, 1, 0] }, FRONT([41.75, 0, 21]), FRONT, h, resizeTop(m), m.step(2), AHEAD)!
    // Meets the plane (y = −41,75) at z = 31 with |cos| 0,07 then 0,09 (GRAZING_DOT 0,08).
    const slanted = (c: number): GeoRay => {
      const d: [number, number, number] = [Math.sqrt(1 - c * c), c, 0]
      return { origin: [41.75 - 100 * d[0], -41.75 - 100 * d[1], 31], dir: d }
    }
    const pointer = FRONT([41.75, 0, 31])
    expect(resizeTravel(grip, h, resizeTop(m), slanted(0.07), pointer, FRONT)).toBeNull()
    expect(resizeTravel(grip, h, resizeTop(m), slanted(0.09), pointer, FRONT)).toBeCloseTo(10, 9)
    // The pointer moved 10 mm at the press's rate; the ray says 40 mm (≤ 4 · 10 + 7: kept) or 60 mm (a jump).
    expect(resizeTravel(grip, h, resizeTop(m), { origin: [41.75, -400, 61], dir: [0, 1, 0] }, pointer, FRONT)).toBeCloseTo(40, 9)
    expect(resizeTravel(grip, h, resizeTop(m), { origin: [41.75, -400, 81], dir: [0, 1, 0] }, pointer, FRONT)).toBeNull()
  })

  it("the view buttons frame a requested taller height (its handle and the lip above it)", () => {
    const shown = { min: [-41.75, -41.75, 0] as [number, number, number], max: [41.75, 41.75, 24.8] as [number, number, number] }
    // 8 u over the 3 u mesh: 56 + 3,8 = 59,8 mm.
    expect(resizeFrameBounds(shown, binResizeModel({ ...BIN, heightUnits: 8 }))).toEqual({ min: [-41.75, -41.75, 0], max: [41.75, 41.75, 59.8] })
    expect(resizeFrameBounds(shown, binResizeModel({ ...BIN, heightUnits: 1 }))).toEqual(shown)
  })
})

describe("the height handle (Z) under the section plane", () => {
  // 2 px per mm, level with the body top: client = (300 + 2x, 300 − 2(z − 21)).
  const view: CutoutView = {
    camera: (() => {
      const c = new THREE.OrthographicCamera(-150, 150, 150, -150, 0.1, 2000)
      c.position.set(0, 21, 500)
      c.lookAt(0, 21, 0)
      c.updateMatrixWorld()
      return c
    })(),
    groupMatrixWorld: new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...GEOMETRY_ROTATION)),
    rect: { left: 0, top: 0, width: 600, height: 600 },
  }
  const bounds = { min: [-41.75, -41.75, 0] as [number, number, number], max: [41.75, 41.75, 24.8] as [number, number, number] }
  const slots = resizeHandles(binResizeModel(BIN))
  const z = 24.8

  it("kept below the cut: the anchor shows, a pointer above the plane does not grab it, below it does", () => {
    // Keep z ≤ 22: the handle (z = 21) is kept, the plan handles at the rim (24,8) are cut away.
    const plane = resolveSection({ enabled: true, settings: { axis: "z", position: 22, flip: false } }, bounds)
    const shown = slots.map((h) => resizeHandleShown(h, true, z, plane))
    expect(shown).toEqual([false, false, false, false, true])
    // Anchor (41,75; 21) at client (383,5; 300): 3 px above is z = 22,5 (removed), 3 px below 19,5 (kept).
    expect(pickResizeHandle(view, slots, shown, z, 383.5, 297, "mouse", plane)).toBeNull()
    expect(pickResizeHandle(view, slots, shown, z, 383.5, 303, "mouse", plane)).toBe(4)
    const flipped = resolveSection({ enabled: true, settings: { axis: "z", position: 22, flip: true } }, bounds)
    expect(resizeHandleShown(slots[4], true, z, flipped)).toBe(false)
    expect(pointerOnVerticalPlane({ origin: [41.75, -500, 22.5], dir: [0, 1, 0] }, [41.75, -41.75, 21])).toEqual([41.75, -41.75, 22.5])
  })

  it("the pointer is read on the handle's vertical plane, not on the rim's plane above it", () => {
    // Orthographic, 20° down, aimed at the handle (41,75; −41,75; 21); keep y ≥ −42. The ray through the anchor meets
    // the rim's plane (24,8) 3,8 / tan 20° ≈ 10 mm in front of it (y ≈ −52): cut away.
    const c = new THREE.OrthographicCamera(-150, 150, 150, -150, 0.1, 3000)
    const a = (20 * Math.PI) / 180
    c.position.set(41.75, 21 + 500 * Math.sin(a), 41.75 + 500 * Math.cos(a))
    c.lookAt(41.75, 21, 41.75)
    c.updateMatrixWorld()
    const tilted: CutoutView = { ...view, camera: c }
    const plane = resolveSection({ enabled: true, settings: { axis: "y", position: -42, flip: true } }, { ...bounds, min: [-41.75, -60, 0] })
    const only = [false, false, false, false, true]
    expect(resizeHandleShown(slots[4], true, z, plane)).toBe(true)
    const at = projectGeoToClient(tilted, [41.75, -41.75, 21])!
    expect(pickResizeHandle(tilted, slots, only, z, at[0], at[1] + 2, "mouse", plane)).toBe(4)
  })
})

describe("the height handle (Z): history and what it changes", () => {
  const units = (field: ResizeGesture["field"], initial: number, revision = 1): ResizeGesture => ({ field, initial, value: initial, revision })

  it("one release is one undo step through withHeightUnits, with heightUnits as the last edit", () => {
    // From external 24,5 mm, the drag is a units edit: the mm become 7N.
    const start = withHeightMode({ ...withHeightMode(BIN, "external"), heightMm: 24.5 }, "units")
    expect(start).toMatchObject({ heightUnits: 4, heightMm: 24.5 })
    const ed = editor(start)
    const d = gesture(ed, units("heightUnits", 4), () => 1)
    d.to(5)
    expect(ed.h.present.heightUnits).toBe(4)
    d.end()
    expect(ed.h.present).toMatchObject({ heightUnits: 5, heightMm: 35 })
    expect(ed.h.past).toHaveLength(1)
    expect(ed.keys).toEqual(["bin.heightUnits"])
    expect(withHeightMode(ed.h.present, "external").heightMm).toBe(35)
    ed.undo()
    expect(ed.h.present).toBe(start)
    ed.redo()
    expect(ed.h.present.heightUnits).toBe(5)
  })

  it("Escape, pointercancel, a lost capture, an unmount, an unchanged release and a stale revision record nothing", () => {
    const ed = editor(BIN)
    const esc = gesture(ed, units("heightUnits", 3), () => 1)
    esc.to(5)
    esc.ctrl.escape()
    const cancel = gesture(ed, units("heightUnits", 3), () => 1)
    cancel.to(5)
    cancel.end("pointercancel")
    const lost = gesture(ed, units("heightUnits", 3), () => 1)
    lost.to(5)
    lost.end("lostpointercapture")
    const gone = gesture(ed, units("heightUnits", 3), () => 1)
    gone.to(5)
    gone.ctrl.dispose()
    const back = gesture(ed, units("heightUnits", 3), () => 1)
    back.to(5)
    back.to(3)
    back.end()
    let revision = 1
    const stale = gesture(ed, units("heightUnits", 3), () => revision)
    stale.to(5)
    revision = 2
    stale.end()
    expect(ed.h.past).toHaveLength(0)
    expect(ed.h.present).toBe(BIN)
    expect(ed.keys).toEqual([])
    const first = gesture(ed, units("heightUnits", 3, 2), () => 2)
    first.to(4)
    first.end()
    ed.tick(200)
    const second = gesture(ed, units("heightUnits", 4, 3), () => 3)
    second.to(5)
    second.end()
    expect(ed.h.past).toHaveLength(2)
  })

  it("a shrink below the requested floor builds it at the body top and keeps the request: a later grow restores it", () => {
    // 4 u (28 mm), floor at 25.
    const start: BinParams = { ...BIN, heightUnits: 4, heightMm: 28, floorTop: 25 }
    const ed = editor(start)
    const shrink = gesture(ed, units("heightUnits", 4), () => 1)
    shrink.to(3)
    shrink.end()
    expect(ed.h.present.floorTop).toBe(25)
    expect(limitFloorToHeight(ed.h.present)).toMatchObject({ floorLimited: true, params: { floorTop: 21 } })
    const info = analyze({ kind: "bin", params: ed.h.present }, DEFAULT_BED_AREA).diagnostics.find((d) => /Piso limitado/.test(shownText(d.message)))
    expect(info && shownText(info.message)).toBe("Piso limitado a 21 mm pela altura (pedido: 25 mm).")
    const grow = gesture(ed, units("heightUnits", 3, 2), () => 2)
    grow.to(5)
    grow.end()
    expect(limitFloorToHeight(ed.h.present)).toMatchObject({ floorLimited: false, params: { floorTop: 25 } })
  })

  it("a shrink that lowered dividers no longer fit is reported, with its repair (no silent clamp)", () => {
    // 5 u (35 mm); dividers 20 mm above the 7 mm floor fit under the stacked foot.
    const base: BinParams = { ...BIN, heightUnits: 5, heightMm: 35, dividerLowered: true, dividerHeight: 20 }
    const params: BinParams = { ...base, layout: splitEqual(withIds(base.layout), [], "x", 2, cavityContext(base)) }
    const errors = (p: BinParams) => analyze({ kind: "bin", params: p }, DEFAULT_BED_AREA).diagnostics.filter((d) => d.severity === "error")
    expect(errors(params)).toEqual([])
    const ed = editor(params)
    const d = gesture(ed, units("heightUnits", 5), () => 1)
    d.to(3)
    d.end()
    // 3 u: the dividers' room is 20,65 − 7 = 13,65 mm.
    expect(ed.h.present).toMatchObject({ heightUnits: 3, dividerHeight: 20 })
    const [err] = errors(ed.h.present)
    expect(shownText(err.message)).toBe("Divisórias de 20 mm passam do máximo (13,65 mm acima do piso), onde encostariam no pé de um bin empilhado.")
    expect(err.repairs).toContain("bin.dividerHeight=13.65")
  })

  it("applyBinResize: the height through withHeightUnits, a plan size as the field", () => {
    expect(applyBinResize({ ...BIN, heightMm: 24.5 }, { field: "heightUnits", value: 4 })).toMatchObject({ heightUnits: 4, heightMm: 28 })
    expect(applyBinResize(BIN, { field: "cellsX", value: 3 })).toMatchObject({ cellsX: 3, heightUnits: 3 })
  })

  it("colors handles distinctly by axis (X red, Y green, Z blue) and aligns local ±X with each drag axis", () => {
    for (const theme of ["light", "dark"] as const) {
      const x = resizeHandleColor(0, theme, false)
      const y = resizeHandleColor(1, theme, false)
      const z = resizeHandleColor(2, theme, false)
      expect(new Set([x, y, z]).size).toBe(3)
      expect(x).toBe(RESIZE_AXIS_COLORS[theme][0])
      expect(y).toBe(RESIZE_AXIS_COLORS[theme][1])
      expect(z).toBe(RESIZE_AXIS_COLORS[theme][2])
      expect(resizeHandleColor(0, theme, true)).toBe("#ffffff")
    }
    const handles = resizeHandles(binResizeModel(BIN))
    for (const h of handles) {
      const rot = new THREE.Euler(...resizeHandleRotation(h))
      const dir = new THREE.Vector3(1, 0, 0).applyEuler(rot)
      expect(dir.x).toBeCloseTo(h.dir[0], 5)
      expect(dir.y).toBeCloseTo(h.dir[1], 5)
      expect(dir.z).toBeCloseTo(h.dir[2], 5)
    }
  })
})
