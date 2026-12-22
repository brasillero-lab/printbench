import { useMemo, useState } from "react"

import { AdvancedGroup, AvailabilityNote, FieldAnchor, FieldNotes, useInactive } from "./Diagnostics"
import { anchorId, useDiagnostics } from "./diagnosticsContext"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { applyPatch, fieldKey } from "@/tools/gridfinity/core/project/diagnostics"
import { fieldLabel } from "@/tools/gridfinity/core/project/messages"
import { sameMessage, useMessageText } from "./messageText"
import { vaseActivation, type VaseActivation } from "@/tools/gridfinity/core/project/modes"
import { noteTexts } from "@/tools/gridfinity/core/project/rules"

import { Group, Segmented, SwitchField, TextField, num } from "./controls"
import type { DividerSelection } from "./DividerOverlay"
import { DividerPanel } from "./DividerPanel"
import { MagnetFields } from "./MagnetFields"
import { PocketPanel, TrayFields, type PocketSelection } from "./PocketPanel"
import { DEFAULT_MIN_WALL, RECESS_RIM } from "@/tools/gridfinity/core/conventions"
import { NumberField } from "./NumberField"
import { useTextFont } from "./useTextFont"
import { withFonts } from "@/shared/text/fonts"
import { SCOOP_OPTIONS, TAB_OPTIONS, WALL_SIDE_OPTIONS } from "./options"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { CutoutFields } from "./CutoutFields"
import { PatternFields } from "./PatternFields"
import { DEFAULT_WALL_CUTOUT, WALL_SIDES, WALL_SIDE_LABELS, type WallCutout, type WallSide } from "@/tools/gridfinity/core/cutouts"
import {
  DEFAULT_BIN,
  VASE_FIELD_LABELS,
  binBottomText,
  binTabText,
  binEnvelope,
  hasPockets,
  bodyHeight,
  MAGNET_STYLES,
  thumbscrewJoint,
  thumbscrewLengthRange,
  limitFloorToHeight,
  lipHeight,
  lipSummary,
  slidingLidPlanOf,
  snapCellsToFeet,
  recessDepth,
  recessSpan,
  vaseFloorTop,
  vaseSlit,
  vaseSlitWidth,
  withHeightMode,
  withHeightUnits,
  type BinParams,
  type HoleMode,
} from "@/tools/gridfinity/core/bin"
import { MAX_LIP_FILLET_RADIUS, type LipStyle } from "@/tools/gridfinity/core/lip"
import { LEAF } from "@/tools/gridfinity/core/layout"
import {
  FOOT_HEIGHT,
  LIP_PROFILE,
  binOuterSize,
} from "@/tools/gridfinity/core/spec"

const LIP_STYLE_OPTIONS: { value: LipStyle | "none"; label: string }[] = [
  { value: "normal", label: "Normal" },
  { value: "reduced", label: "Reduzido" },
  { value: "minimum", label: "Mínimo" },
  { value: "none", label: "Sem lip" },
]

const FLOOR_OPTIONS = [
  { value: "solid", label: "Maciço" },
  { value: "lite", label: "Leve (pés ocos)" },
  { value: "recessed", label: "Econômico" },
] as const

const HOLE_OPTIONS: { value: HoleMode; label: string }[] = [
  { value: "none", label: "Nenhum" },
  { value: "magnet", label: "Ímã" },
  { value: "screw", label: "Parafuso" },
  { value: "magnet+screw", label: "Ímã + paraf." },
]

function slidingLidLines(p: BinParams): string[] {
  const plan = slidingLidPlanOf(p)
  if (!plan) return []
  return [
    `A tampa entra pela frente e corre em ranhuras nas laterais e no fundo, de z = ${num(plan.zBottom)} a ${num(plan.zTop)} mm; ` +
      `apoia ${num(plan.bearing)} mm de cada lado e o teto da ranhura é um chanfro de 45° (imprime sem suporte). A parede externa não é afinada.`,
    p.lip
      ? `A frente da caixa (${num(plan.frontDepth)} mm, de lado a lado) sai acima da tampa e vai com ela, com o lip: fechada, ela encosta no corte (rente à caixa), o lip fica inteiro e uma caixa empilhada assenta como antes. Uma trava perto do fundo de cada ranhura (${num(p.slidingLidDetent)} de interferência) segura a tampa fechada, também com uma caixa em cima. Aberta, falta o lip da frente.`
      : `A frente da caixa (${num(plan.frontDepth)} mm, de lado a lado) sai acima da tampa e vai com ela.`,
    "Com a tampa fechada, a caixa empilhada fica presa pela tampa; um empurrão para a frente pode abrir a tampa (a trava segura só por encaixe).",
    "Divisórias, etiquetas e conchas param embaixo da tampa; as guias têm um rasgo onde passa uma divisória removível. Imprima a tampa deitada (a frente para cima). Fora da spec.",
  ]
}

function SolidDormant() {
  const ui = useDiagnostics()
  const tm = useMessageText()
  const keys = ["bin.dividers", "bin.wallCutouts", "bin.tabStyle", "bin.scoopStyle"].filter((k) => ui.analysis?.availability[k]?.state === "dormant")
  if (!keys.length) return null
  return (
    <div className="flex flex-col gap-1 text-xs text-muted-foreground" id={`${anchorId("bin.solid")}-estado`}>
      {keys.map((k) => {
        const av = ui.analysis!.availability[k]
        return <p key={k}>{av.state === "available" ? "" : tm(av.reason)}</p>
      })}
      {/* The button goes with solid mode: focus returns to the solid switch. */}
      <Button
        size="xs"
        variant="outline"
        className="self-start"
        onClick={() => {
          ui.leaveSolid?.()
          ui.requestFocus("bin.solid")
        }}
      >
        Desativar modo sólido
      </Button>
    </div>
  )
}

export function BinPanel({
  params,
  onChange,
  selection,
  onSelect,
  pocketSelection,
  onPocketSelect,
  overBudget = false,
  editing,
  onToggleEditing,
  onAddedFreePocket,
}: {
  params: BinParams
  onChange: (update: (p: BinParams) => BinParams, mergeKey?: string) => void
  selection: DividerSelection
  onSelect: (s: DividerSelection) => void
  pocketSelection: PocketSelection
  onPocketSelect: (s: PocketSelection) => void
  overBudget?: boolean
  editing?: boolean
  onToggleEditing?: () => void
  onAddedFreePocket?: () => void
}) {
  const ui = useDiagnostics()
  const tm = useMessageText()
  const d = DEFAULT_BIN
  // The confirmation recomputes its list when a field is edited inside it, and from the very parameters it applies to.
  const [confirming, setConfirming] = useState(false)
  const fonts = useTextFont(params)
  const activation: VaseActivation | null = useMemo(() => (confirming ? withFonts(fonts, () => vaseActivation(params)) : null), [confirming, params, fonts])
  const confirm = activation ? { activation } : null
  const vaseTextPending = !!withFonts(fonts, () => binBottomText(params).pending)
  const turnVase = (on: boolean) => {
    if (!on) {
      onChange((p) => ({ ...p, vaseMode: false }))
      return
    }
    const now = vaseActivation(params)
    if (now.changes.length || now.blockers.length || binBottomText(params).pending) setConfirming(true)
    else onChange((p) => applyPatch({ kind: "bin", params: p }, now.patch).params as BinParams)
  }
  const setConfirm = (v: null) => setConfirming(v !== null)
  const pointer = confirm?.activation.blockers.find((b) => b.field && !b.vaseOnly)?.field
  const inline = [...new Map((confirm?.activation.blockers ?? []).filter((b) => b.field && b.vaseOnly).map((b) => [String(b.field!.field), b.field!])).values()]
  const accept = (e: { preventDefault: () => void }) => {
    // A font that loaded since can add a blocker: then the dialog stays open and lists it.
    if (vaseActivation(params).blockers.length || binBottomText(params).pending) {
      e.preventDefault()
      return
    }
    setConfirming(false)
    onChange((p) => (p.vaseMode ? p : (applyPatch({ kind: "bin", params: p }, vaseActivation(p).patch).params as BinParams)))
  }
  const tabsInactive = useInactive("bin.tabStyle")
  const scoopsInactive = useInactive("bin.scoopStyle")
  const unavailable = ["bin.solid", "bin.floorStyle", "bin.slidingLid", "bin.thumbscrew", "bin.pocketFills", "bin.floorFillet"].filter(
    (k) => ui.analysis?.availability[k]?.state === "unavailable"
  )
  const [cutoutSide, setCutoutSide] = useState<WallSide>("front")
  // Selected during render, so the anchor focuses that side's tab.
  const wantedSide = ui.focus?.key === "bin.wallCutouts" && ui.focus.entity?.kind === "side" ? { n: ui.focus.n, side: ui.focus.entity.id } : null
  const [sideRequest, setSideRequest] = useState<number | null>(null)
  if (wantedSide && wantedSide.n !== sideRequest) {
    setSideRequest(wantedSide.n)
    setCutoutSide(wantedSide.side)
  }
  const solidDormant = ["bin.dividers", "bin.wallCutouts", "bin.tabStyle", "bin.scoopStyle"].some((k) => ui.analysis?.availability[k]?.state === "dormant")
  const cutout = params.wallCutouts?.[cutoutSide] ?? DEFAULT_WALL_CUTOUT
  const setCutout = (patch: Partial<WallCutout>) =>
    onChange(
      (p) => ({
        ...p,
        wallCutouts: {
          ...Object.fromEntries(WALL_SIDES.map((side) => [side, p.wallCutouts?.[side] ?? DEFAULT_WALL_CUTOUT])),
          [cutoutSide]: { ...(p.wallCutouts?.[cutoutSide] ?? DEFAULT_WALL_CUTOUT), ...patch },
        } as typeof p.wallCutouts,
      }),
      `wallCutouts.${cutoutSide}.${Object.keys(patch).join()}`
    )
  const k = params.footDivision ?? 1
  const snapCells = (v: number) => snapCellsToFeet(v, k)
  const set = (patch: Partial<BinParams>) =>
    onChange((p) => ({ ...p, ...patch }), Object.keys(patch).join())
  const nominal = bodyHeight(params)
  const envelope = binEnvelope(params)
  const { params: built } = limitFloorToHeight(params)
  const floorZ = built.vaseMode ? vaseFloorTop(built) : built.floorTop
  const usableHeight = !built.solid && Number.isFinite(nominal) && Number.isFinite(floorZ) ? Math.max(0, bodyHeight(built) - floorZ) : null
  if (overBudget) {
    return (
      <Group id="sec-bin-dimensoes" title="Dimensões">
        <NumberField label="Largura" unit="u" field="bin.cellsX" value={params.cellsX} defaultValue={d.cellsX} min={1 / k} max={10} step={1 / k} onChange={(v) => set({ cellsX: snapCells(v) })} />
        <NumberField label="Profundidade" unit="u" field="bin.cellsY" value={params.cellsY} defaultValue={d.cellsY} min={1 / k} max={10} step={1 / k} onChange={(v) => set({ cellsY: snapCells(v) })} />
        <FieldAnchor field="bin.layout" className="gap-1 empty:hidden">
          {ui.analysis?.diagnostics.some((d) => d.rule === "project.preflight" && d.instance === "layout") && (
            <Button size="xs" variant="outline" className="self-start" onClick={() => onChange((p) => ({ ...p, layout: LEAF }))}>
              Limpar divisórias
            </Button>
          )}
        </FieldAnchor>
        <FieldAnchor field="bin.pocketFills" className="gap-1 empty:hidden">
          {ui.analysis?.diagnostics.some((d) => d.rule === "project.preflight" && d.instance === "pockets") && (
            <Button size="xs" variant="outline" className="self-start" onClick={() => onChange((p) => ({ ...p, pocketFills: {}, pocketItems: [] }))}>
              Remover bolsões
            </Button>
          )}
        </FieldAnchor>
      </Group>
    )
  }
  const text = withFonts(fonts, () => binBottomText(built))
  const notes = (ui.analysis ? noteTexts(ui.analysis) : []).filter((n) => !text.notes.some((t) => sameMessage(t, n)))
  const hasText = params.textSizeLine || params.textFree.trim() !== ""
  const tabTextOverrides = Object.values(params.tabTextOverrides ?? {}).filter((v) => typeof v === "string")
  const tabTextOwn = tabTextOverrides.filter((v) => v.trim() !== "").length
  const tabTextNone = tabTextOverrides.length - tabTextOwn
  const tabTextHint = [tabTextOwn ? `${tabTextOwn} com texto próprio` : "", tabTextNone ? `${tabTextNone} sem texto` : ""].filter(Boolean).join(", ")
  const hasTabText = (params.tabText ?? "").trim() !== "" || Object.values(params.tabTextOverrides ?? {}).some((v) => typeof v === "string" && v.trim() !== "")
  const tabText = (() => {
    try {
      return withFonts(fonts, () => binTabText(built))
    } catch {
      return { labels: [], errors: [], notes: [], pending: false }
    }
  })()
  const autoSizes = tabText.labels.map((l) => l.size)
  const fixedStart = autoSizes.length ? Math.max(0.1, Math.floor(Math.min(...autoSizes) * 10) / 10) : 4
  const usesMagnet =
    params.holes === "magnet" || params.holes === "magnet+screw"
  const usesScrew = params.holes === "screw" || params.holes === "magnet+screw"
  const refined = usesMagnet && params.magnetStyle === "refined"
  const captive = usesMagnet && params.magnetStyle === "captive"
  const side = refined || captive
  const screwJoint = thumbscrewJoint(params)
  const screwRange = thumbscrewLengthRange(params)

  return (
    <>
      <Group id="sec-bin-dimensoes" title="Dimensões">
        <Segmented
          label="Subdivisão do pé"
          field="bin.footDivision"
          value={String(k)}
          defaultValue={String(d.footDivision ?? 1)}
          options={[
            { value: "1", label: "Pé inteiro" },
            { value: "2", label: "½" },
            { value: "3", label: "⅓" },
            { value: "4", label: "¼" },
          ]}
          onChange={(v) => {
            const next = Number(v)
            const fit = (c: number) => snapCellsToFeet(c, next)
            onChange((p) => ({ ...p, footDivision: next, cellsX: fit(p.cellsX), cellsY: fit(p.cellsY) }), "footDivision")
          }}
        />
        {k > 1 && (
          <p className="text-xs text-muted-foreground">
            Pés de 1/{k} de célula ({num(42 / k)} mm). Não é da spec; furos só nos 4 cantos
            {k === 3 ? ", só de parafuso (o ímã não cabe no pé de ⅓)" : ""}
            {k === 4 ? ", e nenhum furo cabe no pé de ¼" : ""}. Em caixas muito pequenas os furos podem se
            sobrepor e são recusados.
          </p>
        )}
        <NumberField
          label="Largura"
          unit="u"
          field="bin.cellsX"
          hint={`${num(binOuterSize(params.cellsX))} mm`}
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
          field="bin.cellsY"
          hint={`${num(binOuterSize(params.cellsY))} mm`}
          value={params.cellsY}
          defaultValue={d.cellsY}
          min={1 / k}
          max={10}
          step={1 / k}
          onChange={(v) => set({ cellsY: snapCells(v) })}
        />
        <Segmented
          label="Como medir a altura"
          field="bin.heightMode"
          value={params.heightMode}
          defaultValue={d.heightMode}
          options={[
            { value: "units", label: "Unidades" },
            { value: "external", label: "Externa mm" },
            { value: "internal", label: "Interna mm" },
          ]}
          onChange={(m) => onChange((p) => withHeightMode(p, m), "heightMode")}
        />
        {params.heightMode === "units" ? (
          <NumberField
            label="Altura"
            unit="u"
            hint={`${num(nominal)} mm`}
            field="bin.heightUnits"
            value={params.heightUnits}
            defaultValue={d.heightUnits}
            min={1}
            max={20}
            onChange={(v) => onChange((p) => withHeightUnits(p, v), "heightUnits")}
          />
        ) : (
          <>
            <NumberField
              label={params.heightMode === "external" ? "Altura externa" : "Altura interna"}
              unit="mm"
              field="bin.heightMm"
              value={params.heightMm}
              defaultValue={withHeightMode(d, params.heightMode).heightMm}
              min={params.heightMode === "external" ? 7 : 0}
              max={140}
              step={0.5}
              onChange={(v) => set({ heightMm: v })}
            />
            <p className="text-xs text-muted-foreground tabular-nums">
              {params.heightMode === "external"
                ? "Do fundo do pé ao topo do corpo, sem o lip."
                : "Do topo do piso ao topo do corpo, sem o lip."}{" "}
              Corpo: {num(nominal)} mm ({num(nominal / 7)} u)
              {params.lip ? `; total com lip: ${num(nominal + lipHeight(params))} mm` : ""}.
            </p>
            <SwitchField
              label="Arredondar para unidade (7 mm, para cima)"
              checked={params.heightSnap}
              defaultValue={d.heightSnap}
              onChange={(v) => set({ heightSnap: v })}
            />
          </>
        )}
        <p className="text-xs text-muted-foreground tabular-nums">
          {num(envelope.x)} × {num(envelope.y)} × {num(envelope.z)} mm
          {params.lip && (
            <>
              {" "}
              (corpo {num(nominal)} + lip {num(lipHeight(params))})
            </>
          )}
          {usableHeight !== null && (
            <span className="block">altura útil: {num(usableHeight)} mm</span>
          )}
        </p>
      </Group>

      <Group id="sec-bin-vaso" title="Modo vaso">
        <SwitchField label="Modo vaso (espiral)" field="bin.vaseMode" checked={params.vaseMode} defaultValue={d.vaseMode} onChange={turnVase} />
        <AlertDialog open={!!confirm} onOpenChange={(o) => !o && setConfirm(null)}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Ativar o modo vaso?</AlertDialogTitle>
              <AlertDialogDescription>
                {confirm?.activation.blockers.length
                  ? "O modo vaso não pode ser ativado ainda: corrija antes o que ele recusaria."
                  : confirm?.activation.changes.length
                    ? "Para usar o modo vaso, estas opções mudam (desfazer volta tudo de uma vez):"
                    : "O modo vaso confere o texto do fundo antes de ativar."}
              </AlertDialogDescription>
            </AlertDialogHeader>
            {!!confirm?.activation.changes.length && (
              <ul className="flex flex-col gap-1 text-sm" aria-label="Mudanças">
                {confirm.activation.changes.map((c) => (
                  <li key={tm(c.label)} className="tabular-nums">
                    <span className="font-medium">{tm(c.label)}:</span> {tm(c.from)} → {tm(c.to)}
                  </li>
                ))}
              </ul>
            )}
            {confirm?.activation.blockers.map((b) => (
              <p key={tm(b.message)} className="text-sm text-destructive">
                {tm(b.message)}
              </p>
            ))}
            {inline.map((f) => {
              const key = f.field as keyof BinParams
              return (
                <NumberField
                  key={String(key)}
                  label={VASE_FIELD_LABELS[key] ? tm({ key: VASE_FIELD_LABELS[key] }) : String(key)}
                  unit={key === "vaseBottomLayers" ? undefined : "mm"}
                  field={fieldKey(f)}
                  value={params[key] as number}
                  min={0}
                  max={key === "vaseDividerGap" ? 2 : 3}
                  step={key === "vaseBottomLayers" ? 1 : 0.01}
                  onChange={(v) => set({ [key]: v } as Partial<BinParams>)}
                />
              )
            })}
            {!confirm?.activation.blockers.length && vaseTextPending && (
              <p className="text-sm text-muted-foreground" role="status">
                Carregando a fonte do texto do fundo para conferir a gravação…
              </p>
            )}
            <p className="text-xs text-muted-foreground">Etiqueta, concha e filetes ficam inativos e guardam os valores.</p>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancelar</AlertDialogCancel>
              {confirm?.activation.blockers.length ? (
                pointer && (
                  <Button
                    onClick={() => {
                      setConfirm(null)
                      ui.requestFocus(fieldKey(pointer))
                    }}
                  >
                    Ir para {tm(fieldLabel(pointer)).toLowerCase()}
                  </Button>
                )
              ) : (
                <AlertDialogAction onClick={accept} disabled={vaseTextPending}>
                  Aplicar e ativar modo vaso
                </AlertDialogAction>
              )}
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
        {params.vaseMode && (
          <>
            {unavailable.length > 0 && (
              <p className="text-xs text-muted-foreground">
                Indisponível no modo vaso:{" "}
                {unavailable.map((k) => ({ "bin.solid": "sólido", "bin.floorStyle": "pisos leve e econômico", "bin.slidingLid": "tampa deslizante", "bin.thumbscrew": "thumbscrew", "bin.pocketFills": "bolsões", "bin.floorFillet": "fundo arredondado" })[k]).join(", ")}
                .
              </p>
            )}
            <Alert>
              <AlertTitle>No fatiador</AlertTitle>
              <AlertDescription className="text-xs">
                <p>
                  Ative o modo vaso/espiral para o corpo e use a mesma largura
                  de extrusão ({num(params.vaseExtrusionWidth)} mm), altura de
                  camada ({num(params.vaseLayerHeight)} mm) e camadas de fundo (
                  {params.vaseBottomLayers}) configuradas aqui.
                </p>
                {params.vaseSlit === "fine" ? (
                  <p>
                    Defina &ldquo;Slice gap closing radius&rdquo;
                    (Orca/Bambu/Anycubic: &ldquo;Raio de fechamento de
                    lacunas&rdquo;) como 0, senão a fenda de{" "}
                    {num(vaseSlitWidth(params), 3)} mm é fechada.
                  </p>
                ) : (
                  <p>
                    A fenda de {num(vaseSlitWidth(params), 3)} mm resiste ao
                    raio de fechamento de lacunas padrão (
                    {num(params.vaseSlicerGapClosing, 3)} mm); não o aumente.
                  </p>
                )}
                <p>
                  As divisórias se prendem numa ponta por camada, alternando: a
                  altura de camada do fatiador deve ser a mesma daqui.
                </p>
                <p>
                  Confira na pré-visualização do fatiador que cada camada tem um
                  único caminho. Os pés saem como peças separadas: imprima-os
                  normalmente e cole-os sob a caixa.
                </p>
              </AlertDescription>
            </Alert>
            <Segmented
              label="Fenda"
              field="bin.vaseSlit"
              value={params.vaseSlit}
              defaultValue={d.vaseSlit}
              options={[
                { value: "fine", label: "Fina (0,001)" },
                { value: "visible", label: "Visível" },
              ]}
              onChange={(v) => set({ vaseSlit: v })}
            />
            {params.vaseSlit === "visible" && (
              <p className="text-xs text-muted-foreground">
                A fenda vira uma abertura fina visível na parede{" "}
                {tm({ key: WALL_SIDE_LABELS[vaseSlit(params)?.side ?? "front"] })} (
                {num(vaseSlitWidth(params), 3)} mm), mas funciona com o fatiador
                nas configurações padrão.
              </p>
            )}
            <NumberField
              label="Largura de extrusão"
              unit="mm"
              field="bin.vaseExtrusionWidth"
              hint={`paredes ${num(2 * params.vaseExtrusionWidth)} mm`}
              value={params.vaseExtrusionWidth}
              defaultValue={d.vaseExtrusionWidth}
              min={0.3}
              max={1}
              step={0.01}
              onChange={(v) => set({ vaseExtrusionWidth: v })}
            />
            <NumberField
              label="Altura de camada"
              unit="mm"
              field="bin.vaseLayerHeight"
              value={params.vaseLayerHeight}
              defaultValue={d.vaseLayerHeight}
              min={0.08}
              max={0.6}
              step={0.01}
              onChange={(v) => set({ vaseLayerHeight: v })}
            />
            <NumberField
              label="Camadas de fundo"
              field="bin.vaseBottomLayers"
              value={params.vaseBottomLayers}
              defaultValue={d.vaseBottomLayers}
              min={1}
              max={10}
              onChange={(v) => set({ vaseBottomLayers: v })}
            />
            {params.lip && (
              <>
                <SwitchField label="Lip reforçado" field="bin.vasePinch" checked={params.vasePinch} defaultValue={d.vasePinch} onChange={(v) => set({ vasePinch: v })} />
                <p className="text-xs text-muted-foreground">
                  {params.vasePinch
                    ? `A face de fora segue o lip a ${num(2 * params.vaseExtrusionWidth)} mm: as duas linhas ficam coladas.`
                    : "O lip sai como duas peles de uma linha, com ar entre elas."}
                </p>
              </>
            )}
            <Segmented
              label="Pés"
              field="bin.vaseInserts"
              value={params.vaseInserts}
              defaultValue={d.vaseInserts}
              options={[
                { value: "all", label: "Todos" },
                { value: "corners", label: "Cantos" },
                { value: "edges", label: "Bordas" },
                { value: "auto", label: "Auto" },
              ]}
              onChange={(v) => set({ vaseInserts: v })}
            />
            {params.vaseInserts === "auto" && <p className="text-xs text-muted-foreground">Cantos e um pé sim, um não.</p>}
            <AdvancedGroup
              title="Fenda e folgas"
              // A request for a hidden alternative must not claim a target.
              fields={["bin.vaseDividerGap", ...(params.vaseSlit === "visible" ? ["bin.vaseVisibleSlitWidth", "bin.vaseSlicerGapClosing"] : ["bin.vaseSliceWidth"])]} compare={[params, d]}
            >
              <NumberField
                label="Folga das divisórias"
                unit="mm"
                hint="nas pontas, alternando a cada camada"
                field="bin.vaseDividerGap"
                value={params.vaseDividerGap}
                defaultValue={d.vaseDividerGap}
                min={0.05}
                max={2}
                step={0.01}
                onChange={(v) => set({ vaseDividerGap: v })}
              />
              {params.vaseSlit === "visible" ? (
                <>
                  <NumberField
                    label="Largura da fenda visível"
                    unit="mm"
                    field="bin.vaseVisibleSlitWidth"
                    value={params.vaseVisibleSlitWidth}
                    defaultValue={d.vaseVisibleSlitWidth}
                    min={0.05}
                    max={1}
                    step={0.01}
                    onChange={(v) => set({ vaseVisibleSlitWidth: v })}
                  />
                  <NumberField
                    label="Fechamento de lacunas do fatiador"
                    unit="mm"
                    field="bin.vaseSlicerGapClosing"
                    value={params.vaseSlicerGapClosing}
                    defaultValue={d.vaseSlicerGapClosing}
                    min={0}
                    max={0.5}
                    step={0.001}
                    onChange={(v) => set({ vaseSlicerGapClosing: v })}
                  />
                </>
              ) : (
                <NumberField
                  label="Largura da fenda fina"
                  unit="mm"
                  field="bin.vaseSliceWidth"
                  value={params.vaseSliceWidth}
                  defaultValue={d.vaseSliceWidth}
                  min={0.001}
                  max={0.1}
                  step={0.001}
                  onChange={(v) => set({ vaseSliceWidth: v })}
                />
              )}
            </AdvancedGroup>
          </>
        )}
      </Group>

      {params.vaseMode && (
        <>
          <Group id="sec-bin-paredes" title="Paredes e piso">
            {/* Imported or draft state: an option vase mode can't build stays reachable to turn off. */}
            {params.solid && <SwitchField label="Sólido (sem cavidade)" field="bin.solid" checked={params.solid} defaultValue={d.solid} onChange={(v) => set({ solid: v })} />}
            {params.floorStyle !== "solid" && (
              <Segmented
                label="Piso"
                field="bin.floorStyle"
                value={params.floorStyle}
                defaultValue={d.floorStyle}
                options={FLOOR_OPTIONS.filter((o) => o.value === "solid" || o.value === params.floorStyle)}
                onChange={(v) => set({ floorStyle: v })}
              />
            )}
            <AvailabilityNote field="bin.wallThickness" action={false} />
            <AvailabilityNote field="bin.floorTop" />
          </Group>
        </>
      )}
      {!params.vaseMode && (
        <>
          <Group id="sec-bin-paredes" title="Paredes e piso">
            <SwitchField
              label="Sólido (sem cavidade)"
              field="bin.solid"
              describedBy={solidDormant ? `${anchorId("bin.solid")}-estado` : undefined}
              checked={params.solid}
              defaultValue={d.solid}
              onChange={(v) => set({ solid: v })}
            />
            {!params.solid && (
              <>
                <NumberField
                  label="Espessura da parede"
                  unit="mm"
                  field="bin.wallThickness"
                  value={params.wallThickness}
                  defaultValue={d.wallThickness}
                  min={0.4}
                  max={4}
                  step={0.05}
                  onChange={(v) => set({ wallThickness: v })}
                />
                <NumberField
                  label="Topo do piso (z)"
                  unit="mm"
                  field="bin.floorTop"
                  description={usableHeight !== null ? `Altura útil resultante: ${num(usableHeight)} mm.` : undefined}
                  value={params.floorTop}
                  defaultValue={d.floorTop}
                  min={Math.min(5, nominal)}
                  max={nominal}
                  step={0.25}
                  onChange={(v) => set({ floorTop: v })}
                />
                <FieldNotes field="bin.floorTop" />
              </>
            )}
            <Segmented
              label="Piso"
              field="bin.floorStyle"
              value={params.floorStyle}
              defaultValue={d.floorStyle}
              options={params.solid && params.floorStyle !== "lite" ? FLOOR_OPTIONS.filter((o) => o.value !== "lite") : FLOOR_OPTIONS}
              onChange={(v) => set({ floorStyle: v })}
            />
            {params.floorStyle === "recessed" && recessSpan(params) > 0 && (
              <p className="text-xs text-muted-foreground">
                Cada pé tem um rebaixo de {num(recessDepth(params))} mm de profundidade e uma faixa fixa de {num(RECESS_RIM)} mm em contato com a mesa.{" "}
                As rampas de 45° deixam uma ponte de até {num(recessSpan(params))} mm.
              </p>
            )}
            {!params.solid && params.floorStyle === "lite" && (
              <>
                <NumberField
                  label="Fundo dentro do pé"
                  unit="mm"
                  field="bin.liteBottom"
                  value={params.liteBottom}
                  defaultValue={d.liteBottom}
                  min={0.4}
                  max={3}
                  step={0.1}
                  onChange={(v) => set({ liteBottom: v })}
                />
                <NumberField
                  label="Espessura horizontal da casca"
                  unit="mm"
                  hint={`${num(params.liteWall / Math.SQRT2)} mm no chanfro`}
                  field="bin.liteWall"
                  value={params.liteWall}
                  defaultValue={d.liteWall}
                  min={0.4}
                  max={2}
                  step={0.05}
                  onChange={(v) => set({ liteWall: v })}
                />
                <p className="text-xs text-muted-foreground">
                  Não é da spec: a cavidade desce para dentro dos pés, o
                  exterior não muda. Os furos ganham reforço maciço; divisórias e conchas descem até o
                  fundo dentro dos pés, e as divisórias removíveis apoiam em calços maciços.
                </p>
              </>
            )}
            {params.solid && <FieldAnchor field="bin.layout" className="gap-1 empty:hidden" />}
            {params.solid && !params.vaseMode && (
              <>
                <FieldAnchor field="bin.tabStyle" className="gap-1 empty:hidden" />
                <FieldAnchor field="bin.tabSide" className="gap-1 empty:hidden" />
                <FieldAnchor field="bin.tabSideOverrides" className="gap-1 empty:hidden" />
                <FieldAnchor field="bin.scoopStyle" className="gap-1 empty:hidden" />
                <FieldAnchor field="bin.scoopSide" className="gap-1 empty:hidden" />
                <FieldAnchor field="bin.scoopSideOverrides" className="gap-1 empty:hidden" />
              </>
            )}
            {params.solid && <SolidDormant />}
          </Group>
        </>
      )}

      {(!params.solid || params.vaseMode) && (
        <>
          <DividerPanel
            id="sec-bin-divisorias"
            params={limitFloorToHeight(params).params}
            onChange={onChange}
            selection={selection}
            onSelect={onSelect}
            editing={editing}
            onToggleEditing={onToggleEditing}
          />
        </>
      )}

      {(!params.solid || params.vaseMode) && (
        <>
          <Group id="sec-bin-recortes" title="Recortes">
            <Segmented
              label="Parede"
              field="bin.wallCutouts"
              value={cutoutSide}
              options={[
                { value: "front", label: `Frente${params.wallCutouts?.front?.enabled ? " •" : ""}` },
                { value: "back", label: `Trás${params.wallCutouts?.back?.enabled ? " •" : ""}` },
                { value: "left", label: `Esq.${params.wallCutouts?.left?.enabled ? " •" : ""}` },
                { value: "right", label: `Dir.${params.wallCutouts?.right?.enabled ? " •" : ""}` },
              ]}
              onChange={setCutoutSide}
            />
            <SwitchField label="Recorte em U nesta parede" checked={cutout.enabled} defaultValue={(d.wallCutouts?.[cutoutSide] ?? DEFAULT_WALL_CUTOUT).enabled} onChange={(v) => setCutout({ enabled: v })} />
            {cutout.enabled && (
              <>
                <CutoutFields cutout={cutout} defaults={d.wallCutouts?.[cutoutSide] ?? DEFAULT_WALL_CUTOUT} onChange={setCutout} />
                <p className="text-xs text-muted-foreground">
                  Não é da spec. Não desce abaixo do piso e deixa as duas pontas da
                  parede inteiras; tira o lip naquele trecho.
                  {params.vaseMode &&
                    " No modo vaso: um recorte só, e a fenda da parede vai para o fundo dele (cada camada continua com um caminho)."}
                </p>
              </>
            )}
            {(cutout.enabled || Object.values(params.dividerCutouts ?? {}).some((c) => c.enabled)) && (
              <NumberField
                label="Ângulo das laterais (todos os recortes)"
                unit="°"
                field="bin.wallCutoutAngle"
                value={params.wallCutoutAngle}
                defaultValue={d.wallCutoutAngle}
                min={30}
                max={90}
                step={1}
                onChange={(v) => set({ wallCutoutAngle: v })}
              />
            )}
            <FieldNotes field="bin.wallCutouts" />
            {params.layout.kind === "split" && !params.vaseMode && (
              <p className="text-xs text-muted-foreground">Recortes nas divisórias: selecione a parede na lista ou na prévia.</p>
            )}
          </Group>
        </>
      )}

      {(!params.solid || params.vaseMode) && <PatternFields params={params} built={built} fonts={fonts} onChange={onChange} />}

      {(!params.solid || params.vaseMode) && (
        <>
          <Group id="sec-bin-etiqueta" title="Etiqueta">
            <Segmented
              label="Etiqueta (padrão de todos os compartimentos)"
              field="bin.tabStyle"
              disabled={tabsInactive}
              describedBy={tabsInactive ? `${anchorId("bin.tabStyle")}-estado` : undefined}
              value={params.tabStyle}
              defaultValue={d.tabStyle}
              options={TAB_OPTIONS}
              onChange={(v) => set({ tabStyle: v })}
            />
            <AvailabilityNote field="bin.tabStyle" />
            {!tabsInactive && (params.tabStyle !== "none" ||
              Object.keys(params.tabOverrides ?? {}).length > 0) ? (
              <>
                <Segmented
                  label="Lado da etiqueta"
                  field="bin.tabSide"
                  value={params.tabSide}
                  defaultValue={d.tabSide}
                  options={WALL_SIDE_OPTIONS}
                  onChange={(v) => set({ tabSide: v })}
                />
                <p className="text-xs text-muted-foreground">
                  Aba para fita de 12 mm,
                  encostada na parede escolhida de cada compartimento.
                </p>
                <NumberField
                  label="Largura máx."
                  unit="mm"
                  field="bin.tabWidth"
                  value={params.tabWidth}
                  defaultValue={d.tabWidth}
                  min={10}
                  max={84}
                  step={0.5}
                  onChange={(v) => set({ tabWidth: v })}
                />
                <FieldNotes field="bin.tabWidth" />
                <NumberField
                  label="Profundidade"
                  unit="mm"
                  field="bin.tabDepth"
                  value={params.tabDepth}
                  defaultValue={d.tabDepth}
                  min={5}
                  max={30}
                  step={0.05}
                  onChange={(v) => set({ tabDepth: v })}
                />
                <NumberField
                  label="Ângulo do apoio"
                  unit="°"
                  field="bin.tabAngle"
                  value={params.tabAngle}
                  defaultValue={d.tabAngle}
                  min={20}
                  max={60}
                  step={1}
                  onChange={(v) => set({ tabAngle: v })}
                />
                <NumberField
                  label="Borda frontal"
                  unit="mm"
                  field="bin.tabEdge"
                  value={params.tabEdge}
                  defaultValue={d.tabEdge}
                  min={0}
                  max={3}
                  step={0.1}
                  onChange={(v) => set({ tabEdge: v })}
                />
                <TextField
                  label="Texto padrão"
                  field="bin.tabText"
                  value={params.tabText ?? ""}
                  placeholder="ex.: Parafusos M3"
                  hint={tabTextHint || (params.tabTextMode === "raised" ? "em relevo em cada etiqueta" : "gravado em cada etiqueta")}
                  onChange={(v) => set({ tabText: v })}
                />
                {hasTabText && (
                  <>
                    <Segmented
                      label="Fonte"
                      field="bin.tabTextFont"
                      value={params.tabTextFont}
                      defaultValue={d.tabTextFont}
                      options={[
                        { value: "atkinson", label: "Atkinson" },
                        { value: "barlow-condensed", label: "Barlow Condensed" },
                      ]}
                      onChange={(v) => set({ tabTextFont: v })}
                    />
                    <Segmented
                      label="Altura das letras"
                      field={params.tabTextSize > 0 ? undefined : "bin.tabTextSize"}
                      value={params.tabTextSize > 0 ? "mm" : "auto"}
                      defaultValue={d.tabTextSize > 0 ? "mm" : "auto"}
                      options={[
                        { value: "auto", label: "Automático" },
                        { value: "mm", label: "mm" },
                      ]}
                      onChange={(v) => set({ tabTextSize: v === "auto" ? 0 : fixedStart })}
                    />
                    {params.tabTextSize > 0 ? (
                      <NumberField
                        label="Altura"
                        unit="mm"
                        field="bin.tabTextSize"
                        value={params.tabTextSize}
                        min={0.1}
                        max={10}
                        step={0.1}
                        onChange={(v) => set({ tabTextSize: v })}
                      />
                    ) : (
                      autoSizes.length > 0 && (
                        <p className="text-xs text-muted-foreground tabular-nums">
                          {Math.min(...autoSizes) === Math.max(...autoSizes)
                            ? `Automático: ${num(autoSizes[0], 1)} mm`
                            : `Automático: de ${num(Math.min(...autoSizes), 1)} a ${num(Math.max(...autoSizes), 1)} mm`}
                          , o maior que cabe em cada etiqueta.
                        </p>
                      )
                    )}
                    <Segmented
                      label="Estilo do texto"
                      field="bin.tabTextMode"
                      value={params.tabTextMode}
                      defaultValue={d.tabTextMode}
                      options={[
                        { value: "engraved", label: "Gravado" },
                        { value: "raised", label: "Em relevo" },
                      ]}
                      onChange={(v) => set({ tabTextMode: v })}
                    />
                    {params.tabTextMode === "raised" ? (
                      <>
                        <NumberField
                          key="relief"
                          label="Altura do relevo"
                          unit="mm"
                          field="bin.tabTextRelief"
                          value={params.tabTextRelief}
                          defaultValue={d.tabTextRelief}
                          min={0.1}
                          max={1}
                          step={0.05}
                          onChange={(v) => set({ tabTextRelief: v })}
                        />
                        <NumberField
                          key="gap"
                          label="Folga em volta das letras"
                          unit="mm"
                          field="bin.tabTextReliefGap"
                          value={params.tabTextReliefGap}
                          defaultValue={d.tabTextReliefGap}
                          min={0}
                          max={2}
                          step={0.05}
                          onChange={(v) => set({ tabTextReliefGap: v })}
                        />
                      </>
                    ) : (
                      <NumberField
                        key="depth"
                        label="Profundidade da gravação"
                        unit="mm"
                        field="bin.tabTextDepth"
                        value={params.tabTextDepth}
                        defaultValue={d.tabTextDepth}
                        min={0.1}
                        max={1}
                        step={0.05}
                        onChange={(v) => set({ tabTextDepth: v })}
                      />
                    )}
                    {tabText.pending && <p className="text-xs text-muted-foreground">Carregando a fonte…</p>}
                    <p className="text-xs text-muted-foreground">Texto de cada compartimento: modo Selecionar, clique no compartimento.</p>
                  </>
                )}
              </>
            ) : !tabsInactive && !WALL_SIDES.includes(params.tabSide) ? (
              <Segmented
                label="Lado da etiqueta"
                field="bin.tabSide"
                value={params.tabSide}
                defaultValue={d.tabSide}
                options={WALL_SIDE_OPTIONS}
                onChange={(v) => set({ tabSide: v })}
              />
            ) : (
              <FieldAnchor field="bin.tabSide" className="gap-1 empty:hidden" />
            )}
          </Group>
          <Group id="sec-bin-concha" title="Concha">
            <Segmented
              label="Concha (padrão de todos os compartimentos)"
              field="bin.scoopStyle"
              disabled={scoopsInactive}
              describedBy={scoopsInactive ? `${anchorId("bin.scoopStyle")}-estado` : undefined}
              value={params.scoopStyle}
              defaultValue={d.scoopStyle}
              options={SCOOP_OPTIONS}
              onChange={(v) => set({ scoopStyle: v })}
            />
            <AvailabilityNote field="bin.scoopStyle" />
            {!scoopsInactive && (params.scoopStyle !== "none" ||
              Object.keys(params.scoopOverrides ?? {}).length > 0) ? (
              <>
                <Segmented
                  label="Lado da concha"
                  field="bin.scoopSide"
                  value={params.scoopSide}
                  defaultValue={d.scoopSide}
                  options={WALL_SIDE_OPTIONS}
                  onChange={(v) => set({ scoopSide: v })}
                />
                <NumberField
                  label="Raio"
                  unit="mm"
                  hint="0 usa metade da altura"
                  field="bin.scoopRadius"
                  value={params.scoopRadius}
                  defaultValue={d.scoopRadius}
                  min={0}
                  max={20}
                  step={0.5}
                  onChange={(v) => set({ scoopRadius: v })}
                />
              </>
            ) : !scoopsInactive && !WALL_SIDES.includes(params.scoopSide) ? (
              <Segmented
                label="Lado da concha"
                field="bin.scoopSide"
                value={params.scoopSide}
                defaultValue={d.scoopSide}
                options={WALL_SIDE_OPTIONS}
                onChange={(v) => set({ scoopSide: v })}
              />
            ) : (
              <FieldAnchor field="bin.scoopSide" className="gap-1 empty:hidden" />
            )}
            <FieldNotes field="bin.scoopRadius" />
            {params.vaseMode &&
              notes.map((n) => (
                <p key={tm(n)} className="text-xs text-warning">
                  {tm(n)}
                </p>
              ))}
          </Group>
        </>
      )}
      {(!params.vaseMode || hasPockets(params)) && (
        <FieldAnchor field="bin.pocketFills">
          <FieldAnchor field="bin.pocketItems" className="gap-1 empty:hidden" />
          <PocketPanel id="sec-bin-bolsoes" params={params} built={built} onChange={onChange} selection={pocketSelection} onSelect={onPocketSelect} onAddedFreePocket={onAddedFreePocket} />
        </FieldAnchor>
      )}
      {((!params.vaseMode && !params.solid) || params.floorFillet > 0) && (
        <FieldAnchor field="bin.floorFillet">
          <TrayFields id="sec-bin-bandeja" params={params} onChange={onChange} />
        </FieldAnchor>
      )}

      <Group id="sec-bin-lip" title="Borda de empilhamento (lip)">
        <Segmented
          label="Estilo"
          field="bin.lipStyle"
          value={params.lip ? params.lipStyle : "none"}
          defaultValue={d.lip ? d.lipStyle : "none"}
          options={LIP_STYLE_OPTIONS}
          onChange={(v) => set(v === "none" ? { lip: false } : { lip: true, lipStyle: v })}
        />
        {params.lip && (
          <>
            <Segmented
              label="Topo do lip"
              field="bin.lipTop"
              value={params.lipTop}
              defaultValue={d.lipTop}
              options={[
                { value: "flat", label: "Plano" },
                { value: "rounded", label: "Arredondado" },
              ]}
              onChange={(v) => set({ lipTop: v })}
            />
            {params.lipTop === "flat" ? (
              <NumberField
                label="Truncamento do topo"
                unit="mm"
                field="bin.lipTipTruncation"
                value={params.lipTipTruncation}
                defaultValue={d.lipTipTruncation}
                min={0.1}
                max={LIP_PROFILE.upperChamfer}
                step={0.05}
                onChange={(v) => set({ lipTipTruncation: v })}
              />
            ) : (
              <NumberField
                label="Raio do topo"
                unit="mm"
                field="bin.lipFilletRadius"
                value={params.lipFilletRadius}
                defaultValue={d.lipFilletRadius}
                min={0.1}
                max={Math.floor(MAX_LIP_FILLET_RADIUS * 100) / 100}
                step={0.05}
                onChange={(v) => set({ lipFilletRadius: v })}
              />
            )}
            <SwitchField
              label="Entalhes por célula"
              field="bin.lipNotches"
              checked={params.lipNotches}
              defaultValue={d.lipNotches}
              onChange={(v) => set({ lipNotches: v })}
            />
            <FieldNotes field="bin.lipNotches" />
          </>
        )}
        {lipSummary(params).map((line) => (
          <p key={tm(line)} className="text-xs text-muted-foreground">
            {tm(line)}
          </p>
        ))}
      </Group>

      {(!params.solid || params.vaseMode || params.slidingLid) && (!params.vaseMode || params.slidingLid) && (
        <>
          <Group id="sec-bin-tampa" title="Tampa deslizante">
            <SwitchField label="Tampa deslizante" field="bin.slidingLid" checked={params.slidingLid} defaultValue={d.slidingLid} onChange={(v) => set({ slidingLid: v })} />
            {params.slidingLid && !params.vaseMode && !params.solid && (
              <>
                <NumberField
                  label="Espessura"
                  unit="mm"
                  field="bin.slidingLidThickness"
                  value={params.slidingLidThickness}
                  defaultValue={d.slidingLidThickness}
                  min={0.6}
                  max={4}
                  step={0.1}
                  onChange={(v) => set({ slidingLidThickness: v })}
                />
                <NumberField
                  label="Folga na ranhura"
                  unit="mm"
                  field="bin.slidingLidClearance"
                  value={params.slidingLidClearance}
                  defaultValue={d.slidingLidClearance}
                  min={0}
                  max={0.5}
                  step={0.05}
                  onChange={(v) => set({ slidingLidClearance: v })}
                />
                <NumberField
                  label="Trava (interferência)"
                  unit="mm"
                  hint="por lado, ao abrir"
                  field="bin.slidingLidDetent"
                  value={params.slidingLidDetent}
                  defaultValue={d.slidingLidDetent}
                  min={0.05}
                  max={0.4}
                  step={0.05}
                  onChange={(v) => set({ slidingLidDetent: v })}
                />
                <NumberField
                  label="Folga acima da tampa"
                  unit="mm"
                  hint="até o topo do corpo"
                  field="bin.slidingLidHeadroom"
                  value={params.slidingLidHeadroom}
                  defaultValue={d.slidingLidHeadroom}
                  min={0}
                  max={3}
                  step={0.05}
                  onChange={(v) => set({ slidingLidHeadroom: v })}
                />
                <Segmented
                  label="Puxador"
                  field="bin.slidingLidPull"
                  value={params.slidingLidPull}
                  defaultValue={d.slidingLidPull}
                  options={[
                    { value: "none", label: "Nenhum" },
                    { value: "notch", label: "Entalhe para o dedo" },
                  ]}
                  onChange={(v) => set({ slidingLidPull: v })}
                />
                {slidingLidLines(built).map((line) => (
                  <p key={line} className="text-xs text-muted-foreground">
                    {line}
                  </p>
                ))}
              </>
            )}
          </Group>
        </>
      )}

      <Group id="sec-bin-fixacao" title="Fixação">
        <Segmented
          label="Furos no pé"
          field="bin.holes"
          value={params.holes}
          defaultValue={d.holes}
          options={HOLE_OPTIONS}
          onChange={(v) => set({ holes: v })}
        />
        {params.holes !== "none" && (
          <Segmented
            label="Onde ficam os furos"
            field="bin.holeLayout"
            value={params.holeLayout}
            defaultValue={d.holeLayout}
            options={[
              { value: "all", label: "Em todas as células" },
              { value: "corners", label: "Só nos 4 cantos" },
            ]}
            onChange={(v) => set({ holeLayout: v })}
          />
        )}
        {usesMagnet && (
          <Segmented
            label="Alívio do ímã (fenda para chave de fenda)"
            field="bin.magnetRelease"
            value={params.magnetRelease}
            defaultValue={d.magnetRelease}
            options={[
              { value: "off", label: "Sem alívio" },
              { value: "inner", label: "Para dentro" },
              { value: "outer", label: "Para fora" },
            ]}
            onChange={(v) => set({ magnetRelease: v })}
          />
        )}
        {(usesMagnet || usesScrew) && (
          <FieldAnchor field="bin.magnetStyle">
            <MagnetFields
              value={params}
              defaults={d}
              styles={usesMagnet ? MAGNET_STYLES : []}
              chamferAllowed={!side}
              onChange={(patch) => set(patch)}
            />
          </FieldAnchor>
        )}
        {refined && (
          <>
            <NumberField
              label="Ø do bolso"
              unit="mm"
              value={params.refinedDiameter}
              defaultValue={d.refinedDiameter}
              min={5.5}
              max={6.6}
              step={0.02}
              onChange={(v) => set({ refinedDiameter: v })}
            />
            <NumberField
              label="Altura do bolso"
              unit="mm"
              value={params.refinedHeight}
              defaultValue={d.refinedHeight}
              min={1.5}
              max={2.2}
              step={0.05}
              onChange={(v) => set({ refinedHeight: v })}
            />
            <NumberField
              label="Fundo sob o bolso"
              unit="mm"
              value={params.sidePocketFloor}
              defaultValue={d.sidePocketFloor}
              min={0.2}
              max={0.8}
              step={0.05}
              onChange={(v) => set({ sidePocketFloor: v })}
            />
            <p className="text-xs text-muted-foreground">
              Fora da spec (furo Ø6,5 por baixo): bolso lateral Ø5,86 × 1,9 dentro do pé, a {num(params.sidePocketFloor)} mm do fundo.
              O ímã entra apertado pela lateral do pé, na borda da caixa; um furo por baixo serve para empurrá-lo de volta.
            </p>
          </>
        )}
        {captive && (
          <>
            <NumberField
              label="Altura do bolso (Ø6,5)"
              unit="mm"
              value={params.captiveHeight}
              defaultValue={d.captiveHeight}
              min={2}
              max={2.2}
              step={0.05}
              onChange={(v) => set({ captiveHeight: v })}
            />
            <NumberField
              label="Fundo sob o bolso"
              unit="mm"
              value={params.sidePocketFloor}
              defaultValue={d.sidePocketFloor}
              min={0.2}
              max={0.6}
              step={0.05}
              onChange={(v) => set({ sidePocketFloor: v })}
            />
            <p className="text-xs text-muted-foreground">
              Fora da spec (furo Ø6,5 aberto por baixo): ímã cativo num bolso Ø6,5 fechado dentro do pé, a {num(params.sidePocketFloor)} mm do fundo.
              Entra solto pela lateral do pé, na borda da caixa; com a caixa na base, a parede da base fecha a fenda. Sem cola. Furo por baixo para empurrar.
            </p>
          </>
        )}
        {params.holes === "magnet+screw" && (
          <SwitchField
            label="Teto do furo sem suporte (pontes)"
            field="bin.holeBridgeLayer"
            checked={params.supportlessHoles}
            defaultValue={d.supportlessHoles}
            onChange={(v) => set({ supportlessHoles: v })}
          />
        )}
        {usesMagnet && !side && (
          <NumberField
            label="Prof. do ímã (Ø6,5)"
            unit="mm"
            field="bin.magnetDepth"
            value={params.magnetDepth}
            defaultValue={d.magnetDepth}
            min={0.5}
            max={FOOT_HEIGHT}
            step={0.1}
            onChange={(v) => set({ magnetDepth: v })}
          />
        )}
        {usesScrew && (
          <NumberField
            label="Prof. do parafuso (Ø3)"
            unit="mm"
            field="bin.screwDepth"
            value={params.screwDepth}
            defaultValue={d.screwDepth}
            min={1}
            max={20}
            step={0.1}
            onChange={(v) => set({ screwDepth: v })}
          />
        )}
        <SwitchField
          label="Thumbscrew central (M15 × 1,5)"
          field="bin.thumbscrew"
          checked={params.thumbscrew}
          defaultValue={d.thumbscrew}
          onChange={(v) => set({ thumbscrew: v })}
        />
        {params.thumbscrew && !params.vaseMode && (
          <>
            <Segmented
              label="Células com thumbscrew"
              field="bin.thumbscrewCells"
              value={params.thumbscrewCells}
              defaultValue={d.thumbscrewCells}
              options={[
                { value: "all", label: "Todas" },
                { value: "corners", label: "Só as 4 dos cantos" },
              ]}
              onChange={(v) => set({ thumbscrewCells: v })}
            />
            <NumberField
              label="Prof. do furo roscado"
              unit="mm"
              field="bin.thumbscrewDepth"
              value={params.thumbscrewDepth}
              defaultValue={d.thumbscrewDepth}
              min={2}
              max={6}
              step={0.05}
              onChange={(v) => set({ thumbscrewDepth: v })}
            />
            <NumberField
              label="Folga nos flancos da rosca"
              unit="mm"
              field="bin.thumbscrewClearance"
              value={params.thumbscrewClearance}
              defaultValue={d.thumbscrewClearance}
              min={0}
              max={0.4}
              step={0.025}
              onChange={(v) => set({ thumbscrewClearance: v })}
            />
            <NumberField
              label="Comprimento roscado do parafuso"
              unit="mm"
              field="bin.thumbscrewLength"
              value={params.thumbscrewLength}
              defaultValue={d.thumbscrewLength}
              min={screwRange.min}
              max={Math.max(screwRange.min, screwRange.max)}
              hint={`${num(screwRange.min)} a ${num(screwRange.max)}`}
              step={0.05}
              onChange={(v) => set({ thumbscrewLength: v })}
            />
            <NumberField
              label="Ø da cabeça"
              unit="mm"
              field="bin.thumbscrewHeadDiameter"
              value={params.thumbscrewHeadDiameter}
              defaultValue={d.thumbscrewHeadDiameter}
              min={screwJoint.passThrough + 2 * DEFAULT_MIN_WALL}
              max={screwJoint.pocketSize}
              step={0.1}
              onChange={(v) => set({ thumbscrewHeadDiameter: v })}
            />
            <NumberField
              label="Altura da cabeça"
              unit="mm"
              field="bin.thumbscrewHeadHeight"
              value={params.thumbscrewHeadHeight}
              defaultValue={d.thumbscrewHeadHeight}
              min={2}
              max={screwJoint.pocketDepth}
              step={0.1}
              onChange={(v) => set({ thumbscrewHeadHeight: v })}
            />
            <NumberField
              label="Fenda da cabeça (moeda/chave)"
              unit="mm"
              field="bin.thumbscrewSlotWidth"
              value={params.thumbscrewSlotWidth}
              defaultValue={d.thumbscrewSlotWidth}
              min={1}
              max={4}
              step={0.1}
              onChange={(v) => set({ thumbscrewSlotWidth: v })}
            />
            <p className="text-xs text-muted-foreground">
              Fora da spec: furo roscado M15 × 1,5 no centro da célula e um parafuso impresso por furo no 3MF.
              Cabeça e furo da base são desenho do printbench: o parafuso entra por baixo de uma base Weighted padrão com "furo para thumbscrew", com a cabeça no bolso do peso.
              Na prévia o parafuso aparece liso; a rosca é gerada no export.
            </p>
          </>
        )}
      </Group>

      <Group id="sec-bin-texto" title="Texto no fundo">
        <SwitchField
          label="Gravar tamanho da caixa"
          checked={params.textSizeLine}
          defaultValue={d.textSizeLine}
          onChange={(v) => set({ textSizeLine: v })}
        />
        <FieldAnchor field="bin.textFree" className="gap-1.5">
          <Field className="gap-1.5">
          <FieldLabel htmlFor="bin-text-free">Texto livre</FieldLabel>
          <Input
            id="bin-text-free"
            className="h-7 text-xs"
            value={params.textFree}
            placeholder="ex.: Parafusos M3"
            maxLength={80}
            onChange={(e) => set({ textFree: e.target.value })}
          />
          </Field>
        </FieldAnchor>
        {hasText && (
          <>
            <Segmented
              label="Fonte"
              field="bin.textFont"
              value={params.textFont}
              defaultValue={d.textFont}
              options={[
                { value: "atkinson", label: "Atkinson" },
                { value: "barlow-condensed", label: "Barlow Condensed" },
              ]}
              onChange={(v) => set({ textFont: v })}
            />
            <Segmented
              label="Alinhamento das linhas"
              field="bin.textAlign"
              value={params.textAlign}
              defaultValue={d.textAlign}
              options={[
                { value: "left", label: "Esquerda" },
                { value: "center", label: "Centro" },
                { value: "right", label: "Direita" },
              ]}
              onChange={(v) => set({ textAlign: v })}
            />
            <NumberField
              label="Altura"
              unit="mm"
              hint="0 usa altura automática"
              field="bin.textSize"
              value={params.textSize}
              defaultValue={d.textSize}
              min={0}
              max={10}
              step={0.1}
              onChange={(v) => set({ textSize: v })}
            />
            <NumberField
              label="Profundidade"
              unit="mm"
              field="bin.textDepth"
              value={params.textDepth}
              defaultValue={d.textDepth}
              min={0.1}
              max={1}
              step={0.05}
              onChange={(v) => set({ textDepth: v })}
            />
            <NumberField
              label="Deslocamento →"
              unit="mm"
              field="bin.textOffsetX"
              value={params.textOffsetX}
              defaultValue={d.textOffsetX}
              min={-15}
              max={15}
              step={0.5}
              onChange={(v) => set({ textOffsetX: v })}
            />
            <NumberField
              label="Deslocamento ↑"
              unit="mm"
              field="bin.textOffsetY"
              value={params.textOffsetY}
              defaultValue={d.textOffsetY}
              min={-15}
              max={15}
              step={0.5}
              onChange={(v) => set({ textOffsetY: v })}
            />
            {text.pending && <p className="text-xs text-muted-foreground">Carregando a fonte…</p>}
            {text.plan && (
              <p className="text-xs text-muted-foreground">
                Gravado no pé {tm(text.plan.footLabel)}, espelhado: lê-se com a caixa virada de frente para trás.
              </p>
            )}
            <FieldNotes field="bin.textSize" />
            {params.vaseMode &&
              text.notes.map((n) => (
                <p key={tm(n)} className="text-xs text-warning">
                  {tm(n)}
                </p>
              ))}
          </>
        )}
      </Group>
    </>
  )
}
