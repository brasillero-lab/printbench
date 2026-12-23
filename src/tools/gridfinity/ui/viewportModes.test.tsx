import { isValidElement, type ReactElement, type ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"

import {
  CompartmentPopoverView,
  clampPopoverPosition,
  compartmentPopoverProps,
  isCameraAbovePlane,
  popoverBounds,
  type CompartmentPopoverViewProps,
} from "./CompartmentOverlay"
import { DragController } from "@/shared/ui/dragSession"
import { buildNewFreePocket } from "./PocketPanel"
import {
  INITIAL_POCKET_GESTURE,
  attachPointerEndCleanup,
  stepPocketGesture,
} from "./PocketOverlay"
import {
  canSplitCompartmentEqual,
  resizeModeTitle,
  resolveViewportMode,
  revealPocketEditor,
  shouldMountCompartmentOverlay,
  shouldMountCutoutOverlay,
  shouldMountDividerOverlay,
  shouldMountResizeOverlay,
  viewportModeAvailability,
  viewportModeHint,
} from "./viewportModes"
import { DEFAULT_BIN, binParamErrors, cavityContext, type BinParams } from "@/tools/gridfinity/core/bin"
import { compartments, splitEqual, withIds } from "@/tools/gridfinity/core/layout"
import { DEFAULT_POCKET_ITEM } from "@/tools/gridfinity/core/pockets"
import { shownText } from "@/tools/gridfinity/core/textTesting"
import type { Message } from "@/shared/message"

const shown = (m: Message | null) => m && shownText(m)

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
  if (typeof el.type === "function") {
    try {
      const rendered = (el.type as (props: Record<string, unknown>) => ReactNode)(el.props)
      collect(rendered, match, out)
    } catch {
      // Components that need hook context are skipped.
    }
  } else {
    collect(el.props.children as ReactNode, match, out)
  }
  return out
}

function basePopoverProps(overrides: Partial<CompartmentPopoverViewProps> = {}): CompartmentPopoverViewProps {
  return {
    index: 0,
    width: 39.6,
    depth: 81.6,
    vaseMode: false,
    canSplitX2: true,
    canSplitX3: false,
    canSplitY2: true,
    canSplitY3: true,
    tabStyle: undefined,
    tabFallback: "none",
    tabSide: undefined,
    tabSideFallback: "back",
    scoopStyle: undefined,
    scoopFallback: "none",
    scoopSide: undefined,
    scoopSideFallback: "front",
    hasPocketFill: false,
    pocketNote: null,
    onSplitEqual: vi.fn(),
    onTabStyle: vi.fn(),
    onTabSide: vi.fn(),
    onScoopStyle: vi.fn(),
    onScoopSide: vi.fn(),
    onAddPocket: vi.fn(),
    onEditPocketFill: vi.fn(),
    onClose: vi.fn(),
    ...overrides,
  }
}

describe("viewportModes helpers", () => {
  it("computes mode availability and resolves fallbacks across all solid/vaseMode combinations", () => {
    const normal = { solid: false, vaseMode: false }
    expect(viewportModeAvailability(normal)).toEqual({ select: true, dividers: true, cutouts: true, pockets: true, resize: true })
    expect(resolveViewportMode("select", normal)).toBe("select")
    expect(resolveViewportMode("dividers", normal)).toBe("dividers")
    expect(resolveViewportMode("cutouts", normal)).toBe("cutouts")
    expect(resolveViewportMode("pockets", normal)).toBe("pockets")

    const solid = { solid: true, vaseMode: false }
    expect(viewportModeAvailability(solid)).toEqual({ select: true, dividers: false, cutouts: false, pockets: true, resize: true })
    expect(resolveViewportMode("select", solid)).toBe("select")
    expect(resolveViewportMode("dividers", solid)).toBe("select")
    expect(resolveViewportMode("cutouts", solid)).toBe("select")
    expect(resolveViewportMode("pockets", solid)).toBe("pockets")

    const vase = { solid: false, vaseMode: true }
    expect(viewportModeAvailability(vase)).toEqual({ select: true, dividers: true, cutouts: true, pockets: false, resize: true })
    expect(resolveViewportMode("select", vase)).toBe("select")
    expect(resolveViewportMode("dividers", vase)).toBe("dividers")
    expect(resolveViewportMode("cutouts", vase)).toBe("cutouts")
    expect(resolveViewportMode("pockets", vase)).toBe("select")

    const both = { solid: true, vaseMode: true }
    expect(viewportModeAvailability(both)).toEqual({ select: true, dividers: false, cutouts: false, pockets: false, resize: true })
    expect(resolveViewportMode("select", both)).toBe("select")
    expect(resolveViewportMode("dividers", both)).toBe("select")
    expect(resolveViewportMode("cutouts", both)).toBe("select")
    expect(resolveViewportMode("pockets", both)).toBe("select")
    for (const p of [normal, solid, vase, both]) expect(resolveViewportMode("resize", p)).toBe("resize")
  })

  it("Redimensionar: its hint, and its handles mounted for a shown bin whatever the size asked for", () => {
    expect(shown(viewportModeHint("resize", { solid: true, vaseMode: true, pocketCount: 0, canEditDividers: false }))).toBe("Arraste uma alça para mudar a medida · Esc cancela")
    expect(shown(viewportModeHint("resize", { solid: false, vaseMode: false, pocketCount: 0, canEditDividers: true, heightInMm: true }))).toBe("Arraste uma alça para mudar a medida · altura em mm: edite no painel · Esc cancela")
    expect(shown(resizeModeTitle(false))).toBe("Arrastar alças para mudar a largura, a profundidade e a altura da caixa")
    expect(shown(resizeModeTitle(true))).toBe("Arrastar alças para mudar a largura e a profundidade da caixa (altura em mm: no painel)")
    expect(shouldMountResizeOverlay({ kind: "bin", hasBinPreview: true, mode: "resize" })).toBe(true)
    expect(shouldMountResizeOverlay({ kind: "bin", hasBinPreview: true, mode: "select" })).toBe(false)
    expect(shouldMountResizeOverlay({ kind: "bin", hasBinPreview: false, mode: "resize" })).toBe(false)
    expect(shouldMountResizeOverlay({ kind: "baseplate", hasBinPreview: true, mode: "resize" })).toBe(false)
    expect(shouldMountResizeOverlay({ kind: "lid", hasBinPreview: true, mode: "resize" })).toBe(false)
  })

  it("returns contextual pt-BR hints and handles edge cases", () => {
    expect(shown(viewportModeHint("select", { solid: false, vaseMode: false, pocketCount: 0, canEditDividers: true }))).toMatch(/compartimento/i)
    expect(
      viewportModeHint("select", { solid: true, vaseMode: false, pocketCount: 0, canEditDividers: true })
    ).toBeNull()
    expect(
      viewportModeHint("select", { solid: false, vaseMode: false, pocketCount: 0, canEditDividers: false })
    ).toBeNull()

    expect(shown(viewportModeHint("dividers", { solid: false, vaseMode: false, pocketCount: 0, canEditDividers: true }))).toMatch(/dividir/i)
    expect(
      viewportModeHint("dividers", { solid: true, vaseMode: false, pocketCount: 0, canEditDividers: true })
    ).toBeNull()
    expect(
      viewportModeHint("dividers", { solid: false, vaseMode: false, pocketCount: 0, canEditDividers: false })
    ).toBeNull()

    expect(shown(viewportModeHint("pockets", { solid: false, vaseMode: false, pocketCount: 2, canEditDividers: true }))).toMatch(/arrast/i)
    expect(shown(viewportModeHint("pockets", { solid: true, vaseMode: false, pocketCount: 0, canEditDividers: false }))).toMatch(/adicion/i)
    expect(
      viewportModeHint("pockets", { solid: false, vaseMode: true, pocketCount: 2, canEditDividers: true })
    ).toBeNull()

    expect(shown(viewportModeHint("cutouts", { solid: false, vaseMode: false, pocketCount: 0, canEditDividers: true, canEditCutouts: true }))).toContain("parede externa ou divisória")
    expect(shown(viewportModeHint("cutouts", { solid: false, vaseMode: true, pocketCount: 0, canEditDividers: true, canEditCutouts: true }))).toContain("parede externa")
    expect(
      viewportModeHint("cutouts", { solid: false, vaseMode: true, pocketCount: 0, canEditDividers: true, canEditCutouts: true })
    ).not.toContain("ou divisória")
    expect(
      viewportModeHint("cutouts", { solid: true, vaseMode: false, pocketCount: 0, canEditDividers: true, canEditCutouts: true })
    ).toBeNull()
    expect(
      viewportModeHint("cutouts", { solid: false, vaseMode: false, pocketCount: 0, canEditDividers: true, canEditCutouts: false })
    ).toBeNull()
  })

  it("keeps DividerOverlay mounted during transient invalidity while dragging a wall", () => {
    const base = {
      kind: "bin" as const,
      solid: false,
      binOver: false,
      hasBinPreview: true,
      valid: false,
      dividerDragging: true,
      mode: "dividers" as const,
    }
    expect(shouldMountDividerOverlay(base)).toBe(true)
    expect(shouldMountDividerOverlay({ ...base, dividerDragging: false })).toBe(false)
    expect(shouldMountDividerOverlay({ ...base, mode: "select" })).toBe(false)
    expect(shouldMountDividerOverlay({ ...base, solid: true })).toBe(false)
    const cutBase = { kind: "bin" as const, solid: false, binOver: false, hasBinPreview: true, mode: "cutouts" as const }
    expect(shouldMountCutoutOverlay(cutBase)).toBe(true)
    expect(shouldMountCutoutOverlay({ ...cutBase, mode: "select" })).toBe(false)
    expect(shouldMountCutoutOverlay({ ...cutBase, solid: true })).toBe(false)
    expect(shouldMountCutoutOverlay({ ...cutBase, binOver: true })).toBe(false)
    expect(shouldMountCutoutOverlay({ ...cutBase, hasBinPreview: false })).toBe(false)
    expect(
      shouldMountCompartmentOverlay({
        kind: "bin",
        solid: false,
        binOver: false,
        hasBinPreview: true,
        valid: true,
        mode: "select",
      })
    ).toBe(true)
    expect(
      shouldMountCompartmentOverlay({
        kind: "bin",
        solid: false,
        binOver: false,
        hasBinPreview: true,
        valid: false,
        mode: "select",
      })
    ).toBe(false)
    expect(shouldMountCompartmentOverlay({ kind: "bin", solid: false, binOver: false, hasBinPreview: true, valid: false, labelTextOnly: true, mode: "select" })).toBe(true)
    expect(shouldMountCompartmentOverlay({ kind: "bin", solid: false, binOver: false, hasBinPreview: true, valid: false, labelTextOnly: true, mode: "dividers" })).toBe(false)
  })

  it("checks equal compartment splitting against minimum compartment width", () => {
    const wideBin: BinParams = { ...DEFAULT_BIN, cellsX: 2, cellsY: 1 }
    const wideCtx = cavityContext(wideBin)
    const wideLayout = withIds(wideBin.layout)
    const [wideComp] = compartments(wideLayout, wideCtx)
    expect(canSplitCompartmentEqual(wideLayout, wideComp.path, "x", 2, wideCtx)).toBe(true)
    expect(canSplitCompartmentEqual(wideLayout, wideComp.path, "x", 3, wideCtx)).toBe(true)
    expect(canSplitCompartmentEqual(wideLayout, wideComp.path, "y", 2, wideCtx)).toBe(true)
    expect(canSplitCompartmentEqual(wideLayout, wideComp.path, "y", 3, wideCtx)).toBe(true)

    const oneCell: BinParams = { ...DEFAULT_BIN, cellsX: 1, cellsY: 1 }
    const oneCtx = cavityContext(oneCell)
    const splitOnce = splitEqual(withIds(oneCell.layout), [], "x", 3, oneCtx)
    const splitTwice = splitEqual(splitOnce, compartments(splitOnce, oneCtx)[0].path, "x", 2, oneCtx)
    const narrowComp = compartments(splitTwice, oneCtx)[0]
    expect(canSplitCompartmentEqual(splitTwice, narrowComp.path, "x", 2, oneCtx)).toBe(false)
    expect(canSplitCompartmentEqual(splitTwice, narrowComp.path, "x", 3, oneCtx)).toBe(false)
  })

  it("adds consecutive valid pockets from the panel with gaps in the existing ids and ids beyond Number.MAX_SAFE_INTEGER", () => {
    const bigIdBin = {
      ...DEFAULT_BIN,
      cellsX: 2,
      cellsY: 2,
      heightUnits: 4,
      floorTop: 18,
      tabStyle: "none",
      scoopStyle: "none",
      pocketItems: [
        { ...DEFAULT_POCKET_ITEM, id: "p1", x: -25, y: 0, rotation: 0 },
        { ...DEFAULT_POCKET_ITEM, id: "p9007199254740992", x: 25, y: 0, rotation: 0 },
      ],
    } satisfies BinParams
    const items = [...bigIdBin.pocketItems]
    for (let i = 0; i < 2; i++) {
      const created = buildNewFreePocket({ ...bigIdBin, pocketItems: items }, items, DEFAULT_POCKET_ITEM)
      expect(created.id).not.toBe("")
      expect(items.map((item) => item.id)).not.toContain(created.id)
      items.push(created)
      expect(binParamErrors({ ...bigIdBin, pocketItems: items })).toEqual([])
    }
  })
})

describe("PocketOverlay gesture ownership and DragController", () => {
  it("claims controls on direct pointerdown without prior hover and releases on Escape/mode switch", () => {
    let state = INITIAL_POCKET_GESTURE
    state = stepPocketGesture(state, { type: "pocketDown", index: 0, draggable: true, pointerId: 1 })
    expect(state.owner).toBe("pocket")
    expect(state.pointerId).toBe(1)
    expect(state.controlsDisabledByOverlay).toBe(true)
    expect(state.hover).toBe(0)

    state = stepPocketGesture(state, { type: "dragStart", pointerId: 1 })
    expect(state.dragging).toBe(true)
    expect(state.controlsDisabledByOverlay).toBe(true)

    state = stepPocketGesture(state, { type: "sessionEnd" })
    expect(state).toEqual(INITIAL_POCKET_GESTURE)
  })

  it("never disables OrbitControls when orbiting from empty space across a pocket", () => {
    let state = INITIAL_POCKET_GESTURE
    state = stepPocketGesture(state, { type: "orbitStart" })
    expect(state.owner).toBe("orbit")
    expect(state.controlsDisabledByOverlay).toBe(false)

    state = stepPocketGesture(state, { type: "hover", index: 0, interactive: true })
    expect(state.hover).toBeNull()
    expect(state.controlsDisabledByOverlay).toBe(false)

    state = stepPocketGesture(state, { type: "pocketDown", index: 0, draggable: true, pointerId: 2 })
    expect(state.owner).toBe("orbit")
    expect(state.controlsDisabledByOverlay).toBe(false)

    state = stepPocketGesture(state, { type: "orbitEnd" })
    expect(state.owner).toBe("none")
  })

  it("reverts an active drag and releases controls when leaving interactive mode or pressing Escape", () => {
    const effects: string[] = []
    let idleCount = 0
    const ctrl = new DragController(
      (fx) => effects.push(fx),
      () => {
        idleCount += 1
      }
    )
    const target = new EventTarget()
    let state = stepPocketGesture(INITIAL_POCKET_GESTURE, { type: "pocketDown", index: 0, draggable: true, pointerId: 1 })
    ctrl.down(100, 100, 1, target)
    expect(ctrl.move(120, 100)).toBe("dragging")
    state = stepPocketGesture(state, { type: "dragStart", pointerId: 1 })
    expect(effects).toEqual(["begin"])
    expect(state.controlsDisabledByOverlay).toBe(true)

    ctrl.escape()
    state = stepPocketGesture(state, { type: "setInteractive", interactive: false })
    expect(effects).toEqual(["begin", "revert"])
    expect(idleCount).toBe(1)
    expect(state.owner).toBe("none")
    expect(state.hover).toBeNull()
    expect(state.dragging).toBe(false)
    expect(state.controlsDisabledByOverlay).toBe(false)
  })

  it("ignores a second pointer while a pocket drag is active (multi-touch isolation)", () => {
    let state = stepPocketGesture(INITIAL_POCKET_GESTURE, { type: "pocketDown", index: 0, draggable: true, pointerId: 10 })
    state = stepPocketGesture(state, { type: "dragStart", pointerId: 10 })
    expect(state.owner).toBe("pocket")
    expect(state.pointerId).toBe(10)
    expect(state.controlsDisabledByOverlay).toBe(true)

    state = stepPocketGesture(state, { type: "pocketDown", index: 1, draggable: true, pointerId: 20 })
    state = stepPocketGesture(state, { type: "orbitStart" })
    state = stepPocketGesture(state, { type: "sessionEnd", pointerId: 20 })
    expect(state.owner).toBe("pocket")
    expect(state.pointerId).toBe(10)
    expect(state.dragging).toBe(true)
    expect(state.controlsDisabledByOverlay).toBe(true)

    state = stepPocketGesture(state, { type: "sessionEnd", pointerId: 10 })
    expect(state).toEqual(INITIAL_POCKET_GESTURE)
  })

  it("detaches pointerup/pointercancel listeners immediately on manual cleanup (Escape/mode switch/unmount)", () => {
    const target = new EventTarget()
    const onEnd = vi.fn()
    const detach = attachPointerEndCleanup(target, 5, onEnd)

    const other = new Event("pointerup") as Event & { pointerId: number }
    other.pointerId = 9
    target.dispatchEvent(other)
    expect(onEnd).not.toHaveBeenCalled()

    detach()
    const sameUp = new Event("pointerup") as Event & { pointerId: number }
    sameUp.pointerId = 5
    const sameCancel = new Event("pointercancel") as Event & { pointerId: number }
    sameCancel.pointerId = 5
    target.dispatchEvent(sameUp)
    target.dispatchEvent(sameCancel)
    expect(onEnd).not.toHaveBeenCalled()

    attachPointerEndCleanup(target, 5, onEnd)
    target.dispatchEvent(sameCancel)
    target.dispatchEvent(sameUp)
    expect(onEnd).toHaveBeenCalledTimes(1)
  })

})

describe("CompartmentOverlay camera side and popover clamping (click tracking: rimClick.test.ts)", () => {
  it("hides popover and interactions when camera is at or below the cavity plane (De baixo)", () => {
    expect(isCameraAbovePlane(120, 21.25)).toBe(true)
    expect(isCameraAbovePlane(21.25, 21.25)).toBe(false)
    expect(isCameraAbovePlane(-120, 21.25)).toBe(false)
  })

  it("keeps the edit menu below the measurements when the toolbar is docked", () => {
    const [, top] = clampPopoverPosition(100, 20, 934, 744, 240, 280)
    expect(top).toBeGreaterThanOrEqual(50)
  })

  it.each([
    { width: 320, height: 480, toolbar: 0, bottom: 480, anchor: [160, 240] },
    { width: 1200, height: 800, toolbar: 0, bottom: 700, anchor: [1150, 780] },
    { width: 1200, height: 120, toolbar: 0, bottom: 120, anchor: [600, 100] },
    { width: 320, height: 280, toolbar: 112, bottom: 280, anchor: [160, 100] },
  ])("keeps the popover reachable in a $width × $height viewport", ({ width, height, toolbar, bottom, anchor: [x, y] }) => {
    const panelWidth = 240
    const panelHeight = 280
    const [left, top] = clampPopoverPosition(x, y, width, height, panelWidth, panelHeight, toolbar)
    const bounds = popoverBounds(width, height, toolbar)
    expect(left).toBeGreaterThanOrEqual(0)
    expect(left + panelWidth).toBeLessThanOrEqual(width)
    expect(top).toBeGreaterThanOrEqual(toolbar)
    expect(Math.min(panelHeight, bounds.maxHeight)).toBeGreaterThan(0)
    expect(top + Math.min(panelHeight, bounds.maxHeight)).toBeLessThanOrEqual(bottom)
  })
})

describe("revealPocketEditor sidebar navigation", () => {
  it("expands/jumps to sec-bin-bolsoes and focuses the pocket selector", () => {
    const headingFocus = vi.fn()
    const selectFocus = vi.fn()
    const scrollIntoView = vi.fn()
    const expandClick = vi.fn()
    const section = {
      scrollIntoView,
      querySelector: (selector: string) => {
        if (selector.includes('aria-expanded="false"')) return { click: expandClick }
        if (selector.includes("[data-section-heading]")) return { focus: headingFocus }
        return null
      },
    }
    const fakeDoc = {
      getElementById: (id: string) => (id === "sec-bin-bolsoes" ? section : null),
      querySelector: (selector: string) =>
        selector === "#sec-bin-bolsoes [data-pocket-select]" ? { focus: selectFocus } : null,
    } as unknown as Document

    expect(revealPocketEditor(fakeDoc)).toBe(true)
    expect(expandClick).toHaveBeenCalled()
    expect(scrollIntoView).toHaveBeenCalled()
    expect(selectFocus).toHaveBeenCalled()
  })
})

describe("CompartmentPopoverView", () => {
  it("renders compartment number, dimensions, split actions, conditional tab/scoop sides, and pocket actions", () => {
    const htmlNone = renderToStaticMarkup(<CompartmentPopoverView {...basePopoverProps({ hasPocketFill: true })} />)
    expect(htmlNone).toContain("Compartimento 1")
    expect(htmlNone).toContain("39,6 × 81,6 mm")
    expect(htmlNone).toContain("÷2 X")
    expect(htmlNone).toContain("÷3 X")
    expect(htmlNone).toContain("÷2 Y")
    expect(htmlNone).toContain("÷3 Y")
    expect(htmlNone).toContain("Adicionar bolsão")
    expect(htmlNone).toContain("Editar grade")
    expect(htmlNone).not.toContain("Lado da etiqueta do compartimento 1")
    expect(htmlNone).not.toContain("Lado da concha do compartimento 1")

    const htmlActive = renderToStaticMarkup(
      <CompartmentPopoverView
        {...basePopoverProps({
          index: 2,
          tabFallback: "full",
          scoopStyle: "rounded",
          hasPocketFill: false,
        })}
      />
    )
    expect(htmlActive).toContain("Compartimento 3")
    expect(htmlActive).toContain("Lado da etiqueta do compartimento 3")
    expect(htmlActive).toContain("Lado da concha do compartimento 3")
    expect(htmlActive).not.toContain("Editar grade")
  })

  it("shows why the last Adicionar bolsão was refused, keeps the button and points to manual placement", () => {
    const html = renderToStaticMarkup(
      <CompartmentPopoverView {...basePopoverProps({ pocketNote: "O fundo do bolsão fica abaixo de z = 5,65 mm: suba o piso." })} />
    )
    expect(html).toContain('role="status"')
    expect(html).toContain("5,65 mm")
    expect(html).toContain("modo Bolsões")
    expect(html).not.toMatch(/disabled=""[^>]*>Adicionar bolsão/)
    expect(renderToStaticMarkup(<CompartmentPopoverView {...basePopoverProps()} />)).not.toContain('role="status"')

    const onApply = vi.fn()
    const props = basePopoverProps({ pocketNote: "O piso precisa estar em pelo menos 10,65 mm.", pocketFixes: [{ label: "Usar topo do piso de 10,65 mm e adicionar", onApply }] })
    const fixButton = collect(CompartmentPopoverView(props), (el) => el.props.children === "Usar topo do piso de 10,65 mm e adicionar")[0]
    ;(fixButton.props.onClick as () => void)()
    expect(onApply).toHaveBeenCalledOnce()
    expect(renderToStaticMarkup(<CompartmentPopoverView {...props} />)).toContain("Ou posicione-o à mão no modo Bolsões.")
  })

  it("hides tab, scoop, and pocket controls in vaseMode while keeping divide-N buttons", () => {
    const html = renderToStaticMarkup(
      <CompartmentPopoverView
        {...basePopoverProps({
          vaseMode: true,
          tabFallback: "full",
          scoopFallback: "rounded",
          hasPocketFill: true,
        })}
      />
    )
    expect(html).toContain("Compartimento 1")
    expect(html).toContain("÷2 X")
    expect(html).toContain("÷3 Y")
    expect(html).not.toContain("Etiqueta")
    expect(html).not.toContain("Concha")
    expect(html).not.toContain("Adicionar bolsão")
    expect(html).not.toContain("Editar grade")
  })

  it("invokes all callbacks with expected arguments and isolates pointer/click/wheel events", () => {
    const props = basePopoverProps({
      tabFallback: "full",
      scoopFallback: "rounded",
      hasPocketFill: true,
    })
    const tree = CompartmentPopoverView(props)

    const root = tree as AnyElement
    const stopPointer = vi.fn()
    const stopClick = vi.fn()
    const stopWheel = vi.fn()
    ;(root.props.onPointerDown as (e: { stopPropagation: () => void }) => void)({ stopPropagation: stopPointer })
    ;(root.props.onClick as (e: { stopPropagation: () => void }) => void)({ stopPropagation: stopClick })
    ;(root.props.onWheel as (e: { stopPropagation: () => void }) => void)({ stopPropagation: stopWheel })
    expect(stopPointer).toHaveBeenCalledTimes(1)
    expect(stopClick).toHaveBeenCalledTimes(1)
    expect(stopWheel).toHaveBeenCalledTimes(1)

    const buttons = collect(tree, (el) => el.type === "button")
    const byLabel = (label: string) => buttons.find((b) => b.props["aria-label"] === label)
    const byText = (text: string) => buttons.find((b) => b.props.children === text)

    ;(byLabel("Dividir em 2 no eixo X")!.props.onClick as () => void)()
    ;(byLabel("Dividir em 3 no eixo Y")!.props.onClick as () => void)()
    ;(byText("Adicionar bolsão")!.props.onClick as () => void)()
    ;(byText("Editar grade")!.props.onClick as () => void)()
    ;(byLabel("Fechar")!.props.onClick as () => void)()

    expect(props.onSplitEqual).toHaveBeenNthCalledWith(1, "x", 2)
    expect(props.onSplitEqual).toHaveBeenNthCalledWith(2, "y", 3)
    expect(props.onAddPocket).toHaveBeenCalledTimes(1)
    expect(props.onEditPocketFill).toHaveBeenCalledTimes(1)
    expect(props.onClose).toHaveBeenCalledTimes(1)

    const selects = collect(tree, (el) => el.type === "select")
    const selectByLabel = (label: string) => selects.find((s) => s.props["aria-label"] === label)

    ;(selectByLabel("Etiqueta do compartimento 1")!.props.onChange as (e: { currentTarget: { value: string } }) => void)({
      currentTarget: { value: "left" },
    })
    ;(selectByLabel("Etiqueta do compartimento 1")!.props.onChange as (e: { currentTarget: { value: string } }) => void)({
      currentTarget: { value: "" },
    })
    ;(selectByLabel("Lado da etiqueta do compartimento 1")!.props.onChange as (e: { currentTarget: { value: string } }) => void)({
      currentTarget: { value: "right" },
    })
    ;(selectByLabel("Concha do compartimento 1")!.props.onChange as (e: { currentTarget: { value: string } }) => void)({
      currentTarget: { value: "chamfer" },
    })
    ;(selectByLabel("Lado da concha do compartimento 1")!.props.onChange as (e: { currentTarget: { value: string } }) => void)({
      currentTarget: { value: "left" },
    })

    expect(props.onTabStyle).toHaveBeenNthCalledWith(1, "left")
    expect(props.onTabStyle).toHaveBeenNthCalledWith(2, undefined)
    expect(props.onTabSide).toHaveBeenCalledWith("right")
    expect(props.onScoopStyle).toHaveBeenCalledWith("chamfer")
    expect(props.onScoopSide).toHaveBeenCalledWith("left")
  })

  it("handles missing or null override maps safely and computes no pocket placement when the popover opens", () => {
    const malformed = {
      ...DEFAULT_BIN,
      tabOverrides: undefined,
      tabSideOverrides: null,
      scoopOverrides: undefined,
      scoopSideOverrides: null,
      pocketFills: undefined,
    } as unknown as BinParams
    const ctx = cavityContext(malformed)
    const layout = withIds(malformed.layout)
    const [comp] = compartments(layout, ctx)

    const built = compartmentPopoverProps(malformed, layout, ctx, comp, 0, {
      onSplitEqual: vi.fn(),
      onTabStyle: vi.fn(),
      onTabSide: vi.fn(),
      onScoopStyle: vi.fn(),
      onScoopSide: vi.fn(),
      onAddPocket: vi.fn(),
      onEditPocketFill: vi.fn(),
      onClose: vi.fn(),
    })

    expect(built.tabStyle).toBeUndefined()
    expect(built.tabSide).toBeUndefined()
    expect(built.scoopStyle).toBeUndefined()
    expect(built.scoopSide).toBeUndefined()
    expect(built.hasPocketFill).toBe(false)
    expect(built.pocketNote).toBeNull()
    expect(() => renderToStaticMarkup(<CompartmentPopoverView {...built} />)).not.toThrow()
  })
})
