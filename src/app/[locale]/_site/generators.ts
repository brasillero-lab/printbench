import { catalogText, isBeta, type Piece } from "../_library/library"

/** JSON Schema of what `describeGenerator` returns, for the agent tools in the page and on the server. */
export const generatorProperties = {
  name: { type: "string" },
  system: { type: "string" },
  description: { type: "string" },
  beta: { type: "boolean", description: "The fit is still being tested." },
}

export const describeGenerator = (piece: Piece, { systemName, label, description }: ReturnType<typeof catalogText>) => ({
  name: label(piece),
  system: systemName(piece.tool),
  description: description(piece),
  beta: isBeta(piece),
})
