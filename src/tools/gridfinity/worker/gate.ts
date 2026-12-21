/** Runs before loading resources or allocating geometry; a DecodeError is a non-retryable "input" failure. */
import { formatMessage } from "@/tools/gridfinity/core/project/messages"
import type { StoredPart } from "@/tools/gridfinity/core/project/part"
import { preflightDiagnostics } from "@/tools/gridfinity/core/project/rules"
import { BASEPLATE_SCHEMA, BIN_SCHEMA, DRAWERS_SCHEMA, DecodeError, LID_SCHEMA, decodeWith } from "@/tools/gridfinity/core/project/schema"
import type { BuildJob, WorkerRequest } from "./protocol"

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v)
const isIndexList = (v: unknown) => Array.isArray(v) && v.every((x) => Number.isInteger(x) && x >= 0)

/** A baseplate and a drawer cabinet also carry their bed. */
export function checkPartStructure(part: unknown): void {
  if (!isObject(part)) throw new DecodeError("peça: esperava um objeto.")
  const { kind, params } = part
  if (!isObject(params)) throw new DecodeError(`peça.params: esperava um objeto.`)
  // The budget first (bounded: it stops at the first excess), then the schema, which measures every list before walking it.
  if (kind === "bin" || kind === "lid" || kind === "baseplate" || kind === "drawers") refuseOverBudget(part as unknown as StoredPart)
  if (kind === "bin") decodeWith(BIN_SCHEMA, params, "peça.params")
  else if (kind === "lid") decodeWith(LID_SCHEMA, params, "peça.params")
  else if (kind === "baseplate" || kind === "drawers") {
    decodeWith(kind === "baseplate" ? BASEPLATE_SCHEMA : DRAWERS_SCHEMA, params, "peça.params")
    const bed = params as Record<string, unknown>
    for (const k of ["bedWidth", "bedDepth"]) if (typeof bed[k] !== "number" || !Number.isFinite(bed[k])) throw new DecodeError(`peça.params.${k}: esperava um número.`)
  } else throw new DecodeError(`peça.kind: tipo de peça desconhecido (${JSON.stringify(kind)}).`)
}

/** A 2**32 × 1 grid never reaches a plan or a generator. */
function refuseOverBudget(part: StoredPart): void {
  let over: ReturnType<typeof preflightDiagnostics>
  try {
    over = preflightDiagnostics(part)
  } catch {
    // The schema below names the field.
    return
  }
  if (over.length) throw new DecodeError(over.map((d) => formatMessage(d.message)).join(" "))
}

export function checkJobStructure(job: BuildJob): void {
  checkPartStructure(job.part)
  if (job.quality !== "preview" && job.quality !== "export") throw new DecodeError(`trabalho.quality: valor ${JSON.stringify(job.quality)} desconhecido.`)
  if (job.variant !== undefined && job.variant !== "clipCoupon") throw new DecodeError(`trabalho.variant: valor ${JSON.stringify(job.variant)} desconhecido.`)
  const sel = job.select as unknown
  if (sel !== undefined) {
    if (!isObject(sel)) throw new DecodeError("trabalho.select: esperava um objeto.")
    if (sel.pieces !== undefined && !isIndexList(sel.pieces)) throw new DecodeError("trabalho.select.pieces: esperava índices.")
    if (sel.connectors !== undefined && !isIndexList(sel.connectors)) throw new DecodeError("trabalho.select.connectors: esperava índices.")
    const band = sel.band
    if (band !== undefined && !(isObject(band) && (band.axis === "x" || band.axis === "y") && Number.isInteger(band.from) && Number.isInteger(band.to))) {
      throw new DecodeError("trabalho.select.band: faixa inválida.")
    }
  }
}

/** encodeSet carries no part: the encoder's own gate checks its input. */
export function checkRequestStructure(req: WorkerRequest): void {
  if (req.type === "build") checkJobStructure(req)
  else if (req.type === "encode") checkPartStructure(req.part)
}
