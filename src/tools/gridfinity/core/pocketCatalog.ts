import catalogData from "./pocketCatalog.json"

import type { MessageKey } from "@/shared/message"

import { DEFAULT_UPRIGHT_DEPTH_FRACTION } from "./conventions"
import type { PocketShape } from "./pockets"

export type ItemForm = "cylinder" | "box" | "hex"
/** upright: on its end (cylinder: on a base; box: on its x × y face); flat: on its largest face */
export type ItemPose = "upright" | "flat"
export type SourceKind = "standard" | "datasheet" | "retailer"

export interface CatalogItem {
  id: string
  group: string
  name: string
  form: ItemForm
  /** Cylinder diameter, mm. */
  d?: number
  /** Box: footprint x × y when upright (y the thinnest for cards). */
  x?: number
  y?: number
  /** Hex: width across flats. */
  af?: number
  h: number
  pose: ItemPose
  poses: ItemPose[]
  /** Default when absent: h / 4. */
  uprightDepth?: number
  source: { ref: string; url: string; kind: SourceKind; note?: string }
}

export interface Catalog {
  format: "printbench-catalogo-de-itens"
  version: number
  units: "mm"
  items: CatalogItem[]
}

export const CATALOG_VERSION = 1

const FORMS: readonly ItemForm[] = ["cylinder", "box", "hex"]
const POSES: readonly ItemPose[] = ["upright", "flat"]
const KINDS: readonly SourceKind[] = ["standard", "datasheet", "retailer"]

const pos = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v > 0
const text = (v: unknown) => typeof v === "string" && v.trim().length > 0

function httpsUrl(url: unknown): boolean {
  if (typeof url !== "string") return false
  try {
    const u = new URL(url)
    return u.protocol === "https:" && u.hostname.length > 0
  } catch {
    return false
  }
}

export function catalogItemErrors(raw: unknown): string[] {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return ["Entrada do catálogo não é um objeto."]
  const it = raw as CatalogItem
  const e: string[] = []
  const name = text(it.id) ? it.id : "(sem id)"
  if (!text(it.id) || !text(it.group) || !text(it.name)) e.push(`${name}: id, grupo e nome são obrigatórios.`)
  if (!FORMS.includes(it.form)) e.push(`${name}: forma inválida.`)
  if (it.form === "cylinder" && !pos(it.d)) e.push(`${name}: diâmetro ausente.`)
  if (it.form === "box" && !(pos(it.x) && pos(it.y))) e.push(`${name}: medidas x e y ausentes.`)
  if (it.form === "hex" && !pos(it.af)) e.push(`${name}: medida entre faces ausente.`)
  if (!pos(it.h)) e.push(`${name}: altura ausente.`)
  if (!Array.isArray(it.poses) || !it.poses.length || !it.poses.every((p) => POSES.includes(p)) || !it.poses.includes(it.pose)) e.push(`${name}: poses inválidas.`)
  if (it.uprightDepth !== undefined && !pos(it.uprightDepth)) e.push(`${name}: fundo em pé inválido.`)
  const src = it.source as unknown
  if (typeof src !== "object" || src === null || !text(it.source.ref) || !text(it.source.url) || !KINDS.includes(it.source.kind)) e.push(`${name}: fonte ausente.`)
  else if (!httpsUrl(it.source.url)) e.push(`${name}: o link da fonte precisa ser um endereço https válido.`)
  return e
}

export function decodeCatalog(raw: unknown): Catalog {
  const c = raw as Catalog
  if (typeof c !== "object" || c === null) throw new Error("Catálogo de itens ilegível (formato ou versão).")
  if (c.format !== "printbench-catalogo-de-itens" || c.version !== CATALOG_VERSION || c.units !== "mm" || !Array.isArray(c.items)) {
    throw new Error("Catálogo de itens ilegível (formato ou versão).")
  }
  const errors = c.items.flatMap((it) => catalogItemErrors(it))
  if (errors.length) throw new Error(`Catálogo de itens: ${errors.join(" ")}`)
  const ids = c.items.map((i) => i.id)
  if (new Set(ids).size !== ids.length) errors.push("Ids repetidos no catálogo.")
  if (errors.length) throw new Error(`Catálogo de itens: ${errors.join(" ")}`)
  return c
}

export const CATALOG: Catalog = decodeCatalog(catalogData)

export const CATALOG_GROUPS: string[] = [...new Set(CATALOG.items.map((i) => i.group))]

export function catalogItem(id: string): CatalogItem | undefined {
  return CATALOG.items.find((i) => i.id === id)
}

export const POSE_LABELS: Record<ItemPose, MessageKey> = { upright: "gridfinity.options.pose.upright", flat: "gridfinity.options.pose.flat" }

// Groups are identified by their name in the catalog file.
const GROUP_KEYS: Readonly<Record<string, string>> = {
  "Pilhas e baterias": "batteries",
  "Baterias de moeda": "coinCells",
  Cartões: "cards",
  USB: "usb",
  Bits: "bits",
  'Soquetes 1/4" (ISO, métricos)': "sockets14Metric",
  'Soquetes 3/8" (ISO, métricos)': "sockets38Metric",
  'Soquetes 3/8" (polegadas, longos)': "sockets38Inch",
  "Bastões e marcadores": "sticks",
}

/** The label of a catalog group; every group in the catalog has one (a test checks it). */
export function catalogGroupLabel(group: string): MessageKey {
  return `gridfinity.options.catalog.groups.${GROUP_KEYS[group]}` as MessageKey
}

/** The label of a catalog item; a dot in the id would split the key, so it becomes "_". */
export function catalogItemLabel(id: string): MessageKey {
  return `gridfinity.options.catalog.items.${id.replaceAll(".", "_")}` as MessageKey
}

/**
 * Upright depth is h / 4 (or `uprightDepth`); flat cylinders sink half (d / 2); coins lie flat at their thickness;
 * flat boxes lie on their x × h face, y deep. The chamfer is kept to at most half the depth.
 */
export function pocketFromCatalog(it: CatalogItem, pose: ItemPose, current: Pick<PocketShape, "chamfer">): Partial<PocketShape> {
  const upright = it.uprightDepth ?? it.h * DEFAULT_UPRIGHT_DEPTH_FRACTION
  let out: Partial<PocketShape>
  if (it.form === "hex") out = { shape: "polygon", sides: 6, width: it.af!, depth: upright, itemHeight: it.h, finger: "none" }
  else if (it.form === "cylinder") {
    const coin = it.h < it.d!
    if (coin) out = { shape: "circle", width: it.d!, depth: it.h, itemHeight: it.h, finger: "notch", fingerSide: "front" }
    else if (pose === "upright") out = { shape: "circle", width: it.d!, depth: upright, itemHeight: it.h, finger: "none" }
    else out = { shape: "rect", width: it.h, length: it.d!, depth: it.d! / 2, itemHeight: it.d!, finger: "notch", fingerSide: "front" }
  } else if (pose === "upright") out = { shape: "rect", width: it.x!, length: it.y!, depth: upright, itemHeight: it.h, finger: "none" }
  else out = { shape: "rect", width: it.x!, length: it.h, depth: it.y!, itemHeight: it.y!, finger: "notch", fingerSide: "front" }
  const depth = out.depth!
  return { ...out, catalogId: it.id, chamfer: Math.min(current.chamfer, depth / 2) }
}
