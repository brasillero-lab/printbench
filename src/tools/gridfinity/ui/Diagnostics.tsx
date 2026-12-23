import { useTranslations } from "next-intl"
import { useState, type ReactNode } from "react"
import { message } from "@/shared/message"
import { ParameterDisclosure } from "@/shared/ui/ParameterDisclosure"
import type { SectionIcon } from "@/shared/ui/studio/StudioIcon"
import { fieldsChanged } from "./partDefaults"
import { IssueBar } from "@/shared/ui/IssueBar"

import { anchorId, messageId, primaryDiagnostics, useDiagnostics, useFieldAnchor } from "./diagnosticsContext"
import { Button } from "@/components/ui/button"
import { fieldKey, type Analysis, type Diagnostic } from "@/tools/gridfinity/core/project/diagnostics"
import type { PlateSizing } from "../core/baseplate"
import { fieldLabel } from "@/tools/gridfinity/core/project/messages"
import { diagnosticText, useMessageText } from "./messageText"

export function RepairButtons({ d }: { d: Diagnostic }) {
  const ui = useDiagnostics()
  const text = useMessageText()
  const repairs = (d.repairs ?? []).map((id) => ui.analysis?.repairs.find((r) => r.id === id)).filter((r) => !!r)
  if (!repairs.length) return null
  return (
    <span className="mt-1.5 flex flex-wrap gap-1.5 [&_button]:h-auto [&_button]:min-h-7 [&_button]:text-left [&_button]:whitespace-normal">
      {repairs.map((r, index) => (
        <Button
          key={r.id}
          size="xs"
          variant={index === 0 && repairs.length > 1 ? "secondary" : "outline"}
          className={
            index === 0 && repairs.length > 1
              ? "border border-border/80 font-medium text-foreground shadow-2xs"
              : "bg-background text-foreground"
          }
          onClick={() => ui.applyRepair(r)}
        >
          {text(r.label)}
        </Button>
      ))}
    </span>
  )
}

export function FieldMessages({ field }: { field: string }) {
  const { analysis } = useDiagnostics()
  const text = useMessageText()
  const ds = primaryDiagnostics(analysis, field)
  if (!ds.length) return null
  return (
    <>
      {ds.map((d) => (
        <div
          key={messageId(d)}
          id={messageId(d)}
          className={
            d.severity === "error"
              ? "sr-only"
              : "rounded-md border border-warning/30 bg-warning/10 px-2.5 py-2 text-xs leading-snug text-warning"
          }
        >
          {text(diagnosticText(d))}
          {d.severity !== "error" && <RepairButtons d={d} />}
        </div>
      ))}
    </>
  )
}

export function FieldNotes({ field }: { field: string }) {
  const { analysis } = useDiagnostics()
  const text = useMessageText()
  const ds = analysis ? analysis.diagnostics.filter((d) => d.severity === "info" && d.fields.length > 0 && fieldKey(d.fields[0]) === field) : []
  if (!ds.length) return null
  return (
    <>
      {ds.map((d) => (
        <p key={messageId(d)} id={messageId(d)} className="text-xs text-muted-foreground tabular-nums">
          {text(diagnosticText(d))}
        </p>
      ))}
    </>
  )
}

export function announcementOf(a: Analysis | null, text: ReturnType<typeof useMessageText>): string {
  if (!a) return ""
  const errors = a.diagnostics.filter((d) => d.severity === "error")
  if (errors.length) return text([message("gridfinity.ui.diagnostics.blocking", { count: errors.length, formatted: String(errors.length) }), ...diagnosticText(errors[0])])
  if (a.pending.length) return text(a.pending[0].reason)
  return ""
}

export function nextAnnouncement(said: string, now: string, dragging: boolean): string {
  return dragging ? said : now
}

export function DiagnosticSummary({ sizing }: { sizing?: PlateSizing }) {
  const t = useTranslations("gridfinity.ui.diagnostics")
  const ui = useDiagnostics()
  const a = ui.analysis
  const text = useMessageText()
  const now = announcementOf(a, text)
  const [said, setSaid] = useState(now)
  // Set during render (derived state): no effect, no extra frame.
  const next = nextAnnouncement(said, now, ui.dragging)
  if (next !== said) setSaid(next)
  const errors = a ? a.diagnostics.filter((d) => d.severity === "error") : []
  const focus = (d: Diagnostic) => {
    const field = d.fields[0]
    if (!field) return
    ui.requestFocus(fieldKey(field), field.entity, {
      entities: d.entities.length ? d.entities : field.entity ? [field.entity] : [],
      label: text(diagnosticText(d)),
      severity: "error",
      diagnostic: { rule: d.rule, instance: d.instance },
    })
  }
  const messages = errors.map((d) => text(diagnosticText(d)))
  return (
    <>
      <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {said}
      </p>
      {errors.length > 0 ? (
        <IssueBar messages={messages} onFix={errors.every((d) => d.fields.length) ? (index) => focus(errors[index]) : undefined}>
          <ul className="divide-y">
            {errors.map((d, index) => {
              const field = d.fields[0]
              const shown = messages[index]
              return (
                <li key={messageId(d)} className="py-2 first:pt-0 last:pb-0">
                  {field ? (
                    <button
                      type="button"
                      className="text-left leading-snug text-destructive underline decoration-dotted underline-offset-2 hover:decoration-solid"
                      aria-controls={anchorId(fieldKey(field))}
                      title={t("goTo", { field: text(fieldLabel(field, sizing)) })}
                      onClick={() => focus(d)}
                    >
                      {shown}
                    </button>
                  ) : shown}
                  <RepairButtons d={d} />
                </li>
              )
            })}
          </ul>
        </IssueBar>
      ) : a?.pending.length ? (
        <p className="sr-only">{text(a.pending[0].reason)}</p>
      ) : null}
    </>
  )
}

export function AvailabilityNote({ field, action = true }: { field: string; action?: boolean }) {
  const t = useTranslations("gridfinity.ui.diagnostics")
  const ui = useDiagnostics()
  const text = useMessageText()
  const av = ui.analysis?.availability[field]
  if (!av || av.state === "available") return null
  const solid = av.reason.key.startsWith("gridfinity.availability.bin.solid.")
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground" id={`${anchorId(field)}-estado`}>
      <span>{text(av.reason)}</span>
      {action && av.state !== "pending" && (
        <Button
          size="xs"
          variant="outline"
          onClick={() => {
            if (!solid) return ui.leaveVase()
            ui.leaveSolid?.()
            ui.requestFocus("bin.solid")
          }}
        >
          {solid ? t("leaveSolid") : t("leaveVase")}
        </Button>
      )}
    </div>
  )
}

export function useInactive(field: string): boolean {
  const av = useDiagnostics().analysis?.availability[field]
  return !!av && av.state !== "available"
}

export function AdvancedGroup({
  id,
  title,
  icon,
  fields,
  card = false,
  defaultOpen = false,
  searchTerms,
  modified = false,
  compare,
  children,
}: {
  id?: string
  title: string
  icon?: SectionIcon
  fields: readonly string[]
  card?: boolean
  defaultOpen?: boolean
  searchTerms?: string
  /** Something inside differs from its default: marked while the group is closed. */
  modified?: boolean
  /** The part's values and their defaults, to mark the group when one of `fields` differs. */
  compare?: readonly [object, object]
  children: ReactNode
}) {
  const ui = useDiagnostics()
  const [open, setOpen] = useState(defaultOpen)
  const wanted = ui.focus && fields.includes(ui.focus.key) ? ui.focus.n : null
  // Synced during render, once per request.
  const [opened, setOpened] = useState<number | null>(null)
  if (wanted !== null && wanted !== opened) {
    setOpened(wanted)
    setOpen(true)
  }
  const flagged = !!ui.analysis?.diagnostics.some((d) => d.severity === "error" && d.fields.some((f) => fields.includes(fieldKey(f))))
  const changed = !flagged && (modified || (!!compare && fieldsChanged(compare[0], compare[1], fields)))
  const disclosure = (
    <ParameterDisclosure
      title={title}
      icon={icon}
      open={open}
      onOpenChange={setOpen}
      section={card}
      modified={changed}
      flagged={flagged}
      fields={fields}
      searchTerms={searchTerms}
    >
      {children}
    </ParameterDisclosure>
  )
  if (!card) return disclosure
  return (
    <div id={id} data-parameter-group={title} className="min-w-0 scroll-mt-3 border-t pt-3">
      {disclosure}
    </div>
  )
}

export function FieldAnchor({ field, children, className }: { field: string; children?: ReactNode; className?: string }) {
  const { id, invalid, describedBy } = useFieldAnchor(field)
  return (
    <div id={id} tabIndex={-1} aria-invalid={invalid || undefined} aria-describedby={describedBy} className={`flex flex-col gap-3 outline-none ${!children && invalid ? "sr-only" : ""} ${className ?? ""}`}>
      <FieldMessages field={field} />
      {children}
    </div>
  )
}
