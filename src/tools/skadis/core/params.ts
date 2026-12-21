export const SKADIS_TOOL_NAME = "Acessórios compatíveis com SKÅDIS"

/** Shared by every accessory: the user's board and how the tongue meets it (mm). */
export interface FitSettings {
  /** Board thickness T. */
  thickness: number
  tongueWidth: number
  /** Behind the board, to the foot's inner face: D = T + clearance. Not the wall distance. */
  clearance: number
}

export interface HookSettings {
  /** From the board's front face to the front of the tip. */
  reach: number
  /** Above the arm's top face. */
  tipHeight: number
  armThickness: number
}

export interface CupSettings {
  width: number
  depth: number
  height: number
  wall: number
  floor: number
  cornerRadius: number
}

export type ShelfSpacing = 40 | 80 | 120 | 160

export interface ShelfSettings {
  width: number
  depth: number
  floor: number
  /** Above the floor's top face; 0 leaves the front open. */
  lipHeight: number
  /** Between the two tongues' centres. */
  spacing: ShelfSpacing
}

export type TestSeries = "single" | "width" | "clearance"

export interface TestSettings {
  series: TestSeries
}

export type SkadisPart = "hook" | "cup" | "shelf" | "test"

export const PARTS: readonly SkadisPart[] = ["hook", "cup", "shelf", "test"]

export interface SkadisState {
  part: SkadisPart
  fit: FitSettings
  hook: HookSettings
  cup: CupSettings
  shelf: ShelfSettings
  test: TestSettings
}

export const DEFAULT_FIT: FitSettings = { thickness: 5.2, tongueWidth: 4.5, clearance: 0.3 }
export const DEFAULT_HOOK: HookSettings = { reach: 35, tipHeight: 10, armThickness: 6 }
export const DEFAULT_CUP: CupSettings = { width: 75, depth: 60, height: 70, wall: 2.4, floor: 2.8, cornerRadius: 4 }
export const DEFAULT_SHELF: ShelfSettings = { width: 110, depth: 65, floor: 4, lipHeight: 8, spacing: 80 }
export const DEFAULT_TEST: TestSettings = { series: "single" }

export const DEFAULT_STATE: SkadisState = {
  part: "hook",
  fit: DEFAULT_FIT,
  hook: DEFAULT_HOOK,
  cup: DEFAULT_CUP,
  shelf: DEFAULT_SHELF,
  test: DEFAULT_TEST,
}

/** One printable accessory with everything its geometry needs. */
export type Accessory =
  | { kind: "hook"; fit: FitSettings; hook: HookSettings }
  | { kind: "cup"; fit: FitSettings; cup: CupSettings }
  | { kind: "shelf"; fit: FitSettings; shelf: ShelfSettings }
  | { kind: "test"; fit: FitSettings }

export function accessoryOf(state: SkadisState): Accessory {
  switch (state.part) {
    case "hook":
      return { kind: "hook", fit: state.fit, hook: state.hook }
    case "cup":
      return { kind: "cup", fit: state.fit, cup: state.cup }
    case "shelf":
      return { kind: "shelf", fit: state.fit, shelf: state.shelf }
    case "test":
      return { kind: "test", fit: state.fit }
  }
}

export const PART_LABELS: Record<SkadisPart, string> = {
  hook: "Gancho",
  cup: "Pote",
  shelf: "Prateleira",
  test: "Corpo de prova",
}
