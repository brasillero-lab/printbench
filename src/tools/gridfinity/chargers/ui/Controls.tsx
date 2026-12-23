import { formatCount, formatNumber, formatMm } from "@/shared/format"
import { ModifiedMark } from "@/shared/ui/FieldReset"
import { CellMaskGrid } from "@/shared/ui/CellMaskGrid"
import { MeasureField } from "@/shared/ui/MeasureField"
import { Segments } from "@/shared/ui/ChoiceField"
import { ParameterGroup } from "@/shared/ui/ParameterGroup"
import type { History } from "@/shared/ui/useHistory"
import {
  activeMask,
  address,
  clearanceError,
  diagnose,
  GROOVE_DEPTH,
  maskError,
  setOffCells,
  UNITS,
  hasPlugs,
  CLEARANCE,
  DEFAULT_TURN,
  MAX_SIDE,
  HEIGHT,
  PLUGS,
  DEFAULT_GRID,
  TYPES,
  type Plug,
} from "../core/grid"
import { BIN_GAP, binOuterSize } from "../../core/spec"
import { SwitchField } from "../../ui/controls"
import { FOOT_OPTIONS, RecessNote } from "../../ui/RecessNote"
import { RECESS_STEP_MAX_LAYER } from "../../core/conventions"
import { opensIntoRecess } from "../core/plugs"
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
  const grid = history.value
  const error = sizeError(grid, axis)
  return (
    <MeasureField
      id={`charger-${axis}`}
      label={axis === "columns" ? "Colunas (X)" : "Linhas (Y)"}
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
  const { value: grid, set } = history
  const error = clearanceError(grid)
  const active = hasPlugs(grid)
  const cells = grid.cells.filter((c) => !c.off)
  return (
    <>
      <ParameterGroup
        title="Grade"
        badge={
          <span className="text-xs text-muted-foreground">
            {formatNumber(UNITS)} U · {formatNumber(HEIGHT)} mm
          </span>
        }
      >
        {(["columns", "rows"] as const).map((key) => (
          <SizeField key={key} axis={key} history={history} />
        ))}
        <CellMaskGrid
          columns={grid.columns}
          rows={grid.rows}
          mask={activeMask(grid)}
          ariaLabel="Células do porta-carregadores (frente embaixo)"
          cellName={(x, y) =>
            address(grid, (grid.rows - 1 - y) * grid.columns + x)
          }
          detached={diagnose(grid).detached}
          invalid={!!maskError(grid)}
          onChange={(offCells) => set((g) => setOffCells(g, offCells))}
        />
        <SwitchField
          label="Canal entre células"
          checked={grid.grooves}
          defaultValue={DEFAULT_GRID.grooves}
          describedBy="charger-grooves-hint"
          onChange={(grooves) => set((g) => ({ ...g, grooves }))}
        />
        <p
          id="charger-grooves-hint"
          className="text-xs text-muted-foreground"
        >
          Separa o topo das células com um canal de {formatNumber(BIN_GAP)} mm
          de largura e {formatNumber(GROOVE_DEPTH)} mm de profundidade.
        </p>
        <Segments
          label="Tipo de pé"
          options={FOOT_OPTIONS}
          value={grid.footStyle}
          defaultValue={DEFAULT_GRID.footStyle}
          onChange={(footStyle) => set((g) => ({ ...g, footStyle }), "footStyle")}
        />
        {grid.footStyle === "recessed" && (
          <>
            <RecessNote footDivision={1} />
            {cells.some(
              (c) => c.type !== "none" && opensIntoRecess(c.type)
            ) && (
              <p className="text-xs text-muted-foreground">
                Os furos dos plugues do Brasil e da Europa atravessam até o
                rebaixo. O pino não encosta na mesa nem na base. Em volta deles,
                o teto fecha em degraus que imprimem sem suporte. Use camadas de
                até {formatNumber(RECESS_STEP_MAX_LAYER)} mm e deixe desligada a
                ponte para furos rebaixados do fatiador.
              </p>
            )}
          </>
        )}
      </ParameterGroup>
      <ParameterGroup title="Ajuste dos pinos">
        <MeasureField
          id="charger-clearance"
          label="Folga por lado"
          min={CLEARANCE.min}
          max={CLEARANCE.max}
          step={CLEARANCE.step}
          defaultValue={CLEARANCE.initial}
          value={grid.clearance}
          unit="mm"
          disabled={!active}
          hint={
            active ? "Em todos os encaixes" : "Escolha um encaixe para ajustar"
          }
          error={error}
          onChange={(clearance) =>
            set((g) => ({ ...g, clearance }), "clearance")
          }
        />
        {error && <p className="text-xs text-destructive">{error}</p>}
        <p className="text-xs text-muted-foreground">
          Somente para guardar fontes desconectadas. Teste o encaixe em uma
          célula antes de imprimir a grade.
        </p>
      </ParameterGroup>
      <ParameterGroup
        title="Encaixes na grade"
        badge={
          <span className="flex items-center gap-2 text-xs text-muted-foreground">
            {cells.some(
              (c) => c.type !== "br10" || c.turn !== DEFAULT_TURN
            ) && <ModifiedMark />}
            {formatCount(cells.length)}{" "}
            {cells.length === 1 ? "célula" : "células"}
          </span>
        }
      >
        <ul className="flex flex-col gap-1.5">
          {TYPES.map((type) => {
            const count = cells.filter((c) => c.type === type).length
            return (
              count > 0 && (
                <li className="flex items-center gap-2 text-control" key={type}>
                  <PlugIcon type={type} />
                  {PLUGS[type].label}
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
