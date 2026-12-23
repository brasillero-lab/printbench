import { describe, expect, it } from "vitest"
import { shownText } from "@/tools/gridfinity/core/textTesting"

import { createViewportModeActions } from "./App"
import { historyReducer, type State as HistoryState } from "@/shared/ui/useHistory"
import { COMPARTMENT_POCKET_PROBES, NO_ROOM_REASON as NO_ROOM, addCompartmentPocket, compartmentCandidates, planCompartmentPocket, type ViewportMode } from "./viewportModes"

const NO_ROOM_REASON = shownText(NO_ROOM)
import { DEFAULT_BIN, binParamErrors, binPockets, cavityContext, type BinParams } from "@/tools/gridfinity/core/bin"
import { DEFAULT_MIN_WALL } from "@/tools/gridfinity/core/conventions"
import { compartments, splitEqual, withIds, type Compartment } from "@/tools/gridfinity/core/layout"
import { DEFAULT_POCKET_FILL, DEFAULT_POCKET_ITEM, partsBox, placedFootprint, shapeOf, type PocketItem } from "@/tools/gridfinity/core/pockets"
import { DEFAULT_BED_AREA } from "@/shared/bed/bedArea"
import { certified } from "@/tools/gridfinity/core/project/diagnostics"
import { MAX_POCKETS } from "@/tools/gridfinity/core/project/preflight"
import { analyze } from "@/tools/gridfinity/core/project/rules"
import { fontLoaded, loadFont } from "@/shared/text/fonts"

const shape = shapeOf(DEFAULT_POCKET_ITEM)
const roomy: BinParams = { ...DEFAULT_BIN, cellsX: 3, cellsY: 2, heightUnits: 4, floorTop: 18, tabStyle: "none", scoopStyle: "none" }
const compsOf = (p: BinParams) => compartments(withIds(p.layout), cavityContext(p))
const accepted = (p: BinParams) => certified(analyze({ kind: "bin", params: p }, DEFAULT_BED_AREA), "preview")

function insideByMinWall(item: PocketItem, comp: Compartment) {
  const b = partsBox(placedFootprint({ shape: item, x: item.x, y: item.y, rotation: item.rotation, source: { kind: "item", id: item.id, index: 0 } }))
  const m = DEFAULT_MIN_WALL - 1e-6
  return b.x0 >= comp.rect.x0 + m && b.x1 <= comp.rect.x1 - m && b.y0 >= comp.rect.y0 + m && b.y1 <= comp.rect.y1 - m
}

function harness(stored: BinParams, mode: ViewportMode = "select") {
  let h: HistoryState<BinParams> = { past: [], present: stored, future: [], base: undefined, lastKey: undefined, lastAt: 0 }
  const state = { mode, pocketSelection: null as unknown, selection: { kind: "compartment", id: "x" } as unknown }
  const actions = () =>
    createViewportModeActions({
      effectiveMode: state.mode,
      stored: h.present,
      bedArea: DEFAULT_BED_AREA,
      setBin: (update) => (h = historyReducer(h, { type: "set", update, at: 1 })),
      setViewportMode: (next) => (state.mode = next),
      setSelection: (next) => (state.selection = typeof next === "function" ? next(state.selection as never) : next),
      setRemoveArmed: () => {},
      setPocketSelection: (next) => (state.pocketSelection = next),
      text: shownText,
    })
  return { actions, state, get history() { return h }, undo: () => (h = historyReducer(h, { type: "undo" })) }
}

describe("compartment candidates", () => {
  it("offers the centre and unique points inside the rectangle within the requested budget", () => {
    const rect = { x0: -60, x1: 40, y0: -20, y1: 30 }
    const pts = [...compartmentCandidates(rect)]
    expect(pts[0]).toEqual([-10, 5])
    expect(pts.length).toBeLessThanOrEqual(COMPARTMENT_POCKET_PROBES)
    expect(pts.length).toBeGreaterThan(1)
    for (const [x, y] of pts) expect(x >= rect.x0 && x <= rect.x1 && y >= rect.y0 && y <= rect.y1).toBe(true)
    expect(new Set(pts.map(String)).size).toBe(pts.length)
    expect([...compartmentCandidates(rect, 5)].length).toBeLessThanOrEqual(5)
    expect([...compartmentCandidates(rect, 1)]).toEqual([[-10, 5]])
  })
})

describe("planCompartmentPocket", () => {
  it("finds room for two valid pockets in the same compartment", () => {
    const [comp] = compsOf(roomy)
    const first = planCompartmentPocket(roomy, comp.rect, shape, shownText)
    expect(first.ok).toBe(true)
    if (!first.ok) return
    const p1: PocketItem = { ...shape, id: "p1", x: first.spot[0], y: first.spot[1], rotation: 0 }
    const withOne = { ...roomy, pocketItems: [p1] }
    const second = planCompartmentPocket(withOne, comp.rect, shape, shownText)
    expect(second.ok).toBe(true)
    if (!second.ok) return
    const p2: PocketItem = { ...shape, id: "p2", x: second.spot[0], y: second.spot[1], rotation: 0 }
    expect(insideByMinWall(p1, comp)).toBe(true)
    expect(insideByMinWall(p2, comp)).toBe(true)
    expect(binParamErrors({ ...withOne, pocketItems: [p1, p2] })).toEqual([])
  })

  it("never escapes into a neighbouring compartment when its own is full of a grid", () => {
    const base: BinParams = { ...roomy, cellsX: 2, cellsY: 1 }
    const layout = splitEqual(withIds(base.layout), [], "x", 2, cavityContext(base))
    const [left, right] = compartments(layout, cavityContext(base))
    const bin: BinParams = { ...base, layout, pocketFills: { [left.id]: { ...DEFAULT_POCKET_FILL, shape: "circle", width: 12, depth: 5 } } }
    expect(binParamErrors(bin)).toEqual([])
    expect(planCompartmentPocket(bin, left.rect, shape, shownText)).toEqual({ ok: false, reason: NO_ROOM_REASON })
    const r = addCompartmentPocket(bin, right, DEFAULT_BED_AREA, shownText)
    expect(r.ok).toBe(true)
    if (r.ok) expect(insideByMinWall(r.item, right)).toBe(true)
  })

  it("stays inside its compartment where no wall separates them (a solid bin's compartments)", () => {
    const base: BinParams = { ...roomy, cellsX: 2, cellsY: 1, solid: true }
    const layout = splitEqual(withIds(base.layout), [], "x", 2, cavityContext(base))
    const [left] = compartments(layout, cavityContext(base))
    const bin: BinParams = { ...base, layout, pocketFills: { [left.id]: { ...DEFAULT_POCKET_FILL, shape: "circle", width: 12, depth: 5, countX: 1, countY: 1, alignX: "center", alignY: "center" } } }
    expect(binParamErrors(bin)).toEqual([])
    const r = planCompartmentPocket(bin, left.rect, { ...shape, width: 14 }, shownText)
    if (r.ok) expect(insideByMinWall({ ...shape, width: 14, id: "n", x: r.spot[0], y: r.spot[1], rotation: 0 }, left)).toBe(true)
    else expect(r.reason).toBe(NO_ROOM_REASON)
  })

  it("respects the wall and divider clearance: a 9 mm strip refuses a 10 mm pocket, a quarter of a 1 × 1 takes it inside the minimum wall", () => {
    const base: BinParams = { ...roomy, cellsX: 1, cellsY: 1 }
    const ctx = cavityContext(base)
    const strips: BinParams = { ...base, layout: splitEqual(withIds(base.layout), [], "x", 4, ctx) }
    const [strip] = compsOf(strips)
    expect(planCompartmentPocket(strips, strip.rect, shape, shownText)).toEqual({ ok: false, reason: NO_ROOM_REASON })

    const quarters: BinParams = { ...base, layout: splitEqual(splitEqual(withIds(base.layout), [], "x", 2, ctx), [0], "y", 2, ctx) }
    for (const comp of compsOf(quarters)) {
      const r = addCompartmentPocket(quarters, comp, DEFAULT_BED_AREA, shownText)
      if (r.ok) expect(insideByMinWall(r.item, comp)).toBe(true)
      else expect(r.reason).toBe(NO_ROOM_REASON)
    }
    expect(planCompartmentPocket(quarters, compsOf(quarters)[0].rect, { ...shape, width: 18 }, shownText).ok).toBe(false)
  })

  it("names the rule that holds wherever the pocket goes (the floor), lite and vase, and the pocket limit", () => {
    const [comp] = compsOf(DEFAULT_BIN)
    const low = planCompartmentPocket(DEFAULT_BIN, comp.rect, shape, shownText)
    expect(low.ok).toBe(false)
    if (!low.ok) expect(low.reason).toBe("O bolsão tem 5 mm de profundidade e o fundo precisa ficar em z ≥ 5,65 mm: o piso precisa estar em pelo menos 10,65 mm (está em 7 mm).")

    const lite = planCompartmentPocket({ ...roomy, floorStyle: "lite" }, comp.rect, shape, shownText)
    expect(lite.ok || lite.reason).toMatch(/piso leve/)
    const vase = planCompartmentPocket({ ...roomy, vaseMode: true }, comp.rect, shape, shownText)
    expect(vase.ok || vase.reason).toMatch(/modo vaso/)

    const full: BinParams = { ...roomy, pocketItems: Array.from({ length: MAX_POCKETS }, (_, i) => ({ ...DEFAULT_POCKET_ITEM, id: `p${i + 1}` })) }
    const limit = planCompartmentPocket(full, comp.rect, shape, shownText)
    expect(limit.ok || limit.reason).toContain("4.096")
  })

  it("finds room on the 16 × 16 bin beside its 43 × 45 dodecagon fill, the full analysis accepting it", () => {
    const base: BinParams = { ...DEFAULT_BIN, cellsX: 16, cellsY: 16, heightUnits: 4, floorTop: 18, tabStyle: "none", scoopStyle: "none" }
    const layout = withIds(base.layout)
    const [comp] = compartments(layout, cavityContext(base))
    const fill = { ...DEFAULT_POCKET_FILL, shape: "polygon" as const, sides: 12, width: 12, clearance: 0, chamfer: 0, depth: 5, countX: 43, countY: 45, spacing: 1, alignX: "start" as const, alignY: "center" as const }
    const bin: BinParams = { ...base, layout, pocketFills: { [comp.id]: fill } }
    expect(binPockets(bin).length).toBe(1935)
    const r = addCompartmentPocket(bin, comp, DEFAULT_BED_AREA, shownText)
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.item.rotation).toBe(fill.rotation)
      expect(accepted(r.params)).toBe(true)
    }
  })
})

describe("addCompartmentPocket: verified by the full analysis", () => {
  it("the compartment's grid is the template: its shape and its rotation", () => {
    const [comp] = compsOf(roomy)
    const grid = { ...DEFAULT_POCKET_FILL, shape: "rect" as const, width: 8, length: 20, depth: 5, countX: 1, countY: 1, rotation: 30, alignX: "start" as const, alignY: "start" as const }
    const bin: BinParams = { ...roomy, pocketFills: { [comp.id]: grid } }
    const r = addCompartmentPocket(bin, comp, DEFAULT_BED_AREA, shownText)
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.item).toMatchObject({ shape: "rect", width: 8, length: 20, rotation: 30 })
      expect(accepted(r.params)).toBe(true)
    }
  })

  it("refuses while the bottom text's font loads (the domain check cannot see the engraving yet), then places clear of it", async () => {
    expect(fontLoaded("atkinson")).toBe(false)
    const bin: BinParams = { ...roomy, cellsX: 1, cellsY: 1, textFree: "TESTE", textFont: "atkinson", textDepth: 14 }
    const [comp] = compsOf(bin)
    const before = addCompartmentPocket(bin, comp, DEFAULT_BED_AREA, shownText)
    expect(before.ok).toBe(false)
    if (!before.ok) expect(before.reason).not.toBe("")
    await loadFont("atkinson")
    const after = addCompartmentPocket(bin, comp, DEFAULT_BED_AREA, shownText)
    expect(after.ok).toBe(true)
    if (after.ok) expect(binParamErrors(after.params)).toEqual([])
  })
})

describe("a fresh default bin: the floor is too low for the default pocket", () => {
  const [comp] = compsOf(DEFAULT_BIN)

  it("the reason speaks of the pocket being added, never of a pocket that does not exist (it used to say 'bolsão livre 2')", () => {
    const r = addCompartmentPocket(DEFAULT_BIN, comp, DEFAULT_BED_AREA, shownText)
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(DEFAULT_BIN.pocketItems ?? []).toEqual([])
    expect(r.reason).not.toMatch(/bolsão livre|bolsão \d|p\d/)
    expect([r.reason, ...r.fixes.map((f) => f.label)].join(" ")).not.toMatch(/bolsão livre \d/)
  })

  it("offers the P2 pocket repairs as fixes, each verified: raise the floor, or a shallower pocket, the pocket added in one edit", () => {
    const r = addCompartmentPocket(DEFAULT_BIN, comp, DEFAULT_BED_AREA, shownText)
    if (r.ok) throw new Error("expected a refusal")
    // Smallest change first.
    expect(r.fixes.map((f) => f.label)).toEqual(["Reduzir a profundidade do bolsão para 1,35 mm e adicionar", "Usar topo do piso de 10,65 mm e adicionar"])
    const [depth, floor] = r.fixes
    expect(floor.params.floorTop).toBe(10.65)
    expect(floor.item.depth).toBe(DEFAULT_POCKET_ITEM.depth)
    expect(depth.params.floorTop).toBe(DEFAULT_BIN.floorTop)
    expect(depth.item.depth).toBe(1.35)
    for (const f of r.fixes) {
      expect(f.params.pocketItems).toEqual([f.item])
      expect(insideByMinWall(f.item, comp)).toBe(true)
      expect(accepted(f.params)).toBe(true)
    }

    const app = harness(DEFAULT_BIN)
    const refusal = app.actions().onAddPocketFromCompartment(comp)!
    app.actions().applyPocketFix(refusal.fixes[1])
    expect(app.history.past).toEqual([DEFAULT_BIN])
    expect(app.history.present).toEqual(floor.params)
    expect(app.state.pocketSelection).toEqual({ kind: "item", id: floor.item.id })
    expect(app.state.mode).toBe("pockets")
  })

  it("no fixes when it is about room, not the floor", () => {
    const base: BinParams = { ...roomy, cellsX: 1, cellsY: 1 }
    const strips: BinParams = { ...base, layout: splitEqual(withIds(base.layout), [], "x", 4, cavityContext(base)) }
    const r = addCompartmentPocket(strips, compsOf(strips)[0], DEFAULT_BED_AREA, shownText)
    expect(r).toEqual({ ok: false, reason: NO_ROOM_REASON, fixes: [] })
  })
})

describe("the action (App wiring)", () => {
  it("one history edit, the new pocket selected, Bolsões mode, unique ids; undo removes it", () => {
    const stored: BinParams = { ...roomy, pocketItems: [{ ...DEFAULT_POCKET_ITEM, id: "p9007199254740992", x: -40, y: 0 }] }
    const [comp] = compsOf(stored)
    const app = harness(stored)
    expect(app.actions().onAddPocketFromCompartment(comp)).toBeNull()
    expect(app.history.past.length).toBe(1)
    const items = app.history.present.pocketItems
    expect(items).toHaveLength(2)
    expect(items[0]).toEqual(stored.pocketItems[0])
    expect(items[1].id).not.toBe(items[0].id)
    expect(app.state.pocketSelection).toEqual({ kind: "item", id: items[1].id })
    expect(app.state.mode).toBe("pockets")
    expect(accepted(app.history.present)).toBe(true)

    expect(app.actions().onAddPocketFromCompartment(comp)).toBeNull()
    expect(new Set(app.history.present.pocketItems.map((i) => i.id)).size).toBe(3)
    app.undo()
    app.undo()
    expect(app.history.present).toBe(stored)
  })

  it("a refusal returns the reason and changes nothing: no edit, same mode and selection (nothing is left pending)", () => {
    const [comp] = compsOf(DEFAULT_BIN)
    const app = harness(DEFAULT_BIN)
    const refusal = app.actions().onAddPocketFromCompartment(comp)
    expect(refusal?.reason).toMatch(/piso/)
    expect(app.history.present).toBe(DEFAULT_BIN)
    expect(app.history.past).toEqual([])
    expect(app.state.mode).toBe("select")
    expect(app.state.pocketSelection).toBeNull()
  })

  it("mode switches clear the selections they leave behind", () => {
    const app = harness(DEFAULT_BIN, "cutouts")
    app.state.pocketSelection = { kind: "item", id: "p1" }
    app.actions().changeViewportMode("select")
    expect(app.state.mode).toBe("select")
    app.actions().changeViewportMode("cutouts")
    expect(app.state.selection).toBeNull()
    expect(app.state.pocketSelection).toBeNull()
  })
})
