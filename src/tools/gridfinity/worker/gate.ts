/** Runs before loading resources or allocating geometry; a DecodeError is a non-retryable "input" failure. */
import { message, type Message } from "@/shared/message"
import type { StoredPart } from "@/tools/gridfinity/core/project/part"
import { preflightDiagnostics } from "@/tools/gridfinity/core/project/rules"
import { DecodeError } from "@/tools/gridfinity/core/errors"
import { BASEPLATE_SCHEMA, BIN_SCHEMA, DRAWERS_SCHEMA, LID_SCHEMA, decodeError, decodeWith, type DecodePath } from "@/tools/gridfinity/core/project/schema"
import type { BuildJob, WorkerRequest } from "./protocol"

const part = (rest = ""): DecodePath => ({ root: "part", rest })
const job = (rest: string): DecodePath => ({ root: "job", rest })
const refuse = (path: DecodePath, problem: Message) => decodeError(path, problem)

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v)
const isIndexList = (v: unknown) => Array.isArray(v) && v.every((x) => Number.isInteger(x) && x >= 0)

/** A baseplate and a drawer cabinet also carry their bed. */
export function checkPartStructure(value: unknown): void {
  if (!isObject(value)) throw refuse(part(), message("gridfinity.project.decode.objectExpected"))
  const { kind, params } = value
  if (!isObject(params)) throw refuse(part(".params"), message("gridfinity.project.decode.objectExpected"))
  // The budget first (bounded: it stops at the first excess), then the schema, which measures every list before walking it.
  if (kind === "bin" || kind === "lid" || kind === "baseplate" || kind === "drawers") refuseOverBudget(value as unknown as StoredPart)
  if (kind === "bin") decodeWith(BIN_SCHEMA, params, part(".params"))
  else if (kind === "lid") decodeWith(LID_SCHEMA, params, part(".params"))
  else if (kind === "baseplate" || kind === "drawers") {
    decodeWith(kind === "baseplate" ? BASEPLATE_SCHEMA : DRAWERS_SCHEMA, params, part(".params"))
    const bed = params as Record<string, unknown>
    for (const k of ["bedWidth", "bedDepth"]) if (typeof bed[k] !== "number" || !Number.isFinite(bed[k])) throw refuse(part(`.params.${k}`), message("gridfinity.worker.gate.number"))
  } else throw refuse(part(".kind"), message("gridfinity.project.decode.unknownKind", { value: String(JSON.stringify(kind)) }))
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
  if (over.length) throw new DecodeError(over.map((d) => d.message))
}

export function checkJobStructure(req: BuildJob): void {
  checkPartStructure(req.part)
  if (req.quality !== "preview" && req.quality !== "export") throw refuse(job(".quality"), message("gridfinity.worker.gate.value", { value: String(JSON.stringify(req.quality)) }))
  if (req.variant !== undefined && req.variant !== "clipCoupon") throw refuse(job(".variant"), message("gridfinity.worker.gate.value", { value: String(JSON.stringify(req.variant)) }))
  const sel = req.select as unknown
  if (sel !== undefined) {
    if (!isObject(sel)) throw refuse(job(".select"), message("gridfinity.project.decode.objectExpected"))
    if (sel.pieces !== undefined && !isIndexList(sel.pieces)) throw refuse(job(".select.pieces"), message("gridfinity.worker.gate.indices"))
    if (sel.connectors !== undefined && !isIndexList(sel.connectors)) throw refuse(job(".select.connectors"), message("gridfinity.worker.gate.indices"))
    const band = sel.band
    if (band !== undefined && !(isObject(band) && (band.axis === "x" || band.axis === "y") && Number.isInteger(band.from) && Number.isInteger(band.to))) {
      throw refuse(job(".select.band"), message("gridfinity.worker.gate.band"))
    }
  }
}

/** encodeSet carries no part: the encoder's own gate checks its input. */
export function checkRequestStructure(req: WorkerRequest): void {
  if (req.type === "build") checkJobStructure(req)
  else if (req.type === "encode") checkPartStructure(req.part)
}
