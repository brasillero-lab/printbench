/**
 * Weights are relative, stored as current sizes in mm. Ids are optional in stored data (older presets), so every
 * operation assigns missing ones first. Pure data, no mutation.
 */

import { message, type Message } from "@/shared/message"

export type Axis = "x" | "y"

export type Layout =
  | {
      kind: "leaf"
      id?: string
      nextId?: number
    }
  | {
      kind: "split"
      id?: string
      /** Root only. Ids are never reused. */
      nextId?: number
      axis: Axis
      weights: number[]
      children: Layout[]
      wallIds?: string[]
    }

type Split = Extract<Layout, { kind: "split" }>

export type Path = number[]

export interface Rect {
  x0: number
  y0: number
  x1: number
  y1: number
}

export interface LayoutContext {
  rect: Rect
  thickness: number
}

export const LEAF: Layout = { kind: "leaf" }

/** mm. An editing guard against unusable slivers, not a spec dimension; validation only requires sizes > 0. */
export const MIN_COMPARTMENT = 5

const MAX_DEPTH = 16

/** Numeric slack, not a tolerance. */
const NUM_EPS = 1e-9

export const other = (axis: Axis): Axis => (axis === "x" ? "y" : "x")

export function span(rect: Rect, axis: Axis): [number, number] {
  return axis === "x" ? [rect.x0, rect.x1] : [rect.y0, rect.y1]
}

export function length(rect: Rect, axis: Axis): number {
  const [a, b] = span(rect, axis)
  return b - a
}

function withSpan(rect: Rect, axis: Axis, a: number, b: number): Rect {
  return axis === "x" ? { ...rect, x0: a, x1: b } : { ...rect, y0: a, y1: b }
}

export const pathKey = (path: Path) => path.join(".")

export const samePath = (a: Path, b: Path) => a.length === b.length && a.every((v, i) => v === b[i])

function idNumber(id: string | undefined): number {
  return id && /^c(\d+)$/.test(id) ? Number(id.slice(1)) : 0
}

function maxIdNumber(node: Layout): number {
  const own = idNumber(node.id)
  if (node.kind === "leaf") return own
  return Math.max(own, ...(node.wallIds ?? []).map(idNumber), ...node.children.map(maxIdNumber))
}

/** Monotonic, so a freed id is never handed out again (a tab override keyed by it can't attach to a new compartment). */
function idSource(layout: Layout): { fresh: () => string; next: () => number } {
  let n = Math.max(maxIdNumber(layout), (layout.nextId ?? 1) - 1)
  return { fresh: () => `c${++n}`, next: () => n + 1 }
}

/** The counter only lives on the root. */
function asChild(node: Layout): Layout {
  if (node.nextId === undefined) return node
  const { nextId: _drop, ...rest } = node
  void _drop
  return rest as Layout
}

function withNext(root: Layout, next: number): Layout {
  return root.nextId === next ? root : { ...root, nextId: next }
}

export function withIds(layout: Layout): Layout {
  const alloc = idSource(layout)
  const walk = (node: Layout): Layout => {
    const id = node.id ?? alloc.fresh()
    if (node.kind === "leaf") return node.id ? node : { ...node, id }
    const children = node.children.map((c) => asChild(walk(c)))
    const wallIds = node.wallIds ?? children.slice(1).map(() => alloc.fresh())
    return { ...node, id, children, wallIds }
  }
  const root = walk(layout)
  return withNext(root, Math.max(alloc.next(), layout.nextId ?? 1))
}

/** Weights are divided by the largest first, so huge weights cannot overflow to Infinity. */
export function childSizes(node: Split, rect: Rect, thickness: number): number[] {
  const n = node.children.length
  const available = length(rect, node.axis) - (n - 1) * thickness
  const max = Math.max(...node.weights)
  const rel = node.weights.map((w) => w / max)
  const total = rel.reduce((a, b) => a + b, 0)
  return rel.map((w) => (available * w) / total)
}

export function childRects(node: Split, rect: Rect, thickness: number): Rect[] {
  const sizes = childSizes(node, rect, thickness)
  let at = span(rect, node.axis)[0]
  return sizes.map((s) => {
    const r = withSpan(rect, node.axis, at, at + s)
    at += s + thickness
    return r
  })
}

export function getNode(layout: Layout, path: Path): Layout | undefined {
  let node: Layout = layout
  for (const i of path) {
    if (node.kind !== "split" || !node.children[i]) return undefined
    node = node.children[i]
  }
  return node
}

export function nodeRect(layout: Layout, path: Path, ctx: LayoutContext): Rect | undefined {
  let node: Layout = layout
  let rect = ctx.rect
  for (const i of path) {
    if (node.kind !== "split" || !node.children[i]) return undefined
    rect = childRects(node, rect, ctx.thickness)[i]
    node = node.children[i]
  }
  return rect
}

function replaceAt(layout: Layout, path: Path, replacement: Layout): Layout {
  if (!path.length) return replacement
  if (layout.kind !== "split") throw new Error("invalid layout path")
  const [i, ...rest] = path
  const children = layout.children.map((c, j) => (j === i ? replaceAt(c, rest, replacement) : c))
  return { ...layout, children }
}

export interface Compartment {
  id: string
  path: Path
  rect: Rect
}

export function compartments(layout: Layout, ctx: LayoutContext): Compartment[] {
  const out: Compartment[] = []
  const walk = (node: Layout, path: Path, rect: Rect) => {
    if (node.kind === "leaf") {
      out.push({ id: node.id ?? "", path, rect })
      return
    }
    childRects(node, rect, ctx.thickness).forEach((r, i) => walk(node.children[i], [...path, i], r))
  }
  walk(layout, [], ctx.rect)
  return out
}

export interface Wall {
  id: string
  path: Path
  index: number
  axis: Axis
  pos: number
  from: number
  to: number
  lo: number
  hi: number
}

export function walls(layout: Layout, ctx: LayoutContext): Wall[] {
  const out: Wall[] = []
  const d = ctx.thickness
  const walk = (node: Layout, path: Path, rect: Rect) => {
    if (node.kind === "leaf") return
    const rects = childRects(node, rect, d)
    const [from, to] = span(rect, other(node.axis))
    for (let i = 0; i < rects.length - 1; i++) {
      const end = span(rects[i], node.axis)[1]
      out.push({
        id: node.wallIds?.[i] ?? `${node.id ?? ""}>${i}`,
        path,
        index: i,
        axis: node.axis,
        pos: end + d / 2,
        from,
        to,
        lo: span(rects[i], node.axis)[0],
        hi: span(rects[i + 1], node.axis)[1],
      })
    }
    rects.forEach((r, i) => walk(node.children[i], [...path, i], r))
  }
  walk(layout, [], ctx.rect)
  return out
}

export function boundingWalls(walls: readonly Wall[], rect: Rect, thickness: number): Wall[] {
  const h = thickness / 2
  return walls.filter((w) => {
    const [a0, a1] = span(rect, w.axis)
    const [b0, b1] = span(rect, other(w.axis))
    const onEdge = Math.abs(w.pos - (a0 - h)) < 1e-6 || Math.abs(w.pos - (a1 + h)) < 1e-6
    return onEdge && w.from <= b0 + 1e-6 && w.to >= b1 - 1e-6
  })
}

/** Its own weights are kept when an ancestor resizes it, so along its split axis the tightest child sets the bound. */
export function minSize(node: Layout, axis: Axis, thickness: number): number {
  if (node.kind === "leaf") return MIN_COMPARTMENT
  const mins = node.children.map((c) => minSize(c, axis, thickness))
  if (node.axis !== axis) return Math.max(...mins)
  const max = Math.max(...node.weights)
  const rel = node.weights.map((w) => w / max)
  const total = rel.reduce((a, b) => a + b, 0)
  const walls = (node.children.length - 1) * thickness
  return walls + Math.max(...mins.map((m, i) => (m * total) / rel[i]))
}

/**
 * Single-child splits collapse (the child keeps its id); a child split along its parent's axis merges into the parent
 * (its children keep their ids; the merged split's id goes).
 */
export function normalize(layout: Layout, rect: Rect, thickness: number): Layout {
  if (layout.kind === "leaf") return layout
  const rects = childRects(layout, rect, thickness)
  const sizes = childSizes(layout, rect, thickness)
  const weights: number[] = []
  const children: Layout[] = []
  // A flattened child's gaps slot in where the child was.
  const wallIds: (string | undefined)[] = []
  layout.children.forEach((c, i) => {
    if (i > 0) wallIds.push(layout.wallIds?.[i - 1])
    const child = normalize(c, rects[i], thickness)
    if (child.kind === "split" && child.axis === layout.axis) {
      weights.push(...childSizes(child, rects[i], thickness))
      children.push(...child.children)
      wallIds.push(...child.children.slice(1).map((_, j) => child.wallIds?.[j]))
    } else {
      weights.push(sizes[i])
      children.push(child)
    }
  })
  if (children.length === 1) return children[0]
  const ids = wallIds.every((w) => w !== undefined) ? { wallIds: wallIds as string[] } : {}
  return { ...layout, weights, children, ...ids }
}

export function wallCount(layout: Layout): number {
  if (layout.kind === "leaf") return 0
  return layout.children.length - 1 + layout.children.reduce((a, c) => a + wallCount(c), 0)
}

function clampSplit(at: number, s0: number, s1: number, d: number): number | undefined {
  const lo = s0 + MIN_COMPARTMENT + d / 2
  const hi = s1 - MIN_COMPARTMENT - d / 2
  if (lo > hi) return undefined
  return Math.min(hi, Math.max(lo, at))
}

/** Clamped so both sides keep MIN_COMPARTMENT. The start-side compartment keeps the leaf's id. */
export function splitLeaf(layout: Layout, path: Path, axis: Axis, at: number | undefined, ctx: LayoutContext): Layout {
  const l = withIds(layout)
  const node = getNode(l, path)
  const rect = nodeRect(l, path, ctx)
  if (node?.kind !== "leaf" || !rect) return layout
  const [s0, s1] = span(rect, axis)
  const d = ctx.thickness
  const pos = clampSplit(at ?? (s0 + s1) / 2, s0, s1, d)
  if (pos === undefined) return layout
  const { fresh, next } = idSource(l)
  const split: Layout = {
    kind: "split",
    id: fresh(),
    axis,
    weights: [pos - d / 2 - s0, s1 - pos - d / 2],
    children: [asChild(node), { kind: "leaf", id: fresh() }],
    wallIds: [fresh()],
  }
  return withNext(normalize(replaceAt(l, path, split), ctx.rect, d), next())
}

/** Unchanged if they would be too small. The first compartment keeps the leaf's id. */
export function splitEqual(layout: Layout, path: Path, axis: Axis, n: number, ctx: LayoutContext): Layout {
  const l = withIds(layout)
  const node = getNode(l, path)
  const rect = nodeRect(l, path, ctx)
  if (node?.kind !== "leaf" || !rect || !Number.isInteger(n) || n < 2) return layout
  const d = ctx.thickness
  const each = (length(rect, axis) - (n - 1) * d) / n
  if (each < MIN_COMPARTMENT) return layout
  const { fresh, next } = idSource(l)
  const split: Layout = {
    kind: "split",
    id: fresh(),
    axis,
    weights: Array.from({ length: n }, () => each),
    children: Array.from({ length: n }, (_, i) => (i === 0 ? asChild(node) : { kind: "leaf" as const, id: fresh() })),
    wallIds: Array.from({ length: n - 1 }, () => fresh()),
  }
  return withNext(normalize(replaceAt(l, path, split), ctx.rect, d), next())
}

/** Clamped by minSize; walls inside the neighbours scale with them. Ids unchanged. */
export function moveWall(layout: Layout, path: Path, index: number, delta: number, ctx: LayoutContext): Layout {
  const l = withIds(layout)
  const node = getNode(l, path)
  const rect = nodeRect(l, path, ctx)
  if (node?.kind !== "split" || !rect || index < 0 || index >= node.children.length - 1) return layout
  const d = ctx.thickness
  const sizes = childSizes(node, rect, d)
  const minA = minSize(node.children[index], node.axis, d)
  const minB = minSize(node.children[index + 1], node.axis, d)
  const lo = -(sizes[index] - minA)
  const hi = sizes[index + 1] - minB
  const step = Math.min(Math.max(delta, Math.min(lo, 0)), Math.max(hi, 0))
  const weights = sizes.slice()
  weights[index] += step
  weights[index + 1] -= step
  return withNext(replaceAt(l, path, { ...node, weights }), l.nextId!)
}

export function setWallPosition(layout: Layout, path: Path, index: number, pos: number, ctx: LayoutContext): Layout {
  const l = withIds(layout)
  const wall = walls(l, ctx).find((w) => samePath(w.path, path) && w.index === index)
  if (!wall) return layout
  return moveWall(l, path, index, pos - wall.pos, ctx)
}

/**
 * Two plain compartments become one (the start side's id stays). If one side has walls, they span the merged space.
 * If both do, the larger side's subtree is kept and the smaller side's walls are lost.
 */
function mergePlan(node: Split, index: number, sizes: number[]): { merged: Layout; lost: number } {
  const a = node.children[index]
  const b = node.children[index + 1]
  if (a.kind === "leaf" && b.kind === "leaf") return { merged: a, lost: 0 }
  if (a.kind === "leaf") return { merged: b, lost: 0 }
  if (b.kind === "leaf") return { merged: a, lost: 0 }
  return sizes[index] >= sizes[index + 1] ? { merged: a, lost: wallCount(b) } : { merged: b, lost: wallCount(a) }
}

export function removeWallLoss(layout: Layout, path: Path, index: number, ctx: LayoutContext): number {
  const node = getNode(layout, path)
  const rect = nodeRect(layout, path, ctx)
  if (node?.kind !== "split" || !rect || index < 0 || index >= node.children.length - 1) return 0
  return mergePlan(node, index, childSizes(node, rect, ctx.thickness)).lost
}

export function removeWall(layout: Layout, path: Path, index: number, ctx: LayoutContext): Layout {
  const l = withIds(layout)
  const node = getNode(l, path)
  const rect = nodeRect(l, path, ctx)
  if (node?.kind !== "split" || !rect || index < 0 || index >= node.children.length - 1) return layout
  const d = ctx.thickness
  const sizes = childSizes(node, rect, d)
  const { merged } = mergePlan(node, index, sizes)
  const weights = [...sizes.slice(0, index), sizes[index] + sizes[index + 1] + d, ...sizes.slice(index + 2)]
  const children = [...node.children.slice(0, index), merged, ...node.children.slice(index + 2)]
  const wallIds = node.wallIds?.filter((_, i) => i !== index)
  return withNext(normalize(replaceAt(l, path, { ...node, weights, children, wallIds }), ctx.rect, d), l.nextId!)
}

/**
 * The nearest enclosing split along `axis` trades the difference with the other children in proportion to their slack.
 * Unchanged when no such split exists. Ids unchanged.
 */
export function setCompartmentSize(layout: Layout, path: Path, axis: Axis, mm: number, ctx: LayoutContext): Layout {
  const l = withIds(layout)
  let owner = -1
  let node: Layout = l
  for (let depth = 0; depth < path.length; depth++) {
    if (node.kind !== "split") return layout
    if (node.axis === axis) owner = depth
    node = node.children[path[depth]]
    if (!node) return layout
  }
  if (owner < 0) return layout
  const ownerPath = path.slice(0, owner)
  const split = getNode(l, ownerPath)
  const rect = nodeRect(l, ownerPath, ctx)
  if (split?.kind !== "split" || !rect) return layout
  const d = ctx.thickness
  const k = path[owner]
  const sizes = childSizes(split, rect, d)
  const mins = split.children.map((c) => minSize(c, axis, d))
  const slack = sizes.map((s, i) => (i === k ? 0 : Math.max(0, s - mins[i])))
  const totalSlack = slack.reduce((a, b) => a + b, 0)
  const childOfOwner = split.children[k]
  const currentLeaf = nodeRect(l, path, ctx)!
  // The leaf keeps its share of the owner's child when that child is resized.
  const leafLen = length(currentLeaf, axis)
  const childTarget = childOfOwner.kind === "leaf" ? mm : sizes[k] + (mm - leafLen) * (sizes[k] / leafLen)
  const target = Math.min(Math.max(childTarget, mins[k]), sizes[k] + totalSlack)
  const delta = target - sizes[k]
  const othersTotal = sizes.reduce((a, b, j) => (j === k ? a : a + b), 0)
  const weights = sizes.map((s, i) => {
    if (i === k) return target
    if (delta >= 0) return totalSlack > 0 ? s - (delta * slack[i]) / totalSlack : s
    return s - (delta * s) / othersTotal
  })
  return withNext(replaceAt(l, ownerPath, { ...split, weights }), l.nextId!)
}

export function layoutErrors(layout: unknown): Message[] {
  const errors: Message[] = []
  const ids = new Set<string>()
  const check = (node: unknown, depth: number): void => {
    if (depth > MAX_DEPTH) {
      errors.push(message("gridfinity.rules.bin.layoutTree.tooDeep"))
      return
    }
    const n = node as Layout
    if (!n || typeof n !== "object") {
      errors.push(message("gridfinity.rules.bin.layoutTree.invalid"))
      return
    }
    if (n.id !== undefined) {
      if (typeof n.id !== "string" || ids.has(n.id)) {
        errors.push(message("gridfinity.rules.bin.layoutTree.duplicateIds"))
        return
      }
      ids.add(n.id)
    }
    if (n.nextId !== undefined && !(Number.isInteger(n.nextId) && n.nextId >= 1)) {
      errors.push(message("gridfinity.rules.bin.layoutTree.invalid"))
      return
    }
    if (n.kind === "leaf") return
    if (n.kind !== "split" || (n.axis !== "x" && n.axis !== "y")) {
      errors.push(message("gridfinity.rules.bin.layoutTree.invalid"))
      return
    }
    if (
      !Array.isArray(n.children) ||
      !Array.isArray(n.weights) ||
      n.children.length < 2 ||
      n.weights.length !== n.children.length ||
      !n.weights.every((w) => typeof w === "number" && Number.isFinite(w) && w > 0)
    ) {
      errors.push(message("gridfinity.rules.bin.layoutTree.invalid"))
      return
    }
    if (n.wallIds !== undefined) {
      if (!Array.isArray(n.wallIds) || n.wallIds.length !== n.children.length - 1) {
        errors.push(message("gridfinity.rules.bin.layoutTree.invalid"))
        return
      }
      for (const w of n.wallIds) {
        if (typeof w !== "string" || ids.has(w)) {
          errors.push(message("gridfinity.rules.bin.layoutTree.duplicateIds"))
          return
        }
        ids.add(w)
      }
    }
    for (const c of n.children) check(c, depth + 1)
  }
  check(layout, 0)
  return errors.slice(0, 1)
}

export type SnapKind = "equal" | "third" | "grid" | "mm" | "free"

export interface Snap {
  pos: number
  kind: SnapKind
}

export function halfCellLines(cells: number, pitch = 42): number[] {
  const half = pitch / 2
  return Array.from({ length: 2 * cells + 1 }, (_, k) => -cells * half + k * half)
}

/** Equal clear sizes, so splitting at one and then halving the rest gives exactly equal parts. */
function equalCentres(s0: number, s1: number, d: number, n: number): number[] {
  const clear = (s1 - s0 - (n - 1) * d) / n
  return Array.from({ length: n - 1 }, (_, k) => s0 + (k + 1) * clear + k * d + d / 2)
}

/**
 * Candidates: equal halves and thirds, half-cell grid lines; nearest within `tolerance` wins, else the first
 * compartment rounds to whole mm. Clamped so both sides keep their minimum (minA/minB for nested sides).
 */
export function snapWall(
  raw: number,
  s0: number,
  s1: number,
  thickness: number,
  gridLines: readonly number[],
  tolerance: number,
  free = false,
  minA = MIN_COMPARTMENT,
  minB = MIN_COMPARTMENT
): Snap {
  const lo = s0 + minA + thickness / 2
  const hi = s1 - minB - thickness / 2
  const clamp = (v: number) => Math.min(hi, Math.max(lo, v))
  if (free) return { pos: clamp(raw), kind: "free" }
  const candidates: Snap[] = [
    ...equalCentres(s0, s1, thickness, 2).map((pos) => ({ pos, kind: "equal" as const })),
    ...equalCentres(s0, s1, thickness, 3).map((pos) => ({ pos, kind: "third" as const })),
    ...gridLines.filter((g) => g > s0 && g < s1).map((g) => ({ pos: g, kind: "grid" as const })),
  ]
  let best: Snap | undefined
  for (const c of candidates) {
    if (c.pos < lo - NUM_EPS || c.pos > hi + NUM_EPS) continue
    if (Math.abs(c.pos - raw) <= tolerance && (!best || Math.abs(c.pos - raw) < Math.abs(best.pos - raw))) best = c
  }
  if (best) return best
  const first = Math.round(raw - s0 - thickness / 2)
  return { pos: clamp(s0 + first + thickness / 2), kind: "mm" }
}
