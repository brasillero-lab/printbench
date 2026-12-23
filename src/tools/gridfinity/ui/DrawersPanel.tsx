import { useTranslations } from "next-intl"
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
  const t = useTranslations("gridfinity.ui.drawers")
  const f = useTranslations("gridfinity.fields.drawers")
  const d = DEFAULT_DRAWERS
  const set = (patch: Partial<DrawersParams>) =>
    onChange((p) => ({ ...p, ...patch }), Object.keys(patch).join())
  const summary = summaryOf(params)
  const setRows = (rows: number[]) => onChange((p) => ({ ...p, rows }), "rows")
  const count = params.rows.length
  const tallest = Math.max(...params.rows)

  return (
    <>
      <Group id="sec-drawers-gavetas" title={t("drawers")}>
        <NumberField
          label={f("cellsX")}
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
          label={f("cellsY")}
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
          label={f("columns")}
          field="drawers.columns"
          value={params.columns}
          defaultValue={d.columns}
          min={1}
          max={MAX_COLUMNS}
          step={1}
          onChange={(v) => set({ columns: Math.round(v) })}
        />
        <NumberField
          label={t("perColumn")}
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
            {t("heights")}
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
                      label={t("heightReset", { number: String(r + 1) })}
                      to={`${num(standard)} u`}
                      modified={u !== standard}
                      onReset={() => change(standard)}
                      focusId={id}
                    />
                    <Input
                      id={id}
                      type="number"
                      aria-label={t("heightLabel", { number: String(r + 1) })}
                      title={t("heightTitle", { height: num(u * HEIGHT_UNIT) })}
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
          label={f("floor")}
          field="drawers.floor"
          value={params.floor}
          defaultValue={d.floor}
          options={[
            { value: "grid", label: t("floorGrid") },
            { value: "flat", label: t("floorFlat") },
          ]}
          onChange={(v) => set({ floor: v })}
        />
        {summary && (
          <p className="text-xs text-muted-foreground tabular-nums">
            {t("summary", {
              x: String(params.cellsX),
              y: String(params.cellsY),
              height: num(tallest),
              w: num(summary.chest.w),
              d: num(summary.chest.d),
              h: formatMm(summary.chest.h),
              count: summary.drawers,
              drawers: String(summary.drawers),
            })}
          </p>
        )}
      </Group>

      <Group id="sec-drawers-puxador" title={t("pull")}>
        <NumberField
          label={f("handleWidth")}
          unit="mm"
          field="drawers.handleWidth"
          description={t("pullWidthHint")}
          value={params.handleWidth}
          defaultValue={d.handleWidth}
          min={0}
          max={150}
          step={1}
          onChange={(v) => set({ handleWidth: v })}
        />
        <NumberField
          label={t("projection")}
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
          label={t("stop")}
          field="drawers.stop"
          checked={params.stop}
          defaultValue={d.stop}
          onChange={(v) => set({ stop: v })}
        />
        {params.stop && (
          <>
            <NumberField
              label={f("stopHeight")}
              unit="mm"
              field="drawers.stopHeight"
              description={t("stopHint")}
              value={params.stopHeight}
              defaultValue={d.stopHeight}
              min={0.6}
              max={3}
              step={0.1}
              onChange={(v) => set({ stopHeight: v })}
            />
            <NumberField
              label={f("maxOpen")}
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

      <Group id="sec-drawers-movel" title={t("cabinet")}>
        <AdvancedGroup
          title={t("wallsGroup")}
          icon="layers"
          fields={[
            "drawers.chestWall",
            "drawers.drawerWall",
            "drawers.chestClearance",
            "drawers.binClearance",
            "drawers.railWidth",
          ]} compare={[params, d]}
        >
          <NumberField
            label={f("chestWall")}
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
            label={f("drawerWall")}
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
            label={f("chestClearance")}
            unit="mm"
            field="drawers.chestClearance"
            description={t("chestClearanceHint")}
            value={params.chestClearance}
            defaultValue={d.chestClearance}
            min={0}
            max={1}
            step={0.05}
            onChange={(v) => set({ chestClearance: v })}
          />
          <NumberField
            label={f("binClearance")}
            unit="mm"
            field="drawers.binClearance"
            description={t("binClearanceHint")}
            value={params.binClearance}
            defaultValue={d.binClearance}
            min={0}
            max={1}
            step={0.05}
            onChange={(v) => set({ binClearance: v })}
          />
          <NumberField
            label={f("railWidth")}
            unit="mm"
            field="drawers.railWidth"
            description={t("railHint")}
            value={params.railWidth}
            defaultValue={d.railWidth}
            min={0}
            max={40}
            step={0.5}
            onChange={(v) => set({ railWidth: v })}
          />
        </AdvancedGroup>
        <p className="text-xs leading-snug text-muted-foreground">
          {t("printNote")}
        </p>
      </Group>
    </>
  )
}
