import { Group, Segmented, SwitchField, num } from "./controls"
import { AdvancedGroup, FieldAnchor, FieldMessages } from "./Diagnostics"
import { useDiagnostics, useFieldAnchor } from "./diagnosticsContext"
import { NumberField } from "./NumberField"
import { FieldReset } from "@/shared/ui/FieldReset"
import { Button } from "@/components/ui/button"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import type { BaseplateSummary } from "@/tools/gridfinity/core/assembly"
import { DEFAULT_BASEPLATE, baseplateMountHoles, joinMethodOf, withBedArea, type BaseplateParams, type JoinMethod } from "@/tools/gridfinity/core/baseplate"
import type { BedArea } from "@/shared/bed/bedArea"
import { butterflyGeometry, joinFitText } from "@/tools/gridfinity/core/joints"
import { kitMisfits, misfitMessage } from "@/tools/gridfinity/core/project/bedFit"
import { fieldKey } from "@/tools/gridfinity/core/project/diagnostics"
import { useMessageText } from "./messageText"
import type { MountCells, MountStyle } from "@/tools/gridfinity/core/mount"

const JOIN_OPTIONS: { value: JoinMethod; label: string }[] = [
  { value: "auto", label: "Automático" },
  { value: "butterfly", label: "Borboleta (encaixe por baixo)" },
  { value: "clip", label: "Clipe (encaixe por cima)" },
  { value: "pins", label: "Pinos de filamento 1,75" },
  { value: "screws", label: "Parafusos M3" },
  { value: "none", label: "Sem conexão" },
]

const PRINTED_NAME: Partial<Record<JoinMethod, [string, string]>> = {
  butterfly: ["borboleta", "borboletas"],
  clip: ["clipe", "clipes"],
}

const JOIN_FIELDS = new Set([
  "baseplate.joinMethod",
  "baseplate.joinMax",
  "baseplate.butterflyLength",
  "baseplate.butterflyWidth",
  "baseplate.butterflyNeck",
  "baseplate.butterflyThickness",
  "baseplate.butterflyAngle",
  "baseplate.butterflyTolerance",
  "baseplate.clipSize",
  "baseplate.clipClearance",
  "baseplate.clipAperto",
  "baseplate.pinDepth",
  "baseplate.pinHole",
  "baseplate.screwsPerCell",
  "baseplate.screwHole",
  "baseplate.minWall",
])

function JoinMethodSelect({ value, fallback, onChange }: { value: JoinMethod; fallback: JoinMethod; onChange: (v: JoinMethod) => void }) {
  const { id, invalid, describedBy } = useFieldAnchor("baseplate.joinMethod")
  return (
    <>
      <div className="flex items-center gap-1">
      <NativeSelect
        id={id}
        size="sm"
        className="w-full"
        aria-label="Método de conexão"
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        value={value}
        onChange={(e) => onChange(e.currentTarget.value as JoinMethod)}
      >
        {JOIN_OPTIONS.map((o) => (
          <NativeSelectOption key={o.value} value={o.value}>
            {o.label}
          </NativeSelectOption>
        ))}
      </NativeSelect>
      <FieldReset
        label="Método de conexão"
        to={`“${JOIN_OPTIONS.find((o) => o.value === fallback)?.label ?? fallback}”`}
        modified={value !== fallback}
        focusId={id}
        onReset={() => onChange(fallback)}
      />
      </div>
      <FieldMessages field="baseplate.joinMethod" />
    </>
  )
}

function fitFields(method: Exclude<JoinMethod, "auto">): string[] {
  const own = method === "butterfly" ? ["butterflyTolerance"] : method === "clip" ? ["clipClearance", "clipAperto"] : method === "pins" ? ["pinHole"] : method === "screws" ? ["screwHole"] : []
  return [...own, "minWall"].map((f) => `baseplate.${f}`)
}

export function SplitPanel({
  params,
  summary,
  set,
  bedArea,
  onExportClipKit,
  clipKitReady = true,
  exporting = false,
}: {
  params: BaseplateParams
  summary: BaseplateSummary | null
  set: (patch: Partial<BaseplateParams>) => void
  bedArea: BedArea
  onExportClipKit?: () => void
  clipKitReady?: boolean
  exporting?: boolean
}) {
  const { analysis } = useDiagnostics()
  const text = useMessageText()
  const d = DEFAULT_BASEPLATE
  const plan = summary?.plan
  const pieces = plan?.pieces.length ?? 1
  const split = pieces > 1
  const hasJoinDiagnostic = !!analysis?.diagnostics.some(
    (d) => d.severity !== "info" && d.fields.some((f) => JOIN_FIELDS.has(fieldKey(f)))
  )
  const showJoinControls = split || hasJoinDiagnostic
  const method = joinMethodOf(params)
  const fit = method !== "none" ? joinFitText(params, method) : null
  const printedName = PRINTED_NAME[method]
  const chooseMethod = (v: JoinMethod) => set({ joinMethod: v })
  const geo = method === "butterfly" ? butterflyGeometry(params) : null
  let kitMisfit: string | null = null
  if (method === "clip" && onExportClipKit) {
    try {
      const [f] = kitMisfits(withBedArea(params, bedArea))
      kitMisfit = f ? text(misfitMessage(f, bedArea)) : null
    } catch {
      kitMisfit = null
    }
  }
  let holes: number
  try {
    holes = params.mountStyle !== "none" ? baseplateMountHoles(withBedArea(params, bedArea)).length : 0
  } catch {
    holes = 0
  }

  const manualCount = params.splitMode === "manual" ? params.cutsX.length + params.cutsY.length : 0

  return (
    <>
      <Group id="sec-base-divisao" title="Divisão para impressão">
        <SwitchField
          label="Dividir automaticamente"
          field="baseplate.splitMode"
          checked={params.splitMode === "auto"}
          defaultValue={d.splitMode === "auto"}
          onChange={(on) => set(on ? { splitMode: "auto", cutsX: [], cutsY: [] } : { splitMode: "off", cutsX: [], cutsY: [] })}
        />
        {params.splitMode === "auto" && (
          <Segmented
            label="Distribuição"
            field="baseplate.splitPrefer"
            value={params.splitPrefer}
            defaultValue={d.splitPrefer}
            options={[
              { value: "equal", label: "Peças iguais" },
              { value: "full", label: "Peças cheias" },
            ]}
            onChange={(v) => set({ splitPrefer: v })}
          />
        )}
        {manualCount > 0 && (
          <FieldAnchor field="baseplate.cutsX" className="gap-1">
            <FieldAnchor field="baseplate.cutsY" className="gap-1">
              <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground tabular-nums">
                <span>Cortes manuais ({manualCount})</span>
                <Button size="xs" variant="outline" className="text-foreground" onClick={() => set({ splitMode: "off", cutsX: [], cutsY: [] })}>
                  Limpar cortes
                </Button>
              </div>
            </FieldAnchor>
          </FieldAnchor>
        )}
        {params.splitMode === "auto" && plan && !split && plan.pieces.length === 1 && plan.pieces[0].fits && (
          <p className="text-xs leading-snug text-muted-foreground">A base inteira cabe na mesa — nenhum corte necessário.</p>
        )}
        {plan && split && (
          <p className="text-xs text-muted-foreground tabular-nums">
            {pieces} sub-placas · maior {num(Math.max(...plan.pieces.map((p) => p.x1 - p.x0)))} × {num(Math.max(...plan.pieces.map((p) => p.y1 - p.y0)))} mm
          </p>
        )}
      </Group>

      <Group id="sec-base-conexao" title="Conexão">
        {!showJoinControls ? (
          <p className="text-xs text-muted-foreground">Disponível quando a base é dividida.</p>
        ) : (
          <>
        <JoinMethodSelect value={params.joinMethod} fallback={d.joinMethod} onChange={chooseMethod} />
        {params.joinMethod === "auto" && (
          <p className="text-xs text-muted-foreground">
            {method === "clip" ? "Usará clipes nesta base" : "Usará borboletas nesta base"}
          </p>
        )}
        {method !== "none" && (
          <NumberField
            label="Máx. por emenda"
            field="baseplate.joinMax"
            hint="0 usa todas"
            value={params.joinMax}
            defaultValue={d.joinMax}
            min={0}
            max={10}
            onChange={(v) => set({ joinMax: v })}
          />
        )}
        {method === "butterfly" && geo && (
          <>
            <NumberField label="Comprimento" unit="mm" field="baseplate.butterflyLength" value={params.butterflyLength} defaultValue={d.butterflyLength} min={8} max={32} step={0.5} onChange={(v) => set({ butterflyLength: v })} />
            <NumberField label="Largura das cabeças" unit="mm" field="baseplate.butterflyWidth" value={params.butterflyWidth} defaultValue={d.butterflyWidth} min={3} max={12} step={0.1} onChange={(v) => set({ butterflyWidth: v })} />
            <NumberField label="Pescoço" unit="mm" field="baseplate.butterflyNeck" value={params.butterflyNeck} defaultValue={d.butterflyNeck} min={1.5} max={10} step={0.1} onChange={(v) => set({ butterflyNeck: v })} />
            <NumberField label="Espessura" unit="mm" field="baseplate.butterflyThickness" value={params.butterflyThickness} defaultValue={d.butterflyThickness} min={1} max={5} step={0.1} onChange={(v) => set({ butterflyThickness: v })} />
            <NumberField label="Ângulo do ombro" unit="°" field="baseplate.butterflyAngle" value={params.butterflyAngle} defaultValue={d.butterflyAngle} min={30} max={90} step={5} onChange={(v) => set({ butterflyAngle: v })} />
            <p className="text-xs text-muted-foreground tabular-nums">
              Seção do pescoço {num(geo.neckArea, 1)} mm² · ombro medido da normal da emenda (90° = reto)
            </p>
          </>
        )}
        {method === "clip" && <NumberField label="Lado do clipe" unit="mm" field="baseplate.clipSize" value={params.clipSize} defaultValue={d.clipSize} min={6} max={16} step={0.5} onChange={(v) => set({ clipSize: v })} />}
        {method === "pins" && <NumberField label="Profundidade em cada peça" unit="mm" field="baseplate.pinDepth" value={params.pinDepth} defaultValue={d.pinDepth} min={3} max={15} step={0.5} onChange={(v) => set({ pinDepth: v })} />}
        {method === "screws" && (params.style === "frame" || params.lightweight) && (
          <NumberField label="Parafusos por célula" field="baseplate.screwsPerCell" value={params.screwsPerCell} defaultValue={d.screwsPerCell} min={1} max={3} onChange={(v) => set({ screwsPerCell: v })} />
        )}
        {fit && (
          <p className="text-xs text-muted-foreground">
            Folga: {text(fit.message)} <span className="opacity-75">({text(fit.source)})</span>
          </p>
        )}
        {method !== "none" && (
          <AdvancedGroup title="Ajuste de encaixe" fields={fitFields(method)} compare={[params, d]}>
              {method === "butterfly" && (
                <NumberField
                  label="Tolerância"
                  unit="mm"
                  field="baseplate.butterflyTolerance"
                  value={params.butterflyTolerance}
                  defaultValue={d.butterflyTolerance}
                  min={0}
                  max={0.6}
                  step={0.01}
                  onChange={(v) => set({ butterflyTolerance: v })}
                />
              )}
              {method === "clip" && (
                <>
                  <NumberField
                    label="Folga do clipe"
                    unit="mm"
                    field="baseplate.clipClearance"
                    hint="por flanco"
                    value={params.clipClearance}
                    defaultValue={d.clipClearance}
                    min={0}
                    max={0.2}
                    step={0.01}
                    onChange={(v) => set({ clipClearance: v })}
                  />
                  <NumberField
                    label="Aperto"
                    unit="mm"
                    field="baseplate.clipAperto"
                    hint="por perna"
                    value={params.clipAperto}
                    defaultValue={d.clipAperto}
                    min={0}
                    max={0.42}
                    step={0.01}
                    onChange={(v) => set({ clipAperto: v })}
                  />
                  <p className="text-xs text-muted-foreground">
                    Só o clipe muda; o bolso da base é fixo. Folga: espaço lateral no ombro. Aperto: quanto cada perna abre para abraçar o ombro da base.
                  </p>
                </>
              )}
              {method === "pins" && (
                <NumberField
                  label="Furo"
                  unit="mm"
                  field="baseplate.pinHole"
                  value={params.pinHole}
                  defaultValue={d.pinHole}
                  min={1.8}
                  max={2.4}
                  step={0.05}
                  onChange={(v) => set({ pinHole: v })}
                />
              )}
              {method === "screws" && (
                <NumberField
                  label="Furo"
                  unit="mm"
                  field="baseplate.screwHole"
                  value={params.screwHole}
                  defaultValue={d.screwHole}
                  min={3.1}
                  max={3.8}
                  step={0.05}
                  onChange={(v) => set({ screwHole: v })}
                />
              )}
              <NumberField
                label="Parede mínima"
                unit="mm"
                field="baseplate.minWall"
                value={params.minWall}
                defaultValue={d.minWall}
                min={0.45}
                max={2}
                step={0.05}
                onChange={(v) => set({ minWall: v })}
              />
              <p className="text-xs text-muted-foreground">
                {method === "clip" ? "" : "Tolerância: quanto a peça sai menor que o encaixe. "}Parede mínima: 2 perímetros de bico 0,4, em
                volta de todo encaixe.
              </p>
          </AdvancedGroup>
        )}
        {split && summary && method !== "none" && (
          <p className="text-xs text-muted-foreground tabular-nums">
            {printedName
              ? `${summary.printed} ${summary.printed === 1 ? printedName[0] : printedName[1]} para imprimir (no mesmo 3MF)`
              : summary.hardware && text(summary.hardware)}
          </p>
        )}
        {method === "butterfly" && (
          <p className="text-xs text-muted-foreground">
            Imprima deitadas; encaixe por baixo com a base virada.
            {params.style === "frame" && " Na Frame só cabem nas margens impressas (as paredes de 4,3 mm não seguram a borboleta)."}
          </p>
        )}
        {method === "clip" && (
          <>
            <p className="text-xs text-muted-foreground">
              Os clipes saem em pé no 3MF: o perfil fica na mesa e as pernas flexionam no plano das camadas. Imprima assim; encaixe por cima, sobre a
              emenda, até clicar.
            </p>
            {onExportClipKit && (
              <Button size="sm" variant="outline" onClick={onExportClipKit} disabled={exporting || !clipKitReady}>
                Kit de calibração do clipe
              </Button>
            )}
            {kitMisfit && <p className="text-xs text-warning">{kitMisfit} O kit sai num 3MF único.</p>}
          </>
        )}
        {!split && <p className="text-xs text-muted-foreground">Disponível quando a base é dividida.</p>}
          </>
        )}
      </Group>

      <Group id="sec-base-fixacao" title="Fixação da base">
        <Segmented<MountStyle>
          label="Furo de fixação"
          field="baseplate.mountStyle"
          value={params.mountStyle}
          defaultValue={d.mountStyle}
          options={[
            { value: "none", label: "Nenhum" },
            { value: "countersink", label: "Escareado" },
            { value: "counterbore", label: "Rebaixo" },
          ]}
          onChange={(v) => set({ mountStyle: v })}
        />
        {params.mountStyle !== "none" && (
          <>
            {params.style === "weighted" || params.mountCells !== "none" ? (
              <Segmented<MountCells>
                label="Furos nas células"
                field="baseplate.mountCells"
                value={params.mountCells}
                defaultValue={d.mountCells}
                options={[
                  { value: "none", label: "Sem célula" },
                  { value: "corners", label: "Cantos" },
                  { value: "all", label: "Todas" },
                ]}
                onChange={(v) => set({ mountCells: v })}
              />
            ) : (
              <p className="text-xs text-muted-foreground">Na base vazada, os furos ficam nas margens impressas.</p>
            )}
            <SwitchField label="Furos nas margens impressas" field="baseplate.mountPadding" checked={params.mountPadding} defaultValue={d.mountPadding} onChange={(v) => set({ mountPadding: v })} />
            <p className="text-xs text-muted-foreground tabular-nums">
              {holes} furo{holes === 1 ? "" : "s"} M3 · cabeça abaixo da superfície
              {params.style === "weighted" && params.mountCells !== "none" ? " · células com furo ficam sem bolso de peso" : ""}
            </p>
          </>
        )}
      </Group>
    </>
  )
}
