import { useTranslations } from "next-intl"
import { useEffect, useId, useRef, useState, type ReactNode } from "react"
import {
  Cancel01Icon,
  Undo02Icon,
  Redo02Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { Button } from "@/components/ui/button"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover"
import { useIsMobile } from "@/hooks/use-mobile"
import { formatCount, formatNumber } from "@/shared/format"
import { FieldReset, FieldResetContext } from "@/shared/ui/FieldReset"
import type { History } from "@/shared/ui/useHistory"
import {
  activeMask,
  address,
  changeCells,
  TYPES,
  type Grid,
  type CellAction,
  DEFAULT_TURN,
  TURN_STEP,
} from "../core/grid"
import type { Draft } from "../core/draft"
import { pickCells, type PickMode } from "./selection"
import { PlugIcon } from "./Controls"

export function useSelection(grid: Grid) {
  const anchor = useRef<HTMLDivElement>(null)
  const picker = useRef<HTMLSelectElement>(null)
  const [{ names, multi }, update] = useState<{
    names: string[]
    multi: boolean
  }>({ names: [], multi: false })
  // Resizing or removing cells ends the selection, so undo or a later resize can't revive it.
  const size = `${grid.columns}x${grid.rows}:${activeMask(grid).map(Number).join("")}`
  const [shape, setShape] = useState(size)
  if (shape !== size) {
    setShape(size)
    update({ names: [], multi: false })
  }
  const all = grid.cells.map((_, i) => address(grid, i))
  const active = all.filter((_, i) => !grid.cells[i].off)
  const close = () => update({ names: [], multi: false })
  const pick = (name: string, mode: PickMode = "single") => {
    update(({ names, multi }) => {
      const selected = pickCells(
        all,
        grid.columns,
        names,
        name,
        multi && mode === "single" ? "toggle" : mode
      ).filter((cell) => active.includes(cell))
      return { names: selected, multi: multi && selected.length > 0 }
    })
  }
  return {
    anchor,
    picker,
    all,
    active,
    selected: names,
    pick,
    multi,
    setMulti: (multi: boolean) => update((state) => ({ ...state, multi })),
    close,
    selectAll: () => update((state) => ({ ...state, names: active })),
  }
}

type Selection = ReturnType<typeof useSelection>

export function SelectionHint({ selection }: { selection: Selection | null }) {
  const t = useTranslations("chargers.hint")
  if (!selection) return null
  const { selected, multi, active } = selection
  const mode = multi ? "multi" : active.length === 1 ? "part" : "cell"
  const key = (chunks: ReactNode) => <strong className="font-medium">{chunks}</strong>
  return (
    <>
      <span className="hidden pointer-coarse:inline">{t("touch", { mode })}</span>
      {active.length > 1 && selected.length > 0 && !multi ? (
        <>
          <span className="pointer-coarse:hidden">{t.rich("toggle", { key })}</span>
          <span className="pointer-coarse:hidden">{t.rich("range", { key })}</span>
        </>
      ) : (
        <span className="pointer-coarse:hidden">{t("click", { mode })}</span>
      )}
    </>
  )
}

export function CellPicker({
  grid,
  selection,
}: {
  grid: Grid
  selection: Selection
}) {
  const t = useTranslations("chargers")
  const { all, active, pick, selectAll, picker } = selection
  return (
    <div className="pointer-events-auto sr-only focus-within:not-sr-only focus-within:rounded-md focus-within:bg-card focus-within:p-1">
      <NativeSelect
        ref={picker}
        aria-label={t("picker.label")}
        title={t("picker.title")}
        className="w-48"
        value=""
        onChange={(e) =>
          e.target.value === "all" ? selectAll() : pick(e.target.value)
        }
      >
        <NativeSelectOption value="" disabled>
          {t("picker.label")}
        </NativeSelectOption>
        {active.length > 1 && (
          <NativeSelectOption value="all">{t("picker.all")}</NativeSelectOption>
        )}
        {active.map((name) => (
          <NativeSelectOption key={name} value={name}>
            {name} · {t(`plugs.${grid.cells[all.indexOf(name)].type}.label`)}
          </NativeSelectOption>
        ))}
      </NativeSelect>
    </div>
  )
}

export function CellEditor({
  history,
  selection,
}: {
  history: History<Draft>
  selection: Selection
}) {
  const t = useTranslations("chargers")
  const mobile = useIsMobile()
  const stage = useRef<HTMLDivElement>(null)
  const [boundary, setBoundary] = useState<HTMLDivElement | null>(null)
  useEffect(() => {
    const el = stage.current
    if (!el) return
    // On a short stage the menu can only fit if it can extend into the inspector.
    const observer = new ResizeObserver(([entry]) => {
      setBoundary(entry.contentRect.height >= 360 ? el : null)
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  const id = useId()
  const { value: grid, set } = history
  const { anchor, selected, all, active, multi, setMulti, close, selectAll } = selection
  const chosen = grid.cells.filter((_, i) => selected.includes(all[i]))
  const same =
    chosen.length && chosen.every((c) => c.type === chosen[0].type)
      ? chosen[0].type
      : null
  const drilled = chosen.filter((c) => c.type !== "none")
  const rotation =
    drilled.length && drilled.every((c) => c.turn === drilled[0].turn)
      ? formatNumber(drilled[0].turn * 90) + "°"
      : t("editor.various")
  const apply = (action: CellAction) =>
    set((g) => changeCells(g, selected, action))
  const step = formatNumber(TURN_STEP * 90) + "°"
  const returnFocus = () => {
    document.getElementById("previa")?.focus({ preventScroll: true })
  }
  // Keep the menu clear of the guidance and footer when it opens above or below the row.
  const singleRow = !mobile && grid.rows === 1 && grid.columns >= 3
  const column = all.indexOf(selected[0]) % grid.columns
  const title =
    selected.length === 1
      ? t("editor.cell", { cell: selected[0] })
      : t("editor.cells", { count: formatCount(selected.length) })
  return (
    <Popover
      open={selected.length > 0}
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <div
        ref={stage}
        className="pointer-events-none absolute inset-0 overflow-hidden"
      >
        {mobile ? (
          <PopoverAnchor key="mobile" className="absolute bottom-10 left-1/2" />
        ) : (
          <PopoverAnchor
            key="projected"
            ref={anchor}
            className="absolute top-0 left-0"
          />
        )}
      </div>
      <PopoverContent
        aria-label={title}
        data-cell-editor=""
        data-single-row={singleRow || undefined}
        side={
          mobile || singleRow
            ? "bottom"
            : column < (grid.columns - 1) / 2
              ? "left"
              : "right"
        }
        sideOffset={mobile ? 6 : 10}
        collisionBoundary={singleRow && boundary ? boundary : undefined}
        collisionPadding={
          singleRow && boundary ? { top: 56, bottom: 68, left: 12, right: 12 } : 12
        }
        updatePositionStrategy="always"
        className="group/cell max-h-[var(--radix-popover-content-available-height)] w-72 max-w-[calc(100vw-1.5rem)] gap-1.5 overflow-y-auto p-2.5 xl:data-single-row:w-[40rem]"
        onInteractOutside={(event) => {
          const target = event.target
          // A right or middle press on the scene moves focus to the canvas's focusable parent.
          const scene =
            target instanceof HTMLCanvasElement ||
            (target instanceof HTMLElement &&
              target !== document.body &&
              target.querySelector("canvas") !== null)
          if (scene || target === selection.picker.current)
            event.preventDefault()
        }}
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          const panel = event.currentTarget as HTMLElement
          const first =
            panel.querySelector<HTMLElement>(
              "[data-plug][aria-pressed=true]"
            ) ?? panel.querySelector<HTMLElement>("[data-plug]")
          first?.focus({ preventScroll: true })
        }}
        onEscapeKeyDown={returnFocus}
      >
        <FieldResetContext.Provider value={history.isolate}>
          <div className="flex items-center justify-between gap-2">
            <h2 aria-live="polite" className="mr-auto text-sm font-semibold">
              {title}
            </h2>
            <FieldReset
              label={t("editor.plug")}
              modified={same !== "br10"}
              to={t("plugs.br10.label")}
              focusId={`${id}-br10`}
              onReset={() => apply("br10")}
            />
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={t("editor.close")}
              title={t("editor.closeTitle")}
              onClick={() => {
                close()
                returnFocus()
              }}
            >
              <HugeiconsIcon icon={Cancel01Icon} />
            </Button>
          </div>
          <div
            role="group"
            aria-label={t("editor.plug")}
            className="grid grid-cols-3 gap-1.5 xl:group-data-single-row/cell:grid-cols-7"
          >
            {TYPES.map((type) => (
              <Button
                key={type}
                id={`${id}-${type}`}
                title={t(`plugs.${type}.detail`)}
                data-plug={type}
                aria-pressed={same === type}
                variant={same === type ? "default" : "outline"}
                size="sm"
                className="h-15 flex-col gap-0.5 px-0.5 last:col-span-3 last:h-10 xl:group-data-single-row/cell:last:col-span-1 xl:group-data-single-row/cell:last:h-15"
                onClick={() => apply(type)}
              >
                <PlugIcon type={type} large />
                {t(`plugs.${type}.label`)}
              </Button>
            ))}
          </div>
          <p className="min-h-4 text-xs text-muted-foreground">
            {same ? t(`plugs.${same}.detail`) : t("editor.mixed")}
          </p>
          <div className="flex items-center gap-1 border-t pt-1.5">
            <span className="mr-auto text-control font-medium">{t("editor.rotation")}</span>
            <Button
              id={`${id}-left`}
              size="icon-sm"
              variant="outline"
              disabled={!drilled.length}
              aria-label={t("editor.left", { step })}
              title={drilled.length ? t("editor.left", { step }) : t("editor.pickToRotate")}
              onClick={() => apply("left")}
            >
              <HugeiconsIcon icon={Undo02Icon} className="size-4" />
            </Button>
            <output
              aria-label={t("editor.angle")}
              className="w-11 text-center font-medium tabular-nums"
            >
              {drilled.length ? rotation : "—"}
            </output>
            <Button
              size="icon-sm"
              variant="outline"
              disabled={!drilled.length}
              aria-label={t("editor.right", { step })}
              title={drilled.length ? t("editor.right", { step }) : t("editor.pickToRotate")}
              onClick={() => apply("right")}
            >
              <HugeiconsIcon icon={Redo02Icon} className="size-4" />
            </Button>
            <FieldReset
              label={t("editor.rotation")}
              modified={drilled.some((c) => c.turn !== DEFAULT_TURN)}
              to={formatNumber(DEFAULT_TURN * 90) + "°"}
              focusId={`${id}-left`}
              onReset={() => apply("resetRotation")}
            />
          </div>
          {active.length > 1 && (
            <div className="flex gap-1.5 border-t pt-1.5">
              <Button
                className="flex-1"
                variant={multi ? "default" : "outline"}
                size="sm"
                aria-pressed={multi}
                title={t("editor.multiTitle")}
                onClick={() => setMulti(!multi)}
              >
                {multi ? t("editor.multiOn") : t("editor.multiOff")}
              </Button>
              <Button
                variant="outline"
                size="sm"
                title={t("editor.allTitle")}
                onClick={selectAll}
              >
                {t("editor.all")}
              </Button>
            </div>
          )}
        </FieldResetContext.Provider>
      </PopoverContent>
    </Popover>
  )
}
