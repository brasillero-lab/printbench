import { Html } from "@react-three/drei"
import { useThree, type ThreeEvent } from "@react-three/fiber"
import { useTranslations } from "next-intl"
import { useEffect, useMemo, useRef, useState } from "react"
import * as THREE from "three"

import { formatNumber } from "@/shared/format"
import { useTheme } from "@/components/theme-provider"
import type { BedArea } from "@/shared/bed/bedArea"
import { cutRuns } from "@/shared/grid/mask"
import { buildGridSplitPlan, gridAxisLines, type GridSplitPiece, type GridSplitPlan } from "@/shared/grid/split"
import { ClickGestureTracker, acceptClick, trackPointerTravel } from "./clickGesture"
import { DragController } from "./dragSession"
import { OverlayLine } from "./OverlayLine"
import { cutCoordinate, retains, sectionKey, useSection, type SectionPlane } from "./sectionPlane"
import type { Controls } from "./Viewport"

export type CutAxis = "x" | "y"

export interface CutOverlayLayerProps {
  columns: number
  rows: number
  pitch: number
  /** Top Z of the board (mm). */
  zTop: number
  plan: GridSplitPlan
  bed: BedArea
  padX?: readonly [number, number]
  padY?: readonly [number, number]
  mask?: readonly boolean[]
  interactive: boolean
  onCuts: (cutsX: number[], cutsY: number[]) => void
  onDragStart?: () => void
  onDragEnd?: (mode: "commit" | "revert") => void
}

const PICK_PX = 10
const LIFT = 0.35
const NO_RAYCAST = () => null
const WARNING = "#f59e0b"
export const CUT_COLORS = {
  light: { stroke: "#4916b5", halo: "#ffffff" },
  dark: { stroke: "#e1cdff", halo: "#210752" },
}

type Point = [number, number, number]

export interface CutCandidate {
  axis: CutAxis
  k: number
  at: number
  runs: [number, number][]
}

const ZERO_PAD: readonly [number, number] = [0, 0]

export function candidatesOf(
  columns: number,
  rows: number,
  pitch: number,
  mask?: readonly boolean[],
  padX: readonly [number, number] = ZERO_PAD,
  padY: readonly [number, number] = ZERO_PAD
): CutCandidate[] {
  const xs = gridAxisLines(columns, pitch, padX)
  const ys = gridAxisLines(rows, pitch, padY)
  const out: CutCandidate[] = []
  for (const axis of ["x", "y"] as const) {
    const n = axis === "x" ? columns : rows
    const lines = axis === "x" ? xs : ys
    const along = axis === "x" ? ys : xs
    for (let k = n - 1; k >= 1; k--) {
      const runs = cutRuns(columns, rows, axis, k, mask)
      if (runs.length) {
        out.push({ axis, k, at: lines[k], runs: runs.map(([a, b]) => [along[a], along[b]]) })
      }
    }
  }
  return out
}

export function cutSegments({ axis, at, runs }: CutCandidate, z: number): Point[] {
  const point = (v: number): Point => axis === "x" ? [at, v, z] : [v, at, z]
  return runs.flatMap(([a, b]) => [point(a), point(b)])
}

export function pieceOutline(piece: GridSplitPiece, pitch: number, z: number, xs?: readonly number[], ys?: readonly number[]): Point[] {
  const edges: Point[] = []
  const occupied = new Set(piece.cells.map(([x, y]) => `${x},${y}`))
  for (const [ix, iy] of piece.cells) {
    const x0 = xs ? xs[ix] : piece.x0 + (ix - piece.cellX[0]) * pitch
    const x1 = xs ? xs[ix + 1] : x0 + pitch
    const y0 = ys ? ys[iy] : piece.y0 + (iy - piece.cellY[0]) * pitch
    const y1 = ys ? ys[iy + 1] : y0 + pitch
    if (!occupied.has(`${ix - 1},${iy}`)) edges.push([x0, y0, z], [x0, y1, z])
    if (!occupied.has(`${ix + 1},${iy}`)) edges.push([x1, y0, z], [x1, y1, z])
    if (!occupied.has(`${ix},${iy - 1}`)) edges.push([x0, y0, z], [x1, y0, z])
    if (!occupied.has(`${ix},${iy + 1}`)) edges.push([x0, y1, z], [x1, y1, z])
  }
  return edges
}

function labelPosition(piece: GridSplitPiece, pitch: number, z: number, xs?: readonly number[], ys?: readonly number[]): Point {
  const cx = (piece.x0 + piece.x1) / 2
  const cy = (piece.y0 + piece.y1) / 2
  let nearest: Point = [cx, cy, z]
  let distance = Infinity
  for (const [ix, iy] of piece.cells) {
    const x = xs ? (xs[ix] + xs[ix + 1]) / 2 : piece.x0 + (ix - piece.cellX[0] + 0.5) * pitch
    const y = ys ? (ys[iy] + ys[iy + 1]) / 2 : piece.y0 + (iy - piece.cellY[0] + 0.5) * pitch
    const d = (x - cx) ** 2 + (y - cy) ** 2
    if (d < distance) {
      if (Math.abs(x - cx) <= pitch / 2 && Math.abs(y - cy) <= pitch / 2) return [cx, cy, z]
      nearest = [x, y, z]
      distance = d
    }
  }
  return nearest
}

function clipRunToSection(
  axis: CutAxis,
  at: number,
  start: number,
  end: number,
  z: number,
  section: SectionPlane | null | undefined
): [number, number] | null {
  if (!section) return [start, end]
  if (section.axis === "z") return retains(section, [0, 0, z]) ? [start, end] : null
  if (section.axis === axis) {
    const pt: Point = axis === "x" ? [at, 0, z] : [0, at, z]
    return retains(section, pt) ? [start, end] : null
  }
  const cut = cutCoordinate(section)
  const r0 = section.flip ? Math.max(start, cut) : start
  const r1 = section.flip ? end : Math.min(end, cut)
  return r0 <= r1 ? [r0, r1] : null
}

export function pickCutInLocal(
  candidates: readonly CutCandidate[],
  x: number,
  y: number,
  halfW: number,
  halfD: number,
  tol: number,
  section?: SectionPlane | null,
  z = 0
): CutCandidate | null {
  if (Math.abs(x) > halfW + tol || Math.abs(y) > halfD + tol) return null
  if (section && !retains(section, [x, y, z])) return null
  let best: CutCandidate | null = null
  let bestD = Infinity
  for (const c of candidates) {
    const d = Math.abs((c.axis === "x" ? x : y) - c.at)
    if (d > tol || d >= bestD) continue
    const along = c.axis === "x" ? y : x
    let minDist = Infinity
    for (const [start, end] of c.runs) {
      const clipped = clipRunToSection(c.axis, c.at, start, end, z, section)
      if (!clipped) continue
      const clamped = Math.max(clipped[0], Math.min(clipped[1], along))
      const dist = Math.hypot(d, along - clamped)
      if (dist < minDist) minDist = dist
    }
    if (minDist > tol || minDist >= bestD) continue
    best = c
    bestD = minDist
  }
  return best
}

export function snapCutIndex(
  axis: CutAxis,
  x: number,
  y: number,
  halfW: number,
  halfD: number,
  pitch: number,
  columns: number,
  rows: number,
  padStart = 0
): number {
  const origin = (axis === "x" ? -halfW : -halfD) + padStart
  const raw = Math.round(((axis === "x" ? x : y) - origin) / pitch)
  const maxK = (axis === "x" ? columns : rows) - 1
  return Math.max(1, Math.min(maxK, raw))
}

function withoutCut(list: readonly number[], k: number): number[] {
  return list.filter((c) => c !== k)
}

function withCut(list: readonly number[], k: number): number[] {
  return list.includes(k) ? [...list] : [...list, k].sort((a, b) => a - b)
}

export function CutOverlayLayer({
  columns,
  rows,
  pitch,
  zTop,
  plan,
  mask,
  bed,
  padX = ZERO_PAD,
  padY = ZERO_PAD,
  interactive,
  onCuts,
  onDragStart,
  onDragEnd,
}: CutOverlayLayerProps) {
  const t = useTranslations("shared.cut")
  const { resolvedTheme } = useTheme()
  const colors = CUT_COLORS[resolvedTheme]
  const section = useSection()
  const planeKey = sectionKey(section)
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera
  const size = useThree((s) => s.size)
  const get = useThree((s) => s.get)
  const hasControls = useThree((s) => s.controls !== null)
  const z = zTop + LIFT
  const width = columns * pitch + padX[0] + padX[1]
  const depth = rows * pitch + padY[0] + padY[1]
  const halfW = width / 2
  const halfD = depth / 2
  const xs = useMemo(() => gridAxisLines(columns, pitch, padX), [columns, pitch, padX])
  const ys = useMemo(() => gridAxisLines(rows, pitch, padY), [rows, pitch, padY])

  const planeRef = useRef<THREE.Mesh>(null)
  const candidates = useMemo(() => candidatesOf(columns, rows, pitch, mask, padX, padY), [columns, rows, pitch, mask, padX, padY])
  const [pointed, setHover] = useState<{ candidate: CutCandidate; planeKey: string } | null>(null)
  const hover = pointed && pointed.planeKey === planeKey && candidates.includes(pointed.candidate) ? pointed.candidate : null
  const existing = hover && (hover.axis === "x" ? plan.cutsX : plan.cutsY).includes(hover.k)
  const [drag, setDrag] = useState<{ axis: CutAxis; from: number; to: number } | null>(null)
  const dragRef = useRef<{ axis: CutAxis; from: number; to: number } | null>(null)
  const tracker = useRef(new ClickGestureTracker())
  useEffect(() => trackPointerTravel(window, tracker.current), [])

  const latestRef = useRef({ plan, onCuts, onDragStart, onDragEnd })
  useEffect(() => {
    latestRef.current = { plan, onCuts, onDragStart, onDragEnd }
  })

  const [controller] = useState(() => new DragController(undefined, undefined, { lost: "revert", unmount: "revert" }))
  useEffect(() => {
    controller.setHandlers(
      (fx) => {
        const d = dragRef.current
        const cur = latestRef.current
        if (fx === "begin") {
          cur.onDragStart?.()
        } else if (fx === "select" && d) {
          if (d.axis === "x") cur.onCuts(withoutCut(cur.plan.cutsX, d.from), [...cur.plan.cutsY])
          else cur.onCuts([...cur.plan.cutsX], withoutCut(cur.plan.cutsY, d.from))
        } else if (fx === "commit") {
          if (d && d.to !== d.from) {
            if (d.axis === "x") cur.onCuts(withCut(withoutCut(cur.plan.cutsX, d.from), d.to), [...cur.plan.cutsY])
            else cur.onCuts([...cur.plan.cutsX], withCut(withoutCut(cur.plan.cutsY, d.from), d.to))
          }
          cur.onDragEnd?.("commit")
        } else if (fx === "revert") {
          cur.onDragEnd?.("revert")
        }
      },
      () => {
        dragRef.current = null
        setDrag(null)
        setHover(null)
      }
    )
    return () => controller.dispose()
  }, [controller])

  useEffect(() => {
    controller.escape()
  }, [interactive, controller, plan])

  useEffect(() => {
    if (!interactive) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !dragRef.current) return
      e.stopPropagation()
      controller.escape()
    }
    const cancel = () => {
      controller.escape()
      setHover(null)
    }
    window.addEventListener("blur", cancel)
    window.addEventListener("keydown", onKey, true)
    return () => {
      setHover(null)
      get().gl.domElement.style.cursor = ""
      const controls = get().controls as Controls | null
      if (controls) controls.enabled = true
      window.removeEventListener("blur", cancel)
      window.removeEventListener("keydown", onKey, true)
    }
  }, [interactive, controller, get])

  const blockOrbit = interactive && (existing === true || drag !== null)
  useEffect(() => {
    const controls = get().controls as Controls | null
    if (controls && interactive) controls.enabled = !blockOrbit
  }, [get, hasControls, blockOrbit, interactive])
  useEffect(() => {
    if (!interactive) return
    get().gl.domElement.style.cursor = drag ? "grabbing" : existing ? "grab" : hover ? "pointer" : ""
  }, [interactive, hover, existing, drag, get])

  const worldTol = (p: THREE.Vector3): number => {
    const dist = camera.position.distanceTo(p)
    const vFov = (camera.fov * Math.PI) / 180
    const worldPerPx = (2 * Math.tan(vFov / 2) * dist) / Math.max(1, size.height)
    return Math.min(pitch * 0.42, Math.max(2, PICK_PX * worldPerPx))
  }

  const localPoint = (e: ThreeEvent<PointerEvent | MouseEvent>): THREE.Vector3 => {
    const mesh = planeRef.current
    return mesh ? mesh.worldToLocal(e.point.clone()) : e.point.clone()
  }

  const hitAt = (e: ThreeEvent<PointerEvent | MouseEvent>) => {
    const p = localPoint(e)
    const c = pickCutInLocal(candidates, p.x, p.y, halfW, halfD, worldTol(e.point), section, z)
    if (!c) return null
    const existing = c.axis === "x" ? plan.cutsX.includes(c.k) : plan.cutsY.includes(c.k)
    return { candidate: c, existing }
  }

  const onPointerMove = (e: ThreeEvent<PointerEvent>) => {
    if (!interactive) return
    const d = dragRef.current
    if (d) {
      e.stopPropagation()
      if (controller.move(e.nativeEvent.clientX, e.nativeEvent.clientY) === "dragging") {
        const p = localPoint(e)
        const clamped = snapCutIndex(d.axis, p.x, p.y, halfW, halfD, pitch, columns, rows, d.axis === "x" ? padX[0] : padY[0])
        const others = (d.axis === "x" ? plan.cutsX : plan.cutsY).filter((c) => c !== d.from)
        if (clamped !== d.to && !others.includes(clamped) && candidates.some((c) => c.axis === d.axis && c.k === clamped)) {
          dragRef.current = { ...d, to: clamped }
          setDrag(dragRef.current)
        }
      }
      return
    }
    const h = hitAt(e)
    setHover(h ? { candidate: h.candidate, planeKey } : null)
  }

  const onPointerDown = (e: ThreeEvent<PointerEvent>) => {
    if (!interactive || dragRef.current || e.nativeEvent.button !== 0) return
    const h = hitAt(e)
    setHover(h ? { candidate: h.candidate, planeKey } : null)
    if (h?.existing) {
      tracker.current.cancel()
      e.stopPropagation()
      const controls = get().controls as Controls | null
      if (controls) controls.enabled = false
      dragRef.current = { axis: h.candidate.axis, from: h.candidate.k, to: h.candidate.k }
      setDrag(dragRef.current)
      controller.down(e.nativeEvent.clientX, e.nativeEvent.clientY, e.pointerId, window)
      return
    }
    tracker.current.down(e.pointerId, e.nativeEvent.clientX, e.nativeEvent.clientY)
  }

  const onClick = (e: ThreeEvent<MouseEvent>) => {
    if (!interactive || !acceptClick(tracker.current, e)) return
    const h = hitAt(e)
    if (!h || h.existing) return
    e.stopPropagation()
    setHover(null)
    if (h.candidate.axis === "x") onCuts(withCut(plan.cutsX, h.candidate.k), [...plan.cutsY])
    else onCuts([...plan.cutsX], withCut(plan.cutsY, h.candidate.k))
  }

  const visible = useMemo(() => {
    if (!drag || drag.from === drag.to) return plan
    const move = (cuts: number[]) => withCut(withoutCut(cuts, drag.from), drag.to)
    return buildGridSplitPlan({
      cellsX: columns, cellsY: rows, pitch, padX, padY, mask, ...bed,
      cutsX: drag.axis === "x" ? move(plan.cutsX) : plan.cutsX,
      cutsY: drag.axis === "y" ? move(plan.cutsY) : plan.cutsY,
    })
  }, [drag, plan, columns, rows, pitch, padX, padY, mask, bed])
  const showLabels = interactive && visible.pieces.length > 1

  return (
    <group>
      {interactive && (
        <mesh
          ref={planeRef}
          position={[0, 0, z]}
          onPointerMove={onPointerMove}
          onPointerDown={onPointerDown}
          onClick={onClick}
          onPointerOut={() => {
            if (!dragRef.current) setHover(null)
          }}
        >
          <planeGeometry args={[width + 200, depth + 200]} />
          <meshBasicMaterial transparent opacity={0} depthWrite={false} />
        </mesh>
      )}

      {candidates.map((c) => {
        const committed = (c.axis === "x" ? visible.cutsX : visible.cutsY).includes(c.k)
        const active = interactive && (drag ? drag.axis === c.axis && drag.to === c.k : hover === c)
        if (!active && !committed) return null
        const lineWidth = active ? 5.5 : interactive ? 4 : 3.5
        const line = {
          points: cutSegments(c, z),
          segments: true,
          dashed: !committed,
          dashSize: pitch * 0.22,
          gapSize: pitch * 0.13,
          depthTest: !interactive,
          toneMapped: false,
          raycast: NO_RAYCAST,
        }
        return (
          <group key={`${c.axis}-${c.k}`}>
            <OverlayLine {...line} color={colors.halo} lineWidth={lineWidth + 3} renderOrder={active ? 16 : 14} />
            <OverlayLine {...line} color={colors.stroke} lineWidth={lineWidth} renderOrder={active ? 17 : 15} />
          </group>
        )
      })}

      {(interactive || visible.pieces.length > 1) &&
        visible.pieces
          .filter((p) => !p.fits)
          .map((p) => {
            const fullRect = p.cells.length === (p.cellX[1] - p.cellX[0]) * (p.cellY[1] - p.cellY[0])
            return (
              <group key={`bad-${p.number}`}>
                {fullRect ? (
                  <mesh position={[(p.x0 + p.x1) / 2, (p.y0 + p.y1) / 2, z + 0.05]} renderOrder={12} raycast={NO_RAYCAST}>
                    <planeGeometry args={[Math.max(0.1, p.width - 1.6), Math.max(0.1, p.depth - 1.6)]} />
                    <meshBasicMaterial color={WARNING} transparent opacity={0.13} depthTest={!interactive} depthWrite={false} />
                  </mesh>
                ) : (
                  p.cells.map(([ix, iy]) => (
                    <mesh
                      key={`${ix},${iy}`}
                      position={[(xs[ix] + xs[ix + 1]) / 2, (ys[iy] + ys[iy + 1]) / 2, z + 0.05]}
                      renderOrder={12}
                      raycast={NO_RAYCAST}
                    >
                      <planeGeometry args={[xs[ix + 1] - xs[ix], ys[iy + 1] - ys[iy]]} />
                      <meshBasicMaterial color={WARNING} transparent opacity={0.13} depthTest={!interactive} depthWrite={false} />
                    </mesh>
                  ))
                )}
                <OverlayLine
                  points={pieceOutline(p, pitch, z + 0.1, xs, ys)}
                  segments
                  toneMapped={false}
                  color={WARNING}
                  lineWidth={2.5}
                  depthTest={!interactive}
                  renderOrder={13}
                  raycast={NO_RAYCAST}
                />
              </group>
            )
          })}

      {showLabels &&
        visible.pieces
          .filter((p) => !p.fits || (p.width * size.width) / width >= 140)
          .map((p) => {
            const pos = labelPosition(p, pitch, z + 0.5, xs, ys)
            if (!retains(section, pos)) return null
            return (
              <Html
                key={`lbl-${p.number}`}
                position={pos}
                center
                zIndexRange={[18, 0]}
                style={{ pointerEvents: "none" }}
              >
                <div
                  className={
                    p.fits
                      ? "rounded border border-border/80 bg-card/90 px-1.5 py-0.5 text-caption font-medium whitespace-nowrap text-foreground tabular-nums shadow-xs backdrop-blur-xs"
                      : "rounded border border-warning/60 bg-card px-1.5 py-0.5 text-caption font-semibold whitespace-nowrap text-warning tabular-nums shadow-xs backdrop-blur-xs"
                  }
                >
                  {t(p.fits ? "piece" : "pieceOverflow", {
                    number: formatNumber(p.number),
                    count: formatNumber(visible.pieces.length),
                    width: formatNumber(p.width),
                    depth: formatNumber(p.depth),
                  })}
                </div>
              </Html>
            )
          })}
    </group>
  )
}
