import { useEffect, useId, useRef, useState } from "react"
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
  PLUGS,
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
  if (!selection) return null
  const { selected, multi, active } = selection
  const action = multi
    ? "para adicionar ou remover células"
    : active.length === 1
      ? "na peça para editar o encaixe"
      : "em uma célula para editar"
  return (
    <>
      <span className="hidden pointer-coarse:inline">Toque {action}</span>
      {active.length > 1 && selected.length > 0 && !multi ? (
        <>
          <span className="pointer-coarse:hidden">
            <strong className="font-medium">Ctrl/⌘ + clique</strong> para
            adicionar ou remover
          </span>
          <span className="pointer-coarse:hidden">
            <strong className="font-medium">Shift + clique</strong> para
            selecionar um intervalo
          </span>
        </>
      ) : (
        <span className="pointer-coarse:hidden">Clique {action}</span>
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
  const { all, active, pick, selectAll, picker } = selection
  return (
    <div className="pointer-events-auto sr-only focus-within:not-sr-only focus-within:rounded-md focus-within:bg-card focus-within:p-1">
      <NativeSelect
        ref={picker}
        aria-label="Selecionar pelo endereço"
        title="Escolher a célula pelo endereço"
        className="w-48"
        value=""
        onChange={(e) =>
          e.target.value === "all" ? selectAll() : pick(e.target.value)
        }
      >
        <NativeSelectOption value="" disabled>
          Selecionar pelo endereço
        </NativeSelectOption>
        {active.length > 1 && (
          <NativeSelectOption value="all">Todas as células</NativeSelectOption>
        )}
        {active.map((name) => (
          <NativeSelectOption key={name} value={name}>
            {name} · {PLUGS[grid.cells[all.indexOf(name)].type].label}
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
      : "Vários"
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
      ? "Célula " + selected[0]
      : formatCount(selected.length) + " células"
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
              label="Encaixe"
              modified={same !== "br10"}
              to="Brasil 10 A"
              focusId={`${id}-br10`}
              onReset={() => apply("br10")}
            />
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="Fechar edição"
              title="Fechar edição (Esc)"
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
            aria-label="Encaixe"
            className="grid grid-cols-3 gap-1.5 xl:group-data-single-row/cell:grid-cols-7"
          >
            {TYPES.map((type) => (
              <Button
                key={type}
                id={`${id}-${type}`}
                title={PLUGS[type].detail}
                data-plug={type}
                aria-pressed={same === type}
                variant={same === type ? "default" : "outline"}
                size="sm"
                className="h-15 flex-col gap-0.5 px-0.5 last:col-span-3 last:h-10 xl:group-data-single-row/cell:last:col-span-1 xl:group-data-single-row/cell:last:h-15"
                onClick={() => apply(type)}
              >
                <PlugIcon type={type} large />
                {PLUGS[type].label}
              </Button>
            ))}
          </div>
          <p className="min-h-4 text-xs text-muted-foreground">
            {same ? PLUGS[same].detail : "Encaixes diferentes na seleção"}
          </p>
          <div className="flex items-center gap-1 border-t pt-1.5">
            <span className="mr-auto text-control font-medium">Rotação</span>
            <Button
              id={`${id}-left`}
              size="icon-sm"
              variant="outline"
              disabled={!drilled.length}
              aria-label={`Girar ${step} para a esquerda`}
              title={
                drilled.length
                  ? `Girar ${step} para a esquerda`
                  : "Escolha um encaixe para girar"
              }
              onClick={() => apply("left")}
            >
              <HugeiconsIcon icon={Undo02Icon} className="size-4" />
            </Button>
            <output
              aria-label="Ângulo"
              className="w-11 text-center font-medium tabular-nums"
            >
              {drilled.length ? rotation : "—"}
            </output>
            <Button
              size="icon-sm"
              variant="outline"
              disabled={!drilled.length}
              aria-label={`Girar ${step} para a direita`}
              title={
                drilled.length
                  ? `Girar ${step} para a direita`
                  : "Escolha um encaixe para girar"
              }
              onClick={() => apply("right")}
            >
              <HugeiconsIcon icon={Redo02Icon} className="size-4" />
            </Button>
            <FieldReset
              label="Rotação"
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
                title="Clique em mais células para adicionar ou remover da seleção"
                onClick={() => setMulti(!multi)}
              >
                {multi ? "Selecionando várias" : "Selecionar várias"}
              </Button>
              <Button
                variant="outline"
                size="sm"
                title="Selecionar todas as células"
                onClick={selectAll}
              >
                Todas
              </Button>
            </div>
          )}
        </FieldResetContext.Provider>
      </PopoverContent>
    </Popover>
  )
}
