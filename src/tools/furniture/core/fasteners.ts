import { formatMm, formatNumber } from "@/shared/format"
import { message } from "@/shared/message"
import { MessageError } from "@/shared/errors"
import type { Pull } from "./params"

// Pilot diameters for tapping, or starting sizes for thread-forming screws in plastic.
function metric(
  diameter: number,
  pitch: number,
  pilotDiameter: number,
  pilotDepth: number,
  auto = false
) {
  return { diameter, pitch, pilotDiameter, pilotDepth, auto, tpi: 0 }
}
function inch(
  diameter: number,
  tpi: number,
  pilotDiameter: number,
  pilotDepth: number,
  auto = false
) {
  return {
    ...metric(diameter, 25.4 / tpi, pilotDiameter, pilotDepth, auto),
    tpi,
  }
}
export const screws = {
  M2: metric(2, 0.4, 1.6, 8),
  M3: metric(3, 0.5, 2.5, 10),
  M4: metric(4, 0.7, 3.3, 12),
  M5: metric(5, 0.8, 4.2, 11),
  "#4-40": inch(2.8448, 40, 2.26, 8),
  "#6-32": inch(3.5052, 32, 2.705, 10),
  "#8-32": inch(4.1656, 32, 3.454, 12),
  "#10-24": inch(4.826, 24, 3.797, 11),
  "Ø 2": metric(2, 1.35, 1.5, 8, true),
  "Ø 3": metric(3, 1.5, 2.4, 10, true),
  "Ø 4": metric(4, 1.75, 3.3, 12, true),
  "Ø 5": metric(5, 2.2, 3.9, 11, true),
  // The inch series uses the larger pilot for brittle plastic.
  "#4-20": inch(3.12, 20, 2.692, 8, true),
  "#6-19": inch(3.63, 19, 3.251, 10, true),
  "#8-16": inch(4.55, 16, 4.013, 11, true),
  "#10-14": inch(5.28, 14, 4.699, 10, true),
}
export type Thread = keyof typeof screws
export const threads = Object.keys(screws) as Thread[]
export const defaultThread = "M4"

export const inserts = {
  M2: { diameter: 3.6, length: 3, bore: 3.2, wall: 1.3 },
  M3: { diameter: 4.6, length: 5.7, bore: 4, wall: 1.6 },
  M4: { diameter: 6.3, length: 4, bore: 5.7, wall: 2.1 },
  M5: { diameter: 7.1, length: 5.8, bore: 6.5, wall: 2.6 },
  "#4-40": { diameter: 4.6, length: 5.7, bore: 4, wall: 1.6 },
  "#6-32": { diameter: 5.4, length: 7.1, bore: 4.8, wall: 1.8 },
  "#8-32": { diameter: 6.3, length: 4.7, bore: 5.7, wall: 2.1 },
  "#10-24": { diameter: 7.1, length: 9.5, bore: 6.5, wall: 2.6 },
}
export type InsertThread = keyof typeof inserts
export function hasInsert(t: Thread): t is InsertThread {
  return Object.hasOwn(inserts, t)
}

export const defaultHoles = {
  pilotDiameter: screws.M4.pilotDiameter,
  socketDiameter: inserts.M4.bore,
}

export interface Hardware {
  directThread: Thread
  insertThread: InsertThread
  directLength: number
  insertLength: number
  panel: number
}
export const defaultHardware: Hardware = {
  directThread: "M4",
  insertThread: "M4",
  directLength: 25,
  insertLength: 20,
  panel: 15,
}
export const threadOf = (p: Pull) =>
  p.mounting === "direct" ? p.directThread : p.insertThread
export const lengthKey = (p: Pull) =>
  p.mounting === "direct" ? "directLength" : "insertLength"
export const boreKey = (p: Pull) =>
  p.mounting === "direct" ? "pilotDiameter" : "socketDiameter"

export function selectThread(p: Pull, thread: Thread): Pull {
  if (p.mounting === "insert") {
    if (!hasInsert(thread))
      throw new MessageError(message("furniture.validation.insertNeedsMachineThread"))
    return { ...p, insertThread: thread, socketDiameter: inserts[thread].bore }
  }
  return {
    ...p,
    directThread: thread,
    pilotDiameter: screws[thread].pilotDiameter,
  }
}
export function matchingThread(p: Pull) {
  const thread = threadOf(p),
    preset = selectThread(p, thread)
  return p[boreKey(p)] === preset[boreKey(p)] ? thread : undefined
}

export function series(auto: boolean, imperial: boolean) {
  return threads.filter(
    (t) => screws[t].auto === auto && Boolean(screws[t].tpi) === imperial
  )
}

export function lengthText(mm: number, imperial: boolean) {
  if (!imperial) return formatMm(mm)
  const ticks = Math.round((mm * 16) / 25.4)
  if (Math.abs((ticks * 25.4) / 16 - mm) > 1e-6)
    return formatNumber(mm / 25.4, 4) + "″"
  let n = ticks % 16,
    d = 16
  while (n && n % 2 === 0) {
    n /= 2
    d /= 2
  }
  return (
    [Math.floor(ticks / 16) || "", n ? n + "/" + d : ""]
      .filter(Boolean)
      .join(" ") + "″"
  )
}

export function screwName(p: Pull) {
  const t = threadOf(p)
  return t + " × " + lengthText(p[lengthKey(p)], !!screws[t].tpi)
}

export function assembly(p: Pull) {
  const entry = +(p[lengthKey(p)] - p.panel).toFixed(6)
  const insert = p.mounting === "insert" ? inserts[p.insertThread] : undefined
  // The insert needs room for displaced plastic. A longer screw also needs clearance at its tip.
  const boreDepth = insert
    ? Math.max(Math.ceil(insert.length + 2), +(entry + 1).toFixed(6))
    : +(Math.max(0, entry) + 2).toFixed(6)
  const issue =
    entry <= 0
      ? message("furniture.validation.screwShort")
      : insert && entry < insert.length
        ? message("furniture.validation.screwBeforeInsertEnd")
        : undefined
  return {
    entry,
    boreDepth,
    gap: +(boreDepth - entry).toFixed(6),
    insert,
    issue,
  }
}

export function lengthRange(imperial: boolean) {
  return { min: 2, max: imperial ? 32 : 50, step: imperial ? 25.4 / 16 : 1 }
}

// Only the selected mounting is committed. Edits to the other one may be incomplete.
export function applyMount(initial: Pull, draft: Pull): Pull {
  const { mounting, panel } = draft
  const next = {
    ...initial,
    mounting,
    panel,
    [boreKey(draft)]: draft[boreKey(draft)],
    [lengthKey(draft)]: draft[lengthKey(draft)],
    [mounting === "direct" ? "directThread" : "insertThread"]: threadOf(draft),
  }
  return (Object.keys(initial) as (keyof Pull)[]).every(
    (key) => initial[key] === next[key]
  )
    ? initial
    : next
}
