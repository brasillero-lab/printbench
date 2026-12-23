import { useTranslations } from "next-intl"
import type { PatternStyle } from "@/shared/geometry/pattern"
import { useMessageText } from "./messageText"
import { withFonts, type LoadedFonts } from "@/shared/text/fonts"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { DEFAULT_BIN, binChecks, binPatternCounts, type BinParams } from "@/tools/gridfinity/core/bin"
import { WALL_SIDES, type WallSide } from "@/tools/gridfinity/core/cutouts"
import {
  DEFAULT_FLOOR_PATTERN,
  DEFAULT_WALL_PATTERN,
  FLOOR_PATTERN_STYLE_LABELS,
  WALL_PATTERN_STYLE_LABELS,
  type FloorPattern,
  type WallPattern,
} from "@/tools/gridfinity/core/patterns"

import { Group, Segmented, SwitchField } from "./controls"
import { AdvancedGroup, FieldNotes } from "./Diagnostics"
import { NumberField } from "./NumberField"
import { MIN_PATTERN_HOLE } from "@/tools/gridfinity/core/conventions"
import { useCompartmentOptions } from "./options"

const STYLES: readonly PatternStyle[] = ["hex", "square", "slot"]

/** Counted from the plan only when the bin builds: the plan reads every other feature. */
function counts(built: BinParams, fonts: LoadedFonts): { walls: number; dividers: number; floor: number } | null {
  if (built.solid || built.vaseMode) return null
  if (!built.wallPattern?.enabled && !built.floorPattern?.enabled) return null
  return withFonts(fonts, () => (binChecks(built).some((c) => (c.severity ?? "error") === "error") ? null : binPatternCounts(built)))
}

export function PatternFields({
  params,
  built,
  fonts,
  onChange,
}: {
  params: BinParams
  built: BinParams
  fonts: LoadedFonts
  onChange: (update: (p: BinParams) => BinParams, mergeKey?: string) => void
}) {
  const t = useTranslations("gridfinity.ui.patterns")
  const tm = useMessageText()
  const sideOptions = useCompartmentOptions().side
  const w = params.wallPattern ?? DEFAULT_WALL_PATTERN
  const f = params.floorPattern ?? DEFAULT_FLOOR_PATTERN
  const bin = DEFAULT_BIN
  const dw = bin.wallPattern ?? DEFAULT_WALL_PATTERN
  const df = bin.floorPattern ?? DEFAULT_FLOOR_PATTERN
  const setWall = (patch: Partial<WallPattern>) =>
    onChange((p) => ({ ...p, wallPattern: { ...(p.wallPattern ?? DEFAULT_WALL_PATTERN), ...patch } }), `wallPattern.${Object.keys(patch).join()}`)
  const setFloor = (patch: Partial<FloorPattern>) =>
    onChange((p) => ({ ...p, floorPattern: { ...(p.floorPattern ?? DEFAULT_FLOOR_PATTERN), ...patch } }), `floorPattern.${Object.keys(patch).join()}`)
  const n = counts(built, fonts)
  const sides = WALL_SIDES.filter((s) => w.sides?.[s])
  return (
    <Group id="sec-bin-padroes" title={t("title")}>
      <SwitchField label={t("walls")} field="bin.wallPattern" checked={w.enabled} defaultValue={dw.enabled} onChange={(v) => setWall({ enabled: v })} />
      {w.enabled && (
        <>
          <Segmented
            label={t("wallStyle")}
            value={w.style}
            defaultValue={dw.style}
            options={STYLES.map((s) => ({ value: s, label: tm({ key: WALL_PATTERN_STYLE_LABELS[s] }) }))}
            onChange={(v) => setWall({ style: v })}
          />
          <ToggleGroup
            type="multiple"
            size="sm"
            variant="default"
            spacing={1}
            className="isolate w-full gap-0.5 rounded-md bg-muted p-0.5"
            aria-label={t("wallSides")}
            value={sides}
            onValueChange={(v: string[]) => setWall({ sides: Object.fromEntries(WALL_SIDES.map((s) => [s, v.includes(s)])) as Record<WallSide, boolean> })}
          >
            {sideOptions.map((o) => (
              <ToggleGroupItem
                key={o.value}
                value={o.value}
                className="flex-1 rounded-sm text-xs text-muted-foreground hover:text-foreground data-[state=on]:bg-selection data-[state=on]:font-semibold data-[state=on]:text-selection-foreground data-[state=on]:ring-1 data-[state=on]:ring-primary"
              >
                {o.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <SwitchField label={t("dividers")} checked={w.dividers} defaultValue={dw.dividers} onChange={(v) => setWall({ dividers: v })} />
          <NumberField label={t("size")} unit="mm" hint={w.style === "slot" ? t("sizeSlot") : t("sizeFlats")} value={w.size} defaultValue={dw.size} min={MIN_PATTERN_HOLE} max={30} step={0.1} onChange={(v) => setWall({ size: v })} />
          <NumberField label={t("strength")} unit="mm" value={w.strength} defaultValue={dw.strength} min={0.9} max={10} step={0.1} onChange={(v) => setWall({ strength: v })} />
          <AdvancedGroup title={t("border")} fields={["bin.wallPattern"]} modified={w.border !== dw.border}>
            <NumberField label={t("border")} unit="mm" hint={t("borderWallHint")} value={w.border} defaultValue={dw.border} min={0.9} max={10} step={0.1} onChange={(v) => setWall({ border: v })} />
          </AdvancedGroup>
          {n && (
            <p className="text-xs text-muted-foreground tabular-nums">
              {w.dividers ? t("wallCountDividers", { walls: String(n.walls), dividers: String(n.dividers) }) : t("wallCount", { walls: String(n.walls) })}
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            {t("wallNote")}
          </p>
        </>
      )}
      <SwitchField label={t("floor")} field="bin.floorPattern" checked={f.enabled} defaultValue={df.enabled} onChange={(v) => setFloor({ enabled: v })} />
      {f.enabled && (
        <>
          <Segmented
            label={t("floorStyle")}
            value={f.style}
            defaultValue={df.style}
            options={STYLES.map((s) => ({ value: s, label: tm({ key: FLOOR_PATTERN_STYLE_LABELS[s] }) }))}
            onChange={(v) => setFloor({ style: v })}
          />
          <NumberField label={t("size")} unit="mm" hint={f.style === "slot" ? t("sizeSlot") : t("sizeFlats")} value={f.size} defaultValue={df.size} min={MIN_PATTERN_HOLE} max={30} step={0.1} onChange={(v) => setFloor({ size: v })} />
          <NumberField label={t("strength")} unit="mm" value={f.strength} defaultValue={df.strength} min={0.9} max={10} step={0.1} onChange={(v) => setFloor({ strength: v })} />
          <SwitchField label={t("crop")} checked={f.fill === "crop"} defaultValue={df.fill === "crop"} onChange={(v) => setFloor({ fill: v ? "crop" : "whole" })} />
          <AdvancedGroup title={t("borderRotation")} fields={["bin.floorPattern"]} modified={f.border !== df.border || f.rotation !== df.rotation}>
            <NumberField label={t("border")} unit="mm" hint={t("borderFloorHint")} value={f.border} defaultValue={df.border} min={0.9} max={10} step={0.1} onChange={(v) => setFloor({ border: v })} />
            <NumberField label={t("rotation")} unit="°" value={f.rotation} defaultValue={df.rotation} min={0} max={90} step={15} onChange={(v) => setFloor({ rotation: v })} />
          </AdvancedGroup>
          {n && (
            <p className="text-xs text-muted-foreground tabular-nums">
              {t(f.fill === "crop" ? "floorCountCrop" : "floorCount", { floor: String(n.floor) })}
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            {t("floorNote")}
          </p>
        </>
      )}
      <FieldNotes field="bin.wallPattern" />
      <FieldNotes field="bin.floorPattern" />
    </Group>
  )
}
