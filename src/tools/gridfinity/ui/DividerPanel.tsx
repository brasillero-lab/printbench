import { useId, useState } from "react"
import { useMessageText } from "./messageText"

import type { DividerSelection } from "./DividerOverlay"
import { Group, Segmented, SwitchField, mm, num } from "./controls"
import { CutoutFields } from "./CutoutFields"
import { AvailabilityNote, FieldAnchor, FieldNotes, useInactive } from "./Diagnostics"
import { anchorId } from "./diagnosticsContext"
import { NumberField } from "./NumberField"
import { FieldReset } from "@/shared/ui/FieldReset"
import { TallFields } from "./TallFields"
import { SCOOP_OPTIONS, TAB_OPTIONS, WALL_SIDE_OPTIONS } from "./options"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import {
  DEFAULT_BIN,
  FILLET_LABELS,
  FILLET_MODES,
  cavityContext,
  dividerFilletFor,
  dividerMaxTop,
  railFilletFor,
  removableIds,
  vaseFloorTop,
  setWallMode,
  wallModeOf,
  withDividerCutout,
  type BinParams,
  type WallMode,
  type FilletMode,
} from "@/tools/gridfinity/core/bin"
import { DEFAULT_WALL_CUTOUT, WALL_SIDES } from "@/tools/gridfinity/core/cutouts"
import {
  LEAF,
  boundingWalls,
  compartments,
  getNode,
  setCompartmentSize,
  setWallPosition,
  span,
  splitEqual,
  wallCount,
  walls,
  withIds,
  type Axis,
  type Layout,
  type Path,
  type Rect,
  type Wall,
} from "@/tools/gridfinity/core/layout"

const MODE_LABELS: Record<WallMode, string> = { fixed: "fixa", removable: "removível", tall: "alta" }
const NEXT_MODE: Record<WallMode, WallMode> = { fixed: "removable", removable: "tall", tall: "fixed" }

function resizable(layout: Layout, path: Path, axis: Axis): boolean {
  let node: Layout | undefined = layout
  for (const i of path) {
    if (node?.kind !== "split") return false
    if (node.axis === axis) return true
    node = node.children[i]
  }
  return false
}

function side(w: Wall, rect: Rect): string {
  const [a0] = span(rect, w.axis)
  if (w.axis === "x") return w.pos < a0 ? "Esquerda" : "Direita"
  return w.pos < a0 ? "Frente" : "Trás"
}

function setOverride<T>(map: Record<string, T>, id: string, v: T | undefined): Record<string, T> {
  const rest = Object.fromEntries(Object.entries(map).filter(([k]) => k !== id))
  return v === undefined ? rest : { ...rest, [id]: v }
}

function OverrideSelect<T extends string>({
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
  return (
    <label className="flex items-center gap-1 text-xs text-muted-foreground">
      {label}
      <NativeSelect
        size="sm"
        aria-label={ariaLabel}
        value={value ?? ""}
        onChange={(e) => onChange((e.currentTarget.value || undefined) as T | undefined)}
      >
        <NativeSelectOption value="">Padrão ({options.find((o) => o.value === fallback)?.label})</NativeSelectOption>
        {options.map((o) => (
          <NativeSelectOption key={o.value} value={o.value}>
            {o.label}
          </NativeSelectOption>
        ))}
      </NativeSelect>
    </label>
  )
}

function SizeInput({
  value,
  disabled,
  label,
  onCommit,
}: {
  value: number
  disabled: boolean
  label: string
  onCommit: (v: number) => void
}) {
  const shown = mm(value)
  const [text, setText] = useState(num(shown))
  const [last, setLast] = useState(shown)
  // Object.is: NaN equals itself, so !== would set state on every render.
  if (!Object.is(shown, last)) {
    setLast(shown)
    setText(num(shown))
  }
  const commit = () => {
    const v = Number(text.replace(",", "."))
    if (Number.isFinite(v) && v !== shown) onCommit(v)
    else setText(num(shown))
  }
  return (
    <Input
      aria-label={label}
      title={disabled ? "Tamanho da cavidade inteira neste eixo" : label}
      className="h-6 w-14 px-1 text-right tabular-nums"
      value={text}
      disabled={disabled}
      inputMode="decimal"
      onChange={(e) => setText(e.currentTarget.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") commit()
        if (e.key === "Escape") setText(num(shown))
      }}
    />
  )
}

function FilletField({
  modeField,
  radiusField,
  label,
  mode,
  radius,
  mmOf,
  onMode,
  onRadius,
  defaultMode,
  defaultRadius,
}: {
  label: string
  mode: FilletMode
  radius: number
  defaultMode: FilletMode
  defaultRadius: number
  mmOf: (m: FilletMode) => number
  onMode: (m: FilletMode) => void
  onRadius: (v: number) => void
  modeField: string
  radiusField: string
}) {
  const selectId = useId()
  const tm = useMessageText()
  return (
    <>
      <FieldAnchor field={modeField} className="gap-1">
      <label className="flex flex-col gap-1.5 text-xs font-medium">
        <span>{label}</span>
        <span className="flex items-center gap-1">
        <NativeSelect id={selectId} size="sm" className="w-full" aria-label={label} value={mode} onChange={(e) => onMode(e.currentTarget.value as FilletMode)}>
          {FILLET_MODES.map((m) => {
            const name = tm({ key: FILLET_LABELS[m] })
            const text = name.charAt(0).toUpperCase() + name.slice(1)
            return (
              <NativeSelectOption key={m} value={m}>
                {m === "full" || m === "half" || m === "quarter" ? `${text} (${num(mmOf(m))} mm)` : text}
              </NativeSelectOption>
            )
          })}
        </NativeSelect>
        <FieldReset label={label} to={`“${tm({ key: FILLET_LABELS[defaultMode] })}”`} modified={mode !== defaultMode} focusId={selectId} onReset={() => onMode(defaultMode)} />
        </span>
      </label>
      <FieldNotes field={modeField} />
      </FieldAnchor>
      {mode === "custom" && <NumberField label="Raio do filete" unit="mm" field={radiusField} value={radius} defaultValue={defaultRadius} min={0} max={5} step={0.1} onChange={onRadius} />}
    </>
  )
}

export function DividerPanel({
  id,
  params,
  onChange,
  selection,
  onSelect,
  editing,
  onToggleEditing,
}: {
  id?: string
  params: BinParams
  onChange: (update: (p: BinParams) => BinParams, mergeKey?: string) => void
  selection: DividerSelection
  onSelect: (s: DividerSelection) => void
  editing?: boolean
  onToggleEditing?: () => void
}) {
  const filletInactive = useInactive("bin.dividerFilletMode")
  const d = DEFAULT_BIN
  const [parts, setParts] = useState(2)
  const [axis, setAxis] = useState<Axis>("x")
  const ctx = cavityContext(params)
  const layout = withIds(params.layout)
  const comps = compartments(layout, ctx)
  const ws = walls(layout, ctx)
  const removable = new Set(removableIds(params))
  const maxAbove = dividerMaxTop(params) - (params.vaseMode ? vaseFloorTop(params) : params.floorTop)
  const selectedId =
    selection?.kind === "compartment"
      ? selection.id
      : selection?.kind === "wall"
        ? selection.fromCompartment
        : comps.length === 1
          ? comps[0].id
          : undefined
  const selectedIndex = selectedId ? comps.findIndex((c) => c.id === selectedId) : -1
  const selected = selectedIndex >= 0 ? comps[selectedIndex] : undefined
  const set = (patch: Partial<BinParams>) => onChange((p) => ({ ...p, ...patch }), Object.keys(patch).join())
  const selectedWall = selection?.kind === "wall" ? ws.find((w) => w.id === selection.id) : undefined
  const wallCut = selectedWall ? (params.dividerCutouts?.[selectedWall.id] ?? DEFAULT_WALL_CUTOUT) : undefined
  const hasCut = (id: string) => !!params.dividerCutouts?.[id]?.enabled
  const edit = (f: (layout: Layout, p: BinParams) => Layout, mergeKey?: string) =>
    onChange((p) => ({ ...p, layout: f(withIds(p.layout), p) }), mergeKey)
  const nudge = (id: string, delta: number) =>
    edit((l, p) => {
      const c = cavityContext(p)
      const w = walls(l, c).find((x) => x.id === id)
      return w ? setWallPosition(l, w.path, w.index, w.pos + delta, c) : l
    }, `nudge:${id}`)

  return (
    <Group id={id} title="Divisórias">
      {onToggleEditing && !params.solid && (
        <div className="flex flex-col gap-1">
          <Button
            size="sm"
            variant={editing ? "default" : "outline"}
            aria-pressed={!!editing}
            className="w-full"
            onClick={onToggleEditing}
          >
            Editar divisórias no 3D
          </Button>
          {editing && (
            <p className="text-xs leading-snug text-muted-foreground">
              Use a vista de cima para arrastar paredes com precisão.
            </p>
          )}
        </div>
      )}
      <FieldAnchor field="bin.wallModes" className="gap-1 empty:hidden" />
      <FieldAnchor field="bin.dividerCutouts" className="gap-1 empty:hidden" />
      <FieldAnchor field="bin.layout" className="gap-1 empty:hidden" />
      <FieldAnchor field="bin.tabSideOverrides" className="gap-1 empty:hidden" />
      <FieldAnchor field="bin.scoopSideOverrides" className="gap-1 empty:hidden" />
      {params.vaseMode ? (
        <p className="text-xs text-muted-foreground tabular-nums">
          Espessura: {num(ctx.thickness)} mm (duas passadas de extrusão no modo vaso).
        </p>
      ) : (
        <NumberField
          label="Espessura"
          unit="mm"
          field="bin.dividerThickness"
          value={params.dividerThickness}
          defaultValue={d.dividerThickness}
          min={0.4}
          max={3}
          step={0.05}
          onChange={(v) => set({ dividerThickness: v })}
        />
      )}
      <Segmented
        label="Altura das divisórias"
        value={params.dividerLowered ? "low" : "max"}
        defaultValue={d.dividerLowered ? "low" : "max"}
        options={[
          { value: "max", label: "Altura máxima" },
          { value: "low", label: "Rebaixada" },
        ]}
        onChange={(v) => set({ dividerLowered: v === "low" })}
      />
      {params.dividerLowered && (
        <NumberField
          label="Altura acima do piso"
          unit="mm"
          field="bin.dividerHeight"
          value={params.dividerHeight}
          defaultValue={d.dividerHeight}
          min={1}
          max={Math.max(1, mm(maxAbove))}
          step={0.5}
          onChange={(v) => set({ dividerHeight: v })}
        />
      )}
      <fieldset disabled={filletInactive} className="flex min-w-0 flex-col gap-3 disabled:opacity-60" aria-describedby={filletInactive ? `${anchorId("bin.dividerFilletMode")}-estado` : undefined}>
        <FilletField
          label="Filete nos cantos"
          mode={params.dividerFilletMode}
          radius={params.dividerFilletRadius}
          mmOf={(m) => dividerFilletFor(params, m)}
          modeField="bin.dividerFilletMode"
          radiusField="bin.dividerFilletRadius"
          defaultMode={d.dividerFilletMode}
          defaultRadius={d.dividerFilletRadius}
          onMode={(dividerFilletMode) => set({ dividerFilletMode })}
          onRadius={(dividerFilletRadius) => set({ dividerFilletRadius })}
        />
      </fieldset>
      <AvailabilityNote field="bin.dividerFilletMode" action={false} />
      {params.lip ? (
        <p className="text-xs text-muted-foreground tabular-nums">
          Máx. {num(maxAbove)} mm acima do piso, para não tocar o pé de uma caixa empilhada.
        </p>
      ) : (
        <p className="text-xs text-muted-foreground tabular-nums">
          Máx. {num(maxAbove)} mm acima do piso (topo do corpo). Sem lip: empilhamento não suportado; um bin
          empilhado afundaria e tocaria as divisórias.
        </p>
      )}

      <div className="flex flex-col gap-0.5">
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span>Compartimentos ({comps.length})</span>
          <span>largura × prof. (mm)</span>
        </div>
        <ul className="flex max-h-72 flex-col gap-0.5 overflow-y-auto">
          {comps.map((c, i) => {
            const isSelected = i === selectedIndex
            const explicitlySelected = selection?.kind === "compartment" && selection.id === c.id
            const bounds = isSelected ? boundingWalls(ws, c.rect, ctx.thickness) : []
            return (
              <li
                key={c.id}
                className={
                  "flex flex-col gap-0.5 rounded px-1 py-0.5 " +
                  (isSelected ? "bg-primary/10 ring-1 ring-primary/40" : "hover:bg-muted")
                }
              >
                <div className="flex items-center gap-1 text-xs tabular-nums">
                  <button
                    type="button"
                    aria-pressed={isSelected}
                    aria-label={`Compartimento ${i + 1}`}
                    className="w-6 rounded text-left text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                    onClick={() => onSelect(explicitlySelected ? null : { kind: "compartment", id: c.id })}
                  >
                    {i + 1}
                  </button>
                  <SizeInput
                    label={`Largura do compartimento ${i + 1}`}
                    value={c.rect.x1 - c.rect.x0}
                    disabled={!resizable(layout, c.path, "x")}
                    onCommit={(v) => edit((l, p) => setCompartmentSize(l, c.path, "x", v, cavityContext(p)))}
                  />
                  <span className="text-muted-foreground">×</span>
                  <SizeInput
                    label={`Profundidade do compartimento ${i + 1}`}
                    value={c.rect.y1 - c.rect.y0}
                    disabled={!resizable(layout, c.path, "y")}
                    onCommit={(v) => edit((l, p) => setCompartmentSize(l, c.path, "y", v, cavityContext(p)))}
                  />
                </div>
                {isSelected && !params.vaseMode && (
                  <div className="flex flex-col gap-1 pl-6">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <OverrideSelect
                        label="Etiqueta"
                        ariaLabel={`Etiqueta do compartimento ${i + 1}`}
                        value={params.tabOverrides?.[c.id]}
                        fallback={params.tabStyle}
                        options={TAB_OPTIONS}
                        onChange={(v) =>
                          onChange((p) => ({ ...p, layout: withIds(p.layout), tabOverrides: setOverride(p.tabOverrides ?? {}, c.id, v) }))
                        }
                      />
                      {((params.tabOverrides?.[c.id] ?? params.tabStyle) !== "none" || (params.tabSideOverrides?.[c.id] !== undefined && !WALL_SIDES.includes(params.tabSideOverrides[c.id]))) && (
                        <OverrideSelect
                          label="Lado"
                          ariaLabel={`Lado da etiqueta do compartimento ${i + 1}`}
                          value={params.tabSideOverrides?.[c.id]}
                          fallback={params.tabSide}
                          options={WALL_SIDE_OPTIONS}
                          onChange={(v) =>
                            onChange((p) => ({ ...p, layout: withIds(p.layout), tabSideOverrides: setOverride(p.tabSideOverrides ?? {}, c.id, v) }))
                          }
                        />
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <OverrideSelect
                        label="Concha"
                        ariaLabel={`Concha do compartimento ${i + 1}`}
                        value={params.scoopOverrides?.[c.id]}
                        fallback={params.scoopStyle}
                        options={SCOOP_OPTIONS}
                        onChange={(v) =>
                          onChange((p) => ({ ...p, layout: withIds(p.layout), scoopOverrides: setOverride(p.scoopOverrides ?? {}, c.id, v) }))
                        }
                      />
                      {((params.scoopOverrides?.[c.id] ?? params.scoopStyle) !== "none" || (params.scoopSideOverrides?.[c.id] !== undefined && !WALL_SIDES.includes(params.scoopSideOverrides[c.id]))) && (
                        <OverrideSelect
                          label="Lado"
                          ariaLabel={`Lado da concha do compartimento ${i + 1}`}
                          value={params.scoopSideOverrides?.[c.id]}
                          fallback={params.scoopSide}
                          options={WALL_SIDE_OPTIONS}
                          onChange={(v) =>
                            onChange((p) => ({ ...p, layout: withIds(p.layout), scoopSideOverrides: setOverride(p.scoopSideOverrides ?? {}, c.id, v) }))
                          }
                        />
                      )}
                    </div>
                  </div>
                )}
                {bounds.length > 0 && (
                  <div className="flex flex-wrap gap-1 pl-6" aria-label="Paredes do compartimento">
                    {bounds.map((w) => {
                      const wallSelected = selection?.kind === "wall" && selection.id === w.id
                      const mode: WallMode = removable.has(w.id) ? "removable" : wallModeOf(params, w.id) === "tall" ? "tall" : "fixed"
                      return (
                        <span key={w.id} className="inline-flex items-center gap-0.5">
                          <button
                            type="button"
                            aria-pressed={wallSelected}
                            title="Setas movem 1 mm (Shift: 0,1 mm)"
                            className={
                              "rounded border px-1.5 text-xs leading-5 outline-none focus-visible:ring-2 focus-visible:ring-ring/50 " +
                              (wallSelected ? "border-primary bg-primary/10" : "hover:bg-muted")
                            }
                            onFocus={() => onSelect({ kind: "wall", id: w.id, fromCompartment: c.id })}
                            onKeyDown={(e) => {
                              const step = e.shiftKey ? 0.1 : 1
                              const minus = e.key === "ArrowLeft" || e.key === "ArrowDown"
                              const plus = e.key === "ArrowRight" || e.key === "ArrowUp"
                              if (!minus && !plus) return
                              e.preventDefault()
                              nudge(w.id, minus ? -step : step)
                            }}
                          >
                            {side(w, c.rect)} · {num(w.pos - span(ctx.rect, w.axis)[0])} mm{hasCut(w.id) && !params.vaseMode ? " · U" : ""}
                          </button>
                          {!params.vaseMode && (
                            <button
                              type="button"
                              aria-label={`Modo da parede ${side(w, c.rect)}: ${MODE_LABELS[mode]}`}
                              title="Fixa, removível (placa separada, encaixada em trilhos) ou alta (sobe acima da borda)"
                              className={
                                "rounded border px-1 text-(length:--text-caption)/4 leading-5 outline-none focus-visible:ring-2 focus-visible:ring-ring/50 " +
                                (mode === "removable" ? "border-warning bg-warning/15" : mode === "tall" ? "border-primary bg-primary/15" : "text-muted-foreground hover:bg-muted")
                              }
                              onClick={() => onChange((p) => setWallMode(p, w.id, NEXT_MODE[mode]), `wallMode:${w.id}`)}
                            >
                              {MODE_LABELS[mode]}
                            </button>
                          )}
                        </span>
                      )
                    })}
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      </div>

      {selectedWall && wallCut && !params.vaseMode && (
        <div className="flex flex-col gap-1.5 rounded border p-1.5">
          <SwitchField
            label="Recorte em U na divisória selecionada"
            checked={wallCut.enabled}
            defaultValue={DEFAULT_WALL_CUTOUT.enabled}
            onChange={(v) => onChange((p) => withDividerCutout(p, selectedWall.id, { enabled: v }), `dividerCutouts.${selectedWall.id}.enabled`)}
          />
          {wallCut.enabled && (
            <>
              <CutoutFields
                cutout={wallCut}
                widthLabel="Fração do vão"
                onChange={(patch) =>
                  onChange((p) => withDividerCutout(p, selectedWall.id, patch), `dividerCutouts.${selectedWall.id}.${Object.keys(patch).join()}`)
                }
              />
              <p className="text-xs text-muted-foreground">
                Mesmo perfil dos recortes nas paredes (o ângulo das laterais fica em Recortes). Deixa uma espessura de
                divisória inteira em cada ponta e em volta das junções; numa placa removível, as pontas encaixadas
                ficam inteiras e sobram pelo menos 0,9 mm de placa embaixo do recorte.
              </p>
            </>
          )}
        </div>
      )}

      <div className="flex items-center gap-1 text-xs">
        <span className="text-muted-foreground">Dividir {selected ? `nº ${selectedIndex + 1}` : ""} em</span>
        <Input
          aria-label="Número de partes iguais"
          className="h-6 w-10 px-1 text-right tabular-nums"
          type="number"
          min={2}
          max={20}
          value={parts}
          onChange={(e) => {
            const v = e.currentTarget.valueAsNumber
            if (Number.isInteger(v)) setParts(v)
          }}
        />
        <div className="w-16">
          <Segmented
            label="Eixo da divisão"
            value={axis}
            options={[
              { value: "x", label: "X" },
              { value: "y", label: "Y" },
            ]}
            onChange={setAxis}
          />
        </div>
        <Button
          size="xs"
          variant="outline"
          disabled={!selected || getNode(layout, selected.path)?.kind !== "leaf"}
          onClick={() => {
            if (!selected) return
            edit((l, p) => splitEqual(l, selected.path, axis, parts, cavityContext(p)))
            onSelect(null)
          }}
        >
          iguais
        </Button>
      </div>
      {!selected && comps.length > 1 && (
        <p className="text-xs text-muted-foreground">
          Selecione um compartimento na lista para dividi-lo ou chegar às paredes dele pelo teclado.
        </p>
      )}

      {removable.size > 0 && (
        <>
          <p className="text-xs text-muted-foreground">
            Paredes removíveis viram placas separadas (em laranja na prévia), encaixadas em trilhos. Numa junção em
            T com outra removível, os trilhos ficam na face da placa atravessada (só de um lado dela). O 3MF traz
            cada placa deitada ao lado da caixa; o STL junta caixa e placas no mesmo arquivo. O filete arredonda o
            canto entre cada trilho e a parede, por fora do canal (o encaixe não muda), com o raio do canto da caixa
            ou uma fração dele; onde falta espaço ele fica menor (um raio personalizado que não cabe é recusado).
          </p>
          <FilletField
            label="Filete na raiz dos trilhos"
            mode={params.railFilletMode}
            radius={params.railFilletRadius}
            mmOf={(m) => railFilletFor(params, m)}
            modeField="bin.railFilletMode"
            radiusField="bin.railFilletRadius"
            defaultMode={d.railFilletMode}
            defaultRadius={d.railFilletRadius}
            onMode={(railFilletMode) => set({ railFilletMode })}
            onRadius={(railFilletRadius) => set({ railFilletRadius })}
          />
          <SwitchField label="Travas nas placas" checked={params.plateNubs} defaultValue={d.plateNubs} onChange={(v) => set({ plateNubs: v })} />
          {params.plateNubs && (
            <>
              <NumberField
                label="Interferência por face"
                unit="mm"
                field="bin.plateNubInterference"
                value={params.plateNubInterference}
                defaultValue={d.plateNubInterference}
                min={0.02}
                max={0.3}
                step={0.01}
                onChange={(v) => set({ plateNubInterference: v })}
              />
              <NumberField
                label="Altura da trava acima do piso"
                unit="mm"
                field="bin.plateNubHeight"
                value={params.plateNubHeight}
                defaultValue={d.plateNubHeight}
                min={1}
                max={Math.max(1, mm(maxAbove))}
                step={0.5}
                onChange={(v) => set({ plateNubHeight: v })}
              />
              <p className="text-xs text-muted-foreground">
                Nervura nos trilhos e sulco na ponta da placa: a placa passa pela nervura
                com essa interferência e fica presa no sulco. Ajuste depois de imprimir um teste.
              </p>
            </>
          )}
        </>
      )}
      <TallFields params={params} onChange={onChange} />
      <Button
        size="sm"
        variant="outline"
        disabled={wallCount(layout) === 0}
        onClick={() => {
          onChange((p) => ({ ...p, layout: LEAF }))
          onSelect(null)
        }}
      >
        Limpar divisórias
      </Button>
    </Group>
  )
}
