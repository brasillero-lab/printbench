import type { BaseplateBuild, BaseplateParams } from "@/tools/gridfinity/core/baseplate"
import type { LidParams } from "@/tools/gridfinity/core/lid"
import { cellOf } from "@/tools/gridfinity/core/outline"
import { formatMm, formatNumber } from "@/shared/format"
import { message, type MessageKey } from "@/shared/message"
import type { Diagnostic, EntityRef, FieldRef, Message, ParamPatch, RepairCandidate, RuleInput, Scope } from "./diagnostics"
import { setLabel } from "./messages"

export const ALL: readonly Scope[] = ["preview", "export", "beds", "set", "coupon"]

export const plateOf = (i: RuleInput): BaseplateBuild => i.spec.params as BaseplateBuild
export const lidOf = (i: RuleInput): LidParams => i.spec.params as LidParams
export const isPlate = (i: RuleInput) => i.requested.kind === "baseplate"

export type PlateField = keyof BaseplateParams
export type LidField = keyof LidParams
export const plateFields = (...fields: PlateField[]): FieldRef[] => fields.map((field) => ({ part: "baseplate", field }))
export const lidFields = (...fields: LidField[]): FieldRef[] => fields.map((field) => ({ part: "lid", field }))
export const cellEntities = (p: Pick<BaseplateParams, "cellsX">, cells: readonly number[]): EntityRef[] =>
  cells.map((i) => {
    const [x, y] = cellOf(p, i)
    return { kind: "cell", x, y }
  })

type PlateSet = Extract<ParamPatch, { part: "baseplate" }>["set"]
type LidSet = Extract<ParamPatch, { part: "lid" }>["set"]
export const platePatch = (set: Partial<BaseplateParams>): ParamPatch => ({ part: "baseplate", set: set as PlateSet })
export const lidPatch = (set: Partial<LidParams>): ParamPatch => ({ part: "lid", set: set as LidSet })

const resolves = (d: Diagnostic) => [{ rule: d.rule, instance: d.instance }]

/** A repair value as the label shows it. */
export const shownValue = (v: number, unit: "mm" | "") => (unit === "mm" ? formatMm(v, 3) : formatNumber(v, 3))

// The option choices a repair can offer, one label each ("Usar tipo de furo do ímã: redondo").
const CHOICES = [
  "lid.footStyle.solid",
  "baseplate.magnetStyle.round",
  "baseplate.mountCells.none",
  "baseplate.mountCells.corners",
  "baseplate.mountPadding.true",
  "baseplate.alignX.center",
  "baseplate.alignY.center",
  "baseplate.style.frame",
  "baseplate.sizing.undefined",
  "lid.top.receiver",
] as const

function choiceLabel(part: "baseplate" | "lid", field: string, value: string | boolean | undefined): Message {
  const id = `${part}.${field}.${String(value)}`
  if ((CHOICES as readonly string[]).includes(id)) return message(`gridfinity.repairs.choice.${id}` as MessageKey)
  return message("gridfinity.repairs.choiceRaw", { field: field.toLowerCase(), value: String(value) })
}

function valueLabel(part: "baseplate" | "lid", field: string, value: number | string | boolean, unit: "mm" | ""): Message {
  return typeof value === "number" ? setLabel(part, field, shownValue(value, unit)) : choiceLabel(part, field, value)
}

export function plateValue(d: Diagnostic, field: PlateField, value: number | string | boolean, unit: "mm" | "" = "mm"): RepairCandidate {
  return {
    id: `baseplate.${String(field)}=${String(value)}`,
    resolves: resolves(d),
    label: valueLabel("baseplate", field, value, unit),
    patch: platePatch({ [field]: value }),
  }
}

export function lidValue(d: Diagnostic, field: LidField, value: number | string | boolean, unit: "mm" | "" = "mm"): RepairCandidate {
  return {
    id: `lid.${String(field)}=${String(value)}`,
    resolves: resolves(d),
    label: valueLabel("lid", field, value, unit),
    patch: lidPatch({ [field]: value }),
  }
}

export function labelled(d: Diagnostic, id: string, label: Message, patch: ParamPatch, fallback = false): RepairCandidate {
  return { id, resolves: resolves(d), label, patch, ...(fallback ? { fallback } : {}) }
}

/** "Desligar <option>" for the options a repair turns off. */
export type PlateOption = "magnetChamfer" | "thumbscrew" | "lightweight" | "mount" | "mountPadding"
export const offLabel = (option: PlateOption): Message => message(`gridfinity.repairs.baseplate.off.${option}`)

export const plateOff = (d: Diagnostic, field: PlateField, option: PlateOption, set: Partial<BaseplateParams>): RepairCandidate => ({
  ...labelled(d, `baseplate.${String(field)}.off`, offLabel(option), platePatch(set)),
  option: true,
})

/** Nearest step (0.05 mm default) from the current value toward `dir` where `ok` holds, within (lo, hi); `ok` must be monotonic along the move. */
export function solveStep<P extends object>(p: P, field: keyof P, dir: "down" | "up", ok: (q: P) => boolean, lo: number, hi: number, step = 0.05): number | null {
  const at = (v: number) => ok({ ...p, [field]: v })
  const now = p[field] as unknown as number
  if (!Number.isFinite(now)) return null
  const k = 1 / step
  if (dir === "down") {
    let a = lo
    let b = now
    if (!at(lo + 1e-9)) return null
    for (let i = 0; i < 50; i++) {
      const m = (a + b) / 2
      if (at(m)) a = m
      else b = m
    }
    for (let v = Math.floor(a * k + 1e-9) / k; v > lo + 1e-9; v = +(v - step).toFixed(6)) if (v < now && at(v)) return v
    return null
  }
  let a = now
  let b = hi
  if (!at(hi)) return null
  for (let i = 0; i < 50; i++) {
    const m = (a + b) / 2
    if (at(m)) b = m
    else a = m
  }
  for (let v = Math.ceil(b * k - 1e-9) / k; v <= hi + 1e-9; v = +(v + step).toFixed(6)) if (v > now && at(v)) return v
  return null
}

export type Move<P> = [keyof P, "down" | "up", number, number]

export function moves<P extends object>(d: Diagnostic, p: P, part: "baseplate" | "lid", clean: (q: P) => boolean, fixes: (q: P) => boolean, list: readonly Move<P>[]): RepairCandidate[] {
  const out: RepairCandidate[] = []
  for (const [field, dir, lo, hi] of list) {
    const v = solveStep(p, field, dir, clean, lo, hi) ?? (d.severity === "error" ? solveStep(p, field, dir, fixes, lo, hi) : null)
    if (v === null) continue
    out.push(part === "baseplate" ? plateValue(d, field as PlateField, v) : lidValue(d, field as LidField, v))
  }
  return out
}

export function kept(rule: Diagnostic["rule"], instance: string, m: Message, fields: readonly FieldRef[], entities: readonly EntityRef[] = []): Diagnostic {
  return { rule, instance, severity: "error", blocks: ALL, fields, entities, message: m }
}
