// Inactive rules say nothing; a rule whose requirement has errors is suspended; a rule that throws yields one internal
// diagnostic and blocks certification. Repairs are verified on a copy: kept only when their targets go and no error is added.
import type { BaseplateParams } from "@/tools/gridfinity/core/baseplate"
import { pruneCompartmentOverrides, withDividerCutout, withHeightUnits, setWallMode, type BinParams } from "@/tools/gridfinity/core/bin"
import type { WallCutout, WallSide } from "@/tools/gridfinity/core/cutouts"
import type { LidParams } from "@/tools/gridfinity/core/lid"
import type { DrawersParams } from "@/tools/gridfinity/core/drawers"
import type { PocketFill, PocketItem } from "@/tools/gridfinity/core/pockets"
import type { ScoopStyle } from "@/tools/gridfinity/core/scoops"
import type { TabStyle } from "@/tools/gridfinity/core/tabs"
import type { BedArea } from "@/shared/bed/bedArea"
import { message, type Message } from "@/shared/message"
import { buildSpec, type PartKind, type PartSpec, type StoredPart } from "./part"

export type { Message }

export type Revision = number
export type Scope = "preview" | "export" | "beds" | "set" | "coupon"
export type Severity = "error" | "warning" | "info"
export type RuleId = `${PartKind | "project" | "worker"}.${string}`
export type EntityRef =
  | { kind: "wall" | "compartment" | "pocket" | "piece" | "seam" | "entry"; id: string }
  | { kind: "side"; id: WallSide }
  | { kind: "cell"; x: number; y: number }

export type ParamsByKind = { bin: BinParams; baseplate: BaseplateParams; lid: LidParams; drawers: DrawersParams }
export type FieldRef =
  | {
      [K in PartKind]: { part: K; field: keyof ParamsByKind[K]; entity?: EntityRef }
    }[PartKind]
  | { part: "project"; field: "bedWidth" | "bedDepth" | "exportFormat" | "set"; entity?: EntityRef }

export type Measurement = { key: string; value: number; unit: "mm" | "mm²" | "mm³" | "graus" | "unidade" }
export type DiagnosticRef = { rule: RuleId; instance: string }
export type Diagnostic = DiagnosticRef & {
  severity: Severity
  blocks?: readonly Scope[]
  fields: readonly FieldRef[]
  entities: readonly EntityRef[]
  measured?: readonly Measurement[]
  message: Message
  /** Fragments shown after `message`, joined by a space: a seam failure lists its reasons. */
  details?: readonly Message[]
  repairs?: readonly string[]
}

export type ScalarPatch<K extends PartKind> = Partial<{
  [F in keyof ParamsByKind[K] as ParamsByKind[K][F] extends string | number | boolean ? F : never]: ParamsByKind[K][F]
}>
export type EntityEdit =
  | { part: "bin"; kind: "wallMode"; wallId: string; mode: "fixed" | "removable" | "tall" }
  | { part: "bin"; kind: "wallCutout"; side: WallSide; patch: Partial<WallCutout> }
  | { part: "bin"; kind: "dividerCutout"; wallId: string; patch: Partial<WallCutout> }
  | { part: "bin"; kind: "pocket"; pocketId: string; patch: Partial<Pick<PocketItem, "x" | "y" | "depth">> }
  | { part: "bin"; kind: "compartment"; compartmentId: string; tab?: TabStyle; scoop?: ScoopStyle }
  | { part: "bin"; kind: "pocketFill"; compartmentId: string; patch: Partial<Pick<PocketFill, "depth" | "countX" | "countY">> }
  | { part: "baseplate"; kind: "cuts"; cutsX: readonly number[]; cutsY: readonly number[] }
  | { part: "baseplate"; kind: "offCells"; offCells: readonly (readonly [number, number])[] }
export type ParamPatch = {
  [K in PartKind]: {
    part: K
    set: ScalarPatch<K>
    edits?: readonly Extract<EntityEdit, { part: K }>[]
  }
}[PartKind]
export type Repair = {
  id: string
  revision: Revision
  resolves: readonly DiagnosticRef[]
  label: Message
  changed: readonly FieldRef[]
  patch: ParamPatch
}
export type Availability =
  | { state: "available" }
  | { state: "dormant" | "unavailable"; reason: Message; repairs?: readonly string[] }
  | { state: "pending"; reason: Message }
export type Waiting = { rule: RuleId; scopes: readonly Scope[]; reason: Message }
export type Analysis = {
  revision: Revision
  readiness: "ready" | "pending" | "failed"
  diagnostics: readonly Diagnostic[]
  availability: Readonly<Record<string, Availability>>
  repairs: readonly Repair[]
  pending: readonly Waiting[]
}

export interface RuleInput {
  requested: StoredPart
  spec: PartSpec
  bedArea: BedArea
  resources: { fontsLoaded?: boolean }
}

export interface RepairCandidate {
  id: string
  resolves: readonly DiagnosticRef[]
  label: Message
  patch: ParamPatch
  /** A change of what the part is: ranks after every value repair whatever its size. */
  fallback?: boolean
  /** Switches an option rather than a value: ranks after value repairs, before mode switches. */
  option?: boolean
}

export interface RuleOutput {
  diagnostics?: readonly Diagnostic[]
  availability?: Readonly<Record<string, Availability>>
  /** A function runs only when the analysis verifies repairs, so a costly search runs once per revision at most. */
  candidates?: readonly RepairCandidate[] | (() => readonly RepairCandidate[])
  /** A resource is still loading: silence is not a pass. */
  pending?: Message
}

export interface Rule {
  id: RuleId
  kinds: readonly PartKind[]
  scopes: readonly Scope[]
  requires?: readonly RuleId[]
  active?: (input: RuleInput) => boolean
  evaluate: (input: RuleInput) => RuleOutput
}

type RuleState = "ok" | "errors" | "threw" | "suspended" | "unknown" | "inactive" | "pending"

export interface AnalyzeOptions {
  revision?: Revision
  /** Repairs that keep it rank first. */
  lastEdited?: string
  repairs?: boolean
}

function internal(rule: Rule, error: unknown): Diagnostic {
  return {
    rule: "project.internal",
    instance: rule.id,
    severity: "error",
    blocks: rule.scopes,
    fields: [],
    entities: [],
    message: message("gridfinity.project.internal", { rule: rule.id, cause: error instanceof Error ? error.message : String(error) }),
  }
}

function evaluate(
  rules: readonly Rule[],
  input: RuleInput
): {
  diagnostics: Diagnostic[]
  availability: Record<string, Availability>
  candidates: (readonly RepairCandidate[] | (() => readonly RepairCandidate[]))[]
  readiness: Analysis["readiness"]
  pending: Waiting[]
} {
  const state = new Map<RuleId, RuleState>()
  const reasons = new Map<RuleId, { reason: Message; scopes: readonly Scope[] }>()
  const pending: Waiting[] = []
  const diagnostics: Diagnostic[] = []
  const availability: Record<string, Availability> = {}
  const candidates: (readonly RepairCandidate[] | (() => readonly RepairCandidate[]))[] = []
  let readiness: Analysis["readiness"] = "ready"
  const kind = input.requested.kind
  for (const rule of rules) {
    if (!rule.kinds.includes(kind)) continue
    const needs = (rule.requires ?? []).map((id) => state.get(id) ?? "inactive")
    if (needs.some((s) => s === "threw" || s === "unknown")) {
      state.set(rule.id, "unknown")
      continue
    }
    if (needs.some((s) => s === "errors" || s === "suspended")) {
      state.set(rule.id, "suspended")
      continue
    }
    try {
      if (rule.active && !rule.active(input)) {
        state.set(rule.id, "inactive")
        continue
      }
      const waitingOn = (rule.requires ?? []).filter((id) => state.get(id) === "pending")
      if (waitingOn.length) {
        const from = waitingOn.map((id) => reasons.get(id)!)
        const scopes = rule.scopes
        state.set(rule.id, "pending")
        reasons.set(rule.id, { reason: from[0].reason, scopes })
        pending.push({ rule: rule.id, scopes, reason: from[0].reason })
        continue
      }
      const out = rule.evaluate(input)
      const errors = (out.diagnostics ?? []).some((d) => d.severity === "error")
      diagnostics.push(...(out.diagnostics ?? []))
      Object.assign(availability, out.availability ?? {})
      if (out.candidates) candidates.push(out.candidates)
      if (out.pending && !errors) {
        state.set(rule.id, "pending")
        reasons.set(rule.id, { reason: out.pending, scopes: rule.scopes })
        pending.push({ rule: rule.id, scopes: rule.scopes, reason: out.pending })
        continue
      }
      state.set(rule.id, errors ? "errors" : "ok")
    } catch (e) {
      diagnostics.push(internal(rule, e))
      state.set(rule.id, "threw")
    }
  }
  if (pending.length) readiness = "pending"
  if ([...state.values()].some((s) => s === "threw" || s === "unknown")) readiness = "failed"
  return { diagnostics, availability, candidates, readiness, pending }
}

const refKey = (r: DiagnosticRef) => `${r.rule}#${r.instance}`

export function patchFields(patch: ParamPatch): FieldRef[] {
  const out: FieldRef[] = Object.keys(patch.set).map((field) => ({ part: patch.part, field }) as FieldRef)
  for (const e of patch.edits ?? []) {
    if (e.kind === "wallMode") out.push({ part: "bin", field: "wallModes", entity: { kind: "wall", id: e.wallId } })
    else if (e.kind === "wallCutout") out.push({ part: "bin", field: "wallCutouts", entity: { kind: "side", id: e.side } })
    else if (e.kind === "dividerCutout") out.push({ part: "bin", field: "dividerCutouts", entity: { kind: "wall", id: e.wallId } })
    else if (e.kind === "pocket") out.push({ part: "bin", field: "pocketItems", entity: { kind: "pocket", id: e.pocketId } })
    else if (e.kind === "compartment") {
      if (e.tab !== undefined) out.push({ part: "bin", field: "tabOverrides", entity: { kind: "compartment", id: e.compartmentId } })
      if (e.scoop !== undefined) out.push({ part: "bin", field: "scoopOverrides", entity: { kind: "compartment", id: e.compartmentId } })
    } else if (e.kind === "pocketFill") out.push({ part: "bin", field: "pocketFills", entity: { kind: "pocket", id: `fill:${e.compartmentId}` } })
    else if (e.kind === "offCells") out.push({ part: "baseplate", field: "offCells" })
    else out.push({ part: "baseplate", field: "cutsX" }, { part: "baseplate", field: "cutsY" })
  }
  return out
}

/** Heights in units go through withHeightUnits, so the mm a mm mode remembers becomes 7·N too. */
export function applyPatch(part: StoredPart, patch: ParamPatch): StoredPart {
  if (part.kind !== patch.part) throw new Error(`A ${patch.part} repair cannot apply to a ${part.kind}.`)
  if (part.kind === "bin" && patch.part === "bin") {
    let p: BinParams = { ...part.params, ...patch.set }
    if (patch.set.heightUnits !== undefined && patch.set.heightMm === undefined) p = withHeightUnits(p, patch.set.heightUnits)
    for (const e of patch.edits ?? []) {
      if (e.kind === "wallMode") p = setWallMode(p, e.wallId, e.mode)
      else if (e.kind === "dividerCutout") p = withDividerCutout(p, e.wallId, e.patch)
      else if (e.kind === "wallCutout") p = { ...p, wallCutouts: { ...p.wallCutouts, [e.side]: { ...p.wallCutouts[e.side], ...e.patch } } }
      else if (e.kind === "pocket") p = { ...p, pocketItems: p.pocketItems.map((it) => (it.id === e.pocketId ? { ...it, ...e.patch } : it)) }
      else if (e.kind === "compartment") {
        if (e.tab !== undefined) p = { ...p, tabOverrides: { ...p.tabOverrides, [e.compartmentId]: e.tab } }
        if (e.scoop !== undefined) p = { ...p, scoopOverrides: { ...p.scoopOverrides, [e.compartmentId]: e.scoop } }
      } else if (e.kind === "pocketFill" && p.pocketFills[e.compartmentId]) {
        p = { ...p, pocketFills: { ...p.pocketFills, [e.compartmentId]: { ...p.pocketFills[e.compartmentId], ...e.patch } } }
      }
    }
    return { kind: "bin", params: pruneCompartmentOverrides(p) }
  }
  if (part.kind === "baseplate" && patch.part === "baseplate") {
    let p: BaseplateParams = { ...part.params, ...patch.set }
    for (const e of patch.edits ?? []) p = e.kind === "offCells" ? { ...p, offCells: e.offCells.map(([x, y]) => [x, y] as [number, number]) } : { ...p, cutsX: [...e.cutsX], cutsY: [...e.cutsY] }
    return { kind: "baseplate", params: p }
  }
  if (part.kind === "lid" && patch.part === "lid") return { kind: "lid", params: { ...part.params, ...patch.set } }
  if (part.kind === "drawers" && patch.part === "drawers") return { kind: "drawers", params: { ...part.params, ...patch.set } }
  throw new Error("The repair does not match the part.")
}

function magnitude(part: StoredPart, patch: ParamPatch): number {
  let total = 0
  const before = part.params as unknown as Record<string, unknown>
  for (const [k, v] of Object.entries(patch.set)) {
    const was = before[k]
    if (typeof v === "number" && typeof was === "number" && Number.isFinite(was)) total += Math.abs(v - was)
  }
  return total
}

export function analyzePart(rules: readonly Rule[], requested: StoredPart, bedArea: BedArea, resources: RuleInput["resources"] = {}, options: AnalyzeOptions = {}): Analysis {
  const input: RuleInput = { requested, spec: buildSpec(requested, bedArea), bedArea, resources }
  const pass = evaluate(rules, input)
  const revision = options.revision ?? 0
  const repairs: Repair[] = []
  const proposed =
    options.repairs === false
      ? []
      : pass.candidates.flatMap((c) => {
          if (typeof c !== "function") return c
          try {
            return c()
          } catch {
            return []
          }
        })
  if (proposed.length) {
    const before = new Set(pass.diagnostics.filter((d) => d.severity === "error").map(refKey))
    // Two rules may propose the same patch: one candidate resolves both.
    const merged = new Map<string, RepairCandidate>()
    for (const c of proposed) {
      const seen = merged.get(c.id)
      merged.set(c.id, seen ? { ...seen, resolves: [...seen.resolves, ...c.resolves.filter((r) => !seen.resolves.some((x) => refKey(x) === refKey(r)))] } : c)
    }
    const ranked: { repair: Repair; fields: number; size: number; keepsLast: boolean; fallback: boolean; option: boolean; order: number }[] = []
    ;[...merged.values()].forEach((c, order) => {
      let after: ReturnType<typeof evaluate>
      try {
        const next = applyPatch(requested, c.patch)
        after = evaluate(rules, { requested: next, spec: buildSpec(next, bedArea), bedArea, resources })
      } catch {
        return
      }
      if (after.readiness === "failed") return
      const errs = after.diagnostics.filter((d) => d.severity === "error").map(refKey)
      // A warning's repair must clear the warning too.
      const left = new Set(after.diagnostics.map(refKey))
      if (c.resolves.some((r) => left.has(refKey(r)))) return
      if (errs.some((k) => !before.has(k))) return
      const changed = patchFields(c.patch)
      const keepsLast = !options.lastEdited || !changed.some((f) => fieldKey(f) === options.lastEdited || editKey(f) === options.lastEdited)
      ranked.push({ repair: { id: c.id, revision, resolves: c.resolves, label: c.label, changed, patch: c.patch }, fields: changed.length, size: magnitude(requested, c.patch), keepsLast, fallback: !!c.fallback, option: !!c.option, order })
    })
    // Mode switches last; then keeping the latest edit; values before options; fewest fields; smallest change.
    ranked.sort(
      (a, b) =>
        Number(a.fallback) - Number(b.fallback) || Number(b.keepsLast) - Number(a.keepsLast) || Number(a.option) - Number(b.option) || a.fields - b.fields || a.size - b.size || a.order - b.order
    )
    repairs.push(...ranked.map((r) => r.repair))
  }
  const diagnostics = pass.diagnostics.map((d) => {
    const ids = repairs.filter((r) => r.resolves.some((x) => refKey(x) === refKey(d))).map((r) => r.id)
    return ids.length ? { ...d, repairs: ids } : d
  })
  return { revision, readiness: pass.readiness, diagnostics, availability: pass.availability, repairs, pending: pass.pending }
}

export function analysisErrors(a: Analysis): Diagnostic[] {
  return a.diagnostics.filter((d) => d.severity === "error")
}

export function certified(a: Analysis, scope: Scope = "export"): boolean {
  if (a.readiness === "failed") return false
  if (a.pending.some((w) => w.scopes.includes(scope))) return false
  // A warning blocks only the scopes it names (an oversized part blocks "Um 3MF por mesa", not a plain file).
  return !a.diagnostics.some((d) => (d.severity === "error" ? !d.blocks || d.blocks.includes(scope) : !!d.blocks?.includes(scope)))
}

export function editKey(f: FieldRef): string {
  const e = f.entity
  return e ? `${fieldKey(f)}@${e.kind}:${"id" in e ? e.id : `${e.x},${e.y}`}` : fieldKey(f)
}

export function fieldKey(f: FieldRef): string {
  return `${f.part}.${String(f.field)}`
}

export function diagnosticKey(d: DiagnosticRef): string {
  return refKey(d)
}
