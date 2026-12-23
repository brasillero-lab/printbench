import { useTranslations } from "next-intl"
import { useMemo, useState } from "react"
import { message, type Message } from "@/shared/message"

import { AdvancedGroup, AvailabilityNote, FieldAnchor, FieldNotes, useInactive } from "./Diagnostics"
import { anchorId, useDiagnostics } from "./diagnosticsContext"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { applyPatch, fieldKey } from "@/tools/gridfinity/core/project/diagnostics"
import { fieldLabel } from "@/tools/gridfinity/core/project/messages"
import { sameMessage, useMessageText } from "./messageText"
import { vaseActivation, type VaseActivation } from "@/tools/gridfinity/core/project/modes"
import { noteTexts } from "@/tools/gridfinity/core/project/rules"

import { Group, Segmented, SwitchField, TextField, num } from "./controls"
import type { DividerSelection } from "./DividerOverlay"
import { DividerPanel } from "./DividerPanel"
import { MagnetFields } from "./MagnetFields"
import { PocketPanel, TrayFields, type PocketSelection } from "./PocketPanel"
import { DEFAULT_MIN_WALL, RECESS_RIM } from "@/tools/gridfinity/core/conventions"
import { NumberField } from "./NumberField"
import { useTextFont } from "./useTextFont"
import { withFonts } from "@/shared/text/fonts"
import { useCompartmentOptions } from "./options"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { CutoutFields } from "./CutoutFields"
import { PatternFields } from "./PatternFields"
import { DEFAULT_WALL_CUTOUT, WALL_SIDES, WALL_SIDE_LABELS, type WallCutout, type WallSide } from "@/tools/gridfinity/core/cutouts"
import {
  DEFAULT_BIN,
  VASE_FIELD_LABELS,
  binBottomText,
  binTabText,
  binEnvelope,
  hasPockets,
  bodyHeight,
  MAGNET_STYLES,
  thumbscrewJoint,
  thumbscrewLengthRange,
  limitFloorToHeight,
  lipHeight,
  lipSummary,
  slidingLidPlanOf,
  snapCellsToFeet,
  recessDepth,
  recessSpan,
  vaseFloorTop,
  vaseSlit,
  vaseSlitWidth,
  withHeightMode,
  withHeightUnits,
  type BinParams,
  type HoleMode,
} from "@/tools/gridfinity/core/bin"
import { MAX_LIP_FILLET_RADIUS, type LipStyle } from "@/tools/gridfinity/core/lip"
import { LEAF } from "@/tools/gridfinity/core/layout"
import {
  FOOT_HEIGHT,
  LIP_PROFILE,
  binOuterSize,
} from "@/tools/gridfinity/core/spec"

const LIP_STYLES: readonly (LipStyle | "none")[] = ["normal", "reduced", "minimum", "none"]
const FLOOR_STYLES = ["solid", "lite", "recessed"] as const
const HOLE_MODES: readonly { value: HoleMode; key: "none" | "magnet" | "screw" | "magnetScrew" }[] = [
  { value: "none", key: "none" },
  { value: "magnet", key: "magnet" },
  { value: "screw", key: "screw" },
  { value: "magnet+screw", key: "magnetScrew" },
]
const VASE_UNAVAILABLE = ["solid", "floorStyle", "slidingLid", "thumbscrew", "pocketFills", "floorFillet"] as const

function slidingLidLines(p: BinParams): Message[] {
  const plan = slidingLidPlanOf(p)
  if (!plan) return []
  return [
    message("gridfinity.ui.bin.slidingLid.track", { bottom: num(plan.zBottom), top: num(plan.zTop), bearing: num(plan.bearing) }),
    p.lip
      ? message("gridfinity.ui.bin.slidingLid.frontLip", { depth: num(plan.frontDepth), detent: num(p.slidingLidDetent) })
      : message("gridfinity.ui.bin.slidingLid.front", { depth: num(plan.frontDepth) }),
    message("gridfinity.ui.bin.slidingLid.stack"),
    message("gridfinity.ui.bin.slidingLid.inside"),
  ]
}

function SolidDormant() {
  const ui = useDiagnostics()
  const tm = useMessageText()
  const t = useTranslations("gridfinity.ui.bin")
  const keys = ["bin.dividers", "bin.wallCutouts", "bin.tabStyle", "bin.scoopStyle"].filter((k) => ui.analysis?.availability[k]?.state === "dormant")
  if (!keys.length) return null
  return (
    <div className="flex flex-col gap-1 text-xs text-muted-foreground" id={`${anchorId("bin.solid")}-estado`}>
      {keys.map((k) => {
        const av = ui.analysis!.availability[k]
        return <p key={k}>{av.state === "available" ? "" : tm(av.reason)}</p>
      })}
      {/* The button goes with solid mode: focus returns to the solid switch. */}
      <Button
        size="xs"
        variant="outline"
        className="self-start"
        onClick={() => {
          ui.leaveSolid?.()
          ui.requestFocus("bin.solid")
        }}
      >
        {t("leaveSolid")}
      </Button>
    </div>
  )
}

export function BinPanel({
  params,
  onChange,
  selection,
  onSelect,
  pocketSelection,
  onPocketSelect,
  overBudget = false,
  editing,
  onToggleEditing,
  onAddedFreePocket,
}: {
  params: BinParams
  onChange: (update: (p: BinParams) => BinParams, mergeKey?: string) => void
  selection: DividerSelection
  onSelect: (s: DividerSelection) => void
  pocketSelection: PocketSelection
  onPocketSelect: (s: PocketSelection) => void
  overBudget?: boolean
  editing?: boolean
  onToggleEditing?: () => void
  onAddedFreePocket?: () => void
}) {
  const ui = useDiagnostics()
  const tm = useMessageText()
  const t = useTranslations("gridfinity.ui.bin")
  const f = useTranslations("gridfinity.fields.bin")
  const c = useTranslations("gridfinity.ui.common")
  const options = useCompartmentOptions()
  const d = DEFAULT_BIN
  // The confirmation recomputes its list when a field is edited inside it, and from the very parameters it applies to.
  const [confirming, setConfirming] = useState(false)
  const fonts = useTextFont(params)
  const activation: VaseActivation | null = useMemo(() => (confirming ? withFonts(fonts, () => vaseActivation(params)) : null), [confirming, params, fonts])
  const confirm = activation ? { activation } : null
  const vaseTextPending = !!withFonts(fonts, () => binBottomText(params).pending)
  const turnVase = (on: boolean) => {
    if (!on) {
      onChange((p) => ({ ...p, vaseMode: false }))
      return
    }
    const now = vaseActivation(params)
    if (now.changes.length || now.blockers.length || binBottomText(params).pending) setConfirming(true)
    else onChange((p) => applyPatch({ kind: "bin", params: p }, now.patch).params as BinParams)
  }
  const setConfirm = (v: null) => setConfirming(v !== null)
  const pointer = confirm?.activation.blockers.find((b) => b.field && !b.vaseOnly)?.field
  const inline = [...new Map((confirm?.activation.blockers ?? []).filter((b) => b.field && b.vaseOnly).map((b) => [String(b.field!.field), b.field!])).values()]
  const accept = (e: { preventDefault: () => void }) => {
    // A font that loaded since can add a blocker: then the dialog stays open and lists it.
    if (vaseActivation(params).blockers.length || binBottomText(params).pending) {
      e.preventDefault()
      return
    }
    setConfirming(false)
    onChange((p) => (p.vaseMode ? p : (applyPatch({ kind: "bin", params: p }, vaseActivation(p).patch).params as BinParams)))
  }
  const tabsInactive = useInactive("bin.tabStyle")
  const scoopsInactive = useInactive("bin.scoopStyle")
  const unavailable = ["bin.solid", "bin.floorStyle", "bin.slidingLid", "bin.thumbscrew", "bin.pocketFills", "bin.floorFillet"].filter(
    (k) => ui.analysis?.availability[k]?.state === "unavailable"
  )
  const [cutoutSide, setCutoutSide] = useState<WallSide>("front")
  // Selected during render, so the anchor focuses that side's tab.
  const wantedSide = ui.focus?.key === "bin.wallCutouts" && ui.focus.entity?.kind === "side" ? { n: ui.focus.n, side: ui.focus.entity.id } : null
  const [sideRequest, setSideRequest] = useState<number | null>(null)
  if (wantedSide && wantedSide.n !== sideRequest) {
    setSideRequest(wantedSide.n)
    setCutoutSide(wantedSide.side)
  }
  const solidDormant = ["bin.dividers", "bin.wallCutouts", "bin.tabStyle", "bin.scoopStyle"].some((k) => ui.analysis?.availability[k]?.state === "dormant")
  const cutout = params.wallCutouts?.[cutoutSide] ?? DEFAULT_WALL_CUTOUT
  const setCutout = (patch: Partial<WallCutout>) =>
    onChange(
      (p) => ({
        ...p,
        wallCutouts: {
          ...Object.fromEntries(WALL_SIDES.map((side) => [side, p.wallCutouts?.[side] ?? DEFAULT_WALL_CUTOUT])),
          [cutoutSide]: { ...(p.wallCutouts?.[cutoutSide] ?? DEFAULT_WALL_CUTOUT), ...patch },
        } as typeof p.wallCutouts,
      }),
      `wallCutouts.${cutoutSide}.${Object.keys(patch).join()}`
    )
  const k = params.footDivision ?? 1
  const snapCells = (v: number) => snapCellsToFeet(v, k)
  const set = (patch: Partial<BinParams>) =>
    onChange((p) => ({ ...p, ...patch }), Object.keys(patch).join())
  const nominal = bodyHeight(params)
  const envelope = binEnvelope(params)
  const { params: built } = limitFloorToHeight(params)
  const floorZ = built.vaseMode ? vaseFloorTop(built) : built.floorTop
  const usableHeight = !built.solid && Number.isFinite(nominal) && Number.isFinite(floorZ) ? Math.max(0, bodyHeight(built) - floorZ) : null
  if (overBudget) {
    return (
      <Group id="sec-bin-dimensoes" title={c("dimensions")} icon="size">
        <NumberField label={f("cellsX")} unit="u" field="bin.cellsX" value={params.cellsX} defaultValue={d.cellsX} min={1 / k} max={10} step={1 / k} onChange={(v) => set({ cellsX: snapCells(v) })} />
        <NumberField label={f("cellsY")} unit="u" field="bin.cellsY" value={params.cellsY} defaultValue={d.cellsY} min={1 / k} max={10} step={1 / k} onChange={(v) => set({ cellsY: snapCells(v) })} />
        <FieldAnchor field="bin.layout" className="gap-1 empty:hidden">
          {ui.analysis?.diagnostics.some((d) => d.rule === "project.preflight" && d.instance === "layout") && (
            <Button size="xs" variant="outline" className="self-start" onClick={() => onChange((p) => ({ ...p, layout: LEAF }))}>
              {t("clearDividers")}
            </Button>
          )}
        </FieldAnchor>
        <FieldAnchor field="bin.pocketFills" className="gap-1 empty:hidden">
          {ui.analysis?.diagnostics.some((d) => d.rule === "project.preflight" && d.instance === "pockets") && (
            <Button size="xs" variant="outline" className="self-start" onClick={() => onChange((p) => ({ ...p, pocketFills: {}, pocketItems: [] }))}>
              {t("removePockets")}
            </Button>
          )}
        </FieldAnchor>
      </Group>
    )
  }
  const text = withFonts(fonts, () => binBottomText(built))
  const notes = (ui.analysis ? noteTexts(ui.analysis) : []).filter((n) => !text.notes.some((t) => sameMessage(t, n)))
  const hasText = params.textSizeLine || params.textFree.trim() !== ""
  const tabTextOverrides = Object.values(params.tabTextOverrides ?? {}).filter((v) => typeof v === "string")
  const tabTextOwn = tabTextOverrides.filter((v) => v.trim() !== "").length
  const tabTextNone = tabTextOverrides.length - tabTextOwn
  const tabTextHint =
    tabTextOwn && tabTextNone
      ? t("tabTextBoth", { own: String(tabTextOwn), none: String(tabTextNone) })
      : tabTextOwn
        ? t("tabTextOwn", { count: String(tabTextOwn) })
        : tabTextNone
          ? t("tabTextNone", { count: String(tabTextNone) })
          : ""
  const hasTabText = (params.tabText ?? "").trim() !== "" || Object.values(params.tabTextOverrides ?? {}).some((v) => typeof v === "string" && v.trim() !== "")
  const tabText = (() => {
    try {
      return withFonts(fonts, () => binTabText(built))
    } catch {
      return { labels: [], errors: [], notes: [], pending: false }
    }
  })()
  const autoSizes = tabText.labels.map((l) => l.size)
  const fixedStart = autoSizes.length ? Math.max(0.1, Math.floor(Math.min(...autoSizes) * 10) / 10) : 4
  const usesMagnet =
    params.holes === "magnet" || params.holes === "magnet+screw"
  const usesScrew = params.holes === "screw" || params.holes === "magnet+screw"
  const refined = usesMagnet && params.magnetStyle === "refined"
  const captive = usesMagnet && params.magnetStyle === "captive"
  const side = refined || captive
  const screwJoint = thumbscrewJoint(params)
  const screwRange = thumbscrewLengthRange(params)

  return (
    <>
      <Group id="sec-bin-dimensoes" title={c("dimensions")} icon="size">
        <Segmented
          label={f("footDivision")}
          field="bin.footDivision"
          value={String(k)}
          defaultValue={String(d.footDivision ?? 1)}
          options={[
            { value: "1", label: c("wholeFoot") },
            { value: "2", label: "½" },
            { value: "3", label: "⅓" },
            { value: "4", label: "¼" },
          ]}
          onChange={(v) => {
            const next = Number(v)
            const fit = (c: number) => snapCellsToFeet(c, next)
            onChange((p) => ({ ...p, footDivision: next, cellsX: fit(p.cellsX), cellsY: fit(p.cellsY) }), "footDivision")
          }}
        />
        {k > 1 && (
          <p className="text-xs text-muted-foreground">
            {t(k === 3 ? "subdivNote3" : k === 4 ? "subdivNote4" : "subdivNote", { k: String(k), size: num(42 / k) })}
          </p>
        )}
        <NumberField
          label={f("cellsX")}
          unit="u"
          field="bin.cellsX"
          hint={`${num(binOuterSize(params.cellsX))} mm`}
          value={params.cellsX}
          defaultValue={d.cellsX}
          min={1 / k}
          max={10}
          step={1 / k}
          onChange={(v) => set({ cellsX: snapCells(v) })}
        />
        <NumberField
          label={f("cellsY")}
          unit="u"
          field="bin.cellsY"
          hint={`${num(binOuterSize(params.cellsY))} mm`}
          value={params.cellsY}
          defaultValue={d.cellsY}
          min={1 / k}
          max={10}
          step={1 / k}
          onChange={(v) => set({ cellsY: snapCells(v) })}
        />
        <Segmented
          label={f("heightMode")}
          field="bin.heightMode"
          value={params.heightMode}
          defaultValue={d.heightMode}
          options={[
            { value: "units", label: t("heightMode.units") },
            { value: "external", label: t("heightMode.external") },
            { value: "internal", label: t("heightMode.internal") },
          ]}
          onChange={(m) => onChange((p) => withHeightMode(p, m), "heightMode")}
        />
        {params.heightMode === "units" ? (
          <NumberField
            label={f("heightUnits")}
            unit="u"
            hint={`${num(nominal)} mm`}
            field="bin.heightUnits"
            value={params.heightUnits}
            defaultValue={d.heightUnits}
            min={1}
            max={20}
            onChange={(v) => onChange((p) => withHeightUnits(p, v), "heightUnits")}
          />
        ) : (
          <>
            <NumberField
              label={params.heightMode === "external" ? t("heightExternal") : t("heightInternal")}
              unit="mm"
              field="bin.heightMm"
              value={params.heightMm}
              defaultValue={withHeightMode(d, params.heightMode).heightMm}
              min={params.heightMode === "external" ? 7 : 0}
              max={140}
              step={0.5}
              onChange={(v) => set({ heightMm: v })}
            />
            <p className="text-xs text-muted-foreground tabular-nums">
              {t(params.heightMode === "external" ? (params.lip ? "bodyExternalLip" : "bodyExternal") : params.lip ? "bodyInternalLip" : "bodyInternal", {
                body: num(nominal),
                units: num(nominal / 7),
                total: num(nominal + lipHeight(params)),
              })}
            </p>
            <SwitchField
              label={t("heightSnap")}
              checked={params.heightSnap}
              defaultValue={d.heightSnap}
              onChange={(v) => set({ heightSnap: v })}
            />
          </>
        )}
        <p className="text-xs text-muted-foreground tabular-nums">
          {num(envelope.x)} × {num(envelope.y)} × {num(envelope.z)} mm
          {params.lip && (
            <>
              {" "}
              {t("envelopeLip", { body: num(nominal), lip: num(lipHeight(params)) })}
            </>
          )}
          {usableHeight !== null && (
            <span className="block">{t("usable", { height: num(usableHeight) })}</span>
          )}
        </p>
      </Group>

      <Group id="sec-bin-vaso" title={t("vase")}>
        <SwitchField label={t("vaseSwitch")} field="bin.vaseMode" checked={params.vaseMode} defaultValue={d.vaseMode} onChange={turnVase} />
        <AlertDialog open={!!confirm} onOpenChange={(o) => !o && setConfirm(null)}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{t("vaseConfirm")}</AlertDialogTitle>
              <AlertDialogDescription>
                {confirm?.activation.blockers.length
                  ? t("vaseBlocked")
                  : confirm?.activation.changes.length
                    ? t("vaseChanges")
                    : t("vaseText")}
              </AlertDialogDescription>
            </AlertDialogHeader>
            {!!confirm?.activation.changes.length && (
              <ul className="flex flex-col gap-1 text-sm" aria-label={t("changes")}>
                {confirm.activation.changes.map((c) => (
                  <li key={tm(c.label)} className="tabular-nums">
                    <span className="font-medium">{tm(c.label)}:</span> {tm(c.from)} → {tm(c.to)}
                  </li>
                ))}
              </ul>
            )}
            {confirm?.activation.blockers.map((b) => (
              <p key={tm(b.message)} className="text-sm text-destructive">
                {tm(b.message)}
              </p>
            ))}
            {inline.map((f) => {
              const key = f.field as keyof BinParams
              return (
                <NumberField
                  key={String(key)}
                  label={VASE_FIELD_LABELS[key] ? tm({ key: VASE_FIELD_LABELS[key] }) : String(key)}
                  unit={key === "vaseBottomLayers" ? undefined : "mm"}
                  field={fieldKey(f)}
                  value={params[key] as number}
                  min={0}
                  max={key === "vaseDividerGap" ? 2 : 3}
                  step={key === "vaseBottomLayers" ? 1 : 0.01}
                  onChange={(v) => set({ [key]: v } as Partial<BinParams>)}
                />
              )
            })}
            {!confirm?.activation.blockers.length && vaseTextPending && (
              <p className="text-sm text-muted-foreground" role="status">
                {t("vaseFontLoading")}
              </p>
            )}
            <p className="text-xs text-muted-foreground">{t("vaseInactive")}</p>
            <AlertDialogFooter>
              <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
              {confirm?.activation.blockers.length ? (
                pointer && (
                  <Button
                    onClick={() => {
                      setConfirm(null)
                      ui.requestFocus(fieldKey(pointer))
                    }}
                  >
                    {t("goTo", { field: tm(fieldLabel(pointer)).toLowerCase() })}
                  </Button>
                )
              ) : (
                <AlertDialogAction onClick={accept} disabled={vaseTextPending}>
                  {t("applyVase")}
                </AlertDialogAction>
              )}
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
        {params.vaseMode && (
          <>
            {unavailable.length > 0 && (
              <p className="text-xs text-muted-foreground">
                {t("vaseUnavailable", {
                  list: VASE_UNAVAILABLE.filter((k) => unavailable.includes(`bin.${k}`))
                    .map((k) => t(`vaseUnavailableItem.${k}`))
                    .join(", "),
                })}
              </p>
            )}
            <Alert>
              <AlertTitle>{t("slicer")}</AlertTitle>
              <AlertDescription className="text-xs">
                <p>
                  {t("slicerSettings", { width: num(params.vaseExtrusionWidth), layer: num(params.vaseLayerHeight), bottom: String(params.vaseBottomLayers) })}
                </p>
                {params.vaseSlit === "fine" ? (
                  <p>{t("slicerFine", { slit: num(vaseSlitWidth(params), 3) })}</p>
                ) : (
                  <p>{t("slicerVisible", { slit: num(vaseSlitWidth(params), 3), closing: num(params.vaseSlicerGapClosing, 3) })}</p>
                )}
                <p>{t("slicerDividers")}</p>
                <p>{t("slicerCheck")}</p>
              </AlertDescription>
            </Alert>
            <Segmented
              label={f("vaseSlit")}
              field="bin.vaseSlit"
              value={params.vaseSlit}
              defaultValue={d.vaseSlit}
              options={[
                { value: "fine", label: t("slit.fine") },
                { value: "visible", label: t("slit.visible") },
              ]}
              onChange={(v) => set({ vaseSlit: v })}
            />
            {params.vaseSlit === "visible" && (
              <p className="text-xs text-muted-foreground">
                {t("slitVisibleNote", { side: tm({ key: WALL_SIDE_LABELS[vaseSlit(params)?.side ?? "front"] }), slit: num(vaseSlitWidth(params), 3) })}
              </p>
            )}
            <NumberField
              label={f("vaseExtrusionWidth")}
              unit="mm"
              field="bin.vaseExtrusionWidth"
              hint={t("extrusionHint", { wall: num(2 * params.vaseExtrusionWidth) })}
              value={params.vaseExtrusionWidth}
              defaultValue={d.vaseExtrusionWidth}
              min={0.3}
              max={1}
              step={0.01}
              onChange={(v) => set({ vaseExtrusionWidth: v })}
            />
            <NumberField
              label={f("vaseLayerHeight")}
              unit="mm"
              field="bin.vaseLayerHeight"
              value={params.vaseLayerHeight}
              defaultValue={d.vaseLayerHeight}
              min={0.08}
              max={0.6}
              step={0.01}
              onChange={(v) => set({ vaseLayerHeight: v })}
            />
            <NumberField
              label={f("vaseBottomLayers")}
              field="bin.vaseBottomLayers"
              value={params.vaseBottomLayers}
              defaultValue={d.vaseBottomLayers}
              min={1}
              max={10}
              onChange={(v) => set({ vaseBottomLayers: v })}
            />
            {params.lip && (
              <>
                <SwitchField label={f("vasePinch")} field="bin.vasePinch" checked={params.vasePinch} defaultValue={d.vasePinch} onChange={(v) => set({ vasePinch: v })} />
                <p className="text-xs text-muted-foreground">
                  {params.vasePinch ? t("pinchOn", { wall: num(2 * params.vaseExtrusionWidth) }) : t("pinchOff")}
                </p>
              </>
            )}
            <Segmented
              label={f("vaseInserts")}
              field="bin.vaseInserts"
              value={params.vaseInserts}
              defaultValue={d.vaseInserts}
              options={[
                { value: "all", label: t("inserts.all") },
                { value: "corners", label: t("inserts.corners") },
                { value: "edges", label: t("inserts.edges") },
                { value: "auto", label: t("inserts.auto") },
              ]}
              onChange={(v) => set({ vaseInserts: v })}
            />
            {params.vaseInserts === "auto" && <p className="text-xs text-muted-foreground">{t("insertsAuto")}</p>}
            <AdvancedGroup
              title={t("slitGroup")}
              // A request for a hidden alternative must not claim a target.
              fields={["bin.vaseDividerGap", ...(params.vaseSlit === "visible" ? ["bin.vaseVisibleSlitWidth", "bin.vaseSlicerGapClosing"] : ["bin.vaseSliceWidth"])]} compare={[params, d]}
            >
              <NumberField
                label={f("vaseDividerGap")}
                unit="mm"
                hint={t("dividerGapHint")}
                field="bin.vaseDividerGap"
                value={params.vaseDividerGap}
                defaultValue={d.vaseDividerGap}
                min={0.05}
                max={2}
                step={0.01}
                onChange={(v) => set({ vaseDividerGap: v })}
              />
              {params.vaseSlit === "visible" ? (
                <>
                  <NumberField
                    label={f("vaseVisibleSlitWidth")}
                    unit="mm"
                    field="bin.vaseVisibleSlitWidth"
                    value={params.vaseVisibleSlitWidth}
                    defaultValue={d.vaseVisibleSlitWidth}
                    min={0.05}
                    max={1}
                    step={0.01}
                    onChange={(v) => set({ vaseVisibleSlitWidth: v })}
                  />
                  <NumberField
                    label={f("vaseSlicerGapClosing")}
                    unit="mm"
                    field="bin.vaseSlicerGapClosing"
                    value={params.vaseSlicerGapClosing}
                    defaultValue={d.vaseSlicerGapClosing}
                    min={0}
                    max={0.5}
                    step={0.001}
                    onChange={(v) => set({ vaseSlicerGapClosing: v })}
                  />
                </>
              ) : (
                <NumberField
                  label={f("vaseSliceWidth")}
                  unit="mm"
                  field="bin.vaseSliceWidth"
                  value={params.vaseSliceWidth}
                  defaultValue={d.vaseSliceWidth}
                  min={0.001}
                  max={0.1}
                  step={0.001}
                  onChange={(v) => set({ vaseSliceWidth: v })}
                />
              )}
            </AdvancedGroup>
          </>
        )}
      </Group>

      {params.vaseMode && (
        <>
          <Group id="sec-bin-paredes" title={t("walls")} icon="layers">
            {/* Imported or draft state: an option vase mode can't build stays reachable to turn off. */}
            {params.solid && <SwitchField label={t("solid")} field="bin.solid" checked={params.solid} defaultValue={d.solid} onChange={(v) => set({ solid: v })} />}
            {params.floorStyle !== "solid" && (
              <Segmented
                label={f("floorStyle")}
                field="bin.floorStyle"
                value={params.floorStyle}
                defaultValue={d.floorStyle}
                options={FLOOR_STYLES.filter((v) => v === "solid" || v === params.floorStyle).map((value) => ({ value, label: t(`floor.${value}`) }))}
                onChange={(v) => set({ floorStyle: v })}
              />
            )}
            <AvailabilityNote field="bin.wallThickness" action={false} />
            <AvailabilityNote field="bin.floorTop" />
          </Group>
        </>
      )}
      {!params.vaseMode && (
        <>
          <Group id="sec-bin-paredes" title={t("walls")} icon="layers">
            <SwitchField
              label={t("solid")}
              field="bin.solid"
              describedBy={solidDormant ? `${anchorId("bin.solid")}-estado` : undefined}
              checked={params.solid}
              defaultValue={d.solid}
              onChange={(v) => set({ solid: v })}
            />
            {!params.solid && (
              <>
                <NumberField
                  label={f("wallThickness")}
                  unit="mm"
                  field="bin.wallThickness"
                  value={params.wallThickness}
                  defaultValue={d.wallThickness}
                  min={0.4}
                  max={4}
                  step={0.05}
                  onChange={(v) => set({ wallThickness: v })}
                />
                <NumberField
                  label={t("floorTop")}
                  unit="mm"
                  field="bin.floorTop"
                  description={usableHeight !== null ? t("floorTopHint", { height: num(usableHeight) }) : undefined}
                  value={params.floorTop}
                  defaultValue={d.floorTop}
                  min={Math.min(5, nominal)}
                  max={nominal}
                  step={0.25}
                  onChange={(v) => set({ floorTop: v })}
                />
                <FieldNotes field="bin.floorTop" />
              </>
            )}
            <Segmented
              label={f("floorStyle")}
              field="bin.floorStyle"
              value={params.floorStyle}
              defaultValue={d.floorStyle}
              options={FLOOR_STYLES.filter((v) => !(params.solid && params.floorStyle !== "lite") || v !== "lite").map((value) => ({ value, label: t(`floor.${value}`) }))}
              onChange={(v) => set({ floorStyle: v })}
            />
            {params.floorStyle === "recessed" && recessSpan(params) > 0 && (
              <p className="text-xs text-muted-foreground">
                {t("recessNote", { depth: num(recessDepth(params)), rim: num(RECESS_RIM), span: num(recessSpan(params)) })}
              </p>
            )}
            {!params.solid && params.floorStyle === "lite" && (
              <>
                <NumberField
                  label={f("liteBottom")}
                  unit="mm"
                  field="bin.liteBottom"
                  value={params.liteBottom}
                  defaultValue={d.liteBottom}
                  min={0.4}
                  max={3}
                  step={0.1}
                  onChange={(v) => set({ liteBottom: v })}
                />
                <NumberField
                  label={t("liteWall")}
                  unit="mm"
                  hint={t("liteWallHint", { size: num(params.liteWall / Math.SQRT2) })}
                  field="bin.liteWall"
                  value={params.liteWall}
                  defaultValue={d.liteWall}
                  min={0.4}
                  max={2}
                  step={0.05}
                  onChange={(v) => set({ liteWall: v })}
                />
                <p className="text-xs text-muted-foreground">
                  {t("liteNote")}
                </p>
              </>
            )}
            {params.solid && <FieldAnchor field="bin.layout" className="gap-1 empty:hidden" />}
            {params.solid && !params.vaseMode && (
              <>
                <FieldAnchor field="bin.tabStyle" className="gap-1 empty:hidden" />
                <FieldAnchor field="bin.tabSide" className="gap-1 empty:hidden" />
                <FieldAnchor field="bin.tabSideOverrides" className="gap-1 empty:hidden" />
                <FieldAnchor field="bin.scoopStyle" className="gap-1 empty:hidden" />
                <FieldAnchor field="bin.scoopSide" className="gap-1 empty:hidden" />
                <FieldAnchor field="bin.scoopSideOverrides" className="gap-1 empty:hidden" />
              </>
            )}
            {params.solid && <SolidDormant />}
          </Group>
        </>
      )}

      {(!params.solid || params.vaseMode) && (
        <>
          <DividerPanel
            id="sec-bin-divisorias"
            params={limitFloorToHeight(params).params}
            onChange={onChange}
            selection={selection}
            onSelect={onSelect}
            editing={editing}
            onToggleEditing={onToggleEditing}
          />
        </>
      )}

      {(!params.solid || params.vaseMode) && (
        <>
          <Group id="sec-bin-recortes" title={t("cutouts")} icon="cut">
            <Segmented
              label={t("wall")}
              field="bin.wallCutouts"
              value={cutoutSide}
              options={WALL_SIDES.map((value) => {
                const name = t(`cutoutSide.${value}`)
                return { value, label: params.wallCutouts?.[value]?.enabled ? t("cutoutMarked", { side: name }) : name }
              })}
              onChange={setCutoutSide}
            />
            <SwitchField label={t("cutoutOn")} checked={cutout.enabled} defaultValue={(d.wallCutouts?.[cutoutSide] ?? DEFAULT_WALL_CUTOUT).enabled} onChange={(v) => setCutout({ enabled: v })} />
            {cutout.enabled && (
              <>
                <CutoutFields cutout={cutout} defaults={d.wallCutouts?.[cutoutSide] ?? DEFAULT_WALL_CUTOUT} onChange={setCutout} />
                <p className="text-xs text-muted-foreground">
                  {t(params.vaseMode ? "cutoutNoteVase" : "cutoutNote")}
                </p>
              </>
            )}
            {(cutout.enabled || Object.values(params.dividerCutouts ?? {}).some((c) => c.enabled)) && (
              <NumberField
                label={t("cutoutAngle")}
                unit="°"
                field="bin.wallCutoutAngle"
                value={params.wallCutoutAngle}
                defaultValue={d.wallCutoutAngle}
                min={30}
                max={90}
                step={1}
                onChange={(v) => set({ wallCutoutAngle: v })}
              />
            )}
            <FieldNotes field="bin.wallCutouts" />
            {params.layout.kind === "split" && !params.vaseMode && (
              <p className="text-xs text-muted-foreground">{t("dividerCutouts")}</p>
            )}
          </Group>
        </>
      )}

      {(!params.solid || params.vaseMode) && <PatternFields params={params} built={built} fonts={fonts} onChange={onChange} />}

      {(!params.solid || params.vaseMode) && (
        <>
          <Group id="sec-bin-etiqueta" title={t("tabTitle")} icon="label">
            <Segmented
              label={t("tabDefault")}
              field="bin.tabStyle"
              disabled={tabsInactive}
              describedBy={tabsInactive ? `${anchorId("bin.tabStyle")}-estado` : undefined}
              value={params.tabStyle}
              defaultValue={d.tabStyle}
              options={options.tab}
              onChange={(v) => set({ tabStyle: v })}
            />
            <AvailabilityNote field="bin.tabStyle" />
            {!tabsInactive && (params.tabStyle !== "none" ||
              Object.keys(params.tabOverrides ?? {}).length > 0) ? (
              <>
                <Segmented
                  label={f("tabSide")}
                  field="bin.tabSide"
                  value={params.tabSide}
                  defaultValue={d.tabSide}
                  options={options.side}
                  onChange={(v) => set({ tabSide: v })}
                />
                <p className="text-xs text-muted-foreground">
                  {t("tabNote")}
                </p>
                <NumberField
                  label={t("tabWidth")}
                  unit="mm"
                  field="bin.tabWidth"
                  value={params.tabWidth}
                  defaultValue={d.tabWidth}
                  min={10}
                  max={84}
                  step={0.5}
                  onChange={(v) => set({ tabWidth: v })}
                />
                <FieldNotes field="bin.tabWidth" />
                <NumberField
                  label={t("depth")}
                  unit="mm"
                  field="bin.tabDepth"
                  value={params.tabDepth}
                  defaultValue={d.tabDepth}
                  min={5}
                  max={30}
                  step={0.05}
                  onChange={(v) => set({ tabDepth: v })}
                />
                <NumberField
                  label={f("tabAngle")}
                  unit="°"
                  field="bin.tabAngle"
                  value={params.tabAngle}
                  defaultValue={d.tabAngle}
                  min={20}
                  max={60}
                  step={1}
                  onChange={(v) => set({ tabAngle: v })}
                />
                <NumberField
                  label={f("tabEdge")}
                  unit="mm"
                  field="bin.tabEdge"
                  value={params.tabEdge}
                  defaultValue={d.tabEdge}
                  min={0}
                  max={3}
                  step={0.1}
                  onChange={(v) => set({ tabEdge: v })}
                />
                <TextField
                  label={t("tabText")}
                  field="bin.tabText"
                  value={params.tabText ?? ""}
                  placeholder={t("textPlaceholder")}
                  hint={tabTextHint || (params.tabTextMode === "raised" ? t("tabTextRaised") : t("tabTextEngraved"))}
                  onChange={(v) => set({ tabText: v })}
                />
                {hasTabText && (
                  <>
                    <Segmented
                      label={f("textFont")}
                      field="bin.tabTextFont"
                      value={params.tabTextFont}
                      defaultValue={d.tabTextFont}
                      options={[
                        { value: "atkinson", label: "Atkinson" },
                        { value: "barlow-condensed", label: "Barlow Condensed" },
                      ]}
                      onChange={(v) => set({ tabTextFont: v })}
                    />
                    <Segmented
                      label={t("letterHeight")}
                      field={params.tabTextSize > 0 ? undefined : "bin.tabTextSize"}
                      value={params.tabTextSize > 0 ? "mm" : "auto"}
                      defaultValue={d.tabTextSize > 0 ? "mm" : "auto"}
                      options={[
                        { value: "auto", label: t("auto") },
                        { value: "mm", label: "mm" },
                      ]}
                      onChange={(v) => set({ tabTextSize: v === "auto" ? 0 : fixedStart })}
                    />
                    {params.tabTextSize > 0 ? (
                      <NumberField
                        label={t("height")}
                        unit="mm"
                        field="bin.tabTextSize"
                        value={params.tabTextSize}
                        min={0.1}
                        max={10}
                        step={0.1}
                        onChange={(v) => set({ tabTextSize: v })}
                      />
                    ) : (
                      autoSizes.length > 0 && (
                        <p className="text-xs text-muted-foreground tabular-nums">
                          {Math.min(...autoSizes) === Math.max(...autoSizes)
                            ? t("autoSize", { size: num(autoSizes[0], 1) })
                            : t("autoSizeRange", { min: num(Math.min(...autoSizes), 1), max: num(Math.max(...autoSizes), 1) })}
                        </p>
                      )
                    )}
                    <Segmented
                      label={t("textStyle")}
                      field="bin.tabTextMode"
                      value={params.tabTextMode}
                      defaultValue={d.tabTextMode}
                      options={[
                        { value: "engraved", label: t("engraved") },
                        { value: "raised", label: t("raised") },
                      ]}
                      onChange={(v) => set({ tabTextMode: v })}
                    />
                    {params.tabTextMode === "raised" ? (
                      <>
                        <NumberField
                          key="relief"
                          label={t("reliefHeight")}
                          unit="mm"
                          field="bin.tabTextRelief"
                          value={params.tabTextRelief}
                          defaultValue={d.tabTextRelief}
                          min={0.1}
                          max={1}
                          step={0.05}
                          onChange={(v) => set({ tabTextRelief: v })}
                        />
                        <NumberField
                          key="gap"
                          label={t("reliefGap")}
                          unit="mm"
                          field="bin.tabTextReliefGap"
                          value={params.tabTextReliefGap}
                          defaultValue={d.tabTextReliefGap}
                          min={0}
                          max={2}
                          step={0.05}
                          onChange={(v) => set({ tabTextReliefGap: v })}
                        />
                      </>
                    ) : (
                      <NumberField
                        key="depth"
                        label={t("engraveDepth")}
                        unit="mm"
                        field="bin.tabTextDepth"
                        value={params.tabTextDepth}
                        defaultValue={d.tabTextDepth}
                        min={0.1}
                        max={1}
                        step={0.05}
                        onChange={(v) => set({ tabTextDepth: v })}
                      />
                    )}
                    {tabText.pending && <p className="text-xs text-muted-foreground">{t("fontLoading")}</p>}
                    <p className="text-xs text-muted-foreground">{t("tabTextEach")}</p>
                  </>
                )}
              </>
            ) : !tabsInactive && !WALL_SIDES.includes(params.tabSide) ? (
              <Segmented
                label={f("tabSide")}
                field="bin.tabSide"
                value={params.tabSide}
                defaultValue={d.tabSide}
                options={options.side}
                onChange={(v) => set({ tabSide: v })}
              />
            ) : (
              <FieldAnchor field="bin.tabSide" className="gap-1 empty:hidden" />
            )}
          </Group>
          <Group id="sec-bin-concha" title={t("scoopTitle")}>
            <Segmented
              label={t("scoopDefault")}
              field="bin.scoopStyle"
              disabled={scoopsInactive}
              describedBy={scoopsInactive ? `${anchorId("bin.scoopStyle")}-estado` : undefined}
              value={params.scoopStyle}
              defaultValue={d.scoopStyle}
              options={options.scoop}
              onChange={(v) => set({ scoopStyle: v })}
            />
            <AvailabilityNote field="bin.scoopStyle" />
            {!scoopsInactive && (params.scoopStyle !== "none" ||
              Object.keys(params.scoopOverrides ?? {}).length > 0) ? (
              <>
                <Segmented
                  label={f("scoopSide")}
                  field="bin.scoopSide"
                  value={params.scoopSide}
                  defaultValue={d.scoopSide}
                  options={options.side}
                  onChange={(v) => set({ scoopSide: v })}
                />
                <NumberField
                  label={t("radius")}
                  unit="mm"
                  hint={t("scoopRadiusHint")}
                  field="bin.scoopRadius"
                  value={params.scoopRadius}
                  defaultValue={d.scoopRadius}
                  min={0}
                  max={20}
                  step={0.5}
                  onChange={(v) => set({ scoopRadius: v })}
                />
              </>
            ) : !scoopsInactive && !WALL_SIDES.includes(params.scoopSide) ? (
              <Segmented
                label={f("scoopSide")}
                field="bin.scoopSide"
                value={params.scoopSide}
                defaultValue={d.scoopSide}
                options={options.side}
                onChange={(v) => set({ scoopSide: v })}
              />
            ) : (
              <FieldAnchor field="bin.scoopSide" className="gap-1 empty:hidden" />
            )}
            <FieldNotes field="bin.scoopRadius" />
            {params.vaseMode &&
              notes.map((n) => (
                <p key={tm(n)} className="text-xs text-warning">
                  {tm(n)}
                </p>
              ))}
          </Group>
        </>
      )}
      {(!params.vaseMode || hasPockets(params)) && (
        <FieldAnchor field="bin.pocketFills">
          <FieldAnchor field="bin.pocketItems" className="gap-1 empty:hidden" />
          <PocketPanel id="sec-bin-bolsoes" params={params} built={built} onChange={onChange} selection={pocketSelection} onSelect={onPocketSelect} onAddedFreePocket={onAddedFreePocket} />
        </FieldAnchor>
      )}
      {((!params.vaseMode && !params.solid) || params.floorFillet > 0) && (
        <FieldAnchor field="bin.floorFillet">
          <TrayFields id="sec-bin-bandeja" params={params} onChange={onChange} />
        </FieldAnchor>
      )}

      <Group id="sec-bin-lip" title={t("lipTitle")} icon="layers">
        <Segmented
          label={t("style")}
          field="bin.lipStyle"
          value={params.lip ? params.lipStyle : "none"}
          defaultValue={d.lip ? d.lipStyle : "none"}
          options={LIP_STYLES.map((value) => ({ value, label: t(`lip.${value}`) }))}
          onChange={(v) => set(v === "none" ? { lip: false } : { lip: true, lipStyle: v })}
        />
        {params.lip && (
          <>
            <Segmented
              label={f("lipTop")}
              field="bin.lipTop"
              value={params.lipTop}
              defaultValue={d.lipTop}
              options={[
                { value: "flat", label: t("lipTop.flat") },
                { value: "rounded", label: t("lipTop.rounded") },
              ]}
              onChange={(v) => set({ lipTop: v })}
            />
            {params.lipTop === "flat" ? (
              <NumberField
                label={f("lipTipTruncation")}
                unit="mm"
                field="bin.lipTipTruncation"
                value={params.lipTipTruncation}
                defaultValue={d.lipTipTruncation}
                min={0.1}
                max={LIP_PROFILE.upperChamfer}
                step={0.05}
                onChange={(v) => set({ lipTipTruncation: v })}
              />
            ) : (
              <NumberField
                label={f("lipFilletRadius")}
                unit="mm"
                field="bin.lipFilletRadius"
                value={params.lipFilletRadius}
                defaultValue={d.lipFilletRadius}
                min={0.1}
                max={Math.floor(MAX_LIP_FILLET_RADIUS * 100) / 100}
                step={0.05}
                onChange={(v) => set({ lipFilletRadius: v })}
              />
            )}
            <SwitchField
              label={f("lipNotches")}
              field="bin.lipNotches"
              checked={params.lipNotches}
              defaultValue={d.lipNotches}
              onChange={(v) => set({ lipNotches: v })}
            />
            <FieldNotes field="bin.lipNotches" />
          </>
        )}
        {lipSummary(params).map((line) => (
          <p key={tm(line)} className="text-xs text-muted-foreground">
            {tm(line)}
          </p>
        ))}
      </Group>

      {(!params.solid || params.vaseMode || params.slidingLid) && (!params.vaseMode || params.slidingLid) && (
        <>
          <Group id="sec-bin-tampa" title={t("slidingLidTitle")} icon="layers">
            <SwitchField label={t("slidingLidTitle")} field="bin.slidingLid" checked={params.slidingLid} defaultValue={d.slidingLid} onChange={(v) => set({ slidingLid: v })} />
            {params.slidingLid && !params.vaseMode && !params.solid && (
              <>
                <NumberField
                  label={t("thickness")}
                  unit="mm"
                  field="bin.slidingLidThickness"
                  value={params.slidingLidThickness}
                  defaultValue={d.slidingLidThickness}
                  min={0.6}
                  max={4}
                  step={0.1}
                  onChange={(v) => set({ slidingLidThickness: v })}
                />
                <NumberField
                  label={f("slidingLidClearance")}
                  unit="mm"
                  field="bin.slidingLidClearance"
                  value={params.slidingLidClearance}
                  defaultValue={d.slidingLidClearance}
                  min={0}
                  max={0.5}
                  step={0.05}
                  onChange={(v) => set({ slidingLidClearance: v })}
                />
                <NumberField
                  label={t("detent")}
                  unit="mm"
                  hint={t("detentHint")}
                  field="bin.slidingLidDetent"
                  value={params.slidingLidDetent}
                  defaultValue={d.slidingLidDetent}
                  min={0.05}
                  max={0.4}
                  step={0.05}
                  onChange={(v) => set({ slidingLidDetent: v })}
                />
                <NumberField
                  label={t("headroom")}
                  unit="mm"
                  hint={t("headroomHint")}
                  field="bin.slidingLidHeadroom"
                  value={params.slidingLidHeadroom}
                  defaultValue={d.slidingLidHeadroom}
                  min={0}
                  max={3}
                  step={0.05}
                  onChange={(v) => set({ slidingLidHeadroom: v })}
                />
                <Segmented
                  label={f("slidingLidPull")}
                  field="bin.slidingLidPull"
                  value={params.slidingLidPull}
                  defaultValue={d.slidingLidPull}
                  options={[
                    { value: "none", label: t("pull.none") },
                    { value: "notch", label: t("pull.notch") },
                  ]}
                  onChange={(v) => set({ slidingLidPull: v })}
                />
                {slidingLidLines(built).map((line) => (
                  <p key={line.key} className="text-xs text-muted-foreground">
                    {tm(line)}
                  </p>
                ))}
              </>
            )}
          </Group>
        </>
      )}

      <Group id="sec-bin-fixacao" title={t("mounting")} icon="mount">
        <Segmented
          label={f("holes")}
          field="bin.holes"
          value={params.holes}
          defaultValue={d.holes}
          options={HOLE_MODES.map((o) => ({ value: o.value, label: t(`holes.${o.key}`) }))}
          onChange={(v) => set({ holes: v })}
        />
        {params.holes !== "none" && (
          <Segmented
            label={f("holeLayout")}
            field="bin.holeLayout"
            value={params.holeLayout}
            defaultValue={d.holeLayout}
            options={[
              { value: "all", label: t("holeLayout.all") },
              { value: "corners", label: t("holeLayout.corners") },
            ]}
            onChange={(v) => set({ holeLayout: v })}
          />
        )}
        {usesMagnet && (
          <Segmented
            label={t("releaseLabel")}
            field="bin.magnetRelease"
            value={params.magnetRelease}
            defaultValue={d.magnetRelease}
            options={[
              { value: "off", label: t("release.off") },
              { value: "inner", label: t("release.inner") },
              { value: "outer", label: t("release.outer") },
            ]}
            onChange={(v) => set({ magnetRelease: v })}
          />
        )}
        {(usesMagnet || usesScrew) && (
          <FieldAnchor field="bin.magnetStyle">
            <MagnetFields
              value={params}
              defaults={d}
              styles={usesMagnet ? MAGNET_STYLES : []}
              chamferAllowed={!side}
              onChange={(patch) => set(patch)}
            />
          </FieldAnchor>
        )}
        {refined && (
          <>
            <NumberField
              label={t("pocketDiameter")}
              unit="mm"
              value={params.refinedDiameter}
              defaultValue={d.refinedDiameter}
              min={5.5}
              max={6.6}
              step={0.02}
              onChange={(v) => set({ refinedDiameter: v })}
            />
            <NumberField
              label={t("pocketHeight")}
              unit="mm"
              value={params.refinedHeight}
              defaultValue={d.refinedHeight}
              min={1.5}
              max={2.2}
              step={0.05}
              onChange={(v) => set({ refinedHeight: v })}
            />
            <NumberField
              label={t("pocketFloor")}
              unit="mm"
              value={params.sidePocketFloor}
              defaultValue={d.sidePocketFloor}
              min={0.2}
              max={0.8}
              step={0.05}
              onChange={(v) => set({ sidePocketFloor: v })}
            />
            <p className="text-xs text-muted-foreground">
              {t("refinedNote", { floor: num(params.sidePocketFloor) })}
            </p>
          </>
        )}
        {captive && (
          <>
            <NumberField
              label={t("captiveHeight")}
              unit="mm"
              value={params.captiveHeight}
              defaultValue={d.captiveHeight}
              min={2}
              max={2.2}
              step={0.05}
              onChange={(v) => set({ captiveHeight: v })}
            />
            <NumberField
              label={t("pocketFloor")}
              unit="mm"
              value={params.sidePocketFloor}
              defaultValue={d.sidePocketFloor}
              min={0.2}
              max={0.6}
              step={0.05}
              onChange={(v) => set({ sidePocketFloor: v })}
            />
            <p className="text-xs text-muted-foreground">
              {t("captiveNote", { floor: num(params.sidePocketFloor) })}
            </p>
          </>
        )}
        {params.holes === "magnet+screw" && (
          <SwitchField
            label={t("bridges")}
            field="bin.holeBridgeLayer"
            checked={params.supportlessHoles}
            defaultValue={d.supportlessHoles}
            onChange={(v) => set({ supportlessHoles: v })}
          />
        )}
        {usesMagnet && !side && (
          <NumberField
            label={t("magnetDepth")}
            unit="mm"
            field="bin.magnetDepth"
            value={params.magnetDepth}
            defaultValue={d.magnetDepth}
            min={0.5}
            max={FOOT_HEIGHT}
            step={0.1}
            onChange={(v) => set({ magnetDepth: v })}
          />
        )}
        {usesScrew && (
          <NumberField
            label={t("screwDepth")}
            unit="mm"
            field="bin.screwDepth"
            value={params.screwDepth}
            defaultValue={d.screwDepth}
            min={1}
            max={20}
            step={0.1}
            onChange={(v) => set({ screwDepth: v })}
          />
        )}
        <SwitchField
          label={t("thumbscrewCentral")}
          field="bin.thumbscrew"
          checked={params.thumbscrew}
          defaultValue={d.thumbscrew}
          onChange={(v) => set({ thumbscrew: v })}
        />
        {params.thumbscrew && !params.vaseMode && (
          <>
            <Segmented
              label={f("thumbscrewCells")}
              field="bin.thumbscrewCells"
              value={params.thumbscrewCells}
              defaultValue={d.thumbscrewCells}
              options={[
                { value: "all", label: t("thumbscrewCells.all") },
                { value: "corners", label: t("thumbscrewCells.corners") },
              ]}
              onChange={(v) => set({ thumbscrewCells: v })}
            />
            <NumberField
              label={t("thumbscrewDepth")}
              unit="mm"
              field="bin.thumbscrewDepth"
              value={params.thumbscrewDepth}
              defaultValue={d.thumbscrewDepth}
              min={2}
              max={6}
              step={0.05}
              onChange={(v) => set({ thumbscrewDepth: v })}
            />
            <NumberField
              label={t("thumbscrewClearance")}
              unit="mm"
              field="bin.thumbscrewClearance"
              value={params.thumbscrewClearance}
              defaultValue={d.thumbscrewClearance}
              min={0}
              max={0.4}
              step={0.025}
              onChange={(v) => set({ thumbscrewClearance: v })}
            />
            <NumberField
              label={t("thumbscrewLength")}
              unit="mm"
              field="bin.thumbscrewLength"
              value={params.thumbscrewLength}
              defaultValue={d.thumbscrewLength}
              min={screwRange.min}
              max={Math.max(screwRange.min, screwRange.max)}
              hint={t("thumbscrewRange", { min: num(screwRange.min), max: num(screwRange.max) })}
              step={0.05}
              onChange={(v) => set({ thumbscrewLength: v })}
            />
            <NumberField
              label={t("headDiameter")}
              unit="mm"
              field="bin.thumbscrewHeadDiameter"
              value={params.thumbscrewHeadDiameter}
              defaultValue={d.thumbscrewHeadDiameter}
              min={screwJoint.passThrough + 2 * DEFAULT_MIN_WALL}
              max={screwJoint.pocketSize}
              step={0.1}
              onChange={(v) => set({ thumbscrewHeadDiameter: v })}
            />
            <NumberField
              label={f("thumbscrewHeadHeight")}
              unit="mm"
              field="bin.thumbscrewHeadHeight"
              value={params.thumbscrewHeadHeight}
              defaultValue={d.thumbscrewHeadHeight}
              min={2}
              max={screwJoint.pocketDepth}
              step={0.1}
              onChange={(v) => set({ thumbscrewHeadHeight: v })}
            />
            <NumberField
              label={t("slotWidth")}
              unit="mm"
              field="bin.thumbscrewSlotWidth"
              value={params.thumbscrewSlotWidth}
              defaultValue={d.thumbscrewSlotWidth}
              min={1}
              max={4}
              step={0.1}
              onChange={(v) => set({ thumbscrewSlotWidth: v })}
            />
            <p className="text-xs text-muted-foreground">
              {t("thumbscrewNote")}
            </p>
          </>
        )}
      </Group>

      <Group id="sec-bin-texto" title={t("bottomText")} icon="text">
        <SwitchField
          label={t("sizeLine")}
          checked={params.textSizeLine}
          defaultValue={d.textSizeLine}
          onChange={(v) => set({ textSizeLine: v })}
        />
        <FieldAnchor field="bin.textFree" className="gap-1.5">
          <Field className="gap-1.5">
          <FieldLabel htmlFor="bin-text-free">{t("freeText")}</FieldLabel>
          <Input
            id="bin-text-free"
            className="h-7 text-xs"
            value={params.textFree}
            placeholder={t("textPlaceholder")}
            maxLength={80}
            onChange={(e) => set({ textFree: e.target.value })}
          />
          </Field>
        </FieldAnchor>
        {hasText && (
          <>
            <Segmented
              label={f("textFont")}
              field="bin.textFont"
              value={params.textFont}
              defaultValue={d.textFont}
              options={[
                { value: "atkinson", label: "Atkinson" },
                { value: "barlow-condensed", label: "Barlow Condensed" },
              ]}
              onChange={(v) => set({ textFont: v })}
            />
            <Segmented
              label={t("lineAlign")}
              field="bin.textAlign"
              value={params.textAlign}
              defaultValue={d.textAlign}
              options={[
                { value: "left", label: t("align.left") },
                { value: "center", label: t("align.center") },
                { value: "right", label: t("align.right") },
              ]}
              onChange={(v) => set({ textAlign: v })}
            />
            <NumberField
              label={t("height")}
              unit="mm"
              hint={t("textSizeHint")}
              field="bin.textSize"
              value={params.textSize}
              defaultValue={d.textSize}
              min={0}
              max={10}
              step={0.1}
              onChange={(v) => set({ textSize: v })}
            />
            <NumberField
              label={t("depth")}
              unit="mm"
              field="bin.textDepth"
              value={params.textDepth}
              defaultValue={d.textDepth}
              min={0.1}
              max={1}
              step={0.05}
              onChange={(v) => set({ textDepth: v })}
            />
            <NumberField
              label={t("offsetX")}
              unit="mm"
              field="bin.textOffsetX"
              value={params.textOffsetX}
              defaultValue={d.textOffsetX}
              min={-15}
              max={15}
              step={0.5}
              onChange={(v) => set({ textOffsetX: v })}
            />
            <NumberField
              label={t("offsetY")}
              unit="mm"
              field="bin.textOffsetY"
              value={params.textOffsetY}
              defaultValue={d.textOffsetY}
              min={-15}
              max={15}
              step={0.5}
              onChange={(v) => set({ textOffsetY: v })}
            />
            {text.pending && <p className="text-xs text-muted-foreground">{t("fontLoading")}</p>}
            {text.plan && (
              <p className="text-xs text-muted-foreground">
                {t("footPlan", { foot: tm(text.plan.footLabel) })}
              </p>
            )}
            <FieldNotes field="bin.textSize" />
            {params.vaseMode &&
              text.notes.map((n) => (
                <p key={tm(n)} className="text-xs text-warning">
                  {tm(n)}
                </p>
              ))}
          </>
        )}
      </Group>
    </>
  )
}
