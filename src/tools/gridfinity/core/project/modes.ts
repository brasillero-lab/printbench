// Options vase mode safely ignores (label tab, scoop, divider fillet, wall and floor sizes) go dormant with their values: not changes.
import { formatMm, formatNumber } from "@/shared/format"
import { message, type Message, type MessageKey } from "@/shared/message"
import { DEFAULT_WALL_CUTOUT, WALL_SIDES } from "@/tools/gridfinity/core/cutouts"
import { tallOf } from "@/tools/gridfinity/core/tall"
import { BIN_LABELS, VASE_FIELD_LABELS, cavityContext, enabledCutouts, removableIds, vaseModeChecks, wallModeOf, type BinParams } from "@/tools/gridfinity/core/bin"
import { DEFAULT_BED_AREA } from "@/shared/bed/bedArea"
import { walls, withIds } from "@/tools/gridfinity/core/layout"
import { applyPatch, diagnosticKey, patchFields, type FieldRef, type ParamPatch } from "./diagnostics"
import { analyze, vaseModeRepairs } from "./rules"

export interface ModeChange {
  field: FieldRef
  label: Message
  from: Message
  to: Message
}

export interface VaseActivation {
  patch: ParamPatch
  changes: ModeChange[]
  /** Errors vase mode would still have after the patch; non-empty refuses activation. */
  blockers: { field?: FieldRef; message: Message; vaseOnly?: boolean }[]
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

const onOff = (v: unknown) => message(v ? "gridfinity.options.state.on" : "gridfinity.options.state.off")
const value = (shown: string) => message("gridfinity.options.value", { value: shown })
const binLabel = (field: keyof BinParams) => message(BIN_LABELS[field]!)
const change = (key: string, values?: Record<string, string>) => message(`gridfinity.rules.bin.modeChange.${key}` as MessageKey, values)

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
    message: d.message,
  }))
  return { patch, changes: describe(p, after, patchFields(patch)), blockers }
}


/** A vase field's label; another field shows its name. */
function vaseLabel(f: FieldRef): Message {
  return f.part === "bin" && VASE_FIELD_LABELS[f.field] ? message(VASE_FIELD_LABELS[f.field]!) : message("gridfinity.fields.raw", { field: String(f.field) })
}

function describe(before: BinParams, after: BinParams, fields: FieldRef[]): ModeChange[] {
  const out: ModeChange[] = []
  const ids = walls(withIds(before.layout), cavityContext(before)).map((w) => w.id)
  const wallNumber = (id: string) => String(ids.indexOf(id) + 1)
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
        if (a !== b) out.push({ field: f, label: binLabel("solid"), from: onOff(a), to: onOff(b) })
        break
      case "floorStyle":
        if (a !== b) out.push({ field: f, label: binLabel("floorStyle"), from: message(`gridfinity.options.floor.${before.floorStyle}`), to: message(`gridfinity.options.floor.${after.floorStyle}`) })
        break
      case "thumbscrew":
        if (a !== b) out.push({ field: f, label: binLabel("thumbscrew"), from: onOff(a), to: onOff(b) })
        break
      case "slidingLid":
        if (a !== b) out.push({ field: f, label: binLabel("slidingLid"), from: onOff(a), to: onOff(b) })
        break
      case "floorFillet":
        if (a !== b) out.push({ field: f, label: binLabel("floorFillet"), from: a ? value(formatMm(a as number)) : onOff(false), to: b ? value(formatMm(b as number)) : onOff(false) })
        break
      case "wallModes": {
        const id = f.entity?.kind === "wall" ? f.entity.id : ""
        const modeOf = (p: BinParams) => (removableIds(p).includes(id) ? "removable" : wallModeOf(p, id) === "tall" ? "tall" : "fixed")
        const was = modeOf(before)
        const is = modeOf(after)
        if (was !== is) out.push({ field: f, label: change("wall", { n: wallNumber(id) }), from: message(`gridfinity.options.wallMode.${was}`), to: message(`gridfinity.options.wallMode.${is}`) })
        break
      }
      case "dividerCutouts": {
        const id = f.entity?.kind === "wall" ? f.entity.id : ""
        const was = !!(before.dividerCutouts?.[id] ?? DEFAULT_WALL_CUTOUT).enabled
        const is = !!(after.dividerCutouts?.[id] ?? DEFAULT_WALL_CUTOUT).enabled
        if (was !== is) out.push({ field: f, label: change("dividerCutout", { n: wallNumber(id) }), from: onOff(was), to: onOff(is) })
        break
      }
      case "wallCutouts": {
        const side = f.entity?.kind === "side" ? f.entity.id : "front"
        const was = !!before.wallCutouts?.[side]?.enabled
        const is = !!after.wallCutouts?.[side]?.enabled
        if (was !== is) out.push({ field: f, label: change("wallCutout", { side }), from: onOff(was), to: onOff(is) })
        break
      }
      case "tall": {
        // One key per set of sides, named by the sides in WALL_SIDES order ("none" for no side).
        const raised = (q: BinParams) => WALL_SIDES.filter((s) => tallOf(q).sides[s]).join("_") || "none"
        const sides = (id: string) => message(`gridfinity.options.wallSides.${id}` as MessageKey)
        if (raised(before) !== raised(after)) out.push({ field: f, label: change("tallWalls"), from: sides(raised(before)), to: sides(raised(after)) })
        break
      }
      case "vaseSlit":
        if (a !== b) out.push({ field: f, label: binLabel("vaseSlit"), from: message(a === "visible" ? "gridfinity.options.slit.visible" : "gridfinity.options.slit.fine"), to: message(b === "visible" ? "gridfinity.options.slit.visible" : "gridfinity.options.slit.fine") })
        break
      default: {
        if (a === b) break
        const show = (v: unknown) => value(typeof v === "number" ? (f.field === "vaseBottomLayers" ? formatNumber(v) : formatMm(v, 3)) : String(v))
        out.push({ field: f, label: vaseLabel(f), from: show(a), to: show(b) })
      }
    }
  }
  return out
}
