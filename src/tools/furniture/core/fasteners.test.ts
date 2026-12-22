import { expect, it } from "vitest"
import {
  applyMount,
  assembly,
  lengthText,
  matchingThread,
  screwName,
  selectThread,
} from "./fasteners"
import { defaults, validate, suggestedLength } from "./params"
import { text, thrown } from "./testText"

it("reports actual penetration and the room left in the blind hole", () => {
  expect(assembly(defaults)).toMatchObject({
    entry: 10,
    gap: 2,
    issue: undefined,
  })
  const short = { ...defaults, panel: 25 }
  expect(text(assembly(short).issue)).toMatch(/substrato/)
  expect(suggestedLength(short)).toBe(35)
  const longer = { ...defaults, directLength: 27 }
  expect(assembly(longer)).toMatchObject({ entry: 12, boreDepth: 14, gap: 2 })
  expect(assembly({ ...longer, panel: 18 })).toMatchObject({
    entry: 9,
    boreDepth: 11,
  })
  expect(
    text(validate({ ...defaults, directLength: 50, panel: 0 }).boreDepth)
  ).toMatch(/40 mm/)
  expect(suggestedLength({ ...defaults, directLength: 50, panel: 0 })).toBe(10)
})

it("distinguishes the machine thread from the plastic profile even with the same pilot", () => {
  const auto = selectThread(defaults, "Ø 4")
  expect(matchingThread(auto)).toBe("Ø 4")
  expect(auto.pilotDiameter).toBe(3.3)
  expect(screwName(auto)).toBe("Ø 4 × 25 mm")
  expect(
    thrown(() => selectThread({ ...defaults, mounting: "insert" }, "Ø 4"))
  ).toMatch(/máquina/)
})
it("uses whole sixteenths without rounding the length used for assembly", () => {
  const p = selectThread({ ...defaults, directLength: 25.4 }, "#6-32")
  expect(assembly(p)).toMatchObject({ boreDepth: 12.4, gap: 2 })
  expect(suggestedLength(p)).toBe(22.225)
  expect(lengthText(22.225, true)).toBe("7/8″")
  expect(lengthText(31.75, true)).toBe("1 1/4″")
  expect(screwName(p)).toBe("#6-32 × 1″")
})
it("keeps the relief below an insert separate from the length of the screw", () => {
  const p = selectThread({ ...defaults, mounting: "insert" }, "#8-32")
  expect(assembly(p).boreDepth).toBe(7)
  expect(text(assembly({ ...p, insertLength: 19 }).issue)).toMatch(/fim do inserto/)
  expect(assembly({ ...p, insertLength: 22.225 })).toMatchObject({
    boreDepth: 8.225,
    gap: 1,
  })
  expect(suggestedLength(p)).toBe(20.6375)
  expect(assembly({ ...p, insertLength: 20.6375 })).toMatchObject({
    gap: 1.3625,
    issue: undefined,
  })
})
it("commits a selected mounting without overwriting the other one with abandoned input", () => {
  const p = { ...defaults, directLength: 23, pilotDiameter: 3.1 }
  expect(applyMount(p, { ...p })).toBe(p)
  const edited = selectThread(
    {
      ...p,
      mounting: "insert",
      panel: 17,
      directLength: -1,
      pilotDiameter: 3,
      insertLength: 24,
    },
    "M3"
  )
  expect(applyMount(p, edited)).toMatchObject({
    directLength: 23,
    pilotDiameter: 3.1,
    panel: 17,
    mounting: "insert",
    insertThread: "M3",
    insertLength: 24,
  })
})
it("rejects a 12 mm bore if the arm bends before there is enough wall left", () => {
  const p = selectThread(defaults, "#8-32")
  expect(validate(p)).toEqual({})
  expect(text(validate({ ...p, thickness: 14.5 }).boreDepth)).toMatch(/curva/)
})

it("uses the entire screw length without a panel, including short insert screws", () => {
  const p = { ...defaults, panel: 0 }
  expect(suggestedLength(p)).toBe(10)
  const m4 = selectThread({ ...p, mounting: "insert" }, "M4")
  expect(suggestedLength(m4)).toBe(5)
  expect(assembly({ ...m4, insertLength: 5 })).toMatchObject({
    entry: 5,
    gap: 1,
    issue: undefined,
  })
  expect(suggestedLength(selectThread(m4, "#8-32"))).toBe(6.35)
})
