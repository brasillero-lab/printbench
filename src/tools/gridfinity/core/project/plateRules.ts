// Each rule runs the generator's validation group with the same gating (`requires` replays baseplateParamErrors' early returns).
import {
  DEFAULT_BASEPLATE,
  FIT_EPS,
  gridSize,
  joinMethodOf,
  lightChecks,
  maxCellsFor,
  normalizeOffCells,
  islandChecks,
  isDrawerSized,
  drawerAutoCells,
  drawerClearanceOf,
  occupiedMask,
  outlineChecks,
  plateDrawerChecks,
  plateGridChecks,
  plateMagnetHoleChecks,
  plateMountChecks,
  plateThumbscrewHoleChecks,
  plateValueChecks,
  plateWeightedChecks,
  plateWeightedValueChecks,
  splitInput,
  type BaseplateBuild,
  type BaseplateParams,
  type PlateCheck,
} from "@/tools/gridfinity/core/baseplate"
import { components, occupiedCells } from "@/tools/gridfinity/core/outline"
import { setDrawerClearance, setDrawerFill } from "@/tools/gridfinity/core/plateSizing"
import { noSplitCause, splitChecks } from "@/tools/gridfinity/core/split"
import { formatNumber } from "@/shared/format"
import { message, type MessageKey } from "@/shared/message"
import type { Availability, Diagnostic, EntityRef, FieldRef, Message, ParamPatch, RepairCandidate, Rule, RuleInput, Scope } from "./diagnostics"
import { ALL, cellEntities, isPlate, kept, labelled, moves, offLabel, plateFields, plateOf, plateOff, platePatch, plateValue, shownValue, type Move, type PlateField } from "./baseKit"
import { setLabel } from "./messages"

type Out = { diagnostics: Diagnostic[]; candidates: RepairCandidate[] }
const out = (): Out => ({ diagnostics: [], candidates: [] })

const defaultOf = <F extends PlateField>(f: F) => DEFAULT_BASEPLATE[f]

function plateRule(
  id: Rule["id"],
  requires: readonly Rule["id"][],
  checks: (p: BaseplateBuild) => readonly PlateCheck[],
  repair: (c: PlateCheck, d: Diagnostic, p: BaseplateBuild, o: Out) => void,
  active?: (i: RuleInput) => boolean,
  extraFields: (c: PlateCheck) => FieldRef[] = () => []
): Rule {
  return {
    id,
    kinds: ["baseplate"],
    scopes: ALL,
    requires,
    ...(active ? { active } : {}),
    evaluate: (i) => {
      const p = plateOf(i)
      const o = out()
      for (const c of checks(p)) {
        const d = kept(id, c.id, c.message, [...plateFields(...c.fields), ...extraFields(c)], entitiesOf(c, p))
        o.diagnostics.push(d)
        repair(c, d, p, o)
      }
      return o
    },
  }
}

function entitiesOf(c: PlateCheck, p: BaseplateParams): EntityRef[] {
  if (c.id !== "islands") return []
  const g = { cellsX: p.cellsX, cellsY: p.cellsY, xs: [], ys: [], on: occupiedMask(p) }
  const parts = components(g, occupiedCells(g))
  return cellEntities(p, [...parts].sort((a, b) => b.length - a.length).slice(1).flat())
}

function defaults(c: PlateCheck, d: Diagnostic): RepairCandidate {
  const fields = c.fields as PlateField[]
  const set: Partial<BaseplateParams> = {}
  for (const f of fields) (set as Record<string, unknown>)[f] = defaultOf(f)
  return fields.length === 1
    ? plateValue(d, fields[0], defaultOf(fields[0]) as number | string, fields[0] === "magnetRibCount" ? "" : "mm")
    : labelled(d, `baseplate.${fields.join(",")}=default`, message("gridfinity.repairs.defaults"), platePatch(set))
}

const gridRule = plateRule("baseplate.grid", ["project.preflight"], plateGridChecks, (_c, d, p, o) => {
  const whole = (v: number) => (Number.isFinite(v) ? Math.max(1, Math.round(v)) : 1)
  const set: Partial<BaseplateParams> = {}
  if (!(Number.isInteger(p.cellsX) && p.cellsX >= 1)) set.cellsX = whole(p.cellsX)
  if (!(Number.isInteger(p.cellsY) && p.cellsY >= 1)) set.cellsY = whole(p.cellsY)
  o.candidates.push(labelled(d, `baseplate.cells=${set.cellsX ?? p.cellsX}x${set.cellsY ?? p.cellsY}`, message("gridfinity.repairs.baseplate.cells", { x: formatNumber(set.cellsX ?? p.cellsX, 3), y: formatNumber(set.cellsY ?? p.cellsY, 3) }), platePatch(set)))
})

const valuesRule = plateRule("baseplate.values", ["baseplate.grid"], plateValueChecks, (c, d, _p, o) => o.candidates.push(defaults(c, d)))

const offEdit = (offCells: readonly (readonly [number, number])[]): ParamPatch => ({ part: "baseplate", set: {}, edits: [{ part: "baseplate", kind: "offCells", offCells }] })

const outlineRule = plateRule("baseplate.outline", ["baseplate.values"], outlineChecks, (c, d, p, o) => {
  if (c.id === "outside") {
    o.candidates.push(labelled(d, "baseplate.offCells.inside", message("gridfinity.repairs.baseplate.dropOutside"), offEdit(normalizeOffCells(p).offCells)))
    return
  }
  o.candidates.push(labelled(d, "baseplate.offCells.restore", message("gridfinity.repairs.baseplate.restoreOutline"), offEdit([])))
})

const NO_PREVIEW: readonly Scope[] = ALL.filter((s) => s !== "preview")

const islandsBase = plateRule("baseplate.islands", ["baseplate.outline"], islandChecks, (_c, d, p, o) => {
  const g = { cellsX: p.cellsX, cellsY: p.cellsY, xs: [], ys: [], on: occupiedMask(p) }
  for (const [ix, iy] of p.offCells) {
    const rest = p.offCells.filter(([x, y]) => x !== ix || y !== iy)
    const on = occupiedMask({ ...p, offCells: rest })
    if (components({ ...g, on }, occupiedCells({ ...g, on })).length === 1) {
      o.candidates.push(labelled(d, `baseplate.offCells.join:${ix},${iy}`, message("gridfinity.repairs.baseplate.joinCell", { x: String(ix + 1), y: String(iy + 1) }), offEdit(rest)))
      break
    }
  }
  o.candidates.push(labelled(d, "baseplate.offCells.restore", message("gridfinity.repairs.baseplate.restoreOutline"), offEdit([])))
})

// Nothing requires it: the later checks run on the loose islands, as the preview builds them.
const islandsRule: Rule = {
  ...islandsBase,
  scopes: NO_PREVIEW,
  evaluate: (i) => {
    const r = islandsBase.evaluate(i)
    return { ...r, diagnostics: (r.diagnostics ?? []).map((d) => ({ ...d, blocks: NO_PREVIEW })) }
  },
}

const drawerRule = plateRule("baseplate.drawer", ["baseplate.outline"], plateDrawerChecks, (c, d, p, o) => {
  if (c.id === "profileStart") {
    o.candidates.push(plateValue(d, "profileStart", DEFAULT_BASEPLATE.profileStart))
    return
  }
  if (isDrawerSized(p)) {
    drawerSizingRepairs(c, d, p, o)
    return
  }
  const x = c.id === "fitWidth"
  const [fitF, cellsF] = x ? (["fitWidth", "cellsX"] as const) : (["fitDepth", "cellsY"] as const)
  const n = maxCellsFor(p[fitF])
  if (n >= 1) o.candidates.push(plateValue(d, cellsF, n, ""))
  o.candidates.push(plateValue(d, fitF, gridSize(p[cellsF])))
  o.candidates.push({ ...labelled(d, `baseplate.${fitF}=0`, message(x ? "gridfinity.repairs.baseplate.noFit.width" : "gridfinity.repairs.baseplate.noFit.depth"), platePatch({ [fitF]: 0 })), option: true })
})

/** The changed fields only, so a repair touches exactly what the sizing helper moved. */
function sizingPatch(p: BaseplateParams, next: BaseplateParams): ParamPatch {
  const set: Record<string, unknown> = {}
  for (const k of ["sizing", "drawerClearance", "drawerFill", "fitWidth", "fitDepth", "cellsX", "cellsY"] as const) if (next[k] !== p[k]) set[k] = next[k]
  return platePatch(set as Partial<BaseplateParams>)
}

// The drawer interior is a measured fact: repairs change the cells, the fill or the clearance, never the interior.
function drawerSizingRepairs(c: PlateCheck, d: Diagnostic, p: BaseplateParams, o: Out) {
  if (c.id === "drawerClearance") {
    o.candidates.push(labelled(d, "baseplate.drawerClearance=0", setLabel("baseplate", "drawerClearance", shownValue(0, "mm")), sizingPatch(p, setDrawerClearance(p, 0))))
    return
  }
  if (c.id === "drawerFill") {
    o.candidates.push(labelled(d, "baseplate.drawerFill=auto", message("gridfinity.repairs.baseplate.drawerAuto"), sizingPatch(p, setDrawerFill(p, "auto"))))
    return
  }
  const x = c.id.startsWith("fitWidth")
  const [fitF, cellsF] = x ? (["fitWidth", "cellsX"] as const) : (["fitDepth", "cellsY"] as const)
  const noClearance = setDrawerClearance(p, 0)
  const clearanceHelps = drawerClearanceOf(p) > 0 && !plateDrawerChecks(noClearance).some((k) => k.id === c.id)
  const clearanceFix = { ...labelled(d, "baseplate.drawerClearance=0", setLabel("baseplate", "drawerClearance", shownValue(0, "mm")), sizingPatch(p, noClearance)), option: true }
  if (c.id.endsWith(".small")) {
    if (clearanceHelps) o.candidates.push(clearanceFix)
    return
  }
  const auto = setDrawerFill(p, "auto")
  if (c.id.endsWith(".auto")) {
    o.candidates.push(labelled(d, "baseplate.drawerFill=auto", message("gridfinity.repairs.baseplate.drawerRefill", { x: formatNumber(auto.cellsX, 3), y: formatNumber(auto.cellsY, 3) }), sizingPatch(p, auto)))
    const manual = setDrawerFill(p, "manual")
    if (!plateDrawerChecks(manual).length) o.candidates.push({ ...labelled(d, "baseplate.drawerFill=manual", message("gridfinity.repairs.baseplate.drawerKeep", { x: formatNumber(p.cellsX, 3), y: formatNumber(p.cellsY, 3) }), sizingPatch(p, manual)), option: true })
    return
  }
  const n = drawerAutoCells(p[fitF])
  if (n >= 1) o.candidates.push(labelled(d, `baseplate.${cellsF}=${n}`, message(x ? "gridfinity.repairs.baseplate.drawerCount.columns" : "gridfinity.repairs.baseplate.drawerCount.rows", { count: n }), sizingPatch(p, { ...p, [cellsF]: n })))
  o.candidates.push({ ...labelled(d, "baseplate.drawerFill=auto", message("gridfinity.repairs.baseplate.drawerRefill", { x: formatNumber(auto.cellsX, 3), y: formatNumber(auto.cellsY, 3) }), sizingPatch(p, auto)), option: true })
  if (clearanceHelps) o.candidates.push(clearanceFix)
}

const weighted = (i: RuleInput) => isPlate(i) && plateOf(i).style === "weighted"

const weightedValuesRule = plateRule("baseplate.weighted.values", ["baseplate.outline"], plateWeightedValueChecks, (c, d, _p, o) => o.candidates.push(defaults(c, d)), weighted)

const weightedRule = plateRule(
  "baseplate.weighted",
  ["baseplate.weighted.values"],
  plateWeightedChecks,
  (c, d, p, o) => {
    const F = p.weightedFloor
    if (c.id === "pocketDepth") {
      const ok = (q: BaseplateParams) => q.weightPocketDepth < q.weightedFloor && q.weightSlotDepth < q.weightedFloor
      const list: Move<BaseplateParams>[] = [
        ...(p.weightPocketDepth >= F ? ([["weightPocketDepth", "down", 0, F]] as Move<BaseplateParams>[]) : []),
        ...(p.weightSlotDepth >= F ? ([["weightSlotDepth", "down", 0, F]] as Move<BaseplateParams>[]) : []),
        ["weightedFloor", "up", F, F + 20],
      ]
      if (p.weightPocketDepth >= F && p.weightSlotDepth >= F) {
        if (DEFAULT_BASEPLATE.weightPocketDepth < F && DEFAULT_BASEPLATE.weightSlotDepth < F) o.candidates.push(labelled(d, "baseplate.pocket=default", message("gridfinity.repairs.defaults"), platePatch({ weightPocketDepth: DEFAULT_BASEPLATE.weightPocketDepth, weightSlotDepth: DEFAULT_BASEPLATE.weightSlotDepth })))
        o.candidates.push(...moves(d, p, "baseplate", ok, ok, [["weightedFloor", "up", F, F + 20]]))
      } else o.candidates.push(...moves(d, p, "baseplate", ok, ok, list))
    } else if (c.id === "magnetDepth") {
      const ok = (q: BaseplateParams) => q.magnetDepth < q.weightedFloor
      o.candidates.push(...moves(d, p, "baseplate", ok, ok, [["magnetDepth", "down", Math.max(0, p.magnetChamfer), F], ["weightedFloor", "up", F, F + 20]]))
    } else {
      o.candidates.push(labelled(d, "baseplate.pocketShape=default", message("gridfinity.repairs.defaults"), platePatch({ weightPocketSize: DEFAULT_BASEPLATE.weightPocketSize, weightSlotOffset: DEFAULT_BASEPLATE.weightSlotOffset, weightSlotLength: DEFAULT_BASEPLATE.weightSlotLength, weightSlotWidth: DEFAULT_BASEPLATE.weightSlotWidth })))
    }
  },
  weighted
)

const magnetHoleRule = plateRule(
  "baseplate.magnetHole",
  ["baseplate.weighted.values"],
  plateMagnetHoleChecks,
  (c, d, p, o) => {
    if (c.id === "style") o.candidates.push(plateValue(d, "magnetStyle", "round"))
    else if (c.id === "chamferNegative" || c.id === "chamferDepth") {
      const ok = (q: BaseplateParams) => q.magnetChamfer >= 0 && q.magnetChamfer < q.magnetDepth
      if (p.magnetChamfer > 0) o.candidates.push(...moves(d, p, "baseplate", ok, ok, [["magnetChamfer", "down", 0, p.magnetChamfer]]))
      o.candidates.push(plateOff(d, "magnetChamfer", "magnetChamfer", { magnetChamfer: 0 }))
    } else o.candidates.push(defaults(c, d))
  },
  (i) => weighted(i) && plateOf(i).magnetHoles === true
)

const thumbscrewRule = plateRule(
  "baseplate.thumbscrew",
  ["baseplate.weighted.values"],
  plateThumbscrewHoleChecks,
  (c, d, _p, o) => {
    const off = plateOff(d, "thumbscrewHoles", "thumbscrew", { thumbscrewHoles: false })
    if (c.id === "clearance") o.candidates.push(plateValue(d, "thumbscrewClearance", DEFAULT_BASEPLATE.thumbscrewClearance), off)
    else if (c.id === "light") o.candidates.push(off, plateOff(d, "lightweight", "lightweight", { lightweight: false }))
    else if (c.id === "pocket") o.candidates.push(plateValue(d, "thumbscrewClearance", DEFAULT_BASEPLATE.thumbscrewClearance), plateValue(d, "weightPocketSize", DEFAULT_BASEPLATE.weightPocketSize), off)
    else if (c.id === "holes") o.candidates.push(plateValue(d, "thumbscrewClearance", 0), plateOff(d, "magnetChamfer", "magnetChamfer", { magnetChamfer: 0 }), off)
    else o.candidates.push(off, { ...plateValue(d, "mountCells", "none"), option: true }, { ...labelled(d, "baseplate.mount=none", offLabel("mount"), platePatch({ mountStyle: "none" })), option: true })
  },
  (i) => weighted(i) && plateOf(i).thumbscrewHoles === true
)

const lightRule = plateRule("baseplate.light", ["baseplate.drawer", "baseplate.weighted", "baseplate.magnetHole", "baseplate.thumbscrew"], lightChecks, (c, d, p, o) => {
  const clean = (q: BaseplateParams) => !lightChecks(q).some((x) => x.id === c.id)
  if (c.id === "option") o.candidates.push(plateOff(d, "lightweight", "lightweight", { lightweight: false }))
  else if (c.id === "values") o.candidates.push(defaults(c, d))
  else if (c.id === "wall") o.candidates.push(plateValue(d, "lightWall", p.minWall))
  else if (c.id === "window") o.candidates.push(...moves(d, p, "baseplate", clean, clean, [["lightRadius", "down", 0, p.lightRadius], ["lightWall", "down", p.minWall - 1e-9, p.lightWall]]))
  else o.candidates.push(...moves(d, p, "baseplate", clean, clean, [["weightedFloor", "up", p.weightedFloor, p.weightedFloor + 20], ["magnetDepth", "down", Math.max(0, p.magnetChamfer), p.magnetDepth]]))
})

const BED_FIELDS: FieldRef[] = [
  { part: "project", field: "bedWidth" },
  { part: "project", field: "bedDepth" },
]

const splitRule = plateRule(
  "baseplate.split",
  ["baseplate.light"],
  (p) => splitChecks(splitInput(p)),
  (c, d, p, o) => {
    if (c.id === "mode") o.candidates.push(labelled(d, "baseplate.split=auto", message("gridfinity.repairs.baseplate.autoSplit"), platePatch({ splitMode: "auto", splitPrefer: "equal" })))
    else if (c.id === "bed") o.candidates.push({ ...labelled(d, "baseplate.splitMode=off", message("gridfinity.repairs.baseplate.noSplit"), platePatch({ splitMode: "off" }), true), option: true })
    else if (c.id === "cutsX" || c.id === "cutsY") {
      const keep = (cuts: readonly number[], n: number) => [...new Set(cuts.filter((x) => Number.isInteger(x) && x >= 1 && x <= n - 1))].sort((a, b) => a - b)
      o.candidates.push(labelled(d, "baseplate.cuts.valid", message("gridfinity.repairs.baseplate.dropCuts"), { part: "baseplate", set: {}, edits: [{ part: "baseplate", kind: "cuts", cutsX: keep(p.cutsX, p.cellsX), cutsY: keep(p.cutsY, p.cellsY) }] }))
      o.candidates.push({ ...labelled(d, "baseplate.splitMode=auto", message("gridfinity.repairs.baseplate.autoSplit"), platePatch({ splitMode: "auto" })), option: true })
    } else {
      const fit: PlateField = noSplitCause(splitInput(p)).axis === "x" ? "fitWidth" : "fitDepth"
      // A drawer-sized plate keeps its padding: the drawer is measured, not chosen.
      if (p[fit] > 0 && !isDrawerSized(p)) o.candidates.push({ ...labelled(d, `baseplate.${fit}=0`, message(fit === "fitWidth" ? "gridfinity.repairs.baseplate.noFit.width" : "gridfinity.repairs.baseplate.noFit.depth"), platePatch({ [fit]: 0 })), option: true })
      o.candidates.push({ ...labelled(d, "baseplate.splitMode=off", message("gridfinity.repairs.baseplate.noSplit"), platePatch({ splitMode: "off" }), true), option: true })
    }
  },
  undefined,
  (c) => (c.id === "bed" || c.id === "auto" ? BED_FIELDS : [])
)

const mountRule = plateRule("baseplate.mount", ["baseplate.split"], plateMountChecks, (c, d, p, o) => {
  const noMount = { ...labelled(d, "baseplate.mount=none", offLabel("mount"), platePatch({ mountStyle: "none" })), option: true }
  if (c.id === "choice") o.candidates.push({ ...labelled(d, "baseplate.mount=none", offLabel("mount"), platePatch({ mountStyle: "none", mountCells: "none", mountPadding: true })), option: true })
  else if (c.id === "frameCells") o.candidates.push(labelled(d, "baseplate.mount=padding", message("gridfinity.repairs.baseplate.mountPadding"), platePatch({ mountCells: "none", mountPadding: true })))
  else if (c.id === "head") {
    const ok = (q: BaseplateParams) => !plateMountChecks(q as BaseplateBuild).some((x) => x.id === "head")
    o.candidates.push(...moves(d, p, "baseplate", ok, ok, [["weightedFloor", "up", p.weightedFloor, p.weightedFloor + 20]]), { ...plateValue(d, "mountCells", "none"), option: true })
  } else if (c.id === "padding") {
    if (p.mountCells !== "none" && p.style === "weighted") o.candidates.push(plateOff(d, "mountPadding", "mountPadding", { mountPadding: false }))
    else o.candidates.push(noMount)
  } else {
    o.candidates.push(plateValue(d, "mountPadding", true))
    if (p.style === "weighted") o.candidates.push(plateValue(d, "mountCells", "corners"))
    o.candidates.push(noMount)
  }
})

const plateAvailability: Rule = {
  id: "baseplate.availability",
  kinds: ["baseplate"],
  scopes: [],
  requires: ["project.preflight"],
  evaluate: (i) => {
    const p = plateOf(i)
    const a: Record<string, Availability> = {}
    const dormant = (reason: Message): Availability => ({ state: "dormant", reason })
    const A = "gridfinity.availability.baseplate"
    if (p.style === "frame") {
      const on = [p.magnetHoles && "magnets", p.thumbscrewHoles && "thumbscrew", p.screwHoles && "screws"].filter(Boolean) as string[]
      if (on.length) a["baseplate.style"] = dormant(message(`${A}.frame.${on.join("_")}` as MessageKey))
      if (p.thumbscrewHoles) a["baseplate.thumbscrewHoles"] = dormant(message(`${A}.frame.thumbscrew`))
    }
    if (p.style === "weighted" && p.lightweight) a["baseplate.weightPocketDepth"] = dormant(message(`${A}.lightPocket`))
    const slackX = p.fitWidth > 0 && p.fitWidth - gridSize(p.cellsX) > FIT_EPS
    const slackY = p.fitDepth > 0 && p.fitDepth - gridSize(p.cellsY) > FIT_EPS
    if (p.fitWidth > 0 && !slackX) a["baseplate.alignX"] = dormant(message(`${A}.noSlack.width`))
    if (p.fitDepth > 0 && !slackY) a["baseplate.alignY"] = dormant(message(`${A}.noSlack.depth`))
    if (p.lightweight && p.style === "frame" && !slackX && !slackY) a["baseplate.lightweight"] = dormant(message(`${A}.lightFrame`))
    if (joinMethodOf(p) === "none" || p.splitMode === "off") a["baseplate.joinMethod"] = dormant(message(`${A}.noSeam`))
    return { availability: a }
  },
}

/** In the order baseplateParamErrors runs them. */
export const PLATE_RULES: readonly Rule[] = [gridRule, valuesRule, outlineRule, islandsRule, drawerRule, weightedValuesRule, weightedRule, magnetHoleRule, thumbscrewRule, lightRule, splitRule, mountRule, plateAvailability]

/** The last of PLATE_RULES' error rules: later checks require it. */
export const PLATE_VALID: Rule["id"] = "baseplate.mount"
