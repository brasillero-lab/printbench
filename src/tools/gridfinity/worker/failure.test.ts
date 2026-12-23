import { describe, expect, it } from "vitest"
import en from "../../../../messages/en/shared.json"
import ptBR from "../../../../messages/pt-BR/shared.json"
import { IntegrityError } from "@/shared/geometry/mesh"
import { message, type MessageKey } from "@/shared/message"
import { listText } from "@/tools/gridfinity/core/textTesting"
import { objectMessage } from "./failure"

const object = { role: "body", name: "Caixa 1×1×3" } as const

describe("objectMessage", () => {
  it("shows a shared integrity check as one sentence in each language", () => {
    const e = new IntegrityError("worker.mesh.closed", message("shared.integrity.meshClosed"))
    expect(listText(objectMessage(object, e))).toBe("Não foi possível gerar “Caixa 1×1×3”: a malha não ficou fechada.")
    expect(listText(objectMessage(object, e), "en")).toBe("Couldn’t generate “Caixa 1×1×3”: the mesh is not closed.")
    const status = new IntegrityError("worker.solid.status", message("shared.integrity.solidStatus", { status: "NotManifold" }))
    expect(listText(objectMessage(object, status))).toBe("Não foi possível gerar “Caixa 1×1×3”: o motor de geometria recusou a construção (NotManifold).")
  })

  it("has the sentence of every shared integrity check", () => {
    // `degenerate` is an export warning, never thrown.
    for (const name of Object.keys(ptBR.integrity).filter((k) => k !== "degenerate") as (keyof typeof ptBR.integrity)[]) {
      const list = objectMessage(object, new IntegrityError("rule", message(`shared.integrity.${name}` as MessageKey, { status: "X" })))
      expect(listText(list)).toContain(ptBR.integrity[name].replace("{status}", "X"))
      expect(listText(list, "en")).toContain(en.integrity[name].replace("{status}", "X"))
    }
  })

  it("keeps foreign text as it came, closed by one period", () => {
    expect(listText(objectMessage(object, new Error("boom.")))).toBe("Não foi possível gerar “Caixa 1×1×3”: boom.")
  })
})
