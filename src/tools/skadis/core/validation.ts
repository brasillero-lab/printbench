import { formatNumber } from "@/shared/format"
import type { BedArea } from "@/shared/bed/bedArea"
import { message, type Message } from "@/shared/message"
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
  message: Message
}

export const blockingIssues = (issues: readonly Issue[]): Issue[] => issues.filter((i) => i.severity === "error")

const mm = (v: number) => formatNumber(v, 2)

type RangeField =
  | `fit.${"thickness" | "tongueWidth" | "clearance"}`
  | `hook.${"reach" | "tipHeight" | "armThickness"}`
  | `cup.${"width" | "depth" | "height" | "wall" | "floor" | "cornerRadius"}`
  | `shelf.${"width" | "depth" | "floor" | "lipHeight"}`

function range(issues: Issue[], field: RangeField, v: number, [lo, hi]: readonly [number, number]): void {
  if (!Number.isFinite(v)) issues.push({ field, severity: "error", message: message(`skadis.validation.number.${field}`) })
  else if (v < lo || v > hi) issues.push({ field, severity: "error", message: message(`skadis.validation.range.${field}`, { lo: mm(lo), hi: mm(hi) }) })
}

export function validateFit(fit: FitSettings): Issue[] {
  const issues: Issue[] = []
  range(issues, "fit.thickness", fit.thickness, FIT_LIMITS.thickness)
  range(issues, "fit.tongueWidth", fit.tongueWidth, FIT_LIMITS.tongueWidth)
  range(issues, "fit.clearance", fit.clearance, FIT_LIMITS.clearance)
  if (issues.length) return issues
  if (fit.tongueWidth >= SLOT_WIDTH) {
    issues.push({ field: "fit.tongueWidth", severity: "error", message: message("skadis.validation.tongueTooWide", { slot: mm(SLOT_WIDTH) }) })
  } else if (entryMargin(fit) < 0) {
    issues.push({
      field: "fit.tongueWidth",
      severity: "error",
      message: message("skadis.validation.tongueEntry", { width: mm(fit.tongueWidth) }),
    })
  }
  return issues
}

function validateParts(acc: Accessory): Issue[] {
  const issues: Issue[] = []
  switch (acc.kind) {
    case "hook": {
      const h = acc.hook
      range(issues, "hook.reach", h.reach, HOOK_LIMITS.reach)
      range(issues, "hook.tipHeight", h.tipHeight, HOOK_LIMITS.tipHeight)
      range(issues, "hook.armThickness", h.armThickness, HOOK_LIMITS.armThickness)
      if (issues.length) break
      const minReach = BACK_PLATE + h.armThickness + HOOK_MIN_OPENING
      if (h.reach < minReach) {
        issues.push({
          field: "hook.reach",
          severity: "error",
          message: message("skadis.validation.hookOpening", { arm: mm(h.armThickness), min: mm(minReach), opening: mm(HOOK_MIN_OPENING) }),
        })
      }
      break
    }
    case "cup": {
      const c = acc.cup
      range(issues, "cup.width", c.width, CUP_LIMITS.width)
      range(issues, "cup.depth", c.depth, CUP_LIMITS.depth)
      range(issues, "cup.height", c.height, CUP_LIMITS.height)
      range(issues, "cup.wall", c.wall, CUP_LIMITS.wall)
      range(issues, "cup.floor", c.floor, CUP_LIMITS.floor)
      range(issues, "cup.cornerRadius", c.cornerRadius, CUP_LIMITS.cornerRadius)
      if (issues.length) break
      if (c.width - 2 * c.wall <= 0 || c.depth - 2 * c.wall <= 0 || c.height - c.floor <= 0) {
        issues.push({ field: "cup.wall", severity: "error", message: message("skadis.validation.cupNoRoom") })
        break
      }
      // Each tongue's root has to land on the flat part of the back wall, clear of the rounded corners.
      const minWidth = CUP_SPACING + acc.fit.tongueWidth + 2 * c.cornerRadius
      if (c.width < minWidth) {
        issues.push({
          field: "cup.width",
          severity: "error",
          message: message("skadis.validation.cupTongues", { radius: mm(c.cornerRadius), min: mm(minWidth), spacing: mm(CUP_SPACING) }),
        })
      }
      break
    }
    case "shelf": {
      const p = acc.shelf
      range(issues, "shelf.width", p.width, SHELF_LIMITS.width)
      range(issues, "shelf.depth", p.depth, SHELF_LIMITS.depth)
      range(issues, "shelf.floor", p.floor, SHELF_LIMITS.floor)
      range(issues, "shelf.lipHeight", p.lipHeight, SHELF_LIMITS.lipHeight)
      if (!SHELF_SPACINGS.some((v) => v === p.spacing)) {
        issues.push({ field: "shelf.spacing", severity: "error", message: message("skadis.validation.shelfSpacing") })
      }
      if (issues.length) break
      const minWidth = p.spacing + 2 * SHELF_EDGE_MARGIN
      if (p.width < minWidth) {
        issues.push({
          field: "shelf.width",
          severity: "error",
          message: message("skadis.validation.shelfEdge", { spacing: mm(p.spacing), min: mm(minWidth), margin: mm(SHELF_EDGE_MARGIN) }),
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
