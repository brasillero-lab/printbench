// Every openGrid dimension, mm. "CAD": measured on the original CAD files; "community": community implementations, cross-checked
// against the CAD.

/** Grid pitch. CAD; community */
export const PITCH = 28

/** CAD; community */
export const FULL_THICKNESS = 6.8

/** The top (front) slice of the Full profile. CAD; community */
export const LITE_THICKNESS = 4

/** Cell frame cross-section, [inset from the cell edge, z from the Full bottom], bottom to top. CAD; community */
export const FRAME_PROFILE: readonly (readonly [number, number])[] = [
  [1.1, 0],
  [1.5, 0.4],
  [1.5, 1.4],
  [0.8, 2.4],
  [0.8, 4.4],
  [1.5, 5.4],
  [1.5, 6.4],
  [1.1, 6.8],
]

/** Opening corner cut, from the cell corner to the intersection block's diagonal face, mid-thickness. CAD (|dx| + |dy| ≤ 7.876955) */
export const CORNER_CUT = 5.569848

/** The corner cut shrinks by this toward each face, at 45°. CAD; community */
export const CORNER_CUT_CHAMFER = 1.4

/** 45° board corner chamfer, leg along each edge. CAD; community */
export const BOARD_CORNER_CHAMFER = 4.2

/** Where a wall's half-width reaches `width` at `depth`: straight from the previous stretch, or along the arc about `centre` (width, depth). */
export type WallStretch = { depth: number; width: number; centre?: readonly [number, number] }

/** Edge slot half-width on the board edge (depth 0). CAD */
export const SLOT_MOUTH_HALF = 2.567223

/**
 * Edge slot half-width (along the edge) against depth into the board, from the mouth to the far end on the axis:
 * mouth fillet R0.25, waist R2.795085, flank fillet R0.5, straight flank, far end R2.6 with a 45° Z-seam relief notch at the apex.
 */
export const SLOT_WALL: readonly WallStretch[] = [
  { depth: 0.274557, width: 2.318432, centre: [2.567223, 0.25] },
  { depth: 1.15612, width: 2.555223, centre: [5.1, 0] },
  { depth: 1.362932, width: 2.6, centre: [2.1, 1.362932] },
  { depth: 2.5, width: 2.6 },
  { depth: 5.060762, width: 0.45, centre: [0, 2.5] },
  { depth: 5.510762, width: 0 },
]

/** CAD (Full z 2.2–4.6); community */
export const SLOT_HEIGHT = 2.4

/** Lite: slot top below the front face (Full: centred). CAD; community */
export const LITE_SLOT_FROM_FRONT = 1

/** Through hole, Ø. CAD; community */
export const SCREW_DIAMETER = 4.1

/** CAD; community */
export const SCREW_HEAD_DIAMETER = 7.2

/** Straight head recess below the front face. CAD; community */
export const SCREW_HEAD_INSET = 1

/** Countersink included angle, degrees. CAD; community */
export const SCREW_COUNTERSINK_DEG = 90

// Normal snap. Snap coordinates: insertion end z = 0, front face z = H. Full: measured on an original CAD snap with the same
// four-sided interface; Lite: community values where no CAD was available.

/** CAD */
export const SNAP_FULL_HEIGHT = 6.8

/** Official documentation. */
export const SNAP_LITE_HEIGHT = 3.4

/** Constant-width front of the corner lip; the seat chamfer below it rests on the board's corner chamfer. CAD */
export const SNAP_LIP_THICKNESS = 0.4

/** Half the span across opposite nub tips (25.6). CAD */
export const SNAP_NUB_TIP = 12.8

/** Nub projection at the nominal 24.8 body. CAD; community */
export const SNAP_NUB_PROJECTION = 0.4

/** CAD; community */
export const SNAP_NUB_ROOT_WIDTH = 10.8

/** Where the flanks meet the tip line, before the blends. Community; fits the CAD at z = 4.4 */
export const SNAP_NUB_TIP_WIDTH = 6.8

/** Blend between tip and flanks, in plan. Community; fits the CAD at z = 4.4 (tip flat ±1.914707) */
export const SNAP_NUB_BLEND_RADIUS = 15

/** z run of each 0.4 nub ramp (34.992°, parallel to the board's capture ramp). CAD band 3.971429–4.828571; community rounds it to 35° */
export const SNAP_NUB_RAMP_RUN = 4 / 7

/** Nub root z range on the Full snap. CAD */
export const SNAP_FULL_NUB_ROOTS: readonly [number, number] = [3.4, 5.4]

/** Nub root z range on the Lite snap. Inferred from community values (1.8 root, 1.4 front inset) */
export const SNAP_LITE_NUB_ROOTS: readonly [number, number] = [0.2, 2.0]

/** Flex slot (capsule) width; its ends are full rounds. CAD */
export const SNAP_SLOT_WIDTH = 0.6

/** CAD */
export const SNAP_SLOT_LENGTH = 12.4

/** Slot centre from the snap axis. CAD */
export const SNAP_SLOT_OFFSET = 11.4

/** Material left over the slots under the front face. CAD (6.2 of 6.8); community */
export const SNAP_SLOT_BRIDGE = 0.6

/** Slit from the slot out through the side wall, along the side. CAD */
export const SNAP_SLIT_LENGTH = 12

/** CAD; community */
export const SNAP_SLIT_HEIGHT = 0.4

/** Slit top below the front face (Full z 5.6–6.0). CAD */
export const SNAP_SLIT_FROM_FRONT = 0.8

/** Debossed clearance label on calibration snaps (top print face, inside the ±11.1 mm solid core). */
export const SNAP_LABEL_CAP = 5.5
export const SNAP_LABEL_DEPTH = 0.4
export const SNAP_LABEL_MARGIN = 1.6

/** Clearance ladder (mm per side) included in the fit-test kit: official 0.10 down to tight 0.02. */
export const KIT_SNAP_CLEARANCES: readonly number[] = [0.1, 0.06, 0.04, 0.02]

// Edge peg, measured on its original CAD. Peg coordinates (s, u): s along the board edge, u across the seam (u = 0).

/** CAD */
export const PEG_HEIGHT = 2.2

/** Both lobes; centres at u = ±PEG_LOBE_CENTER. CAD */
export const PEG_LOBE_RADIUS = 2.5

/** CAD */
export const PEG_LOBE_CENTER = 2.5

/** Concave waist scallops (4.5 waist). CAD */
export const PEG_WAIST_RADIUS = 3.25

/** Scallop centres at s = ±PEG_WAIST_CENTER, u = 0. CAD */
export const PEG_WAIST_CENTER = 5.5

/** Rounds each straight flank into the waist. CAD */
export const PEG_FLANK_FILLET = 0.5

/** Apex of the V relief at the short end. CAD */
export const PEG_V_APEX = 4.4

/** Half-angle of the V relief from the peg axis, degrees (its flanks pass (±0.088665, 4.614057)). CAD */
export const PEG_V_HALF_DEG = 22.5

/** Rounds the V into the lobe. CAD */
export const PEG_TIP_FILLET = 0.5
