// Decoding refuses any other version and any schema mismatch: no defaults, no migrations (the format stays at v0).
import { message, type Message } from "@/shared/message"
import { BudgetError, DecodeError } from "@/tools/gridfinity/core/errors"
import { decodeError, pathMessage, subPath, type DecodePath, decodeBaseplateParams, decodeBinParams, decodeDrawersParams, decodeLidParams } from "./schema"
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

/** "Esta peça foi salva por outra versão…" or the same for a set. */
export function otherVersionMessage(v: unknown, current: number, subject: "part" | "set"): Message {
  if (typeof v === "number") return message(`gridfinity.project.version.${subject}.other`, { version: String(v), current: String(current) })
  if (v === undefined) return message(`gridfinity.project.version.${subject}.missing`, { current: String(current) })
  return message(`gridfinity.project.version.${subject}.invalid`, { value: String(JSON.stringify(v)), current: String(current) })
}

/** A set's entry passes its own root, e.g. "Item 2, peça". */
export function decodePartSnapshot(raw: unknown, options: { path?: DecodePath } = {}): PartSnapshot {
  const path: DecodePath = options.path ?? { root: "part", rest: "" }
  const prefix: Message[] = options.path ? [pathMessage(options.path)] : []
  if (!isPlainObject(raw)) throw decodeError(path, message("gridfinity.project.decode.notSnapshot"))
  if (raw.version !== PART_SNAPSHOT_VERSION) throw new DecodeError([...prefix, otherVersionMessage(raw.version, PART_SNAPSHOT_VERSION, "part")])
  try {
    return decodeCurrent(raw, path)
  } catch (e) {
    // Over budget is not an older format: say so.
    if (e instanceof BudgetError) throw new BudgetError([...prefix, message("gridfinity.project.snapshot.overBudget"), ...e.messages])
    if (e instanceof DecodeError) throw new DecodeError([...prefix, message("gridfinity.project.snapshot.unstable", { version: String(PART_SNAPSHOT_VERSION) }), ...e.messages])
    throw e
  }
}

function decodeCurrent(data: Record<string, unknown>, path: DecodePath): PartSnapshot {
  const kind = data.kind
  if (!PART_KINDS.includes(kind as StoredPart["kind"])) throw decodeError(subPath(path, ".kind"), message("gridfinity.project.decode.unknownKind", { value: String(JSON.stringify(kind)) }))
  if (data.params === undefined) throw decodeError(subPath(path, ".params"), message("gridfinity.project.decode.noParams"))
  const spec: StoredPart =
    kind === "bin"
      ? { kind: "bin", params: decodeBinParams(data.params, subPath(path, ".params")) }
      : kind === "lid"
        ? { kind: "lid", params: decodeLidParams(data.params, subPath(path, ".params")) }
        : kind === "drawers"
          ? { kind: "drawers", params: decodeDrawersParams(data.params, subPath(path, ".params")) }
          : { kind: "baseplate", params: decodeBaseplateParams(data.params, subPath(path, ".params")) }
  if (typeof data.name !== "string") throw decodeError(subPath(path, ".name"), message("gridfinity.project.decode.nameText"))
  const createdAt = data.createdAt
  if (typeof createdAt !== "string" || Number.isNaN(Date.parse(createdAt))) throw decodeError(subPath(path, ".createdAt"), message("gridfinity.project.decode.date", { value: String(JSON.stringify(createdAt)) }))
  return {
    version: PART_SNAPSHOT_VERSION,
    ...spec,
    name: cleanName(data.name) || shortPartName(spec),
    createdAt: new Date(createdAt).toISOString(),
  }
}
