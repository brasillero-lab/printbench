import { useFrame, useThree } from "@react-three/fiber"
import { useEffect, useLayoutEffect, useMemo, useRef } from "react"
import * as THREE from "three"

import { cutoutOutline3D, dividerWallPlane, outerWallPlane } from "./CutoutOverlay"
import { OverlayLine } from "@/shared/ui/OverlayLine"
import type { FocusOptions } from "./diagnosticsContext"
import type { Bounds3 } from "@/shared/ui/DimensionOverlay"
import { NO_RAYCAST } from "@/shared/ui/Viewport"
import type { BaseplateSummary } from "@/tools/gridfinity/core/assembly"
import { baseplateEnvelope, cellCentre, type BaseplateBuild } from "@/tools/gridfinity/core/baseplate"
import {
  binEnvelope,
  binPockets,
  cavityContext,
  dividerTop,
  plateTop,
  pocketEntity,
  pocketSurface,
  removableIds,
  vaseBodyParams,
  vaseFloorTop,
  type BinParams,
} from "@/tools/gridfinity/core/bin"
import { cutoutShape } from "@/tools/gridfinity/core/cutouts"
import { compartments, walls as listWalls, withIds } from "@/tools/gridfinity/core/layout"
import { lidEnvelope, type LidParams } from "@/tools/gridfinity/core/lid"
import { drawersPlan } from "@/tools/gridfinity/core/drawers"
import { cellIndex } from "@/tools/gridfinity/core/outline"
import { drawableFootprint, partOutline } from "@/tools/gridfinity/core/pockets"
import { PITCH } from "@/tools/gridfinity/core/spec"
import {
  fieldKey,
  type Analysis,
  type DiagnosticRef,
  type EntityRef,
} from "@/tools/gridfinity/core/project/diagnostics"
import { preflight } from "@/tools/gridfinity/core/project/preflight"
import type { PartKind, PartSpec } from "@/tools/gridfinity/worker/protocol"

const HIGHLIGHT_COLORS = {
  error: "#ef4444",
  warning: "#f59e0b",
} as const

const POCKET_OUTLINE_SEGMENTS = 24
/** Pulses, then stays still: the canvas renders on demand. */
export const PULSE_MS = 1200
const RESTING_OPACITY = 0.22

export function highlightPulse(elapsedMs: number): { opacity: number; more: boolean } {
  if (!(elapsedMs < PULSE_MS)) return { opacity: RESTING_OPACITY, more: false }
  return { opacity: 0.14 + 0.14 * (0.5 + 0.5 * Math.sin((elapsedMs / 1000) * 3.8 * 2)), more: true }
}

export interface DiagnosticHighlightState {
  kind: PartKind
  fieldKey: string
  entities: readonly EntityRef[]
  label?: string
  severity: "error" | "warning"
  diagnostic?: DiagnosticRef
}

export function diagnosticHighlightFromFocus(
  kind: PartKind,
  key: string,
  entity: EntityRef | undefined,
  opts: FocusOptions | undefined,
  analysis: Analysis | null
): DiagnosticHighlightState | null {
  if (opts?.highlight === false) return null
  if (opts?.severity || opts?.diagnostic) {
    const entities = opts.entities?.length ? opts.entities : entity ? [entity] : []
    return {
      kind,
      fieldKey: key,
      entities,
      label: opts.label,
      severity: opts.severity ?? "error",
      diagnostic: opts.diagnostic,
    }
  }
  if (!analysis) return null
  const matching = analysis.diagnostics.find(
    (d) =>
      (d.severity === "error" || d.severity === "warning") &&
      d.fields.some((f) => fieldKey(f) === key)
  )
  if (!matching) return null
  const entities = matching.entities.length ? matching.entities : entity ? [entity] : []
  return {
    kind,
    fieldKey: key,
    entities,
    severity: matching.severity === "warning" ? "warning" : "error",
    diagnostic: { rule: matching.rule, instance: matching.instance },
  }
}

export function resolveActiveDiagnosticHighlight(
  current: DiagnosticHighlightState | null,
  kind: PartKind,
  analysis: Analysis | null,
  valid: boolean
): DiagnosticHighlightState | null {
  if (!current || current.kind !== kind || !analysis) return null
  if (current.diagnostic) {
    const stillPresent = analysis.diagnostics.some(
      (d) => d.rule === current.diagnostic!.rule && d.instance === current.diagnostic!.instance
    )
    if (!stillPresent) return null
    if (current.severity === "error" && valid) return null
    return current
  }
  if (current.severity === "error" && valid) return null
  const fieldStillFlagged = analysis.diagnostics.some(
    (d) =>
      (d.severity === "error" || d.severity === "warning") &&
      d.fields.some((f) => fieldKey(f) === current.fieldKey)
  )
  return fieldStillFlagged ? current : null
}

export type DiagnosticHighlightPrimitive =
  | {
      kind: "box"
      center: [number, number, number]
      size: [number, number, number]
      tag?: string
    }
  | {
      kind: "wallSlab"
      center: [number, number, number]
      size: [number, number, number]
      tag?: string
    }
  | {
      kind: "ring"
      points: readonly [number, number, number][]
      z: number
      tag?: string
    }
  | {
      kind: "line"
      points: readonly [number, number, number][]
      tag?: string
    }
  | {
      kind: "footprint"
      loops: readonly (readonly [number, number, number][])[]
      z: number
      tag?: string
    }

export interface BuildDiagnosticHighlightsInput {
  part: PartSpec
  entities: readonly EntityRef[]
  fieldKey: string
  plateSummary?: BaseplateSummary | null
  shownBounds?: Bounds3 | null
}

function rectRing(x0: number, x1: number, y0: number, y1: number, z: number): [number, number, number][] {
  return [
    [x0, y0, z],
    [x1, y0, z],
    [x1, y1, z],
    [x0, y1, z],
    [x0, y0, z],
  ]
}

function rotatedRectRing(
  cx: number,
  cy: number,
  halfW: number,
  halfL: number,
  deg: number,
  z: number
): [number, number, number][] {
  if (!Number.isFinite(deg) || Math.abs(deg) < 1e-6) {
    return rectRing(cx - halfW, cx + halfW, cy - halfL, cy + halfL, z)
  }
  const rad = (deg * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  const corners: [number, number][] = [
    [-halfW, -halfL],
    [halfW, -halfL],
    [halfW, halfL],
    [-halfW, halfL],
    [-halfW, -halfL],
  ]
  return corners.map(([dx, dy]) => [cx + dx * cos - dy * sin, cy + dx * sin + dy * cos, z])
}

function effectiveBinWallThickness(p: BinParams): number {
  const raw = p.vaseMode ? vaseBodyParams(p).wallThickness : p.wallThickness
  return Number.isFinite(raw) && raw > 0 ? raw : 1.4
}

function safeBounds(part: PartSpec, shownBounds?: Bounds3 | null): Bounds3 {
  if (
    shownBounds &&
    shownBounds.min.every(Number.isFinite) &&
    shownBounds.max.every(Number.isFinite) &&
    shownBounds.max[0] > shownBounds.min[0] &&
    shownBounds.max[1] > shownBounds.min[1]
  ) {
    return shownBounds
  }
  let x = 42
  let y = 42
  let z = 20
  try {
    if (part.kind === "bin") {
      const e = binEnvelope(part.params)
      x = e.x
      y = e.y
      z = e.z
    } else if (part.kind === "baseplate") {
      const e = baseplateEnvelope(part.params)
      x = e.x
      y = e.y
      z = e.z
    } else if (part.kind === "lid") {
      const e = lidEnvelope(part.params)
      x = e.x
      y = e.y
      z = e.z
    } else {
      const plan = drawersPlan(part.params)
      x = plan.chestW
      y = plan.chestD
      z = plan.chestH
    }
  } catch {
    // Default bounds when the envelope cannot be computed.
  }
  if (!Number.isFinite(x) || x <= 0) x = 42
  if (!Number.isFinite(y) || y <= 0) y = 42
  if (!Number.isFinite(z) || z <= 0) z = 20
  return {
    min: [-x / 2, -y / 2, 0],
    max: [x / 2, y / 2, z],
  }
}

function buildBinEntityHighlights(
  p: BinParams,
  entities: readonly EntityRef[],
  key: string
): DiagnosticHighlightPrimitive[] {
  const out: DiagnosticHighlightPrimitive[] = []
  const env = binEnvelope(p)
  if (!Number.isFinite(env.x) || !Number.isFinite(env.y) || !Number.isFinite(env.z) || env.x <= 0 || env.y <= 0 || env.z <= 0) {
    return out
  }
  const rawFloorZ = p.vaseMode ? vaseFloorTop(p) : p.floorTop
  const floorZ = Number.isFinite(rawFloorZ) ? Math.min(env.z, Math.max(0, rawFloorZ)) : Math.min(env.z, 7)
  const rawDivZ = dividerTop(p)
  const divZ = Number.isFinite(rawDivZ) ? Math.max(floorZ + 1, rawDivZ) : Math.max(floorZ + 1, env.z)
  const isCutoutField = /cutout|slidingLid/i.test(key)
  const overBudget = preflight({ kind: "bin", params: p }).length > 0

  let ctx: ReturnType<typeof cavityContext> | null = null
  let wallList: ReturnType<typeof listWalls> = []
  let compList: ReturnType<typeof compartments> = []
  let removableSet = new Set<string>()
  if (!overBudget) {
    try {
      ctx = cavityContext(p)
      const layout = withIds(p.layout)
      wallList = listWalls(layout, ctx)
      compList = compartments(layout, ctx)
      removableSet = new Set(removableIds(p))
    } catch {
      // An invalid layout can still highlight an outer side.
    }
  }

  let pocketsCache: ReturnType<typeof binPockets> | null = null
  const getPockets = () => {
    if (pocketsCache !== null) return pocketsCache
    if (overBudget) {
      pocketsCache = []
      return pocketsCache
    }
    try {
      pocketsCache = binPockets(p)
    } catch {
      pocketsCache = []
    }
    return pocketsCache
  }

  for (const entity of entities) {
    if (entity.kind === "side") {
      const side = entity.id
      const t = Math.max(effectiveBinWallThickness(p), 1.4)
      const h = Math.max(1, env.z)
      if (side === "front") {
        out.push({ kind: "wallSlab", center: [0, -env.y / 2 + t / 2, h / 2], size: [env.x, t, h], tag: `side:${side}` })
      } else if (side === "back") {
        out.push({ kind: "wallSlab", center: [0, env.y / 2 - t / 2, h / 2], size: [env.x, t, h], tag: `side:${side}` })
      } else if (side === "left") {
        out.push({ kind: "wallSlab", center: [-env.x / 2 + t / 2, 0, h / 2], size: [t, env.y, h], tag: `side:${side}` })
      } else {
        out.push({ kind: "wallSlab", center: [env.x / 2 - t / 2, 0, h / 2], size: [t, env.y, h], tag: `side:${side}` })
      }
      if (isCutoutField && p.wallCutouts?.[side]?.enabled) {
        try {
          const plane = outerWallPlane(p, side)
          const shape = cutoutShape(plane.cutout, plane.frame, p.wallCutoutAngle)
          const pts = cutoutOutline3D(plane, shape, 0.45)
          if (pts.length >= 2 && pts.every((pt) => pt.every(Number.isFinite))) {
            out.push({ kind: "line", points: pts, tag: `sideCutout:${side}` })
          }
        } catch {
          // The wall slab already highlights the side.
        }
      }
    } else if (entity.kind === "wall") {
      const w = wallList.find((item) => item.id === entity.id)
      if (!w || !Number.isFinite(w.pos) || !Number.isFinite(w.from) || !Number.isFinite(w.to)) continue
      const isPlate = removableSet.has(w.id)
      const rawTop = isPlate ? plateTop(p) : divZ
      const top = Math.max(floorZ + 1, Number.isFinite(rawTop) ? rawTop : divZ)
      const t = Number.isFinite(p.dividerThickness) ? Math.max(p.dividerThickness, 1.2) : 1.2
      const len = Math.max(1, w.to - w.from)
      const h = Math.max(1, top - floorZ)
      const mid = (w.from + w.to) / 2
      const cz = (floorZ + top) / 2
      out.push({
        kind: "wallSlab",
        center: w.axis === "x" ? [w.pos, mid, cz] : [mid, w.pos, cz],
        size: w.axis === "x" ? [t, len, h] : [len, t, h],
        tag: `wall:${w.id}`,
      })
      if (isCutoutField && p.dividerCutouts?.[w.id]?.enabled && ctx) {
        try {
          const plane = dividerWallPlane(p, w, ctx, isPlate)
          const shape = cutoutShape(plane.cutout, plane.frame, p.wallCutoutAngle)
          const pts = cutoutOutline3D(plane, shape, 0)
          if (pts.length >= 2 && pts.every((pt) => pt.every(Number.isFinite))) {
            out.push({ kind: "line", points: pts, tag: `wallCutout:${w.id}` })
          }
        } catch {
          // The wall slab already highlights the divider.
        }
      }
    } else if (entity.kind === "compartment") {
      const c = compList.find((item) => item.id === entity.id)
      if (
        !c ||
        !Number.isFinite(c.rect.x0) ||
        !Number.isFinite(c.rect.x1) ||
        !Number.isFinite(c.rect.y0) ||
        !Number.isFinite(c.rect.y1)
      ) {
        continue
      }
      const top = Math.max(floorZ + 1, divZ)
      const w = Math.max(0.5, c.rect.x1 - c.rect.x0)
      const d = Math.max(0.5, c.rect.y1 - c.rect.y0)
      out.push({
        kind: "box",
        center: [(c.rect.x0 + c.rect.x1) / 2, (c.rect.y0 + c.rect.y1) / 2, (floorZ + top) / 2],
        size: [w, d, Math.max(1, top - floorZ)],
        tag: `compartment:${c.id}`,
      })
      out.push({
        kind: "ring",
        points: rectRing(c.rect.x0, c.rect.x1, c.rect.y0, c.rect.y1, top + 0.35),
        z: top + 0.35,
        tag: `compartmentRing:${c.id}`,
      })
    } else if (entity.kind === "pocket") {
      const rawSurface = pocketSurface(p)
      const z = (Number.isFinite(rawSurface) ? rawSurface : floorZ) + 0.35
      const matches = getPockets().filter((q) => pocketEntity(q) === entity.id)
      if (matches.length > 0) {
        const loops: [number, number, number][][] = []
        for (const q of matches) {
          // An invalid draft (e.g. 2³² polygon sides) has no footprint: the ring fallback below draws it.
          for (const part of drawableFootprint(q) ?? []) {
            const poly = partOutline(part, 0, POCKET_OUTLINE_SEGMENTS)
            if (poly.length >= 2) {
              loops.push([...poly, poly[0]].map(([x, y]) => [x, y, z] as [number, number, number]))
            }
          }
        }
        if (loops.length > 0) {
          out.push({ kind: "footprint", loops, z, tag: `pocket:${entity.id}` })
          continue
        }
      }
      if (entity.id.startsWith("fill:")) {
        const compId = entity.id.slice(5)
        const c = compList.find((item) => item.id === compId)
        if (
          c &&
          Number.isFinite(c.rect.x0) &&
          Number.isFinite(c.rect.x1) &&
          Number.isFinite(c.rect.y0) &&
          Number.isFinite(c.rect.y1)
        ) {
          out.push({
            kind: "ring",
            points: rectRing(c.rect.x0, c.rect.x1, c.rect.y0, c.rect.y1, z),
            z,
            tag: `pocket:${entity.id}`,
          })
        }
      } else {
        const item = (p.pocketItems ?? []).find((it) => it.id === entity.id)
        if (item && Number.isFinite(item.x) && Number.isFinite(item.y)) {
          const rawW = Number.isFinite(item.width) && item.width > 0 ? item.width : 10
          const rawL =
            item.shape === "circle" || item.shape === "polygon"
              ? rawW
              : Number.isFinite(item.length) && item.length > 0
                ? item.length
                : rawW
          const clearance = Number.isFinite(item.clearance) && item.clearance > 0 ? item.clearance : 0
          const halfW = Math.max(2, (rawW + clearance) / 2)
          const halfL = Math.max(2, (rawL + clearance) / 2)
          out.push({
            kind: "ring",
            points: rotatedRectRing(item.x, item.y, halfW, halfL, item.rotation, z),
            z,
            tag: `pocket:${entity.id}`,
          })
        }
      }
    }
  }
  return out
}

function buildBaseplateEntityHighlights(
  p: BaseplateBuild,
  entities: readonly EntityRef[],
  plateSummary: BaseplateSummary | null | undefined
): DiagnosticHighlightPrimitive[] {
  const out: DiagnosticHighlightPrimitive[] = []
  const env = baseplateEnvelope(p)
  if (!Number.isFinite(env.z) || env.z <= 0 || preflight({ kind: "baseplate", params: p }).length > 0) return out
  const h = Math.max(1, env.z)
  const plan = plateSummary?.plan
  const seams = plateSummary?.joints.ctx.seams ?? []

  for (const entity of entities) {
    if (entity.kind === "cell") {
      if (
        !Number.isInteger(entity.x) ||
        !Number.isInteger(entity.y) ||
        entity.x < 0 ||
        entity.y < 0 ||
        entity.x >= p.cellsX ||
        entity.y >= p.cellsY
      ) {
        continue
      }
      const idx = cellIndex(p, entity.x, entity.y)
      const [cx, cy] = cellCentre(p, idx)
      out.push({
        kind: "box",
        center: [cx, cy, h / 2],
        size: [PITCH - 0.5, PITCH - 0.5, h + 0.4],
        tag: `cell:${entity.x},${entity.y}`,
      })
    } else if (entity.kind === "piece") {
      const piece = plan?.pieces.find((pc) => String(pc.number) === entity.id)
      if (!piece || !plan) continue
      out.push({
        kind: "box",
        center: [(piece.x0 + piece.x1) / 2, (piece.y0 + piece.y1) / 2, h / 2],
        size: [Math.max(1, piece.x1 - piece.x0), Math.max(1, piece.y1 - piece.y0), h + 0.4],
        tag: `piece:${entity.id}`,
      })
    } else if (entity.kind === "seam") {
      const parts = entity.id.split("-")
      if (parts.length !== 2) continue
      const aNum = Number(parts[0])
      const bNum = Number(parts[1])
      if (!Number.isInteger(aNum) || !Number.isInteger(bNum)) continue
      const seam = seams.find(
        (s) => (s.a.number === aNum && s.b.number === bNum) || (s.a.number === bNum && s.b.number === aNum)
      )
      if (!seam || !plan) continue
      const mid = (seam.from + seam.to) / 2
      const len = Math.max(1, seam.to - seam.from)
      const band = 2.6
      out.push({
        kind: "wallSlab",
        center: seam.axis === "x" ? [seam.at, mid, h / 2] : [mid, seam.at, h / 2],
        size: seam.axis === "x" ? [band, len, h + 0.8] : [len, band, h + 0.8],
        tag: `seam:${entity.id}`,
      })
      const lineZ = h + 0.7
      out.push({
        kind: "line",
        points:
          seam.axis === "x"
            ? [
                [seam.at, seam.from, lineZ],
                [seam.at, seam.to, lineZ],
              ]
            : [
                [seam.from, seam.at, lineZ],
                [seam.to, seam.at, lineZ],
              ],
        tag: `seamLine:${entity.id}`,
      })
    }
  }
  return out
}

function buildLidEntityHighlights(p: LidParams, entities: readonly EntityRef[]): DiagnosticHighlightPrimitive[] {
  const out: DiagnosticHighlightPrimitive[] = []
  if (!Number.isFinite(p.cellsX) || !Number.isFinite(p.cellsY) || p.cellsX <= 0 || p.cellsY <= 0) return out
  const env = lidEnvelope(p)
  if (!Number.isFinite(env.z) || env.z <= 0) return out
  const h = Math.max(1, env.z)
  for (const entity of entities) {
    if (entity.kind !== "cell") continue
    if (
      !Number.isInteger(entity.x) ||
      !Number.isInteger(entity.y) ||
      entity.x < 0 ||
      entity.y < 0 ||
      entity.x >= Math.ceil(p.cellsX) ||
      entity.y >= Math.ceil(p.cellsY)
    ) {
      continue
    }
    const sx = Math.min(1, p.cellsX - entity.x)
    const sy = Math.min(1, p.cellsY - entity.y)
    if (sx <= 1e-6 || sy <= 1e-6) continue
    const cx = (-PITCH * p.cellsX) / 2 + (entity.x + sx / 2) * PITCH
    const cy = (-PITCH * p.cellsY) / 2 + (entity.y + sy / 2) * PITCH
    out.push({
      kind: "box",
      center: [cx, cy, h / 2],
      size: [Math.max(1, PITCH * sx - 0.5), Math.max(1, PITCH * sy - 0.5), h + 0.4],
      tag: `cell:${entity.x},${entity.y}`,
    })
  }
  return out
}

function buildFallbackHighlights(
  part: PartSpec,
  key: string,
  shownBounds?: Bounds3 | null
): DiagnosticHighlightPrimitive[] {
  const bounds = safeBounds(part, shownBounds)
  const [x0, y0, z0] = bounds.min
  const [x1, y1, z1] = bounds.max
  const cx = (x0 + x1) / 2
  const cy = (y0 + y1) / 2
  const sx = Math.max(1, x1 - x0)
  const sy = Math.max(1, y1 - y0)
  const sz = Math.max(1, z1 - z0)
  const lower = key.toLowerCase()

  if (
    lower.includes("floor") ||
    lower.includes("weight") ||
    lower.includes("bottomtext") ||
    lower.includes("magnet") ||
    lower.includes("screw") ||
    lower.includes("thumbscrew") ||
    lower.includes("foot")
  ) {
    let floorZ = z0 + Math.min(2, sz * 0.25)
    let inset = 0
    if (part.kind === "bin") {
      const f = part.params.vaseMode ? vaseFloorTop(part.params) : part.params.floorTop
      if (Number.isFinite(f)) floorZ = Math.min(z1, Math.max(z0 + 0.6, f))
      inset = Math.min(effectiveBinWallThickness(part.params), Math.min(sx, sy) * 0.25)
    }
    const rx0 = x0 + inset
    const rx1 = x1 - inset
    const ry0 = y0 + inset
    const ry1 = y1 - inset
    return [
      {
        kind: "box",
        center: [cx, cy, floorZ],
        size: [Math.max(1, rx1 - rx0), Math.max(1, ry1 - ry0), 1.2],
        tag: "fallback:floor",
      },
      {
        kind: "ring",
        points: rectRing(rx0, rx1, ry0, ry1, floorZ + 0.65),
        z: floorZ + 0.65,
        tag: "fallback:floorRing",
      },
    ]
  }

  if (
    lower.includes("lip") ||
    lower.includes("slidinglid") ||
    lower.includes("plateheadroom") ||
    lower.includes("tab") ||
    lower.includes("top") ||
    lower.includes("receiver")
  ) {
    const topZ = z1 + 0.25
    const rimH = Math.min(3, Math.max(1.2, sz * 0.15))
    return [
      {
        kind: "box",
        center: [cx, cy, z1 - rimH / 2],
        size: [sx, sy, rimH],
        tag: "fallback:top",
      },
      {
        kind: "ring",
        points: rectRing(x0, x1, y0, y1, topZ),
        z: topZ,
        tag: "fallback:topRing",
      },
    ]
  }

  if (
    lower.includes("wall") ||
    lower.includes("vase") ||
    lower.includes("cutout") ||
    lower.includes("divider")
  ) {
    const t = part.kind === "bin" ? Math.max(effectiveBinWallThickness(part.params), 1.4) : 1.6
    const cz = (z0 + z1) / 2
    const topZ = z1
    return [
      { kind: "wallSlab", center: [cx, y0 + t / 2, cz], size: [sx, t, sz], tag: "fallback:wallFront" },
      { kind: "wallSlab", center: [cx, y1 - t / 2, cz], size: [sx, t, sz], tag: "fallback:wallBack" },
      { kind: "wallSlab", center: [x0 + t / 2, cy, cz], size: [t, sy, sz], tag: "fallback:wallLeft" },
      { kind: "wallSlab", center: [x1 - t / 2, cy, cz], size: [t, sy, sz], tag: "fallback:wallRight" },
      { kind: "ring", points: rectRing(x0, x1, y0, y1, topZ + 0.3), z: topZ + 0.3, tag: "fallback:wallRing" },
    ]
  }

  return [
    {
      kind: "box",
      center: [cx, cy, (z0 + z1) / 2],
      size: [sx, sy, sz],
      tag: "fallback:bounds",
    },
    {
      kind: "ring",
      points: rectRing(x0, x1, y0, y1, z1 + 0.3),
      z: z1 + 0.3,
      tag: "fallback:boundsRing",
    },
  ]
}

export function buildDiagnosticHighlights(input: BuildDiagnosticHighlightsInput): DiagnosticHighlightPrimitive[] {
  const { part, entities, fieldKey: key, plateSummary, shownBounds } = input
  let out: DiagnosticHighlightPrimitive[] = []
  if (entities.length > 0) {
    if (part.kind === "bin") {
      out = buildBinEntityHighlights(part.params, entities, key)
    } else if (part.kind === "baseplate") {
      out = buildBaseplateEntityHighlights(part.params, entities, plateSummary)
    } else if (part.kind === "lid") {
      out = buildLidEntityHighlights(part.params, entities)
    }
  }
  if (out.length === 0) {
    out = buildFallbackHighlights(part, key, shownBounds)
  }
  return out
}

function WireBox({
  center,
  size,
  color,
}: {
  center: [number, number, number]
  size: [number, number, number]
  color: string
}) {
  const [sx, sy, sz] = size
  const edgesGeometry = useMemo(() => {
    const box = new THREE.BoxGeometry(sx, sy, sz)
    const edges = new THREE.EdgesGeometry(box)
    box.dispose()
    return edges
  }, [sx, sy, sz])

  useEffect(() => () => edgesGeometry.dispose(), [edgesGeometry])

  return (
    <group position={center}>
      <mesh renderOrder={20} raycast={NO_RAYCAST}>
        <boxGeometry args={size} />
        <meshBasicMaterial
          color={color}
          transparent
          opacity={0.2}
          depthTest={false}
          depthWrite={false}
          toneMapped={false}
        />
      </mesh>
      <lineSegments geometry={edgesGeometry} renderOrder={21} raycast={NO_RAYCAST}>
        <lineBasicMaterial color={color} transparent opacity={0.95} depthTest={false} depthWrite={false} toneMapped={false} />
      </lineSegments>
    </group>
  )
}

interface OverlayProps {
  part: PartSpec
  highlight: DiagnosticHighlightState | null
  plateSummary?: BaseplateSummary | null
  shownBounds?: Bounds3 | null
}

function disableGroupRaycast(group: THREE.Group | null): void {
  if (!group) return
  group.traverse((obj) => {
    obj.raycast = NO_RAYCAST
  })
}

function updateGroupPulseOpacity(group: THREE.Group | null, opacity: number): void {
  if (!group) return
  group.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.material instanceof THREE.MeshBasicMaterial) {
      obj.material.opacity = opacity
    }
  })
}

export function DiagnosticHighlightOverlay({
  part,
  highlight,
  plateSummary,
  shownBounds,
}: OverlayProps) {
  const invalidate = useThree((s) => s.invalidate)
  const groupRef = useRef<THREE.Group>(null)

  const primitives = useMemo(() => {
    if (!highlight || highlight.kind !== part.kind) return []
    return buildDiagnosticHighlights({
      part,
      entities: highlight.entities,
      fieldKey: highlight.fieldKey,
      plateSummary,
      shownBounds,
    })
  }, [part, highlight, plateSummary, shownBounds])

  // Descendants too, including drei Line2.
  useLayoutEffect(() => {
    disableGroupRaycast(groupRef.current)
  }, [primitives])

  const pulseStart = useRef<number | null>(null)
  useEffect(() => {
    if (primitives.length === 0) return
    pulseStart.current = null
    invalidate()
  }, [primitives, invalidate])

  useFrame(({ clock }) => {
    if (primitives.length === 0) return
    const now = clock.getElapsedTime() * 1000
    pulseStart.current ??= now
    const { opacity, more } = highlightPulse(now - pulseStart.current)
    updateGroupPulseOpacity(groupRef.current, opacity)
    if (more) invalidate()
  })

  if (!highlight || primitives.length === 0) return null

  const color = HIGHLIGHT_COLORS[highlight.severity]

  return (
    <group ref={groupRef}>
      {primitives.map((prim, idx) => {
        const key = `${prim.kind}:${prim.tag ?? idx}:${idx}`
        if (prim.kind === "box" || prim.kind === "wallSlab") {
          return <WireBox key={key} center={prim.center} size={prim.size} color={color} />
        }
        if (prim.kind === "ring" || prim.kind === "line") {
          return (
            <OverlayLine
              key={key}
              points={prim.points as [number, number, number][]}
              color={color}
              lineWidth={3}
              depthTest={false}
              renderOrder={21}
            />
          )
        }
        return (
          <group key={key}>
            {prim.loops.map((loop, lIdx) => (
              <OverlayLine
                key={lIdx}
                points={loop as [number, number, number][]}
                color={color}
                lineWidth={3}
                depthTest={false}
                renderOrder={21}
              />
            ))}
          </group>
        )
      })}
    </group>
  )
}
