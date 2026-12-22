import { NumberField } from "./NumberField"
import { useMessageText } from "./messageText"
import { FieldAnchor } from "./Diagnostics"
import { num } from "./controls"
import { Button } from "@/components/ui/button"
import { DEFAULT_BIN, binEnvelope, cavityContext, wallModeOf, type BinParams } from "@/tools/gridfinity/core/bin"
import { WALL_SIDE_LABELS, WALL_SIDES, type WallSide } from "@/tools/gridfinity/core/cutouts"
import { canFileSorter, fileSorterIssue, withAllTall, withFileSorter } from "@/tools/gridfinity/core/fileSorter"
import { walls, withIds } from "@/tools/gridfinity/core/layout"
import { MAX_TALL_TILT, tallIds, tallOf, type TallOptions } from "@/tools/gridfinity/core/tall"
import { HEIGHT_UNIT } from "@/tools/gridfinity/core/spec"

type Change = (f: (p: BinParams) => BinParams, mergeKey?: string) => void

export function TallFields({ params, onChange }: { params: BinParams; onChange: Change }) {
  const tm = useMessageText()
  const o = tallOf(params)
  const od = tallOf(DEFAULT_BIN)
  const layoutWalls = walls(withIds(params.layout), cavityContext(params))
  const tall = tallIds(layoutWalls, params.wallModes)
  const raised = WALL_SIDES.filter((s) => o.sides[s])
  const setTall = (patch: Partial<TallOptions>) => onChange((p) => ({ ...p, tall: { ...tallOf(p), ...patch } }), `tall.${Object.keys(patch).join()}`)
  const toggleSide = (side: WallSide) => onChange((p) => ({ ...p, tall: { ...tallOf(p), sides: { ...tallOf(p).sides, [side]: !tallOf(p).sides[side] } } }))
  const fixed = layoutWalls.filter((w) => wallModeOf(params, w.id) === "fixed")

  if (params.solid || params.vaseMode) return null
  if (!tall.length && !raised.length) {
    if (!canFileSorter(params)) return null
    const issue = fileSorterIssue(params)
    return (
      <div className="flex flex-col gap-1">
        <Button
          size="sm"
          variant="outline"
          disabled={issue !== null}
          title="Divide em Y, uma fenda por célula; divisórias altas de 3 mm e frente e trás altas"
          onClick={() => onChange(withFileSorter)}
        >
          Organizador de pastas
        </Button>
        {issue && <p className="text-xs text-muted-foreground">Organizador de pastas indisponível: {tm(issue)}</p>}
      </div>
    )
  }
  const rim = binEnvelope(params).z
  return (
    <div className="flex flex-col gap-1.5 rounded border p-1.5">
      <span className="text-xs font-medium">Divisórias altas</span>
      <FieldAnchor field="bin.tall" className="gap-1 empty:hidden" />
      <NumberField
        label="Altura"
        unit="mm"
        hint={`${num(o.top / HEIGHT_UNIT)} u`}
        value={o.top}
        defaultValue={od.top}
        min={Math.ceil(rim)}
        max={250}
        step={1}
        onChange={(top) => setTall({ top })}
      />
      <div className="flex flex-wrap items-center gap-1 text-xs" aria-label="Paredes externas altas">
        <span className="text-muted-foreground">Paredes altas:</span>
        {WALL_SIDES.map((side) => (
          <button
            key={side}
            type="button"
            aria-pressed={o.sides[side]}
            className={
              "rounded border px-1.5 text-xs leading-5 outline-none focus-visible:ring-2 focus-visible:ring-ring/50 " +
              (o.sides[side] ? "border-primary bg-primary/15" : "text-muted-foreground hover:bg-muted")
            }
            onClick={() => toggleSide(side)}
          >
            {tm({ key: WALL_SIDE_LABELS[side] })}
          </button>
        ))}
      </div>
      <NumberField label="Inclinação" unit="°" value={o.tilt} defaultValue={od.tilt} min={-MAX_TALL_TILT} max={MAX_TALL_TILT} step={1} onChange={(tilt) => setTall({ tilt })} />
      <NumberField label="Recuo do topo" unit="mm" value={o.topInset} defaultValue={od.topInset} min={0} max={60} step={1} onChange={(topInset) => setTall({ topInset })} />
      <NumberField label="Ângulo do topo" unit="°" value={o.topAngle} defaultValue={od.topAngle} min={5} max={85} step={1} onChange={(topAngle) => setTall({ topAngle })} />
      <NumberField label="Raio do topo" unit="mm" value={o.topRadius} defaultValue={od.topRadius} min={0} max={20} step={0.5} onChange={(topRadius) => setTall({ topRadius })} />
      {fixed.length > 0 && (
        <Button size="xs" variant="outline" onClick={() => onChange(withAllTall)}>
          Tornar todas altas
        </Button>
      )}
      <p className="text-xs text-muted-foreground">
        Placas da espessura das divisórias, presas à divisória dentro do copo e inclinadas a partir da borda (positivo:
        o topo vai para trás ou para a direita). Nada empilha sobre a caixa. Solta numa gaveta, uma caixa alta e
        estreita pode tombar carregada: use a base.
      </p>
    </div>
  )
}
