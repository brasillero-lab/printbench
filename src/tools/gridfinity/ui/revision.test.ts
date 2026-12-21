import { describe, expect, it } from "vitest"

import { DEFAULT_BIN } from "@/tools/gridfinity/core/bin"
import { acceptPreview } from "@/shared/ui/previewSequence"
import { freezeSnapshot, revisionOf } from "./revision"

describe("editor revisions (P1a)", () => {
  it("each new part object is the next revision, the same object keeps its own", () => {
    const a = { kind: "bin", params: DEFAULT_BIN }
    const b = { kind: "bin", params: { ...DEFAULT_BIN, cellsX: 3 } }
    const ra = revisionOf(a)
    const rb = revisionOf(b)
    expect(rb).toBeGreaterThan(ra)
    expect(revisionOf(a)).toBe(ra)
    // Equal parameters in a new object get a new revision: the old certification does not carry over.
    expect(revisionOf({ ...a })).toBeGreaterThan(rb)
  })

  it("an export snapshot is a frozen deep copy: later edits never reach it", () => {
    const params = { ...DEFAULT_BIN, layout: { kind: "leaf" as const } }
    const part = { kind: "bin", params }
    const snap = freezeSnapshot(part)
    expect(snap).toEqual(part)
    expect(snap).not.toBe(part)
    expect(Object.isFrozen(snap.params.layout)).toBe(true)
    expect(() => {
      ;(snap.params as { cellsX: number }).cellsX = 9
    }).toThrow()
    params.cellsX = 5
    expect(snap.params.cellsX).toBe(DEFAULT_BIN.cellsX)
  })

  it("late replies: only the current revision counts, except a newer intermediate result during a drag of the same part", () => {
    expect(acceptPreview({ revision: 3, ok: true }, { shown: 2, current: 3 })).toBe(true)
    expect(acceptPreview({ revision: 3, ok: true }, { shown: 2, current: 4 })).toBe(false)
    expect(acceptPreview({ revision: 3, ok: true }, { shown: 2, current: 4, dragging: true })).toBe(true)
    expect(acceptPreview({ revision: 2, ok: true }, { shown: 3, current: 4, dragging: true })).toBe(false)
    expect(acceptPreview({ revision: 3, ok: false }, { shown: 2, current: 3 })).toBe(true)
    expect(acceptPreview({ revision: 2, ok: false }, { shown: 1, current: 3, dragging: true })).toBe(false)
  })
})
