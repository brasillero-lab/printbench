import { Html } from "@react-three/drei"
import { useThree } from "@react-three/fiber"
import { useTranslations } from "next-intl"
import { useCallback, useEffect, useMemo, useRef, type CSSProperties, type Ref } from "react"
import * as THREE from "three"

import { clampPopoverPosition, popoverBounds } from "./CompartmentOverlay"
import { GRAZING_DOT, MIN_SCREEN_PX_PER_MM, snapValue, type CutoutDragMapping, type GeoRay } from "./CutoutOverlay"
import { Num, hasPocketLength, type PocketSelection } from "./PocketPanel"
import { Button } from "@/components/ui/button"
import { formatNumber } from "@/shared/format"
import type { Compartment } from "@/tools/gridfinity/core/layout"
import { drawableFootprint, partsBox, type PlacedPocket, type PocketFill, type PocketItem, type PocketShape, type PocketShapeKind } from "@/tools/gridfinity/core/pockets"
import type { Analysis } from "@/tools/gridfinity/core/project/diagnostics"
import { diagnosticText, type Translate } from "./messageText"
import { HtmlIntl, useHtmlIntl } from "./HtmlIntl"

type Vec3 = [number, number, number]

export type PocketHandleKind = "width" | "length"

export interface PocketHandleSpec {
  kind: PocketHandleKind
  axis: [number, number]
  /** The mouth's edge: half the item size, half the clearance, the chamfer. */
  reach: number
  position: [number, number]
}

/** Needs only finite inputs, not a valid shape, so an invalid draft can be dragged back. */
export function pocketHandles(p: Pick<PocketItem, "shape" | "x" | "y" | "rotation" | "width" | "length" | "clearance" | "chamfer">): PocketHandleSpec[] {
  if (![p.x, p.y, p.rotation, p.width, p.clearance, p.chamfer].every(Number.isFinite)) return []
  const a = (p.rotation * Math.PI) / 180
  const c = Math.cos(a)
  const s = Math.sin(a)
  const grow = p.clearance / 2 + p.chamfer
  const at = (kind: PocketHandleKind, axis: [number, number], reach: number): PocketHandleSpec => ({ kind, axis, reach, position: [p.x + axis[0] * reach, p.y + axis[1] * reach] })
  const out = [at("width", [c, s], p.width / 2 + grow)]
  if (hasPocketLength(p.shape) && Number.isFinite(p.length)) out.push(at("length", [-s, c], p.length / 2 + grow))
  return out
}

/** mm */
export const HANDLE_HALF = 1.2
const EDITOR_CLEARANCE = 2

/** Past the right and top of the outline and handles: the popover opens right of and below its anchor. */
export function pocketEditorAnchor(it: PocketItem): [number, number] {
  const xs: number[] = []
  const ys: number[] = []
  const fp = drawableFootprint({ shape: it, x: it.x, y: it.y, rotation: it.rotation, source: { kind: "item", id: it.id, index: 0 } })
  if (fp) {
    const b = partsBox(fp)
    xs.push(b.x1)
    ys.push(b.y1)
  }
  for (const h of pocketHandles(it)) {
    xs.push(h.position[0] + HANDLE_HALF)
    ys.push(h.position[1] + HANDLE_HALF)
  }
  const x = Math.max(...xs) + EDITOR_CLEARANCE
  const y = Math.max(...ys)
  if (Number.isFinite(x) && Number.isFinite(y)) return [x, y]
  return Number.isFinite(it.x) && Number.isFinite(it.y) ? [it.x, it.y] : [0, 0]
}

/** mm; the fine step applies with Alt. */
export const POCKET_DRAG_STEP = 0.5
export const POCKET_DRAG_FINE_STEP = 0.1

/** The centre stays, so the size changes by 2·du; at least one step, so a drag past the centre never flips it. */
export function pocketHandleValue(initial: number, du: number, alt: boolean): number {
  if (du === 0 || !Number.isFinite(du) || !Number.isFinite(initial)) return initial
  const step = alt ? POCKET_DRAG_FINE_STEP : POCKET_DRAG_STEP
  return Math.max(step, snapValue(initial + 2 * du, step))
}

/** The key under `gridfinity.ui.pocket.dimension` of the size a handle changes. */
export function pocketDimensionName(kind: PocketHandleKind, shape: PocketShapeKind): "length" | "diameter" | "flats" | "width" {
  if (kind === "length") return "length"
  return shape === "circle" ? "diameter" : shape === "polygon" ? "flats" : "width"
}

export function pocketDragMapping(ray: GeoRay, anchor: Vec3, axis: [number, number], pointer: [number, number], project: (p: Vec3) => [number, number] | null): CutoutDragMapping {
  if (Math.abs(ray.dir[2]) >= GRAZING_DOT) return { kind: "plane", point: [...anchor], normal: [0, 0, 1] }
  const a = project(anchor)
  const b = project([anchor[0] + axis[0], anchor[1] + axis[1], anchor[2]])
  if (!a || !b) return { kind: "none" }
  const px: [number, number] = [b[0] - a[0], b[1] - a[1]]
  if (![...px, ...pointer].every(Number.isFinite) || Math.hypot(px[0], px[1]) < MIN_SCREEN_PX_PER_MM) return { kind: "none" }
  return { kind: "screen", axis: "u", x0: pointer[0], y0: pointer[1], px }
}

export const handlePickRadius = (pointerType: string) => (pointerType === "mouse" ? 10 : 22)

export function pickPocketHandle(screen: readonly ([number, number] | null)[], x: number, y: number, radius: number): number | null {
  let best: number | null = null
  let bestD = radius
  screen.forEach((s, i) => {
    if (!s) return
    const d = Math.hypot(s[0] - x, s[1] - y)
    if (d <= bestD) {
      best = i
      bestD = d
    }
  })
  return best
}

export type PocketEditorTarget =
  | { kind: "item"; id: string; number: number; shape: PocketShape; anchor: [number, number]; entity: string }
  | { kind: "fill"; id: string; number: number; shape: PocketShape; anchor: [number, number]; entity: string; copies: number; auto: boolean }

/** A grid that places no pocket or a shape with no outline still resolves, so a bad draft stays editable. */
export function resolvePocketEditorTarget(
  items: readonly PocketItem[],
  fills: Readonly<Record<string, PocketFill>>,
  comps: readonly Pick<Compartment, "id" | "rect">[],
  placed: readonly PlacedPocket[],
  selection: PocketSelection
): PocketEditorTarget | null {
  if (!selection) return null
  if (selection.kind === "item") {
    const index = items.findIndex((it) => it.id === selection.id)
    if (index < 0) return null
    const it = items[index]
    return { kind: "item", id: it.id, number: index + 1, shape: it, anchor: pocketEditorAnchor(it), entity: it.id }
  }
  const fill = fills[selection.id]
  const index = comps.findIndex((c) => c.id === selection.id)
  if (!fill || index < 0) return null
  const r = comps[index].rect
  const copies = placed.reduce((n, q) => n + (q.source.kind === "fill" && q.source.compartmentId === selection.id ? 1 : 0), 0)
  return {
    kind: "fill",
    id: selection.id,
    number: index + 1,
    shape: fill,
    anchor: [(r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2],
    entity: `fill:${selection.id}`,
    copies,
    auto: !(fill.countX > 0) || !(fill.countY > 0),
  }
}

export interface PocketEditorMessage {
  text: string
  severity: "error" | "warning"
}

export function pocketEditorMessages(analysis: Analysis | null, entity: string, text: Translate): PocketEditorMessage[] {
  if (!analysis) return []
  const out: PocketEditorMessage[] = []
  for (const d of analysis.diagnostics) {
    if (d.severity === "info" || !d.entities.some((e) => e.kind === "pocket" && e.id === entity)) continue
    out.push({ text: text(diagnosticText(d)), severity: d.severity })
  }
  return out.sort((a, b) => Number(b.severity === "error") - Number(a.severity === "error"))
}

const MAX_EDITOR_MESSAGES = 2

export interface PocketEditorViewProps {
  target: PocketEditorTarget
  messages: readonly PocketEditorMessage[]
  containerRef?: Ref<HTMLDivElement>
  style?: CSSProperties
  onChange: (patch: Partial<PocketShape>, key: string) => void
  onOpenPanel: () => void
  onClose: () => void
}

export function PocketEditorView({ target, messages, containerRef, style, onChange, onOpenPanel, onClose }: PocketEditorViewProps) {
  const t = useTranslations("gridfinity.ui.pocket")
  const { shape } = target
  const s = shape.shape
  const title = t(target.kind === "item" ? "free" : "fillTitle", { number: String(target.number) })
  const widthName = t(`dimension.${pocketDimensionName("width", s)}`)
  const stop = (e: { stopPropagation: () => void }) => e.stopPropagation()
  const shown = messages.slice(0, MAX_EDITOR_MESSAGES)
  return (
    <div
      ref={containerRef}
      style={style}
      className="flex w-56 flex-col gap-2 overflow-y-auto rounded-md border bg-popover p-2.5 text-xs text-popover-foreground shadow-md"
      role="dialog"
      aria-label={t("editor.label", { title })}
      onPointerDown={stop}
      onPointerMove={stop}
      onClick={stop}
      onWheel={stop}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation()
          onClose()
        }
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="truncate font-medium" title={title}>
          {title}
        </span>
        <button type="button" className="shrink-0 text-muted-foreground hover:text-foreground" onClick={onClose} aria-label={t("editor.close")}>
          ×
        </button>
      </div>
      <span className="text-xs text-muted-foreground">{t("editor.shapeNote", { shape: t(`shapeName.${s}`) })}</span>
      {target.kind === "fill" && (
        <p className="text-xs text-muted-foreground">
          {target.copies > 0
            ? t(target.auto ? "editor.copiesAuto" : "editor.copies", { count: String(target.copies) })
            : t(target.auto ? "editor.noneAuto" : "editor.none")}
        </p>
      )}
      <div className="flex flex-col gap-1">
        <Num label={widthName} ariaLabel={t("editor.dimensionLabel", { name: widthName })} title={t("itemSize")} value={shape.width} onChange={(v) => onChange({ width: v }, "width")} />
        {hasPocketLength(s) && <Num label={t("dimension.length")} ariaLabel={t("editor.dimensionLabel", { name: t("dimension.length") })} value={shape.length} onChange={(v) => onChange({ length: v }, "length")} />}
        {s === "rounded" && <Num label={t("editor.cornerRadius")} ariaLabel={t("editor.cornerRadiusLabel")} value={shape.radius} onChange={(v) => onChange({ radius: v }, "radius")} />}
        <Num label={t("editor.depth")} ariaLabel={t("editor.depthLabel")} title={t("depthTitle")} value={shape.depth} onChange={(v) => onChange({ depth: v }, "depth")} />
      </div>
      {shown.length > 0 && (
        <ul className="flex flex-col gap-0.5 text-xs" role="status">
          {shown.map((m, i) => (
            <li key={i} className={m.severity === "error" ? "text-destructive" : "text-warning"}>
              {m.text}
            </li>
          ))}
          {messages.length > shown.length && <li className="text-muted-foreground">{t("editor.more", { count: String(messages.length - shown.length) })}</li>}
        </ul>
      )}
      <div className="flex flex-col gap-1 border-t pt-1.5">
        <Button type="button" size="xs" variant="outline" className="w-full" onClick={onOpenPanel}>
          {t("editor.openPanel")}
        </Button>
      </div>
    </div>
  )
}

const POPOVER_DEFAULT_H = 200

export function PocketEditorOverlay({
  target,
  z,
  topInset = 0,
  ...view
}: Omit<PocketEditorViewProps, "containerRef" | "style"> & { z: number; topInset?: number }) {
  const size = useThree((s) => s.size)
  const get = useThree((s) => s.get)
  const intl = useHtmlIntl()
  const popoverRef = useRef<HTMLDivElement>(null)
  const tmp = useMemo(() => new THREE.Vector3(), [])
  const calculatePosition = useCallback(
    (el: THREE.Object3D, camera: THREE.Camera, viewport: { width: number; height: number }) => {
      tmp.setFromMatrixPosition(el.matrixWorld).project(camera)
      const anchorX = (tmp.x * 0.5 + 0.5) * viewport.width
      const anchorY = (-tmp.y * 0.5 + 0.5) * viewport.height
      const bounds = popoverBounds(viewport.width, viewport.height, topInset)
      const w = popoverRef.current?.offsetWidth || bounds.maxWidth
      const h = popoverRef.current?.offsetHeight || Math.min(POPOVER_DEFAULT_H, bounds.maxHeight)
      return clampPopoverPosition(anchorX, anchorY, viewport.width, viewport.height, w, h, topInset)
    },
    [tmp, topInset]
  )
  const style = useMemo<CSSProperties>(() => {
    const b = popoverBounds(size.width, size.height, topInset)
    return { maxWidth: b.maxWidth, maxHeight: b.maxHeight }
  }, [size.width, size.height, topInset])
  // The popover measures itself after its first render: draw once more to place it.
  const key = `${target.kind}:${target.id}`
  useEffect(() => {
    get().invalidate()
    if (typeof requestAnimationFrame !== "function") return
    const raf = requestAnimationFrame(() => get().invalidate())
    return () => cancelAnimationFrame(raf)
  }, [key, topInset, size.width, size.height, get])
  return (
    <Html position={[target.anchor[0], target.anchor[1], z]} zIndexRange={[30, 0]} calculatePosition={calculatePosition}>
      <HtmlIntl intl={intl}>
        <PocketEditorView target={target} containerRef={popoverRef} style={style} {...view} />
      </HtmlIntl>
    </Html>
  )
}

export const formatPocketReadout = (t: ReturnType<typeof useTranslations<"gridfinity.ui.pocket">>, kind: PocketHandleKind, shape: PocketShapeKind, value: number) =>
  t("readout", { name: t(`dimension.${pocketDimensionName(kind, shape)}`), value: formatNumber(value, 2) })
