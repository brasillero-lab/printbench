import { useTranslations } from "next-intl"
import { formatCount, formatNumber, formatMm } from "@/shared/format"
import { useMessage } from "@/shared/ui/useMessage"
import { ModifiedMark } from "@/shared/ui/FieldReset"
import { MeasureField } from "@/shared/ui/MeasureField"
import { ParameterGroup } from "@/shared/ui/ParameterGroup"
import type { History } from "@/shared/ui/useHistory"
import {
  clearanceError,
  UNITS,
  hasPlugs,
  CLEARANCE,
  DEFAULT_TURN,
  MAX_SIDE,
  HEIGHT,
  DEFAULT_GRID,
  TYPES,
  type Plug,
} from "../core/grid"
import { binOuterSize } from "../../core/spec"
import { requestSize, sizeError, type Axis, type Draft } from "../core/draft"

export function PlugIcon({ type, large }: { type: Plug; large?: boolean }) {
  const br = type === "br10" || type === "br20"
  const r = type === "br20" ? 3.7 : 3
  return (
    <svg
      viewBox={large && type === "none" ? "0 5 32 12" : "0 0 32 22"}
      aria-hidden="true"
      className={
        !large
          ? "size-6 fill-current"
          : type === "none"
            ? "size-8 h-3 fill-current"
            : "size-8 fill-current"
      }
    >
      {type === "none" ? (
        <rect x="5" y="10" width="22" height="2" rx="1" />
      ) : br || type === "eu" ? (
        <>
          <circle cx="5" cy="9" r={r} />
          <circle cx="27" cy="9" r={r} />
          {br && <circle cx="16" cy="13" r={r} />}
        </>
      ) : (
        <>
          <rect x="7" y="2" width="3" height={type === "us" ? 15 : 12} rx="1" />
          <rect x="22" y="2" width="3" height="12" rx="1" />
          {type === "b" && <circle cx="16" cy="18" r="3.5" />}
        </>
      )}
    </svg>
  )
}

function SizeField({ axis, history }: { axis: Axis; history: History<Draft> }) {
  const t = useTranslations("chargers.controls")
  const msg = useMessage()
  const grid = history.value
  const issue = sizeError(grid, axis)
  const error = issue && msg(issue)
  return (
    <MeasureField
      id={`charger-${axis}`}
      label={t(axis)}
      unit="u"
      min={1}
      max={MAX_SIDE}
      value={grid.invalid?.[axis] ?? grid[axis]}
      defaultValue={DEFAULT_GRID[axis]}
      commitOnBlur
      error={error}
      hint={error ?? formatMm(binOuterSize(grid[axis]))}
      onChange={(next) =>
        // Crossing a smaller size must not erase cells that fit at release.
        history.set((_, base) => requestSize(base, axis, next), axis)
      }
    />
  )
}

export function Controls({ history }: { history: History<Draft> }) {
  const t = useTranslations("chargers")
  const msg = useMessage()
  const { value: grid, set } = history
  const issue = clearanceError(grid)
  const error = issue && msg(issue)
  const active = hasPlugs(grid)
  return (
    <>
      <ParameterGroup
        title={t("controls.grid")}
        badge={
          <span className="text-xs text-muted-foreground">
            {formatNumber(UNITS)} U · {formatNumber(HEIGHT)} mm
          </span>
        }
      >
        {(["columns", "rows"] as const).map((key) => (
          <SizeField key={key} axis={key} history={history} />
        ))}
      </ParameterGroup>
      <ParameterGroup title={t("controls.pins")} icon="size">
        <MeasureField
          id="charger-clearance"
          label={t("controls.clearance")}
          min={CLEARANCE.min}
          max={CLEARANCE.max}
          step={CLEARANCE.step}
          defaultValue={CLEARANCE.initial}
          value={grid.clearance}
          unit="mm"
          disabled={!active}
          hint={
            active ? t("controls.clearanceAll") : t("controls.clearancePick")
          }
          error={error}
          onChange={(clearance) =>
            set((g) => ({ ...g, clearance }), "clearance")
          }
        />
        {error && <p className="text-xs text-destructive">{error}</p>}
        <p className="text-xs text-muted-foreground">
          {t("controls.storageNote")}
        </p>
      </ParameterGroup>
      <ParameterGroup
        title={t("controls.plugs")}
        icon="connect"
        badge={
          <span className="flex items-center gap-2 text-xs text-muted-foreground">
            {grid.cells.some(
              (c) => c.type !== "br10" || c.turn !== DEFAULT_TURN
            ) && <ModifiedMark />}
            {t("controls.cellCount", { count: grid.cells.length, formatted: formatCount(grid.cells.length) })}
          </span>
        }
      >
        <ul className="flex flex-col gap-1.5">
          {TYPES.map((type) => {
            const count = grid.cells.filter((c) => c.type === type).length
            return (
              count > 0 && (
                <li className="flex items-center gap-2 text-control" key={type}>
                  <PlugIcon type={type} />
                  {t(`plugs.${type}.label`)}
                  <span className="ml-auto text-muted-foreground tabular-nums">
                    {formatCount(count)}
                  </span>
                </li>
              )
            )
          })}
        </ul>
      </ParameterGroup>
    </>
  )
}
