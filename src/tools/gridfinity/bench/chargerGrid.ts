import type { Grid, PlugType } from "../chargers/core/grid"

export const types: PlugType[] = ["br10", "br20", "eu", "us", "b", "jp"]

export function chargerGrid(side: number): Grid {
  return {
    columns: side,
    rows: side,
    clearance: 0.35,
    footStyle: "solid",
    cells: Array.from({ length: side * side }, (_, i) => ({
      type: types[i % types.length],
      turn: ((Math.floor(i / side) + 1) % 8) / 2,
    })),
  }
}
