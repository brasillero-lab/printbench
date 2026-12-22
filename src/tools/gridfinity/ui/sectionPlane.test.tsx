import { renderToStaticMarkup as renderPlain } from "react-dom/server"
import * as THREE from "three"
import { describe, expect, it, vi } from "vitest"

import {
  resolveSection,
  sectionReducer,
  type SectionAxis,
  type SectionPlane,
  type SectionState,
} from "@/shared/ui/sectionPlane"
import { compartmentAtHit } from "./CompartmentOverlay"
import { candidatesOf, pickCutInLocal, type CutCandidate } from "@/shared/ui/CutOverlayLayer"
import { cutoutHandleShown, cutoutHandles, outerWallPlane, type CutoutView } from "./CutoutOverlay"
import { dividerHoverAt, wallBuiltZ, wallShownBySection } from "./DividerOverlay"
import { pocketHandles } from "./PocketEditor"
import { SECTION_STEP, SectionFields, parseMm, sectionSlider } from "./SectionControl"
import { buildPocketHitIndex, pickShownPocketHandle, pocketAtHit, pocketHandleShown, pointerOnHandlePlane } from "./PocketOverlay"
import { DEFAULT_BIN, binPockets, cavityContext, dividerTop, plateTop, withWallCutout, withWallMode, type BinParams } from "@/tools/gridfinity/core/bin"
import { DEFAULT_WALL_CUTOUT, cutoutShape } from "@/tools/gridfinity/core/cutouts"
import { compartments, splitEqual, walls, withIds } from "@/tools/gridfinity/core/layout"
import { DEFAULT_POCKET_ITEM, type PocketItem } from "@/tools/gridfinity/core/pockets"
import { IntlProvider } from "@/i18n/testing"
import type { ReactNode } from "react"

const renderToStaticMarkup = (node: ReactNode) => renderPlain(<IntlProvider>{node}</IntlProvider>)

const BOUNDS = { min: [-40, -20, 0] as [number, number, number], max: [40, 20, 24.8] as [number, number, number] }
const plane = (axis: SectionAxis, position: number, flip = false, bounds = BOUNDS): SectionPlane =>
  resolveSection({ enabled: true, settings: { axis, position, flip } }, bounds)!

describe("section slider", () => {
  it("the slider's track runs to the next 0,5 mm step, whose value is the exact end, and its thumb sits there at the end", () => {
    const lid: SectionPlane = { axis: "z", position: 5, flip: false, min: 0.45, max: 11.6 }
    expect(sectionSlider(lid)).toEqual({ max: 11.5, value: 4.55 })
    // 11,5 is past the span, so the reducer stores the end itself.
    const bounds = { min: [0, 0, 0.45] as [number, number, number], max: [0, 0, 11.6] as [number, number, number] }
    const state: SectionState = { enabled: true, settings: { axis: "z", position: 5, flip: false } }
    expect(sectionReducer(state, { type: "position", position: lid.min + 11.5, bounds }).settings!.position).toBe(11.6)
    expect(sectionReducer(state, { type: "position", position: lid.min + 11.0, bounds }).settings!.position).toBe(11.45)
    expect(sectionSlider({ ...lid, position: 11.6 })).toEqual({ max: 11.5, value: 11.5 })
    expect(sectionSlider({ ...lid, position: 0.45 }).value).toBe(0)
    expect(sectionSlider({ position: 0, min: -40, max: 40.000000000001 }).max).toBe(80)
  })

  it("from the slider's end every arrow step moves the plane, and End and Home reach the exact bounds", () => {
    // 25,001 mm span: its 25,0 stop is already the end (within 0,005), so no extra step past it.
    const bin: SectionPlane = { axis: "z", position: 25.001, flip: false, min: 0, max: 25.001 }
    expect(sectionSlider(bin)).toEqual({ max: 25, value: 25 })
    // At 25,005 the difference is 0,00499… in floats: the reducer's own test decides.
    expect(sectionSlider({ ...bin, max: 25.006, position: 25.006 })).toEqual({ max: 25.5, value: 25.5 })
    expect(sectionSlider({ ...bin, max: 25.005, position: 25.005 })).toEqual({ max: 25, value: 25 })
    for (const lo of [0, 0.45, 0.44999998807907104, -41.75, -84.00000762939453]) {
      for (let i = -120; i <= 120; i++) {
        const hi = lo + 25 + i * 1e-4
        const bounds = { min: [0, 0, lo] as [number, number, number], max: [0, 0, hi] as [number, number, number] }
        const state: SectionState = { enabled: true, settings: { axis: "z", position: hi, flip: false } }
        const stored = (v: number) => sectionReducer(state, { type: "position", position: lo + v, bounds }).settings!.position
        const s = sectionSlider({ position: hi, min: lo, max: hi })
        const what = `span ${hi - lo} from ${lo}`
        expect(s.value, what).toBe(s.max)
        expect(stored(s.max), what).toBe(hi)
        expect(sectionReducer(state, { type: "position", position: lo + 0, bounds }).settings!.position, what).toBe(lo)
        // Radix: one and ten steps below the thumb's value.
        expect(stored(s.max - SECTION_STEP), what).not.toBe(hi)
        expect(stored(s.max - 10 * SECTION_STEP), what).not.toBe(hi)
        expect(s.max - (hi - lo), what).toBeLessThan(SECTION_STEP)
      }
    }
  })
})

/** One X wall at x = 0. */
const BIN: BinParams = { ...DEFAULT_BIN, cellsX: 2, cellsY: 1, heightUnits: 4, floorTop: 18, tabStyle: "none", scoopStyle: "none" }
const ctx = cavityContext(BIN)
const layout = splitEqual(withIds(BIN.layout), [], "x", 2, ctx)
const [wall] = walls(layout, ctx)
const comps = compartments(layout, ctx)

describe("overlay hits on the kept side only", () => {
  it("compartments: a hit on the removed side picks nothing", () => {
    const keepLeft = plane("x", -10)
    expect(wall.pos).toBeCloseTo(0, 9)
    expect(compartmentAtHit(comps, -20, 0, 20, keepLeft)?.id).toBe(comps[0].id)
    expect(compartmentAtHit(comps, 20, 0, 20, keepLeft)).toBeUndefined()
    expect(compartmentAtHit(comps, 20, 0, 20, null)?.id).toBe(comps[1].id)
    expect(compartmentAtHit(comps, -20, 0, 20, plane("z", 15))).toBeUndefined()
  })

  it("dividers: the near-wall tolerance never reaches a wall across the plane, and no split snaps onto the removed side", () => {
    const opts = (section: SectionPlane | null) => ({ walls: [wall], comps, thickness: ctx.thickness, grid: { x: [], y: [] }, axisMode: "auto" as const, pick: 2, snapTol: 1, shift: false, alt: false, section })
    expect(dividerHoverAt(-1.5, 0, 20, opts(null))?.kind).toBe("wall")
    const hidden = dividerHoverAt(-1.5, 0, 20, opts(plane("x", -1)))
    expect(hidden?.kind).toBe("compartment")
    expect(dividerHoverAt(1.5, 0, 20, opts(plane("x", -1)))).toBeNull()
    // One compartment: the split would snap to x = 0, on the removed side of x = −2.
    const one = withIds(BIN.layout)
    const single = { ...opts(null), walls: [], comps: compartments(one, ctx), snapTol: 10 }
    const free = dividerHoverAt(-3, 0, 20, single)
    expect(free?.kind === "compartment" && free.snap?.pos).toBeCloseTo(0, 9)
    const cut = dividerHoverAt(-3, 0, 20, { ...single, section: plane("x", -2) })
    expect(cut?.kind === "compartment" && cut.snap).toBeNull()
  })

  it("dividers: Delete only removes a wall the section does not hide entirely", () => {
    const z: [number, number] = [18, 26]
    expect(wallShownBySection(null, wall.id, layout, ctx, z)).toBe(true)
    expect(wallShownBySection(plane("x", -5), wall.id, layout, ctx, z)).toBe(false)
    expect(wallShownBySection(plane("x", 0.3), wall.id, layout, ctx, z)).toBe(true)
    expect(wallShownBySection(plane("z", 17), wall.id, layout, ctx, z)).toBe(false)
    expect(wallShownBySection(plane("z", 20), wall.id, layout, ctx, z)).toBe(true)
  })

  it("dividers: a removable plate ends at the plate top, so a cut above it hides the plate from Delete", () => {
    const bin = { ...withWallMode({ ...BIN, layout }, wall.id, true), heightUnits: 3, floorTop: 7 }
    const fixedZ = wallBuiltZ(bin, false)
    const plateZ = wallBuiltZ(bin, true)
    // Divider top 20,65 mm; the plate 1,4 mm lower under the lip's chamfer and headroom.
    expect(dividerTop(bin)).toBeCloseTo(20.65, 6)
    expect(plateTop(bin)).toBeCloseTo(19.25, 6)
    expect(plateZ).toEqual([7, plateTop(bin)])
    // Above 19,95 mm no plate is left, though the divider top would still count it shown.
    const above = plane("z", 19.95, true, { min: [-42, -21, 0], max: [42, 21, 25] })
    expect(wallShownBySection(above, wall.id, layout, ctx, plateZ)).toBe(false)
    expect(wallShownBySection(above, wall.id, layout, ctx, fixedZ)).toBe(true)
    const vase = { ...BIN, layout, vaseMode: true, floorTop: 7 }
    const [vz0] = wallBuiltZ(vase, false)
    // The foot is 4,75 mm tall (spec, "Base profile").
    expect(vz0).toBeCloseTo(4.75 + vase.vaseLayerHeight * vase.vaseBottomLayers, 9)
    expect(vz0).toBeLessThan(7)
    const below = plane("z", 6.5, false, { min: [-42, -21, 0], max: [42, 21, 25] })
    expect(wallShownBySection(below, wall.id, layout, cavityContext(vase), wallBuiltZ(vase, false))).toBe(true)
  })

  it("cutouts: handles whose anchor is cut away are neither drawn nor grabbed", () => {
    const front = outerWallPlane(withWallCutout(BIN, "front", { ...DEFAULT_WALL_CUTOUT, enabled: true, width: 30, widthUnit: "mm" }), "front")
    const handles = cutoutHandles(front, cutoutShape(front.cutout, front.frame, BIN.wallCutoutAngle))
    expect(handles.map((h) => h.kind)).toEqual(["offset", "width-left", "width-right", "depth"])
    // x = 5 keeps the centre handles (x = 0) and the left width (x = −15), not the right one (x = 15).
    expect(handles.filter((h) => cutoutHandleShown(h, plane("x", 5))).map((h) => h.kind)).toEqual(["offset", "width-left", "depth"])
    expect(handles.filter((h) => cutoutHandleShown(h, null))).toHaveLength(4)
  })

  it("pockets: a pocket cut away is not hit and loses its handles", () => {
    const pocket: PocketItem = { ...DEFAULT_POCKET_ITEM, id: "p1", x: 20, y: 0, rotation: 0, shape: "circle", width: 10 }
    const placed = binPockets({ ...BIN, layout: withIds(BIN.layout), pocketItems: [pocket] })
    const index = buildPocketHitIndex(placed)
    const z = 18.15
    expect(pocketAtHit(index, 20, 0, z, null)).toBe(0)
    expect(pocketAtHit(index, 20, 0, z, plane("x", 10))).toBeNull()
    const handles = pocketHandles({ ...placed[0].shape, x: 20, y: 0, rotation: 0 })
    expect(handles.map((h) => pocketHandleShown(h, z, plane("x", 10)))).toEqual(handles.map(() => false))
    expect(handles.map((h) => pocketHandleShown(h, z, plane("x", 30)))).toEqual(handles.map(() => true))
  })

  it("pockets: the pick radius around a kept handle does not reach across the plane", () => {
    const pocket: PocketItem = { ...DEFAULT_POCKET_ITEM, id: "p1", x: 20, y: 0, rotation: 0, shape: "circle", width: 10 }
    const [placed] = binPockets({ ...BIN, layout: withIds(BIN.layout), pocketItems: [pocket] })
    const handles = pocketHandles({ ...placed.shape, x: 20, y: 0, rotation: 0 })
    const z = 18.15
    const hx = handles[0].position[0]
    // ~4,8 px per mm: the 10 px mouse radius reaches ~2 mm around the handle.
    const camera = new THREE.PerspectiveCamera(35, 800 / 600, 1, 5000)
    camera.position.set(hx, 0, 200)
    camera.updateMatrixWorld()
    const view: CutoutView = { camera, groupMatrixWorld: new THREE.Matrix4(), rect: { left: 0, top: 0, width: 800, height: 600 } }
    const pxPerMm = 600 / (2 * (200 - z) * Math.tan((17.5 * Math.PI) / 180))
    const shownAll = handles.map(() => true)
    const cut = plane("x", hx + 0.3)
    expect(pocketHandleShown(handles[0], z, cut)).toBe(true)
    const pick = (dxMm: number, section: SectionPlane | null) => pickShownPocketHandle(view, handles, shownAll, z, 400 + dxMm * pxPerMm, 300, 10, section)
    expect(pick(1, null)).toBe(0)
    expect(pick(1, cut)).toBeNull()
    expect(pick(-1, cut)).toBe(0)
    expect(pickShownPocketHandle(view, handles, handles.map(() => false), z, 400, 300, 10, null)).toBeNull()
    expect(pointerOnHandlePlane({ origin: [0, -50, 5], dir: [0, 1, 0] }, 5, [3, 0, 5])).toEqual([0, 0, 5])
  })

  it("baseplate split: no new cut, drag or label on the removed side; a kept line within reach wins over a closer cut-away one", () => {
    const lines = (x: number, y: number): CutCandidate[] =>
      [
        { axis: "x" as const, k: 3, at: 42, runs: [[-63, 63] as [number, number]] },
        { axis: "y" as const, k: 1, at: -21, runs: [[-84, 84] as [number, number]] },
      ].filter((c) => Math.abs((c.axis === "x" ? x : y) - c.at) < 21)
    const keep = plane("x", 0)
    expect(pickCutInLocal(lines(-30, -21), -30, -21, 84, 63, 2, keep, 7)).toMatchObject({ axis: "y", k: 1 })
    expect(pickCutInLocal(lines(30, -21), 30, -21, 84, 63, 2, keep, 7)).toBeNull()
    // The X line at 42 is 0,5 mm away but across the plane at 41; the Y line, 1,5 mm away, is kept.
    const sideways = plane("x", 41, false, { min: [-84, -63, 0], max: [84, 63, 7] })
    expect(pickCutInLocal(lines(41.5 - 1, -19.5), 40.5, -19.5, 84, 63, 2, null, 7)).toMatchObject({ axis: "x" })
    expect(pickCutInLocal(lines(40.5, -19.5), 40.5, -19.5, 84, 63, 2, sideways, 7)).toMatchObject({ axis: "y", k: 1 })
    expect(pickCutInLocal(lines(40.5, 0), 40.5, 0, 84, 63, 2, sideways, 7)).toBeNull()
  })

  it("baseplate split: a cut-away line nearest on its axis does not mask a kept line on the same axis", () => {
    // 4 × 1 plate (168 mm from x = −84): X lines at −42, 0 and 42 (pitch 42 mm); no Y line.
    const lines = candidatesOf(4, 1, 42)
    expect(lines.map((c) => [c.axis, c.k, c.at])).toEqual([["x", 3, 42], ["x", 2, 0], ["x", 1, -42]])
    expect(pickCutInLocal(lines, -20, 0, 84, 21, 23, null, 7)).toMatchObject({ axis: "x", k: 2, at: 0 })
    // The section keeps x ≤ −18: the kept line at −42, 22 mm away, is offered.
    const keepLeft = plane("x", -18, false, { min: [-84, -21, 0], max: [84, 21, 7] })
    expect(pickCutInLocal(lines, -20, 0, 84, 21, 23, keepLeft, 7)).toMatchObject({ axis: "x", k: 1, at: -42 })
    // At a midpoint, the higher index, as Math.round has it.
    expect(pickCutInLocal(lines, -21, 0, 84, 21, 23, null, 7)).toMatchObject({ k: 2 })
  })
})

describe("the section panel", () => {
  const fields = (p: SectionPlane) => renderToStaticMarkup(<SectionFields plane={p} draft={null} onDraft={vi.fn()} onAxis={vi.fn()} onFlip={vi.fn()} onPosition={vi.fn()} />)
  it("shows the position in mm from the lower side with its grid-unit hint (pt-BR) and the side kept", () => {
    const x = fields(plane("x", 0))
    expect(x).toContain('value="40"')
    expect(x).toContain("da esquerda")
    expect(x).toContain("0,95 un. de grade · de 80 mm")
    expect(x).toContain("Mantém: esquerda")
    const z = fields(plane("z", 12.4, true))
    expect(z).toContain('value="12,4"')
    expect(z).toContain("1,77 un. de altura · de 24,8 mm")
    expect(z).toContain("Mantém: cima")
    expect(z).toContain('aria-label="Posição do plano de corte (mm)"')
    // The input's own 0,01 mm: 11,15, not 11,1.
    const lid = fields({ axis: "z", position: 5, flip: false, min: 0.45, max: 11.6 })
    expect(lid).toContain("de 11,15 mm")
  })

  it("reads typed millimetres with a comma or a dot, and nothing else", () => {
    expect(parseMm("38,75")).toBe(38.75)
    expect(parseMm(" 2.5 ")).toBe(2.5)
    expect(parseMm("")).toBeNull()
    expect(parseMm("1,2,3")).toBeNull()
  })
})
