// Decoding refuses any other version and any schema mismatch: no defaults, no migrations (the format stays at v0).
import { BudgetError, DecodeError, decodeBaseplateParams, decodeBinParams, decodeDrawersParams, decodeLidParams } from "./schema"
import { shortPartName } from "./naming"
import { PART_KINDS, type StoredPart } from "./part"

export const PART_SNAPSHOT_VERSION = 0

export type PartSnapshot = StoredPart & {
  version: number
  name: string
  /** ISO 8601. */
  createdAt: string
}

// characters
export const MAX_NAME_LENGTH = 120

/** Pass the editor's stored parameters, not the build ones: reopening must restore the editor exactly. */
export function snapshotPart(part: StoredPart, options: { name?: string; now?: Date } = {}): PartSnapshot {
  const name = cleanName(options.name ?? "") || shortPartName(part)
  return {
    version: PART_SNAPSHOT_VERSION,
    ...(JSON.parse(JSON.stringify({ kind: part.kind, params: part.params })) as StoredPart),
    name,
    createdAt: (options.now ?? new Date()).toISOString(),
  }
}

export function snapshotSpec(s: PartSnapshot): StoredPart {
  if (s.kind === "bin") return { kind: "bin", params: s.params }
  if (s.kind === "lid") return { kind: "lid", params: s.params }
  if (s.kind === "drawers") return { kind: "drawers", params: s.params }
  return { kind: "baseplate", params: s.params }
}

export function cleanName(name: string): string {
  return name.replace(/\s+/g, " ").trim().slice(0, MAX_NAME_LENGTH)
}

const isPlainObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v)

export function otherVersionMessage(v: unknown, current: number, subject: string, saved: string): string {
  const only = `Por enquanto só abrimos a versão atual (v${current}).`
  if (typeof v === "number") return `${subject} foi ${saved} por outra versão do printbench (v${v}). ${only}`
  const field = v === undefined ? "ausente" : `inválido: ${JSON.stringify(v)}`
  return `${subject} não diz com qual versão do printbench foi ${saved} (campo "version" ${field}). ${only}`
}

const unstableFormatMessage = (detail: string) =>
  `Esta peça está no formato v${PART_SNAPSHOT_VERSION}, que ainda está mudando, e não pôde ser aberta (provavelmente foi salva por uma versão anterior do printbench em desenvolvimento). Detalhe: ${detail}`

export function decodePartSnapshot(raw: unknown, options: { path?: string } = {}): PartSnapshot {
  const path = options.path ?? "peça"
  const prefix = options.path ? `${options.path}: ` : ""
  if (!isPlainObject(raw)) throw new DecodeError(`${path}: não é uma peça salva (esperava um objeto).`)
  if (raw.version !== PART_SNAPSHOT_VERSION) throw new DecodeError(prefix + otherVersionMessage(raw.version, PART_SNAPSHOT_VERSION, "Esta peça", "salva"))
  try {
    return decodeCurrent(raw, path)
  } catch (e) {
    // Over budget is not an older format: say so.
    if (e instanceof BudgetError) throw new BudgetError(`${prefix}Esta peça passa da capacidade de cálculo do printbench e não foi aberta. Detalhe: ${e.message}`)
    if (e instanceof DecodeError) throw new DecodeError(prefix + unstableFormatMessage(e.message))
    throw e
  }
}

function decodeCurrent(data: Record<string, unknown>, path: string): PartSnapshot {
  const kind = data.kind
  if (!PART_KINDS.includes(kind as StoredPart["kind"])) throw new DecodeError(`${path}.kind: tipo de peça desconhecido (${JSON.stringify(kind)}).`)
  if (data.params === undefined) throw new DecodeError(`${path}.params: parâmetros ausentes.`)
  const spec: StoredPart =
    kind === "bin"
      ? { kind: "bin", params: decodeBinParams(data.params, `${path}.params`) }
      : kind === "lid"
        ? { kind: "lid", params: decodeLidParams(data.params, `${path}.params`) }
        : kind === "drawers"
          ? { kind: "drawers", params: decodeDrawersParams(data.params, `${path}.params`) }
          : { kind: "baseplate", params: decodeBaseplateParams(data.params, `${path}.params`) }
  if (typeof data.name !== "string") throw new DecodeError(`${path}.name: esperava um texto.`)
  const createdAt = data.createdAt
  if (typeof createdAt !== "string" || Number.isNaN(Date.parse(createdAt))) throw new DecodeError(`${path}.createdAt: data inválida (${JSON.stringify(createdAt)}).`)
  return {
    version: PART_SNAPSHOT_VERSION,
    ...spec,
    name: cleanName(data.name) || shortPartName(spec),
    createdAt: new Date(createdAt).toISOString(),
  }
}
