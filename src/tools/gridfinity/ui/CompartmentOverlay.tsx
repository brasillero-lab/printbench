import { Html } from "@react-three/drei"
import { useTranslations } from "next-intl"
import { HtmlIntl, useHtmlIntl } from "./HtmlIntl"
import { useFrame, useThree, type ThreeEvent } from "@react-three/fiber"
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type Ref } from "react"
import * as THREE from "three"

import { OverlayLine } from "@/shared/ui/OverlayLine"
import { useInputDraft } from "@/shared/ui/useInputDraft"
import { ClickGestureTracker, acceptClick, trackPointerTravel } from "@/shared/ui/clickGesture"
import { mm, num } from "./controls"
import { useDiagnostics } from "./diagnosticsContext"
import type { DividerSelection } from "./DividerOverlay"
import { useCompartmentOptions } from "./options"
import { retains, sectionKey, useSection, type SectionPlane } from "@/shared/ui/sectionPlane"
import { canSplitCompartmentEqual, type PocketFix, type PocketRefusal } from "./viewportModes"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import type { BinParams } from "@/tools/gridfinity/core/bin"
import type { Analysis } from "@/tools/gridfinity/core/project/diagnostics"
import { diagnosticText, useMessageText, type Translate } from "./messageText"
import { WALL_SIDES, type WallSide } from "@/tools/gridfinity/core/cutouts"
import {
  compartments as listCompartments,
  type Axis,
  type Compartment,
  type Layout,
  type LayoutContext,
  type Path,
  type Rect,
} from "@/tools/gridfinity/core/layout"
import type { ScoopStyle } from "@/tools/gridfinity/core/scoops"
import type { TabStyle } from "@/tools/gridfinity/core/tabs"

const LIFT = 0.25
const POPOVER_PAD = 8
const POPOVER_GAP = 12
const POPOVER_DEFAULT_W = 240
const POPOVER_DEFAULT_H = 280
const COLORS = {
  hover: "#fde68a",
  selected: "#f59e0b",
}

export function isCameraAbovePlane(cameraLocalZ: number, planeZ: number): boolean {
  return cameraLocalZ > planeZ + 1e-3
}

export function popoverBounds(
  viewportW: number,
  viewportH: number,
  topInset = 0
): { minY: number; maxWidth: number; maxHeight: number } {
  const safeTop = Math.max(viewportW >= 580 ? 50 : 0, Math.ceil(topInset))
  const minY = Math.max(POPOVER_PAD, safeTop + POPOVER_PAD)
  const availW = Math.max(0, viewportW - 2 * POPOVER_PAD)
  // A floating footer can have a second row for the cutting plane or the divider axis.
  const footer = viewportW >= 1000 && viewportH > 200 ? 100 : 0
  const availH = Math.max(0, viewportH - footer - minY - POPOVER_PAD)
  return {
    minY,
    maxWidth: viewportW > 0 ? Math.min(POPOVER_DEFAULT_W, availW) : POPOVER_DEFAULT_W,
    maxHeight: viewportH > 0 ? availH : POPOVER_DEFAULT_H,
  }
}

/** Must fit at 320 × 280 px: right of the anchor, then left, then clamped. */
export function clampPopoverPosition(
  anchorX: number,
  anchorY: number,
  viewportW: number,
  viewportH: number,
  panelW: number,
  panelH: number,
  topInset = 0
): [number, number] {
  const { minY, maxHeight } = popoverBounds(viewportW, viewportH, topInset)
  const availW = Math.max(0, viewportW - 2 * POPOVER_PAD)
  const w = Math.min(panelW, availW)
  const h = Math.min(panelH, maxHeight)
  const maxX = Math.max(POPOVER_PAD, viewportW - POPOVER_PAD - w)
  const maxY = minY + maxHeight - h

  let x: number
  if (anchorX + POPOVER_GAP + w <= viewportW - POPOVER_PAD) {
    x = anchorX + POPOVER_GAP
  } else if (anchorX - POPOVER_GAP - w >= POPOVER_PAD) {
    x = anchorX - POPOVER_GAP - w
  } else {
    x = Math.min(Math.max(anchorX - w / 2, POPOVER_PAD), maxX)
  }
  x = Math.min(Math.max(x, POPOVER_PAD), maxX)

  const y = Math.min(Math.max(anchorY - h / 2, minY), maxY)
  return [Math.round(x), Math.round(y)]
}

function rectOutline(rect: Rect, z: number): [number, number, number][] {
  return [
    [rect.x0, rect.y0, z],
    [rect.x1, rect.y0, z],
    [rect.x1, rect.y1, z],
    [rect.x0, rect.y1, z],
    [rect.x0, rect.y0, z],
  ]
}

function PopoverSelect<T extends string>({
  label,
  ariaLabel,
  value,
  fallback,
  options,
  onChange,
}: {
  label: string
  ariaLabel: string
  value: T | undefined
  fallback: T
  options: readonly { value: T; label: string }[]
  onChange: (v: T | undefined) => void
}) {
  const c = useTranslations("gridfinity.ui.common")
  return (
    <label className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
      <span className="shrink-0">{label}</span>
      <NativeSelect
        size="sm"
        className="min-w-0 flex-1"
        aria-label={ariaLabel}
        value={value ?? ""}
        onChange={(e) => onChange((e.currentTarget.value || undefined) as T | undefined)}
      >
        <NativeSelectOption value="">{c("default", { label: options.find((o) => o.value === fallback)?.label ?? fallback })}</NativeSelectOption>
        {options.map((o) => (
          <NativeSelectOption key={o.value} value={o.value}>
            {o.label}
          </NativeSelectOption>
        ))}
      </NativeSelect>
    </label>
  )
}

/** The messages go under the input, so it stays put while validation changes. */
function PopoverTabText({
  n,
  value,
  fallback,
  issues,
  focus,
  onClaimFocus,
  onChange,
}: {
  n: number
  value: string | undefined
  fallback: string
  issues: readonly { key: string; text: string; severity: "error" | "warning" }[]
  focus: number | null
  onClaimFocus?: (n: number) => boolean
  onChange: (v: string | undefined) => void
}) {
  const t = useTranslations("gridfinity.ui.compartment")
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (focus === null || !onClaimFocus?.(focus)) return
    ref.current?.focus()
    ref.current?.select()
  }, [focus, onClaimFocus])
  const id = `texto-etiqueta-${n}`
  // drei's Html renders in its own React root: the typed text is held here until the bin's catches up.
  const draft = useInputDraft(value, value ?? fallback)
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-baseline justify-between gap-2 text-xs text-muted-foreground">
        <label htmlFor={id}>{t("tabText")}</label>
        <span className="truncate">{value === undefined ? t("textDefault") : value.trim() === "" ? t("textNone") : t("textOwn")}</span>
      </div>
      <div className="flex items-center gap-1">
        <Input
          ref={ref}
          id={id}
          aria-label={t("tabTextLabel", { number: String(n) })}
          className="h-6.5 min-w-0 flex-1 px-1.5 text-xs"
          value={draft.value}
          placeholder={t("textNone")}
          maxLength={80}
          aria-invalid={issues.some((i) => i.severity === "error") || undefined}
          aria-describedby={issues.length ? `${id}-msg` : undefined}
          onChange={(e) => {
            draft.onType(e.currentTarget.value, { value: e.currentTarget.value })
            onChange(e.currentTarget.value)
          }}
          onBlur={draft.onBlur}
        />
        {value !== undefined && (
          <Button size="xs" variant="ghost" className="shrink-0 px-1.5" onClick={() => onChange(undefined)}>
            {t("useDefault")}
          </Button>
        )}
      </div>
      {issues.length > 0 && (
        <div id={`${id}-msg`} className="flex flex-col gap-0.5">
          {issues.map((i) => (
            <p key={i.key} className={i.severity === "error" ? "text-xs leading-snug text-destructive" : "text-xs leading-snug text-warning"}>
              {i.text}
            </p>
          ))}
        </div>
      )}
    </div>
  )
}

export interface CompartmentPopoverViewProps {
  index: number
  width: number
  depth: number
  vaseMode: boolean
  canSplitX2: boolean
  canSplitX3: boolean
  canSplitY2: boolean
  canSplitY3: boolean
  tabStyle: TabStyle | undefined
  tabFallback: TabStyle
  tabSide: WallSide | undefined
  tabSideFallback: WallSide
  tabText?: string | undefined
  tabTextFallback?: string
  tabTextAvailable?: boolean
  tabTextIssues?: readonly { key: string; text: string; severity: "error" | "warning" }[]
  tabTextFocus?: number | null
  onClaimFocus?: (n: number) => boolean
  scoopStyle: ScoopStyle | undefined
  scoopFallback: ScoopStyle
  scoopSide: WallSide | undefined
  scoopSideFallback: WallSide
  hasPocketFill: boolean
  pocketNote?: string | null
  pocketFixes?: readonly { label: string; onApply: () => void }[]
  containerRef?: Ref<HTMLDivElement>
  style?: CSSProperties
  onSplitEqual: (axis: Axis, count: number) => void
  onTabStyle: (v: TabStyle | undefined) => void
  onTabSide: (v: WallSide | undefined) => void
  onTabText?: (v: string | undefined) => void
  onScoopStyle: (v: ScoopStyle | undefined) => void
  onScoopSide: (v: WallSide | undefined) => void
  onAddPocket: () => void
  onEditPocketFill?: () => void
  onClose: () => void
}

export function CompartmentPopoverView({
  index,
  width,
  depth,
  vaseMode,
  canSplitX2,
  canSplitX3,
  canSplitY2,
  canSplitY3,
  tabStyle,
  tabFallback,
  tabSide,
  tabSideFallback,
  tabText,
  tabTextFallback = "",
  tabTextAvailable = false,
  tabTextIssues = [],
  tabTextFocus = null,
  onClaimFocus,
  scoopStyle,
  scoopFallback,
  scoopSide,
  scoopSideFallback,
  hasPocketFill,
  pocketNote,
  pocketFixes = [],
  containerRef,
  style,
  onSplitEqual,
  onTabStyle,
  onTabSide,
  onTabText,
  onScoopStyle,
  onScoopSide,
  onAddPocket,
  onEditPocketFill,
  onClose,
}: CompartmentPopoverViewProps) {
  const t = useTranslations("gridfinity.ui.compartment")
  const options = useCompartmentOptions()
  const n = index + 1
  const number = String(n)
  const effectiveTab = tabStyle ?? tabFallback
  const effectiveScoop = scoopStyle ?? scoopFallback
  const showTabSide = effectiveTab !== "none" || (tabSide !== undefined && !WALL_SIDES.includes(tabSide))
  const showScoopSide = effectiveScoop !== "none" || (scoopSide !== undefined && !WALL_SIDES.includes(scoopSide))

  return (
    <div
      ref={containerRef}
      style={style}
      className="flex w-60 max-w-full flex-col gap-2 overflow-y-auto rounded-md border bg-popover p-2.5 text-xs text-popover-foreground shadow-md"
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing) return
        event.preventDefault()
        event.stopPropagation()
        onClose()
        document.getElementById("previa")?.focus({ preventScroll: true })
      }}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1 flex-col flex">
          <span className="truncate font-medium">{t("title", { number })}</span>
          <span className="text-xs text-muted-foreground tabular-nums">
            {num(mm(width))} × {num(mm(depth))} mm
          </span>
        </div>
        <button
          type="button"
          className="shrink-0 text-muted-foreground hover:text-foreground"
          onClick={onClose}
          aria-label={t("close")}
        >
          ×
        </button>
      </div>

      <div className="flex flex-col gap-1">
        <span className="text-xs text-muted-foreground">{t("split")}</span>
        <div className="grid grid-cols-4 gap-1">
          <Button
            size="xs"
            variant="outline"
            disabled={!canSplitX2}
            aria-label={t("splitLabel", { count: "2", axis: "X" })}
            onClick={() => onSplitEqual("x", 2)}
          >
            ÷2 X
          </Button>
          <Button
            size="xs"
            variant="outline"
            disabled={!canSplitX3}
            aria-label={t("splitLabel", { count: "3", axis: "X" })}
            onClick={() => onSplitEqual("x", 3)}
          >
            ÷3 X
          </Button>
          <Button
            size="xs"
            variant="outline"
            disabled={!canSplitY2}
            aria-label={t("splitLabel", { count: "2", axis: "Y" })}
            onClick={() => onSplitEqual("y", 2)}
          >
            ÷2 Y
          </Button>
          <Button
            size="xs"
            variant="outline"
            disabled={!canSplitY3}
            aria-label={t("splitLabel", { count: "3", axis: "Y" })}
            onClick={() => onSplitEqual("y", 3)}
          >
            ÷3 Y
          </Button>
        </div>
      </div>

      {!vaseMode && (
        <>
          <div className="flex flex-col gap-1 border-t pt-1.5">
            <PopoverSelect
              label={t("tab")}
              ariaLabel={t("tabLabel", { number })}
              value={tabStyle}
              fallback={tabFallback}
              options={options.tab}
              onChange={onTabStyle}
            />
            {showTabSide && (
              <PopoverSelect
                label={t("side")}
                ariaLabel={t("tabSideLabel", { number })}
                value={tabSide}
                fallback={tabSideFallback}
                options={options.side}
                onChange={onTabSide}
              />
            )}
            {effectiveTab !== "none" && tabTextAvailable && onTabText && (
              <PopoverTabText n={n} value={tabText} fallback={tabTextFallback} issues={tabTextIssues} focus={tabTextFocus} onClaimFocus={onClaimFocus} onChange={onTabText} />
            )}
          </div>

          <div className="flex flex-col gap-1 border-t pt-1.5">
            <PopoverSelect
              label={t("scoop")}
              ariaLabel={t("scoopLabel", { number })}
              value={scoopStyle}
              fallback={scoopFallback}
              options={options.scoop}
              onChange={onScoopStyle}
            />
            {showScoopSide && (
              <PopoverSelect
                label={t("side")}
                ariaLabel={t("scoopSideLabel", { number })}
                value={scoopSide}
                fallback={scoopSideFallback}
                options={options.side}
                onChange={onScoopSide}
              />
            )}
          </div>

          <div className="flex flex-col gap-1 border-t pt-1.5">
            <div className="flex flex-wrap items-center gap-1">
              <Button size="xs" variant="outline" className="flex-1" onClick={onAddPocket}>
                {t("addPocket")}
              </Button>
              {hasPocketFill && onEditPocketFill && (
                <Button size="xs" variant="ghost" onClick={onEditPocketFill}>
                  {t("editGrid")}
                </Button>
              )}
            </div>
            {pocketNote && (
              <p className="text-xs leading-snug text-muted-foreground" role="status">
                {pocketNote} {pocketFixes.length ? t("placeOr") : t("place")}
              </p>
            )}
            {pocketFixes.map((f) => (
              <Button key={f.label} size="xs" variant="secondary" className="h-auto min-h-6 justify-start text-left whitespace-normal" onClick={f.onApply}>
                {f.label}
              </Button>
            ))}
          </div>
        </>
      )}
    </div>
  )
}

export function compartmentPopoverProps(
  params: BinParams,
  layout: Layout,
  ctx: LayoutContext,
  comp: Compartment,
  index: number,
  callbacks: Pick<
    CompartmentPopoverViewProps,
    "onSplitEqual" | "onTabStyle" | "onTabSide" | "onTabText" | "onScoopStyle" | "onScoopSide" | "onAddPocket" | "onEditPocketFill" | "onClose"
  >,
  refusal: PocketRefusal | null = null,
  onApplyPocketFix: (fix: PocketFix) => void = () => {},
  analysis: Analysis | null = null,
  text: Translate = (m) => (typeof m === "string" ? m : "")
): CompartmentPopoverViewProps {
  return {
    index,
    width: comp.rect.x1 - comp.rect.x0,
    depth: comp.rect.y1 - comp.rect.y0,
    vaseMode: params.vaseMode,
    canSplitX2: canSplitCompartmentEqual(layout, comp.path, "x", 2, ctx),
    canSplitX3: canSplitCompartmentEqual(layout, comp.path, "x", 3, ctx),
    canSplitY2: canSplitCompartmentEqual(layout, comp.path, "y", 2, ctx),
    canSplitY3: canSplitCompartmentEqual(layout, comp.path, "y", 3, ctx),
    tabStyle: params.tabOverrides?.[comp.id],
    tabFallback: params.tabStyle,
    tabSide: params.tabSideOverrides?.[comp.id],
    tabSideFallback: params.tabSide,
    tabText: params.tabTextOverrides?.[comp.id],
    tabTextFallback: params.tabText,
    tabTextAvailable: !params.solid,
    tabTextIssues: tabTextIssuesOf(analysis, comp.id, text),
    scoopStyle: params.scoopOverrides?.[comp.id],
    scoopFallback: params.scoopStyle,
    scoopSide: params.scoopSideOverrides?.[comp.id],
    scoopSideFallback: params.scoopSide,
    hasPocketFill: Boolean(params.pocketFills?.[comp.id]),
    pocketNote: refusal?.reason ?? null,
    pocketFixes: refusal?.fixes.map((fix) => ({ label: fix.label, onApply: () => onApplyPocketFix(fix) })) ?? [],
    ...callbacks,
  }
}

export function tabTextIssuesOf(analysis: Analysis | null, compartmentId: string, text: Translate): { key: string; text: string; severity: "error" | "warning" }[] {
  if (!analysis) return []
  return analysis.diagnostics
    .filter((d) => d.rule === "bin.tabText" && d.severity !== "info" && d.entities.some((e) => e.kind === "compartment" && e.id === compartmentId))
    .map((d) => ({ key: `${d.rule}#${d.instance}`, text: text(diagnosticText(d)), severity: d.severity === "error" ? "error" : "warning" }))
}

export function compartmentAtHit(comps: readonly Compartment[], x: number, y: number, z: number, section: SectionPlane | null): Compartment | undefined {
  if (!retains(section, [x, y, z])) return undefined
  return comps.find(({ rect }) => x >= rect.x0 && x <= rect.x1 && y >= rect.y0 && y <= rect.y1)
}

interface Props {
  params: BinParams
  layout: Layout
  ctx: LayoutContext
  z: number
  topInset?: number
  selection: DividerSelection
  onSelect: (s: DividerSelection) => void
  onSplitEqual: (path: Path, axis: Axis, count: number) => void
  onTabStyle: (id: string, v: TabStyle | undefined) => void
  onTabSide: (id: string, v: WallSide | undefined) => void
  onTabText?: (id: string, v: string | undefined) => void
  onScoopStyle: (id: string, v: ScoopStyle | undefined) => void
  onScoopSide: (id: string, v: WallSide | undefined) => void
  onAddPocket: (comp: Compartment) => PocketRefusal | null
  onApplyPocketFix: (fix: PocketFix) => void
  onEditPocketFill: (id: string) => void
}

/**
 * Never disables OrbitControls: tracks pointer travel across the whole gesture, so an orbit drag that returns to the
 * press pixel never opens the popover.
 */
export function CompartmentOverlay({
  params,
  layout,
  ctx,
  z,
  topInset = 0,
  selection,
  onSelect,
  onSplitEqual,
  onTabStyle,
  onTabSide,
  onTabText,
  onScoopStyle,
  onScoopSide,
  onAddPocket,
  onApplyPocketFix,
  onEditPocketFill,
}: Props) {
  // React Three Fiber bridges context into the canvas, but the popover's own root does not, so diagnostics go down as props.
  const diagnostics = useDiagnostics()
  const text = useMessageText()
  const intl = useHtmlIntl()
  const get = useThree((s) => s.get)
  const size = useThree((s) => s.size)
  const group = useRef<THREE.Group>(null)
  const plane = useRef<THREE.Mesh>(null)
  const popoverRef = useRef<HTMLDivElement>(null)
  const tracker = useRef(new ClickGestureTracker())
  const ownedCursor = useRef(false)
  const [hoverId, setHoverId] = useState<string | null>(null)
  const [fromAbove, setFromAbove] = useState(true)
  const fromAboveRef = useRef(true)
  const tmpCam = useMemo(() => new THREE.Vector3(), [])
  const tmpProj = useMemo(() => new THREE.Vector3(), [])

  const comps = useMemo(() => listCompartments(layout, ctx), [layout, ctx])
  const zl = z + LIFT
  const extent = Math.max(ctx.rect.x1 - ctx.rect.x0, ctx.rect.y1 - ctx.rect.y0) * 4 + 400
  const section = useSection()
  const planeKey = sectionKey(section)
  const [hoverPlane, setHoverPlane] = useState(planeKey)
  if (hoverPlane !== planeKey) {
    setHoverPlane(planeKey)
    setHoverId(null)
  }

  useFrame(({ camera }) => {
    const g = group.current
    if (!g) return
    const localCam = g.worldToLocal(tmpCam.copy(camera.position))
    const above = isCameraAbovePlane(localCam.z, zl)
    if (above !== fromAboveRef.current) {
      fromAboveRef.current = above
      setFromAbove(above)
      if (!above) {
        setHoverId(null)
        tracker.current.cancel()
      }
    }
  })

  // On the window, so an orbit drag that returns to its press pixel still counts as a drag.
  useEffect(() => trackPointerTravel(window, tracker.current), [])

  const effectiveHoverId = fromAbove ? hoverId : null

  useEffect(() => {
    if (effectiveHoverId !== null) {
      get().gl.domElement.style.cursor = "pointer"
      ownedCursor.current = true
    } else if (ownedCursor.current) {
      get().gl.domElement.style.cursor = ""
      ownedCursor.current = false
    }
  }, [effectiveHoverId, get])

  useEffect(
    () => () => {
      if (ownedCursor.current) {
        get().gl.domElement.style.cursor = ""
        ownedCursor.current = false
      }
    },
    [get]
  )

  function localPoint(e: ThreeEvent<PointerEvent | MouseEvent>) {
    const p = plane.current!.worldToLocal(e.point.clone())
    return { x: p.x, y: p.y }
  }

  function findCompartment(x: number, y: number): Compartment | undefined {
    return compartmentAtHit(comps, x, y, zl, section)
  }

  function onPointerMove(e: ThreeEvent<PointerEvent>) {
    if (!fromAboveRef.current) return
    const { x, y } = localPoint(e)
    const nextId = findCompartment(x, y)?.id ?? null
    setHoverId((prev) => (prev === nextId ? prev : nextId))
  }

  function onPointerDown(e: ThreeEvent<PointerEvent>) {
    if (!fromAboveRef.current || e.nativeEvent.button !== 0) return
    tracker.current.down(e.pointerId, e.nativeEvent.clientX, e.nativeEvent.clientY)
  }

  function onClick(e: ThreeEvent<MouseEvent>) {
    if (!fromAboveRef.current || !acceptClick(tracker.current, e)) return
    const { x, y } = localPoint(e)
    const comp = findCompartment(x, y)
    onSelect(comp ? { kind: "compartment", id: comp.id } : null)
  }

  const calculatePopoverPos = useCallback(
    (el: THREE.Object3D, camera: THREE.Camera, viewport: { width: number; height: number }) => {
      tmpProj.setFromMatrixPosition(el.matrixWorld).project(camera)
      const anchorX = (tmpProj.x * 0.5 + 0.5) * viewport.width
      const anchorY = (-tmpProj.y * 0.5 + 0.5) * viewport.height
      const bounds = popoverBounds(viewport.width, viewport.height, topInset)
      const panelW = popoverRef.current?.offsetWidth || bounds.maxWidth
      const panelH = popoverRef.current?.offsetHeight || Math.min(POPOVER_DEFAULT_H, bounds.maxHeight)
      return clampPopoverPosition(anchorX, anchorY, viewport.width, viewport.height, panelW, panelH, topInset)
    },
    [tmpProj, topInset]
  )

  const selectedIndex =
    selection?.kind === "compartment" ? comps.findIndex((c) => c.id === selection.id) : -1
  const selectedComp = selectedIndex >= 0 ? comps[selectedIndex] : undefined
  const hoveredComp = effectiveHoverId ? comps.find((c) => c.id === effectiveHoverId) : undefined

  const [refusal, setRefusal] = useState<{ params: BinParams; compId: string; refusal: PocketRefusal } | null>(null)
  const shownRefusal = refusal && selectedComp && refusal.params === params && refusal.compId === selectedComp.id ? refusal.refusal : null

  const popoverStyle = useMemo<CSSProperties>(() => {
    const bounds = popoverBounds(size.width, size.height, topInset)
    return {
      maxWidth: bounds.maxWidth,
      maxHeight: bounds.maxHeight,
    }
  }, [size.width, size.height, topInset])

  // The canvas renders on demand: invalidate it so drei's Html measures the popover and repositions it.
  const selectedCompId = selectedComp?.id ?? null
  useEffect(() => {
    if (!selectedCompId) return
    get().invalidate()
    if (typeof requestAnimationFrame !== "function") return
    const raf = requestAnimationFrame(() => get().invalidate())
    return () => cancelAnimationFrame(raf)
  }, [selectedCompId, topInset, size.width, size.height, get])

  return (
    <group ref={group}>
      <mesh
        ref={plane}
        position={[0, 0, zl]}
        onPointerMove={onPointerMove}
        onPointerDown={onPointerDown}
        onClick={onClick}
        onPointerLeave={() => {
          setHoverId(null)
        }}
      >
        <planeGeometry args={[extent, extent]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>

      {fromAbove && hoveredComp && hoveredComp.id !== selectedComp?.id && (
        <OverlayLine
          points={rectOutline(hoveredComp.rect, zl)}
          color={COLORS.hover}
          lineWidth={2}
          depthTest={false}
          renderOrder={10}
        />
      )}

      {fromAbove && selectedComp && (
        <>
          <mesh
            position={[
              (selectedComp.rect.x0 + selectedComp.rect.x1) / 2,
              (selectedComp.rect.y0 + selectedComp.rect.y1) / 2,
              zl,
            ]}
            renderOrder={9}
          >
            <planeGeometry args={[selectedComp.rect.x1 - selectedComp.rect.x0, selectedComp.rect.y1 - selectedComp.rect.y0]} />
            <meshBasicMaterial color={COLORS.selected} transparent opacity={0.08} depthTest={false} depthWrite={false} />
          </mesh>
          <OverlayLine
            points={rectOutline(selectedComp.rect, zl)}
            color={COLORS.selected}
            lineWidth={2.5}
            depthTest={false}
            renderOrder={10}
          />
          <Html
            position={[
              (selectedComp.rect.x0 + selectedComp.rect.x1) / 2,
              (selectedComp.rect.y0 + selectedComp.rect.y1) / 2,
              zl,
            ]}
            zIndexRange={[30, 0]}
            calculatePosition={calculatePopoverPos}
          >
            <HtmlIntl intl={intl}>
              <CompartmentPopoverView
                {...compartmentPopoverProps(
                  params,
                  layout,
                  ctx,
                  selectedComp,
                  selectedIndex,
                  {
                    onSplitEqual: (axis, count) => onSplitEqual(selectedComp.path, axis, count),
                    onTabStyle: (v) => onTabStyle(selectedComp.id, v),
                    onTabSide: (v) => onTabSide(selectedComp.id, v),
                    ...(onTabText ? { onTabText: (v: string | undefined) => onTabText(selectedComp.id, v) } : {}),
                    onScoopStyle: (v) => onScoopStyle(selectedComp.id, v),
                    onScoopSide: (v) => onScoopSide(selectedComp.id, v),
                    onAddPocket: () => {
                      const r = onAddPocket(selectedComp)
                      setRefusal(r ? { params, compId: selectedComp.id, refusal: r } : null)
                    },
                    onEditPocketFill: () => onEditPocketFill(selectedComp.id),
                    onClose: () => onSelect(null),
                  },
                  shownRefusal,
                  onApplyPocketFix,
                  diagnostics.analysis,
                  text
                )}
                tabTextFocus={diagnostics.focus?.key === "bin.tabTextOverrides" && (!diagnostics.focus.entity || (diagnostics.focus.entity.kind === "compartment" && diagnostics.focus.entity.id === selectedComp.id)) ? diagnostics.focus.n : null}
                onClaimFocus={diagnostics.claim}
                containerRef={popoverRef}
                style={popoverStyle}
              />
            </HtmlIntl>
          </Html>
        </>
      )}
    </group>
  )
}
