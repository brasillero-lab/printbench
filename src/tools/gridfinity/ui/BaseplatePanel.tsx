import { useState } from "react"

import { PlateSizingFields } from "./PlateSizingFields"
import { CellMaskEditor } from "./CellMaskEditor"
import { AdvancedGroup, AvailabilityNote, FieldAnchor } from "./Diagnostics"
import { Group, Segmented, SwitchField, num } from "./controls"
import { MagnetFields } from "./MagnetFields"
import { NumberField } from "./NumberField"
import { activePruneNotice as activeNoticeText, panelResize, reconcilePruneNotice, type PruneNoticeState } from "./platePrune"
import { SplitPanel } from "./SplitPanel"
import { Button } from "@/components/ui/button"
import {
  DEFAULT_BASEPLATE_PROFILE_START,
  TALL_FRAME_PROFILE_START,
} from "@/tools/gridfinity/core/conventions"
import {
  DEFAULT_BASEPLATE,
  baseplateHeight,
  gridSize,
  normalizeOffCells,
  PLATE_MAGNET_STYLES,
  type BaseplateParams,
} from "@/tools/gridfinity/core/baseplate"
import type { BaseplateSummary } from "@/tools/gridfinity/core/assembly"
import type { BedArea } from "@/shared/bed/bedArea"

export function PruneNotice({ notice, onDismiss }: { notice: string; onDismiss: () => void }) {
  return (
    <div className="flex items-start justify-between gap-2 text-xs text-muted-foreground" role="status">
      <span>{notice}</span>
      <Button size="xs" variant="ghost" className="h-auto shrink-0 px-1 py-0 text-xs" onClick={onDismiss} aria-label="Dispensar aviso">
        Fechar
      </Button>
    </div>
  )
}

export interface BaseplatePanelViewProps {
  params: BaseplateParams
  summary: BaseplateSummary | null
  onChange: (update: (p: BaseplateParams) => BaseplateParams, mergeKey?: string) => void
  bedArea: BedArea
  onExportClipKit?: () => void
  /** False while the analysis blocks the coupon scope. */
  clipKitReady?: boolean
  exporting?: boolean
  /** Preflight: only the size fields. */
  overBudget?: boolean
  showMargins?: boolean
  onShowMargins?: (show: boolean) => void
  pruneNotice: PruneNoticeState | null
  onPruneNotice: (notice: PruneNoticeState | null) => void
}

export function BaseplatePanelView({
  params,
  summary,
  onChange,
  bedArea,
  onExportClipKit,
  clipKitReady,
  exporting,
  overBudget = false,
  showMargins,
  onShowMargins,
  pruneNotice,
  onPruneNotice,
}: BaseplatePanelViewProps) {
  const d = DEFAULT_BASEPLATE
  // A notice from the 3D handles shows under the viewport's hint instead.
  const activePruneNotice = activeNoticeText(pruneNotice, params, "panel")
  const update = (apply: (p: BaseplateParams) => BaseplateParams, key?: string) => {
    onChange(panelResize(params, apply, onPruneNotice), key)
  }
  const set = (patch: Partial<BaseplateParams>) => update(p => ({ ...p, ...patch }), Object.keys(patch).join())
  const sizing = <PlateSizingFields params={params} update={update} showMargins={showMargins} onShowMargins={onShowMargins} overBudget={overBudget} />
  if (overBudget) {
    return (
      <Group id="sec-base-grade" title="Dimensões">
        {sizing}
        {activePruneNotice && <PruneNotice notice={activePruneNotice} onDismiss={() => onPruneNotice(null)} />}
        <FieldAnchor field="baseplate.offCells" className="gap-1 empty:hidden">
          {params.offCells.length > 0 && (
            <Button
              size="xs"
              variant="outline"
              className="self-start"
              onClick={() => {
                onPruneNotice(null)
                onChange((p) => ({ ...p, offCells: [] }))
              }}
            >
              Restaurar o contorno
            </Button>
          )}
        </FieldAnchor>
        <FieldAnchor field="baseplate.cutsX" className="gap-1 empty:hidden">
          {params.cutsX.length + params.cutsY.length > 0 && (
            <Button
              size="xs"
              variant="outline"
              className="self-start"
              onClick={() => {
                onPruneNotice(null)
                onChange((p) => ({ ...p, cutsX: [], cutsY: [] }))
              }}
            >
              Remover os cortes
            </Button>
          )}
        </FieldAnchor>
      </Group>
    )
  }
  // Profile start of the screw-together plate.
  const tall = params.style === "frame" && Math.abs(params.profileStart - TALL_FRAME_PROFILE_START) < 1e-9
  const fitting = params.fitWidth > gridSize(params.cellsX) || params.fitDepth > gridSize(params.cellsY)

  return (
    <>
      <Group id="sec-base-grade" title="Dimensões">
        {sizing}
        <FieldAnchor field="baseplate.offCells" className="gap-1">
          <CellMaskEditor
            params={params}
            onChange={(offCells) => {
              onPruneNotice(null)
              onChange((p) => normalizeOffCells({ ...p, offCells }))
            }}
          />
        </FieldAnchor>
        {activePruneNotice && <PruneNotice notice={activePruneNotice} onDismiss={() => onPruneNotice(null)} />}
      </Group>

      <Group id="sec-base-tipo" title="Tipo de base">
        <Segmented
          label="Tipo de base"
          caption="Estrutura"
          field="baseplate.style"
          describeAvailability
          value={params.style}
          defaultValue={d.style}
          options={[
            { value: "frame", label: "Frame (vazada)" },
            { value: "weighted", label: "Weighted (com piso)" },
          ]}
          onChange={(v) => set({ style: v })}
        />
        <AvailabilityNote field="baseplate.style" action={false} />
        {params.style === "frame" && (
          <>
            <SwitchField
              label="Frame alta (para parafusos)"
              checked={tall}
              defaultValue={Math.abs(d.profileStart - TALL_FRAME_PROFILE_START) < 1e-9}
              onChange={(on) => set({ profileStart: on ? TALL_FRAME_PROFILE_START : DEFAULT_BASEPLATE_PROFILE_START })}
            />
            {tall && (
              <p className="text-xs text-muted-foreground">
                Perfil a {num(TALL_FRAME_PROFILE_START)} mm do fundo ({num(baseplateHeight(params))} mm de altura): os parafusos
                passam por baixo do encaixe, na célula aberta.
              </p>
            )}
          </>
        )}
        {params.style === "weighted" && (
          <>
            <NumberField
              label="Espessura do piso"
              unit="mm"
              field="baseplate.weightedFloor"
              value={params.weightedFloor}
              defaultValue={d.weightedFloor}
              min={3}
              max={12}
              step={0.1}
              onChange={(v) => set({ weightedFloor: v })}
            />
            {params.lightweight && <AvailabilityNote field="baseplate.weightPocketDepth" action={false} />}
            {!params.lightweight && (
              <NumberField
                label="Prof. do bolso do peso"
                unit="mm"
                field="baseplate.weightPocketDepth"
                value={params.weightPocketDepth}
                defaultValue={d.weightPocketDepth}
                min={1}
                max={8}
                step={0.1}
                onChange={(v) => set({ weightPocketDepth: v })}
              />
            )}
            <SwitchField label="Furos de ímã (Ø6,5)" field="baseplate.magnetHoles" checked={params.magnetHoles} defaultValue={d.magnetHoles} onChange={(v) => set({ magnetHoles: v })} />
            {params.magnetHoles && (
              <NumberField
                label="Prof. do ímã"
                unit="mm"
                field="baseplate.magnetDepth"
                value={params.magnetDepth}
                defaultValue={d.magnetDepth}
                min={0.5}
                max={6}
                step={0.1}
                onChange={(v) => set({ magnetDepth: v })}
              />
            )}
            {/* Kept reachable while it conflicts with the lightweight plate. */}
            {(!params.lightweight || params.thumbscrewHoles) && (
              <SwitchField
                label="Furo para thumbscrew (M15, no bolso)"
                field="baseplate.thumbscrewHoles"
                checked={params.thumbscrewHoles}
                defaultValue={d.thumbscrewHoles}
                onChange={(v) => set({ thumbscrewHoles: v })}
              />
            )}
            {params.thumbscrewHoles && !params.lightweight && (
              <NumberField
                label="Folga do thumbscrew (flancos)"
                unit="mm"
                field="baseplate.thumbscrewClearance"
                value={params.thumbscrewClearance}
                defaultValue={d.thumbscrewClearance}
                min={0}
                max={0.4}
                step={0.025}
                onChange={(v) => set({ thumbscrewClearance: v })}
              />
            )}
            {params.magnetHoles && (
              <MagnetFields value={params} defaults={d} styles={PLATE_MAGNET_STYLES} chamferAllowed part="baseplate" onChange={(patch) => set(patch as Partial<BaseplateParams>)} />
            )}
            {!params.lightweight && (
              <AdvancedGroup
                title="Bolso do peso"
                fields={["baseplate.weightPocketSize", "baseplate.weightSlotWidth", "baseplate.weightSlotLength", "baseplate.weightSlotDepth", "baseplate.weightSlotOffset"]} compare={[params, d]}
              >
                <NumberField label="Lado do bolso" unit="mm" field="baseplate.weightPocketSize" value={params.weightPocketSize} defaultValue={d.weightPocketSize} min={5} max={40} step={0.1} onChange={(v) => set({ weightPocketSize: v })} />
                <NumberField label="Largura das fendas" unit="mm" field="baseplate.weightSlotWidth" value={params.weightSlotWidth} defaultValue={d.weightSlotWidth} min={1} max={15} step={0.1} onChange={(v) => set({ weightSlotWidth: v })} />
                <NumberField label="Comprimento das fendas" unit="mm" field="baseplate.weightSlotLength" value={params.weightSlotLength} defaultValue={d.weightSlotLength} min={1} max={15} step={0.05} onChange={(v) => set({ weightSlotLength: v })} />
                <NumberField label="Prof. das fendas" unit="mm" field="baseplate.weightSlotDepth" value={params.weightSlotDepth} defaultValue={d.weightSlotDepth} min={0.5} max={8} step={0.1} onChange={(v) => set({ weightSlotDepth: v })} />
                <NumberField label="Posição das fendas" unit="mm" field="baseplate.weightSlotOffset" hint="do centro da célula" value={params.weightSlotOffset} defaultValue={d.weightSlotOffset} min={5} max={20} step={0.1} onChange={(v) => set({ weightSlotOffset: v })} />
              </AdvancedGroup>
            )}
            <SwitchField
              label="Furos de parafuso (Ø3, passantes)"
              field="baseplate.screwHoles"
              checked={params.screwHoles}
              defaultValue={d.screwHoles}
              onChange={(v) => set({ screwHoles: v })}
            />
          </>
        )}
        <SwitchField label="Base leve (vazada)" field="baseplate.lightweight" checked={params.lightweight} defaultValue={d.lightweight} onChange={(v) => set({ lightweight: v })} />
        {params.lightweight && (
          <>
            <p className="text-xs text-muted-foreground">
              {params.style === "weighted"
                ? "Piso vazado sob cada célula, no lugar do bolso do peso; ficam os cantos com os furos e o encaixe inteiro. "
                : "Na Frame, só as margens impressas podem ser vazadas. "}
              As margens mantêm as paredes, as nervuras nas linhas da grade e o material em volta de furos e conectores.
              {params.style === "frame" && !fitting && " Sem sobra, nada muda."}
            </p>
            <NumberField
              label="Parede"
              unit="mm"
              field="baseplate.lightWall"
              value={params.lightWall}
              defaultValue={d.lightWall}
              min={0.9}
              max={5}
              step={0.1}
              onChange={(v) => set({ lightWall: v })}
            />
            <AdvancedGroup title="Mais medidas da base leve" fields={["baseplate.lightRadius", ...(params.style === "weighted" && params.magnetHoles ? ["baseplate.lightMinFloor"] : [])]} compare={[params, d]}>
                <NumberField
                  label="Raio dos cantos"
                  unit="mm"
                  field="baseplate.lightRadius"
                  value={params.lightRadius}
                  defaultValue={d.lightRadius}
                  min={0.5}
                  max={5}
                  step={0.1}
                  onChange={(v) => set({ lightRadius: v })}
                />
                {params.style === "weighted" && params.magnetHoles && (
                  <NumberField
                    label="Mínimo sob o ímã"
                    unit="mm"
                    field="baseplate.lightMinFloor"
                    value={params.lightMinFloor}
                    defaultValue={d.lightMinFloor}
                    min={0.4}
                    max={4}
                    step={0.1}
                    onChange={(v) => set({ lightMinFloor: v })}
                  />
                )}
                <p className="text-xs text-muted-foreground">Valores padrão: parede 2, raio 2, espessura mínima 1.</p>
            </AdvancedGroup>
          </>
        )}
      </Group>

      <SplitPanel params={params} summary={summary} set={set} bedArea={bedArea} onExportClipKit={onExportClipKit} clipKitReady={clipKitReady} exporting={exporting} />
      <AdvancedGroup card id="sec-base-perfil" title="Perfil avançado" fields={["baseplate.profileStart"]} compare={[params, d]}>
        <NumberField
          label="Folga abaixo do perfil"
          unit="mm"
          field="baseplate.profileStart"
          hint={tall ? "Frame alta" : undefined}
          value={params.profileStart}
          defaultValue={d.profileStart}
          min={0}
          max={8}
          step={0.05}
          onChange={(v) => set({ profileStart: v })}
        />
      </AdvancedGroup>
    </>
  )
}

export function BaseplatePanel(props: Omit<BaseplatePanelViewProps, "pruneNotice" | "onPruneNotice">) {
  const [pruneNotice, setPruneNotice] = useState<PruneNoticeState | null>(null)
  const reconciled = reconcilePruneNotice(pruneNotice, props.params)
  if (reconciled !== pruneNotice) setPruneNotice(reconciled)
  return <BaseplatePanelView {...props} pruneNotice={reconciled} onPruneNotice={setPruneNotice} />
}
