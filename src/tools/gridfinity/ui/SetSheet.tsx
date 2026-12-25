import { useTranslations } from "next-intl"
import { useId, useMemo, useRef, useState, type RefObject } from "react"
import { Add01Icon, ArrowDown01Icon, Copy01Icon, Delete02Icon, FileExportIcon, FileImportIcon, MinusSignIcon, PencilEdit02Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { ExportProgressRow, type ProgressView } from "@/shared/ui/useExportRunner"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { ButtonGroup } from "@/components/ui/button-group"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Separator } from "@/components/ui/separator"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { formatCount } from "@/shared/format"
import { binTextPending, cavityContext, type BinParams } from "@/tools/gridfinity/core/bin"
import { bedLabel, type BedArea } from "@/shared/bed/bedArea"
import { withFonts, type LoadedFonts } from "@/shared/text/fonts"
import { useTextFont } from "./useTextFont"
import { compartments } from "@/tools/gridfinity/core/layout"
import { misfitMessage, setMisfits } from "@/tools/gridfinity/core/project/bedFit"
import { shortPartName } from "@/tools/gridfinity/core/project/naming"
import type { Message } from "@/shared/message"
import { diagnosticText, useMessageText } from "./messageText"
import { analyze } from "@/tools/gridfinity/core/project/rules"
import {
  MAX_QUANTITY,
  duplicateEntry,
  MAX_SET_ENTRIES,
  entryObjects,
  removeEntry,
  renameEntry,
  setQuantity,
  setTotals,
  validQuantity,
  type PartSet,
  type SetEntry,
} from "@/tools/gridfinity/core/project/set"
import { cleanName, snapshotSpec, type PartSnapshot } from "@/tools/gridfinity/core/project/snapshot"
import type { SetExportFormat } from "@/tools/gridfinity/worker/sets"

type SetCopy = ReturnType<typeof useTranslations<"gridfinity.ui.set">>

const pieces = (t: SetCopy, n: number) => t("pieces", { count: n, formatted: formatCount(n) })

const HOLES: Record<BinParams["holes"], "magnet" | "screw" | "magnetScrew" | null> = { none: null, magnet: "magnet", screw: "screw", "magnet+screw": "magnetScrew" }

function binFeatures(t: SetCopy, p: BinParams): string[] {
  const n = p.solid || p.vaseMode ? 1 : compartments(p.layout, cavityContext(p)).length
  const holes = HOLES[p.holes]
  return [
    p.vaseMode ? t("feature.vase") : null,
    p.solid ? t("feature.solid") : null,
    n > 1 ? t("feature.compartments", { count: formatCount(n) }) : null,
    holes && t(`feature.${holes}`),
    p.footDivision > 1 ? t("feature.feet", { k: String(p.footDivision) }) : null,
    p.floorStyle === "lite" ? t("feature.lite") : p.floorStyle === "recessed" ? t("feature.recessed") : null,
    p.tabStyle !== "none" || Object.keys(p.tabOverrides).length ? t("feature.tab") : null,
    p.scoopStyle !== "none" || Object.keys(p.scoopOverrides).length ? t("feature.scoop") : null,
    !p.lip ? t("feature.noLip") : null,
    p.lip && p.lipStyle === "reduced" ? t("feature.lipReduced") : null,
    p.lip && p.lipStyle === "minimum" ? t("feature.lipMinimum") : null,
    p.lip && p.lipTop === "rounded" ? t("feature.lipRounded") : null,
    p.lip && p.lipNotches ? t("feature.lipNotches") : null,
    p.slidingLid ? t("feature.slidingLid") : null,
  ].filter((x): x is string => !!x)
}

/** null: no error found, the row says the parameters are invalid. */
export function entryErrorCause(e: SetEntry, bedArea: BedArea): readonly Message[] | null {
  const first = analyze(snapshotSpec(e.part), bedArea, { repairs: false }).diagnostics.find((d) => d.severity === "error")
  return first ? diagnosticText(first) : null
}

export function suggestedQuantity(draft: string, fallback: number): number {
  const trimmed = draft.trim()
  if (!trimmed) return fallback
  const n = Number(trimmed.replace(",", "."))
  if (!Number.isFinite(n)) return fallback
  return Math.min(MAX_QUANTITY, Math.max(1, Math.round(n)))
}

export function isValidQuantityDraft(draft: string): boolean {
  const trimmed = draft.trim()
  return trimmed !== "" && validQuantity(Number(trimmed))
}

function entryDetail(t: SetCopy, e: SetEntry, o: NonNullable<ReturnType<typeof entryObjects>>): string {
  if (e.part.kind === "baseplate") {
    const style = t(e.part.params.style === "weighted" ? "detail.baseplateWeighted" : "detail.baseplate")
    if (o.pieces !== undefined && (o.pieces > 1 || o.connectors)) {
      const split = { style, count: o.pieces, formatted: formatCount(o.pieces) }
      return o.connectors
        ? t("detail.splitConnectors", { ...split, connectors: o.connectors, connectorsText: formatCount(o.connectors) })
        : t("detail.split", split)
    }
    return style
  }
  if (e.part.kind === "lid") {
    const p = e.part.params
    const parts = [t("detail.lid"), t(p.top === "flat" ? "detail.flatTop" : p.magnets ? "detail.receiverMagnets" : "detail.receiver")]
    if (p.footDivision > 1) parts.push(t("feature.feet", { k: String(p.footDivision) }))
    if (p.footStyle === "recessed") parts.push(t("feature.recessedFeet"))
    return parts.join(" · ")
  }
  if (e.part.kind === "drawers") {
    const p = e.part.params
    return [
      t("detail.drawers"),
      t("detail.drawerCount", { count: formatCount(p.columns * p.rows.length) }),
      t(p.floor === "grid" ? "detail.gridFloor" : "detail.flatFloor"),
      ...(p.stop ? [t("detail.stop")] : []),
    ].join(" · ")
  }
  const parts = [t("detail.bin"), ...binFeatures(t, e.part.params)]
  if (o.total > 1) parts.push(t("detail.perCopy", { pieces: pieces(t, o.total) }))
  return parts.join(" · ")
}

export interface EntryNameDraft {
  part: PartSnapshot
  text: string
}

export interface EntryQtyDraft {
  kind: PartSnapshot["kind"]
  params: PartSnapshot["params"]
  expectedQty: number
  text: string
}

export interface SetSheetDrafts {
  names: Record<string, EntryNameDraft>
  qtys: Record<string, EntryQtyDraft>
}

export const EMPTY_SET_DRAFTS: SetSheetDrafts = { names: {}, qtys: {} }

export function activeNameDraft(draft: EntryNameDraft | null | undefined, entry: SetEntry): string | null {
  return draft && draft.part === entry.part ? draft.text : null
}

/** Keyed on `(kind, params)`, not `entry.part`: a rename wraps the part in a new object and must keep the draft. */
export function activeQtyDraft(draft: EntryQtyDraft | null | undefined, entry: SetEntry): string | null {
  return draft && draft.kind === entry.part.kind && draft.params === entry.part.params && draft.expectedQty === entry.quantity ? draft.text : null
}

/** Returns the exact `drafts` reference when nothing changed. */
export function reconcileSetDrafts(drafts: SetSheetDrafts, entries: readonly SetEntry[], open: boolean): SetSheetDrafts {
  const nameKeys = Object.keys(drafts.names)
  const qtyKeys = Object.keys(drafts.qtys)
  if (nameKeys.length === 0 && qtyKeys.length === 0) return drafts
  if (!open) return EMPTY_SET_DRAFTS
  const byId = new Map(entries.map((e) => [e.id, e]))
  let namesChanged = false
  const names: Record<string, EntryNameDraft> = {}
  for (const id of nameKeys) {
    const entry = byId.get(id)
    const draft = drafts.names[id]
    if (entry && activeNameDraft(draft, entry) !== null) names[id] = draft
    else namesChanged = true
  }
  let qtysChanged = false
  const qtys: Record<string, EntryQtyDraft> = {}
  for (const id of qtyKeys) {
    const entry = byId.get(id)
    const draft = drafts.qtys[id]
    if (entry && activeQtyDraft(draft, entry) !== null) qtys[id] = draft
    else qtysChanged = true
  }
  if (!namesChanged && !qtysChanged) return drafts
  if (Object.keys(names).length === 0 && Object.keys(qtys).length === 0) return EMPTY_SET_DRAFTS
  return {
    names: namesChanged ? names : drafts.names,
    qtys: qtysChanged ? qtys : drafts.qtys,
  }
}

export function hasActiveSetDraft(set: PartSet, drafts: SetSheetDrafts): boolean {
  return set.entries.some((e) => {
    const name = activeNameDraft(drafts.names[e.id], e)
    if (name !== null && name !== e.part.name) return true
    const qty = activeQtyDraft(drafts.qtys[e.id], e)
    return qty !== null && qty !== String(e.quantity)
  })
}

export interface EntryRowViewProps {
  entry: SetEntry
  bedArea: BedArea
  fonts: LoadedFonts
  onChange: (f: (s: PartSet) => PartSet) => void
  onOpen: (part: PartSnapshot) => void
  full: boolean
  nameDraft: EntryNameDraft | null
  setNameDraft: (v: EntryNameDraft | null) => void
  qtyDraft: EntryQtyDraft | null
  setQtyDraft: (v: EntryQtyDraft | null) => void
  qtyId: string
}

export function EntryRowView({ entry, bedArea, fonts, onChange, onOpen, full, nameDraft, setNameDraft, qtyDraft, setQtyDraft, qtyId }: EntryRowViewProps) {
  const qtyErrorId = `${qtyId}-erro`
  const text = useMessageText()
  const t = useTranslations("gridfinity.ui.set")
  const fullSet = t("full", { max: String(MAX_SET_ENTRIES) })
  const name = activeNameDraft(nameDraft, entry)
  const qty = activeQtyDraft(qtyDraft, entry)
  const commitName = () => {
    if (name === null) return
    const clean = cleanName(name) || shortPartName(snapshotSpec(entry.part))
    onChange((s) => renameEntry(s, entry.id, clean))
    setNameDraft(null)
  }
  const qtyValue = qty ?? String(entry.quantity)
  const qtyValid = isValidQuantityDraft(qtyValue)
  const suggested = suggestedQuantity(qtyValue, entry.quantity)
  const step = (d: number) => {
    setQtyDraft(null)
    onChange((s) => setQuantity(s, entry.id, entry.quantity + d))
  }
  const o = withFonts(fonts, () => entryObjects(entry, bedArea))
  return (
    <li className="flex flex-col gap-1.5 rounded-md border p-2">
      <Input
        aria-label={t("name")}
        value={name ?? entry.part.name}
        onChange={(e) => setNameDraft({ part: entry.part, text: e.currentTarget.value })}
        onBlur={commitName}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur()
          if (e.key === "Escape") setNameDraft(null)
        }}
      />
      {o ? (
        <p className="text-xs text-muted-foreground">{entryDetail(t, entry, o)}</p>
      ) : (
        <div className="flex flex-col items-start gap-1">
          <p className="text-xs text-destructive" role="alert">
            {(() => {
              const cause = withFonts(fonts, () => entryErrorCause(entry, bedArea))
              return cause ? text(cause) : t("invalid")
            })()}
          </p>
          <Button
            size="xs"
            variant="outline"
            onClick={() => {
              setNameDraft(null)
              setQtyDraft(null)
              onOpen(entry.part)
            }}
          >
            {t("openEditor")}
          </Button>
        </div>
      )}
      <div className="flex items-center gap-1">
        <label htmlFor={qtyId} className="mr-1 text-xs text-muted-foreground">
          {t("qty")}
        </label>
        <ButtonGroup>
          <Button variant="outline" size="icon-sm" aria-label={t("less")} disabled={entry.quantity <= 1} onClick={() => step(-1)}>
            <HugeiconsIcon icon={MinusSignIcon} strokeWidth={2} />
          </Button>
          <Input
            id={qtyId}
            inputMode="numeric"
            className="h-6 w-12 text-center tabular-nums"
            aria-invalid={!qtyValid || undefined}
            aria-describedby={!qtyValid ? qtyErrorId : undefined}
            title={t("qtyTitle", { max: String(MAX_QUANTITY) })}
            value={qtyValue}
            onChange={(e) => {
              const v = e.currentTarget.value
              if (isValidQuantityDraft(v)) {
                const n = Number(v.trim())
                setQtyDraft({ kind: entry.part.kind, params: entry.part.params, expectedQty: n, text: v })
                onChange((s) => setQuantity(s, entry.id, n))
              } else {
                setQtyDraft({ kind: entry.part.kind, params: entry.part.params, expectedQty: entry.quantity, text: v })
              }
            }}
            onBlur={() => {
              // Keep an invalid draft through blur so "Usar …" stays reachable by click or Tab.
              if (qtyValid) setQtyDraft(null)
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") setQtyDraft(null)
            }}
          />
          <Button variant="outline" size="icon-sm" aria-label={t("more")} disabled={entry.quantity >= MAX_QUANTITY} onClick={() => step(1)}>
            <HugeiconsIcon icon={Add01Icon} strokeWidth={2} />
          </Button>
        </ButtonGroup>
        {o && entry.quantity > 1 && o.total > 0 && <span className="ml-1 text-xs text-muted-foreground tabular-nums">{t("qtyTotal", { pieces: pieces(t, entry.quantity * o.total) })}</span>}
        <div className="ml-auto flex items-center">
          {o && (
            <Button
              variant="ghost"
              size="icon-sm"
              title={t("openEditor")}
              aria-label={t("openEditor")}
              onClick={() => {
                setNameDraft(null)
                setQtyDraft(null)
                onOpen(entry.part)
              }}
            >
              <HugeiconsIcon icon={PencilEdit02Icon} strokeWidth={2} />
            </Button>
          )}
          <Button variant="ghost" size="icon-sm" title={full ? fullSet : t("duplicate")} aria-label={t("duplicate")} disabled={full} onClick={() => onChange((s) => duplicateEntry(s, entry.id))}>
            <HugeiconsIcon icon={Copy01Icon} strokeWidth={2} />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            title={t("remove")}
            aria-label={t("remove")}
            onClick={() => {
              setNameDraft(null)
              setQtyDraft(null)
              onChange((s) => removeEntry(s, entry.id))
            }}
          >
            <HugeiconsIcon icon={Delete02Icon} strokeWidth={2} />
          </Button>
        </div>
      </div>
      {!qtyValid && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-destructive">
          <p id={qtyErrorId} role="alert">
            {t("qtyError", { max: String(MAX_QUANTITY) })}
          </p>
          <Button
            size="xs"
            variant="outline"
            onClick={() => {
              onChange((s) => setQuantity(s, entry.id, suggested))
              setQtyDraft(null)
            }}
          >
            {t("use", { value: String(suggested) })}
          </Button>
        </div>
      )}
    </li>
  )
}

export function EntryRow(props: {
  entry: SetEntry
  bedArea: BedArea
  fonts: LoadedFonts
  onChange: (f: (s: PartSet) => PartSet) => void
  onOpen: (part: PartSnapshot) => void
  full: boolean
}) {
  const [nameDraft, setNameDraft] = useState<EntryNameDraft | null>(null)
  const [qtyDraft, setQtyDraft] = useState<EntryQtyDraft | null>(null)
  const qtyId = useId()
  const nextName = nameDraft && activeNameDraft(nameDraft, props.entry) !== null ? nameDraft : null
  const nextQty = qtyDraft && activeQtyDraft(qtyDraft, props.entry) !== null ? qtyDraft : null
  if (nextName !== nameDraft) setNameDraft(nextName)
  if (nextQty !== qtyDraft) setQtyDraft(nextQty)
  return <EntryRowView {...props} nameDraft={nextName} setNameDraft={setNameDraft} qtyDraft={nextQty} setQtyDraft={setQtyDraft} qtyId={qtyId} />
}

export interface SetSheetProps {
  /** The opener lives outside the sheet, so Radix has no trigger to return focus to. */
  returnFocus: () => HTMLElement | null
  open: boolean
  onOpenChange: (open: boolean) => void
  set: PartSet
  bedArea: BedArea
  fonts: LoadedFonts
  onChange: (f: (s: PartSet) => PartSet) => void
  onAddCurrent: (() => void) | null
  currentLabel: string
  onOpen: (part: PartSnapshot) => void
  onExport: (format: SetExportFormat) => void
  exporting: boolean
  progress: ProgressView | null
  onCancelExport: () => void
  onSaveFile: () => void
  onReadFile: (file: File) => Promise<PartSet | string>
  onReplace: (set: PartSet) => void
  message: { text: string; tone: "error" | "warning" } | null
  notice?: string | null
}

export interface SetSheetViewProps extends SetSheetProps {
  drafts: SetSheetDrafts
  setDrafts: (update: SetSheetDrafts | ((prev: SetSheetDrafts) => SetSheetDrafts)) => void
  pending: PartSet | null
  setPending: (p: PartSet | null) => void
  fileError: string | null
  setFileError: (e: string | null) => void
  fileRef: RefObject<HTMLInputElement | null>
  idPrefix: string
  misfit?: ReturnType<typeof setMisfits>
}

export function SetSheetView(props: SetSheetViewProps) {
  const { set, onChange, bedArea, fonts, drafts: rawDrafts, setDrafts, pending, setPending, fileError, setFileError, fileRef, idPrefix } = props
  const drafts = reconcileSetDrafts(rawDrafts, set.entries, props.open)
  const text = useMessageText()
  const t = useTranslations("gridfinity.ui.set")
  const common = useTranslations("shared.editor")
  const fullSet = t("full", { max: String(MAX_SET_ENTRIES) })
  // The decoder would refuse a set past the entry limit.
  const full = set.entries.length >= MAX_SET_ENTRIES
  const totals = withFonts(fonts, () => setTotals(set, bedArea))
  const fontsPending = withFonts(fonts, () => set.entries.filter((e) => e.part.kind === "bin" && binTextPending(e.part.params)).length)
  const canExport = set.entries.length > 0 && totals.invalid === 0 && fontsPending === 0
  const misfit = props.misfit ?? withFonts(fonts, () => setMisfits(set, bedArea))

  const setRowNameDraft = (id: string, draft: EntryNameDraft | null) =>
    setDrafts((d) => {
      if (draft === null) {
        if (!(id in d.names)) return d
        const names = { ...d.names }
        delete names[id]
        return { ...d, names }
      }
      return { ...d, names: { ...d.names, [id]: draft } }
    })

  const setRowQtyDraft = (id: string, draft: EntryQtyDraft | null) =>
    setDrafts((d) => {
      if (draft === null) {
        if (!(id in d.qtys)) return d
        const qtys = { ...d.qtys }
        delete qtys[id]
        return { ...d, qtys }
      }
      return { ...d, qtys: { ...d.qtys, [id]: draft } }
    })

  async function pick(file: File | undefined) {
    if (!file) return
    setFileError(null)
    const read = await props.onReadFile(file)
    if (typeof read === "string") setFileError(read)
    else if (set.entries.length) setPending(read)
    else {
      setDrafts(EMPTY_SET_DRAFTS)
      props.onReplace(read)
    }
  }

  return (
    // Non-modal so parts can be edited and added while it is open; backdrop blur added ~0.5 s to a set export in
    // software rendering.
    <Sheet
      open={props.open}
      onOpenChange={(open) => {
        if (!open) setDrafts(EMPTY_SET_DRAFTS)
        props.onOpenChange(open)
      }}
      modal={false}
    >
      <SheetContent
        side="right"
        className="w-full gap-0 sm:max-w-sm"
        onInteractOutside={(e) => e.preventDefault()}
        onEscapeKeyDown={(e) => {
          // Radix gets Escape in capture phase before the inputs.
          if (!hasActiveSetDraft(set, drafts)) return
          e.preventDefault()
          setDrafts(EMPTY_SET_DRAFTS)
        }}
        onCloseAutoFocus={(e) => {
          e.preventDefault()
          props.returnFocus()?.focus()
        }}
      >
        <SheetHeader className="pb-2">
          <SheetTitle>{t("title")}</SheetTitle>
          <SheetDescription>{t("description")}</SheetDescription>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-4 pb-2">
          <Button
            variant="outline"
            disabled={!props.onAddCurrent || full}
            onClick={() => props.onAddCurrent?.()}
            title={full ? fullSet : props.onAddCurrent ? undefined : t("fixCurrent")}
          >
            <HugeiconsIcon icon={Add01Icon} strokeWidth={2} data-icon="inline-start" />
            {t("addCurrent", { label: props.currentLabel })}
          </Button>
          {full && <p className="text-xs text-muted-foreground">{fullSet}</p>}
          {props.notice && props.notice !== fullSet && <p className="text-xs text-warning">{props.notice}</p>}
          {set.entries.length === 0 ? (
            <p className="py-6 text-center text-xs text-muted-foreground">
              {t("empty")}
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {set.entries.map((e) => (
                <EntryRowView
                  key={e.id}
                  entry={e}
                  bedArea={bedArea}
                  fonts={fonts}
                  onChange={onChange}
                  onOpen={(part) => {
                    setDrafts(EMPTY_SET_DRAFTS)
                    props.onOpen(part)
                  }}
                  full={full}
                  nameDraft={drafts.names[e.id] ?? null}
                  setNameDraft={(v) => setRowNameDraft(e.id, v)}
                  qtyDraft={drafts.qtys[e.id] ?? null}
                  setQtyDraft={(v) => setRowQtyDraft(e.id, v)}
                  qtyId={`${idPrefix}-${e.id}`}
                />
              ))}
            </ul>
          )}
        </div>
        <Separator />
        <div className="flex flex-col gap-2 p-4">
          <div className="flex items-baseline justify-between text-xs">
            <span className="font-medium">{t("total")}</span>
            <span className="tabular-nums">
              {set.entries.length > 0
                ? t("toPrintItems", { pieces: pieces(t, totals.objects), count: set.entries.length, formatted: formatCount(set.entries.length) })
                : t("toPrint", { pieces: pieces(t, totals.objects) })}
            </span>
          </div>
          {fontsPending > 0 && (
            <p className="text-xs text-muted-foreground" role="status">
              {t("fontsPending", { count: fontsPending, formatted: String(fontsPending) })}
            </p>
          )}
          {totals.invalid > 0 && <p className="text-xs text-destructive">{t("invalidCount", { count: totals.invalid, formatted: String(totals.invalid) })}</p>}
          <p className="text-xs text-muted-foreground tabular-nums">{t("bed", { size: bedLabel(bedArea) })}</p>
          {misfit.length > 0 && (
            <p className="rounded-lg border border-warning/30 bg-warning/10 p-2.5 text-xs leading-snug text-warning" role="note">
              {text(misfitMessage(misfit[0], bedArea, misfit.length - 1))} {t("misfit")}
            </p>
          )}
          <ButtonGroup className="w-full">
            <Button data-export="" className="flex-1" disabled={!canExport} busy={props.exporting} onClick={() => props.onExport("3mf")}>
              {props.exporting ? common("exporting") : t("export")}
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button aria-label={t("otherFormats")} disabled={!canExport} busy={props.exporting} className="px-2">
                  <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={2} />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent side="top" align="end" className="w-72">
                <DropdownMenuItem onSelect={() => props.onExport("3mf")}>{t("single")}</DropdownMenuItem>
                <DropdownMenuItem disabled={misfit.length > 0} onSelect={() => props.onExport("beds")}>
                  {t("perBed", { size: bedLabel(bedArea) })}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </ButtonGroup>
          {props.progress && <ExportProgressRow progress={props.progress} onCancel={props.onCancelExport} />}
          {props.message && (
            <p className={`text-xs ${props.message.tone === "error" ? "text-destructive" : "text-warning"}`}>{props.message.text}</p>
          )}
          <div className="flex gap-1.5">
            <Button variant="outline" size="sm" className="flex-1" onClick={() => fileRef.current?.click()}>
              <HugeiconsIcon icon={FileImportIcon} strokeWidth={2} data-icon="inline-start" />
              {t("open")}
            </Button>
            <Button variant="outline" size="sm" className="flex-1" disabled={!set.entries.length} onClick={props.onSaveFile}>
              <HugeiconsIcon icon={FileExportIcon} strokeWidth={2} data-icon="inline-start" />
              {t("save")}
            </Button>
          </div>
          {fileError && <p className="text-xs text-destructive">{fileError}</p>}
          <input
            ref={fileRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={(e) => {
              void pick(e.currentTarget.files?.[0])
              e.currentTarget.value = ""
            }}
          />
        </div>
        <AlertDialog open={pending !== null} onOpenChange={(o) => !o && setPending(null)}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{t("replaceTitle")}</AlertDialogTitle>
              <AlertDialogDescription>
                {pending
                  ? t("replaceTextBoth", { current: set.entries.length, currentText: formatCount(set.entries.length), next: pending.entries.length, nextText: formatCount(pending.entries.length) })
                  : t("replaceText", { current: set.entries.length, currentText: formatCount(set.entries.length) })}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
              <AlertDialogAction
                onClick={() => {
                  if (pending) {
                    setDrafts(EMPTY_SET_DRAFTS)
                    props.onReplace(pending)
                  }
                  setPending(null)
                }}
              >
                {t("replace")}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </SheetContent>
    </Sheet>
  )
}

export function SetSheet(props: SetSheetProps) {
  const fileRef = useRef<HTMLInputElement>(null)
  const [drafts, setDrafts] = useState<SetSheetDrafts>(EMPTY_SET_DRAFTS)
  const [pending, setPending] = useState<PartSet | null>(null)
  const [fileError, setFileError] = useState<string | null>(null)
  const idPrefix = useId()
  const reconciled = reconcileSetDrafts(drafts, props.set.entries, props.open)
  if (reconciled !== drafts) setDrafts(reconciled)
  // Opening the sheet retries failed fonts (the loader forgets failures), so a set with a font the current part
  // doesn't use is never stuck unchecked.
  useTextFont(
    props.set.entries.map((e) => (e.part.kind === "bin" ? e.part.params : null)),
    props.open ? 1 : 0
  )
  const misfit = useMemo(() => withFonts(props.fonts, () => setMisfits(props.set, props.bedArea)), [props.set, props.bedArea, props.fonts])
  return (
    <SetSheetView
      {...props}
      drafts={reconciled}
      setDrafts={setDrafts}
      pending={pending}
      setPending={setPending}
      fileError={fileError}
      setFileError={setFileError}
      fileRef={fileRef}
      idPrefix={idPrefix}
      misfit={misfit}
    />
  )
}
