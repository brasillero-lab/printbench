import type { Grid, PlugType } from "../chargers/core/grid"

export const types: PlugType[] = ["br10", "br20", "eu", "us", "b", "jp"]

/** Notches, holes and grooves together: nearly every cell has its own outline. */
export function carvedGrid(side: number): Grid {
  const grid = chargerGrid(side)
  return {
    ...grid,
    footStyle: "recessed",
    grooves: true,
    cells: grid.cells.map((cell, i) =>
      (i % side) % 3 === 1 && Math.floor(i / side) % 3 === 1
        ? { ...cell, off: true }
        : cell
    ),
  }
}

export function chargerGrid(side: number): Grid {
  return {
    columns: side,
    rows: side,
    clearance: 0.35,
    footStyle: "solid",
    grooves: false,
    cells: Array.from({ length: side * side }, (_, i) => ({
      type: types[i % types.length],
      turn: ((Math.floor(i / side) + 1) % 8) / 2,
    })),
  }
}
