/** Gridfinity interface dimensions in mm. Undocumented values are design parameters, not here. */

export const PITCH = 42

/** Bin height without the lip, foot included, is 7·N. */
export const HEIGHT_UNIT = 7

/** Total, 0.25 per side when centred. */
export const BIN_GAP = 0.5

/** Ø7.5. */
export const BIN_OUTER_RADIUS = 3.75

/** Sections of one 1×1 foot, bottom to top; 45° chamfers, so width grows by 2·Δz and radius by Δz. */
export const FOOT_SECTIONS = [
  { z: 0, width: 35.6, radius: 0.8 },
  { z: 0.8, width: 37.2, radius: 1.6 },
  { z: 2.6, width: 37.2, radius: 1.6 },
  { z: 4.75, width: 41.5, radius: 3.75 },
] as const

/** 0.8 + 1.8 + 2.15. */
export const FOOT_HEIGHT = 4.75

/** From the lowest inner point outwards/up. Lip top fillet and physical height are undocumented. */
export const LIP_PROFILE = { lowerChamfer: 0.7, vertical: 1.8, upperChamfer: 1.9 } as const

/** Ideal tip: 0.7 + 1.8 + 1.9 = 4.4. */
export const LIP_NOMINAL_HEIGHT =
  LIP_PROFILE.lowerChamfer + LIP_PROFILE.vertical + LIP_PROFILE.upperChamfer

/** From the outer envelope: 0.7 + 1.9 = 2.6. */
export const LIP_DEPTH = LIP_PROFILE.lowerChamfer + LIP_PROFILE.upperChamfer

/** Total 4.65. */
export const BASEPLATE_PROFILE = { lowerChamfer: 0.7, vertical: 1.8, upperChamfer: 2.15 } as const

/** Ø8. */
export const BASEPLATE_OUTER_RADIUS = 4

/** For a Ø6×2 magnet; depth undocumented. */
export const MAGNET_HOLE_DIAMETER = 6.5

/** M3; depth undocumented. */
export const SCREW_HOLE_DIAMETER = 3

/** From the cell centre: 35.6/2 − 4.8. */
export const HOLE_OFFSET = 13

/** 42·n − 0.5. */
export function binOuterSize(cells: number): number {
  return PITCH * cells - BIN_GAP
}

/** Foot included, lip excluded. */
export function binNominalHeight(units: number): number {
  return HEIGHT_UNIT * units
}
