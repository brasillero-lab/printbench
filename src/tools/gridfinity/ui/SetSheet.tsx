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

const pieces = (n: number) => `${formatCount(n)} ${n === 1 ? "peça" : "peças"}`

const HOLES: Record<BinParams["holes"], string | null> = { none: null, magnet: "ímãs", screw: "parafusos", "magnet+screw": "ímã+parafuso" }

function binFeatures(p: BinParams): string[] {
  const n = p.solid || p.vaseMode ? 1 : compartments(p.layout, cavityContext(p)).length
  return [
    p.vaseMode ? "modo vaso" : null,
    p.solid ? "sólida" : null,
    n > 1 ? `${formatCount(n)} compartimentos` : null,
    HOLES[p.holes],
    p.footDivision > 1 ? `pés de 1/${p.footDivision}` : null,
    p.floorStyle === "lite" ? "piso leve" : p.floorStyle === "recessed" ? "piso econômico" : null,
    p.tabStyle !== "none" || Object.keys(p.tabOverrides).length ? "etiqueta" : null,
    p.scoopStyle !== "none" || Object.keys(p.scoopOverrides).length ? "concha" : null,
    !p.lip ? "sem lip" : null,
    p.lip && p.lipStyle === "reduced" ? "lip reduzido" : null,
    p.lip && p.lipStyle === "minimum" ? "lip mínimo" : null,
    p.lip && p.lipTop === "rounded" ? "lip arredondado" : null,
    p.lip && p.lipNotches ? "entalhes no lip" : null,
    p.slidingLid ? "tampa deslizante" : null,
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

function entryDetail(e: SetEntry, o: NonNullable<ReturnType<typeof entryObjects>>): string {
  if (e.part.kind === "baseplate") {
    const style = e.part.params.style === "weighted" ? "Base com piso" : "Base"
    if (o.pieces !== undefined && (o.pieces > 1 || o.connectors)) {
      const conn = o.connectors ? ` + ${formatCount(o.connectors)} ${o.connectors === 1 ? "conector" : "conectores"}` : ""
      return `${style} em ${formatCount(o.pieces)} ${o.pieces === 1 ? "parte" : "partes"}${conn}`
    }
    return style
  }
  if (e.part.kind === "lid") {
    const p = e.part.params
    const parts = ["Tampa", p.top === "flat" ? "topo plano" : p.magnets ? "receptor com ímãs" : "receptor"]
    if (p.footDivision > 1) parts.push(`pés de 1/${p.footDivision}`)
    return parts.join(" · ")
  }
  if (e.part.kind === "drawers") {
    const p = e.part.params
    return ["Gaveteiro", `${formatCount(p.columns * p.rows.length)} gavetas`, p.floor === "grid" ? "piso com grade" : "piso liso", ...(p.stop ? ["trava"] : [])].join(" · ")
  }
  const parts = ["Caixa", ...binFeatures(e.part.params)]
  if (o.total > 1) parts.push(`${pieces(o.total)} por cópia`)
  return parts.join(" · ")
}

const FULL_SET = `O conjunto chegou a ${MAX_SET_ENTRIES} peças, o máximo que o printbench abre de volta. Remova uma antes de acrescentar outra.`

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
        aria-label="Nome da peça"
        value={name ?? entry.part.name}
        onChange={(e) => setNameDraft({ part: entry.part, text: e.currentTarget.value })}
        onBlur={commitName}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur()
          if (e.key === "Escape") setNameDraft(null)
        }}
      />
      {o ? (
        <p className="text-xs text-muted-foreground">{entryDetail(entry, o)}</p>
      ) : (
        <div className="flex flex-col items-start gap-1">
          <p className="text-xs text-destructive" role="alert">
            {(() => {
              const cause = withFonts(fonts, () => entryErrorCause(entry, bedArea))
              return cause ? text(cause) : "Parâmetros inválidos."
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
            Abrir no editor
          </Button>
        </div>
      )}
      <div className="flex items-center gap-1">
        <label htmlFor={qtyId} className="mr-1 text-xs text-muted-foreground">
          Qtd.
        </label>
        <ButtonGroup>
          <Button variant="outline" size="icon-sm" aria-label="Menos uma" disabled={entry.quantity <= 1} onClick={() => step(-1)}>
            <HugeiconsIcon icon={MinusSignIcon} strokeWidth={2} />
          </Button>
          <Input
            id={qtyId}
            inputMode="numeric"
            className="h-6 w-12 text-center tabular-nums"
            aria-invalid={!qtyValid || undefined}
            aria-describedby={!qtyValid ? qtyErrorId : undefined}
            title={`Inteiro de 1 a ${MAX_QUANTITY}`}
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
          <Button variant="outline" size="icon-sm" aria-label="Mais uma" disabled={entry.quantity >= MAX_QUANTITY} onClick={() => step(1)}>
            <HugeiconsIcon icon={Add01Icon} strokeWidth={2} />
          </Button>
        </ButtonGroup>
        {o && entry.quantity > 1 && o.total > 0 && <span className="ml-1 text-xs text-muted-foreground tabular-nums">= {pieces(entry.quantity * o.total)}</span>}
        <div className="ml-auto flex items-center">
          {o && (
            <Button
              variant="ghost"
              size="icon-sm"
              title="Abrir no editor"
              aria-label="Abrir no editor"
              onClick={() => {
                setNameDraft(null)
                setQtyDraft(null)
                onOpen(entry.part)
              }}
            >
              <HugeiconsIcon icon={PencilEdit02Icon} strokeWidth={2} />
            </Button>
          )}
          <Button variant="ghost" size="icon-sm" title={full ? FULL_SET : "Duplicar"} aria-label="Duplicar" disabled={full} onClick={() => onChange((s) => duplicateEntry(s, entry.id))}>
            <HugeiconsIcon icon={Copy01Icon} strokeWidth={2} />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            title="Remover"
            aria-label="Remover"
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
            Quantidade deve ser um inteiro de 1 a {MAX_QUANTITY}.
          </p>
          <Button
            size="xs"
            variant="outline"
            onClick={() => {
              onChange((s) => setQuantity(s, entry.id, suggested))
              setQtyDraft(null)
            }}
          >
            Usar {suggested}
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
  // The decoder would refuse a set past the entry limit.
  const full = set.entries.length >= MAX_SET_ENTRIES
  const totals = withFonts(fonts, () => setTotals(set, bedArea))
  const fontsPending = withFonts(fonts, () => set.entries.filter((e) => e.part.kind === "bin" && binTextPending(e.part.params)).length)
  const canExport = set.entries.length > 0 && totals.invalid === 0 && fontsPending === 0 && !props.exporting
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
          <SheetTitle>Conjunto</SheetTitle>
          <SheetDescription>Peças para exportar juntas (uma gaveta: a base e as caixas). Cada item guarda as medidas do momento em que foi adicionado. Fica salvo neste navegador.</SheetDescription>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-4 pb-2">
          <Button
            variant="outline"
            disabled={!props.onAddCurrent || full}
            onClick={() => props.onAddCurrent?.()}
            title={full ? FULL_SET : props.onAddCurrent ? undefined : "Corrija os parâmetros da peça atual primeiro"}
          >
            <HugeiconsIcon icon={Add01Icon} strokeWidth={2} data-icon="inline-start" />
            Adicionar peça atual ({props.currentLabel})
          </Button>
          {full && <p className="text-xs text-muted-foreground">{FULL_SET}</p>}
          {props.notice && props.notice !== FULL_SET && <p className="text-xs text-warning">{props.notice}</p>}
          {set.entries.length === 0 ? (
            <p className="py-6 text-center text-xs text-muted-foreground">
              Nenhuma peça ainda. Monte uma caixa ou base no editor e adicione aqui; ajuste as quantidades e exporte tudo junto.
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
            <span className="font-medium">Total</span>
            <span className="tabular-nums">
              {pieces(totals.objects)} para imprimir{set.entries.length > 0 && ` · ${formatCount(set.entries.length)} ${set.entries.length === 1 ? "item" : "itens"}`}
            </span>
          </div>
          {fontsPending > 0 && (
            <p className="text-xs text-muted-foreground" role="status">
              Carregando a fonte {fontsPending === 1 ? "de 1 item" : `de ${fontsPending} itens`} para conferir os textos…
            </p>
          )}
          {totals.invalid > 0 && <p className="text-xs text-destructive">{totals.invalid === 1 ? "1 item tem" : `${totals.invalid} itens têm`} parâmetros inválidos.</p>}
          <p className="text-xs text-muted-foreground tabular-nums">Mesa: {bedLabel(bedArea)}</p>
          {misfit.length > 0 && (
            <p className="rounded-lg border border-warning/30 bg-warning/10 p-2.5 text-xs leading-snug text-warning" role="note">
              {text(misfitMessage(misfit[0], bedArea, misfit.length - 1))} “Um 3MF por mesa” fica indisponível; o 3MF único leva a peça numa mesa só dela.
            </p>
          )}
          <ButtonGroup className="w-full">
            <Button className="flex-1" disabled={!canExport} onClick={() => props.onExport("3mf")}>
              {props.exporting ? "Gerando…" : "Exportar conjunto (3MF)"}
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button aria-label="Outros formatos do conjunto" disabled={!canExport} className="px-2">
                  <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={2} />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent side="top" align="end" className="w-72">
                <DropdownMenuItem onSelect={() => props.onExport("3mf")}>3MF único (organize as mesas no fatiador)</DropdownMenuItem>
                <DropdownMenuItem disabled={misfit.length > 0} onSelect={() => props.onExport("beds")}>
                  Um 3MF por mesa (.zip, mesa {bedLabel(bedArea)})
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
              Abrir .json
            </Button>
            <Button variant="outline" size="sm" className="flex-1" disabled={!set.entries.length} onClick={props.onSaveFile}>
              <HugeiconsIcon icon={FileExportIcon} strokeWidth={2} data-icon="inline-start" />
              Salvar .json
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
              <AlertDialogTitle>Substituir o conjunto atual?</AlertDialogTitle>
              <AlertDialogDescription>
                O conjunto atual ({set.entries.length === 1 ? "1 item" : `${formatCount(set.entries.length)} itens`}) será trocado pelo do arquivo
                {pending && ` (${pending.entries.length === 1 ? "1 item" : `${formatCount(pending.entries.length)} itens`})`}. Salve o atual em .json antes se quiser guardá-lo.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancelar</AlertDialogCancel>
              <AlertDialogAction
                onClick={() => {
                  if (pending) {
                    setDrafts(EMPTY_SET_DRAFTS)
                    props.onReplace(pending)
                  }
                  setPending(null)
                }}
              >
                Substituir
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
