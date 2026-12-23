import { isValidElement, type ReactElement, type ReactNode } from "react"
import { shownText } from "@/tools/gridfinity/core/textTesting"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"

import { mapCutoutDrag } from "./CutoutOverlay"
import { DragController } from "@/shared/ui/dragSession"
import {
  PocketEditorView,
  handlePickRadius,
  pickPocketHandle,
  pocketDragMapping,
  pocketEditorMessages,
  pocketHandleValue,
  pocketHandles,
  resolvePocketEditorTarget,
  type PocketEditorTarget,
  type PocketEditorViewProps,
} from "./PocketEditor"
import { INITIAL_POCKET_GESTURE, stepPocketGesture } from "./PocketOverlay"
import { pocketFillUpdate, pocketItemUpdate } from "./PocketPanel"
import { historyReducer, type State } from "@/shared/ui/useHistory"
import { DEFAULT_BIN, binPockets, cavityContext, type BinParams } from "@/tools/gridfinity/core/bin"
import { compartments, withIds } from "@/tools/gridfinity/core/layout"
import { DEFAULT_POCKET_FILL, DEFAULT_POCKET_ITEM, partsBox, placedFootprint, pocketFootprint, shapeOf, type PocketItem, type PocketShape } from "@/tools/gridfinity/core/pockets"
import { DEFAULT_BED_AREA } from "@/shared/bed/bedArea"
import { analyze } from "@/tools/gridfinity/core/project/rules"

// Views here are also called as plain functions, outside a render: their translator can't read a provider.
vi.mock("next-intl", async (load) => {
  const intl = await load<typeof import("next-intl")>()
  const { default: messages } = await import("../../../../messages/pt-BR")
  return { ...intl, useTranslations: (namespace?: string) => intl.createTranslator({ locale: "pt-BR", messages, namespace: namespace as never }) }
})


type AnyElement = ReactElement<Record<string, unknown>>

function collect(node: ReactNode, match: (el: AnyElement) => boolean, out: AnyElement[] = []): AnyElement[] {
  if (!node) return out
  if (Array.isArray(node)) {
    for (const child of node) collect(child, match, out)
    return out
  }
  if (!isValidElement(node)) return out
  const el = node as AnyElement
  if (match(el)) out.push(el)
  if (typeof el.type === "function") collect((el.type as (props: Record<string, unknown>) => ReactNode)(el.props), match, out)
  else collect(el.props.children as ReactNode, match, out)
  return out
}

/** Inside a render, so the called components may use hooks. */
function collectRendered(node: ReactNode, match: (el: AnyElement) => boolean): AnyElement[] {
  let out: AnyElement[] = []
  function Walk() {
    out = collect(node, match)
    return null
  }
  renderToStaticMarkup(<Walk />)
  return out
}

/** Floor high enough for the 5 mm default pocket (z ≥ 10,65 mm). */
const BIN: BinParams = { ...DEFAULT_BIN, cellsX: 2, cellsY: 2, heightUnits: 4, floorTop: 18, tabStyle: "none", scoopStyle: "none" }
const item = (patch: Partial<PocketItem> = {}): PocketItem => ({ ...DEFAULT_POCKET_ITEM, id: "p1", x: -20, y: 0, rotation: 0, ...patch })
const close = (a: readonly number[], b: readonly number[]) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 9))

describe("pocket plan handles", () => {
  it("sit on the mouth's edge along the local axes: width on +X, length on +Y (shapes with a length only)", () => {
    // Mouth reach = nominal / 2 + clearance / 2 + chamfer.
    for (const shape of ["circle", "rect", "rounded", "slot", "polygon"] as const) {
      const s = shapeOf({ ...DEFAULT_POCKET_ITEM, shape, width: 12, length: 30, radius: 2, sides: 6, clearance: 0.4, chamfer: 0.6 })
      const box = partsBox(pocketFootprint(s))
      const hs = pocketHandles({ ...s, x: 0, y: 0, rotation: 0 })
      expect(hs.map((h) => h.kind), shape).toEqual(shape === "circle" || shape === "polygon" ? ["width"] : ["width", "length"])
      expect(hs[0].reach, shape).toBeCloseTo(6 + 0.2 + 0.6, 9)
      expect(box.x1, shape).toBeCloseTo(hs[0].reach, 9)
      if (hs[1]) {
        expect(hs[1].reach, shape).toBeCloseTo(15 + 0.2 + 0.6, 9)
        expect(box.y1, shape).toBeCloseTo(hs[1].reach, 9)
      }
    }
  })

  it("follow the pocket's rotation (local axes) around a fixed centre", () => {
    const [w, l] = pocketHandles({ ...item({ shape: "rect", width: 10, length: 20, clearance: 0, chamfer: 0 }), x: 10, y: 5, rotation: 90 })
    close(w.axis, [0, 1])
    close(w.position, [10, 10])
    close(l.axis, [-1, 0])
    close(l.position, [0, 5])
  })

  it("stay available on an invalid draft (no outline) so it can be dragged back, and vanish only on non-finite inputs", () => {
    expect(pocketHandles(item({ shape: "slot", width: 20, length: 10 }))).toHaveLength(2)
    const [h] = pocketHandles(item({ width: 0, clearance: 0, chamfer: 0 }))
    expect(h.reach).toBe(0)
    expect(pocketHandleValue(0, 3, false)).toBe(6)
    expect(pocketHandles(item({ width: Number.NaN }))).toEqual([])
    expect(pocketHandles(item({ x: Number.POSITIVE_INFINITY }))).toEqual([])
  })

  it("change the size by twice the travel, snapped to 0,5 mm (0,1 mm with Alt), keep it without travel and never flip it", () => {
    expect(pocketHandleValue(10, 1.3, false)).toBe(12.5)
    expect(pocketHandleValue(10, 1.3, true)).toBe(12.6)
    expect(pocketHandleValue(10.3, 0, false)).toBe(10.3)
    expect(pocketHandleValue(10, -1.2, false)).toBe(7.5)
    expect(pocketHandleValue(10, -20, false)).toBe(0.5)
    expect(pocketHandleValue(10, -20, true)).toBe(0.1)
  })

  it("map the pointer on the floor plane from above and along the screen axis edge-on", () => {
    const anchor: [number, number, number] = [5.7, 0, 18.15]
    const axis: [number, number] = [Math.SQRT1_2, Math.SQRT1_2]
    // 1 mm along the axis grows the size by 2 mm.
    const down = { origin: [0, 0, 100] as [number, number, number], dir: [0, 0, -1] as [number, number, number] }
    const m = pocketDragMapping(down, anchor, axis, [0, 0], () => [0, 0])
    expect(m).toEqual({ kind: "plane", point: anchor, normal: [0, 0, 1] })
    const plane = { origin: [0, 0, 0] as [number, number, number], uAxis: [axis[0], axis[1], 0] as [number, number, number] }
    const at = (x: number, y: number) => mapCutoutDrag(m, plane, { u: 0, z: anchor[2] }, { origin: [x, y, 100], dir: [0, 0, -1] }, [0, 0])!.u
    const start = at(4, 4)
    expect(pocketHandleValue(10, at(4 + Math.SQRT1_2, 4 + Math.SQRT1_2) - start, true)).toBe(12)
    // 3 px per mm.
    const side = { origin: [0, -100, 18.15] as [number, number, number], dir: [0, 1, 0] as [number, number, number] }
    const project = (p: readonly number[]): [number, number] => [100 + 3 * (p[0] * axis[0] + p[1] * axis[1]), 50]
    const s = pocketDragMapping(side, anchor, axis, [117, 50], project)
    expect(s).toMatchObject({ kind: "screen", axis: "u", x0: 117, y0: 50 })
    expect(mapCutoutDrag(s, plane, { u: 5.7, z: 18.15 }, side, [123, 50])!.u).toBeCloseTo(7.7, 9)
    expect(pocketDragMapping(side, anchor, axis, [0, 0], () => null)).toEqual({ kind: "none" })
  })

  it("are picked by screen distance, nearest first, wider for touch", () => {
    expect(pickPocketHandle([[100, 100], null, [108, 100]], 105, 100, 10)).toBe(2)
    expect(pickPocketHandle([[100, 100]], 115, 100, handlePickRadius("mouse"))).toBeNull()
    expect(pickPocketHandle([[100, 100]], 115, 100, handlePickRadius("touch"))).toBe(0)
  })
})

describe("pocket handle drag: one gesture, one undo step", () => {
  it("claims the gesture over orbit, commits one history entry on release and reverts on Escape", () => {
    const params: BinParams = { ...BIN, pocketItems: [item()] }
    let h: State<BinParams> = { past: [], present: params, future: [], base: undefined, lastKey: undefined, lastAt: 0 }
    const fx: string[] = []
    const ctrl = new DragController((e) => {
      fx.push(e)
      if (e === "begin") h = historyReducer(h, { type: "begin" })
      if (e === "commit") h = historyReducer(h, { type: "commit" })
      if (e === "revert") h = historyReducer(h, { type: "cancel" })
    })
    const resize = (width: number) => (h = historyReducer(h, { type: "set", update: pocketItemUpdate("p1", { width }), mergeKey: "pocketItems.p1.width", at: 0 }))
    let g = stepPocketGesture(INITIAL_POCKET_GESTURE, { type: "pocketDown", index: 0, draggable: true, pointerId: 1 })
    expect(g.controlsDisabledByOverlay).toBe(true)
    g = stepPocketGesture(g, { type: "orbitStart" })
    expect(g.owner).toBe("pocket")

    const target = new EventTarget()
    ctrl.down(0, 0, 1, target)
    expect(ctrl.move(20, 0)).toBe("dragging")
    resize(11)
    resize(12.5)
    const up = Object.assign(new Event("pointerup"), { pointerId: 1 })
    target.dispatchEvent(up)
    expect(fx).toEqual(["begin", "commit"])
    expect(h.past).toHaveLength(1)
    expect(h.present.pocketItems[0]).toMatchObject({ width: 12.5, x: -20, y: 0 })
    h = historyReducer(h, { type: "undo" })
    expect(h.present.pocketItems[0].width).toBe(10)
    h = historyReducer(h, { type: "redo" })
    expect(h.present.pocketItems[0].width).toBe(12.5)

    ctrl.down(0, 0, 1, target)
    ctrl.move(20, 0)
    resize(30)
    ctrl.escape()
    expect(fx).toEqual(["begin", "commit", "begin", "revert"])
    expect(h.present.pocketItems[0].width).toBe(12.5)
    expect(h.past).toHaveLength(1)
  })

  it("resizes about the fixed centre: the footprint grows by the same on both sides", () => {
    const before = binPockets({ ...BIN, pocketItems: [item({ shape: "rect", width: 10, length: 16, rotation: 30 })] })[0]
    const after = binPockets(pocketItemUpdate("p1", { width: 14 })({ ...BIN, pocketItems: [item({ shape: "rect", width: 10, length: 16, rotation: 30 })] }))[0]
    const a = partsBox(placedFootprint(before))
    const b = partsBox(placedFootprint(after))
    expect((b.x0 + b.x1) / 2).toBeCloseTo((a.x0 + a.x1) / 2, 9)
    expect((b.y0 + b.y1) / 2).toBeCloseTo((a.y0 + a.y1) / 2, 9)
    expect(b.x1 - b.x0).toBeGreaterThan(a.x1 - a.x0)
    expect([after.x, after.y]).toEqual([-20, 0])
  })
})

describe("pocket editor target", () => {
  const layout = withIds(BIN.layout)
  const comps = compartments(layout, cavityContext(BIN))
  const cid = comps[0].id

  it("a free pocket: its title, centre and entity; gone when the pocket is removed", () => {
    const items = [item({ id: "p1" }), item({ id: "p7", x: 20, y: 3 })]
    const t = resolvePocketEditorTarget(items, {}, comps, [], { kind: "item", id: "p7" })
    expect(t).toMatchObject({ kind: "item", id: "p7", number: 2, entity: "p7" })
    // Ø 10 + 0,2 folga + 0,6 chanfro.
    const reach = 5 + DEFAULT_POCKET_ITEM.clearance / 2 + DEFAULT_POCKET_ITEM.chamfer
    close(t!.anchor, [20 + reach + 1.2 + 2, 3 + reach])
    expect(resolvePocketEditorTarget(items.slice(0, 1), {}, comps, [], { kind: "item", id: "p7" })).toBeNull()
    expect(resolvePocketEditorTarget(items, {}, comps, [], null)).toBeNull()
    close(resolvePocketEditorTarget([item({ width: 0, clearance: 0, chamfer: 0 })], {}, comps, [], { kind: "item", id: "p1" })!.anchor, [-20 + 3.2, 1.2])
    expect(resolvePocketEditorTarget([item({ x: Number.NaN })], {}, comps, [], { kind: "item", id: "p1" })?.anchor).toEqual([0, 0])
  })

  it("a grid: every copy, the automatic count noted, and still editable when it places no pocket", () => {
    const params: BinParams = { ...BIN, layout, pocketFills: { [cid]: { ...DEFAULT_POCKET_FILL, countX: 3, countY: 2 } } }
    const t = resolvePocketEditorTarget([], params.pocketFills, comps, binPockets(params), { kind: "fill", id: cid })
    expect(t).toMatchObject({ kind: "fill", number: 1, entity: `fill:${cid}`, copies: 6, auto: false })
    const huge = pocketFillUpdate(cid, { countX: 0, countY: 0, width: 200 })(params)
    const placed = binPockets(huge)
    expect(placed).toEqual([])
    const z = resolvePocketEditorTarget([], huge.pocketFills, comps, placed, { kind: "fill", id: cid })
    expect(z).toMatchObject({ copies: 0, auto: true, anchor: [(comps[0].rect.x0 + comps[0].rect.x1) / 2, (comps[0].rect.y0 + comps[0].rect.y1) / 2] })
    const notes = pocketEditorMessages(analyze({ kind: "bin", params: huge }, DEFAULT_BED_AREA), `fill:${cid}`, shownText)
    expect(notes[0]).toMatchObject({ severity: "error" })
    expect(notes[0].text).toContain("Nenhum bolsão cabe no compartimento 1")
    expect(resolvePocketEditorTarget([], {}, comps, [], { kind: "fill", id: cid })).toBeNull()
  })

  it("editing the grid changes every copy (same shape on each), the auto count following the size", () => {
    const params: BinParams = { ...BIN, layout, pocketFills: { [cid]: { ...DEFAULT_POCKET_FILL } } }
    const before = binPockets(params)
    const after = binPockets(pocketFillUpdate(cid, { width: 16 })(params))
    expect(before.length).toBeGreaterThan(after.length)
    expect(after.length).toBeGreaterThan(0)
    expect(after.every((q) => q.shape.width === 16)).toBe(true)
  })

  it("diagnostics point at the pocket edited, by its id, not at a neighbour", () => {
    const params: BinParams = { ...BIN, pocketItems: [item({ id: "p1", x: -30 }), item({ id: "p2", x: 30 })] }
    const bad = pocketItemUpdate("p2", { width: 0 })(params)
    const a = analyze({ kind: "bin", params: bad }, DEFAULT_BED_AREA)
    expect(pocketEditorMessages(a, "p1", shownText)).toEqual([])
    const mine = pocketEditorMessages(a, "p2", shownText)
    expect(mine[0]).toEqual({ severity: "error", text: "A largura do bolsão livre 2 deve ser maior que 0." })
    expect(pocketEditorMessages(analyze({ kind: "bin", params: pocketItemUpdate("p2", { width: 8 })(bad) }, DEFAULT_BED_AREA), "p2", shownText)).toEqual([])
  })
})

describe("PocketEditorView", () => {
  const target = (shape: Partial<PocketShape>, extra: Partial<PocketEditorTarget> = {}): PocketEditorTarget =>
    ({ kind: "item", id: "p1", number: 1, shape: shapeOf({ ...DEFAULT_POCKET_ITEM, ...shape }), anchor: [0, 0], entity: "p1", ...extra }) as PocketEditorTarget
  const props = (t: PocketEditorTarget, over: Partial<PocketEditorViewProps> = {}): PocketEditorViewProps => ({ target: t, messages: [], onChange: vi.fn(), onOpenPanel: vi.fn(), onClose: vi.fn(), ...over })

  it("shows the nominal fields of the shape: Ø for a circle, length and radius for a rounded one, depth always", () => {
    const circle = renderToStaticMarkup(<PocketEditorView {...props(target({ shape: "circle" }))} />)
    expect(circle).toContain('aria-label="Diâmetro do bolsão (mm)"')
    expect(circle).toContain('aria-label="Profundidade do bolsão (mm)"')
    expect(circle).not.toContain("Comprimento do bolsão")
    expect(circle).not.toContain("Raio do canto")
    const rounded = renderToStaticMarkup(<PocketEditorView {...props(target({ shape: "rounded", width: 12, length: 30, radius: 2 }))} />)
    expect(rounded).toContain('aria-label="Largura do bolsão (mm)"')
    expect(rounded).toContain('aria-label="Comprimento do bolsão (mm)"')
    expect(rounded).toContain('aria-label="Raio do canto do bolsão (mm)"')
    const polygon = renderToStaticMarkup(<PocketEditorView {...props(target({ shape: "polygon" }))} />)
    expect(polygon).toContain('aria-label="Entre faces do bolsão (mm)"')
    expect(polygon).not.toContain("Comprimento do bolsão")
  })

  it("says a grid edit applies to every copy, also when the grid places none", () => {
    const fill = (copies: number) => target({}, { kind: "fill", id: "c", number: 2, entity: "fill:c", copies, auto: true } as Partial<PocketEditorTarget>)
    expect(renderToStaticMarkup(<PocketEditorView {...props(fill(12))} />)).toContain("Vale para as 12 cópias da grade. A quantidade automática segue as medidas.")
    expect(renderToStaticMarkup(<PocketEditorView {...props(fill(0))} />)).toContain("Vale para todas as cópias da grade; com estas medidas ela não gera nenhum bolsão.")
  })

  it("lists the pocket's own messages (two at most, the rest in the panel)", () => {
    const messages = [
      { severity: "error" as const, text: "A largura do bolsão livre 1 deve ser maior que 0." },
      { severity: "warning" as const, text: "Aviso 2." },
      { severity: "warning" as const, text: "Aviso 3." },
    ]
    const html = renderToStaticMarkup(<PocketEditorView {...props(target({}), { messages })} />)
    expect(html).toContain('role="status"')
    expect(html).toContain("A largura do bolsão livre 1 deve ser maior que 0.")
    expect(html).not.toContain("Aviso 3.")
    expect(html).toContain("+1 no painel")
  })

  it("edits with the panel's keys, closes on Escape and keeps its events from the canvas", () => {
    const p = props(target({ shape: "rounded", width: 12, length: 30, radius: 2 }))
    const tree = PocketEditorView(p) as AnyElement
    const inputs = collectRendered(tree, (el) => typeof el.props["aria-label"] === "string" && (el.props["aria-label"] as string).endsWith("(mm)"))
    const byLabel = (l: string) => inputs.find((el) => el.props["aria-label"] === l)!
    const fire = (l: string, v: number) => (byLabel(l).props.onChange as (e: unknown) => void)({ currentTarget: { valueAsNumber: v } })
    fire("Largura do bolsão (mm)", 14)
    fire("Comprimento do bolsão (mm)", 28)
    fire("Raio do canto do bolsão (mm)", 3)
    fire("Profundidade do bolsão (mm)", 6)
    fire("Profundidade do bolsão (mm)", Number.NaN) // an emptied field changes nothing
    expect(vi.mocked(p.onChange).mock.calls).toEqual([
      [{ width: 14 }, "width"],
      [{ length: 28 }, "length"],
      [{ radius: 3 }, "radius"],
      [{ depth: 6 }, "depth"],
    ])
    for (const name of ["onPointerDown", "onPointerMove", "onClick", "onWheel"]) {
      const stop = vi.fn()
      ;(tree.props[name] as (e: unknown) => void)({ stopPropagation: stop })
      expect(stop, name).toHaveBeenCalledOnce()
    }
    const stop = vi.fn()
    ;(tree.props.onKeyDown as (e: unknown) => void)({ key: "Escape", stopPropagation: stop })
    expect(stop).toHaveBeenCalledOnce()
    expect(p.onClose).toHaveBeenCalledOnce()
    const buttons = collectRendered(tree, (el) => el.type === "button" || el.props.type === "button")
    ;(buttons.find((b) => b.props.children === "Abrir no painel")!.props.onClick as () => void)()
    expect(p.onOpenPanel).toHaveBeenCalledOnce()
  })
})
