import { formatNumber } from "@/shared/format"
import type { BedArea } from "@/shared/bed/bedArea"
import { partLayout } from "./layout"
import { activeCellCount, countComponents, hasPinchVertex, hasScrewSite, occupiedMask } from "./mask"
import { CELL_LIMITS, kitItemsOf, PEG_COUNT_LIMITS, PEG_OFFSET_LIMITS, PEG_OFFSET_STEP, SNAP_CLEARANCE_LIMITS, type BoardParams, type OpenGridPart } from "./params"
import { hasBoardCuts, planBoardSplit } from "./split"

export type PartField = "columns" | "rows" | "screws" | "offCells" | "bed" | "clearance" | "offset" | "count" | "kitItems" | "cuts"
export type IssueSeverity = "error" | "warning"

export interface Issue {
  field: PartField
  severity: IssueSeverity
  message: string
}

export const blockingIssues = (issues: readonly Issue[]): Issue[] => issues.filter((i) => i.severity === "error")

/** `rotated`: fits only turned 90° on the bed. */
export type BedFit = { fits: true; rotated: boolean } | { fits: false; message: string }

const mm = (v: number) => `${formatNumber(v)} mm`
const signedMm = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${formatNumber(Math.abs(v))} mm`

/** Everything prints flat, so either orientation on the bed will do. Split boards check each sub-piece. */
export function checkBedFit(part: OpenGridPart, bedArea: BedArea): BedFit {
  const { bedWidth: bw, bedDepth: bd } = bedArea
  if (part.kind === "board" && hasBoardCuts(part)) {
    const split = planBoardSplit(part, bedArea)
    if (split.autoImpossible) {
      return {
        fits: false,
        message: "Uma célula de 28 mm já passa da mesa.",
      }
    }
    const misfits = split.plan.pieces.filter((p) => !p.fits)
    if (!misfits.length) {
      const piece = split.plan.pieces[0]
      return { fits: true, rotated: !split.isSplit && !!piece && (piece.width > bw || piece.depth > bd) }
    }
    const biggest = misfits.reduce((a, b) => (Math.max(b.width, b.depth) > Math.max(a.width, a.depth) ? b : a))
    return {
      fits: false,
      message:
        misfits.length === 1
          ? `Sub-placa ${biggest.number}/${split.plan.pieces.length} passa da mesa (${formatNumber(biggest.width)} × ${formatNumber(biggest.depth)} mm).`
          : `${misfits.length} sub-placas passam da mesa (maior: ${formatNumber(biggest.width)} × ${formatNumber(biggest.depth)} mm).`,
    }
  }
  const [w, d] = partLayout(part).size
  if (w <= bw && d <= bd) return { fits: true, rotated: false }
  if (w <= bd && d <= bw) return { fits: true, rotated: true }
  return {
    fits: false,
    message: `Excede a mesa (${formatNumber(w)} × ${formatNumber(d)} mm).`,
  }
}

const SCREW_LABEL = { cantos: "nos cantos", todos: "em todos os cruzamentos" } as const

function boardIssues(p: BoardParams): Issue[] {
  const issues: Issue[] = []
  const [lo, hi] = CELL_LIMITS
  const cells = (v: number) => Number.isInteger(v) && v >= lo && v <= hi
  if (!cells(p.columns)) issues.push({ field: "columns", severity: "error", message: `Colunas: use um número inteiro de ${lo} a ${hi}.` })
  if (!cells(p.rows)) issues.push({ field: "rows", severity: "error", message: `Linhas: use um número inteiro de ${lo} a ${hi}.` })
  if (issues.length) return issues
  const mask = occupiedMask(p.columns, p.rows, p.offCells)
  if (p.offCells?.length) {
    const outside = p.offCells.filter(([ix, iy]) => !(Number.isInteger(ix) && Number.isInteger(iy) && ix >= 0 && iy >= 0 && ix < p.columns && iy < p.rows))
    if (outside.length) {
      issues.push({
        field: "offCells",
        severity: "error",
        message: `Células desligadas fora da grade ${p.columns} × ${p.rows}: ${outside.map(([x, y]) => `(${x + 1}, ${y + 1})`).join(", ")}.`,
      })
      return issues
    }
    if (activeCellCount(mask) === 0) {
      issues.push({ field: "offCells", severity: "error", message: "Ligue pelo menos uma célula da placa." })
      return issues
    }
    if (countComponents(mask, p.columns, p.rows) > 1) {
      issues.push({
        field: "offCells",
        severity: "error",
        message: "As células ligadas precisam formar uma peça só, vizinhas pelos lados (célula só encostando no canto não liga).",
      })
      return issues
    }
    if (hasPinchVertex(mask, p.columns, p.rows)) {
      issues.push({
        field: "offCells",
        severity: "error",
        message: "Duas células ligadas se tocam só pelo canto; ligue uma célula vizinha ou desligue uma delas.",
      })
      return issues
    }
  }
  if (p.screws !== "nenhum" && !hasScrewSite(mask, p.columns, p.rows)) {
    issues.push({
      field: "screws",
      severity: "error",
      message: p.offCells?.length
        ? `Parafusos ${SCREW_LABEL[p.screws]} pedem pelo menos um bloco de 2 × 2 células ligadas para formar um cruzamento interno.`
        : `Parafusos ${SCREW_LABEL[p.screws]} pedem pelo menos 2 × 2 células: uma placa de ${p.columns} × ${p.rows} não tem cruzamento interno na grade.`,
    })
  }
  if (!p.autoSplit) {
    for (const [axis, cuts, max] of [
      ["X", p.cutsX ?? [], p.columns - 1],
      ["Y", p.cutsY ?? [], p.rows - 1],
    ] as const) {
      if (cuts.some((c) => !Number.isInteger(c) || c < 1 || c > max)) {
        issues.push({ field: "cuts", severity: "error", message: `Os cortes em ${axis} precisam ficar entre células (1 a ${Math.max(1, max)}).` })
      } else if (new Set(cuts).size !== cuts.length) {
        issues.push({ field: "cuts", severity: "error", message: `Cortes repetidos em ${axis}.` })
      }
    }
  }
  return issues
}

const within = (v: number, [lo, hi]: readonly [number, number]) => Number.isFinite(v) && v >= lo - 1e-9 && v <= hi + 1e-9

function clearanceIssue(v: number): Issue | null {
  const [lo, hi] = SNAP_CLEARANCE_LIMITS
  return within(v, SNAP_CLEARANCE_LIMITS) ? null : { field: "clearance", severity: "error", message: `Folga do snap: use de ${mm(lo)} a ${mm(hi)} por lado.` }
}

function offsetIssue(v: number): Issue | null {
  const [lo, hi] = PEG_OFFSET_LIMITS
  const steps = v / PEG_OFFSET_STEP
  const onStep = Math.abs(steps - Math.round(steps)) < 1e-6
  return within(v, PEG_OFFSET_LIMITS) && onStep
    ? null
    : { field: "offset", severity: "error", message: `Ajuste do pino: use de ${signedMm(lo)} a ${signedMm(hi)}, em passos de ${formatNumber(PEG_OFFSET_STEP, 3)} mm.` }
}

/** Refuses invalid geometry as error; bed overflow is a non-blocking warning. */
export function validatePart(part: OpenGridPart, bedArea: BedArea): Issue[] {
  const issues: Issue[] = []
  const add = (i: Issue | null) => i && issues.push(i)
  switch (part.kind) {
    case "board": {
      issues.push(...boardIssues(part))
      if (!issues.some((i) => i.field !== "screws") && hasBoardCuts(part)) {
        const split = planBoardSplit(part, bedArea)
        if (part.includePegs !== false && part.pegOffset !== undefined && split.seamPegCount > 0) add(offsetIssue(part.pegOffset))
        if (part.screws !== "nenhum" && split.isSplit && !issues.some((i) => i.field === "screws") &&
          !split.subBoards.some(({ board: b }) => hasScrewSite(occupiedMask(b.columns, b.rows, b.offCells), b.columns, b.rows))) {
          issues.push({ field: "screws", severity: "error", message: "Os cortes eliminam todos os furos. Deixe um bloco de 2 × 2 células na mesma subplaca ou escolha Nenhum em Parafusos." })
        }
      }
      break
    }
    case "snap":
      add(clearanceIssue(part.clearance))
      break
    case "peg": {
      const [lo, hi] = PEG_COUNT_LIMITS
      if (!Number.isInteger(part.count) || part.count < lo || part.count > hi) issues.push({ field: "count", severity: "error", message: `Quantidade: use um número inteiro de ${lo} a ${hi}.` })
      add(offsetIssue(part.offset))
      break
    }
    case "kit": {
      const inc = kitItemsOf(part)
      if (!inc.boards && !inc.snaps && !inc.peg) {
        issues.push({ field: "kitItems", severity: "error", message: "Ligue pelo menos um item para montar o kit de teste." })
      }
      if (inc.peg) add(offsetIssue(part.pegOffset))
      break
    }
  }
  if (issues.some((i) => i.field !== "screws")) return issues
  const fit = checkBedFit(part, bedArea)
  if (!fit.fits) issues.push({ field: "bed", severity: "warning", message: fit.message })
  return issues
}
