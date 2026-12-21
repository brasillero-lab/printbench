import { revealParameter } from "@/shared/ui/studio/reveal"
import { createContext, useContext, useEffect, useId } from "react"

import { diagnosticKey, fieldKey, type Analysis, type Diagnostic, type DiagnosticRef, type EntityRef, type Repair } from "@/tools/gridfinity/core/project/diagnostics"

export interface FocusOptions {
  entities?: readonly EntityRef[]
  label?: string
  severity?: "error" | "warning"
  diagnostic?: DiagnosticRef
  highlight?: boolean
}

export interface FocusRequest {
  key: string
  n: number
  entity?: EntityRef
  entities?: readonly EntityRef[]
  label?: string
  severity?: "error" | "warning"
  diagnostic?: DiagnosticRef
}

export interface DiagnosticsUI {
  analysis: Analysis | null
  focus: FocusRequest | null
  requestFocus: (key: string, entity?: EntityRef, opts?: FocusOptions) => void
  /** True once per request: the first anchor that handles it claims it. */
  claim: (n: number) => boolean
  applyRepair: (repair: Repair) => void
  leaveVase: () => void
  leaveSolid?: () => void
  dragging: boolean
}

export const DiagnosticsContext = createContext<DiagnosticsUI>({
  analysis: null,
  focus: null,
  requestFocus: () => {},
  claim: () => false,
  applyRepair: () => {},
  leaveVase: () => {},
  leaveSolid: () => {},
  dragging: false,
})

export const useDiagnostics = () => useContext(DiagnosticsContext)

export const anchorId = (key: string) => `campo-${key.replace(/[^a-zA-Z0-9]/g, "-")}`

export const messageId = (d: Diagnostic) => `diag-${diagnosticKey(d).replace(/[^a-zA-Z0-9]/g, "-")}`

export function fieldDiagnostics(a: Analysis | null, key: string): Diagnostic[] {
  return a ? a.diagnostics.filter((d) => d.severity !== "info" && d.fields.some((f) => fieldKey(f) === key)) : []
}

export function primaryDiagnostics(a: Analysis | null, key: string): Diagnostic[] {
  return a ? a.diagnostics.filter((d) => d.severity !== "info" && d.fields.length > 0 && fieldKey(d.fields[0]) === key) : []
}

export function useFieldAnchor(key: string | undefined): { id: string; invalid: boolean; describedBy: string | undefined } {
  const ui = useDiagnostics()
  const fallback = useId()
  const id = key ? anchorId(key) : fallback
  const ds = key ? fieldDiagnostics(ui.analysis, key) : []
  const n = key && ui.focus?.key === key ? ui.focus.n : null
  const { claim } = ui
  useEffect(() => {
    if (n === null || !claim(n)) return
    const el = document.getElementById(id)
    const target = el && !el.matches("input,button,select,textarea") ? (el.querySelector<HTMLElement>("[data-state=on]") ?? el.querySelector<HTMLElement>("button,input") ?? el) : el
    revealParameter(target)
    target?.scrollIntoView({ block: "center" })
    target?.focus()
  }, [n, id, claim])
  return { id, invalid: ds.some((d) => d.severity === "error"), describedBy: ds.length ? ds.map(messageId).join(" ") : undefined }
}
