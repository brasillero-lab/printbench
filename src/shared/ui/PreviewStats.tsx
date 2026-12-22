import { useTranslations } from "next-intl"
import { useRef, useState, useSyncExternalStore, type ReactNode } from "react"

import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { formatCount, formatNumber } from "@/shared/format"
import type { PreviewTimer, StepKey } from "@/shared/timing/previewTimer"

/** The open readout always lists every step, in this order. */
const STEPS: readonly StepKey[] = ["prep", "queue", "transfer", "engine", "app", "frame", "webgl", "present"]

// Only the digits change; `slot` gives them a fixed width (ch) where the text around would otherwise move.
function Num({ v, digits = 0, unit, slot }: { v: number | null | undefined; digits?: number; unit?: string; slot?: number }) {
  const text = v === null || v === undefined ? "—" : formatNumber(v, digits, digits)
  return (
    <>
      <span className={slot ? "inline-block text-right" : undefined} style={slot ? { width: `${slot}ch` } : undefined}>
        {text}
      </span>
      {unit && ` ${unit}`}
    </>
  )
}

function Section({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1 border-t pt-1.5 first:border-t-0 first:pt-0">
      <h3 className="flex justify-between gap-3 font-medium whitespace-nowrap text-foreground">
        <span className="min-w-0 truncate">{title}</span>
        {note !== undefined && <span className="shrink-0 font-normal text-muted-foreground">{note}</span>}
      </h3>
      {children}
    </section>
  )
}

function Tiles({ items }: { items: Array<[string, ReactNode]> }) {
  return (
    <dl className="grid grid-cols-[repeat(3,minmax(0,1fr))] gap-x-3 gap-y-1 whitespace-nowrap">
      {items.map(([label, value]) => (
        <div key={label} className="flex min-w-0 flex-col">
          <dt className="truncate text-right text-(length:--text-caption) leading-tight">{label}</dt>
          <dd className="truncate text-right text-foreground">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

export function PreviewStats({
  timer,
  triangles,
  defaultOpen = false,
}: {
  timer: PreviewTimer
  triangles: number
  defaultOpen?: boolean
}) {
  const t = useTranslations("shared.stats")
  const { last, recent, burst } = useSyncExternalStore(timer.subscribe, timer.getSnapshot, timer.getSnapshot)
  // At most 7 characters.
  const triangleCount = (n: number) => (n < 999_950 ? formatCount(n) : t("millions", { value: formatNumber(n / 1e6, 1, 1) }))
  const trigger = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(defaultOpen)
  const step = (key: StepKey) => last?.steps.find((s) => s.key === key)?.ms
  return (
    <div
      className={`pointer-events-none absolute bottom-1 left-1 flex @[580px]/preview:top-3 @[580px]/preview:right-[calc(0.75rem+var(--axes-clearance,0px))] @[580px]/preview:bottom-auto @[580px]/preview:left-auto ${open ? "z-[35]" : "z-20"} max-h-[calc(100%-1.5rem)] max-w-[calc(100%-5rem)] floating-preview:max-h-[calc(100%-6rem)] flex-col`}
    >
      <Collapsible
        open={open}
        onOpenChange={setOpen}
        onKeyDown={event => {
          if (open && event.key === "Escape") {
            event.stopPropagation()
            setOpen(false)
            trigger.current?.focus()
          }
        }}
        className={`pointer-events-auto flex min-h-0 ${open ? "w-[var(--timing-width,20rem)]" : "w-60"} max-w-full flex-col-reverse rounded-lg border border-transparent text-xs text-muted-foreground tabular-nums data-[state=open]:border-border data-[state=open]:bg-card data-[state=open]:shadow-sm @[580px]/preview:flex-col`}
      >
        <CollapsibleTrigger
          ref={trigger}
          className="flex h-8 w-full shrink-0 md:h-9 cursor-pointer items-center rounded-lg px-2 text-left whitespace-nowrap hover:bg-card/80 max-[350px]:text-(length:--text-caption) hover:text-foreground"
          data-preview-stats=""
          title={open ? t("close") : t("open")}
          data-total-ms={last ? last.totalMs.toFixed(1) : undefined}
          data-draw-ms={last ? last.drawMs.toFixed(1) : undefined}
          // Scripts wait for a new trace id: two edits can show the same text.
          data-trace-id={last ? last.traceId : undefined}
        >
          {/* Inline, not flex: a flex container drops the spaces around the slots. */}
          <span className="min-w-0 overflow-hidden">
            {t.rich("trigger", {
              count: () => <span className="inline-block w-[7ch] text-right">{triangleCount(triangles)}</span>,
              time: () => <Num v={last?.totalMs} unit="ms" slot={5.5} />,
            })}
          </span>
          <span aria-hidden="true" className="ml-auto shrink-0 pl-2 @[580px]/preview:rotate-180 @[580px]/preview:pr-2 @[580px]/preview:pl-0">
            {open ? "▾" : "▴"}
          </span>
        </CollapsibleTrigger>
        <CollapsibleContent tabIndex={0} role="region" aria-label={t("region")} className="min-h-0 overflow-y-auto border-b p-3 @[580px]/preview:border-t @[580px]/preview:border-b-0 @max-[660px]/preview:[&_dt]:whitespace-normal">
          <div className="flex flex-col gap-2">
            <Section title={t("total")} note={<Num v={last?.totalMs} unit="ms" />}>
              <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-0.5 whitespace-nowrap">
                {STEPS.map((key) => (
                  <div key={key} className="contents">
                    <dt className="truncate">{t(`steps.${key}`)}</dt>
                    <dd className="text-right">
                      <Num v={step(key)} digits={1} unit="ms" />
                    </dd>
                  </div>
                ))}
                <div className="contents">
                  <dt className="truncate">{t("workers")}</dt>
                  <dd className="text-right">
                    <Num v={last?.workers || null} />
                  </dd>
                </div>
                <div className="contents">
                  <dt className="truncate">{t("workerSum")}</dt>
                  <dd className="text-right">
                    <Num v={last?.workers ? last.workerSumMs : null} digits={1} unit="ms" />
                  </dd>
                </div>
              </dl>
            </Section>
            <Section
              title={t("recent")}
              note={t.rich("recentCount", { n: () => <Num v={recent?.count} /> })}
            >
              <Tiles
                items={[
                  [t("median"), <Num key="m" v={recent?.medianMs} unit="ms" />],
                  [t("p90"), <Num key="p" v={recent?.p90Ms} unit="ms" />],
                  [t("worst"), <Num key="w" v={recent?.maxMs} unit="ms" />],
                ]}
              />
            </Section>
            <Section
              title={t("burst")}
              note={t.rich("skipped", { n: () => <Num v={burst?.skipped} /> })}
            >
              <Tiles
                items={[
                  [t("frames"), <Num key="f" v={burst?.frames} />],
                  [t("perSecond"), <Num key="r" v={burst ? (1000 * burst.frames) / Math.max(1, burst.durationMs) : null} />],
                  [t("worstGap"), <Num key="g" v={burst?.worstGapMs} unit="ms" />],
                ]}
              />
            </Section>
          </div>
        </CollapsibleContent>
      </Collapsible>
    </div>
  )
}
