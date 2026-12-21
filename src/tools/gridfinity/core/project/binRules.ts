// Candidate values: measured limits rounded inward to the panel's 0.01 mm; conventions where the limit is only a bound.
import { formatMm } from "@/shared/format"
import {
  BIN_FIELD_LABELS,
  DEFAULT_BIN,
  FILLET_FACTORS,
  binAdvisories,
  binChecks,
  binInnerRadius,
  freePocketSpot,
  recessDepth,
  bodyHeight,
  type BinCheck,
  type BinParams,
} from "@/tools/gridfinity/core/bin"
import { WALL_SIDE_LABELS, WALL_SIDES, type WallSide } from "@/tools/gridfinity/core/cutouts"
import { walls, withIds } from "@/tools/gridfinity/core/layout"
import { MIN_FILLET_RADIUS } from "@/tools/gridfinity/core/removable"
import { DEFAULT_MIN_WALL } from "@/tools/gridfinity/core/conventions"
import { FOOT_HEIGHT } from "@/tools/gridfinity/core/spec"
import type { Availability, Diagnostic, EntityEdit, EntityRef, Message, ParamPatch, RepairCandidate, Rule, RuleId, RuleInput, Scope } from "./diagnostics"

const ALL: readonly Scope[] = ["preview", "export", "beds", "set", "coupon"]

const binParams = (i: RuleInput): BinParams => i.requested.params as BinParams
const builtBin = (i: RuleInput): BinParams => i.spec.params as BinParams
const regular = (i: RuleInput) => i.requested.kind === "bin" && !binParams(i).vaseMode

export function binDiagnostic(c: BinCheck): Diagnostic {
  const entities: EntityRef[] = [
    ...(c.walls ?? []).map((id) => ({ kind: "wall" as const, id })),
    ...(c.sides ?? []).map((id) => ({ kind: "side" as const, id })),
    ...(c.compartments ?? []).map((id) => ({ kind: "compartment" as const, id })),
    ...(c.pockets ?? []).map((id) => ({ kind: "pocket" as const, id })),
  ]
  const severity = c.severity ?? "error"
  return {
    rule: c.rule as RuleId,
    instance: c.instance,
    severity,
    ...(severity === "error" ? { blocks: ALL } : {}),
    // The summary selects a field's side or compartment before it focuses the field.
    fields: c.fields.map((field) => ({
      part: "bin" as const,
      field,
      ...(field === "wallCutouts" && c.sides?.length === 1 ? { entity: { kind: "side" as const, id: c.sides[0] } } : {}),
      ...(field === "tabTextOverrides" && c.compartments?.length === 1 ? { entity: { kind: "compartment" as const, id: c.compartments[0] } } : {}),
    })),
    entities,
    ...(c.measured ? { measured: c.measured.map((m) => ({ ...m, unit: "mm" as const })) } : {}),
    message: { key: "text", values: { text: c.text } },
  }
}

type BinEdit = Extract<EntityEdit, { part: "bin" }>
const patch = (set: Partial<BinParams>, edits?: BinEdit[]): ParamPatch => ({ part: "bin", set: set as Extract<ParamPatch, { part: "bin" }>["set"], ...(edits?.length ? { edits } : {}) })
const ref = (c: BinCheck) => ({ rule: c.rule as RuleId, instance: c.instance })
const text = (t: string): Message => ({ key: "text", values: { text: t } })
const label = (f: keyof BinParams) => (BIN_FIELD_LABELS[f] ?? String(f)).toLowerCase()
const up = (v: number) => Math.ceil(v * 100 - 1e-6) / 100
const down = (v: number) => Math.floor(v * 100 + 1e-6) / 100
const measure = (c: BinCheck, key: string) => c.measured?.find((m) => m.key === key)?.value

function value(cs: readonly BinCheck[], field: keyof BinParams, v: number, unit = "mm"): RepairCandidate | null {
  if (!Number.isFinite(v)) return null
  const shown = unit === "mm" ? formatMm(v, 2) : `${String(v).replace(".", ",")}${unit === "°" ? "°" : ""}`
  return { id: `bin.${String(field)}=${v}`, resolves: cs.map(ref), label: text(`Usar ${label(field)} de ${shown}`), patch: patch({ [field]: v }) }
}

function off(cs: readonly BinCheck[], id: string, what: string, set: Partial<BinParams>, edits?: BinEdit[], fallback = false): RepairCandidate {
  return { id, resolves: cs.map(ref), label: text(what), patch: patch(set, edits), ...(fallback ? { fallback } : { option: true }) }
}

/** Units mode only: the other modes are measurements the user typed. */
function taller(p: BinParams, cs: readonly BinCheck[]): RepairCandidate | null {
  if (p.heightMode !== "units" || !Number.isInteger(p.heightUnits)) return null
  return { id: `bin.heightUnits=${p.heightUnits + 1}`, resolves: cs.map(ref), label: text(`Aumentar a altura para ${p.heightUnits + 1} u`), patch: patch({ heightUnits: p.heightUnits + 1 }) }
}

const fixed = (cs: readonly BinCheck[], wallIds: readonly string[], id = `bin.wallModes.fixed:${wallIds.join("+")}`): RepairCandidate => ({
  id,
  resolves: cs.map(ref),
  label: text(wallIds.length > 1 ? "Tornar as divisórias fixas" : "Tornar fixa"),
  option: true,
  patch: patch({}, wallIds.map((wallId) => ({ part: "bin", kind: "wallMode", wallId, mode: "fixed" }))),
})

const cutoutOff = (cs: readonly BinCheck[], sides: readonly WallSide[]): RepairCandidate => ({
  id: `bin.wallCutouts.off:${sides.join("+")}`,
  resolves: cs.map(ref),
  label: text(sides.length === 1 ? `Desligar o recorte da parede ${WALL_SIDE_LABELS[sides[0]]}` : "Desligar os recortes"),
  option: true,
  patch: patch({}, sides.map((side) => ({ part: "bin", kind: "wallCutout", side, patch: { enabled: false } }))),
})

function filletRepairs(p: BinParams, cs: readonly BinCheck[], kind: "divider" | "rail"): RepairCandidate[] {
  const fit = Math.min(...cs.map((c) => measure(c, "fit") ?? 0))
  const radius: keyof BinParams = kind === "divider" ? "dividerFilletRadius" : "railFilletRadius"
  const mode: keyof BinParams = kind === "divider" ? "dividerFilletMode" : "railFilletMode"
  const out: RepairCandidate[] = []
  const r = down(fit)
  if (r >= MIN_FILLET_RADIUS) {
    out.push({ id: `bin.${radius}=${r}`, resolves: cs.map(ref), label: text(`Usar raio de ${formatMm(r, 2)} (o que cabe em toda a caixa)`), patch: patch({ [mode]: "custom", [radius]: r }) })
  }
  const multiple = (["full", "half", "quarter"] as const).find((m) => FILLET_FACTORS[m] * binInnerRadius(p) <= fit + 1e-9 && FILLET_FACTORS[m] * binInnerRadius(p) >= MIN_FILLET_RADIUS)
  if (multiple) {
    const names = { full: "igual ao canto da caixa", half: "metade do canto da caixa", quarter: "um quarto do canto da caixa" }
    out.push({ id: `bin.${mode}=${multiple}`, resolves: cs.map(ref), label: text(`Usar filete ${names[multiple]}`), option: true, patch: patch({ [mode]: multiple }) })
  }
  out.push(off(cs, `bin.${mode}=off`, kind === "divider" ? "Desligar o filete nos cantos" : "Desligar o filete dos trilhos", { [mode]: "off" }))
  return out
}

/** Caps the relocation raster: keeps rule evaluation under ~2 ms p95 (bin-pocket-outside benchmark). */
const POCKET_PROBES = 400

function candidates(p: BinParams, checks: readonly BinCheck[]): RepairCandidate[] {
  const out: (RepairCandidate | null)[] = []
  const by = (rule: string, pred: (c: BinCheck) => boolean = () => true) => checks.filter((c) => c.rule === rule && pred(c))
  const inst = (c: BinCheck, prefix: string) => c.instance === prefix || c.instance.startsWith(`${prefix}:`)

  for (const c of by("bin.grid")) {
    const k = p.footDivision ?? 1
    if (c.instance === "cells") {
      const snap = (v: number) => (Number.isFinite(v) ? Math.max(1, Math.round(v * k)) / k : 1)
      out.push({ id: "bin.cells.snap", resolves: [ref(c)], label: text(`Usar ${snap(p.cellsX)} × ${snap(p.cellsY)} u`), patch: patch({ cellsX: snap(p.cellsX), cellsY: snap(p.cellsY) }) })
    } else if (c.instance === "heightUnits" || (c.instance === "body" && p.heightMode === "units")) out.push(value([c], "heightUnits", 1, "u"))
    else if (c.instance === "body" && p.heightMode === "external") out.push(value([c], "heightMm", 7))
    else if (c.instance === "footDivision") out.push(value([c], "footDivision", 1, ""))
    else if (c.instance === "finite") out.push(p.heightMode === "units" ? value([c], "heightUnits", DEFAULT_BIN.heightUnits, "u") : value([c], "heightMm", DEFAULT_BIN.heightMm))
  }

  for (const c of by("bin.walls")) out.push(value([c], "wallThickness", DEFAULT_BIN.wallThickness))
  for (const c of by("bin.floor")) {
    const H = bodyHeight(p)
    if (c.instance === "foot") out.push(value([c], "floorTop", DEFAULT_BIN.floorTop))
    if (c.instance === "top") {
      out.push(value([c], "floorTop", p.lip ? down(H) : down(H - 0.01)), taller(p, [c]))
      out.push(off([c], "bin.solid=on", "Usar o modo sólido", { solid: true }, undefined, true))
    }
  }

  const solid = by("bin.solid")
  for (const c of solid) {
    if (c.instance === "slidingLid") out.push(off([c], "bin.slidingLid.off", "Desligar a tampa deslizante", { slidingLid: false }))
    if (c.instance === "lite") out.push(off([c], "bin.floorStyle=solid", "Usar o piso maciço", { floorStyle: "solid" }))
    if (c.instance === "tray") out.push(off([c], "bin.floorFillet=0", "Desligar o fundo arredondado", { floorFillet: 0 }))
  }
  if (solid.length) out.push(off(solid, "bin.solid.off", "Desativar o modo sólido", { solid: false }, undefined, true))

  for (const c of by("bin.lip")) {
    if (c.instance === "truncation") out.push(value([c], "lipTipTruncation", DEFAULT_BIN.lipTipTruncation))
    if (c.instance === "radius") out.push(value([c], "lipFilletRadius", DEFAULT_BIN.lipFilletRadius))
    if (c.instance === "minimum") {
      const edge = measure(c, "edge") ?? 0
      out.push(value([c], "wallThickness", up(edge + 0.01)))
      if (p.lipTop === "rounded") out.push(off([c], "bin.lipTop=flat", "Usar o topo plano", { lipTop: "flat" }))
      out.push(off([c], "bin.lipStyle=reduced", "Usar o lip reduzido", { lipStyle: "reduced" }))
    }
    if (c.instance === "minimum.solid") out.push(off([c], "bin.lipStyle=reduced", "Usar o lip reduzido", { lipStyle: "reduced" }))
    if (c.instance === "notches.minimum") out.push(off([c], "bin.lipNotches.off", "Desligar os entalhes", { lipNotches: false }), off([c], "bin.lipStyle=reduced", "Usar o lip reduzido", { lipStyle: "reduced" }))
    if (c.instance === "notches.cells") out.push(off([c], "bin.lipNotches.off", "Desligar os entalhes", { lipNotches: false }))
  }

  const lid = by("bin.slidingLid")
  const lidCuts = lid.filter((c) => inst(c, "cutout"))
  for (const c of lidCuts) out.push(cutoutOff([c], c.sides ?? []))
  if (lidCuts.length > 1) out.push(cutoutOff(lidCuts, lidCuts.flatMap((c) => c.sides ?? [])))
  for (const c of lid) {
    if (c.instance === "headroom" || c.instance === "stack") out.push(value([c], "slidingLidHeadroom", up(measure(c, "need") ?? 0)))
    if (c.instance === "floor") {
      const rail = measure(c, "railBottom") ?? 0
      if (down(rail) > FOOT_HEIGHT) out.push(value([c], "floorTop", down(rail)))
      out.push(taller(p, [c]))
    }
    if (c.instance === "bearing") out.push(value([c], "slidingLidClearance", DEFAULT_BIN.slidingLidClearance), value([c], "slidingLidThickness", DEFAULT_BIN.slidingLidThickness))
    if (c.instance === "notch") out.push(off([c], "bin.slidingLidPull=none", "Usar sem puxador", { slidingLidPull: "none" }))
    if (c.instance === "thickness") out.push(value([c], "slidingLidThickness", DEFAULT_BIN.slidingLidThickness))
    if (c.instance === "clearance") out.push(value([c], "slidingLidClearance", DEFAULT_BIN.slidingLidClearance))
    if (c.instance === "detent") out.push(value([c], "slidingLidDetent", DEFAULT_BIN.slidingLidDetent))
  }
  if (lid.length) out.push(off(lid, "bin.slidingLid.off", "Desligar a tampa deslizante", { slidingLid: false }))

  const recess = by("bin.recess")
  for (const c of recess) {
    if (c.instance === "roof") {
      const min = recessDepth(p) + DEFAULT_MIN_WALL
      if (!p.solid) out.push(value([c], "floorTop", up(min)))
      else if (p.heightMode === "external") out.push(value([c], "heightMm", up(min)))
      else if (p.heightMode === "internal" && !p.heightSnap) out.push(value([c], "heightMm", up(min - (bodyHeight(p) - p.heightMm))))
    }
    if (c.instance === "pattern") out.push(off([c], "bin.floorPattern.off", "Desligar o fundo furado", { floorPattern: { ...p.floorPattern, enabled: false } }))
  }
  if (recess.length) out.push(off(recess, "bin.floorStyle=solid", "Usar o piso maciço", { floorStyle: "solid" }))

  const lite = by("bin.lite")
  for (const c of lite) {
    if (c.instance === "thumbscrewBoss") {
      out.push(value([c], "thumbscrewDepth", down(measure(c, "depth") ?? 0)), taller(p, [c]))
    } else if (c.instance === "boss") out.push(taller(p, [c]))
    else if (c.instance.startsWith("plate:")) {
      out.push(value([c], "floorTop", up(measure(c, "floor") ?? 0)), fixed([c], c.walls ?? []))
    } else if (c.instance === "bottom") out.push(value([c], "liteBottom", DEFAULT_BIN.liteBottom))
    else if (c.instance === "wall" || c.instance === "hollow") out.push(value([c], "liteWall", DEFAULT_BIN.liteWall))
  }
  if (lite.length) out.push(off(lite, "bin.floorStyle=solid", "Usar o piso maciço", { floorStyle: "solid" }))

  const screw = by("bin.thumbscrew")
  for (const c of screw) {
    if (c.instance === "length") {
      const min = measure(c, "min") ?? 0
      const max = measure(c, "max") ?? 0
      out.push(value([c], "thumbscrewLength", p.thumbscrewLength < min ? up(min) : down(max)))
    }
    if (c.instance === "roof") {
      if (!p.solid) out.push(value([c], "floorTop", up(measure(c, "floor") ?? 0)))
      out.push(value([c], "thumbscrewDepth", down(measure(c, "depth") ?? 0)))
    }
    if (c.instance === "feet") {
      const whole = (v: number) => Math.max(1, Math.round(v))
      out.push({ id: "bin.footDivision=1", resolves: [ref(c)], label: text("Usar pés inteiros"), patch: patch({ footDivision: 1, cellsX: whole(p.cellsX), cellsY: whole(p.cellsY) }) })
    }
    if (c.instance === "headBearing") out.push(value([c], "thumbscrewHeadDiameter", Math.max(DEFAULT_BIN.thumbscrewHeadDiameter, up(measure(c, "min") ?? 0))))
    if (c.instance === "headPocket") out.push(value([c], "thumbscrewHeadDiameter", DEFAULT_BIN.thumbscrewHeadDiameter))
    if (c.instance === "headHeight") out.push(value([c], "thumbscrewHeadHeight", DEFAULT_BIN.thumbscrewHeadHeight))
    if (c.instance === "slot") out.push(value([c], "thumbscrewSlotWidth", DEFAULT_BIN.thumbscrewSlotWidth))
    if (c.instance === "shallow") out.push(value([c], "thumbscrewDepth", DEFAULT_BIN.thumbscrewDepth))
    if (c.instance === "face" || c.instance === "holes") out.push(value([c], "thumbscrewClearance", DEFAULT_BIN.thumbscrewClearance))
  }
  if (screw.length) out.push(off(screw, "bin.thumbscrew.off", "Desligar o thumbscrew", { thumbscrew: false }))

  for (const c of by("bin.holes")) {
    if (c.instance === "floor") {
      const floor = measure(c, "floor") ?? 0
      const deepest = measure(c, "deepest") ?? 0
      const depth = down(floor - 0.01)
      if (c.fields.includes("screwDepth") && p.screwDepth >= floor) out.push(value([c], "screwDepth", Math.min(DEFAULT_BIN.screwDepth, depth)))
      if (c.fields.includes("magnetDepth") && p.magnetDepth >= floor) out.push(value([c], "magnetDepth", Math.min(DEFAULT_BIN.magnetDepth, depth)))
      if (!p.solid) out.push(value([c], "floorTop", up(deepest + 0.01)))
    }
    if (c.instance === "bridge.depth") out.push(value([c], "screwDepth", up((measure(c, "min") ?? 0) + 0.01)))
    if (c.instance === "layout" || c.instance.startsWith("fit:")) {
      if (p.holeLayout !== "corners") out.push(off([c], "bin.holeLayout=corners", "Usar furos só nos 4 cantos", { holeLayout: "corners" }))
    }
    if (c.instance.startsWith("fit:") && c.fields.includes("magnetRelease")) out.push(off([c], "bin.magnetRelease=off", "Desligar o alívio do ímã", { magnetRelease: "off" }))
  }
  for (const c of by("bin.sideMagnet")) {
    if (c.fields[0] === "holes") out.push(off([c], "bin.holes=magnet", "Usar só furo de ímã", { holes: "magnet" }))
    if (c.fields[0] === "magnetRelease") out.push(off([c], "bin.magnetRelease=off", "Desligar o alívio do ímã", { magnetRelease: "off" }))
    if (c.fields[0] === "holeLayout" && p.holeLayout !== "corners") out.push(off([c], "bin.holeLayout=corners", "Usar furos só nos 4 cantos", { holeLayout: "corners" }))
    out.push(off([c], "bin.magnetStyle=round", "Usar o furo redondo", { magnetStyle: "round" }))
  }

  for (const c of by("bin.cutout")) {
    const sides = c.sides ?? []
    if (sides.length) out.push(cutoutOff([c], sides))
    const cid = c.compartments?.[0]
    if (cid && c.fields.includes("tabOverrides")) out.push({ id: `bin.tab.none:${cid}`, resolves: [ref(c)], label: text("Tirar a etiqueta deste compartimento"), option: true, patch: patch({}, [{ part: "bin", kind: "compartment", compartmentId: cid, tab: "none" }]) })
    if (cid && c.fields.includes("scoopOverrides")) out.push({ id: `bin.scoop.none:${cid}`, resolves: [ref(c)], label: text("Tirar a concha deste compartimento"), option: true, patch: patch({}, [{ part: "bin", kind: "compartment", compartmentId: cid, scoop: "none" }]) })
    if (c.walls?.length && c.fields[0] === "dividerCutouts") {
      out.push({
        id: `bin.dividerCutouts.off:${c.walls.join("+")}`,
        resolves: [ref(c)],
        label: text("Desligar o recorte desta divisória"), option: true,
        patch: patch({}, c.walls.map((wallId) => ({ part: "bin", kind: "dividerCutout", wallId, patch: { enabled: false } }))),
      })
    }
    if (c.instance.startsWith("rails:") && c.walls?.length) out.push(fixed([c], c.walls))
  }

  for (const c of by("bin.removable")) {
    if (c.instance.startsWith("teeTravel:") && p.plateLengthClearance > DEFAULT_BIN.plateLengthClearance) {
      out.push(value([c], "plateLengthClearance", DEFAULT_BIN.plateLengthClearance))
    }
    if (c.instance.startsWith("short:")) {
      const length = measure(c, "length") ?? 0
      const need = measure(c, "need") ?? Infinity
      const excess = need - length
      // Both rails lose the excess (halved per side), plus 0.01 to clear the strict bound.
      const rail = down(p.railDepth - excess / 2 - 0.01)
      if (rail > 0) out.push({ id: `bin.railDepth=${rail}`, resolves: [ref(c)], label: text(`Encurtar o encaixe nos trilhos para ${formatMm(rail, 2)}`), patch: patch({ railDepth: rail }) })
      const play = down(p.plateLengthClearance - excess - 0.01)
      if (play >= 0 && play < p.plateLengthClearance) out.push({ id: `bin.plateLengthClearance=${play}`, resolves: [ref(c)], label: text(`Reduzir a folga no comprimento para ${formatMm(play, 2)}`), patch: patch({ plateLengthClearance: play }) })
    }
    if (c.instance === "values" || c.instance === "height" || c.instance.startsWith("nub")) {
      if (c.instance === "nub.wall") {
        const max = down(measure(c, "max") ?? 0)
        if (max > 0) out.push(value([c], "plateNubInterference", max))
        out.push(value([c], "dividerThickness", up(2 * p.plateNubInterference + DEFAULT_MIN_WALL)))
      } else if (c.instance === "nub.height") {
        const min = measure(c, "min") ?? 0
        const max = measure(c, "max") ?? 0
        if (max >= min) out.push(value([c], "plateNubHeight", p.plateNubHeight < min ? up(min) : down(max)))
      } else if (c.instance === "height") out.push(value([c], "plateHeadroom", DEFAULT_BIN.plateHeadroom))
      if (c.instance.startsWith("nub")) out.push(off([c], "bin.plateNubs.off", "Desligar as travas das placas", { plateNubs: false }))
      continue
    }
    if (c.walls?.length) out.push(fixed([c], c.walls))
  }

  const dividerFillets = by("bin.fillet", (c) => inst(c, "divider") && measure(c, "fit") !== undefined)
  if (dividerFillets.length) out.push(...filletRepairs(p, dividerFillets, "divider"))
  const railFillets = by("bin.fillet", (c) => inst(c, "rail") && measure(c, "fit") !== undefined)
  if (railFillets.length) out.push(...filletRepairs(p, railFillets, "rail"))

  for (const c of by("bin.layout")) {
    if (c.instance === "height" && measure(c, "max") !== undefined) out.push(value([c], "dividerHeight", down(measure(c, "max")!)))
    if (c.instance === "thickness" || c.instance === "fit") out.push(value([c], "dividerThickness", DEFAULT_BIN.dividerThickness))
    if (c.instance === "room") out.push(taller(p, [c]))
  }

  const tray = by("bin.tray")
  const limit = Math.min(...tray.map((c) => measure(c, "limit") ?? Infinity))
  if (tray.length && Number.isFinite(limit) && down(limit - 0.01) > 0) out.push(value(tray, "floorFillet", down(limit - 0.01)))
  if (tray.some((c) => c.instance === "lite")) out.push(off(tray, "bin.floorStyle=solid", "Usar o piso maciço", { floorStyle: "solid" }))
  if (tray.length) out.push(off(tray, "bin.floorFillet=0", "Desligar o fundo arredondado", { floorFillet: 0 }))

  // A pocket is never deleted or resized: a raised floor or a shallower pocket.
  for (const c of [...by("bin.pocketPlace"), ...by("bin.pocketItem")]) {
    if (c.instance === "lite") {
      out.push(off([c], "bin.floorStyle=solid", "Usar o piso maciço", { floorStyle: "solid" }))
      continue
    }
    const bottom = measure(c, "bottom")
    const depth = measure(c, "depth")
    const id = c.pockets?.[0]
    if (bottom !== undefined && depth !== undefined && id) {
      if (!p.solid) out.push(value([c], "floorTop", up(bottom + depth)))
      const surface = p.solid ? bodyHeight(p) : p.floorTop
      const shallower = down(surface - bottom)
      if (shallower > 0 && shallower < depth) {
        const edit: BinEdit = id.startsWith("fill:") ? { part: "bin", kind: "pocketFill", compartmentId: id.slice(5), patch: { depth: shallower } } : { part: "bin", kind: "pocket", pocketId: id, patch: { depth: shallower } }
        out.push({ id: `bin.pocket.depth:${id}=${shallower}`, resolves: [ref(c)], label: text(`Reduzir a profundidade do bolsão para ${formatMm(shallower, 2)}`), patch: patch({}, [edit]) })
      }
    }
    if (id && !id.startsWith("fill:") && /^(area|keepOut|pair|cover|itemPass):/.test(c.instance)) {
      const item = p.pocketItems.find((it) => it.id === id)
      const spot = item && freePocketSpot({ ...p, pocketItems: p.pocketItems.filter((it) => it.id !== id) }, item, item.rotation, POCKET_PROBES)
      if (spot) {
        out.push({
          id: `bin.pocket.move:${id}=${spot[0]},${spot[1]}`,
          resolves: [ref(c)],
          label: text("Mover o bolsão para um lugar livre"),
          patch: patch({}, [{ part: "bin", kind: "pocket", pocketId: id, patch: { x: spot[0], y: spot[1] } }]),
        })
      }
    }
    if (c.instance.startsWith("itemLid:")) out.push(taller(p, [c]))
    if (c.instance.startsWith("count:") && id?.startsWith("fill:")) {
      const x = measure(c, "x") ?? 0
      const y = measure(c, "y") ?? 0
      if (x > 0 && y > 0) out.push({ id: `bin.pocketFill.count:${id}`, resolves: [ref(c)], label: text(`Usar ${x} × ${y} bolsões`), patch: patch({}, [{ part: "bin", kind: "pocketFill", compartmentId: id.slice(5), patch: { countX: x, countY: y } }]) })
    }
  }
  for (const c of by("bin.text")) {
    if (p.textSize > 0) out.push({ id: "bin.textSize=0", resolves: [ref(c)], label: text("Usar tamanho automático"), patch: patch({ textSize: 0 }) })
    if (c.fields[0] === "textDepth") out.push(value([c], "textDepth", DEFAULT_BIN.textDepth))
    if (p.textOffsetX !== 0 || p.textOffsetY !== 0) out.push({ id: "bin.textOffset=0", resolves: [ref(c)], label: text("Centralizar o texto"), patch: patch({ textOffsetX: 0, textOffsetY: 0 }) })
  }

  for (const c of by("bin.tabText")) {
    const max = measure(c, "max")
    if (c.instance.startsWith("fit:")) {
      if (max !== undefined && max > 0) out.push({ id: `bin.tabTextSize=${max}`, resolves: [ref(c)], label: text(`Usar letras de ${formatMm(max, 1)}`), patch: patch({ tabTextSize: max }) })
      out.push({ id: "bin.tabTextSize=0", resolves: [ref(c)], label: text("Usar tamanho automático"), patch: patch({ tabTextSize: 0 }) })
    }
    if (c.instance === "depth") out.push(value([c], "tabTextDepth", DEFAULT_BIN.tabTextDepth))
    if (c.instance === "relief") out.push(value([c], "tabTextRelief", DEFAULT_BIN.tabTextRelief))
    if (c.instance === "gap") out.push(value([c], "tabTextReliefGap", DEFAULT_BIN.tabTextReliefGap))
  }
  // One depth for all tabs: the least of their maxima, rounded down to 0.01 like the messages.
  const deep = by("bin.tabText", (c) => c.instance.startsWith("depth:"))
  if (deep.length) {
    const max = Math.min(...deep.map((c) => measure(c, "max") ?? 0))
    if (max > 0) out.push(value(deep, "tabTextDepth", max))
    if (DEFAULT_BIN.tabTextDepth < max - 1e-9) out.push(value(deep, "tabTextDepth", DEFAULT_BIN.tabTextDepth))
  }
  // One relief for all tabs (verified against the whole plan), or engraving, which the evaluator offers only where it
  // clears them all.
  const high = by("bin.tabText", (c) => c.instance.startsWith("relief:") || (/^(fit|area):/.test(c.instance) && measure(c, "all") !== undefined))
  if (high.length) {
    const all = Math.min(...high.map((c) => measure(c, "all") ?? (c.instance.startsWith("relief:") ? measure(c, "max") : undefined) ?? 0))
    if (all > 0) out.push(value(high, "tabTextRelief", all))
    if (DEFAULT_BIN.tabTextRelief < all - 1e-9) out.push(value(high, "tabTextRelief", DEFAULT_BIN.tabTextRelief))
    out.push(off(high, "bin.tabTextMode=engraved", "Usar texto gravado", { tabTextMode: "engraved" }))
  }

  for (const c of by("bin.tab")) {
    if (c.instance === "size") out.push({ id: "bin.tabSize=default", resolves: [ref(c)], label: text("Usar a etiqueta padrão (largura e profundidade)"), patch: patch({ tabWidth: DEFAULT_BIN.tabWidth, tabDepth: DEFAULT_BIN.tabDepth }) })
    if (c.instance === "angle") out.push(value([c], "tabAngle", DEFAULT_BIN.tabAngle, "°"))
    if (c.instance === "edge") out.push(value([c], "tabEdge", DEFAULT_BIN.tabEdge))
  }
  // Two perimeters across the 45° chamfers: 0,9 · √2, rounded up.
  if (p.floorStyle === "lite" && !p.solid && p.liteWall > 0 && p.liteWall / Math.SQRT2 < DEFAULT_MIN_WALL - 1e-9) {
    const shell = up(DEFAULT_MIN_WALL * Math.SQRT2)
    out.push({ id: `bin.liteWall=${shell}`, resolves: [{ rule: "bin.lite", instance: "thin" }], label: text(`Usar casca de ${formatMm(shell, 2)} (2 perímetros nos chanfros)`), patch: patch({ liteWall: shell }) })
  }
  for (const c of by("bin.scoop")) if (c.instance === "radius") out.push({ id: "bin.scoopRadius=0", resolves: [ref(c)], label: text("Usar raio automático"), patch: patch({ scoopRadius: 0 }) })
  return out.filter((c): c is RepairCandidate => !!c)
}

/** History merge key → edit key: "floorTop" → "bin.floorTop", "wallCutouts.front.width" → "bin.wallCutouts@side:front". */
export function binEditKey(mergeKey: string | undefined): string | undefined {
  if (!mergeKey) return undefined
  const cut = /^wallCutouts\.(front|back|left|right)\./.exec(mergeKey)
  if (cut) return `bin.wallCutouts@side:${cut[1]}`
  const head = /^([a-zA-Z]+)(?:[.,]|$)/.exec(mergeKey)?.[1]
  return head && head in DEFAULT_BIN ? `bin.${head}` : undefined
}

const binChecksRule: Rule = {
  id: "bin.checks",
  kinds: ["bin"],
  scopes: ALL,
  requires: ["project.preflight"],
  active: regular,
  evaluate: (i) => {
    const p = builtBin(i)
    const checks = binChecks(p)
    // Lazy: generated only when the analysis verifies repairs (the pocket search is costly).
    return { diagnostics: checks.map(binDiagnostic), candidates: () => candidates(p, checks) }
  },
}

export function binAdvisoryDiagnostics(p: BinParams): Diagnostic[] {
  return binAdvisories(p).map(binDiagnostic)
}

/** A layout still places pocket fills, so it stays available in solid mode. */
const solidAvailability: Rule = {
  id: "bin.solidAvailability",
  kinds: ["bin"],
  scopes: [],
  requires: ["project.preflight"],
  active: (i) => regular(i) && !!binParams(i).solid,
  evaluate: (i) => {
    const p = binParams(i)
    const dormant = (detail: string): Availability => ({ state: "dormant", reason: { key: "availability.solid", values: { detail } } })
    const out: Record<string, Availability> = {}
    const ws = walls(withIds(p.layout), { rect: { x0: -1, y0: -1, x1: 1, y1: 1 }, thickness: 0 }).length
    if (ws) out["bin.dividers"] = dormant(`${ws === 1 ? "a divisória não é construída" : `as ${ws} divisórias não são construídas`}; o layout continua dividindo os bolsões`)
    if (WALL_SIDES.some((s) => p.wallCutouts?.[s]?.enabled)) out["bin.wallCutouts"] = dormant("sem paredes, os recortes ficam guardados")
    if (p.wallPattern?.enabled) out["bin.wallPattern"] = dormant("sem paredes, os furos ficam guardados")
    if (p.floorPattern?.enabled) out["bin.floorPattern"] = dormant("sem cavidade, o fundo furado fica guardado")
    const tabs = [p.tabStyle, ...Object.values(p.tabOverrides ?? {})].some((s) => s !== "none")
    const scoops = [p.scoopStyle, ...Object.values(p.scoopOverrides ?? {})].some((s) => s !== "none")
    if (tabs) out["bin.tabStyle"] = dormant("a caixa sólida não leva etiqueta; os valores ficam guardados")
    if (scoops) out["bin.scoopStyle"] = dormant("a caixa sólida não leva concha; os valores ficam guardados")
    return { availability: out }
  },
}

export const BIN_RULES: readonly Rule[] = [binChecksRule, solidAvailability]
