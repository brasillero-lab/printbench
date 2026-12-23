import { describe, expect, it } from "vitest"
import { catalogs, messageText } from "@/i18n/testing"
import { fieldLabel, setLabel } from "./messages"
import { SET_FIELDS } from "./setFields"

describe("value repair labels", () => {
  it("every listed field has a label in each language, and nothing else does", () => {
    for (const locale of ["pt-BR", "en"] as const) {
      const set = catalogs[locale].gridfinity.repairs.set as Record<string, Record<string, string>>
      for (const [part, fields] of Object.entries(SET_FIELDS)) expect(Object.keys(set[part]).sort()).toEqual([...fields].sort())
    }
  })

  it("names the field and the formatted value, in either language; an unlabelled field shows its name", () => {
    expect(messageText(setLabel("bin", "wallThickness", "1,2 mm"))).toBe("Usar espessura da parede de 1,2 mm")
    expect(messageText(setLabel("bin", "wallThickness", "1,2 mm"), "en")).toBe("Set wall thickness to 1,2 mm")
    expect(messageText(setLabel("baseplate", "bedWidth", "200 mm"))).toBe("Usar bedwidth de 200 mm")
  })

  it("field labels follow the sizing mode and the language", () => {
    expect(messageText(fieldLabel({ part: "baseplate", field: "cellsX" }, "drawer"))).toBe("Colunas")
    expect(messageText(fieldLabel({ part: "baseplate", field: "cellsX" }, "drawer"), "en")).toBe("Columns")
    expect(messageText(fieldLabel({ part: "project", field: "bedWidth" }))).toBe("bedWidth")
  })
})
