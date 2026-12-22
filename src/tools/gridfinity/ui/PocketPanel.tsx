import { Group, Segmented, SwitchField, num } from "./controls"
import { useMessageText } from "./messageText"
import { NumberField } from "./NumberField"
import { nextFreePocketId } from "./viewportModes"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useInputDraft } from "@/shared/ui/useInputDraft"
import { NativeSelect, NativeSelectOptGroup, NativeSelectOption } from "@/components/ui/native-select"
import { DEFAULT_BIN, FLOOR_FILLET_ON, binPockets, cavityContext, deepestHole, freePocketSpot, pocketSurface, type BinParams } from "@/tools/gridfinity/core/bin"
import { DEFAULT_MIN_WALL } from "@/tools/gridfinity/core/conventions"
import { compartments, withIds } from "@/tools/gridfinity/core/layout"
import { CATALOG, CATALOG_GROUPS, POSE_LABELS, catalogItem, pocketFromCatalog } from "@/tools/gridfinity/core/pocketCatalog"
import {
  DEFAULT_POCKET_FILL,
  DEFAULT_POCKET_ITEM,
  shapeOf,
  type FingerAccess,
  type FingerSide,
  type PocketAlign,
  type PocketFill,
  type PocketItem,
  type PocketShape,
  type PocketShapeKind,
} from "@/tools/gridfinity/core/pockets"
import { FOOT_HEIGHT } from "@/tools/gridfinity/core/spec"

export function buildNewFreePocket(
  built: BinParams,
  items: readonly PocketItem[],
  base?: Partial<PocketShape>
): PocketItem {
  const nextId = nextFreePocketId(items)
  const shape = shapeOf({ ...DEFAULT_POCKET_ITEM, ...base })
  let spot: [number, number] | null
  try {
    spot = freePocketSpot(built, shape)
  } catch {
    spot = null
  }
  return { ...shape, id: nextId, x: spot?.[0] ?? 0, y: spot?.[1] ?? 0, rotation: 0 }
}

export type PocketSelection = { kind: "fill"; id: string } | { kind: "item"; id: string } | null

const SHAPE_OPTIONS: { value: PocketShapeKind; label: string }[] = [
  { value: "circle", label: "Círculo" },
  { value: "rect", label: "Retâng." },
  { value: "rounded", label: "Arred." },
  { value: "slot", label: "Oblongo" },
  { value: "polygon", label: "Polígono" },
]

const FINGER_OPTIONS: { value: FingerAccess; label: string }[] = [
  { value: "none", label: "Sem acesso" },
  { value: "notch", label: "Entalhe" },
  { value: "scoop", label: "Rampa" },
]

const SIDE_OPTIONS: { value: FingerSide; label: string }[] = [
  { value: "front", label: "Frente" },
  { value: "back", label: "Trás" },
  { value: "left", label: "Esq." },
  { value: "right", label: "Dir." },
]

const ALIGN_OPTIONS: { value: PocketAlign; label: string }[] = [
  { value: "start", label: "Início" },
  { value: "center", label: "Centro" },
  { value: "end", label: "Fim" },
]

export const POCKET_SHAPE_LABELS: Record<PocketShapeKind, string> = {
  circle: "Círculo",
  rect: "Retângulo",
  rounded: "Arredondado",
  slot: "Oblongo",
  polygon: "Polígono",
}

export const hasPocketLength = (s: PocketShapeKind) => s === "rect" || s === "rounded" || s === "slot"

const pocketWidthLabel = (s: PocketShapeKind) => (s === "circle" ? "Ø" : s === "polygon" ? "Entre faces" : "Largura")

export const pocketFillUpdate =
  (id: string, patch: Partial<PocketFill>) =>
  (p: BinParams): BinParams => ({ ...p, layout: withIds(p.layout), pocketFills: { ...p.pocketFills, [id]: { ...(p.pocketFills[id] ?? DEFAULT_POCKET_FILL), ...patch } } })

export const pocketItemUpdate =
  (id: string, patch: Partial<PocketItem>) =>
  (p: BinParams): BinParams => ({ ...p, pocketItems: p.pocketItems.map((it) => (it.id === id ? { ...it, ...patch } : it)) })

export function Num({ label, value, onChange, step = 0.1, title, ariaLabel }: { label: string; value: number; onChange: (v: number) => void; step?: number; title?: string; ariaLabel?: string }) {
  // Also used in the pocket popover, which renders in the 3D view's own React root: the typed text is held here
  // until the value catches up.
  const draft = useInputDraft(value, String(Number.isFinite(value) ? +value.toFixed(6) : value))
  return (
    <label className="flex items-center justify-between gap-1 text-xs" title={title}>
      <span className="truncate text-muted-foreground">{label}</span>
      <Input
        type="number"
        aria-label={ariaLabel ?? label}
        className="h-6 w-14 shrink-0 text-right tabular-nums"
        value={draft.value}
        step={step}
        onChange={(e) => {
          const v = e.currentTarget.valueAsNumber
          draft.onType(e.currentTarget.value, Number.isFinite(v) ? { value: v } : undefined)
          if (Number.isFinite(v)) onChange(v)
        }}
        onBlur={draft.onBlur}
      />
    </label>
  )
}

function Pick<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <NativeSelect size="sm" aria-label={label} value={value} onChange={(e) => onChange(e.currentTarget.value as T)}>
      {options.map((o) => (
        <NativeSelectOption key={o.value} value={o.value}>
          {o.label}
        </NativeSelectOption>
      ))}
    </NativeSelect>
  )
}

function ShapeFields({ shape, set }: { shape: PocketShape; set: (patch: Partial<PocketShape>, key: string) => void }) {
  const item = shape.catalogId ? catalogItem(shape.catalogId) : undefined
  const s = shape.shape
  const tm = useMessageText()
  return (
    <>
      <NativeSelect
        size="sm"
        aria-label="Item do catálogo"
        value={shape.catalogId}
        onChange={(e) => {
          const it = catalogItem(e.currentTarget.value)
          set(it ? pocketFromCatalog(it, it.pose, shape) : { catalogId: "" }, "catalog")
        }}
      >
        <NativeSelectOption value="">Medidas próprias</NativeSelectOption>
        {CATALOG_GROUPS.map((g) => (
          <NativeSelectOptGroup key={g} label={g}>
            {CATALOG.items
              .filter((i) => i.group === g)
              .map((i) => (
                <NativeSelectOption key={i.id} value={i.id}>
                  {i.name}
                </NativeSelectOption>
              ))}
          </NativeSelectOptGroup>
        ))}
      </NativeSelect>
      {item && (
        <div className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
          {item.poses.length > 1 &&
            item.poses.map((pose) => (
              <Button key={pose} size="xs" variant="outline" onClick={() => set(pocketFromCatalog(item, pose, shape), "catalog")}>
                {tm({ key: POSE_LABELS[pose] })}
              </Button>
            ))}
          <a className="truncate underline" href={item.source.url} target="_blank" rel="noreferrer" title={item.source.ref}>
            Fonte: {item.source.kind === "standard" ? "norma" : item.source.kind === "datasheet" ? "fabricante" : "loja (sem folha do fabricante)"}
          </a>
        </div>
      )}
      <Segmented label="Forma do bolsão" value={s} options={SHAPE_OPTIONS} onChange={(v) => set({ shape: v }, "shape")} />
      <div className="grid grid-cols-2 gap-x-3 gap-y-1">
        <Num label={pocketWidthLabel(s)} title="Medida do item (sem folga)" value={shape.width} onChange={(v) => set({ width: v }, "width")} />
        {hasPocketLength(s) && <Num label="Compr." value={shape.length} onChange={(v) => set({ length: v }, "length")} />}
        {s === "rounded" && <Num label="Raio" value={shape.radius} onChange={(v) => set({ radius: v }, "radius")} />}
        {s === "polygon" && <Num label="Lados" step={1} value={shape.sides} onChange={(v) => set({ sides: v }, "sides")} />}
        <Num label="Fundo" title="Profundidade abaixo do piso" value={shape.depth} onChange={(v) => set({ depth: v }, "depth")} />
        <Num label="Folga" step={0.05} title="Somada a cada medida do item (metade de cada lado)" value={shape.clearance} onChange={(v) => set({ clearance: v }, "clearance")} />
        <Num label="Chanfro" value={shape.chamfer} onChange={(v) => set({ chamfer: v }, "chamfer")} />
        <Num label="Alt. item" title="0 = desconhecida; com ela o painel confere tampas e empilhamento" value={shape.itemHeight} onChange={(v) => set({ itemHeight: v }, "itemHeight")} />
      </div>
      <div className="flex items-center gap-1">
        <Pick label="Acesso para o dedo" value={shape.finger} options={FINGER_OPTIONS} onChange={(v) => set({ finger: v }, "finger")} />
        {shape.finger !== "none" && (
          <>
            <Pick label="Lado do acesso" value={shape.fingerSide} options={SIDE_OPTIONS} onChange={(v) => set({ fingerSide: v }, "fingerSide")} />
            <Input
              type="number"
              aria-label="Largura do acesso"
              title="Largura do acesso (mm)"
              className="h-6 w-14 text-right tabular-nums"
              value={+shape.fingerWidth.toFixed(6)}
              step={1}
              onChange={(e) => Number.isFinite(e.currentTarget.valueAsNumber) && set({ fingerWidth: e.currentTarget.valueAsNumber }, "fingerWidth")}
            />
          </>
        )}
      </div>
    </>
  )
}

export function PocketPanel({
  id,
  params,
  built,
  onChange,
  selection,
  onSelect,
  onAddedFreePocket,
}: {
  id?: string
  params: BinParams
  built: BinParams
  onChange: (update: (p: BinParams) => BinParams, mergeKey?: string) => void
  selection: PocketSelection
  onSelect: (s: PocketSelection) => void
  onAddedFreePocket?: () => void
}) {
  const comps = compartments(withIds(params.layout), cavityContext(params))
  const fills = params.pocketFills ?? {}
  const items = params.pocketItems ?? []
  const valid =
    selection &&
    (selection.kind === "fill" ? comps.some((c) => c.id === selection.id) : items.some((it) => it.id === selection.id))
  const sel: PocketSelection = valid ? selection : comps[0] ? { kind: "fill", id: comps[0].id } : null
  const fill = sel?.kind === "fill" ? fills[sel.id] : undefined
  const item = sel?.kind === "item" ? items.find((it) => it.id === sel.id) : undefined
  const placed = binPockets(built)
  const surface = pocketSurface(built)
  let deepest = 0
  for (const q of placed) deepest = Math.max(deepest, q.shape.depth)
  const holes = deepestHole(built)
  const neededFloor = Math.max(FOOT_HEIGHT + DEFAULT_MIN_WALL, holes > 0 ? holes + DEFAULT_MIN_WALL : 0) + deepest

  const setFill = (id: string, patch: Partial<PocketFill>, key: string) => onChange(pocketFillUpdate(id, patch), `pocketFills.${id}.${key}`)
  const setItem = (id: string, patch: Partial<PocketItem>, key: string) => onChange(pocketItemUpdate(id, patch), `pocketItems.${id}.${key}`)
  const addItem = () => {
    const next = buildNewFreePocket(built, items, item ?? fill ?? DEFAULT_POCKET_ITEM)
    onChange((p) => ({ ...p, pocketItems: [...p.pocketItems, next] }))
    onSelect({ kind: "item", id: next.id })
    onAddedFreePocket?.()
  }
  const target = sel ? `${sel.kind}:${sel.id}` : ""

  return (
    <Group id={id} title="Bolsões">
      <p className="text-xs text-muted-foreground">
        Cortados para baixo a partir do piso (z = {num(surface)} mm{built.solid ? ", o topo da caixa sólida" : ""}). Suba o piso para bolsões fundos.
      </p>
      <div className="flex flex-wrap items-center gap-1.5">
        <NativeSelect
          size="sm"
          className="min-w-0 flex-1"
          aria-label="Bolsões a editar"
          value={target}
          onChange={(e) => {
            const [kind, id] = e.currentTarget.value.split(":")
            onSelect(kind === "fill" || kind === "item" ? { kind, id } : null)
          }}
        >
          {comps.map((c, i) => (
            <NativeSelectOption key={c.id} value={`fill:${c.id}`}>
              Compartimento {i + 1}
              {fills[c.id] ? " · grade" : ""}
            </NativeSelectOption>
          ))}
          {items.map((it, i) => (
            <NativeSelectOption key={it.id} value={`item:${it.id}`}>
              Bolsão livre {i + 1}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <Button size="xs" variant="outline" onClick={addItem} title="Um bolsão posicionado à mão (arraste-o na prévia no modo Bolsões)">
          Adicionar bolsão livre
        </Button>
      </div>
      {sel?.kind === "fill" && !fill && (
        <Button size="sm" variant="outline" onClick={() => setFill(sel.id, {}, "on")}>
          Encher este compartimento com bolsões
        </Button>
      )}
      {fill && sel?.kind === "fill" && (
        <>
          <ShapeFields shape={fill} set={(patch, key) => setFill(sel.id, patch, key)} />
          <div className="grid grid-cols-2 gap-x-3 gap-y-1">
            <Num label="Qtd. X" title="0 = quantos couberem" step={1} value={fill.countX} onChange={(v) => setFill(sel.id, { countX: v }, "countX")} />
            <Num label="Qtd. Y" title="0 = quantos couberem" step={1} value={fill.countY} onChange={(v) => setFill(sel.id, { countY: v }, "countY")} />
            <Num label="Espaço" title="Parede entre as bocas dos bolsões (mín. 0,9)" value={fill.spacing} onChange={(v) => setFill(sel.id, { spacing: v }, "spacing")} />
            <Num label="Giro °" step={15} value={fill.rotation} onChange={(v) => setFill(sel.id, { rotation: v }, "rotation")} />
          </div>
          <div className="flex items-center gap-1 text-xs text-muted-foreground">
            X <Pick label="Alinhamento em X" value={fill.alignX} options={ALIGN_OPTIONS} onChange={(v) => setFill(sel.id, { alignX: v }, "alignX")} />
            Y <Pick label="Alinhamento em Y" value={fill.alignY} options={ALIGN_OPTIONS} onChange={(v) => setFill(sel.id, { alignY: v }, "alignY")} />
            <Button
              size="xs"
              variant="ghost"
              className="ml-auto"
              onClick={() => onChange((p) => ({ ...p, pocketFills: Object.fromEntries(Object.entries(p.pocketFills).filter(([k]) => k !== sel.id)) }))}
            >
              Tirar a grade
            </Button>
          </div>
        </>
      )}
      {item && (
        <>
          <ShapeFields shape={item} set={(patch, key) => setItem(item.id, patch, key)} />
          <div className="grid grid-cols-2 gap-x-3 gap-y-1">
            <Num label="X" step={0.5} value={item.x} onChange={(v) => setItem(item.id, { x: v }, "x")} />
            <Num label="Y" step={0.5} value={item.y} onChange={(v) => setItem(item.id, { y: v }, "y")} />
            <Num label="Giro °" step={15} value={item.rotation} onChange={(v) => setItem(item.id, { rotation: v }, "rotation")} />
            <Button
              size="xs"
              variant="ghost"
              onClick={() => {
                onChange((p) => ({ ...p, pocketItems: p.pocketItems.filter((it) => it.id !== item.id) }))
                onSelect(null)
              }}
            >
              Remover
            </Button>
          </div>
        </>
      )}
      {placed.length > 0 && (
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span>
            {placed.length} bolsões; o mais fundo pede piso em z ≥ {num(neededFloor)} mm.
          </span>
          {!built.solid && Math.abs(params.floorTop - neededFloor) > 1e-6 && (
            <Button size="xs" variant="outline" onClick={() => onChange((p) => ({ ...p, floorTop: neededFloor }), "floorTop")}>
              Piso em {num(neededFloor)}
            </Button>
          )}
        </div>
      )}
    </Group>
  )
}

export function TrayFields({ id, params, onChange }: { id?: string; params: BinParams; onChange: (update: (p: BinParams) => BinParams, mergeKey?: string) => void }) {
  const on = params.floorFillet > 0
  const fallback = DEFAULT_BIN.floorFillet
  return (
    <Group id={id} title="Bandeja">
      <SwitchField label="Fundo arredondado" checked={on} defaultValue={fallback > 0} onChange={(v) => onChange((p) => ({ ...p, floorFillet: v ? FLOOR_FILLET_ON : 0 }), "floorFillet")} />
      {on && (
        <NumberField label="Raio" unit="mm" value={params.floorFillet} defaultValue={fallback > 0 ? fallback : FLOOR_FILLET_ON} min={0.5} max={15} step={0.5} onChange={(v) => onChange((p) => ({ ...p, floorFillet: v }), "floorFillet")} />
      )}
    </Group>
  )
}
