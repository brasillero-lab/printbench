import { DEFAULT_BASEPLATE, joinMethodOf, type BaseplateParams, type JoinMethod } from "@/tools/gridfinity/core/baseplate"
import { jointFailureText, joinParamChecks, planJoints, screwLayout } from "@/tools/gridfinity/core/joints"
import { formatMm } from "@/shared/format"
import { message, type Message } from "@/shared/message"
import { chamferIssue, chamferText, pocketCells, seatIssue, seatText } from "@/tools/gridfinity/core/weightedChecks"
import type { Diagnostic, EntityRef, FieldRef, RepairCandidate, Rule, RuleInput } from "./diagnostics"
import { ALL, cellEntities, isPlate, moves, offLabel, plateFields, plateOf, plateOff, platePatch, plateValue, type Move, type PlateField } from "./baseKit"
import { misfitMessage, misfits, partFootprints } from "./bedFit"
import { LID_RULES } from "./lidRules"
import { PLATE_RULES, PLATE_VALID } from "./plateRules"

export { solveStep } from "./baseKit"

const weightedMagnets = (i: RuleInput) => isPlate(i) && plateOf(i).style === "weighted" && plateOf(i).magnetHoles === true

const seatRule: Rule = {
  id: "baseplate.weighted.seat",
  kinds: ["baseplate"],
  scopes: ALL,
  requires: [PLATE_VALID],
  active: (i) => weightedMagnets(i) && !plateOf(i).lightweight,
  evaluate: (i) => {
    const p = plateOf(i)
    const issue = seatIssue(p)
    if (!issue) return {}
    const cells = pocketCells(p)
    if (!cells.length) return {}
    const n = 4 * cells.length
    const fields = issue.cut === "slot" ? plateFields("weightPocketDepth", "weightSlotDepth", "magnetDepth", "magnetChamfer", "weightedFloor") : plateFields("weightPocketDepth", "weightPocketSize", "magnetDepth", "magnetChamfer", "weightedFloor")
    const d: Diagnostic = {
      rule: "baseplate.weighted.seat",
      // Opening and thin wall are separate findings: a repair may close one and leave the other.
      instance: `${issue.cut}.${issue.opens ? "opens" : "thin"}`,
      severity: issue.opens ? "error" : "warning",
      ...(issue.opens ? { blocks: ALL } : {}),
      fields,
      entities: cellEntities(p, cells),
      measured: [{ key: issue.where === "under" ? "skin" : "wall", value: issue.thickness, unit: "mm" }],
      message: seatText(issue, n),
    }
    const clean = (q: BaseplateParams) => !seatIssue(q)
    const fixes = (q: BaseplateParams) => !seatIssue(q)?.opens
    const F = p.weightedFloor
    const c = p.magnetChamfer > 0 ? p.magnetChamfer : 0
    const list: Move<BaseplateParams>[] = [
      issue.cut === "slot" ? ["weightSlotDepth", "down", 0, F] : ["weightPocketDepth", "down", 0, F],
      ...(issue.cut === "pocket" ? ([["weightPocketSize", "down", 0, p.weightPocketSize]] as Move<BaseplateParams>[]) : []),
      ["magnetDepth", "down", c, F],
      ...(c > 0 ? ([["magnetChamfer", "down", 0, c]] as Move<BaseplateParams>[]) : []),
      ["weightedFloor", "up", F, F + 20],
    ]
    const candidates = moves(d, p, "baseplate", clean, fixes, list)
    if (c > 0 && (issue.opens ? fixes : clean)({ ...p, magnetChamfer: 0 })) candidates.push(chamferOff(d))
    return { diagnostics: [d], candidates }
  },
}

function chamferOff(d: Diagnostic): RepairCandidate {
  return { id: "baseplate.magnetChamfer=0", resolves: [{ rule: d.rule, instance: d.instance }], label: offLabel("magnetChamfer"), patch: platePatch({ magnetChamfer: 0 }), option: true }
}

const chamferRule: Rule = {
  id: "baseplate.weighted.chamfer",
  kinds: ["baseplate"],
  scopes: ALL,
  requires: [PLATE_VALID],
  active: (i) => weightedMagnets(i) && plateOf(i).magnetChamfer > 0,
  evaluate: (i) => {
    const p = plateOf(i)
    const issue = chamferIssue(p)
    if (!issue) return {}
    const message = chamferText(issue, p)
    const error = issue.kind !== "thin"
    const d: Diagnostic = {
      rule: "baseplate.weighted.chamfer",
      instance: issue.kind,
      severity: error ? "error" : "warning",
      ...(error ? { blocks: ALL } : {}),
      fields: plateFields("magnetChamfer", ...(p.lightweight ? (["lightWall"] as const) : [])),
      entities: cellEntities(p, issue.kind === "receiver" ? [] : issue.cells),
      measured: [{ key: "limit", value: issue.limit, unit: "mm" }, ...(issue.wall !== undefined ? [{ key: "wall", value: issue.wall, unit: "mm" as const }] : [])],
      message,
    }
    const clean = (q: BaseplateParams) => !chamferIssue(q)
    const fixes = (q: BaseplateParams) => {
      const k = chamferIssue(q)?.kind
      return k !== "side" && k !== "receiver"
    }
    const candidates = moves(d, p, "baseplate", clean, fixes, [["magnetChamfer", "down", 0, p.magnetChamfer]])
    candidates.push(chamferOff(d))
    return { diagnostics: [d], candidates }
  },
}

/** The split repair is offered only when the automatic plan validates with its connectors and drawer fixings. */
const bedRule: Rule = {
  id: "project.bed",
  kinds: ["bin", "baseplate", "lid", "drawers"],
  scopes: ["beds"],
  // The plate's split plan and the drawers' layout need valid parameters.
  requires: ["project.preflight", PLATE_VALID, "baseplate.joints", "lid.recess", "lid.magnets", "drawers.dimensions"],
  evaluate: (i) => {
    const feet = partFootprints(i.spec).filter((f) => Number.isFinite(f.w) && Number.isFinite(f.d) && f.w > 0 && f.d > 0)
    const out = misfits(feet, i.bedArea)
    if (!out.length) return {}
    const kind = i.requested.kind
    const bed: FieldRef[] = [
      { part: "project", field: "bedWidth" },
      { part: "project", field: "bedDepth" },
    ]
    // On the base the bed comes first: the warning shows only on the header's Mesa button, as in openGrid, not under the split switch.
    const fields: FieldRef[] = kind === "baseplate" ? [...bed, ...plateFields("splitMode")] : [
      ...(kind === "drawers"
          ? ([
              { part: "drawers", field: "rows" },
              { part: "drawers", field: "columns" },
              { part: "drawers", field: "cellsX" },
              { part: "drawers", field: "cellsY" },
            ] as FieldRef[])
          : ([{ part: kind, field: "cellsX" }, { part: kind, field: "cellsY" }] as FieldRef[])),
      ...bed,
    ]
    const d: Diagnostic = {
      rule: "project.bed",
      instance: "misfit",
      severity: "warning",
      blocks: ["beds"],
      fields,
      entities: out.flatMap((f): EntityRef[] => (f.piece !== undefined ? [{ kind: "piece", id: String(f.piece) }] : [])),
      measured: [
        { key: "width", value: out[0].w, unit: "mm" },
        { key: "depth", value: out[0].d, unit: "mm" },
      ],
      message: misfitMessage(out[0], i.bedArea, out.length - 1),
    }
    const candidates: RepairCandidate[] =
      kind === "baseplate" && plateOf(i).splitMode !== "auto"
        ? [{ id: "baseplate.splitMode=auto", resolves: [{ rule: d.rule, instance: d.instance }], label: message("gridfinity.repairs.baseplate.autoSplit"), patch: platePatch({ splitMode: "auto" }) }]
        : []
    return { diagnostics: [d], candidates }
  },
}

const METHODS: readonly Exclude<JoinMethod, "auto" | "none">[] = ["clip", "butterfly", "pins", "screws"]

/** "None" is an explicit choice: ranked last. */
function methodCandidates(d: Diagnostic, p: BaseplateParams): RepairCandidate[] {
  const now = joinMethodOf(p)
  const out: RepairCandidate[] = METHODS.filter((m) => m !== now).map((m) => ({
    id: `baseplate.joinMethod=${m}`,
    resolves: [{ rule: d.rule, instance: d.instance }],
    label: message(`gridfinity.repairs.baseplate.method.${m}`),
    patch: platePatch({ joinMethod: m }),
    option: true,
  }))
  out.push({ id: "baseplate.joinMethod=none", resolves: [{ rule: d.rule, instance: d.instance }], label: message("gridfinity.repairs.baseplate.noJoin"), patch: platePatch({ joinMethod: "none" }), fallback: true })
  return out
}

const joining = (i: RuleInput) => isPlate(i) && joinMethodOf(plateOf(i)) !== "none" && planJoints(plateOf(i)).ctx.seams.length > 0

const joinRule: Rule = {
  id: "baseplate.join",
  kinds: ["baseplate"],
  scopes: ALL,
  requires: [PLATE_VALID, "baseplate.weighted.seat", "baseplate.weighted.chamfer"],
  active: joining,
  evaluate: (i) => {
    const p = plateOf(i)
    const diagnostics: Diagnostic[] = []
    const candidates: RepairCandidate[] = []
    for (const c of joinParamChecks(p)) {
      // Fields and id from the validation, never matched from the text.
      const fields = c.fields as PlateField[]
      const d: Diagnostic = { rule: "baseplate.join", instance: c.id, severity: "error", blocks: ALL, fields: plateFields(...fields), entities: [], message: c.message }
      diagnostics.push(d)
      const fix = c.id === "screwLayout" ? screwLayout(p).fix : null
      if (fix) {
        candidates.push({ id: "baseplate.screws.compatible", resolves: [{ rule: d.rule, instance: d.instance }], label: screwFixLabel(fix), patch: platePatch(fix) })
      }
      if (c.id === "screwsThumbscrew") candidates.push(plateOff(d, "thumbscrewHoles", "thumbscrew", { thumbscrewHoles: false }))
      for (const f of fields) {
        const v = DEFAULT_BASEPLATE[f]
        if (typeof v === "number" && v !== p[f] && f !== "joinMethod") candidates.push(plateValue(d, f, v, f === "joinMax" || f === "screwsPerCell" ? "" : "mm"))
      }
      candidates.push(...methodCandidates(d, p))
    }
    return { diagnostics, candidates }
  },
}

function screwFixLabel(fix: Partial<BaseplateParams>): Message {
  const S = "gridfinity.repairs.baseplate.screws"
  if (fix.profileStart !== undefined) return message(`${S}.profileStart`, { value: formatMm(fix.profileStart) })
  if (fix.weightPocketDepth !== undefined) return message(`${S}.weightPocketDepth`, { value: formatMm(fix.weightPocketDepth) })
  if (fix.weightedFloor !== undefined) return message(`${S}.weightedFloor`, { value: formatMm(fix.weightedFloor) })
  if (fix.screwsPerCell !== undefined) return message(`${S}.screwsPerCell`, { value: String(fix.screwsPerCell) })
  return message(`${S}.plain`)
}

/** The head sentence, then the reasons as details. */
function jointMessage([head, ...rest]: readonly Message[]): Pick<Diagnostic, "message" | "details"> {
  return { message: head, details: rest }
}

const jointsRule: Rule = {
  id: "baseplate.joints",
  kinds: ["baseplate"],
  scopes: ALL,
  requires: ["baseplate.join"],
  active: joining,
  evaluate: (i) => {
    const p = plateOf(i)
    const jp = planJoints(p)
    const diagnostics: Diagnostic[] = []
    const candidates: RepairCandidate[] = []
    for (const f of jp.failures) {
      const d: Diagnostic = {
        rule: "baseplate.joints",
        instance: `${f.a}-${f.b}`,
        severity: "error",
        blocks: ALL,
        fields: plateFields("joinMethod", "minWall"),
        entities: [
          { kind: "seam", id: `${f.a}-${f.b}` },
          { kind: "piece", id: String(f.a) },
          { kind: "piece", id: String(f.b) },
        ],
        ...jointMessage(jointFailureText(f)),
      }
      diagnostics.push(d)
      candidates.push(...methodCandidates(d, p))
      if (p.splitMode === "manual") candidates.push({ id: "baseplate.splitMode=auto", resolves: [{ rule: d.rule, instance: d.instance }], label: message("gridfinity.repairs.baseplate.autoSplit"), patch: platePatch({ splitMode: "auto" }) })
    }
    return { diagnostics, candidates }
  },
}

/** Order matches baseplateErrors' texts. */
export const BASE_RULES: readonly Rule[] = [...PLATE_RULES, seatRule, chamferRule, joinRule, jointsRule, ...LID_RULES, bedRule]

