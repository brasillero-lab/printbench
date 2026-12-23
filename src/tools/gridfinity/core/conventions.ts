export const DEFAULT_WALL_THICKNESS = 0.95

export const DEFAULT_FLOOR_TOP = 7

/** Lip height 4.4 − 0.6 = 3.8. */
export const DEFAULT_LIP_TIP_TRUNCATION = 0.6

/** Lip height 4.4 − R·√2 = 3.5515. */
export const DEFAULT_LIP_FILLET_RADIUS = 0.6

export const DEFAULT_MAGNET_HOLE_DEPTH = 2.4

export const DEFAULT_SCREW_HOLE_DEPTH = 6

/** The spec gives only "~5 mm". */
export const DEFAULT_BASEPLATE_HEIGHT = 5

/** 5 − 4.65: the frame height minus the receiving profile. */
export const DEFAULT_BASEPLATE_PROFILE_START = 0.35

export const DEFAULT_DIVIDER_THICKNESS = 1.2

// Label tab.

export const DEFAULT_TAB_WIDTH = 42

/** From the back wall. */
export const DEFAULT_TAB_DEPTH = 15.85

/** Degrees from horizontal. */
export const DEFAULT_TAB_SUPPORT_ANGLE = 36

export const DEFAULT_TAB_EDGE = 1.2

// Weighted baseplate.

export const DEFAULT_WEIGHTED_FLOOR = 6.4

export const DEFAULT_WEIGHT_POCKET_SIZE = 21.4
export const DEFAULT_WEIGHT_POCKET_DEPTH = 4

/** Pry-out slots; the offset is from the cell centre. */
export const DEFAULT_WEIGHT_SLOT_WIDTH = 8.5
export const DEFAULT_WEIGHT_SLOT_LENGTH = 4.25
export const DEFAULT_WEIGHT_SLOT_DEPTH = 2
export const DEFAULT_WEIGHT_SLOT_OFFSET = 10

// Lightweight baseplate.

/** Wall around the Ø6.5 magnet (pad radius 3.25 + this). */
export const DEFAULT_LIGHT_WALL = 2

export const DEFAULT_LIGHT_RADIUS = 2

export const DEFAULT_LIGHT_MIN_FLOOR = 1

/** Of the compartment height (radius = scoop × height / 2). */
export const DEFAULT_SCOOP_HEIGHT_FRACTION = 0.5

// Spiral vase.

/** Walls and dividers are two passes. */
export const DEFAULT_VASE_EXTRUSION_WIDTH = 0.6

export const DEFAULT_VASE_LAYER_HEIGHT = 0.35

export const DEFAULT_VASE_BOTTOM_LAYERS = 3

/** Hairline cut so each layer is one contour. */
export const DEFAULT_VASE_SLICE_WIDTH = 0.001

/** Keeps dividers from closing a compartment into its own contour. */
export const DEFAULT_VASE_DIVIDER_GAP = 0.1

/** Slicers fill cracks narrower than 2 × this, which would close a fine vase slit. */
export const DEFAULT_SLICER_GAP_CLOSING_RADIUS = 0.049

/** Must exceed 2 × 0.049. */
export const DEFAULT_VASE_VISIBLE_SLIT_WIDTH = 0.1

// Magnet release slot.

export const DEFAULT_MAGNET_RELEASE_WIDTH = 2

/** Beyond the magnet's radius; the tip is at r + length + width / 2. */
export const DEFAULT_MAGNET_RELEASE_LENGTH = 1.5

export const DEFAULT_HOLE_BRIDGE_LAYER_HEIGHT = 0.2

export const DEFAULT_LITE_BOTTOM = 1

/** Also the bosses' radial wall (cap 2 × this). */
export const DEFAULT_LITE_WALL = 0.95

// Fixed bed contact around each recess, in mm.
export const RECESS_RIM = 4
// Leaves a 1 mm roof even with a 5 mm floor.
export const RECESS_DEPTH = 4
// The 45° slopes of a half foot meet at 3.3 mm.
export const HALF_FOOT_RECESS_DEPTH = 3
/** Thickest printed layer the bridged steps allow, in mm. */
export const RECESS_STEP_MAX_LAYER = 0.3
// Above the thickest layer, so every step gets at least one layer whatever the height of the first.
export const RECESS_STEP_HEIGHT = 0.31

/** Degrees from horizontal. */
export const DEFAULT_WALL_CUTOUT_ANGLE = 70

export const DEFAULT_WALL_CUTOUT_RADIUS = 5

/** Of the wall length. */
export const DEFAULT_WALL_CUTOUT_WIDTH_FRACTION = 1 / 3

/** Of floor to body top; 1 reaches the floor. */
export const DEFAULT_WALL_CUTOUT_DEPTH_FRACTION = 1

/** Total, half per face. */
export const DEFAULT_PLATE_WIDTH_CLEARANCE = 0.3

/** Total, half per end. */
export const DEFAULT_PLATE_LENGTH_CLEARANCE = 0.2

export const DEFAULT_RAIL_DEPTH = 2

export const DEFAULT_PLATE_HEADROOM = 0.1

/** Per face: a 0.25 ridge against 0.15 of face clearance. */
export const DEFAULT_PLATE_NUB_INTERFERENCE = 0.1

/** Above the floor. */
export const DEFAULT_PLATE_NUB_HEIGHT = 5

/** A multiple of the bin's inner corner radius (3.75 − wall). */
export const DEFAULT_RAIL_FILLET_MODE = "half"

/** (3.75 − 0.95) / 2 */
export const DEFAULT_RAIL_FILLET_RADIUS = 1.4

/** A multiple of the bin's inner corner radius. */
export const DEFAULT_DIVIDER_FILLET_MODE = "quarter"

/** (3.75 − 0.95) / 4 */
export const DEFAULT_DIVIDER_FILLET_RADIUS = 0.7

// Baseplate connectors: community conventions, not in the spec.

export const DEFAULT_BUTTERFLY_TOLERANCE = 0.1

/** Two 0.45 perimeters of a 0.4 nozzle. */
export const DEFAULT_MIN_WALL = 0.9

/** Ours: the pocket top 2.8 + 0.1 + 0.9 stays below the Weighted magnet holes at 6.4 − 2.4 = 4. */
export const DEFAULT_BUTTERFLY_LENGTH = 20
export const DEFAULT_BUTTERFLY_WIDTH = 8
export const DEFAULT_BUTTERFLY_NECK = 4
export const DEFAULT_BUTTERFLY_THICKNESS = 2.8
export const DEFAULT_BUTTERFLY_ANGLE = 60

export const DEFAULT_CLIP_SIZE = 10
export const CLIP_MIN_SIZE = 4
/** Fixed rail section (u, h) above the shelf; design. */
export const CLIP_NECK_HALF = 0.9
export const CLIP_NECK_TOP = 0.55
export const CLIP_SHOULDER_HALF = 1.34
export const CLIP_SHOULDER_LOW = 1.02
export const CLIP_SHOULDER_HIGH = 1.11
export const CLIP_RAIL_TOP_HALF = 0.98
export const CLIP_RAIL_TOP = 1.48
/** Per end. */
export const CLIP_END_CLEARANCE = 0.1
/** Per flank; calibrated physically in PLA (C6). */
export const DEFAULT_CLIP_CLEARANCE = 0.1
/** Per leg; calibrated physically in PLA (C6, chosen from the C1–C6 kit). */
export const DEFAULT_CLIP_APERTO = 0.4
/** Fixed vault profile; design. */
export const CLIP_ENTRY_HALF = 1.5
export const CLIP_LIP_LOW = 0.26
export const CLIP_LIP_HIGH = 0.46
export const CLIP_POCKET_LOW = 1.0
export const CLIP_VAULT_APEX = 2.74
/** Thinner than the 0.90 structural wall on purpose, so each leg can flex 0.40 elastically in PLA. */
export const CLIP_MIN_SPRING_WALL = 0.6
/** Design: 0.30 below the stock ridge with a 0.25 tangent blend. */
export const CLIP_CREST_DROP = 0.3
export const CLIP_CREST_BLEND_RADIUS = 0.25
/** Receiver wall half width at the shelf (spec); material beyond it is removed below 2.90 so the legs flex the same everywhere. */
export const CLIP_LEG_OUTER = 2.15
export const CLIP_SIDE_RELIEF_TOP = 2.9
/** Elephant-foot reliefs, 45°. */
export const CLIP_BED_RELIEF = 0.32
export const CLIP_SEAM_CHAMFER = 0.32
/** Centred on c = 0.10, spanning the C4–C6 apertos. */
export const CLIP_COUPON_CLEARANCES: readonly number[] = [0.08, 0.1, 0.12]
export const CLIP_COUPON_APERTOS: readonly number[] = [0.32, 0.36, 0.4]
/** ≥ 2.16 keeps the Atkinson stroke ≥ TEXT_MIN_STROKE. */
export const CLIP_TAG_TEXT_SIZE = 2.6
export const CLIP_TAG_THICKNESS = 1.2

export const DEFAULT_PIN_HOLE_DIAMETER = 2
export const DEFAULT_PIN_DEPTH = 8
export const FILAMENT_DIAMETER = 1.75

export const DEFAULT_JOIN_SCREW_DIAMETER = 3.35
export const DEFAULT_JOIN_SCREW_HEAD = 5
export const DEFAULT_JOIN_SCREW_SPACING = 0.5

/** 6.75 + 0.35. */
export const TALL_FRAME_PROFILE_START = 7.1

export const DEFAULT_MOUNT_SCREW_DIAMETER = 3
export const DEFAULT_MOUNT_COUNTERSINK_EXTRA = 2.5
export const DEFAULT_MOUNT_COUNTERBORE_DIAMETER = 5.5
export const DEFAULT_MOUNT_COUNTERBORE_DEPTH = 3

export const DEFAULT_TEXT_DEPTH = 0.3

/** Cap height. */
export const TEXT_AUTO_MAX_SIZE = 10

/** One perimeter of a 0.4 nozzle (as DEFAULT_MIN_WALL). Below it the app warns; nothing is refused. */
export const TEXT_MIN_STROKE = 0.45

export const DEFAULT_TAB_TEXT_DEPTH = 0.3

export const DEFAULT_TAB_TEXT_RELIEF = 0.4

/** One 0.45 extrusion width of a 0.4 nozzle (as DEFAULT_MIN_WALL), so the slicer can lay one line there. */
export const DEFAULT_TAB_TEXT_RELIEF_GAP = 0.45

/** Extra radius at 45°. */
export const DEFAULT_HOLE_CHAMFER = 0.8

/** Across the rib tips. */
export const DEFAULT_MAGNET_RIB_DIAMETER = 5.9

export const DEFAULT_MAGNET_RIB_COUNT = 8

export const DEFAULT_REFINED_DIAMETER = 5.86
export const DEFAULT_REFINED_HEIGHT = 1.9
/** 2 × 0.2 layers. */
export const DEFAULT_SIDE_POCKET_FLOOR = 0.4

export const SIDE_POKE_WIDTH = 2.5
export const SIDE_POKE_FROM = 2.53
export const SIDE_POKE_TO = 6.93
/**
 * 2 mm magnet (spec) + 0.1. With the 0.4 floor the top stays below the foot's vertical section (2.6, spec), so the
 * slot never opens the chamfer the foot bears on.
 */
export const DEFAULT_CAPTIVE_HEIGHT = 2.1

/** M15 × 1.5. */
export const THUMBSCREW_MAJOR = 15
export const THUMBSCREW_PITCH = 1.5

/** The foot profile height. */
export const DEFAULT_THUMBSCREW_DEPTH = 4.75

/** On the nut only. */
export const DEFAULT_THUMBSCREW_CLEARANCE = 0.125

/** The weight pocket depth: the head sits flush with the plate bottom. */
export const DEFAULT_THUMBSCREW_HEAD_HEIGHT = 4

/** Ours: fits the 21.4 weight pocket with 0.7 per side. */
export const DEFAULT_THUMBSCREW_HEAD_DIAMETER = 20

/** Ours. */
export const DEFAULT_THUMBSCREW_SLOT_WIDTH = 2.5

/** Weighted floor over the pocket + bin hole depth − one pitch: the tip stays a turn short of the hole bottom. */
export const DEFAULT_THUMBSCREW_LENGTH = 6.4 - 4 + 4.75 - 1.5

/** 1 unit. */
export const DEFAULT_LID_FLOOR = 7

/** 2 × wall. */
export const DEFAULT_SLIDING_LID_THICKNESS = 1.9

export const DEFAULT_SLIDING_LID_CLEARANCE = 0.1

/** Per side: the removable-plate nub value (DEFAULT_PLATE_NUB_INTERFERENCE). */
export const DEFAULT_SLIDING_LID_DETENT = 0.1

export const DEFAULT_SLIDING_LID_HEADROOM = 0.8

/** Total, half per side. */
export const DEFAULT_POCKET_CLEARANCE = 0.25

export const DEFAULT_POCKET_CHAMFER = 1

export const DEFAULT_POCKET_SPACING = 2

/** The sliding lid's finger pull width. */
export const DEFAULT_POCKET_FINGER_WIDTH = 12

/** Enough to hold most batteries upright. */
export const DEFAULT_UPRIGHT_DEPTH_FRACTION = 0.25

export const DEFAULT_FLOOR_FILLET = 2

/** Ours, not 10: a 10 hex is 11.55 tall and misses a 3-unit bin's 8.35 band. */
export const DEFAULT_WALL_PATTERN_SIZE = 6

export const DEFAULT_FLOOR_PATTERN_SIZE = 10

export const DEFAULT_PATTERN_STRENGTH = 2

/** Ours: the frame round the holes as strong as the webs between them (DEFAULT_PATTERN_STRENGTH). */
export const DEFAULT_WALL_PATTERN_BORDER = 2

/** 5 from the cell edge: 21 − 5 = 16, 1.8 inside the 35.6 foot face. */
export const DEFAULT_FLOOR_PATTERN_BORDER = 1.8

/** Ours: a narrower hole in a 0.4-nozzle wall gets filled in by the perimeters round it. */
export const MIN_PATTERN_HOLE = 2 * DEFAULT_MIN_WALL

/** Measured: preview ≈ 225 ms + 0.21 ms per hole on a 4 × 3 × 6 bin, so 1 500 stays near the 500 ms target. */
export const MAX_PATTERN_HOLES = 1500

// Tall dividers.

/** Ours, mm from the foot bottom: ~45 free above a 3 u rim. */
export const DEFAULT_TALL_TOP = 70
export const DEFAULT_TALL_TOP_INSET = 20
/** Degrees from horizontal. */
export const DEFAULT_TALL_TOP_ANGLE = 45
export const DEFAULT_TALL_TOP_RADIUS = 5
/** The quick start's divider thickness. */
export const TALL_QUICK_THICKNESS = 3
/** Free height over thickness of a 50-high, 3-thick plate: above it the app warns. */
export const TALL_STIFF_RATIO = 50 / 3

/** The floor uses it too. */
export const DEFAULT_DRAWER_WALL = 2

/** Total per axis. */
export const DEFAULT_DRAWER_BIN_CLEARANCE = 0.25

/** Shelves use it too. */
export const DEFAULT_CHEST_WALL = 2

/** Per side. */
export const DEFAULT_CHEST_CLEARANCE = 0.25

export const DEFAULT_CHEST_RAIL_WIDTH = 10

/** The pull's depth. */
export const DEFAULT_DRAWER_HANDLE_DEPTH = 10
