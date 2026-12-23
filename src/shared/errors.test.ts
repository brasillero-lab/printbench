import { describe, expect, it } from "vitest"

import { messageText } from "@/i18n/testing"
import { MessageError, errorMessage, sourceText } from "./errors"
import { DEGENERATE_WARNING, IntegrityError } from "./geometry/mesh"
import { message } from "./message"

describe("errors that carry a Message", () => {
  it("keep the Message for the UI and the pt-BR text as the error message", () => {
    const e = new IntegrityError("worker.solid.status", message("shared.integrity.solidStatus", { status: "NotManifold" }))
    expect(e).toBeInstanceOf(MessageError)
    expect(e.rule).toBe("worker.solid.status")
    expect(e.message).toBe("o motor de geometria recusou a construção (NotManifold)")
    expect(messageText(e.detail)).toBe(e.message)
    expect(messageText(e.detail, "en")).toBe("the geometry kernel rejected the construction (NotManifold)")
  })

  it("show a tool's own text as written", () => {
    const e = new IntegrityError("worker.encode.closed", "a malha gravada não é fechada", "z=1")
    expect([e.message, e.instance, messageText(e.detail, "en")]).toEqual(["a malha gravada não é fechada", "z=1", "a malha gravada não é fechada"])
  })

  it("fill every argument of the source text and fall back to the key outside the shared namespace", () => {
    expect(sourceText(message("shared.fonts.notLoaded", { font: "Barlow Condensed Bold" }))).toBe("A fonte Barlow Condensed Bold ainda não foi carregada.")
    expect(sourceText(DEGENERATE_WARNING)).toBe("Malha exportada com triângulos degenerados.")
    expect(sourceText(message("app.editor.loading"))).toBe("app.editor.loading")
  })
})

describe("errorMessage", () => {
  it("shows a MessageError's Message, a foreign error's text, or the fallback", () => {
    const fallback = message("shared.worker.disposed")
    const detail = message("shared.fonts.unreadable")
    expect(errorMessage(new MessageError(detail), fallback)).toBe(detail)
    expect(errorMessage(new Error("RangeError from the kernel"), fallback)).toBe("RangeError from the kernel")
    expect(errorMessage("not an error", fallback)).toBe(fallback)
  })
})
