import { Note01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useState } from "react"

import { Group, Segmented, SwitchField, num } from "./controls"
import { AdvancedGroup, AvailabilityNote } from "./Diagnostics"
import { NumberField } from "./NumberField"
import { FOOT_OPTIONS, RecessNote } from "./RecessNote"
import { Button } from "@/components/ui/button"
import { ParameterDisclosure } from "@/shared/ui/ParameterDisclosure"
import { DEFAULT_LID, MAX_LID_TRUNCATION, hasWholeCell, lidEnvelope, lidSummary, type LidParams } from "@/tools/gridfinity/core/lid"
import { FOOT_HEIGHT } from "@/tools/gridfinity/core/spec"

export function LidPanel({
  params,
  onChange,
}: {
  params: LidParams
  onChange: (update: (p: LidParams) => LidParams, mergeKey?: string) => void
}) {
  const [notesOpen, setNotesOpen] = useState(false)
  const d = DEFAULT_LID
  // The key merges rapid changes to the same fields into one undo step.
  const set = (patch: Partial<LidParams>) => onChange((p) => ({ ...p, ...patch }), Object.keys(patch).join())
  const k = params.footDivision
  const snapCells = (v: number) => Math.max(1, Math.round(v * k)) / k
  const env = lidEnvelope(params)
  const receiver = params.top === "receiver"

  return (
    <>
      <Group id="sec-lid-dimensoes" title="Dimensões">
        <Segmented
          label="Subdivisão do pé"
          field="lid.footDivision"
          value={String(k)}
          defaultValue={String(d.footDivision)}
          options={[
            { value: "1", label: "Pé inteiro" },
            { value: "2", label: "½" },
            { value: "3", label: "⅓" },
            { value: "4", label: "¼" },
          ]}
          onChange={(v) => {
            const next = Number(v)
            const fit = (c: number) => Math.max(1, Math.round(c * next)) / next
            onChange((p) => ({ ...p, footDivision: next, cellsX: fit(p.cellsX), cellsY: fit(p.cellsY) }), "footDivision")
          }}
        />
        <Segmented
          label="Tipo de pé"
          field="lid.footStyle"
          value={params.footStyle}
          defaultValue={d.footStyle}
          options={FOOT_OPTIONS}
          onChange={(v) => set({ footStyle: v })}
        />
        {params.footStyle === "recessed" && <RecessNote footDivision={k} />}
        <NumberField
          label="Largura"
          unit="u"
          field="lid.cellsX"
          hint={`${num(env.x)} mm`}
          value={params.cellsX}
          defaultValue={d.cellsX}
          min={1 / k}
          max={10}
          step={1 / k}
          onChange={(v) => set({ cellsX: snapCells(v) })}
        />
        <NumberField
          label="Profundidade"
          unit="u"
          field="lid.cellsY"
          hint={`${num(env.y)} mm`}
          value={params.cellsY}
          defaultValue={d.cellsY}
          min={1 / k}
          max={10}
          step={1 / k}
          onChange={(v) => set({ cellsY: snapCells(v) })}
        />
        <p className="text-xs text-muted-foreground tabular-nums">
          {num(env.x)} × {num(env.y)} × {num(env.z)} mm
        </p>
      </Group>

      <Group id="sec-lid-topo" title="Topo">
        <Segmented
          label="Topo da tampa"
          field="lid.top"
          value={params.top}
          defaultValue={d.top}
          options={[
            { value: "receiver", label: "Receptor (empilha)" },
            { value: "flat", label: "Plano" },
          ]}
          onChange={(v) => set({ top: v })}
        />
        <NumberField
          label={receiver ? "Piso do receptor" : "Altura do topo"}
          unit="mm"
          field="lid.floorTop"
          description={receiver ? "Onde apoia o pé da caixa empilhada acima." : `Os pés vão até ${num(FOOT_HEIGHT)} mm.`}
          value={params.floorTop}
          defaultValue={d.floorTop}
          min={receiver ? 3 : 5.6}
          max={14}
          step={0.05}
          onChange={(v) => set({ floorTop: v })}
        />
        {receiver && (
          <>
            <SwitchField label="Furos de ímã (Ø6,5)" field="lid.magnets" checked={params.magnets} defaultValue={d.magnets} onChange={(v) => set({ magnets: v })} />
            {params.magnets && !hasWholeCell(params) && <AvailabilityNote field="lid.magnets" action={false} />}
            {params.magnets && hasWholeCell(params) && (
              <NumberField
                label="Prof. do ímã"
                unit="mm"
                field="lid.magnetDepth"
                value={params.magnetDepth}
                defaultValue={d.magnetDepth}
                min={0.5}
                max={6}
                step={0.1}
                onChange={(v) => set({ magnetDepth: v })}
              />
            )}
            <AdvancedGroup title="Perfil avançado" fields={["lid.profileStart", "lid.topTruncation"]} compare={[params, d]}>
              <NumberField
                label="Folga abaixo do perfil"
                unit="mm"
                field="lid.profileStart"
                value={params.profileStart}
                defaultValue={d.profileStart}
                min={0}
                max={1}
                step={0.05}
                onChange={(v) => set({ profileStart: v })}
              />
              <NumberField
                label="Corte do topo"
                unit="mm"
                field="lid.topTruncation"
                description="Abaixo do encontro com a borda, como na borda de empilhamento."
                value={params.topTruncation}
                defaultValue={d.topTruncation}
                min={0.1}
                max={MAX_LID_TRUNCATION}
                step={0.05}
                onChange={(v) => set({ topTruncation: v })}
              />
            </AdvancedGroup>
          </>
        )}
        {!receiver && params.magnets && (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-xs">Furos de ímã:</span>
            <AvailabilityNote field="lid.magnets" action={false} />
            <Button size="xs" variant="outline" onClick={() => set({ top: "receiver" })}>
              Voltar a Receptor
            </Button>
          </div>
        )}
        <ParameterDisclosure
          title="Notas técnicas"
          open={notesOpen}
          onOpenChange={setNotesOpen}
          icon={<HugeiconsIcon icon={Note01Icon} strokeWidth={2} className="size-3.5" />}
          contentClassName="gap-1.5"
        >
          {lidSummary(params).map((line) => (
            <p key={line} className="text-xs leading-snug text-muted-foreground">
              {line}
            </p>
          ))}
          <p className="text-xs leading-snug text-muted-foreground">
            Fora da spec (a spec não define tampas): as interfaces (pés e receptor) são as da spec.
          </p>
        </ParameterDisclosure>
      </Group>
    </>
  )
}
