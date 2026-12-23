import { ViewIcon, ViewOffIcon } from "@hugeicons/core-free-icons"
import { useMessageText } from "./messageText"
import { HugeiconsIcon } from "@hugeicons/react"
import { useTranslations } from "next-intl"
import { useId } from "react"
import { Button } from "@/components/ui/button"
import { formatMm } from "@/shared/format"
import {
  DEFAULT_BASEPLATE as defaults,
  MAX_PLATE_CELLS,
  PLATE_SIZE_LABELS,
  baseplateHeight,
  gridSize,
  type Align,
  type BaseplateParams,
} from "../core/baseplate"
import {
  DEFAULT_PLATE_SIZING,
  enterDrawerSizing,
  exitDrawerSizing,
  plateSizingSummary,
  setDrawerCells,
  setDrawerClearance,
  setDrawerFill,
  setDrawerInterior,
  type PlateSizingSummary,
} from "../core/plateSizing"
import { PITCH } from "../core/spec"
import { AdvancedGroup, AvailabilityNote, FieldAnchor } from "./Diagnostics"
import { Segmented, SwitchField, num } from "./controls"
import { NumberField } from "./NumberField"

interface Props {
  params: BaseplateParams
  update: (apply: (p: BaseplateParams) => BaseplateParams, key?: string) => void
  overBudget: boolean
  showMargins?: boolean
  onShowMargins?: (visible: boolean) => void
}

const ALIGNS: readonly Align[] = ["start", "center", "end"]

function Alignment({
  params,
  update,
  horizontal,
  drawer = false,
}: Pick<Props, "params" | "update"> & { horizontal: boolean; drawer?: boolean }) {
  const t = useTranslations("gridfinity.ui.plateSize")
  const f = useTranslations("gridfinity.fields.baseplate")
  const key = horizontal ? "alignX" : "alignY"
  const field = "baseplate." + key
  const label = horizontal ? t("width") : t("depth")
  const position = horizontal ? t("positionX") : t("positionY")
  return (
    <div className="flex flex-col gap-1.5">
      <Segmented<Align>
        label={f(key)}
        caption={drawer ? label : position}
        field={field}
        value={params[key]}
        options={ALIGNS.map((value) => ({ value, label: t(`${key}.${value}`) }))}
        defaultValue={defaults[key]}
        describeAvailability
        onChange={(value) => update((p) => ({ ...p, [key]: value }), key)}
      />
      <AvailabilityNote field={field} action={false} />
    </div>
  )
}

function GridMargins({ params, update }: Pick<Props, "params" | "update">) {
  const fitted = !!(params.fitWidth || params.fitDepth)
  const tm = useMessageText()
  const t = useTranslations("gridfinity.ui.plateSize")
  return (
    <AdvancedGroup
      title={t("outer")}
      icon="size"
      fields={["baseplate.fitWidth", "baseplate.fitDepth", "baseplate.alignX", "baseplate.alignY"]}
      defaultOpen={fitted}
      modified={fitted}
      searchTerms={t("outerSearch")}
    >
      {(["fitWidth", "fitDepth"] as const).map((key) => {
        const x = key === "fitWidth"
        const on = params[key] !== 0
        return (
          <div key={key} className="flex flex-col gap-2">
            <SwitchField
              label={x ? t("fitWidth") : t("fitDepth")}
              checked={on}
              defaultValue={false}
              onChange={(v) => update((p) => ({ ...p, [key]: v ? gridSize(x ? p.cellsX : p.cellsY) : 0 }))}
            />
            {on && (
              <>
                <NumberField
                  field={"baseplate." + key}
                  label={tm({ key: PLATE_SIZE_LABELS.grid[key] })}
                  unit="mm"
                  value={params[key]}
                  min={PITCH}
                  max={1000}
                  step={0.5}
                  onChange={(v) => update((p) => ({ ...p, [key]: v }), key)}
                />
                <Alignment horizontal={x} params={params} update={update} />
              </>
            )}
          </div>
        )
      })}
      {fitted && (
        <Button
          variant="outline"
          size="sm"
          onClick={() =>
            update((p) => ({ ...p, fitWidth: 0, fitDepth: 0, alignX: defaults.alignX, alignY: defaults.alignY }))
          }
        >
          {t("gridOnly")}
        </Button>
      )}
    </AdvancedGroup>
  )
}

function DrawerSummary({ plan }: { plan: PlateSizingSummary }) {
  const t = useTranslations("gridfinity.ui.plateSize")
  const { base, grid, cells, leftover, capped } = plan
  return (
    <div
      data-slot="drawer-summary"
      className="flex flex-col gap-1.5 rounded-lg border bg-muted/45 p-3 text-xs tabular-nums"
    >
      <div className="flex flex-wrap items-center justify-between gap-1">
        <strong className="text-sm font-semibold text-primary">
          {t("cells", { x: num(cells.x), y: num(cells.y) })}
        </strong>
        <span>
          {num(grid.width)} × {formatMm(grid.depth)}
        </span>
      </div>
      <div className="flex justify-between gap-1">
        <span>{t("ready")}</span>
        <span>
          {num(base.width)} × {formatMm(base.depth)}
        </span>
      </div>
      {leftover.x <= 0 && leftover.y <= 0 && (
        <span className="text-muted-foreground">{t("fullGrid")}</span>
      )}
      {(capped.x || capped.y) && (
        <p className="text-warning">{t("capped", { max: String(MAX_PLATE_CELLS) })}</p>
      )}
    </div>
  )
}

function PrintedMargins({
  plan,
  params,
  update,
  showMargins,
  onShowMargins,
}: Pick<Props, "params" | "update" | "showMargins" | "onShowMargins"> & { plan: PlateSizingSummary }) {
  const t = useTranslations("gridfinity.ui.plateSize")
  const titleId = useId()
  const { leftover } = plan
  const x = leftover.x > 0 || params.alignX !== defaults.alignX
  const y = leftover.y > 0 || params.alignY !== defaults.alignY
  if (!x && !y) return null
  const margins = leftover.x > 0 || leftover.y > 0
  return (
    <section
      data-slot="plate-margins"
      data-search-terms={t("marginsSearch")}
      aria-labelledby={titleId}
      data-parameter-subgroup=""
      className="flex flex-col gap-3 p-3"
    >
      <div className="flex min-h-6 items-center justify-between gap-2">
        <h3 id={titleId} className="text-control font-medium">
          {t("margins")}
        </h3>
        {margins && onShowMargins && (
          <Button
            variant="outline"
            size="xs"
            className="aria-pressed:border-primary/25 aria-pressed:bg-selection aria-pressed:text-selection-foreground"
            aria-label={t("highlight")}
            aria-pressed={showMargins}
            title={showMargins ? t("hideHatching") : t("highlight")}
            onClick={() => onShowMargins(!showMargins)}
          >
            <HugeiconsIcon icon={showMargins ? ViewIcon : ViewOffIcon} className="size-3.5" />
            3D
          </Button>
        )}
      </div>
      {x && <Alignment drawer horizontal params={params} update={update} />}
      {y && <Alignment drawer horizontal={false} params={params} update={update} />}
    </section>
  )
}

export function PlateSizingFields({ params, update, overBudget, showMargins, onShowMargins }: Props) {
  const plan = plateSizingSummary(params)
  const tm = useMessageText()
  const t = useTranslations("gridfinity.ui.plateSize")
  const f = useTranslations("gridfinity.fields.baseplate")
  const { interior, fill, cells, clearance, base } = plan
  const protect = !!(params.offCells.length || params.cutsX.length || params.cutsY.length)
  const manual = !interior || fill === "manual"
  const count = (x: boolean) => {
    const value = x ? cells.x : cells.y
    const key = x ? "cellsX" : "cellsY"
    return (
      <NumberField
        label={tm({ key: PLATE_SIZE_LABELS[plan.sizing][key] })}
        field={"baseplate." + key}
        unit="u"
        hint={formatMm(gridSize(value))}
        value={value}
        commitOnBlur={protect}
        min={1}
        max={MAX_PLATE_CELLS}
        defaultValue={defaults[key]}
        onChange={(v) => update((p) => setDrawerCells(p, x ? { x: v } : { y: v }), key)}
      />
    )
  }
  return (
    <>
      <Segmented
        label={t("sizing")}
        field="baseplate.sizing"
        value={plan.sizing}
        defaultValue={DEFAULT_PLATE_SIZING.sizing}
        options={[
          { value: "grid", label: t("byGrid") },
          { value: "drawer", label: t("byDrawer") },
        ]}
        onChange={(v) => update(v === "grid" ? exitDrawerSizing : enterDrawerSizing)}
      />
      {interior && (
        <>
          <NumberField
            label={tm({ key: PLATE_SIZE_LABELS.drawer.fitWidth })}
            field="baseplate.fitWidth"
            value={interior.width}
            min={PITCH}
            max={1000}
            step={0.5}
            unit="mm"
            commitOnBlur={protect}
            onChange={(width) => update((p) => setDrawerInterior(p, { width }), "fitWidth")}
          />
          <NumberField
            label={tm({ key: PLATE_SIZE_LABELS.drawer.fitDepth })}
            field="baseplate.fitDepth"
            value={interior.depth}
            min={PITCH}
            max={1000}
            step={0.5}
            unit="mm"
            commitOnBlur={protect}
            onChange={(depth) => update((p) => setDrawerInterior(p, { depth }), "fitDepth")}
          />
          <NumberField
            label={f("drawerClearance")}
            field="baseplate.drawerClearance"
            value={clearance}
            defaultValue={DEFAULT_PLATE_SIZING.drawerClearance}
            min={0}
            max={5}
            step={0.1}
            unit="mm"
            commitOnBlur={protect}
            onChange={(v) => update((p) => setDrawerClearance(p, v), "drawerClearance")}
          />
          <Segmented
            label={f("drawerFill")}
            caption={t("fillCaption")}
            field="baseplate.drawerFill"
            value={fill}
            defaultValue={DEFAULT_PLATE_SIZING.drawerFill}
            options={[
              { value: "auto", label: t("auto") },
              { value: "manual", label: t("manual") },
            ]}
            onChange={(v) => update((p) => setDrawerFill(p, v))}
          />
        </>
      )}
      {manual ? (
        <>
          {count(true)}
          {count(false)}
        </>
      ) : (
        <>
          <FieldAnchor field="baseplate.cellsX" className="empty:hidden" />
          <FieldAnchor field="baseplate.cellsY" className="empty:hidden" />
        </>
      )}
      {!interior ? (
        <>
          <p className="text-xs text-muted-foreground tabular-nums">
            {num(base.width)} × {num(base.depth)} × {formatMm(baseplateHeight(params))}
          </p>
          <GridMargins params={params} update={update} />
        </>
      ) : (
        !overBudget &&
        plan.fits &&
        clearance >= 0 && (
          <>
            <DrawerSummary plan={plan} />
            <PrintedMargins
              plan={plan}
              params={params}
              update={update}
              showMargins={showMargins}
              onShowMargins={onShowMargins}
            />
          </>
        )
      )}
    </>
  )
}
