import { loadedFonts } from "@/shared/text/fonts"
import { isValidElement, type ReactElement, type ReactNode } from "react"
import { renderToStaticMarkup as renderToStaticMarkupRaw } from "react-dom/server"
import { IntlProvider, catalogs } from "@/i18n/testing"
import { createTranslator } from "next-intl"
import { describe, expect, it, vi } from "vitest"
import { messageText } from "@/i18n/testing"
import { shownText } from "@/tools/gridfinity/core/textTesting"

import { PlateSizingFields } from "./PlateSizingFields"
import { BaseplatePanelView } from "./BaseplatePanel"
import { formatPruneNotice, pruneCutsWithReport, reconcilePruneNotice, type PruneNoticeState } from "./platePrune"
import { DiagnosticsContext, type DiagnosticsUI } from "./diagnosticsContext"
import { BedAreaControl, BedAreaControlView, parseBedDraft, reconcileBedDraft, type BedDraft } from "@/shared/bed/BedAreaControl"
import {
  EMPTY_SET_DRAFTS,
  EntryRowView,
  SetSheetView,
  entryErrorCause,
  hasActiveSetDraft,
  isValidQuantityDraft,
  reconcileSetDrafts,
  suggestedQuantity,
  type EntryNameDraft,
  type EntryQtyDraft,
  type SetSheetDrafts,
} from "./SetSheet"
import { historyReducer, type State } from "@/shared/ui/useHistory"
import { baseplateSummary } from "@/tools/gridfinity/core/assembly"
import { DEFAULT_BASEPLATE, withBedArea, type BaseplateParams } from "@/tools/gridfinity/core/baseplate"
import { DEFAULT_BIN } from "@/tools/gridfinity/core/bin"
import { DEFAULT_LID } from "@/tools/gridfinity/core/lid"
import { DEFAULT_BED_AREA, type BedArea } from "@/shared/bed/bedArea"
import type { Analysis } from "@/tools/gridfinity/core/project/diagnostics"
import { analyze } from "@/tools/gridfinity/core/project/rules"
import { MAX_QUANTITY, addEntry, duplicateEntry, emptySet, removeEntry, setQuantity, type PartSet, type SetEntry } from "@/tools/gridfinity/core/project/set"
import { snapshotPart } from "@/tools/gridfinity/core/project/snapshot"

// Some views here are called as plain functions, outside a render: their translator can't read the provider.
vi.mock("@/shared/ui/useMessage", () => ({ useMessage: () => (m: Parameters<typeof messageText>[0]) => messageText(m) }))
vi.mock("next-intl", async (load) => {
  const intl = await load<typeof import("next-intl")>()
  const { default: messages } = await import("../../../../messages/pt-BR")
  return { ...intl, useTranslations: (namespace?: string) => intl.createTranslator({ locale: "pt-BR", messages, namespace: namespace as never }) }
})

const renderToStaticMarkup = (el: ReactNode) => renderToStaticMarkupRaw(<IntlProvider>{el}</IntlProvider>)

const bedCopy = createTranslator({ locale: "pt-BR", messages: catalogs["pt-BR"], namespace: "shared.bed.control" })

type AnyElement = ReactElement<Record<string, unknown>>

function collect(node: ReactNode, pred: (el: AnyElement) => boolean, out: AnyElement[] = []): AnyElement[] {
  if (Array.isArray(node)) {
    for (const child of node) collect(child, pred, out)
    return out
  }
  if (!isValidElement(node)) return out
  const el = node as AnyElement
  if (pred(el)) out.push(el)
  if ("children" in el.props) collect(el.props.children as ReactNode, pred, out)
  return out
}

function textOf(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node)
  if (Array.isArray(node)) return node.map(textOf).join("")
  if (isValidElement(node)) return textOf((node as AnyElement).props.children as ReactNode)
  return ""
}

const ui = (analysis: Analysis) =>
  ({ analysis, focus: null, requestFocus: () => {}, claim: () => false, applyRepair: () => {}, leaveVase: () => {}, dragging: false }) as unknown as DiagnosticsUI

const validEntry = (quantity = 2): SetEntry => ({
  id: "e1",
  quantity,
  part: snapshotPart({ kind: "bin", params: DEFAULT_BIN }),
})

describe("SetSheet: invalid row cause and Abrir no editor (diagnostics.md:114)", () => {
  it("shows the specific diagnostic message instead of generic text, renders a single Abrir no editor control on invalid rows, and keeps the icon button on valid rows", () => {
    const invalidBin: SetEntry = {
      id: "e1",
      quantity: 1,
      part: snapshotPart({ kind: "bin", params: { ...DEFAULT_BIN, wallThickness: 0 } }),
    }
    const invalidPlate: SetEntry = {
      id: "e2",
      quantity: 1,
      part: snapshotPart({ kind: "baseplate", params: { ...DEFAULT_BASEPLATE, style: "weighted", weightPocketDepth: 7 } }),
    }
    const invalidLid: SetEntry = {
      id: "e3",
      quantity: 1,
      part: snapshotPart({ kind: "lid", params: { ...DEFAULT_LID, top: "flat", floorTop: 5 } }),
    }

    const binCause = entryErrorCause(invalidBin, DEFAULT_BED_AREA)
    expect(shownText(binCause!)).not.toContain("parâmetros inválidos: abra no editor")
    expect(shownText(binCause!)).toMatch(/parede/i)
    expect(shownText(entryErrorCause(invalidPlate, DEFAULT_BED_AREA)!)).toMatch(/bolso do peso/i)
    expect(shownText(entryErrorCause(invalidLid, DEFAULT_BED_AREA)!)).toMatch(/topo plano/i)

    const onOpen = vi.fn()
    const props = {
      entry: invalidBin,
      bedArea: DEFAULT_BED_AREA,
      fonts: loadedFonts(),
      onChange: vi.fn(),
      onOpen,
      full: false,
      nameDraft: null as EntryNameDraft | null,
      setNameDraft: vi.fn(),
      qtyDraft: null as EntryQtyDraft | null,
      setQtyDraft: vi.fn(),
      qtyId: "qty-1",
    }
    const html = renderToStaticMarkup(<EntryRowView {...props} />)
    expect(html).toContain(`role="alert"`)
    expect(html).toContain(shownText(binCause!))

    const findOpenControls = (tree: ReactNode) =>
      collect(
        tree,
        (el) =>
          typeof el.props.onClick === "function" &&
          (el.props["aria-label"] === "Abrir no editor" || textOf(el.props.children as ReactNode).trim() === "Abrir no editor")
      )

    const invalidOpenControls = findOpenControls(EntryRowView(props))
    expect(invalidOpenControls).toHaveLength(1)
    ;(invalidOpenControls[0].props.onClick as () => void)()
    expect(onOpen).toHaveBeenCalledTimes(1)
    expect(onOpen).toHaveBeenCalledWith(invalidBin.part)

    onOpen.mockClear()
    const validRow = validEntry(2)
    const validOpenControls = findOpenControls(EntryRowView({ ...props, entry: validRow }))
    expect(validOpenControls).toHaveLength(1)
    ;(validOpenControls[0].props.onClick as () => void)()
    expect(onOpen).toHaveBeenCalledTimes(1)
    expect(onOpen).toHaveBeenCalledWith(validRow.part)
  })
})

describe("SetSheet: invalid quantity range message, row reconciliation and Escape handling (diagnostics.md:114)", () => {
  it("computes nearest valid integer for numeric drafts and falls back for non-numeric/empty drafts", () => {
    expect(isValidQuantityDraft("1")).toBe(true)
    expect(isValidQuantityDraft("999")).toBe(true)
    expect(isValidQuantityDraft("0")).toBe(false)
    expect(isValidQuantityDraft("1500")).toBe(false)
    expect(isValidQuantityDraft("2.5")).toBe(false)
    expect(isValidQuantityDraft("abc")).toBe(false)
    expect(isValidQuantityDraft("")).toBe(false)

    expect(suggestedQuantity("0", 5)).toBe(1)
    expect(suggestedQuantity("-4", 5)).toBe(1)
    expect(suggestedQuantity("1500", 5)).toBe(MAX_QUANTITY)
    expect(suggestedQuantity("2.5", 5)).toBe(3)
    expect(suggestedQuantity("2,5", 5)).toBe(3)
    expect(suggestedQuantity("abc", 5)).toBe(5)
    expect(suggestedQuantity("", 5)).toBe(5)
  })

  it.each([
    ["0", 1],
    ["1500", MAX_QUANTITY],
    ["2.5", 3],
    ["abc", 4],
  ])("invalid draft %s marks aria-invalid, links aria-describedby, preserves draft on blur, and applies Usar %d", (draft, expected) => {
    const entry = validEntry(4)
    let currentSet: PartSet = addEntry(emptySet(), entry.part, 4)
    const setQtyDraft = vi.fn()
    const onChange = (fn: (s: PartSet) => PartSet) => {
      currentSet = fn(currentSet)
    }
    const row = currentSet.entries[0]
    const props = {
      entry: row,
      bedArea: DEFAULT_BED_AREA,
      fonts: loadedFonts(),
      onChange,
      onOpen: vi.fn(),
      full: false,
      nameDraft: null as EntryNameDraft | null,
      setNameDraft: vi.fn(),
      qtyDraft: { kind: row.part.kind, params: row.part.params, expectedQty: row.quantity, text: draft } as EntryQtyDraft,
      setQtyDraft,
      qtyId: "qty-test",
    }

    const html = renderToStaticMarkup(<EntryRowView {...props} />)
    expect(html).toContain('id="qty-test"')
    expect(html).toContain('aria-invalid="true"')
    expect(html).toContain('aria-describedby="qty-test-erro"')
    expect(html).toContain('id="qty-test-erro"')
    expect(html).toContain('role="alert"')
    expect(html).toContain(`Quantidade deve ser um inteiro de 1 a ${MAX_QUANTITY}.`)
    expect(html).toContain(`Usar ${expected}`)

    // Blur keeps the invalid draft, so clicking "Usar …" still works.
    const tree = EntryRowView(props)
    const qtyInput = collect(tree, (el) => el.props.id === "qty-test")[0]
    expect(qtyInput).toBeDefined()
    ;(qtyInput.props.onBlur as () => void)()
    expect(setQtyDraft).not.toHaveBeenCalled()

    ;(qtyInput.props.onKeyDown as (e: { key: string }) => void)({ key: "Escape" })
    expect(setQtyDraft).toHaveBeenCalledWith(null)
    setQtyDraft.mockClear()

    const fixBtn = collect(tree, (el) => textOf(el.props.children as ReactNode) === `Usar ${expected}`)[0]
    expect(fixBtn).toBeDefined()
    ;(fixBtn.props.onClick as () => void)()
    expect(currentSet.entries[0].quantity).toBe(expected)
    expect(setQtyDraft).toHaveBeenCalledWith(null)

    setQtyDraft.mockClear()
    const minusBtn = collect(tree, (el) => el.props["aria-label"] === "Menos uma")[0]
    ;(minusBtn.props.onClick as () => void)()
    expect(setQtyDraft).toHaveBeenCalledWith(null)
  })

  it("clears stale quantity and name drafts when a set entry is replaced with a different part reusing the same entry.id", () => {
    const entryA: SetEntry = {
      id: "e1",
      quantity: 4,
      part: snapshotPart({ kind: "bin", params: DEFAULT_BIN }),
    }
    const entryB: SetEntry = {
      id: "e1",
      quantity: 7,
      part: snapshotPart({ kind: "baseplate", params: DEFAULT_BASEPLATE }),
    }
    let currentSet: PartSet = { ...emptySet(), entries: [entryA] }
    let drafts: SetSheetDrafts = EMPTY_SET_DRAFTS
    const setDrafts = (update: SetSheetDrafts | ((prev: SetSheetDrafts) => SetSheetDrafts)) => {
      drafts = typeof update === "function" ? update(drafts) : update
    }

    const renderRow = () => {
      const sheetTree = SetSheetView({
        returnFocus: () => null,
        open: true,
        onOpenChange: vi.fn(),
        set: currentSet,
        bedArea: DEFAULT_BED_AREA,
        fonts: loadedFonts(),
        onChange: (fn) => {
          currentSet = fn(currentSet)
        },
        onAddCurrent: null,
        currentLabel: "Caixa",
        onOpen: vi.fn(),
        onExport: vi.fn(),
        exporting: false,
        progress: null,
        onCancelExport: vi.fn(),
        onSaveFile: vi.fn(),
        onReadFile: async () => currentSet,
        onReplace: vi.fn(),
        message: null,
        drafts,
        setDrafts,
        pending: null,
        setPending: vi.fn(),
        fileError: null,
        setFileError: vi.fn(),
        fileRef: { current: null },
        idPrefix: "sheet",
      })
      const rowEl = collect(sheetTree, (el) => el.type === EntryRowView)[0]
      expect(rowEl).toBeDefined()
      return EntryRowView(rowEl.props as unknown as Parameters<typeof EntryRowView>[0])
    }

    const rowTreeA = renderRow()
    const qtyInputA = collect(rowTreeA, (el) => el.props.id === "sheet-e1")[0]
    const nameInputA = collect(rowTreeA, (el) => el.props["aria-label"] === "Nome da peça")[0]
    ;(qtyInputA.props.onChange as (e: { currentTarget: { value: string } }) => void)({ currentTarget: { value: "0" } })
    ;(nameInputA.props.onChange as (e: { currentTarget: { value: string } }) => void)({ currentTarget: { value: "Rascunho antigo" } })

    const rowTreeAWithDraft = renderRow()
    expect(collect(rowTreeAWithDraft, (el) => el.props.id === "sheet-e1")[0].props.value).toBe("0")
    expect(collect(rowTreeAWithDraft, (el) => textOf(el.props.children as ReactNode) === "Usar 1")).toHaveLength(1)

    // A different part reusing id "e1".
    currentSet = { ...emptySet(), entries: [entryB] }
    const rowTreeB = renderRow()
    const qtyInputB = collect(rowTreeB, (el) => el.props.id === "sheet-e1")[0]
    const nameInputB = collect(rowTreeB, (el) => el.props["aria-label"] === "Nome da peça")[0]
    expect(qtyInputB.props.value).toBe("7")
    expect(qtyInputB.props["aria-invalid"]).toBeUndefined()
    expect(nameInputB.props.value).toBe(entryB.part.name)
    expect(collect(rowTreeB, (el) => textOf(el.props.children as ReactNode) === "Usar 1")).toHaveLength(0)
    expect(hasActiveSetDraft(currentSet, drafts)).toBe(false)
  })

  it("Escape with an active draft dismisses the draft without closing the Sheet, and a second Escape closes it", () => {
    let currentSet: PartSet = { ...emptySet(), entries: [validEntry(4)] }
    let drafts: SetSheetDrafts = EMPTY_SET_DRAFTS
    const setDrafts = (update: SetSheetDrafts | ((prev: SetSheetDrafts) => SetSheetDrafts)) => {
      drafts = typeof update === "function" ? update(drafts) : update
    }
    const onOpenChange = vi.fn()

    const renderSheet = () =>
      SetSheetView({
        returnFocus: () => null,
        open: true,
        onOpenChange,
        set: currentSet,
        bedArea: DEFAULT_BED_AREA,
        fonts: loadedFonts(),
        onChange: (fn) => {
          currentSet = fn(currentSet)
        },
        onAddCurrent: null,
        currentLabel: "Caixa",
        onOpen: vi.fn(),
        onExport: vi.fn(),
        exporting: false,
        progress: null,
        onCancelExport: vi.fn(),
        onSaveFile: vi.fn(),
        onReadFile: async () => currentSet,
        onReplace: vi.fn(),
        message: null,
        drafts,
        setDrafts,
        pending: null,
        setPending: vi.fn(),
        fileError: null,
        setFileError: vi.fn(),
        fileRef: { current: null },
        idPrefix: "sheet",
      })

    // Like Radix DismissableLayer: onEscapeKeyDown first, onOpenChange(false) only when not defaultPrevented.
    const pressEscapeOnSheet = () => {
      const sheetTree = renderSheet() as AnyElement
      const sheetContent = collect(sheetTree, (el) => typeof el.props.onEscapeKeyDown === "function")[0]
      expect(sheetContent).toBeDefined()
      let defaultPrevented = false
      const event = {
        key: "Escape",
        preventDefault: () => {
          defaultPrevented = true
        },
        get defaultPrevented() {
          return defaultPrevented
        },
      }
      ;(sheetContent.props.onEscapeKeyDown as (e: typeof event) => void)(event)
      if (!event.defaultPrevented) {
        ;(sheetTree.props.onOpenChange as (open: boolean) => void)(false)
      }
      return event.defaultPrevented
    }

    const rowEl = collect(renderSheet(), (el) => el.type === EntryRowView)[0]
    const rowTree = EntryRowView(rowEl.props as unknown as Parameters<typeof EntryRowView>[0])
    const qtyInput = collect(rowTree, (el) => el.props.id === "sheet-e1")[0]
    ;(qtyInput.props.onChange as (e: { currentTarget: { value: string } }) => void)({ currentTarget: { value: "0" } })

    const rowWithDraft = EntryRowView(collect(renderSheet(), (el) => el.type === EntryRowView)[0].props as unknown as Parameters<typeof EntryRowView>[0])
    expect(collect(rowWithDraft, (el) => el.props.id === "sheet-e1")[0].props.value).toBe("0")
    expect(collect(rowWithDraft, (el) => textOf(el.props.children as ReactNode) === "Usar 1")).toHaveLength(1)

    expect(pressEscapeOnSheet()).toBe(true)
    expect(onOpenChange).not.toHaveBeenCalled()

    const rowAfterFirstEscape = EntryRowView(collect(renderSheet(), (el) => el.type === EntryRowView)[0].props as unknown as Parameters<typeof EntryRowView>[0])
    expect(collect(rowAfterFirstEscape, (el) => el.props.id === "sheet-e1")[0].props.value).toBe("4")
    expect(collect(rowAfterFirstEscape, (el) => textOf(el.props.children as ReactNode) === "Usar 1")).toHaveLength(0)

    expect(pressEscapeOnSheet()).toBe(false)
    expect(onOpenChange).toHaveBeenCalledTimes(1)
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it("clears drafts on controlled open: true -> false -> true and when opening a part in the editor (Blocker 1)", () => {
    const entry = validEntry(4)
    let currentSet: PartSet = { ...emptySet(), entries: [entry] }
    let drafts: SetSheetDrafts = EMPTY_SET_DRAFTS
    let open = true
    const onOpenChange = vi.fn()
    const onOpen = vi.fn(() => {
      open = false
    })
    const setDrafts = (update: SetSheetDrafts | ((prev: SetSheetDrafts) => SetSheetDrafts)) => {
      drafts = typeof update === "function" ? update(drafts) : update
    }
    const syncAndRenderSheet = () => {
      // As SetSheet reconciles at render time.
      const reconciled = reconcileSetDrafts(drafts, currentSet.entries, open)
      if (reconciled !== drafts) drafts = reconciled
      return SetSheetView({
        returnFocus: () => null,
        open,
        onOpenChange,
        set: currentSet,
        bedArea: DEFAULT_BED_AREA,
        fonts: loadedFonts(),
        onChange: (fn) => {
          currentSet = fn(currentSet)
        },
        onAddCurrent: null,
        currentLabel: "Caixa",
        onOpen,
        onExport: vi.fn(),
        exporting: false,
        progress: null,
        onCancelExport: vi.fn(),
        onSaveFile: vi.fn(),
        onReadFile: async () => currentSet,
        onReplace: vi.fn(),
        message: null,
        drafts,
        setDrafts,
        pending: null,
        setPending: vi.fn(),
        fileError: null,
        setFileError: vi.fn(),
        fileRef: { current: null },
        idPrefix: "sheet",
      })
    }
    const renderRow = () => {
      const rowEl = collect(syncAndRenderSheet(), (el) => el.type === EntryRowView)[0]
      return EntryRowView(rowEl.props as unknown as Parameters<typeof EntryRowView>[0])
    }

    ;(collect(renderRow(), (el) => el.props.id === "sheet-e1")[0].props.onChange as (e: { currentTarget: { value: string } }) => void)({
      currentTarget: { value: "0" },
    })
    expect(collect(renderRow(), (el) => el.props.id === "sheet-e1")[0].props.value).toBe("0")

    const openBtn = collect(renderRow(), (el) => el.props["aria-label"] === "Abrir no editor")[0]
    ;(openBtn.props.onClick as () => void)()
    expect(onOpen).toHaveBeenCalledWith(entry.part)
    expect(open).toBe(false)
    expect(onOpenChange).not.toHaveBeenCalled()
    syncAndRenderSheet()
    expect(drafts).toBe(EMPTY_SET_DRAFTS)

    open = true
    const reopenedRow = renderRow()
    expect(collect(reopenedRow, (el) => el.props.id === "sheet-e1")[0].props.value).toBe("4")
    expect(collect(reopenedRow, (el) => textOf(el.props.children as ReactNode) === "Usar 1")).toHaveLength(0)

    ;(collect(renderRow(), (el) => el.props.id === "sheet-e1")[0].props.onChange as (e: { currentTarget: { value: string } }) => void)({
      currentTarget: { value: "0" },
    })
    expect(collect(renderRow(), (el) => el.props.id === "sheet-e1")[0].props.value).toBe("0")

    open = false
    syncAndRenderSheet()
    expect(drafts).toBe(EMPTY_SET_DRAFTS)

    open = true
    const reopenedExternal = renderRow()
    expect(collect(reopenedExternal, (el) => el.props.id === "sheet-e1")[0].props.value).toBe("4")
    expect(collect(reopenedExternal, (el) => textOf(el.props.children as ReactNode) === "Usar 1")).toHaveLength(0)
  })

  it("permanently discards drafts when removing a row so duplicating another row that reuses its id never inherits them (Blocker 2)", () => {
    const startPart = snapshotPart({ kind: "bin", params: DEFAULT_BIN })
    let currentSet: PartSet = duplicateEntry(addEntry(emptySet(), startPart, 4), "e1")
    expect(currentSet.entries.map((e) => e.id)).toEqual(["e1", "e2"])
    let drafts: SetSheetDrafts = EMPTY_SET_DRAFTS
    const setDrafts = (update: SetSheetDrafts | ((prev: SetSheetDrafts) => SetSheetDrafts)) => {
      drafts = typeof update === "function" ? update(drafts) : update
    }
    const syncAndRenderRows = () => {
      const reconciled = reconcileSetDrafts(drafts, currentSet.entries, true)
      if (reconciled !== drafts) drafts = reconciled
      const tree = SetSheetView({
        returnFocus: () => null,
        open: true,
        onOpenChange: vi.fn(),
        set: currentSet,
        bedArea: DEFAULT_BED_AREA,
        fonts: loadedFonts(),
        onChange: (fn) => {
          currentSet = fn(currentSet)
        },
        onAddCurrent: null,
        currentLabel: "Caixa",
        onOpen: vi.fn(),
        onExport: vi.fn(),
        exporting: false,
        progress: null,
        onCancelExport: vi.fn(),
        onSaveFile: vi.fn(),
        onReadFile: async () => currentSet,
        onReplace: vi.fn(),
        message: null,
        drafts,
        setDrafts,
        pending: null,
        setPending: vi.fn(),
        fileError: null,
        setFileError: vi.fn(),
        fileRef: { current: null },
        idPrefix: "sheet",
      })
      return collect(tree, (el) => el.type === EntryRowView).map((rowEl) =>
        EntryRowView(rowEl.props as unknown as Parameters<typeof EntryRowView>[0])
      )
    }

    const firstRows = syncAndRenderRows()
    ;(collect(firstRows[0], (el) => el.props.id === "sheet-e1")[0].props.onChange as (e: { currentTarget: { value: string } }) => void)({
      currentTarget: { value: "0" },
    })
    expect(collect(syncAndRenderRows()[0], (el) => el.props.id === "sheet-e1")[0].props.value).toBe("0")

    const removeBtn = collect(syncAndRenderRows()[0], (el) => el.props["aria-label"] === "Remover")[0]
    ;(removeBtn.props.onClick as () => void)()
    expect(currentSet.entries.map((e) => e.id)).toEqual(["e2"])
    expect(drafts.qtys.e1).toBeUndefined()

    const dupBtn = collect(syncAndRenderRows()[0], (el) => el.props["aria-label"] === "Duplicar")[0]
    ;(dupBtn.props.onClick as () => void)()
    expect(currentSet.entries.map((e) => e.id)).toEqual(["e2", "e1"])

    const rowsAfterDup = syncAndRenderRows()
    const newE1Row = rowsAfterDup[1]
    expect(collect(newE1Row, (el) => el.props.id === "sheet-e1")[0].props.value).toBe("4")
    expect(collect(newE1Row, (el) => textOf(el.props.children as ReactNode) === "Usar 1")).toHaveLength(0)

    ;(collect(syncAndRenderRows()[1], (el) => el.props.id === "sheet-e1")[0].props.onChange as (e: { currentTarget: { value: string } }) => void)({
      currentTarget: { value: "0" },
    })
    expect(drafts.qtys.e1?.text).toBe("0")
    currentSet = removeEntry(currentSet, "e1")
    syncAndRenderRows()
    expect(drafts.qtys.e1).toBeUndefined()

    currentSet = duplicateEntry(currentSet, "e2")
    const rowsAfterExternalReuse = syncAndRenderRows()
    expect(collect(rowsAfterExternalReuse[1], (el) => el.props.id === "sheet-e1")[0].props.value).toBe("4")
    expect(collect(rowsAfterExternalReuse[1], (el) => textOf(el.props.children as ReactNode) === "Usar 1")).toHaveLength(0)
  })

  it("preserves an active invalid quantity draft when the same row is renamed (Should-fix 3)", () => {
    let currentSet: PartSet = { ...emptySet(), entries: [validEntry(4)] }
    let drafts: SetSheetDrafts = EMPTY_SET_DRAFTS
    const setDrafts = (update: SetSheetDrafts | ((prev: SetSheetDrafts) => SetSheetDrafts)) => {
      drafts = typeof update === "function" ? update(drafts) : update
    }
    const syncAndRenderRow = () => {
      const reconciled = reconcileSetDrafts(drafts, currentSet.entries, true)
      if (reconciled !== drafts) drafts = reconciled
      const tree = SetSheetView({
        returnFocus: () => null,
        open: true,
        onOpenChange: vi.fn(),
        set: currentSet,
        bedArea: DEFAULT_BED_AREA,
        fonts: loadedFonts(),
        onChange: (fn) => {
          currentSet = fn(currentSet)
        },
        onAddCurrent: null,
        currentLabel: "Caixa",
        onOpen: vi.fn(),
        onExport: vi.fn(),
        exporting: false,
        progress: null,
        onCancelExport: vi.fn(),
        onSaveFile: vi.fn(),
        onReadFile: async () => currentSet,
        onReplace: vi.fn(),
        message: null,
        drafts,
        setDrafts,
        pending: null,
        setPending: vi.fn(),
        fileError: null,
        setFileError: vi.fn(),
        fileRef: { current: null },
        idPrefix: "sheet",
      })
      const rowEl = collect(tree, (el) => el.type === EntryRowView)[0]
      return EntryRowView(rowEl.props as unknown as Parameters<typeof EntryRowView>[0])
    }

    const originalPart = currentSet.entries[0].part
    ;(collect(syncAndRenderRow(), (el) => el.props.id === "sheet-e1")[0].props.onChange as (e: { currentTarget: { value: string } }) => void)({
      currentTarget: { value: "0" },
    })
    expect(collect(syncAndRenderRow(), (el) => textOf(el.props.children as ReactNode) === "Usar 1")).toHaveLength(1)

    const nameInput = collect(syncAndRenderRow(), (el) => el.props["aria-label"] === "Nome da peça")[0]
    ;(nameInput.props.onChange as (e: { currentTarget: { value: string } }) => void)({ currentTarget: { value: "Parafusos M3" } })
    const nameInputAfterType = collect(syncAndRenderRow(), (el) => el.props["aria-label"] === "Nome da peça")[0]
    ;(nameInputAfterType.props.onBlur as () => void)()

    expect(currentSet.entries[0].part).not.toBe(originalPart)
    expect(currentSet.entries[0].part.params).toBe(originalPart.params)
    expect(currentSet.entries[0].part.name).toBe("Parafusos M3")

    const rowAfterRename = syncAndRenderRow()
    expect(collect(rowAfterRename, (el) => el.props["aria-label"] === "Nome da peça")[0].props.value).toBe("Parafusos M3")
    expect(collect(rowAfterRename, (el) => el.props.id === "sheet-e1")[0].props.value).toBe("0")
    expect(collect(rowAfterRename, (el) => el.props.id === "sheet-e1")[0].props["aria-invalid"]).toBe(true)
    expect(collect(rowAfterRename, (el) => textOf(el.props.children as ReactNode) === "Usar 1")).toHaveLength(1)
  })

  it("never revives a discarded quantity draft after a round-trip external quantity update 4 -> 7 -> 4 (Should-fix 4)", () => {
    let currentSet: PartSet = { ...emptySet(), entries: [validEntry(4)] }
    let drafts: SetSheetDrafts = EMPTY_SET_DRAFTS
    const setDrafts = (update: SetSheetDrafts | ((prev: SetSheetDrafts) => SetSheetDrafts)) => {
      drafts = typeof update === "function" ? update(drafts) : update
    }
    const syncAndRenderRow = () => {
      const reconciled = reconcileSetDrafts(drafts, currentSet.entries, true)
      if (reconciled !== drafts) drafts = reconciled
      const tree = SetSheetView({
        returnFocus: () => null,
        open: true,
        onOpenChange: vi.fn(),
        set: currentSet,
        bedArea: DEFAULT_BED_AREA,
        fonts: loadedFonts(),
        onChange: (fn) => {
          currentSet = fn(currentSet)
        },
        onAddCurrent: null,
        currentLabel: "Caixa",
        onOpen: vi.fn(),
        onExport: vi.fn(),
        exporting: false,
        progress: null,
        onCancelExport: vi.fn(),
        onSaveFile: vi.fn(),
        onReadFile: async () => currentSet,
        onReplace: vi.fn(),
        message: null,
        drafts,
        setDrafts,
        pending: null,
        setPending: vi.fn(),
        fileError: null,
        setFileError: vi.fn(),
        fileRef: { current: null },
        idPrefix: "sheet",
      })
      const rowEl = collect(tree, (el) => el.type === EntryRowView)[0]
      return EntryRowView(rowEl.props as unknown as Parameters<typeof EntryRowView>[0])
    }

    ;(collect(syncAndRenderRow(), (el) => el.props.id === "sheet-e1")[0].props.onChange as (e: { currentTarget: { value: string } }) => void)({
      currentTarget: { value: "0" },
    })
    expect(collect(syncAndRenderRow(), (el) => el.props.id === "sheet-e1")[0].props.value).toBe("0")

    currentSet = setQuantity(currentSet, "e1", 7)
    const at7 = syncAndRenderRow()
    expect(collect(at7, (el) => el.props.id === "sheet-e1")[0].props.value).toBe("7")
    expect(drafts).toBe(EMPTY_SET_DRAFTS)

    currentSet = setQuantity(currentSet, "e1", 4)
    const backAt4 = syncAndRenderRow()
    expect(collect(backAt4, (el) => el.props.id === "sheet-e1")[0].props.value).toBe("4")
    expect(collect(backAt4, (el) => el.props.id === "sheet-e1")[0].props["aria-invalid"]).toBeUndefined()
    expect(collect(backAt4, (el) => textOf(el.props.children as ReactNode) === "Usar 1")).toHaveLength(0)
  })
})

describe("BedAreaControl: invalid bed draft, external reconciliation and default profile reset (diagnostics.md:113)", () => {
  it("parses only finite positive drafts", () => {
    expect(parseBedDraft("220")).toBe(220)
    expect(parseBedDraft("220,5")).toBe(220.5)
    expect(parseBedDraft("0")).toBeNull()
    expect(parseBedDraft("-5")).toBeNull()
    expect(parseBedDraft("abc")).toBeNull()
    expect(parseBedDraft("")).toBeNull()
  })

  it("offers the reset-to-default button only when the bed area differs from default, and clears stale drafts on reset", () => {
    const defaultHtml = renderToStaticMarkup(<BedAreaControl bedArea={DEFAULT_BED_AREA} onChange={vi.fn()} />)
    expect(defaultHtml).toContain("padrão")
    expect(defaultHtml).not.toContain("<button")
    expect(defaultHtml).not.toContain("Voltar para 260 × 260 mm")

    const custom: BedArea = { bedWidth: 220, bedDepth: 180 }
    const customHtml = renderToStaticMarkup(<BedAreaControl bedArea={custom} onChange={vi.fn()} />)
    expect(customHtml).toContain("<button")
    expect(customHtml).toContain('aria-label="Voltar para 260 × 260 mm"')

    const onDraftX = vi.fn()
    const onDraftY = vi.fn()
    const onChange = vi.fn()
    const tree = BedAreaControlView({
      bedArea: custom,
      draftX: { base: custom.bedWidth, text: "0" },
      draftY: { base: custom.bedDepth, text: "abc" },
      onDraftX,
      onDraftY,
      onChange,
      errorId: "bed-err",
      t: bedCopy,
    })
    const resetBtn = collect(tree, (el) => el.props["aria-label"] === "Voltar para 260 × 260 mm")[0]
    expect(resetBtn).toBeDefined()
    ;(resetBtn.props.onClick as () => void)()
    expect(onDraftX).toHaveBeenCalledWith(null)
    expect(onDraftY).toHaveBeenCalledWith(null)
    expect(onChange).toHaveBeenCalledWith(DEFAULT_BED_AREA)
  })

  it.each([
    ["0", null, DEFAULT_BED_AREA, "260 × 260 mm"],
    ["-5", null, DEFAULT_BED_AREA, "260 × 260 mm"],
    [null, "abc", { bedWidth: 220, bedDepth: 180 }, "220 × 180 mm"],
  ])("invalid draft (%s, %s) marks aria-invalid, names effective bed %s, and keeps draft on blur until reverted", (rawX, rawY, bedArea, label) => {
    const onDraftX = vi.fn()
    const onDraftY = vi.fn()
    const props = {
      bedArea,
      draftX: rawX !== null ? { base: bedArea.bedWidth, text: rawX } : null,
      draftY: rawY !== null ? { base: bedArea.bedDepth, text: rawY } : null,
      onDraftX,
      onDraftY,
      onChange: vi.fn(),
      errorId: "bed-err",
      t: bedCopy,
    }
    const html = renderToStaticMarkup(<BedAreaControlView {...props} />)
    expect(html).toContain('aria-invalid="true"')
    expect(html).toContain('aria-describedby="bed-err"')
    expect(html).toContain('id="bed-err"')
    expect(html).toContain('role="alert"')
    expect(html).toContain(`Em uso: ${label}.`)
    expect(html).toContain(`Manter ${label}`)

    const tree = BedAreaControlView(props)
    const keepBtn = collect(tree, (el) => textOf(el.props.children as ReactNode) === `Manter ${label}`)[0]
    expect(keepBtn).toBeDefined()
    ;(keepBtn.props.onClick as () => void)()
    expect(onDraftX).toHaveBeenCalledWith(null)
    expect(onDraftY).toHaveBeenCalledWith(null)
  })

  it("reconciles per-axis drafts on external bed area updates while preserving an invalid draft on the other axis", () => {
    let bedArea: BedArea = { ...DEFAULT_BED_AREA }
    let draftX: BedDraft | null = null
    let draftY: BedDraft | null = null

    const renderInputs = () => {
      const tree = BedAreaControlView({
        bedArea,
        draftX,
        draftY,
        onDraftX: (v) => {
          draftX = v
        },
        onDraftY: (v) => {
          draftY = v
        },
        onChange: (next) => {
          bedArea = next
        },
        errorId: "bed-err",
        t: bedCopy,
      })
      const bedEls = collect(tree, (el) => typeof el.type === "function" && (el.props.label === "Mesa X (mm)" || el.props.label === "Mesa Y (mm)"))
      const rendered = bedEls.map((el) => (el.type as (p: Record<string, unknown>) => AnyElement)(el.props))
      const inputX = rendered.find((el) => el.props["aria-label"] === "Mesa X (mm)")!
      const inputY = rendered.find((el) => el.props["aria-label"] === "Mesa Y (mm)")!
      return { tree, inputX, inputY }
    }

    const first = renderInputs()
    ;(first.inputX.props.onChange as (e: { currentTarget: { value: string } }) => void)({ currentTarget: { value: "220" } })
    expect(bedArea).toEqual({ bedWidth: 220, bedDepth: 260 })
    expect(renderInputs().inputX.props.value).toBe("220")

    bedArea = { bedWidth: 205, bedDepth: 210 }
    const afterExternal = renderInputs()
    expect(afterExternal.inputX.props.value).toBe("205")
    expect(afterExternal.inputY.props.value).toBe("210")
    expect(afterExternal.inputX.props["aria-invalid"]).toBeUndefined()

    ;(afterExternal.inputX.props.onChange as (e: { currentTarget: { value: string } }) => void)({ currentTarget: { value: "0" } })
    const afterInvalidX = renderInputs()
    ;(afterInvalidX.inputY.props.onChange as (e: { currentTarget: { value: string } }) => void)({ currentTarget: { value: "200" } })
    expect(bedArea).toEqual({ bedWidth: 205, bedDepth: 200 })

    const afterEditY = renderInputs()
    expect(afterEditY.inputX.props.value).toBe("0")
    expect(afterEditY.inputX.props["aria-invalid"]).toBe(true)
    expect(afterEditY.inputY.props.value).toBe("200")
    expect(afterEditY.inputY.props["aria-invalid"]).toBeUndefined()
  })

  it("permanently discards a stale axis draft on first external mismatch so 260 -> 220 -> 260 never revives it (Should-fix 4)", () => {
    let bedArea: BedArea = { ...DEFAULT_BED_AREA }
    let draftX: BedDraft | null = null
    let draftY: BedDraft | null = null

    const syncAndRender = () => {
      // As BedAreaControl reconciles at render time.
      const nextX = reconcileBedDraft(draftX, bedArea.bedWidth)
      const nextY = reconcileBedDraft(draftY, bedArea.bedDepth)
      if (nextX !== draftX) draftX = nextX
      if (nextY !== draftY) draftY = nextY
      const tree = BedAreaControlView({
        bedArea,
        draftX,
        draftY,
        onDraftX: (v) => {
          draftX = v
        },
        onDraftY: (v) => {
          draftY = v
        },
        onChange: (next) => {
          bedArea = next
        },
        errorId: "bed-err",
        t: bedCopy,
      })
      const bedEls = collect(tree, (el) => typeof el.type === "function" && (el.props.label === "Mesa X (mm)" || el.props.label === "Mesa Y (mm)"))
      const rendered = bedEls.map((el) => (el.type as (p: Record<string, unknown>) => AnyElement)(el.props))
      const inputX = rendered.find((el) => el.props["aria-label"] === "Mesa X (mm)")!
      const inputY = rendered.find((el) => el.props["aria-label"] === "Mesa Y (mm)")!
      return { tree, inputX, inputY }
    }

    ;(syncAndRender().inputX.props.onChange as (e: { currentTarget: { value: string } }) => void)({ currentTarget: { value: "0" } })
    ;(syncAndRender().inputY.props.onChange as (e: { currentTarget: { value: string } }) => void)({ currentTarget: { value: "200" } })
    const afterY = syncAndRender()
    expect(afterY.inputX.props.value).toBe("0")
    expect(afterY.inputX.props["aria-invalid"]).toBe(true)
    expect(afterY.inputY.props.value).toBe("200")

    bedArea = { bedWidth: 220, bedDepth: 200 }
    const at220 = syncAndRender()
    expect(at220.inputX.props.value).toBe("220")
    expect(at220.inputX.props["aria-invalid"]).toBeUndefined()
    expect(draftX).toBeNull()

    bedArea = { bedWidth: 260, bedDepth: 200 }
    const backAt260 = syncAndRender()
    expect(backAt260.inputX.props.value).toBe("260")
    expect(backAt260.inputX.props["aria-invalid"]).toBeUndefined()
    expect(collect(backAt260.tree, (el) => el.props.role === "alert")).toHaveLength(0)
  })
})

describe("BaseplatePanel: resize pruning report and atomic undo/redo (diagnostics.md:157)", () => {
  it("reports dropped manual cuts and/or disabled cells with singular and plural pt-BR phrasing", () => {
    const notice = (cuts: number, cells: number, locale?: "en") => {
      const m = formatPruneNotice(cuts, cells)
      return m && messageText(m, locale)
    }
    expect(notice(0, 0)).toBeNull()
    expect(notice(1, 0)).toBe("Redimensionamento removeu 1 corte manual fora da grade.")
    expect(notice(2, 0)).toBe("Redimensionamento removeu 2 cortes manuais fora da grade.")
    expect(notice(0, 1)).toBe("Redimensionamento removeu 1 célula desligada fora da grade.")
    expect(notice(0, 3)).toBe("Redimensionamento removeu 3 células desligadas fora da grade.")
    expect(notice(2, 1)).toBe("Redimensionamento removeu 2 cortes manuais e 1 célula desligada fora da grade.")
    expect(notice(2, 1, "en")).toBe("Resizing removed 2 manual cuts and 1 switched-off cell outside the grid.")
    expect(notice(1000, 0)).toBe("Redimensionamento removeu 1.000 cortes manuais fora da grade.")

    const base: BaseplateParams = {
      ...DEFAULT_BASEPLATE,
      cellsX: 5,
      cellsY: 4,
      splitMode: "manual",
      cutsX: [2, 4],
      cutsY: [3],
      offCells: [
        [4, 0],
        [1, 3],
      ],
    }
    const report = pruneCutsWithReport({ ...base, cellsX: 3, cellsY: 3 })
    expect(report.droppedCuts).toBe(2)
    expect(report.droppedOffCells).toBe(2)
    expect(report.next.cutsX).toEqual([2])
    expect(report.next.cutsY).toEqual([])
    expect(report.next.offCells).toEqual([])
    expect(notice(report.droppedCuts, report.droppedOffCells)).toBe(
      "Redimensionamento removeu 2 cortes manuais e 2 células desligadas fora da grade."
    )
    const empty = pruneCutsWithReport({ ...DEFAULT_BASEPLATE, cellsX: 6, cellsY: 2, splitMode: "manual", cutsX: [6], cutsY: [] })
    expect(empty.droppedCuts).toBe(1)
    expect(empty.next.cutsX).toEqual([])
    expect(empty.next.splitMode).toBe("off")
  })

  it("displays the status notice in the Grade group, survives same-params re-renders, and permanently clears on undo/redo or identical-key replacement (Should-fix 5)", () => {
    const start: BaseplateParams = {
      ...DEFAULT_BASEPLATE,
      cellsX: 5,
      cellsY: 4,
      splitMode: "manual",
      cutsX: [2, 4],
      cutsY: [],
      offCells: [[4, 0]],
    }
    let hist: State<BaseplateParams> = { past: [], present: start, future: [], base: undefined, lastKey: undefined, lastAt: 0 }
    let notice: PruneNoticeState | null = null

    const renderView = (paramsOverride?: BaseplateParams, summaryOverride?: ReturnType<typeof baseplateSummary> | null) => {
      const current = paramsOverride ?? hist.present
      // As BaseplatePanel reconciles at render time.
      const reconciled = reconcilePruneNotice(notice, current)
      if (reconciled !== notice) notice = reconciled
      const a = analyze({ kind: "baseplate", params: current }, DEFAULT_BED_AREA)
      const summary = summaryOverride === undefined ? baseplateSummary(withBedArea(current, DEFAULT_BED_AREA)) : summaryOverride
      return {
        props: {
          params: current,
          summary,
          onChange: (update: (p: BaseplateParams) => BaseplateParams, mergeKey?: string) => {
            hist = historyReducer(hist, { type: "set", update, mergeKey, at: 1000 })
          },
          bedArea: DEFAULT_BED_AREA,
          pruneNotice: notice,
          onPruneNotice: (n: PruneNoticeState | null) => {
            notice = n
          },
        },
        analysis: a,
      }
    }

    const expectedNotice = "Redimensionamento removeu 1 corte manual e 1 célula desligada fora da grade."
    const renderHtml = (paramsOverride?: BaseplateParams, summaryOverride?: ReturnType<typeof baseplateSummary> | null) => {
      const view = renderView(paramsOverride, summaryOverride)
      return renderToStaticMarkup(
        <DiagnosticsContext.Provider value={ui(view.analysis)}>
          <BaseplatePanelView {...view.props} />
        </DiagnosticsContext.Provider>
      )
    }
    const sizingTree = () => {
      const panel = BaseplatePanelView(renderView().props)
      const sizing = collect(panel, el => el.type === PlateSizingFields)[0]
      if (!isValidElement<Parameters<typeof PlateSizingFields>[0]>(sizing)) throw new Error("missing sizing fields")
      return PlateSizingFields(sizing.props)
    }
    const resizeWidth = (nextWidth: number) => {
      const tree = sizingTree()
      const widthField = collect(tree, (el) => el.props.field === "baseplate.cellsX" && typeof el.props.onChange === "function")[0]
      expect(widthField).toBeDefined()
      ;(widthField.props.onChange as (v: number) => void)(nextWidth)
    }

    resizeWidth(3)

    const prunedParams = hist.present
    expect(prunedParams.cellsX).toBe(3)
    expect(prunedParams.cutsX).toEqual([2])
    expect(prunedParams.offCells).toEqual([])

    const html = renderHtml()
    expect(html).toMatch(/role="status"[^>]*>[^]*Redimensionamento removeu 1 corte manual e 1 célula desligada fora da grade\./)

    const summaryHtml = renderHtml(prunedParams, null)
    expect(summaryHtml).toContain(expectedNotice)

    hist = historyReducer(hist, { type: "undo" })
    expect(hist.present).toEqual(start)
    expect(renderHtml()).not.toContain("Redimensionamento removeu")

    hist = historyReducer(hist, { type: "redo" })
    expect(hist.present.cellsX).toBe(3)
    expect(hist.present.cutsX).toEqual([2])
    expect(hist.present.offCells).toEqual([])
    expect(renderHtml()).not.toContain("Redimensionamento removeu")

    // Replace the project before the resize renders: an identical copy must not hijack the pending notice.
    hist = { past: [], present: start, future: [], base: undefined, lastKey: undefined, lastAt: 0 }
    resizeWidth(3)
    const pendingReplacedSameDims: BaseplateParams = { ...hist.present }
    expect(renderHtml(pendingReplacedSameDims)).not.toContain("Redimensionamento removeu")
    expect(renderHtml()).not.toContain("Redimensionamento removeu")

    hist = { past: [], present: start, future: [], base: undefined, lastKey: undefined, lastAt: 0 }
    resizeWidth(3)
    expect(renderHtml()).toContain(expectedNotice)
    const replacedSameDims: BaseplateParams = { ...hist.present }
    expect(renderHtml(replacedSameDims)).not.toContain("Redimensionamento removeu")

    hist = { past: [], present: start, future: [], base: undefined, lastKey: undefined, lastAt: 0 }
    resizeWidth(3)
    expect(renderHtml()).toContain(expectedNotice)
    const afterTree = sizingTree()
    const depthField = collect(afterTree, (el) => el.props.field === "baseplate.cellsY" && typeof el.props.onChange === "function")[0]
    ;(depthField.props.onChange as (v: number) => void)(5)
    expect(renderHtml()).not.toContain("Redimensionamento removeu")
  })
})
