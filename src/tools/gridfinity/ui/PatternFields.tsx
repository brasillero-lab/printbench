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
import { WALL_SIDE_OPTIONS } from "./options"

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
  const tm = useMessageText()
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
    <Group id="sec-bin-padroes" title="Padrões">
      <SwitchField label="Furos nas paredes" field="bin.wallPattern" checked={w.enabled} defaultValue={dw.enabled} onChange={(v) => setWall({ enabled: v })} />
      {w.enabled && (
        <>
          <Segmented
            label="Estilo dos furos nas paredes"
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
            aria-label="Paredes com furos"
            value={sides}
            onValueChange={(v: string[]) => setWall({ sides: Object.fromEntries(WALL_SIDES.map((s) => [s, v.includes(s)])) as Record<WallSide, boolean> })}
          >
            {WALL_SIDE_OPTIONS.map((o) => (
              <ToggleGroupItem
                key={o.value}
                value={o.value}
                className="flex-1 rounded-sm text-xs text-muted-foreground hover:text-foreground data-[state=on]:bg-selection data-[state=on]:font-semibold data-[state=on]:text-selection-foreground data-[state=on]:ring-1 data-[state=on]:ring-primary"
              >
                {o.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <SwitchField label="Também nas divisórias fixas (não nas altas)" checked={w.dividers} defaultValue={dw.dividers} onChange={(v) => setWall({ dividers: v })} />
          <NumberField label="Tamanho do furo" unit="mm" hint={w.style === "slot" ? "largura" : "entre faces"} value={w.size} defaultValue={dw.size} min={MIN_PATTERN_HOLE} max={30} step={0.1} onChange={(v) => setWall({ size: v })} />
          <NumberField label="Parede entre furos" unit="mm" value={w.strength} defaultValue={dw.strength} min={0.9} max={10} step={0.1} onChange={(v) => setWall({ strength: v })} />
          <AdvancedGroup title="Margem" fields={["bin.wallPattern"]} modified={w.border !== dw.border}>
            <NumberField label="Margem" unit="mm" hint="até bordas e peças" value={w.border} defaultValue={dw.border} min={0.9} max={10} step={0.1} onChange={(v) => setWall({ border: v })} />
          </AdvancedGroup>
          {n && (
            <p className="text-xs text-muted-foreground tabular-nums">
              {n.walls} furos nas paredes{w.dividers ? ` · ${n.dividers} nas divisórias` : ""}
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            Imprimem sem suporte: hexágono de ponta para cima, losango e fenda com ponta. Ficam abaixo do lip e longe de etiquetas, conchas, recortes e divisórias.
          </p>
        </>
      )}
      <SwitchField label="Fundo furado (peneira)" field="bin.floorPattern" checked={f.enabled} defaultValue={df.enabled} onChange={(v) => setFloor({ enabled: v })} />
      {f.enabled && (
        <>
          <Segmented
            label="Estilo dos furos no fundo"
            value={f.style}
            defaultValue={df.style}
            options={STYLES.map((s) => ({ value: s, label: tm({ key: FLOOR_PATTERN_STYLE_LABELS[s] }) }))}
            onChange={(v) => setFloor({ style: v })}
          />
          <NumberField label="Tamanho do furo" unit="mm" hint={f.style === "slot" ? "largura" : "entre faces"} value={f.size} defaultValue={df.size} min={MIN_PATTERN_HOLE} max={30} step={0.1} onChange={(v) => setFloor({ size: v })} />
          <NumberField label="Parede entre furos" unit="mm" value={f.strength} defaultValue={df.strength} min={0.9} max={10} step={0.1} onChange={(v) => setFloor({ strength: v })} />
          <SwitchField label="Furos cortados na borda" checked={f.fill === "crop"} defaultValue={df.fill === "crop"} onChange={(v) => setFloor({ fill: v ? "crop" : "whole" })} />
          <AdvancedGroup title="Margem e rotação" fields={["bin.floorPattern"]} modified={f.border !== df.border || f.rotation !== df.rotation}>
            <NumberField label="Margem" unit="mm" hint="dentro do pé" value={f.border} defaultValue={df.border} min={0.9} max={10} step={0.1} onChange={(v) => setFloor({ border: v })} />
            <NumberField label="Rotação" unit="°" value={f.rotation} defaultValue={df.rotation} min={0} max={90} step={15} onChange={(v) => setFloor({ rotation: v })} />
          </AdvancedGroup>
          {n && (
            <p className="text-xs text-muted-foreground tabular-nums">
              {f.fill === "crop" ? "cerca de " : ""}
              {n.floor} furos no fundo
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            Os furos atravessam a face de baixo de cada pé (o perfil do pé não muda) e desviam dos ímãs, parafusos, texto, divisórias e bolsões.
          </p>
        </>
      )}
      <FieldNotes field="bin.wallPattern" />
      <FieldNotes field="bin.floorPattern" />
    </Group>
  )
}
