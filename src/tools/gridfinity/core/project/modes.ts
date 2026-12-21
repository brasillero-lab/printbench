// Options vase mode safely ignores (label tab, scoop, divider fillet, wall and floor sizes) go dormant with their values: not changes.
import { formatMm, formatNumber } from "@/shared/format"
import { DEFAULT_WALL_CUTOUT, WALL_SIDE_LABELS, WALL_SIDES } from "@/tools/gridfinity/core/cutouts"
import { tallOf } from "@/tools/gridfinity/core/tall"
import { VASE_FIELD_LABELS, cavityContext, enabledCutouts, removableIds, vaseModeChecks, wallModeOf, type BinParams } from "@/tools/gridfinity/core/bin"
import { DEFAULT_BED_AREA } from "@/shared/bed/bedArea"
import { walls, withIds } from "@/tools/gridfinity/core/layout"
import { applyPatch, diagnosticKey, patchFields, type FieldRef, type ParamPatch } from "./diagnostics"
import { formatMessage } from "./messages"
import { analyze, vaseModeRepairs } from "./rules"

export interface ModeChange {
  field: FieldRef
  label: string
  from: string
  to: string
}

export interface VaseActivation {
  patch: ParamPatch
  changes: ModeChange[]
  /** Errors vase mode would still have after the patch; non-empty refuses activation. */
  blockers: { field?: FieldRef; text: string; vaseOnly?: boolean }[]
}

/** Controls mount only in vase mode, so a blocker there gets its verified repair joined to the patch instead of a pointer. */
export const VASE_ONLY_FIELDS: ReadonlySet<string> = new Set([
  "vaseExtrusionWidth",
  "vaseLayerHeight",
  "vaseBottomLayers",
  "vaseSlit",
  "vaseSliceWidth",
  "vaseVisibleSlitWidth",
  "vaseSlicerGapClosing",
  "vaseDividerGap",
  "vaseInserts",
  "vasePinch",
])

const onOff = (v: unknown) => (v ? "ligado" : "desligado")

export function vaseActivation(p: BinParams): VaseActivation {
  const checks = vaseModeChecks({ ...p, vaseMode: true })
  const set: Record<string, unknown> = { vaseMode: true }
  const edits: NonNullable<Extract<ParamPatch, { part: "bin" }>["edits"]>[number][] = []
  for (const c of checks) {
    for (const r of vaseModeRepairs(c, p)) {
      if (r.patch.part !== "bin") continue
      Object.assign(set, r.patch.set)
      edits.push(...(r.patch.edits ?? []))
    }
  }
  // The vase builds one wall notch: the first enabled stays, the others turn off (values kept).
  const [, ...extra] = enabledCutouts({ ...p, vaseMode: false, solid: false })
  for (const { side } of extra) edits.push({ part: "bin", kind: "wallCutout", side, patch: { enabled: false } })
  const patchOf = (): ParamPatch => ({ part: "bin", set: set as Extract<ParamPatch, { part: "bin" }>["set"], ...(edits.length ? { edits } : {}) })
  const before = new Set(analyze({ kind: "bin", params: p }, DEFAULT_BED_AREA, { repairs: false }).diagnostics.filter((d) => d.severity === "error").map(diagnosticKey))
  const fresh = (a: ReturnType<typeof analyze>) => a.diagnostics.filter((d) => d.severity === "error" && !before.has(diagnosticKey(d)))
  // A hidden vase-only field out of range: its repair joins the patch, never "vase mode off". Several rounds, since a
  // repair may uncover the next check.
  for (let round = 0; round < 4; round++) {
    const a = analyze({ kind: "bin", params: applyPatch({ kind: "bin", params: p }, patchOf()).params as BinParams }, DEFAULT_BED_AREA)
    let merged = false
    for (const d of fresh(a)) {
      const field = d.fields[0]
      if (!field || !VASE_ONLY_FIELDS.has(String(field.field))) continue
      const own = a.repairs.filter((r) => r.patch.part === "bin" && r.id !== "bin.vaseMode.off" && r.resolves.some((x) => diagnosticKey(x) === diagnosticKey(d)))
      const pick = own.find((r) => r.changed.some((f) => f.field === field.field)) ?? own[0]
      if (!pick || pick.patch.part !== "bin") continue
      Object.assign(set, pick.patch.set)
      edits.push(...(pick.patch.edits ?? []))
      merged = true
      break
    }
    if (!merged) break
  }
  const patch = patchOf()
  const after = applyPatch({ kind: "bin", params: p }, patch).params as BinParams
  const blockers = fresh(analyze({ kind: "bin", params: after }, DEFAULT_BED_AREA, { repairs: false })).map((d) => ({
    ...(d.fields[0] ? { field: d.fields[0], vaseOnly: VASE_ONLY_FIELDS.has(String(d.fields[0].field)) } : {}),
    text: formatMessage(d.message),
  }))
  return { patch, changes: describe(p, after, patchFields(patch)), blockers }
}

const floorLabels = { solid: "maciço", lite: "leve", recessed: "econômico" }

function describe(before: BinParams, after: BinParams, fields: FieldRef[]): ModeChange[] {
  const out: ModeChange[] = []
  const ids = walls(withIds(before.layout), cavityContext(before)).map((w) => w.id)
  const wallName = (id: string) => `divisória ${ids.indexOf(id) + 1}`
  const seen = new Set<string>()
  for (const f of fields) {
    if (f.part !== "bin") continue
    const key = `${String(f.field)}:${f.entity ? JSON.stringify(f.entity) : ""}`
    if (seen.has(key) || f.field === "vaseMode") continue
    seen.add(key)
    const a = before[f.field]
    const b = after[f.field]
    switch (f.field) {
      case "solid":
        if (a !== b) out.push({ field: f, label: "Sólido", from: onOff(a), to: onOff(b) })
        break
      case "floorStyle":
        if (a !== b) out.push({ field: f, label: "Piso", from: floorLabels[before.floorStyle], to: floorLabels[after.floorStyle] })
        break
      case "thumbscrew":
        if (a !== b) out.push({ field: f, label: "Thumbscrew", from: onOff(a), to: onOff(b) })
        break
      case "slidingLid":
        if (a !== b) out.push({ field: f, label: "Tampa deslizante", from: onOff(a), to: onOff(b) })
        break
      case "floorFillet":
        if (a !== b) out.push({ field: f, label: "Fundo arredondado", from: a ? formatMm(a as number) : "desligado", to: b ? formatMm(b as number) : "desligado" })
        break
      case "wallModes": {
        const id = f.entity?.kind === "wall" ? f.entity.id : ""
        const modeOf = (p: BinParams) => (removableIds(p).includes(id) ? "removable" : wallModeOf(p, id) === "tall" ? "tall" : "fixed")
        const names = { fixed: "fixa", removable: "removível", tall: "alta" } as const
        const was = modeOf(before)
        const is = modeOf(after)
        if (was !== is) out.push({ field: f, label: `Divisória ${wallName(id).split(" ")[1]}`, from: names[was], to: names[is] })
        break
      }
      case "dividerCutouts": {
        const id = f.entity?.kind === "wall" ? f.entity.id : ""
        const was = !!(before.dividerCutouts?.[id] ?? DEFAULT_WALL_CUTOUT).enabled
        const is = !!(after.dividerCutouts?.[id] ?? DEFAULT_WALL_CUTOUT).enabled
        if (was !== is) out.push({ field: f, label: `Recorte na ${wallName(id)}`, from: onOff(was), to: onOff(is) })
        break
      }
      case "wallCutouts": {
        const side = f.entity?.kind === "side" ? f.entity.id : "front"
        const was = !!before.wallCutouts?.[side]?.enabled
        const is = !!after.wallCutouts?.[side]?.enabled
        if (was !== is) out.push({ field: f, label: `Recorte da parede ${WALL_SIDE_LABELS[side]}`, from: onOff(was), to: onOff(is) })
        break
      }
      case "tall": {
        const raised = (q: BinParams) => WALL_SIDES.filter((s) => tallOf(q).sides[s]).map((s) => WALL_SIDE_LABELS[s]).join(", ") || "nenhuma"
        if (raised(before) !== raised(after)) out.push({ field: f, label: "Paredes altas", from: raised(before), to: raised(after) })
        break
      }
      case "vaseSlit":
        if (a !== b) out.push({ field: f, label: "Fenda", from: a === "visible" ? "visível" : "fina", to: b === "visible" ? "visível" : "fina" })
        break
      default: {
        if (a === b) break
        const label = VASE_FIELD_LABELS[f.field] ?? String(f.field)
        const show = (v: unknown) => (typeof v === "number" ? (f.field === "vaseBottomLayers" ? formatNumber(v) : formatMm(v, 3)) : String(v))
        out.push({ field: f, label, from: show(a), to: show(b) })
      }
    }
  }
  return out
}
