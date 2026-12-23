import { Html } from "@react-three/drei"
import { useTranslations } from "next-intl"
import { HtmlIntl, useHtmlIntl } from "./HtmlIntl"
import { useThree, type ThreeEvent } from "@react-three/fiber"
import { useEffect, useMemo, useRef, useState } from "react"
import * as THREE from "three"

import { OverlayLine } from "@/shared/ui/OverlayLine"
import { ClickGestureTracker, acceptClick, trackPointerTravel } from "@/shared/ui/clickGesture"
import { DragController } from "@/shared/ui/dragSession"
import { retains, retainsAny, sectionKey, useSection, type SectionPlane } from "@/shared/ui/sectionPlane"
import type { Controls } from "@/shared/ui/Viewport"
import { Button } from "@/components/ui/button"
import { formatNumber } from "@/shared/format"
import { dividerTop, plateTop, vaseFloorTop, type BinParams, type WallMode } from "@/tools/gridfinity/core/bin"
import { Segmented } from "./controls"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import {
  MIN_COMPARTMENT,
  compartments as listCompartments,
  getNode,
  minSize,
  other,
  snapWall,
  span,
  walls as listWalls,
  type Axis,
  type Compartment,
  type Layout,
  type LayoutContext,
  type Path,
  type Snap,
  type Wall,
} from "@/tools/gridfinity/core/layout"

export type AxisMode = "auto" | Axis

export type DividerSelection =
  | { kind: "wall"; id: string; fromCompartment?: string }
  | { kind: "compartment"; id: string }
  | null

interface Props {
  layout: Layout
  ctx: LayoutContext
  z: number
  grid: Record<Axis, number[]>
  axisMode: AxisMode
  selection: DividerSelection
  /** Wall awaiting a second Delete because its removal drops other walls. */
  removeArmed: string | null
  removeLoss: (wallId: string) => number
  onSelect: (s: DividerSelection) => void
  onSplit: (path: Path, axis: Axis, pos: number) => void
  onDragStart: () => void
  onWallMove: (wallId: string, pos: number) => void
  /** Every drag that started ends here exactly once. */
  onDragEnd: (mode: "commit" | "revert") => void
  onRequestRemove: (wallId: string) => void
  onSetWallPosition: (wallId: string, pos: number) => void
  wallMode: (wallId: string) => WallMode
  onSetWallMode: (wallId: string, mode: WallMode) => void
  hasCutout?: (wallId: string) => boolean
  onSetCutout: (wallId: string, on: boolean) => void
  onEditCutout?: (wallId: string) => void
}

export type Hover =
  | { kind: "wall"; wall: Wall }
  | { kind: "compartment"; comp: Compartment; axis: Axis; snap: Snap | null; at: number }
  | null

interface Drag {
  wallId: string
  axis: Axis
  lo: number
  hi: number
  minA: number
  minB: number
  dragging: boolean
}

const WALL_PICK_PX = 7
const SNAP_PX = 12
const LIFT = 0.08

const COLORS = {
  wall: "#e5e7eb",
  wallHover: "#fcd34d",
  wallSelected: "#f59e0b",
  preview: "#fcd34d",
  hoverFill: "#60a5fa",
  selectedFill: "#f59e0b",
}

const mm1 = (v: number) => formatNumber(v, 1, 1)

function Label({ position, children, tone = "default" }: { position: [number, number, number]; children: string; tone?: "default" | "muted" }) {
  if (!retains(useSection(), position)) return null
  return (
    <Html position={position} center zIndexRange={[20, 0]} style={{ pointerEvents: "none" }}>
      <div
        className={
          tone === "muted"
            ? "rounded bg-background/60 px-1 text-(length:--text-caption)/4 leading-4 text-muted-foreground tabular-nums"
            : "rounded bg-background/90 px-1.5 text-xs leading-5 font-medium whitespace-nowrap text-foreground tabular-nums shadow"
        }
      >
        {children}
      </div>
    </Html>
  )
}

function wallPoints(w: { axis: Axis; pos: number; from: number; to: number }, z: number): [number, number, number][] {
  return w.axis === "x"
    ? [
        [w.pos, w.from, z],
        [w.pos, w.to, z],
      ]
    : [
        [w.from, w.pos, z],
        [w.to, w.pos, z],
      ]
}

const at = (axis: Axis, a: number, b: number, z: number): [number, number, number] => (axis === "x" ? [a, b, z] : [b, a, z])

/** A wall counts only where its point nearest the pointer is kept, so the tolerance never reaches across the section plane. */
export function dividerHoverAt(
  x: number,
  y: number,
  z: number,
  o: {
    walls: readonly Wall[]
    comps: readonly Compartment[]
    thickness: number
    grid: Record<Axis, number[]>
    axisMode: AxisMode
    pick: number
    snapTol: number
    shift: boolean
    alt: boolean
    section: SectionPlane | null
  }
): Hover {
  const { section, thickness: d } = o
  if (!retains(section, [x, y, z])) return null
  let best: { wall: Wall; dist: number } | null = null
  for (const w of o.walls) {
    const [a, b] = w.axis === "x" ? [x, y] : [y, x]
    if (b < w.from - o.pick || b > w.to + o.pick) continue
    const dist = Math.abs(a - w.pos)
    if (dist > o.pick || (best && dist >= best.dist)) continue
    if (!retains(section, at(w.axis, w.pos, Math.min(w.to, Math.max(w.from, b)), z))) continue
    best = { wall: w, dist }
  }
  if (best) return { kind: "wall", wall: best.wall }
  const comp = o.comps.find(({ rect }) => x >= rect.x0 && x <= rect.x1 && y >= rect.y0 && y <= rect.y1)
  if (!comp) return null
  const w = comp.rect.x1 - comp.rect.x0
  const h = comp.rect.y1 - comp.rect.y0
  let axis: Axis = o.axisMode === "auto" ? (w >= h ? "x" : "y") : o.axisMode
  if (o.shift) axis = other(axis)
  const [s0, s1] = span(comp.rect, axis)
  const coord = axis === "x" ? x : y
  const across = axis === "x" ? y : x
  const can = s1 - s0 >= 2 * MIN_COMPARTMENT + d
  const snapped = can ? snapWall(coord, s0, s1, d, o.grid[axis], o.snapTol, o.alt) : null
  const snap = snapped && retains(section, at(axis, snapped.pos, across, z)) ? snapped : null
  return { kind: "compartment", comp, axis, snap, at: across }
}

/** Removable plates end at `plateTop`, below the fixed dividers' top; in vase mode walls rise from the bottom layers. */
export function wallBuiltZ(p: BinParams, removable: boolean): [number, number] {
  return [p.vaseMode ? vaseFloorTop(p) : p.floorTop, removable ? plateTop(p) : dividerTop(p)]
}

export function wallShownBySection(section: SectionPlane | null, wallId: string, layout: Layout, ctx: LayoutContext, [z0, z1]: readonly [number, number]): boolean {
  if (!section) return true
  const w = listWalls(layout, ctx).find((x) => x.id === wallId)
  if (!w) return true
  const half = ctx.thickness / 2
  const corners: [number, number, number][] = []
  for (const a of [w.pos - half, w.pos + half]) for (const b of [w.from, w.to]) for (const z of [z0, z1]) corners.push(at(w.axis, a, b, z))
  return retainsAny(section, corners)
}

function WallPopover({
  wall,
  ctx,
  z,
  loss,
  armed,
  mode,
  onSetPosition,
  onRemove,
  onSetMode,
  cutout,
  onSetCutout,
  onEditCutout,
  onClose,
}: {
  wall: Wall
  ctx: LayoutContext
  z: number
  loss: number
  armed: boolean
  mode: WallMode
  onSetPosition: (pos: number) => void
  onRemove: () => void
  onSetMode: (mode: WallMode) => void
  cutout?: boolean
  onSetCutout: (on: boolean) => void
  onEditCutout?: () => void
  onClose: () => void
}) {
  const t = useTranslations("gridfinity.ui.wall")
  const wallMode = useTranslations("gridfinity.options.wallMode")
  const intl = useHtmlIntl()
  const origin = span(ctx.rect, wall.axis)[0]
  const current = +(wall.pos - origin).toFixed(2)
  const [text, setText] = useState(formatNumber(current))
  const [lastCurrent, setLastCurrent] = useState(current)
  if (current !== lastCurrent) {
    setLastCurrent(current)
    setText(formatNumber(current))
  }
  const commit = () => {
    const v = Number(text.replace(",", "."))
    if (Number.isFinite(v)) onSetPosition(origin + v)
    else setText(formatNumber(current))
  }
  const mid = (wall.from + wall.to) / 2
  return (
    <Html position={at(wall.axis, wall.pos, mid, z)} zIndexRange={[30, 0]} style={{ transform: "translate(12px, -50%)" }}>
      <HtmlIntl intl={intl}>
        <div
          className="flex w-52 flex-col gap-1.5 rounded-md border bg-popover p-2 text-xs text-popover-foreground shadow-md"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-between">
            <span className="font-medium">{t("title")}</span>
            <button className="text-muted-foreground hover:text-foreground" onClick={onClose} aria-label={t("close")}>
              ×
            </button>
          </div>
          <label className="flex items-center gap-1">
            <span className="text-muted-foreground">{wall.axis === "x" ? t("fromLeft") : t("fromFront")}</span>
            <Input
              className="h-6 w-16 text-right tabular-nums"
              value={text}
              inputMode="decimal"
              onChange={(e) => setText(e.currentTarget.value)}
              onBlur={commit}
              onKeyDown={(e) => {
                if (e.key === "Enter") commit()
                if (e.key === "Escape") {
                  setText(formatNumber(current))
                  onClose()
                }
                e.stopPropagation()
              }}
            />
            <span className="text-muted-foreground">mm</span>
          </label>
          <p className="text-caption text-muted-foreground">{t("measure")}</p>
          <Segmented
            label={t("mode")}
            value={mode}
            options={[
              { value: "fixed", label: wallMode("fixed") },
              { value: "removable", label: wallMode("removable") },
              { value: "tall", label: wallMode("tall") },
            ]}
            onChange={onSetMode}
          />
          {cutout !== undefined && (
            <>
              <label className="flex items-center justify-between gap-2" title={t("cutoutTitle")}>
                <span>{t("cutout")}</span>
                <Switch size="sm" checked={cutout} onCheckedChange={onSetCutout} aria-label={t("cutoutLabel")} />
              </label>
              {cutout && onEditCutout && (
                <Button size="xs" variant="outline" onClick={onEditCutout}>
                  {t("editCutout")}
                </Button>
              )}
            </>
          )}
          {loss > 0 && (
            <p className="text-xs text-destructive">
              {t("loss", { count: loss, formatted: String(loss) })}
            </p>
          )}
          <Button size="xs" variant="destructive" onClick={onRemove}>
            {loss > 0 && armed ? t("confirm") : t("remove")}
          </Button>
        </div>
      </HtmlIntl>
    </Html>
  )
}

export function DividerOverlay(props: Props) {
  const { layout, ctx, z, grid, axisMode, selection } = props
  const section = useSection()
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera
  const size = useThree((s) => s.size)
  const get = useThree((s) => s.get)
  const hasControls = useThree((s) => s.controls !== null)
  const plane = useRef<THREE.Mesh>(null)
  const [hover, setHover] = useState<Hover>(null)
  const [drag, setDrag] = useState<Drag | null>(null)
  const dragRef = useRef<Drag | null>(null)
  const capture = useRef<{ target: Element; canvas: Element; pointerId: number } | null>(null)
  const suppressClick = useRef(false)
  const tracker = useRef(new ClickGestureTracker())
  useEffect(() => trackPointerTravel(window, tracker.current), [])
  const last = useRef<{ x: number; y: number; wpp: number; shift: boolean; alt: boolean } | null>(null)
  const cb = useRef(props)
  useEffect(() => {
    cb.current = props
  })

  const comps = useMemo(() => listCompartments(layout, ctx), [layout, ctx])
  const ws = useMemo(() => listWalls(layout, ctx), [layout, ctx])
  const d = ctx.thickness
  const zl = z + LIFT

  // R3F 9 does not forward pointercancel or lostpointercapture to mesh handlers.
  const [controller] = useState(() => new DragController())
  useEffect(() => {
    controller.setHandlers(
      (fx) => {
        if (fx === "begin") cb.current.onDragStart()
        if (fx === "commit") cb.current.onDragEnd("commit")
        if (fx === "revert") cb.current.onDragEnd("revert")
        if (fx === "select" && dragRef.current) cb.current.onSelect({ kind: "wall", id: dragRef.current.wallId })
      },
      () => {
        const c = capture.current
        capture.current = null
        for (const el of c ? [c.target, c.canvas] : []) {
          if (el.hasPointerCapture?.(c!.pointerId)) el.releasePointerCapture(c!.pointerId)
        }
        if (dragRef.current) suppressClick.current = true
        dragRef.current = null
        setDrag(null)
      }
    )
  }, [controller])

  // Unmounting mid-drag commits it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && controller.phase !== "idle") {
        e.stopPropagation()
        controller.escape()
      }
    }
    window.addEventListener("keydown", onKey, true)
    return () => window.removeEventListener("keydown", onKey, true)
  }, [controller])
  useEffect(
    () => () => {
      controller.dispose()
      const { controls, gl } = get()
      if (controls) (controls as unknown as Controls).enabled = true
      gl.domElement.style.cursor = ""
    },
    [get, controller]
  )

  const blockOrbit = hover?.kind === "wall" || drag !== null
  useEffect(() => {
    const controls = get().controls as Controls | null
    if (controls) controls.enabled = !blockOrbit
  }, [get, hasControls, blockOrbit])
  useEffect(() => {
    const h = hover
    get().gl.domElement.style.cursor = drag
      ? drag.axis === "x"
        ? "ew-resize"
        : "ns-resize"
      : h?.kind === "wall"
        ? h.wall.axis === "x"
          ? "ew-resize"
          : "ns-resize"
        : h?.kind === "compartment" && h.snap
          ? "crosshair"
          : ""
  }, [hover, drag, get])

  function computeHover(x: number, y: number, wpp: number, shift: boolean, alt: boolean): Hover {
    // The lines sit LIFT above the pick plane.
    return dividerHoverAt(x, y, zl, {
      walls: ws,
      comps,
      thickness: d,
      grid,
      axisMode,
      pick: Math.max(WALL_PICK_PX * wpp, d / 2),
      snapTol: SNAP_PX * wpp,
      shift,
      alt,
      section,
    })
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Shift" && e.key !== "Alt") return
      const l = last.current
      if (!l || controller.phase !== "idle") return
      l.shift = e.shiftKey
      l.alt = e.altKey
      if (e.key === "Alt") e.preventDefault()
      setHover(computeHover(l.x, l.y, l.wpp, l.shift, l.alt))
    }
    window.addEventListener("keydown", onKey)
    window.addEventListener("keyup", onKey)
    return () => {
      window.removeEventListener("keydown", onKey)
      window.removeEventListener("keyup", onKey)
    }
  })

  const planeKey = sectionKey(section)
  useEffect(() => {
    const l = last.current
    if (l && controller.phase === "idle") setHover(computeHover(l.x, l.y, l.wpp, l.shift, l.alt))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout, ctx, axisMode, planeKey])

  function localPoint(e: ThreeEvent<PointerEvent | MouseEvent>) {
    const p = plane.current!.worldToLocal(e.point.clone())
    const dist = camera.position.distanceTo(e.point)
    const wpp = (2 * dist * Math.tan((camera.fov * Math.PI) / 360)) / Math.max(1, size.height)
    return { x: p.x, y: p.y, wpp }
  }

  /** A tap has no hover before it. */
  function hoverAt(e: ThreeEvent<PointerEvent | MouseEvent>): Hover {
    const { x, y, wpp } = localPoint(e)
    last.current = { x, y, wpp, shift: e.nativeEvent.shiftKey, alt: e.nativeEvent.altKey }
    const h = computeHover(x, y, wpp, e.nativeEvent.shiftKey, e.nativeEvent.altKey)
    setHover(h)
    return h
  }

  function onPointerMove(e: ThreeEvent<PointerEvent>) {
    const { x, y, wpp } = localPoint(e)
    const shift = e.nativeEvent.shiftKey
    const alt = e.nativeEvent.altKey
    last.current = { x, y, wpp, shift, alt }
    const info = dragRef.current
    if (info) {
      const phase = controller.move(e.nativeEvent.clientX, e.nativeEvent.clientY)
      if (phase === "dragging") {
        if (!info.dragging) {
          info.dragging = true
          setDrag({ ...info })
        }
        const coord = info.axis === "x" ? x : y
        const snap = snapWall(coord, info.lo, info.hi, d, grid[info.axis], SNAP_PX * wpp, alt, info.minA, info.minB)
        cb.current.onWallMove(info.wallId, snap.pos)
      }
      return
    }
    setHover(computeHover(x, y, wpp, shift, alt))
  }

  function onPointerDown(e: ThreeEvent<PointerEvent>) {
    if (e.nativeEvent.button !== 0) return
    tracker.current.down(e.pointerId, e.nativeEvent.clientX, e.nativeEvent.clientY)
    const h = hoverAt(e)
    if (h?.kind !== "wall") return
    e.stopPropagation()
    // R3F receives the press before OrbitControls: disable orbit before its listener runs.
    const controls = get().controls as Controls | null
    if (controls) controls.enabled = false
    const w = h.wall
    const node = getNode(layout, w.path)
    if (node?.kind !== "split") return
    const target = e.target as unknown as Element
    const canvas = get().gl.domElement
    target.setPointerCapture(e.pointerId)
    try {
      canvas.setPointerCapture(e.pointerId)
    } catch {
      // The window listeners still end the drag.
    }
    capture.current = { target, canvas, pointerId: e.pointerId }
    dragRef.current = {
      wallId: w.id,
      axis: w.axis,
      lo: w.lo,
      hi: w.hi,
      minA: minSize(node.children[w.index], w.axis, d),
      minB: minSize(node.children[w.index + 1], w.axis, d),
      dragging: false,
    }
    setDrag(dragRef.current)
    controller.down(e.nativeEvent.clientX, e.nativeEvent.clientY, e.pointerId, window)
  }

  function onClick(e: ThreeEvent<MouseEvent>) {
    if (suppressClick.current) {
      suppressClick.current = false
      return
    }
    if (!acceptClick(tracker.current, e)) return // an orbit drag, not a click
    const h = hoverAt(e)
    if (h?.kind === "compartment" && h.snap) {
      props.onSplit(h.comp.path, h.axis, h.snap.pos)
    } else if (!h) {
      props.onSelect(null)
    }
  }

  const extent = Math.max(ctx.rect.x1 - ctx.rect.x0, ctx.rect.y1 - ctx.rect.y0) * 4 + 400

  const selectedWall = selection?.kind === "wall" ? ws.find((w) => w.id === selection.id) : undefined
  const selectedCompId =
    selection?.kind === "compartment" ? selection.id : selection?.kind === "wall" ? selection.fromCompartment : undefined
  const selectedComp = selectedCompId ? comps.find((c) => c.id === selectedCompId) : undefined
  const draggedWall = drag?.dragging ? ws.find((w) => w.id === drag.wallId) : undefined
  const hoveredWall = hover?.kind === "wall" ? hover.wall : undefined
  const sizesAround = (w: Wall) => [w.pos - d / 2 - w.lo, w.hi - w.pos - d / 2]

  const fill = (c: Compartment, color: string, opacity: number) => (
    <mesh position={[(c.rect.x0 + c.rect.x1) / 2, (c.rect.y0 + c.rect.y1) / 2, zl]} renderOrder={9}>
      <planeGeometry args={[c.rect.x1 - c.rect.x0, c.rect.y1 - c.rect.y0]} />
      <meshBasicMaterial color={color} transparent opacity={opacity} depthTest={false} depthWrite={false} />
    </mesh>
  )

  const neighbourLabels = (w: Wall) => {
    const [a, b] = sizesAround(w)
    const mid = (w.from + w.to) / 2
    return (
      <>
        <Label position={at(w.axis, (w.lo + w.pos - d / 2) / 2, mid, zl)}>{mm1(a)}</Label>
        <Label position={at(w.axis, (w.pos + d / 2 + w.hi) / 2, mid, zl)}>{mm1(b)}</Label>
      </>
    )
  }

  return (
    <group>
      <mesh
        ref={plane}
        position={[0, 0, z]}
        onPointerMove={onPointerMove}
        onPointerDown={onPointerDown}
        onClick={onClick}
        onPointerLeave={() => {
          if (!dragRef.current) {
            setHover(null)
            last.current = null
          }
        }}
      >
        <planeGeometry args={[extent, extent]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>

      {selectedComp && fill(selectedComp, COLORS.selectedFill, 0.16)}
      {hover?.kind === "compartment" && !drag && fill(hover.comp, COLORS.hoverFill, 0.14)}

      {ws.map((w) => {
        const active = draggedWall === w || (!drag && hoveredWall === w)
        const selected = selectedWall === w
        return (
          <OverlayLine
            key={w.id}
            points={wallPoints(w, zl)}
            color={selected ? COLORS.wallSelected : active ? COLORS.wallHover : COLORS.wall}
            lineWidth={selected || active ? 4 : 2}
            dashed={props.wallMode(w.id) === "removable"}
            dashSize={3}
            gapSize={1.5}
            depthTest={false}
            renderOrder={10}
          />
        )
      })}

      {comps.length > 1 &&
        comps.map((c, i) => (
          <Label key={c.id || c.path.join(".")} position={[(c.rect.x0 + c.rect.x1) / 2, (c.rect.y0 + c.rect.y1) / 2, zl]} tone="muted">
            {String(i + 1)}
          </Label>
        ))}

      {hover?.kind === "compartment" && hover.snap && !drag && (() => {
        const { comp, axis, snap } = hover
        const [s0, s1] = span(comp.rect, axis)
        const [o0, o1] = span(comp.rect, other(axis))
        const a = snap.pos - d / 2 - s0
        const b = s1 - snap.pos - d / 2
        const across = Math.min(o1 - 4, Math.max(o0 + 4, hover.at))
        return (
          <>
            <OverlayLine
              points={wallPoints({ axis, pos: snap.pos, from: o0, to: o1 }, zl)}
              color={COLORS.preview}
              lineWidth={2}
              dashed
              dashSize={2}
              gapSize={1.5}
              depthTest={false}
              renderOrder={11}
            />
            <Label position={at(axis, (s0 + snap.pos - d / 2) / 2, across, zl)}>{mm1(a)}</Label>
            <Label position={at(axis, (snap.pos + d / 2 + s1) / 2, across, zl)}>{mm1(b)}</Label>
          </>
        )
      })()}

      {draggedWall && neighbourLabels(draggedWall)}
      {!drag && hoveredWall && neighbourLabels(hoveredWall)}

      {selectedWall && !drag?.dragging && (
        <WallPopover
          key={selectedWall.id}
          wall={selectedWall}
          ctx={ctx}
          z={zl}
          loss={props.removeLoss(selectedWall.id)}
          armed={props.removeArmed === selectedWall.id}
          mode={props.wallMode(selectedWall.id)}
          onSetPosition={(pos) => props.onSetWallPosition(selectedWall.id, pos)}
          onRemove={() => props.onRequestRemove(selectedWall.id)}
          onSetMode={(m) => props.onSetWallMode(selectedWall.id, m)}
          cutout={props.hasCutout?.(selectedWall.id)}
          onSetCutout={(v) => props.onSetCutout(selectedWall.id, v)}
          onEditCutout={props.onEditCutout ? () => props.onEditCutout?.(selectedWall.id) : undefined}
          onClose={() => props.onSelect(null)}
        />
      )}
    </group>
  )
}
