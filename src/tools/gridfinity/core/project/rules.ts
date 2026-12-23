import { formatMm, formatNumber } from "@/shared/format"
import { message, type Message } from "@/shared/message"
import {
  DEFAULT_BIN,
  VASE_FILLET_NOTE,
  VASE_MIN_OVERREACH,
  vaseGapLimit,
  binTextPending,
  vaseMinOpening,
  vaseBodyChecks,
  vaseDomainChecks,
  vaseEnumChecks,
  vaseGeometryChecks,
  vaseInsertChecks,
  vaseModeChecks,
  vaseSlicerChecks,
  vaseTextChecks,
  validBinNotes,
  vaseFloorTop,
  enabledCutouts,
  vaseBodyParams,
  type BinParams,
  type VaseCheck,
} from "@/tools/gridfinity/core/bin"
import { NO_TALL_SIDES, tallOf } from "@/tools/gridfinity/core/tall"
import { BIN_RULES, binAdvisoryDiagnostics } from "./binRules"
import { binOuterSize } from "@/tools/gridfinity/core/spec"
import type { BedArea } from "@/shared/bed/bedArea"
import {
  analyzePart,
  type Analysis,
  type AnalyzeOptions,
  type Availability,
  type Diagnostic,
  type EntityRef,
  type FieldRef,
  type ParamPatch,
  type RepairCandidate,
  type Rule,
  type RuleId,
  type RuleInput,
  type Scope,
} from "./diagnostics"
import { preflightMessage, setLabel } from "./messages"
import { partErrors, type StoredPart } from "./part"
import { preflight } from "./preflight"
import { BASE_RULES } from "./baseRules"
import { DRAWERS_RULES } from "./drawerRules"

const ALL: readonly Scope[] = ["preview", "export", "beds", "set", "coupon"]

const binParams = (i: RuleInput): BinParams => i.requested.params as BinParams
const builtBin = (i: RuleInput): BinParams => i.spec.params as BinParams
const vaseOn = (i: RuleInput) => i.requested.kind === "bin" && !!binParams(i).vaseMode

export function preflightDiagnostics(requested: StoredPart): Diagnostic[] {
  return preflight(requested).map((issue) => ({
    rule: "project.preflight",
    instance: issue.instance,
    severity: "error",
    blocks: ALL,
    fields: issue.fields.map((field) => ({ part: requested.kind, field }) as FieldRef),
    entities: [],
    message: preflightMessage(requested.kind, issue),
  }))
}

/** Every later rule requires it, so nothing plans an over-budget part. */
const preflightRule: Rule = {
  id: "project.preflight",
  kinds: ["bin", "baseplate", "lid", "drawers"],
  scopes: ALL,
  evaluate: ({ requested }) => ({ diagnostics: preflightDiagnostics(requested) }),
}

/** The message itself is the instance: a key and its values name the problem. */
function legacy(kind: StoredPart["kind"], m: Message, severity: Diagnostic["severity"] = "error"): Diagnostic {
  return { rule: `${kind}.legacy`, instance: JSON.stringify(m), severity, ...(severity === "error" ? { blocks: ALL } : {}), fields: [], entities: [], message: m }
}

const legacyRules: Rule[] = (["baseplate", "lid"] as const).map((kind) => ({
  id: `${kind}.legacy` as RuleId,
  kinds: [kind],
  scopes: ALL,
  requires: ["project.preflight"],
  evaluate: ({ spec }) => ({ diagnostics: partErrors(spec).map((t) => legacy(kind, t)) }),
}))

function vaseDiagnostic(c: VaseCheck): Diagnostic {
  const entities: EntityRef[] = [...(c.walls ?? []).map((id) => ({ kind: "wall" as const, id })), ...(c.sides ?? []).map((id) => ({ kind: "side" as const, id }))]
  return {
    rule: c.rule as RuleId,
    instance: c.instance,
    severity: "error",
    blocks: ALL,
    fields: c.fields.map((field) => ({ part: "bin", field })),
    entities,
    ...(c.measured ? { measured: c.measured.map((m) => ({ ...m, unit: "mm" as const })) } : {}),
    message: c.message,
    ...(c.details ? { details: c.details } : {}),
  }
}

const ref = (c: VaseCheck) => ({ rule: c.rule as RuleId, instance: c.instance })
type BinEdits = Extract<ParamPatch, { part: "bin" }>["edits"]
const binPatch = (set: Partial<BinParams>, edits?: BinEdits): ParamPatch => ({ part: "bin", set: set as Extract<ParamPatch, { part: "bin" }>["set"], ...(edits ? { edits } : {}) })
const vaseOff = (checks: readonly VaseCheck[]): RepairCandidate => ({ id: "bin.vaseMode.off", resolves: checks.map(ref), label: message("gridfinity.repairs.vase.off"), patch: binPatch({ vaseMode: false }), fallback: true })
const valueRepair = (c: VaseCheck, field: keyof BinParams, value: number, unit: "mm" | "" = "mm"): RepairCandidate => ({
  id: `bin.${String(field)}=${value}`,
  resolves: [ref(c)],
  label: setLabel("bin", field, unit === "mm" ? formatMm(value, 3) : formatNumber(value, 3)),
  patch: binPatch({ [field]: value }),
})

/** The convention when it fits; else half the limit rounded to display precision, if still above vaseMinOpening. */
function openingValues(p: BinParams, convention: number, limit: number, inclusive = false): number[] {
  const ok = (v: number) => v >= vaseMinOpening(p) && (p.vaseSlit !== "visible" || v > 2 * p.vaseSlicerGapClosing) && (inclusive ? v <= limit : v < limit)
  if (ok(convention)) return [convention]
  if (!Number.isFinite(limit)) return []
  const half = limit / 2
  for (const step of [100, 1000]) {
    const v = Math.floor(half * step) / step
    if (ok(v)) return [v]
  }
  return []
}

export function vaseModeRepairs(c: VaseCheck, p: BinParams): RepairCandidate[] {
  return modeCandidates(c, p)
}

function modeCandidates(c: VaseCheck, p: BinParams): RepairCandidate[] {
  const off = (what: "solid" | "recessed" | "lite" | "thumbscrew" | "slidingLid" | "floorFillet", set: Partial<BinParams>): RepairCandidate => ({
    id: `bin.${c.instance}.off`,
    resolves: [ref(c)],
    label: message(`gridfinity.repairs.bin.off.${what}`),
    patch: binPatch(set),
  })
  switch (c.instance) {
    case "solid":
      return [off("solid", { solid: false })]
    case "recessed":
      return [off("recessed", { floorStyle: "solid" })]
    case "lite":
      return [off("lite", { floorStyle: "solid" })]
    case "thumbscrew":
      return [off("thumbscrew", { thumbscrew: false })]
    case "slidingLid":
      return [off("slidingLid", { slidingLid: false })]
    case "floorFillet":
      return [off("floorFillet", { floorFillet: 0 })]
    case "tall": {
      const fixed = (c.walls ?? []).map((wallId) => ({ part: "bin" as const, kind: "wallMode" as const, wallId, mode: "fixed" as const }))
      const raised = Object.values(tallOf(p).sides).some(Boolean)
      return [{ id: "bin.tall.off", resolves: [ref(c)], label: message("gridfinity.repairs.bin.off.tall"), patch: binPatch(raised ? { tall: { ...tallOf(p), sides: NO_TALL_SIDES } } : {}, fixed.length ? fixed : undefined) }]
    }
    case "removable":
      return [{ id: "bin.removable.fixed", resolves: [ref(c)], label: message("gridfinity.repairs.bin.fixed"), patch: binPatch({}, (c.walls ?? []).map((wallId) => ({ part: "bin" as const, kind: "wallMode" as const, wallId, mode: "fixed" as const }))) }]
    case "dividerCutouts":
      return [
        {
          id: "bin.dividerCutouts.off",
          resolves: [ref(c)],
          label: message("gridfinity.repairs.bin.off.dividerCutouts"),
          patch: binPatch({}, (c.walls ?? []).map((wallId) => ({ part: "bin" as const, kind: "dividerCutout" as const, wallId, patch: { enabled: false } }))),
        },
      ]
    default:
      // Pockets: the only fix deletes them; the panel offers to edit them first.
      return []
  }
}

const vaseMode: Rule = {
  id: "bin.vase.mode",
  kinds: ["bin"],
  scopes: ALL,
  requires: ["project.preflight"],
  active: vaseOn,
  evaluate: (i) => {
    const checks = vaseModeChecks(builtBin(i))
    return { diagnostics: checks.map(vaseDiagnostic), candidates: checks.length ? [...checks.flatMap((c) => modeCandidates(c, builtBin(i))), vaseOff(checks)] : [] }
  },
}

const vaseEnums: Rule = {
  id: "bin.vase.enums",
  kinds: ["bin"],
  scopes: ALL,
  requires: ["project.preflight"],
  active: vaseOn,
  evaluate: (i) => {
    const checks = vaseEnumChecks(builtBin(i))
    return {
      diagnostics: checks.map(vaseDiagnostic),
      candidates: checks.map((c) =>
        c.instance === "vaseSlit"
          ? { id: "bin.vaseSlit=fine", resolves: [ref(c)], label: message("gridfinity.repairs.vase.slitFine"), patch: binPatch({ vaseSlit: "fine" }) }
          : { id: "bin.vaseInserts=all", resolves: [ref(c)], label: message("gridfinity.repairs.vase.allFeet"), patch: binPatch({ vaseInserts: "all" }) }
      ),
    }
  },
}

const vaseDomain: Rule = {
  id: "bin.vase.domain",
  kinds: ["bin"],
  scopes: ALL,
  requires: ["project.preflight"],
  active: vaseOn,
  evaluate: (i) => {
    const p = builtBin(i)
    const checks = vaseDomainChecks(p)
    const candidates = checks.flatMap((c) => {
      const field = c.fields[0]
      if (field === "vaseDividerGap") return openingValues(p, DEFAULT_BIN.vaseDividerGap, vaseGapLimit(p)).map((v) => valueRepair(c, field, v))
      return [valueRepair(c, field, DEFAULT_BIN[field] as number, field === "vaseBottomLayers" ? "" : "mm")]
    })
    return { diagnostics: checks.map(vaseDiagnostic), candidates }
  },
}

const vaseSlicer: Rule = {
  id: "bin.vase.slicer",
  kinds: ["bin"],
  scopes: ALL,
  requires: ["bin.vase.domain"],
  active: vaseOn,
  evaluate: (i) => {
    const p = builtBin(i)
    const checks = vaseSlicerChecks(p)
    const candidates = checks.flatMap((c): RepairCandidate[] =>
      c.instance === "slit"
        ? [{ id: "bin.vaseSlit=fine", resolves: [ref(c)], label: message("gridfinity.repairs.vase.slitFine"), patch: binPatch({ vaseSlit: "fine" }) }, valueRepair(c, "vaseVisibleSlitWidth", DEFAULT_BIN.vaseVisibleSlitWidth)]
        : openingValues(p, DEFAULT_BIN.vaseDividerGap, vaseGapLimit(p)).map((v) => valueRepair(c, "vaseDividerGap", v))
    )
    return { diagnostics: checks.map(vaseDiagnostic), candidates }
  },
}

const vaseBody: Rule = {
  id: "bin.vase.body",
  kinds: ["bin"],
  scopes: ALL,
  requires: ["bin.vase.domain"],
  active: vaseOn,
  evaluate: (i) => ({ diagnostics: vaseBodyChecks(builtBin(i)).map(vaseDiagnostic) }),
}

const vaseGeometry: Rule = {
  id: "bin.vase.geometry",
  kinds: ["bin"],
  scopes: ALL,
  requires: ["bin.vase.body"],
  active: vaseOn,
  evaluate: (i) => {
    const p = builtBin(i)
    const checks = vaseGeometryChecks(p)
    const candidates: RepairCandidate[] = []
    for (const c of checks) {
      const room = c.measured?.find((m) => m.key === "room")?.value ?? 0
      if (c.rule === "bin.vase.bar") {
        for (const v of openingValues(p, DEFAULT_BIN.vaseDividerGap, vaseGapLimit(p))) candidates.push(valueRepair(c, "vaseDividerGap", v))
      } else if (c.rule === "bin.vase.slit" && c.fields.includes("vaseVisibleSlitWidth")) {
        for (const v of openingValues(p, DEFAULT_BIN.vaseVisibleSlitWidth, room, true)) candidates.push(valueRepair(c, "vaseVisibleSlitWidth", v))
        candidates.push({ id: "bin.vaseSlit=fine", resolves: [ref(c)], label: message("gridfinity.repairs.vase.slitFine"), patch: binPatch({ vaseSlit: "fine" }) })
      } else if (c.rule === "bin.vase.slit" && c.fields.includes("vaseSliceWidth")) {
        for (const v of openingValues(p, DEFAULT_BIN.vaseSliceWidth, room, true)) candidates.push(valueRepair(c, "vaseSliceWidth", v))
      } else if (c.rule === "bin.vase.slit" && c.fields.includes("vaseExtrusionWidth")) {
        // Thinner walls so the cut fits before its obstacle: a divider (2e ≤ limit − 2 × min) or the opposite wall (4e ≤ D − 2 × min).
        const limit = c.measured?.find((m) => m.key === "limit")?.value ?? 0
        const across = binOuterSize(c.sides?.[0] === "left" || c.sides?.[0] === "right" ? p.cellsX : p.cellsY)
        const es = [(limit - 2 * VASE_MIN_OVERREACH) / 2, (across - 2 * VASE_MIN_OVERREACH) / 4].map((e) => Math.floor(e * 100 - 1e-6) / 100)
        for (const e of new Set(es)) if (e > 0 && e < p.vaseExtrusionWidth) candidates.push(valueRepair(c, "vaseExtrusionWidth", e))
      } else if (c.rule === "bin.vase.cutouts" && c.instance === "count") {
        const [keep, ...rest] = enabledCutouts(vaseBodyParams(p)).map((x) => x.side)
        candidates.push({
          id: `bin.wallCutouts.keep:${keep}`,
          resolves: [ref(c)],
          label: message("gridfinity.repairs.vase.keepCutout", { side: keep }),
          patch: binPatch({}, rest.map((side) => ({ part: "bin" as const, kind: "wallCutout" as const, side, patch: { enabled: false } }))),
        })
      }
    }
    if (checks.length) candidates.push(vaseOff(checks))
    return { diagnostics: checks.map(vaseDiagnostic), candidates }
  },
}

const vaseInserts: Rule = {
  id: "bin.vase.inserts",
  kinds: ["bin"],
  scopes: ALL,
  requires: ["bin.vase.body"],
  active: vaseOn,
  evaluate: (i) => ({ diagnostics: vaseInsertChecks(builtBin(i)).map(vaseDiagnostic) }),
}

/** While the font loads the part is not certified for export; preview may start (its build waits in the worker). */
const fontRule: Rule = {
  id: "bin.font",
  kinds: ["bin"],
  scopes: ["export", "beds", "set"],
  requires: ["project.preflight"],
  active: (i) => binTextPending(builtBin(i)),
  evaluate: () => ({ pending: message("gridfinity.pending.font") }),
}

const vaseText: Rule = {
  id: "bin.vase.text",
  kinds: ["bin"],
  scopes: ALL,
  requires: ["bin.font", "bin.vase.mode", "bin.vase.enums", "bin.vase.domain", "bin.vase.slicer", "bin.vase.body", "bin.vase.geometry", "bin.vase.inserts"],
  active: vaseOn,
  evaluate: (i) => ({ diagnostics: vaseTextChecks(builtBin(i)).map(vaseDiagnostic) }),
}

/** In vase mode the fillet note is the fillet control's dormant state instead. */
const binNotesRule: Rule = {
  id: "bin.notes",
  kinds: ["bin"],
  // Certifies nothing, so waiting on the font blocks no scope.
  scopes: [],
  requires: ["bin.checks", "bin.vase.text"],
  evaluate: (i) => {
    const p = builtBin(i)
    if (!p.vaseMode) return { diagnostics: binAdvisoryDiagnostics(binParams(i)) }
    const notes = validBinNotes(p).filter((n) => !(p.vaseMode && n.key === VASE_FILLET_NOTE.key))
    return { diagnostics: notes.map((t) => ({ ...legacy("bin", t, "info"), rule: "bin.notes" as RuleId })) }
  },
}

/** Dormant: kept, not built, back when vase mode is off. Unavailable: vase mode can't build it (active ones are errors). */
const vaseAvailability: Rule = {
  id: "bin.availability",
  kinds: ["bin"],
  scopes: [],
  requires: ["project.preflight"],
  active: vaseOn,
  evaluate: (i) => {
    const p = binParams(i)
    const e = p.vaseExtrusionWidth
    const dormant = (reason: Message): Availability => ({ state: "dormant", reason })
    const unavailable = (why: "solid" | "floor" | "slidingLid" | "thumbscrew" | "bottom", repair?: string): Availability => ({
      state: "unavailable",
      reason: message(`gridfinity.availability.bin.vaseUnavailable.${why}`),
      ...(repair ? { repairs: [repair] } : {}),
    })
    const walls = Number.isFinite(e) ? message("gridfinity.availability.bin.vase.walls", { extrusion: formatNumber(e), wall: formatMm(2 * e) }) : message("gridfinity.availability.bin.vase.wallsLines")
    const floor = Number.isFinite(vaseFloorTop(p))
      ? message("gridfinity.availability.bin.vase.floor", { layers: String(p.vaseBottomLayers), height: formatMm(p.vaseLayerHeight * p.vaseBottomLayers) })
      : message("gridfinity.availability.bin.vase.floorSlicer")
    const out: Record<string, Availability> = {
      "bin.tabStyle": dormant(message("gridfinity.availability.bin.vase.tab")),
      "bin.scoopStyle": dormant(message("gridfinity.availability.bin.vase.scoop")),
      "bin.dividerFilletMode": dormant(message("gridfinity.availability.bin.vase.fillet")),
      "bin.wallThickness": dormant(walls),
      "bin.floorTop": dormant(floor),
      "bin.dividerThickness": dormant(walls),
      "bin.solid": unavailable("solid", p.solid ? "bin.solid.off" : undefined),
      "bin.floorStyle": unavailable("floor", p.floorStyle === "recessed" ? "bin.recessed.off" : p.floorStyle === "lite" ? "bin.lite.off" : undefined),
      "bin.slidingLid": unavailable("slidingLid", p.slidingLid ? "bin.slidingLid.off" : undefined),
      "bin.thumbscrew": unavailable("thumbscrew", p.thumbscrew ? "bin.thumbscrew.off" : undefined),
      "bin.pocketFills": unavailable("bottom"),
      "bin.floorFillet": unavailable("bottom", p.floorFillet ? "bin.floorFillet.off" : undefined),
    }
    return { availability: out }
  },
}

export const RULES: readonly Rule[] = [
  preflightRule,
  ...legacyRules.filter((r) => r.id !== "baseplate.legacy" && r.id !== "lid.legacy"),
  ...BIN_RULES,
  fontRule,
  vaseMode,
  vaseEnums,
  vaseDomain,
  vaseSlicer,
  vaseBody,
  vaseGeometry,
  vaseInserts,
  vaseText,
  binNotesRule,
  vaseAvailability,
  ...DRAWERS_RULES,
  ...BASE_RULES,
]

export function analyze(part: StoredPart, bedArea: BedArea, options: AnalyzeOptions = {}, resources: RuleInput["resources"] = {}): Analysis {
  return analyzePart(RULES, part, bedArea, resources, options)
}

/** The error sentences (each message, then its details), the same and in the same order as `partErrors`. */
export function errorTexts(a: Analysis): Message[] {
  return a.diagnostics.filter((d) => d.severity === "error").flatMap((d) => [d.message, ...(d.details ?? [])])
}

export function noteTexts(a: Analysis): Message[] {
  return a.diagnostics.filter((d) => d.severity === "info").flatMap((d) => [d.message, ...(d.details ?? [])])
}
