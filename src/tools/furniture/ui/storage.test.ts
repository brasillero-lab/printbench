import { expect, it } from "vitest"
import { defaults } from "../core/params"
import { decode } from "./storage"

it("keeps both sets of hole measurements, refusing incomplete or unknown drafts", () => {
  const p = {
    ...defaults,
    mounting: "insert",
    pilotDiameter: 3.4,
    socketDiameter: 5.2,
  }
  expect(decode(JSON.stringify({ v: 5, ...p }))).toEqual(p)
  expect(decode(JSON.stringify({ v: 5, ...p, panel: 0 }))).toEqual({
    ...p,
    panel: 0,
  })
  for (const override of [
    { v: 4 },
    { v: 6 },
    { insertThread: "Ø 4" },
    { panel: null },
    { panel: -1 },
    { edge: 1 },
    { chamfer: undefined },
    { fillet: null },
    { height: undefined },
    { socketDepth: null },
    { mounting: "other" },
    { extra: 3 },
  ]) {
    expect(decode(JSON.stringify({ v: 5, ...p, ...override }))).toBeUndefined()
  }
  expect(decode("{")).toBeUndefined()
})
