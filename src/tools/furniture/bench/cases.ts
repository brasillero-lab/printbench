import { defaults, type Pull } from "../core/params"

export const large: Pull = {
  ...defaults,
  spacing: 320,
  height: 32,
  depth: 60,
  thickness: 24,
  angle: 20,
  taper: 10,
  radius: 16,
  mounting: "insert",
  socketDiameter: 9,
  insertLength: 28,
}

export const assembled: Pull = {
  ...large,
  insertThread: "M2",
  insertLength: 50,
  panel: 40,
  socketDiameter: 3.2,
}
