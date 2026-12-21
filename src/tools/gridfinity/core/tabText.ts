import type { Manifold, ManifoldToplevel, Vec2 } from "manifold-3d"

import { formatMm } from "@/shared/format"
import type { Scope } from "@/shared/geometry/scope"
import type { Resolution } from "@/shared/geometry/shapes"
import { FONT_IDS, FONT_LABELS, capHeightUnits, getFont, type FontId } from "@/shared/text/fonts"
import { blockContours, layoutText, missingChars, type TextBlock } from "@/shared/text/layout"
import { strokeUnits } from "@/shared/text/outline"
import { TEXT_AUTO_MAX_SIZE, TEXT_MIN_STROKE } from "./conventions"
import type { WallSide } from "./cutouts"
import type { Rect } from "./layout"
import { partGap, type Part } from "./pockets"

/**
 * Label text is read from above (not mirrored), the letter tops towards the wall the tab hangs on. Raised text is a
 * shallow pocket round the line less the letters, so the letter tops stay at the tab top and the bin is a subset of
 * the blank one.
 */

export type TabTextMode = "engraved" | "raised"
export const TAB_TEXT_MODES: readonly TabTextMode[] = ["engraved", "raised"]

export interface TabTextSettings {
  font: FontId
  /** Cap height, mm; 0 = automatic, the largest that fits up to TEXT_AUTO_MAX_SIZE. */
  size: number
  mode: TabTextMode
  /** mm, engraved mode only. */
  depth: number
  /** mm, the pocket's depth round the letters; raised mode only. */
  relief: number
  /** mm, ink box to pocket rim; raised mode only. */
  gap: number
}

export const tabTextCutDepth = (s: Pick<TabTextSettings, "mode" | "depth" | "relief">): number => (s.mode === "raised" ? s.relief : s.depth)

/** Bin coordinates, mm. */
export interface TabTextRegion {
  compartmentId: string
  index: number
  side: WallSide
  rect: Rect
  /**
   * Already shrunk by the minimum wall and the corner faceting. `open` holds for the front half (y < 0); `openBack`
   * for the back half, where a sliding lid's rails may stand further in.
   */
  open: RoundedOpen
  openBack: RoundedOpen
  zTop: number
  depth: TabDepthContext
}

export interface TabDepthContext {
  section: Omit<TabSection, "zTop" | "front">
  /** Along the axis across the tab: Y for back/front tabs, X for left/right. */
  face: number
  /** The floor top, or the minimum wall over a lite floor; `why` is pt-BR. */
  floor: { z: number; why: string }
  /** Cuts from below; the engraving keeps the minimum wall over each one within the minimum wall of the ink in XY. */
  cuts: { part: Part; top: number; name: string }[]
}

export interface RoundedOpen {
  hx: number
  hy: number
  r: number
}

/** "tab": the material to the tab's front face, underside or floor; "below": a level under the tab (`why`, pt-BR). */
export interface TabDepthLimit {
  max: number
  kind: "tab" | "below"
  why?: string
}

/**
 * Tab frame: u from the front face towards the mounting wall, z up. `floor` null means a lite floor (hollow under the
 * support). `front` is how far the ink may come to the front face.
 */
export interface TabSection {
  zTop: number
  edge: number
  angle: number
  floor: number | null
  front: number
}

export interface TabTextLabel {
  compartmentId: string
  index: number
  side: WallSide
  text: string
  font: FontId
  size: number
  auto: boolean
  maxSize: number
  /** Centred on its ink box; reading frame x right, y up. */
  block: TextBlock
  centre: Vec2
  stroke: number
  zTop: number
  mode: TabTextMode
  /** mm below zTop: the engraving depth, or the raised letters' height. */
  depth: number
  /** Raised: the ink box grown by `gap`, in bin coordinates; null when engraved. */
  pocket: Rect | null
  /** mm; 0 when engraved. */
  gap: number
}

export interface TabTextIssue {
  /** "missing" | "fit" | "area": the compartment's text; "stroke" | "omitted": notes; the rest: a setting, or too deep with a compartment. */
  kind: "font" | "size" | "mode" | "depth" | "relief" | "gap" | "missing" | "fit" | "area" | "stroke" | "omitted"
  compartmentId?: string
  index?: number
  text: string
  /** mm: the size that fits, or the depth (relief) that leaves the wall. */
  max?: number
  relief?: { at: number; limit: TabDepthLimit }
  /** One relief that clears every such error, verified on the whole bin (0 when none does). */
  all?: number
  /** Verified; 0 when none does. */
  reliefMax?: number
}

export interface TabTextPlan {
  labels: TabTextLabel[]
  errors: TabTextIssue[]
  notes: TabTextIssue[]
}

const EPS = 1e-6

const fmt = (v: number, digits = 2) => formatMm(v, digits)
const quoted = (chars: string[]) => chars.map((c) => `“${c}”`).join(", ")

export function halfExtents(side: WallSide, w: number, h: number): [number, number] {
  return side === "front" || side === "back" ? [w / 2, h / 2] : [h / 2, w / 2]
}

export function largestFreeRect(base: Rect, obstacles: readonly Rect[]): Rect {
  const hits = obstacles.filter((o) => o.x0 < base.x1 && base.x0 < o.x1 && o.y0 < base.y1 && base.y0 < o.y1)
  if (!hits.length || !(base.x1 > base.x0 && base.y1 > base.y0)) return base
  const cuts = (lo: number, hi: number, vals: number[]) => [...new Set([lo, hi, ...vals.filter((v) => v > lo && v < hi)])].sort((a, b) => a - b)
  const xs = cuts(base.x0, base.x1, hits.flatMap((o) => [o.x0, o.x1]))
  const ys = cuts(base.y0, base.y1, hits.flatMap((o) => [o.y0, o.y1]))
  let best: Rect = { x0: base.x0, x1: base.x0, y0: base.y0, y1: base.y0 }
  let area = 0
  for (let i = 0; i < xs.length; i++) {
    for (let j = i + 1; j < xs.length; j++) {
      for (let k = 0; k < ys.length; k++) {
        for (let l = k + 1; l < ys.length; l++) {
          const r = { x0: xs[i], x1: xs[j], y0: ys[k], y1: ys[l] }
          const a = (r.x1 - r.x0) * (r.y1 - r.y0)
          if (a <= area + EPS) continue
          if (hits.some((o) => o.x0 < r.x1 - EPS && r.x0 < o.x1 - EPS && o.y0 < r.y1 - EPS && r.y0 < o.y1 - EPS)) continue
          best = r
          area = a
        }
      }
    }
  }
  return best
}

function inRounded(x: number, y: number, o: TabTextRegion["open"]): boolean {
  const u = Math.abs(x)
  const v = Math.abs(y)
  if (u > o.hx + EPS || v > o.hy + EPS) return false
  const du = u - (o.hx - o.r)
  const dv = v - (o.hy - o.r)
  return du <= 0 || dv <= 0 || Math.hypot(du, dv) <= o.r + EPS
}

export function boxFitsRegion(region: TabTextRegion, ax: number, ay: number): boolean {
  const { rect } = region
  const cx = (rect.x0 + rect.x1) / 2
  const cy = (rect.y0 + rect.y1) / 2
  if (!(cx - ax >= rect.x0 - EPS && cx + ax <= rect.x1 + EPS && cy - ay >= rect.y0 - EPS && cy + ay <= rect.y1 + EPS)) return false
  return [-1, 1].every((sx) =>
    [-1, 1].every((sy) => {
      const y = cy + sy * ay
      return inRounded(cx + sx * ax, y, y > 0 ? region.openBack : region.open)
    })
  )
}

function segmentDistance(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax
  const dz = bz - az
  const len = dx * dx + dz * dz
  const t = len > 0 ? Math.min(1, Math.max(0, ((px - ax) * dx + (pz - az) * dz) / len)) : 0
  return Math.hypot(px - (ax + t * dx), pz - (az + t * dz))
}

/**
 * The true distance to the air from the engraving's front-bottom corner, perpendicular to the sloped underside where
 * that is nearest (at 36° the vertical height overstates it by 1.24). Every other point of the engraving is farther.
 * −1 once the corner leaves the material.
 */
export function engravingClearance(s: TabSection, depth: number): number {
  const u = s.front
  const z = s.zTop - depth
  const zEdge = s.zTop - s.edge
  const a = (s.angle * Math.PI) / 180
  const tan = Math.tan(a)
  const line = zEdge - u * tan
  if (z < line - EPS || (s.floor !== null && z < s.floor - EPS)) return -1
  const FAR = 1e4
  if (s.floor === null) {
    return Math.min(segmentDistance(u, z, 0, s.zTop, 0, -FAR), segmentDistance(u, z, 0, zEdge, FAR * Math.cos(a), zEdge - FAR * Math.sin(a)))
  }
  const uc = tan > 0 ? (zEdge - s.floor) / tan : FAR
  return Math.min(segmentDistance(u, z, 0, s.zTop, 0, s.floor), segmentDistance(u, z, 0, zEdge, uc, s.floor), segmentDistance(u, z, 0, s.floor, uc, s.floor))
}

/**
 * The clearance only shrinks as the engraving deepens, so step down, then bisect the last step.
 * Default tab (edge 1.2, 36°), ink 0.9 from the front face: 1.2 + 0.9 · tan 36° − 0.9 / cos 36° = 0.741.
 */
export function engravingMaxDepth(s: TabSection, minWall: number, cap: number): number {
  const ok = (d: number) => engravingClearance(s, d) >= minWall - EPS
  if (!(cap > 0) || !ok(0)) return 0
  if (ok(cap)) return cap
  const step = 0.05
  let lo = 0
  while (lo + step < cap && ok(lo + step)) lo += step
  let hi = Math.min(cap, lo + step)
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2
    if (ok(mid)) lo = mid
    else hi = mid
  }
  return lo
}

export function inkFrontDistance(side: WallSide, face: number, ink: Rect): number {
  return side === "back" ? ink.y0 - face : side === "front" ? face - ink.y1 : side === "left" ? face - ink.x1 : ink.x0 - face
}

/** Exact for the ink: every polygon of the line lies in its box (curve extremes), at both resolutions. */
export function tabDepthLimit(region: TabTextRegion, ink: Rect, minWall: number): TabDepthLimit {
  const c = region.depth
  let z = c.floor.z
  let why = c.floor.why
  const box: Part = { core: [[ink.x0, ink.y0], [ink.x1, ink.y0], [ink.x1, ink.y1], [ink.x0, ink.y1]], r: 0 }
  for (const h of c.cuts) {
    if (h.top + minWall > z + 1e-9 && partGap(h.part, box) < minWall - 1e-9) {
      z = h.top + minWall
      why = `deixaria menos de ${fmt(minWall)} sobre ${h.name} (topo em z = ${fmt(h.top)})`
    }
  }
  const cap = region.zTop - z
  const front = inkFrontDistance(region.side, c.face, ink)
  const max = engravingMaxDepth({ ...c.section, zTop: region.zTop, front }, minWall, cap)
  return max >= cap - 1e-9 ? { max: Math.max(0, cap), kind: "below", why } : { max, kind: "tab" }
}

export function inkRect(region: TabTextRegion, block: TextBlock): Rect {
  const { box } = block
  const [ax, ay] = halfExtents(region.side, 2 * Math.max(-box.x0, box.x1), 2 * Math.max(-box.y0, box.y1))
  const cx = (region.rect.x0 + region.rect.x1) / 2
  const cy = (region.rect.y0 + region.rect.y1) / 2
  return { x0: cx - ax, x1: cx + ax, y0: cy - ay, y1: cy + ay }
}

/** A single line scales linearly with the size. */
const unitCache = new Map<string, { w: number; h: number }>()
function unitBox(font: FontId, text: string): { w: number; h: number } {
  const key = `${font}|${text}`
  let hit = unitCache.get(key)
  if (!hit) {
    const { box } = layoutText(font, [text], 1, "center")
    hit = { w: box.x1 - box.x0, h: box.y1 - box.y0 }
    if (unitCache.size > 512) unitCache.clear()
    unitCache.set(key, hit)
  }
  return hit
}

const blockCache = new Map<string, TextBlock>()
function blockAt(font: FontId, text: string, size: number): TextBlock {
  const key = `${font}|${size}|${text}`
  let hit = blockCache.get(key)
  if (!hit) {
    hit = layoutText(font, [text], size, "center")
    if (blockCache.size > 512) blockCache.clear()
    blockCache.set(key, hit)
  }
  return hit
}

function sizeFits(region: TabTextRegion, unit: { w: number; h: number }, s: number, gap: number): boolean {
  const [ax, ay] = halfExtents(region.side, unit.w * s, unit.h * s)
  return boxFitsRegion(region, ax + gap, ay + gap)
}

function largestSize(region: TabTextRegion, unit: { w: number; h: number }, gap: number): number {
  const fits = (s: number) => sizeFits(region, unit, s, gap)
  if (fits(TEXT_AUTO_MAX_SIZE)) return TEXT_AUTO_MAX_SIZE
  let lo = 0
  let hi = TEXT_AUTO_MAX_SIZE
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2
    if (fits(mid)) lo = mid
    else hi = mid
  }
  return lo
}

/** `regionKey`, when given, must be exactly JSON.stringify(region). */
export function planTabTexts(s: TabTextSettings, entries: readonly { region: TabTextRegion; regionKey?: string; text: string }[], minWall: number): TabTextPlan {
  const plan: TabTextPlan = { labels: [], errors: [], notes: [] }
  if (!entries.length) return plan
  const { errors, notes } = plan
  if (!FONT_IDS.includes(s.font)) errors.push({ kind: "font", text: "Fonte da etiqueta inválida." })
  if (!(Number.isFinite(s.size) && s.size >= 0)) errors.push({ kind: "size", text: "A altura das letras da etiqueta não pode ser negativa (0 = automático)." })
  if (!TAB_TEXT_MODES.includes(s.mode)) errors.push({ kind: "mode", text: "Estilo do texto da etiqueta inválido." })
  else if (s.mode === "engraved" && !(Number.isFinite(s.depth) && s.depth > 0)) errors.push({ kind: "depth", text: "A profundidade da gravação da etiqueta deve ser maior que 0." })
  else if (s.mode === "raised" && !(Number.isFinite(s.relief) && s.relief > 0)) errors.push({ kind: "relief", text: "A altura do relevo da etiqueta deve ser maior que 0." })
  if (s.mode === "raised" && !(Number.isFinite(s.gap) && s.gap >= 0)) errors.push({ kind: "gap", text: "A folga em volta das letras da etiqueta deve ser um número ≥ 0." })
  if (errors.length) return plan
  for (const { region, regionKey, text } of entries) {
    const key = `${JSON.stringify([s, text, minWall])}${regionKey ?? JSON.stringify(region)}`
    let one = labelPlans.get(key)
    if (!one) {
      one = planLabel(s, region, text, minWall)
      if (labelPlans.size > 512) labelPlans.clear()
      labelPlans.set(key, one)
    }
    plan.labels.push(...one.labels)
    errors.push(...one.errors)
    notes.push(...one.notes)
  }
  return plan
}

const labelPlans = new Map<string, TabTextPlan>()

function planLabel(s: TabTextSettings, region: TabTextRegion, text: string, minWall: number): TabTextPlan {
  const out: TabTextPlan = { labels: [], errors: [], notes: [] }
  const auto = s.size === 0
  const n = region.index
  const id = region.compartmentId
  const missing = missingChars(s.font, text)
  if (missing.length) {
    out.errors.push({
      kind: "missing",
      compartmentId: id,
      index: n,
      text: `Compartimento ${n}: a fonte ${FONT_LABELS[s.font]} não tem ${missing.length > 1 ? "os caracteres" : "o caractere"} ${quoted(missing)}; tire-${missing.length > 1 ? "os" : "o"} do texto da etiqueta.`,
    })
    return out
  }
  const unit = unitBox(s.font, text)
  if (!(unit.w > 0 && unit.h > 0)) return out
  const raised = s.mode === "raised"
  const gap = raised ? s.gap : 0
  const maxSize = largestSize(region, unit, gap)
  if (maxSize < 1e-3) {
    out.errors.push({
      kind: "area",
      compartmentId: id,
      index: n,
      text: `Compartimento ${n}: a etiqueta não tem área livre para o texto (a ${fmt(minWall)} da borda, do lip e das placas). Tire o texto ou aumente a etiqueta.`,
    })
    return out
  }
  const fixedFits = auto || sizeFits(region, unit, s.size, gap)
  if (!fixedFits) {
    const max = Math.floor(maxSize * 10 + 1e-6) / 10
    out.errors.push({
      kind: "fit",
      compartmentId: id,
      index: n,
      max,
      text:
        max > 0
          ? `Compartimento ${n}: o texto não cabe na etiqueta. Encurte o texto ou use até ${fmt(max, 1)}.`
          : `Compartimento ${n}: o texto não cabe na etiqueta nem com letras de ${fmt(0.1, 1)}. Encurte o texto ou use o tamanho automático.`,
    })
    return out
  }
  const size = auto ? maxSize : s.size
  // The size never depends on the depth, so one depth (the least maximum) clears every compartment's error.
  const block = blockAt(s.font, text, size)
  const ink = inkRect(region, block)
  const pocket = raised ? grow(ink, gap) : null
  const lim = tabDepthLimit(region, pocket ?? ink, minWall)
  if (raised && s.relief > lim.max + EPS) {
    const max = Math.floor(lim.max * 100 + 1e-6) / 100
    out.errors.push({ kind: "relief", compartmentId: id, index: n, max, relief: { at: s.relief, limit: lim }, text: reliefIssueText(n, s.relief, max, lim, minWall) })
    return out
  }
  if (!raised && s.depth > lim.max + EPS) {
    const max = Math.floor(lim.max * 100 + 1e-6) / 100
    const why =
      lim.kind === "tab"
        ? `deixaria menos de ${fmt(minWall)} de material entre as letras e a borda frontal ou o apoio inclinado da etiqueta`
        : lim.why
    const fix = lim.kind === "tab" ? "aumente a borda frontal da etiqueta, use letras menores ou tire o texto" : "tire o texto"
    out.errors.push({
      kind: "depth",
      compartmentId: id,
      index: n,
      max,
      text: `Compartimento ${n}: gravação de ${fmt(s.depth)} na etiqueta ${why}; ${max > 0 ? `use até ${fmt(max)}` : fix}.`,
    })
    return out
  }
  const font = getFont(s.font)
  const stroke = (strokeUnits(s.font) * size) / capHeightUnits(font)
  if (stroke < TEXT_MIN_STROKE) {
    out.notes.push({
      kind: "stroke",
      compartmentId: id,
      index: n,
      text: `Compartimento ${n}: traço das letras da etiqueta ≈ ${fmt(stroke)}, menos que um perímetro (${fmt(TEXT_MIN_STROKE)} com bico de 0,4); pode não aparecer na impressão. Encurte o texto ou aumente a etiqueta.`,
    })
  }
  const { rect } = region
  out.labels.push({
    compartmentId: id,
    index: n,
    side: region.side,
    text,
    font: s.font,
    size,
    auto,
    maxSize,
    block,
    centre: [(rect.x0 + rect.x1) / 2, (rect.y0 + rect.y1) / 2],
    stroke,
    zTop: region.zTop,
    mode: s.mode,
    depth: tabTextCutDepth(s),
    pocket,
    gap,
  })
  return out
}

const grow = (r: Rect, d: number): Rect => ({ x0: r.x0 - d, x1: r.x1 + d, y0: r.y0 - d, y1: r.y1 + d })

/** `max` 0: no relief works there, so the message lists the fixes that can help. */
export function reliefIssueText(n: number, relief: number, max: number, lim: TabDepthLimit, minWall: number): string {
  const why =
    lim.kind === "tab" ? `deixaria menos de ${fmt(minWall)} de material entre o rebaixo em volta das letras e a borda frontal ou o apoio inclinado da etiqueta` : lim.why
  const fix =
    max > 0
      ? `Use até ${fmt(max)}.`
      : lim.kind === "tab"
        ? "Aumente a borda frontal da etiqueta, use letras menores ou o texto “Gravado”."
        : "Encurte o texto ou use o texto “Gravado”."
  return `Compartimento ${n}: o relevo de ${fmt(relief)} na etiqueta ${why}. ${fix}`
}

/** At a lower relief the recess band no longer reaches what stands in it (a boss, a scoop, the lip's chamfer). */
export function reliefFitText(e: TabTextIssue, relief: number, max: number, minWall: number): string {
  const n = e.index!
  const lower = max > 0 ? `um relevo de até ${fmt(max)}` : "o texto “Gravado”"
  const at = `com o relevo de ${fmt(relief)}`
  if (e.kind === "area") {
    return `Compartimento ${n}: ${at} a etiqueta não tem área livre para o texto (a ${fmt(minWall)} da borda, do lip e das placas). Use ${lower}, tire o texto ou aumente a etiqueta.`
  }
  const size = e.max ?? 0
  return size > 0
    ? `Compartimento ${n}: ${at} o texto não cabe na etiqueta. Encurte o texto, use letras de até ${fmt(size, 1)} ou ${lower}.`
    : `Compartimento ${n}: ${at} o texto não cabe na etiqueta nem com letras de ${fmt(0.1, 1)}. Use ${lower}, o tamanho automático ou encurte o texto.`
}

/** Degrees about +Z: turns the reading frame's "up" towards the mounting wall. */
export const SIDE_ROTATION: Readonly<Record<WallSide, number>> = { back: 0, front: 180, left: 90, right: -90 }

export function readingToBin(side: WallSide, [u, v]: Vec2): Vec2 {
  return side === "back" ? [u, v] : side === "front" ? [-u, -v] : side === "left" ? [-v, u] : [v, -u]
}

/**
 * Raised: the pocket less the letters, subtracted in 2D so the detailed solid still takes one boolean. Each cutter
 * reaches 1 mm above the tab top, where it only overlaps open space.
 */
export function tabTextCutters(wasm: ManifoldToplevel, labels: readonly TabTextLabel[], res: Resolution, s: Scope): Manifold[] {
  const templates = new Map<string, Manifold>()
  const out: Manifold[] = []
  for (const l of labels) {
    const key = `${l.mode}|${l.font}|${l.size}|${l.depth}|${l.gap}|${l.text}`
    let template = templates.get(key)
    if (!template) {
      const contours = blockContours(l.font, l.block, res, (p) => p)
      let cs = s.own(new wasm.CrossSection(contours, "NonZero"))
      if (l.mode === "raised") {
        const { box } = l.block
        const ax = Math.max(-box.x0, box.x1) + l.gap
        const ay = Math.max(-box.y0, box.y1) + l.gap
        const pocket = s.own(wasm.CrossSection.square([2 * ax, 2 * ay], true))
        cs = s.own(pocket.subtract(cs))
      }
      template = s.own(cs.extrude(l.depth + 1))
      templates.set(key, template)
    }
    const turned = SIDE_ROTATION[l.side] ? s.own(template.rotate([0, 0, SIDE_ROTATION[l.side]])) : template
    out.push(s.own(turned.translate([l.centre[0], l.centre[1], l.zTop - l.depth])))
  }
  return out
}
