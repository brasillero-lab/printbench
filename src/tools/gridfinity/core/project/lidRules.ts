import { recessDepth } from "@/tools/gridfinity/core/bin"
import { DEFAULT_MIN_WALL } from "@/tools/gridfinity/core/conventions"
import { DEFAULT_LID, hasWholeCell, lidDimensionChecks, lidFootWall, lidMagnetChecks, type LidParams } from "@/tools/gridfinity/core/lid"
import { FOOT_HEIGHT } from "@/tools/gridfinity/core/spec"
import type { Availability, Diagnostic, RepairCandidate, Rule } from "./diagnostics"
import { ALL, kept, labelled, lidFields, lidOf, lidPatch, lidValue, moves, type LidField, type Move } from "./baseKit"

type Out = { diagnostics: Diagnostic[]; candidates: RepairCandidate[] }

const dimensionsRule: Rule = {
  id: "lid.dimensions",
  kinds: ["lid"],
  scopes: ALL,
  requires: ["project.preflight"],
  evaluate: (i) => {
    const p = lidOf(i)
    const o: Out = { diagnostics: [], candidates: [] }
    const floorUp = (d: Diagnostic, ok: (q: LidParams) => boolean) => o.candidates.push(...moves(d, p, "lid", ok, ok, [["floorTop", "up", p.floorTop, p.floorTop + 30]] as Move<LidParams>[]))
    for (const c of lidDimensionChecks(p)) {
      // Id and fields come from the validation, never from the translated text.
      const d = kept("lid.dimensions", c.id, c.text, lidFields(...c.fields))
      o.diagnostics.push(d)
      if (c.id === "footDivision") o.candidates.push(lidValue(d, "footDivision", 1, ""))
      else if (c.id === "cells") {
        const k = [1, 2, 3, 4].includes(p.footDivision) ? p.footDivision : 1
        const snap = (v: number) => (Number.isFinite(v) ? Math.max(1, Math.round(v * k)) / k : 1)
        o.candidates.push(labelled(d, `lid.cells=${snap(p.cellsX)}x${snap(p.cellsY)}`, { key: "base.repair.cells", values: { x: snap(p.cellsX), y: snap(p.cellsY) } }, lidPatch({ cellsX: snap(p.cellsX), cellsY: snap(p.cellsY) })))
      } else if (c.id === "footStyle") o.candidates.push(lidValue(d, "footStyle", "solid"))
      else if (c.id === "recessFoot") {
        if (Number.isInteger(p.cellsX) && Number.isInteger(p.cellsY)) o.candidates.push(labelled(d, "lid.footDivision=1", { key: "base.repair.wholeFeet" }, lidPatch({ footDivision: 1 })))
        o.candidates.push(lidValue(d, "footStyle", "solid"))
      } else if (c.id === "recessRoof") {
        floorUp(d, (q) => q.floorTop - recessDepth(q) >= DEFAULT_MIN_WALL - 1e-9)
        o.candidates.push(lidValue(d, "footStyle", "solid"))
      } else if (c.id === "top") o.candidates.push(lidValue(d, "top", "receiver"))
      else if (c.id.startsWith("value.")) {
        const field = c.fields[0] as LidField
        o.candidates.push(lidValue(d, field, DEFAULT_LID[field] as number))
      } else if (c.id === "flatTop") floorUp(d, (q) => q.floorTop - FOOT_HEIGHT >= DEFAULT_MIN_WALL - 1e-9)
      else if (c.id === "profileStart") o.candidates.push(lidValue(d, "profileStart", DEFAULT_LID.profileStart))
      else if (c.id === "topTruncation") o.candidates.push(lidValue(d, "topTruncation", DEFAULT_LID.topTruncation))
      else if (c.id === "floor") o.candidates.push(lidValue(d, "floorTop", DEFAULT_LID.floorTop))
      else if (c.id === "subFloor") {
        floorUp(d, (q) => q.floorTop - FOOT_HEIGHT >= DEFAULT_MIN_WALL - 1e-9)
        if (Number.isInteger(p.cellsX) && Number.isInteger(p.cellsY)) o.candidates.push(labelled(d, "lid.footDivision=1", { key: "base.repair.wholeFeet" }, lidPatch({ footDivision: 1 })))
      } else floorUp(d, (q) => lidFootWall(q) >= DEFAULT_MIN_WALL - 1e-9)
    }
    return o
  },
}

const magnetsRule: Rule = {
  id: "lid.magnets",
  kinds: ["lid"],
  scopes: ALL,
  requires: ["lid.dimensions"],
  evaluate: (i) => {
    const p = lidOf(i)
    const o: Out = { diagnostics: [], candidates: [] }
    const ok = (q: LidParams) => lidMagnetChecks(q).length === 0
    for (const c of lidMagnetChecks(p)) {
      const d = kept("lid.magnets", c.id, c.text, lidFields(...c.fields))
      o.diagnostics.push(d)
      if (c.id === "depth") o.candidates.push(lidValue(d, "magnetDepth", DEFAULT_LID.magnetDepth))
      else o.candidates.push(...moves(d, p, "lid", ok, ok, [["magnetDepth", "down", 0, p.magnetDepth], ["floorTop", "up", p.floorTop, p.floorTop + 30]] as Move<LidParams>[]))
      if (c.id === "recess") o.candidates.push(lidValue(d, "footStyle", "solid"))
    }
    return o
  },
}

const lidAvailability: Rule = {
  id: "lid.availability",
  kinds: ["lid"],
  scopes: [],
  requires: ["project.preflight"],
  evaluate: (i) => {
    const p = lidOf(i)
    const a: Record<string, Availability> = {}
    if (p.top === "flat") a["lid.magnets"] = { state: "dormant", reason: { key: "base.availability.lidFlat" } }
    else if (!hasWholeCell(p)) a["lid.magnets"] = { state: "unavailable", reason: { key: "base.availability.lidNoWholeCell" } }
    return { availability: a }
  },
}

export const LID_RULES: readonly Rule[] = [dimensionsRule, magnetsRule, lidAvailability]
