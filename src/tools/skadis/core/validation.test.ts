import { describe, expect, it } from "vitest"

import { messageText } from "@/i18n/testing"
import { DEFAULT_BED_AREA } from "@/shared/bed/bedArea"
import { planTestSet } from "./layout"
import { DEFAULT_CUP, DEFAULT_FIT, DEFAULT_HOOK, DEFAULT_SHELF, type Accessory, type ShelfSettings } from "./params"
import { exportIssues as exportIssueMessages, testSetIssues as testSetIssueMessages, validateAccessory, type Issue } from "./validation"

// Issues with their pt-BR text, as the editor shows them.
const shown = (issues: Issue[]) => issues.map((i) => ({ ...i, message: messageText(i.message) }))
const exportIssues = (...args: Parameters<typeof exportIssueMessages>) => shown(exportIssueMessages(...args))
const testSetIssues = (...args: Parameters<typeof testSetIssueMessages>) => shown(testSetIssueMessages(...args))
const first = (acc: Accessory) => shown(validateAccessory(acc))[0]

describe("validation refuses with pt-BR messages", () => {
  it("accepts every default", () => {
    for (const acc of [
      { kind: "hook", fit: DEFAULT_FIT, hook: DEFAULT_HOOK },
      { kind: "cup", fit: DEFAULT_FIT, cup: DEFAULT_CUP },
      { kind: "shelf", fit: DEFAULT_FIT, shelf: DEFAULT_SHELF },
      { kind: "test", fit: DEFAULT_FIT },
    ] satisfies Accessory[]) {
      expect(exportIssues(acc, DEFAULT_BED_AREA)).toEqual([])
    }
  })

  it("shared fit ranges", () => {
    expect(first({ kind: "test", fit: { ...DEFAULT_FIT, thickness: 6 } })).toEqual({
      field: "fit.thickness",
      severity: "error",
      message: "A espessura do painel deve ficar entre 4,5 e 5,8 mm.",
    })
    expect(first({ kind: "test", fit: { ...DEFAULT_FIT, tongueWidth: 4.9 } })).toEqual({
      field: "fit.tongueWidth",
      severity: "error",
      message: "A largura da língua deve ficar entre 4,3 e 4,8 mm.",
    })
    expect(first({ kind: "test", fit: { ...DEFAULT_FIT, clearance: 0.1 } })).toEqual({
      field: "fit.clearance",
      severity: "error",
      message: "A folga do pé deve ficar entre 0,2 e 0,7 mm.",
    })
    expect(first({ kind: "test", fit: { ...DEFAULT_FIT, clearance: Number.NaN } })?.message).toBe("A folga do pé: informe um número.")
  })

  it("hook: the tip needs room in front of the plate", () => {
    expect(first({ kind: "hook", fit: DEFAULT_FIT, hook: { reach: 15, tipHeight: 10, armThickness: 10 } })).toEqual({
      field: "hook.reach",
      severity: "error",
      message: "Com braço de 10 mm, o alcance precisa ser de pelo menos 18 mm para sobrar 5 mm entre o encosto e a ponta.",
    })
    expect(first({ kind: "hook", fit: DEFAULT_FIT, hook: { reach: 18, tipHeight: 10, armThickness: 10 } })).toBeUndefined()
    expect(first({ kind: "hook", fit: DEFAULT_FIT, hook: { ...DEFAULT_HOOK, reach: 70 } })?.message).toBe("O alcance deve ficar entre 15 e 65 mm.")
  })

  it("cup: both tongue roots on the flat back wall", () => {
    // 40 + 4,5 + 2 × 8 = 60,5.
    expect(first({ kind: "cup", fit: DEFAULT_FIT, cup: { ...DEFAULT_CUP, width: 60, cornerRadius: 8 } })).toEqual({
      field: "cup.width",
      severity: "error",
      message: "Com cantos de 8 mm, o pote precisa de pelo menos 60,5 mm de largura para as duas línguas (a 40 mm) caberem na parede reta de trás.",
    })
    expect(first({ kind: "cup", fit: DEFAULT_FIT, cup: { ...DEFAULT_CUP, width: 60.5, cornerRadius: 8 } })).toBeUndefined()
    expect(first({ kind: "cup", fit: DEFAULT_FIT, cup: { ...DEFAULT_CUP, wall: 4 } })?.message).toBe("A parede deve ficar entre 1,6 e 3,2 mm.")
  })

  it("shelf: 7,5 mm from each outer tongue centre to the edge, and only the listed spacings", () => {
    expect(first({ kind: "shelf", fit: DEFAULT_FIT, shelf: { ...DEFAULT_SHELF, width: 90 } })).toEqual({
      field: "shelf.width",
      severity: "error",
      message: "Com encaixes a 80 mm, a prateleira precisa de pelo menos 95 mm de largura (7,5 mm de material entre o centro de cada encaixe e a borda).",
    })
    expect(first({ kind: "shelf", fit: DEFAULT_FIT, shelf: { ...DEFAULT_SHELF, width: 95 } })).toBeUndefined()
    // Untyped input, as from an old or edited save.
    const shelf: ShelfSettings = JSON.parse(JSON.stringify({ ...DEFAULT_SHELF, spacing: 60 }))
    const odd: Accessory = { kind: "shelf", fit: DEFAULT_FIT, shelf }
    expect(first(odd)).toEqual({ field: "shelf.spacing", severity: "error", message: "A distância entre os encaixes deve ser 40, 80, 120 ou 160 mm." })
  })

  it("the bed area, in print orientation, produces a warning", () => {
    const bed = { bedWidth: 100, bedDepth: 100 }
    expect(exportIssues({ kind: "shelf", fit: DEFAULT_FIT, shelf: DEFAULT_SHELF }, bed)).toEqual([
      { field: "bed", severity: "warning", message: "A prateleira, em pé, ocupa 110 × 73,5 mm e não cabe na mesa de 100 × 100 mm." },
    ])
    // 75 × 68,5 fits turned or not.
    expect(exportIssues({ kind: "cup", fit: DEFAULT_FIT, cup: DEFAULT_CUP }, { bedWidth: 70, bedDepth: 80 })).toEqual([])
    expect(exportIssues({ kind: "hook", fit: DEFAULT_FIT, hook: DEFAULT_HOOK }, { bedWidth: 40, bedDepth: 40 })).toEqual([
      { field: "bed", severity: "warning", message: "O gancho, deitado de lado, ocupa 16 × 43,5 mm e não cabe na mesa de 40 × 40 mm." },
    ])
  })

  it("the test-piece set warns when larger than the bed while keeping its 3D layout", () => {
    expect(testSetIssues(DEFAULT_FIT, "width", DEFAULT_BED_AREA)).toEqual([])
    // Each piece is 24 × 22,5 on the bed: 4 × 24 + 3 × 6 = 114 in a row.
    expect(testSetIssues(DEFAULT_FIT, "width", { bedWidth: 100, bedDepth: 100 })).toEqual([
      {
        field: "bed",
        severity: "warning",
        message: "Os 4 corpos de prova lado a lado ocupam 114 × 22,5 mm e não cabem na mesa de 100 × 100 mm. Exporte só esta variante.",
      },
    ])
    const oversizedPlan = planTestSet(DEFAULT_FIT, "width", { bedWidth: 100, bedDepth: 100 })
    expect(oversizedPlan.ok).toBe(false)
    expect(oversizedPlan.items).toHaveLength(4)
    expect(oversizedPlan.size).toEqual([114, 22.5])
    // A row along y when only that fits.
    const turned = planTestSet(DEFAULT_FIT, "width", { bedWidth: 30, bedDepth: 120 })
    expect(turned.ok && turned.size).toEqual([24, 4 * 22.5 + 18])
    expect(testSetIssues(DEFAULT_FIT, "single", { bedWidth: 100, bedDepth: 100 })).toEqual([])
  })
})

describe("validation messages follow the language", () => {
  it("reads in English", () => {
    const en = (issue: Issue | undefined) => issue && messageText(issue.message, "en")
    expect(en(validateAccessory({ kind: "test", fit: { ...DEFAULT_FIT, thickness: 6 } })[0])).toBe("Pegboard thickness must be between 4,5 and 5,8 mm.")
    expect(en(validateAccessory({ kind: "hook", fit: DEFAULT_FIT, hook: { reach: 15, tipHeight: 10, armThickness: 10 } })[0])).toBe(
      "With a 10 mm arm, the reach must be at least 18 mm to leave 5 mm between the back and the tip."
    )
    expect(en(exportIssueMessages({ kind: "shelf", fit: DEFAULT_FIT, shelf: DEFAULT_SHELF }, { bedWidth: 100, bedDepth: 100 })[0])).toBe(
      "The shelf, upright, takes 110 × 73,5 mm and doesn’t fit the 100 × 100 mm bed."
    )
  })
})

describe("test-piece set layout", () => {
  it("lays the four widths side by side, centred, with 6 mm between them", () => {
    const plan = planTestSet(DEFAULT_FIT, "width", DEFAULT_BED_AREA)
    expect(plan.ok).toBe(true)
    if (!plan.ok) return
    expect(plan.items.map((i) => i.fit.tongueWidth)).toEqual([4.3, 4.5, 4.6, 4.8])
    expect(plan.items.map((i) => i.at)).toEqual([
      [-45, 0],
      [-15, 0],
      [15, 0],
      [45, 0],
    ])
    expect(plan.size).toEqual([114, 22.5])
  })

  it("the clearance series keeps the width and varies the foot (0,2 … 0,7)", () => {
    const plan = planTestSet(DEFAULT_FIT, "clearance", DEFAULT_BED_AREA)
    expect(plan.ok && plan.items.map((i) => [i.fit.tongueWidth, i.fit.clearance])).toEqual([
      [4.5, 0.2],
      [4.5, 0.3],
      [4.5, 0.5],
      [4.5, 0.7],
    ])
  })
})
