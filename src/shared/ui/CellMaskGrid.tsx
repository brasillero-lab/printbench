import { useEffect, useMemo, useRef, useState } from "react"
import { Grid2X2Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useTranslations } from "next-intl"

import { Button } from "@/components/ui/button"
import { formatCount } from "@/shared/format"
import { ParameterDisclosure } from "./ParameterDisclosure"
import { offCellsOf, paintCells, strokeBrush } from "./cellPaintGrid"

const MAX_CELL_PX = 20
const GRID_PX = 296

export interface CellMaskGridProps {
  columns: number
  rows: number
  mask: readonly boolean[]
  ariaLabel: string
  onChange: (offCells: [number, number][]) => void
  detached?: readonly number[]
  allowClear?: boolean
  invalid?: boolean
  defaultOpen?: boolean
  /** Address shown for a cell, front row first; coordinates when absent. */
  cellName?: (ix: number, iy: number) => string
}

/** Front at the bottom. A drag paints the state the first cell switches to and is one undo step. */
export function CellMaskGrid({ columns, rows, mask, ariaLabel, onChange, detached, invalid, allowClear = false, defaultOpen = false, cellName = (ix, iy) => `${ix + 1}, ${iy + 1}` }: CellMaskGridProps) {
  const t = useTranslations("shared.cellMask")
  const [open, setOpen] = useState(defaultOpen)
  const [draft, setDraft] = useState<boolean[] | null>(null)
  // A ref, because pointer release can precede the next render.
  const draftRef = useRef<boolean[] | null>(null)
  const paint = useRef<boolean | null>(null)
  const on = draft ?? mask
  const total = columns * rows
  const size = Math.max(8, Math.min(MAX_CELL_PX, Math.floor(GRID_PX / Math.max(columns, rows))))
  const count = on.filter(Boolean).length
  const detachedSet = useMemo(() => (detached?.length ? new Set(detached) : null), [detached])

  const latest = useRef({ onChange, columns })
  useEffect(() => {
    latest.current = { onChange, columns }
  })
  useEffect(() => {
    const end = () => {
      if (paint.current === null) return
      const d = draftRef.current
      paint.current = null
      draftRef.current = null
      setDraft(null)
      if (d) latest.current.onChange(offCellsOf(d, latest.current.columns))
    }
    window.addEventListener("pointerup", end)
    window.addEventListener("pointercancel", end)
    return () => {
      window.removeEventListener("pointerup", end)
      window.removeEventListener("pointercancel", end)
    }
  }, [])

  const apply = (i: number) => {
    const value = paint.current
    if (value === null) return
    const current = draftRef.current ?? mask
    const next = paintCells(current, [i], value)
    if (!next) return
    draftRef.current = next
    setDraft(next)
  }

  const rowIndices = Array.from({ length: rows }, (_, k) => rows - 1 - k)
  return (
    <ParameterDisclosure
      title={t("title")}
      open={open}
      onOpenChange={setOpen}
      flagged={invalid}
      triggerSlot="cell-mask-toggle"
      icon={<HugeiconsIcon icon={Grid2X2Icon} className="size-4" />}
      summary={
        <span className={count < total ? "text-xs font-semibold tabular-nums" : "text-xs text-muted-foreground tabular-nums"}>
          {count}/{total}
        </span>
      }
      contentClassName="gap-2"
    >
      <div
        role="grid"
        aria-label={ariaLabel}
        className="grid w-full touch-none gap-0.5 self-center rounded-md border border-border/80 bg-muted/40 p-1 select-none"
        style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, maxWidth: `calc(${columns * size}px + ${columns - 1} * 0.125rem + 0.5rem + 2px)` }}
      >
        {rowIndices.flatMap((iy) =>
          Array.from({ length: columns }, (_, ix) => {
            const i = iy * columns + ix
            const isDetached = !!on[i] && !!detachedSet?.has(i)
            return (
              <button
                key={i}
                type="button"
                role="gridcell"
                aria-pressed={on[i]}
                aria-label={t(on[i] ? (isDetached ? "cellDetached" : "cellOn") : "cellOff", { cell: cellName(ix, iy) })}
                title={cellName(ix, iy)}
                className={`aspect-square w-full rounded-xs border transition-colors outline-offset-1 ${
                  isDetached
                    ? "border-destructive bg-destructive/75 hover:bg-destructive"
                    : on[i]
                      ? "border-primary/20 bg-primary/80 hover:bg-primary"
                      : "border-border/60 bg-background/80 hover:bg-muted"
                }`}
                onPointerDown={(e) => {
                  if (e.button !== 0) return
                  e.preventDefault()
                  paint.current = strokeBrush(on, i)
                  apply(i)
                }}
                onPointerEnter={() => apply(i)}
                onClick={(e) => {
                  // Pointer clicks arrive as a one-cell drag; this is the keyboard.
                  if (e.detail !== 0) return
                  const next = [...mask]
                  next[i] = !next[i]
                  onChange(offCellsOf(next, columns))
                }}
              />
            )
          })
        )}
      </div>
      <p className="text-center text-xs text-muted-foreground">{t("hint")}</p>
      <div className="flex flex-wrap items-center justify-between gap-1 text-xs text-muted-foreground tabular-nums">
        <span>{t("count", { count: formatCount(count), total: formatCount(total) })}</span>
        <div className="flex gap-1">
          <Button size="xs" variant="outline" disabled={count === total} onClick={() => onChange([])}>
            {t("all")}
          </Button>
          <Button size="xs" variant="outline" onClick={() => onChange(offCellsOf(mask.map((v) => !v), columns))}>
            {t("invert")}
          </Button>
          {allowClear && (
            <Button size="xs" variant="outline" disabled={count === 0} onClick={() => onChange(offCellsOf(mask.map(() => false), columns))}>
              {t("clear")}
            </Button>
          )}
        </div>
      </div>
    </ParameterDisclosure>
  )
}
