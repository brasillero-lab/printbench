import { Group, Segmented, SwitchField, num } from "./controls"
import { AdvancedGroup } from "./Diagnostics"
import { NumberField } from "./NumberField"
import { Input } from "@/components/ui/input"
import { FieldReset } from "@/shared/ui/FieldReset"
import { formatMm } from "@/shared/format"
import {
  DEFAULT_DRAWERS,
  MAX_COLUMNS,
  MAX_ROWS,
  drawersPlannable,
  drawersSummary,
  type DrawerFloor,
  type DrawersParams,
} from "@/tools/gridfinity/core/drawers"
import { HEIGHT_UNIT, PITCH } from "@/tools/gridfinity/core/spec"

function summaryOf(p: DrawersParams) {
  return drawersPlannable(p) ? drawersSummary(p) : null
}

export function DrawersPanel({
  params,
  onChange,
}: {
  params: DrawersParams
  onChange: (
    update: (p: DrawersParams) => DrawersParams,
    mergeKey?: string
  ) => void
}) {
  const d = DEFAULT_DRAWERS
  const set = (patch: Partial<DrawersParams>) =>
    onChange((p) => ({ ...p, ...patch }), Object.keys(patch).join())
  const summary = summaryOf(params)
  const setRows = (rows: number[]) => onChange((p) => ({ ...p, rows }), "rows")
  const count = params.rows.length
  const tallest = Math.max(...params.rows)

  return (
    <>
      <Group id="sec-drawers-gavetas" title="Gavetas">
        <NumberField
          label="Largura"
          unit="u"
          field="drawers.cellsX"
          hint={`${num(params.cellsX * PITCH)} mm`}
          value={params.cellsX}
          defaultValue={d.cellsX}
          min={1}
          max={6}
          step={1}
          onChange={(v) => set({ cellsX: Math.max(1, Math.round(v)) })}
        />
        <NumberField
          label="Profundidade"
          unit="u"
          field="drawers.cellsY"
          hint={`${num(params.cellsY * PITCH)} mm`}
          value={params.cellsY}
          defaultValue={d.cellsY}
          min={1}
          max={6}
          step={1}
          onChange={(v) => set({ cellsY: Math.max(1, Math.round(v)) })}
        />
        <NumberField
          label="Colunas"
          field="drawers.columns"
          value={params.columns}
          defaultValue={d.columns}
          min={1}
          max={MAX_COLUMNS}
          step={1}
          onChange={(v) => set({ columns: Math.round(v) })}
        />
        <NumberField
          label="Gavetas por coluna"
          field="drawers.rows"
          value={count}
          defaultValue={d.rows.length}
          min={1}
          max={MAX_ROWS}
          step={1}
          onChange={(v) => {
            const n = Math.min(MAX_ROWS, Math.max(1, Math.round(v)))
            setRows(
              n <= count
                ? params.rows.slice(0, n)
                : [
                    ...params.rows,
                    ...Array<number>(n - count).fill(
                      params.rows[count - 1] ?? DEFAULT_DRAWERS.rows[0]
                    ),
                  ]
            )
          }}
        />
        <div className="flex flex-col gap-1.5">
          <span className="text-xs">
            Altura de cada gaveta (u, de cima para baixo)
          </span>
          <div className="flex flex-wrap gap-1.5">
            {params.rows
              .map((u, r) => ({ u, r }))
              .reverse()
              .map(({ u, r }) => {
                const id = `drawer-height-${r}`
                const standard = d.rows[r] ?? d.rows[0]
                const change = (height: number) => setRows(params.rows.map((x, i) => (i === r ? height : x)))
                return (
                  <div key={r} className="flex items-center gap-0.5">
                    <FieldReset
                      label={`altura da gaveta ${r + 1} (de baixo)`}
                      to={`${num(standard)} u`}
                      modified={u !== standard}
                      onReset={() => change(standard)}
                      focusId={id}
                    />
                    <Input
                      id={id}
                      type="number"
                      aria-label={`Altura da gaveta ${r + 1} (de baixo), em unidades`}
                      title={`${num(u * HEIGHT_UNIT)} mm de caixa`}
                      className="h-6.5 w-14 px-2 text-right text-xs tabular-nums"
                      value={u}
                      min={1}
                      step={1}
                      onChange={(e) => {
                        const v = e.currentTarget.valueAsNumber
                        if (Number.isFinite(v)) change(v)
                      }}
                    />
                  </div>
                )
              })}
          </div>
        </div>
        <Segmented<DrawerFloor>
          label="Piso da gaveta"
          field="drawers.floor"
          value={params.floor}
          defaultValue={d.floor}
          options={[
            { value: "grid", label: "Grade Gridfinity" },
            { value: "flat", label: "Liso" },
          ]}
          onChange={(v) => set({ floor: v })}
        />
        {summary && (
          <p className="text-xs text-muted-foreground tabular-nums">
            Cabem caixas de até {params.cellsX} × {params.cellsY} células e{" "}
            {num(tallest)} u (com lip). Móvel de {num(summary.chest.w)} ×{" "}
            {num(summary.chest.d)} × {formatMm(summary.chest.h)},{" "}
            {summary.drawers} {summary.drawers === 1 ? "gaveta" : "gavetas"}.
          </p>
        )}
      </Group>

      <Group id="sec-drawers-puxador" title="Puxador e trava">
        <NumberField
          label="Largura do puxador"
          unit="mm"
          field="drawers.handleWidth"
          description="0 = metade da frente, até 80 mm."
          value={params.handleWidth}
          defaultValue={d.handleWidth}
          min={0}
          max={150}
          step={1}
          onChange={(v) => set({ handleWidth: v })}
        />
        <NumberField
          label="Saliência"
          unit="mm"
          field="drawers.handleDepth"
          value={params.handleDepth}
          defaultValue={d.handleDepth}
          min={4}
          max={30}
          step={0.5}
          onChange={(v) => set({ handleDepth: v })}
        />
        <SwitchField
          label="Trava (a gaveta não sai sozinha)"
          field="drawers.stop"
          checked={params.stop}
          defaultValue={d.stop}
          onChange={(v) => set({ stop: v })}
        />
        {params.stop && (
          <>
            <NumberField
              label="Altura da trava"
              unit="mm"
              field="drawers.stopHeight"
              description="Para tirar a gaveta, levante-a essa altura."
              value={params.stopHeight}
              defaultValue={d.stopHeight}
              min={0.6}
              max={3}
              step={0.1}
              onChange={(v) => set({ stopHeight: v })}
            />
            <NumberField
              label="Abertura"
              unit="%"
              field="drawers.maxOpen"
              value={Math.round(params.maxOpen * 100)}
              defaultValue={Math.round(d.maxOpen * 100)}
              min={50}
              max={90}
              step={1}
              onChange={(v) => set({ maxOpen: v / 100 })}
            />
          </>
        )}
      </Group>

      <Group id="sec-drawers-movel" title="Móvel">
        <AdvancedGroup
          title="Paredes, folgas e trilhos"
          fields={[
            "drawers.chestWall",
            "drawers.drawerWall",
            "drawers.chestClearance",
            "drawers.binClearance",
            "drawers.railWidth",
          ]} compare={[params, d]}
        >
          <NumberField
            label="Parede do móvel"
            unit="mm"
            field="drawers.chestWall"
            value={params.chestWall}
            defaultValue={d.chestWall}
            min={0.9}
            max={5}
            step={0.1}
            onChange={(v) => set({ chestWall: v })}
          />
          <NumberField
            label="Parede da gaveta"
            unit="mm"
            field="drawers.drawerWall"
            value={params.drawerWall}
            defaultValue={d.drawerWall}
            min={0.9}
            max={5}
            step={0.1}
            onChange={(v) => set({ drawerWall: v })}
          />
          <NumberField
            label="Folga da gaveta"
            unit="mm"
            field="drawers.chestClearance"
            description="Por lado, entre a gaveta e o móvel."
            value={params.chestClearance}
            defaultValue={d.chestClearance}
            min={0}
            max={1}
            step={0.05}
            onChange={(v) => set({ chestClearance: v })}
          />
          <NumberField
            label="Folga das caixas"
            unit="mm"
            field="drawers.binClearance"
            description="No total, dentro da gaveta e acima das caixas."
            value={params.binClearance}
            defaultValue={d.binClearance}
            min={0}
            max={1}
            step={0.05}
            onChange={(v) => set({ binClearance: v })}
          />
          <NumberField
            label="Trilho"
            unit="mm"
            field="drawers.railWidth"
            description="Largura dos trilhos das prateleiras; 0 = prateleira cheia."
            value={params.railWidth}
            defaultValue={d.railWidth}
            min={0}
            max={40}
            step={0.5}
            onChange={(v) => set({ railWidth: v })}
          />
        </AdvancedGroup>
        <p className="text-xs leading-snug text-muted-foreground">
          O móvel imprime deitado de costas, com a frente para cima, e as
          gavetas em pé: sem suportes. O 3MF já sai nessa orientação.
        </p>
      </Group>
    </>
  )
}
