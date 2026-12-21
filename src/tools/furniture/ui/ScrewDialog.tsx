import { useState } from "react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogTrigger,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog"
import { Switch } from "@/components/ui/switch"
import { formatMm, formatNumber } from "@/shared/format"
import { ChoiceField } from "@/shared/ui/ChoiceField"
import { MeasureField } from "@/shared/ui/MeasureField"
import { FieldResetContext } from "@/shared/ui/FieldReset"
import { ActionTooltip } from "@/shared/ui/Workbench"
import {
  applyMount,
  assembly,
  boreKey,
  lengthKey,
  lengthRange,
  lengthText,
  screwName,
  screws,
  selectThread,
  series,
  threadOf,
  type Thread,
} from "../core/fasteners"
import {
  suggestedLength,
  drillInfo,
  insertWallNote,
  ranges,
  validate,
  type Pull,
} from "../core/params"
import { ScrewProfile, ScrewThumbnail } from "./ScrewProfile"

export function ScrewDialog({
  p,
  errors,
  apply,
}: {
  p: Pull
  errors: string[]
  apply: (next: Pull) => void
}) {
  const [open, setOpen] = useState(false)
  const errorIds =
    errors.map((_, i) => `screw-error-${i}`).join(" ") || undefined
  const spec = screws[threadOf(p)]
  const { boreDepth } = assembly(p)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <div
        className="grid gap-2"
        aria-invalid={errors.length > 0 || undefined}
        aria-describedby={errorIds}
      >
        <div className="flex items-baseline justify-between gap-2">
          <p className="text-sm font-semibold tabular-nums">{screwName(p)}</p>
          <p className="text-xs text-muted-foreground">
            {p.mounting === "insert"
              ? "Inserto metálico"
              : spec.auto
                ? "Autoatarraxante"
                : "Direto no plástico"}
          </p>
        </div>
        <ScrewThumbnail
          thread={threadOf(p)}
          length={p[lengthKey(p)]}
          panel={p.panel}
          mounting={p.mounting}
        />
        <dl className="flex justify-between text-xs tabular-nums">
          <div>
            <dt className="text-muted-foreground">Substrato</dt>
            <dd className="font-medium">
              {p.panel ? formatMm(p.panel) : "Sem substrato"}
            </dd>
          </div>
          <div className="text-right">
            <dt className="text-muted-foreground">
              {p.mounting === "insert" ? "Alojamento" : "Pré-furo"}
            </dt>
            <dd className="font-medium">
              Ø {formatNumber(p[boreKey(p)], 3)} × {formatMm(boreDepth, 4)}
            </dd>
          </div>
        </dl>
        {errors.map((message, i) => (
          <p
            key={message}
            id={`screw-error-${i}`}
            role="alert"
            className="sr-only"
          >
            {message}
          </p>
        ))}
        <ActionTooltip
          label="Configurar parafuso"
          description="Editar a fixação, o parafuso e o substrato"
          className="w-full"
        >
          <DialogTrigger asChild>
            <Button
              variant="outline"
              className="w-full"
              aria-invalid={errors.length > 0 || undefined}
              aria-describedby={errorIds}
            >
              Configurar parafuso
            </Button>
          </DialogTrigger>
        </ActionTooltip>
      </div>
      {open && (
        <DialogContent
          overlayClassName="bg-black/60 supports-backdrop-filter:backdrop-blur-none motion-reduce:animate-none"
          className="flex max-h-[94dvh] flex-col gap-0 overflow-hidden p-0 motion-reduce:animate-none sm:max-w-[46rem]"
        >
          <Editor
            initial={p}
            apply={(next) => {
              if (next !== p) apply(next)
              setOpen(false)
            }}
          />
        </DialogContent>
      )}
    </Dialog>
  )
}

function Editor({
  initial,
  apply,
}: {
  initial: Pull
  apply: (p: Pull) => void
}) {
  const [p, set] = useState(initial)
  const [show, setShow] = useState(true)
  const [remembered, remember] = useState<Record<string, Pull>>({})
  const direct = p.mounting === "direct"
  const t = threadOf(p),
    spec = screws[t],
    imperial = !!spec.tpi
  const sizes = series(spec.auto, imperial)
  const len = lengthKey(p),
    bore = boreKey(p)
  const preset = selectThread(p, t)
  const { entry, gap, insert, boreDepth } = assembly(p)
  const { recommended } = drillInfo(p)
  const issues = validate(p)
  const range = lengthRange(imperial)
  const unit = imperial ? 1 / 16 : 1
  const minLen = range.min * unit,
    maxLen = range.max * unit
  const length = imperial ? +(p[len] / 25.4).toFixed(6) : p[len]
  const lengthError =
    length < minLen ||
    length > maxLen ||
    (imperial && !Number.isInteger(length * 16))
      ? imperial
        ? "Use de 1/8″ a 2″ em passos de 1/16″."
        : "Use de 2 a 50 mm."
      : undefined
  const panelError =
    p.panel < 0 || p.panel > 40
      ? "Use de 0 a 40 mm. Zero remove o substrato."
      : undefined
  const sizeError = issues.boreDepth || issues[bore] || issues.height
  const geometryError =
    issues[bore] &&
    recommended &&
    p.thickness < recommended &&
    !Object.keys(validate({ ...p, thickness: recommended })).length
      ? `Aumente a espessura dos braços para ${formatMm(recommended)} ou escolha um inserto menor.`
      : sizeError
  const error = lengthError || panelError || geometryError
  const wallNote = error ? undefined : insertWallNote(p)
  const oversized = p[bore] >= (insert?.diameter ?? spec.diameter)
  const suggestion =
    !lengthError && !panelError && (issues.boreDepth || issues[bore])
      ? suggestedLength(p)
      : undefined
  const validDrawing =
    !lengthError &&
    !panelError &&
    p[bore] >= ranges[bore][0] &&
    p[bore] <= ranges[bore][1]
  const guide = insert
    ? `Inserto de Ø ${formatNumber(insert.diameter)} × ${formatMm(insert.length)}. Confira as medidas do seu inserto.`
    : spec.auto
      ? "Pré-furo sugerido para plástico. Confira o diâmetro com o fabricante e teste em uma amostra."
      : "Pré-furo liso para abrir a rosca com um macho."
  function choose(thread: Thread) {
    if (thread !== t) set(selectThread(p, thread))
  }
  function switchSeries(auto: boolean, inch: boolean) {
    const group = (a: boolean, i: boolean) => [p.mounting, a, i].join("-")
    remember({ ...remembered, [group(spec.auto, imperial)]: p })
    const stored = remembered[group(auto, inch)]
    if (stored) {
      set({
        ...selectThread(p, threadOf(stored)),
        [len]: stored[len],
        [bore]: stored[bore],
      })
    } else {
      const next = selectThread(p, series(auto, inch)[sizes.indexOf(t)])
      if (inch !== imperial)
        next[len] = inch ? (direct ? 25.4 : 20.6375) : direct ? 25 : 20
      set(next)
    }
  }
  return (
    <FieldResetContext.Provider value={(fn) => fn()}>
      <DialogHeader className="px-5 pt-4 pr-10 pb-3">
        <DialogTitle className="text-base">Configurar parafuso</DialogTitle>
        <DialogDescription>
          O parafuso entra por dentro da gaveta. Os dois furos da alça usam as
          mesmas medidas.
        </DialogDescription>
      </DialogHeader>
      <div className="grid min-h-0 gap-4 overflow-y-auto overscroll-contain px-3 pb-4 sm:px-5">
        <div className="rounded-lg border bg-card px-2 py-2.5 sm:px-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-base font-semibold tabular-nums">
                {screwName(p)}
              </p>
              <p className="text-xs text-pretty text-muted-foreground">
                {imperial
                  ? `Ø ${formatMm(spec.diameter)} · ${spec.tpi} fios/pol · ${formatMm(p[len]).replace(" ", "\u00a0")}`
                  : `Passo de ${formatMm(spec.pitch)}`}
              </p>
            </div>
            <label className="flex cursor-pointer items-center gap-2 font-medium">
              <Switch
                checked={show}
                onCheckedChange={setShow}
                title="Mostrar o substrato e o furo em corte"
              />
              Montagem
            </label>
          </div>
          {validDrawing ? (
            <ScrewProfile p={p} show={show} onChange={set} onThread={choose} />
          ) : (
            <div className="grid aspect-[680/314] place-items-center text-destructive">
              {error}
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-1 border-t pt-2 text-xs">
            <span className="text-muted-foreground">
              {show && p.panel > 0
                ? "Arraste o parafuso ou o substrato"
                : "Arraste as cotas"}
            </span>
            {show && validDrawing && !error && !oversized && (
              <span className="font-medium text-success tabular-nums">
                {formatMm(entry, 4)} na alça · {formatMm(gap, 4)} de folga no
                fundo
              </span>
            )}
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 sm:gap-x-5">
          <ChoiceField
            label="Fixação"
            value={p.mounting}
            defaultValue="direct"
            options={[
              { value: "direct", label: "Direto no plástico" },
              {
                value: "insert",
                label: "Inserto metálico",
                title: "Usa parafuso de máquina",
              },
            ]}
            onChange={(mounting: Pull["mounting"]) => set({ ...p, mounting })}
          />
          {direct ? (
            <ChoiceField
              label="Tipo de parafuso"
              value={spec.auto ? "auto" : "machine"}
              defaultValue="machine"
              options={[
                { value: "machine", label: "Máquina" },
                { value: "auto", label: "Autoatarraxante" },
              ]}
              onChange={(v) => switchSeries(v === "auto", imperial)}
            />
          ) : (
            <div className="flex flex-col justify-center">
              <span className="text-control font-medium">
                Parafuso de máquina
              </span>
              <p className="text-xs text-muted-foreground">
                A rosca deve corresponder à do inserto metálico.
              </p>
            </div>
          )}
          <ChoiceField
            label="Sistema do parafuso"
            value={imperial ? "inch" : "mm"}
            defaultValue="mm"
            options={[
              { value: "mm", label: "Milímetros" },
              { value: "inch", label: "Polegadas" },
            ]}
            onChange={(v) => switchSeries(spec.auto, v === "inch")}
          />
          <ChoiceField<Thread>
            label={
              imperial
                ? spec.auto
                  ? "Bitola e fios por polegada"
                  : "Rosca unificada · UNC"
                : spec.auto
                  ? "Diâmetro em mm"
                  : "Rosca métrica"
            }
            value={t}
            defaultValue={sizes[2]}
            options={sizes.map((value) => ({
              value,
              label: value,
              title: `Ø ${formatMm(screws[value].diameter)} · passo de ${formatMm(screws[value].pitch)}`,
            }))}
            onChange={choose}
          />
        </div>
        <div className="grid gap-3 border-t pt-3 sm:grid-cols-2 sm:gap-x-5">
          <MeasureField
            id="screwLength"
            label="Comprimento sob a cabeça"
            min={minLen}
            max={maxLen}
            step={unit}
            unit={imperial ? "pol" : "mm"}
            value={length}
            defaultValue={imperial ? (direct ? 1 : 13 / 16) : direct ? 25 : 20}
            error={lengthError}
            onChange={(v) =>
              set({ ...p, [len]: imperial ? +(v * 25.4).toFixed(6) : v })
            }
          />
          <MeasureField
            id="panel"
            label="Espessura do substrato"
            hint="0 mm desativa o substrato"
            min={0}
            max={40}
            unit="mm"
            value={p.panel}
            defaultValue={15}
            error={panelError}
            onChange={(panel) => set({ ...p, panel })}
          />
          <MeasureField
            id="boreSize"
            label={direct ? "Diâmetro do pré-furo" : "Diâmetro do alojamento"}
            min={ranges[bore][0]}
            max={ranges[bore][1]}
            step={0.1}
            unit="mm"
            value={p[bore]}
            defaultValue={preset[bore]}
            error={issues[bore]}
            onChange={(v) => set({ ...p, [bore]: v })}
          />
          <div className="grid content-start gap-1">
            <div className="flex min-h-8 items-center justify-between gap-2 text-control font-medium">
              <label htmlFor="boreDepth">Profundidade do furo</label>
              <output
                id="boreDepth"
                htmlFor="screwLength panel"
                className="tabular-nums"
              >
                {lengthError || panelError || entry <= 0
                  ? "—"
                  : formatMm(boreDepth, 4)}
              </output>
            </div>
            <p className="text-xs text-muted-foreground">
              {insert
                ? "Automática. Reserva pelo menos 2 mm sob o inserto e 1 mm além da ponta."
                : "Automática. Deixa 2 mm além da ponta do parafuso."}
            </p>
          </div>
        </div>
        <p
          className={
            oversized || wallNote
              ? "text-xs text-warning"
              : "text-xs text-muted-foreground"
          }
        >
          {oversized
            ? "O furo pode ficar largo demais para a fixação escolhida. Confira as medidas antes de imprimir."
            : (wallNote ?? guide)}
        </p>
      </div>
      <DialogFooter className="flex-row flex-wrap items-center justify-end border-t bg-popover px-5 py-3">
        <div
          role="status"
          className="flex min-w-0 grow basis-full flex-wrap items-center gap-2 sm:basis-0"
        >
          <span
            className={error ? "text-destructive" : "text-muted-foreground"}
          >
            {error ??
              `2 furos de Ø ${formatNumber(p[bore], 3)} × ${formatMm(boreDepth, 4)}`}
          </span>
          {suggestion !== undefined && (
            <Button
              variant="outline"
              size="sm"
              title="Ajustar o comprimento ao substrato e ao furo"
              onClick={() => set({ ...p, [len]: suggestion })}
            >
              Usar {lengthText(suggestion, imperial)}
            </Button>
          )}
        </div>
        <ActionTooltip
          label="Cancelar"
          description="Descartar alterações"
          side="top"
        >
          <DialogClose asChild>
            <Button variant="outline">Cancelar</Button>
          </DialogClose>
        </ActionTooltip>
        <ActionTooltip
          label="Aplicar"
          description={error ?? "Atualizar a alça"}
          disabled={!!error}
          side="top"
        >
          <Button
            disabled={!!error}
            onClick={() => apply(applyMount(initial, p))}
          >
            Aplicar
          </Button>
        </ActionTooltip>
      </DialogFooter>
    </FieldResetContext.Provider>
  )
}
