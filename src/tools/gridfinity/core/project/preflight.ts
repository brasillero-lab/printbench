// Refuses sizes like 2**32 × 1 before any plan allocates arrays from them; a computation budget, not a part dimension.
import type { BaseplateParams } from "@/tools/gridfinity/core/baseplate"
import type { BinParams } from "@/tools/gridfinity/core/bin"
import type { Layout } from "@/tools/gridfinity/core/layout"
import type { LidParams } from "@/tools/gridfinity/core/lid"
import type { DrawersParams } from "@/tools/gridfinity/core/drawers"
import type { StoredPart } from "./part"

export const MAX_AXIS_FEET = 256
export const MAX_FEET = 4096
export const MAX_LAYOUT_NODES = 512
export const MAX_LAYOUT_DEPTH = 16
export const MAX_POCKETS = 4096
export const MAX_DRAWER_ROWS = 64
export const MAX_DRAWER_COLUMNS = 64

export interface PreflightIssue {
  instance: "grid" | "value" | "layout" | "pockets" | "outline" | "cuts" | "drawers"
  fields: readonly string[]
  axes?: readonly ("x" | "y")[]
  size?: readonly [number, number]
  field?: string
  limit?: number
}

const AXIS_FIELDS = { x: "cellsX", y: "cellsY" } as const

function feet(cells: unknown, division: unknown): number {
  if (typeof cells !== "number" || !Number.isFinite(cells)) return NaN
  const k = typeof division === "number" && Number.isSafeInteger(division) && division >= 1 && division <= 4 ? division : 1
  return Math.ceil(Math.max(0, cells) * k - 1e-9)
}

function gridIssue(cellsX: unknown, cellsY: unknown, division: unknown): PreflightIssue | null {
  for (const [axis, v] of [
    ["x", cellsX],
    ["y", cellsY],
  ] as const) {
    if (typeof v !== "number" || !Number.isFinite(v) || Math.abs(v) > Number.MAX_SAFE_INTEGER) {
      return { instance: "value", fields: [AXIS_FIELDS[axis]], field: AXIS_FIELDS[axis] }
    }
  }
  const fx = feet(cellsX, division)
  const fy = feet(cellsY, division)
  const axes = (["x", "y"] as const).filter((a) => (a === "x" ? fx : fy) > MAX_AXIS_FEET)
  if (!axes.length && fx * fy > MAX_FEET) axes.push(...(fx >= fy ? (["x"] as const) : (["y"] as const)))
  if (!axes.length) return null
  return { instance: "grid", fields: axes.map((a) => AXIS_FIELDS[a]), axes, size: [cellsX as number, cellsY as number], limit: MAX_FEET }
}

function layoutOver(layout: unknown): boolean {
  let nodes = 0
  const walk = (node: unknown, depth: number): boolean => {
    if (++nodes > MAX_LAYOUT_NODES || depth > MAX_LAYOUT_DEPTH) return true
    if (!node || typeof node !== "object") return false
    const children = (node as { children?: unknown }).children
    if (!Array.isArray(children)) return false
    if (children.length > MAX_LAYOUT_NODES) return true
    return children.some((c) => walk(c, depth + 1))
  }
  return walk(layout as Layout, 0)
}

function binIssues(p: BinParams): PreflightIssue[] {
  const grid = gridIssue(p.cellsX, p.cellsY, p.footDivision)
  if (grid) return [grid]
  const out: PreflightIssue[] = []
  if (layoutOver(p.layout)) out.push({ instance: "layout", fields: ["layout"], limit: MAX_LAYOUT_NODES })
  // Measured before any value is read.
  const fillRecord = p.pocketFills && typeof p.pocketFills === "object" ? p.pocketFills : {}
  const fillCount = Object.keys(fillRecord).length
  const fills = fillCount > MAX_LAYOUT_NODES ? [] : Object.values(fillRecord)
  const tooMany = fillCount > MAX_LAYOUT_NODES || fills.some((f) => {
    const n = Number(f?.countX) * Number(f?.countY)
    return !Number.isFinite(n) || n > MAX_POCKETS
  })
  if (tooMany || (Array.isArray(p.pocketItems) && p.pocketItems.length > MAX_POCKETS)) out.push({ instance: "pockets", fields: ["pocketFills", "pocketItems"], limit: MAX_POCKETS })
  return out
}

function baseplateIssues(p: BaseplateParams): PreflightIssue[] {
  const grid = gridIssue(p.cellsX, p.cellsY, 1)
  if (grid) return [grid]
  const cells = feet(p.cellsX, 1) * feet(p.cellsY, 1)
  const out: PreflightIssue[] = []
  if (Array.isArray(p.offCells) && p.offCells.length > cells) out.push({ instance: "outline", fields: ["offCells"], limit: cells })
  const cuts = (Array.isArray(p.cutsX) ? p.cutsX.length : 0) + (Array.isArray(p.cutsY) ? p.cutsY.length : 0)
  if (cuts > feet(p.cellsX, 1) + feet(p.cellsY, 1)) out.push({ instance: "cuts", fields: ["cutsX", "cutsY"], limit: feet(p.cellsX, 1) + feet(p.cellsY, 1) })
  return out
}

function lidIssues(p: LidParams): PreflightIssue[] {
  const grid = gridIssue(p.cellsX, p.cellsY, p.footDivision)
  return grid ? [grid] : []
}

function drawersIssues(p: DrawersParams): PreflightIssue[] {
  const grid = gridIssue(p.cellsX, p.cellsY, 1)
  if (grid) return [grid]
  const rows = Array.isArray(p.rows) ? p.rows.length : 0
  const columns = typeof p.columns === "number" && Number.isFinite(p.columns) ? p.columns : 0
  if (rows > MAX_DRAWER_ROWS || columns > MAX_DRAWER_COLUMNS) return [{ instance: "drawers", fields: ["rows", "columns"], limit: MAX_DRAWER_ROWS }]
  return []
}

export function preflight(part: StoredPart): PreflightIssue[] {
  if (part.kind === "bin") return binIssues(part.params)
  if (part.kind === "baseplate") return baseplateIssues(part.params)
  if (part.kind === "drawers") return drawersIssues(part.params)
  return lidIssues(part.params)
}
