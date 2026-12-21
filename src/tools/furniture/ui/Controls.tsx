import { formatMm, formatNumber } from "@/shared/format"
import { ScrewDialog } from "./ScrewDialog"
import { MeasureField } from "@/shared/ui/MeasureField"
import { ParameterGroup } from "@/shared/ui/ParameterGroup"
import type { History } from "@/shared/ui/useHistory"
import {
  defaults,
  drillInfo,
  insertWallNote,
  ranges,
  type Pull,
  type Issues,
  type Measure,
} from "../core/params"
import { screws, boreKey } from "../core/fasteners"

export function Controls({
  history,
  issues,
}: {
  history: History<Pull>
  issues: Issues
}) {
  const { value: p, set } = history
  const { thread, insert, boreDepth } = drillInfo(p)
  const wallNote = insertWallNote(p)
  const field = (key: Measure, label: string, hint?: string) => {
    const [min, max, step] = ranges[key]
    return (
      <MeasureField
        key={key}
        id={key}
        label={label}
        hint={hint}
        min={min}
        max={max}
        step={step}
        unit={key === "angle" ? "°" : "mm"}
        disabled={key === "fillet" && p.chamfer === 0}
        value={p[key]}
        defaultValue={defaults[key]}
        error={issues[key]}
        onChange={(value) => set((prev) => ({ ...prev, [key]: value }), key)}
      />
    )
  }
  return (
    <>
      <ParameterGroup title="Medidas">
        {field("spacing", "Distância entre furos", "De centro a centro")}
        {field("height", "Altura", "Vista de frente")}
        {field("depth", "Profundidade", "Da gaveta até a face externa")}
        {field("thickness", "Espessura", "Nos braços e nas pontas da barra")}
      </ParameterGroup>
      <ParameterGroup title="Perfil da alça">
        {field(
          "taper",
          "Afinamento central",
          "Quanto retirar do lado de dentro"
        )}
        {field(
          "angle",
          "Inclinação dos braços",
          "Zero deixa os braços perpendiculares à gaveta"
        )}
        {field("radius", "Raio interno dos cantos")}
      </ParameterGroup>
      <ParameterGroup title="Bordas">
        {field(
          "chamfer",
          "Chanfro a 45°",
          "Por dentro e por fora, em cima e embaixo"
        )}
        {field(
          "fillet",
          "Raio do filete",
          p.chamfer === 0
            ? "Ative o chanfro para usar o filete"
            : "Na transição do chanfro para as laterais"
        )}
      </ParameterGroup>
      <ParameterGroup title="Fixação">
        <ScrewDialog
          p={p}
          errors={[issues.boreDepth, issues[boreKey(p)]].filter(
            (m): m is string => !!m
          )}
          apply={(next) => set(() => next)}
        />
        <p className="text-xs text-muted-foreground">
          {!thread && "Furo personalizado. "}
          {insert && boreDepth >= insert.length
            ? `Inserto de Ø ${formatNumber(insert.diameter)} × ${formatMm(insert.length)}. ${formatMm(boreDepth - insert.length, 4)} livres no fundo.`
            : insert
              ? "Confira a profundidade do alojamento."
              : screws[p.directThread].auto
                ? "Confira o pré-furo com o fabricante do parafuso."
                : "Abra a rosca no pré-furo com um macho."}
        </p>
        {wallNote && (
          <p role="note" className="text-xs text-warning">
            {wallNote}
          </p>
        )}
      </ParameterGroup>
    </>
  )
}
