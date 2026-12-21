import { formatNumber } from "@/shared/format"
import type { BedArea } from "@/shared/bed/bedArea"
import {
  BACK_PLATE,
  CUP_LIMITS,
  CUP_SPACING,
  FIT_LIMITS,
  HOOK_LIMITS,
  HOOK_MIN_OPENING,
  SHELF_EDGE_MARGIN,
  SHELF_LIMITS,
  SHELF_SPACINGS,
  SLOT_WIDTH,
} from "./conventions"
import { entryMargin } from "./engagement"
import { bedIssue, planTestSet } from "./layout"
import type { Accessory, FitSettings, TestSeries } from "./params"

export type IssueSeverity = "error" | "warning"

export interface Issue {
  /** `fit.thickness`, `cup.width`, … or `bed`. */
  field: string
  severity: IssueSeverity
  message: string
}

export const blockingIssues = (issues: readonly Issue[]): Issue[] => issues.filter((i) => i.severity === "error")

const mm = (v: number) => `${formatNumber(v, 2)} mm`

function range(issues: Issue[], field: string, label: string, v: number, [lo, hi]: readonly [number, number]): void {
  if (!Number.isFinite(v)) issues.push({ field, severity: "error", message: `${label}: informe um número.` })
  else if (v < lo || v > hi) issues.push({ field, severity: "error", message: `${label} deve ficar entre ${formatNumber(lo, 2)} e ${mm(hi)}.` })
}

export function validateFit(fit: FitSettings): Issue[] {
  const issues: Issue[] = []
  range(issues, "fit.thickness", "A espessura do painel", fit.thickness, FIT_LIMITS.thickness)
  range(issues, "fit.tongueWidth", "A largura da língua", fit.tongueWidth, FIT_LIMITS.tongueWidth)
  range(issues, "fit.clearance", "A folga do pé", fit.clearance, FIT_LIMITS.clearance)
  if (issues.length) return issues
  if (fit.tongueWidth >= SLOT_WIDTH) {
    issues.push({ field: "fit.tongueWidth", severity: "error", message: `A língua precisa ser mais estreita que o rasgo (${mm(SLOT_WIDTH)}).` })
  } else if (entryMargin(fit) < 0) {
    issues.push({
      field: "fit.tongueWidth",
      severity: "error",
      message: `Com ${mm(fit.tongueWidth)} de largura, a língua e o pé não passam juntos pelo rasgo na entrada. Use uma língua mais estreita.`,
    })
  }
  return issues
}

function validateParts(acc: Accessory): Issue[] {
  const issues: Issue[] = []
  switch (acc.kind) {
    case "hook": {
      const h = acc.hook
      range(issues, "hook.reach", "O alcance", h.reach, HOOK_LIMITS.reach)
      range(issues, "hook.tipHeight", "A altura da ponta", h.tipHeight, HOOK_LIMITS.tipHeight)
      range(issues, "hook.armThickness", "A espessura do braço", h.armThickness, HOOK_LIMITS.armThickness)
      if (issues.length) break
      const minReach = BACK_PLATE + h.armThickness + HOOK_MIN_OPENING
      if (h.reach < minReach) {
        issues.push({
          field: "hook.reach",
          severity: "error",
          message: `Com braço de ${mm(h.armThickness)}, o alcance precisa ser de pelo menos ${mm(minReach)} para sobrar ${mm(HOOK_MIN_OPENING)} entre o encosto e a ponta.`,
        })
      }
      break
    }
    case "cup": {
      const c = acc.cup
      range(issues, "cup.width", "A largura do pote", c.width, CUP_LIMITS.width)
      range(issues, "cup.depth", "A profundidade do pote", c.depth, CUP_LIMITS.depth)
      range(issues, "cup.height", "A altura do pote", c.height, CUP_LIMITS.height)
      range(issues, "cup.wall", "A parede", c.wall, CUP_LIMITS.wall)
      range(issues, "cup.floor", "O fundo", c.floor, CUP_LIMITS.floor)
      range(issues, "cup.cornerRadius", "O raio dos cantos", c.cornerRadius, CUP_LIMITS.cornerRadius)
      if (issues.length) break
      if (c.width - 2 * c.wall <= 0 || c.depth - 2 * c.wall <= 0 || c.height - c.floor <= 0) {
        issues.push({ field: "cup.wall", severity: "error", message: "As paredes e o fundo não deixam espaço dentro do pote." })
        break
      }
      // Each tongue's root has to land on the flat part of the back wall, clear of the rounded corners.
      const minWidth = CUP_SPACING + acc.fit.tongueWidth + 2 * c.cornerRadius
      if (c.width < minWidth) {
        issues.push({
          field: "cup.width",
          severity: "error",
          message: `Com cantos de ${mm(c.cornerRadius)}, o pote precisa de pelo menos ${mm(minWidth)} de largura para as duas línguas (a ${mm(CUP_SPACING)}) caberem na parede reta de trás.`,
        })
      }
      break
    }
    case "shelf": {
      const p = acc.shelf
      range(issues, "shelf.width", "A largura da prateleira", p.width, SHELF_LIMITS.width)
      range(issues, "shelf.depth", "A profundidade da prateleira", p.depth, SHELF_LIMITS.depth)
      range(issues, "shelf.floor", "O piso", p.floor, SHELF_LIMITS.floor)
      range(issues, "shelf.lipHeight", "A borda da frente", p.lipHeight, SHELF_LIMITS.lipHeight)
      if (!SHELF_SPACINGS.some((v) => v === p.spacing)) {
        issues.push({ field: "shelf.spacing", severity: "error", message: "A distância entre os encaixes deve ser 40, 80, 120 ou 160 mm." })
      }
      if (issues.length) break
      const minWidth = p.spacing + 2 * SHELF_EDGE_MARGIN
      if (p.width < minWidth) {
        issues.push({
          field: "shelf.width",
          severity: "error",
          message: `Com encaixes a ${mm(p.spacing)}, a prateleira precisa de pelo menos ${mm(minWidth)} de largura (${mm(SHELF_EDGE_MARGIN)} de material entre o centro de cada encaixe e a borda).`,
        })
      }
      break
    }
    case "test":
      break
  }
  return issues
}

/** Ranges and geometric limits, without the bed area. */
export function validateAccessory(acc: Accessory): Issue[] {
  const fit = validateFit(acc.fit)
  return fit.length ? fit : validateParts(acc)
}

/** Geometric errors plus non-blocking bed-area warning. */
export function exportIssues(acc: Accessory, bedArea: BedArea): Issue[] {
  const issues = validateAccessory(acc)
  if (issues.length) return issues
  const bed = bedIssue(acc, bedArea)
  return bed ? [{ field: "bed", severity: "warning", message: bed }] : []
}

/** For a test-piece series: geometric fit errors plus non-blocking bed-area warning. */
export function testSetIssues(fit: FitSettings, series: TestSeries, bedArea: BedArea): Issue[] {
  if (series === "single") return exportIssues({ kind: "test", fit }, bedArea)
  const issues = validateFit(fit)
  if (issues.length) return issues
  const plan = planTestSet(fit, series, bedArea)
  return plan.ok ? [] : [{ field: "bed", severity: "warning", message: plan.message }]
}
