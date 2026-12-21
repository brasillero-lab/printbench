import {
  DEFAULT_DRAWERS,
  drawersChecks,
  type DrawersBuild,
  type DrawersField,
  type DrawersParams,
} from "@/tools/gridfinity/core/drawers"
import { ALL, kept, labelled, solveStep } from "./baseKit"
import type {
  Diagnostic,
  FieldRef,
  ParamPatch,
  RepairCandidate,
  Rule,
  RuleInput,
} from "./diagnostics"

export const DRAWERS_LABELS: Partial<Record<keyof DrawersParams, string>> = {
  cellsX: "Largura",
  cellsY: "Profundidade",
  columns: "Colunas",
  rows: "Gavetas",
  floor: "Piso da gaveta",
  drawerWall: "Parede da gaveta",
  binClearance: "Folga das caixas",
  chestWall: "Parede do móvel",
  chestClearance: "Folga da gaveta",
  railWidth: "Trilho",
  handleWidth: "Largura do puxador",
  handleDepth: "Saliência do puxador",
  stop: "Trava",
  stopHeight: "Altura da trava",
  maxOpen: "Abertura",
}

const drawersOf = (i: RuleInput): DrawersBuild => i.spec.params as DrawersBuild

function fields(list: readonly DrawersField[]): FieldRef[] {
  return list.map((field): FieldRef =>
    field === "bedWidth" || field === "bedDepth"
      ? { part: "project", field }
      : { part: "drawers", field }
  )
}

type DrawersSet = Extract<ParamPatch, { part: "drawers" }>["set"]
const patch = (set: Partial<DrawersParams>): ParamPatch => ({
  part: "drawers",
  set: set as DrawersSet,
})

function value(
  d: Diagnostic,
  field: keyof DrawersParams,
  v: number,
  unit: "mm" | "" = "mm"
): RepairCandidate {
  return labelled(
    d,
    `drawers.${String(field)}=${v}`,
    {
      key: "base.repair.value",
      values: { label: DRAWERS_LABELS[field] ?? String(field), value: v, unit },
    },
    patch({ [field]: v })
  )
}

const clean = (p: DrawersBuild) => drawersChecks(p).length === 0

function move(
  d: Diagnostic,
  p: DrawersBuild,
  field: keyof DrawersParams,
  dir: "down" | "up",
  lo: number,
  hi: number,
  step = 0.05
): RepairCandidate[] {
  const v = solveStep(p, field, dir, clean, lo, hi, step)
  return v === null ? [] : [value(d, field, v, field === "maxOpen" ? "" : "mm")]
}

const dimensionsRule: Rule = {
  id: "drawers.dimensions",
  kinds: ["drawers"],
  scopes: ALL,
  requires: ["project.preflight"],
  evaluate: (i) => {
    const p = drawersOf(i)
    const diagnostics: Diagnostic[] = []
    const candidates: RepairCandidate[] = []
    for (const c of drawersChecks(p)) {
      const d = kept("drawers.dimensions", c.id, c.text, fields(c.fields))
      diagnostics.push(d)
      if (c.id === "walls")
        candidates.push(
          labelled(
            d,
            "drawers.walls",
            { key: "base.repair.defaults" },
            patch({
              drawerWall: DEFAULT_DRAWERS.drawerWall,
              chestWall: DEFAULT_DRAWERS.chestWall,
            })
          )
        )
      else if (c.id === "clearance")
        candidates.push(
          labelled(
            d,
            "drawers.clearance",
            { key: "base.repair.defaults" },
            patch({
              binClearance: DEFAULT_DRAWERS.binClearance,
              chestClearance: DEFAULT_DRAWERS.chestClearance,
            })
          )
        )
      else if (c.id === "stopRange")
        candidates.push(
          labelled(
            d,
            "drawers.stopRange",
            { key: "base.repair.defaults" },
            patch({
              stopHeight: DEFAULT_DRAWERS.stopHeight,
              maxOpen: DEFAULT_DRAWERS.maxOpen,
            })
          )
        )
      else if (c.id === "handleDepth")
        candidates.push(value(d, "handleDepth", DEFAULT_DRAWERS.handleDepth))
      else if (c.id === "handleWidth")
        candidates.push(value(d, "handleWidth", 0))
      else if (c.id === "rail")
        candidates.push(
          value(d, "railWidth", DEFAULT_DRAWERS.railWidth),
          value(d, "railWidth", 0)
        )
      else if (c.id === "stopCorner")
        candidates.push(
          ...move(d, p, "stopHeight", "down", 0.6 - 0.05, p.stopHeight)
        )
      else if (c.id === "stopShoulder")
        candidates.push(
          ...move(d, p, "maxOpen", "down", 0.5 - 0.01, p.maxOpen, 0.01)
        )
      else if (c.id === "handleHeight")
        candidates.push(
          ...move(d, p, "handleDepth", "down", 4 - 0.5, p.handleDepth, 0.5)
        )
    }
    return { diagnostics, candidates }
  },
}

export const DRAWERS_RULES: readonly Rule[] = [dimensionsRule]
