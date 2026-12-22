import { ValidationError } from "@/shared/errors"
import { countPlan } from "./planCount"
import type { Manifold, ManifoldToplevel, Vec2 } from "manifold-3d"

import { formatCount, formatMm, formatNumber } from "@/shared/format"
import { segmentDistance } from "@/shared/geometry/planar"
import { scoped, type Scope } from "@/shared/geometry/scope"
import {
  DEFAULT_WALL_CUTOUT,
  DEFAULT_WALL_CUTOUTS,
  WALL_SIDES,
  WALL_SIDE_LABELS,
  cutoutCutter,
  cutoutErrors,
  cutoutShape,
  notchErrors,
  notchOutline,
  oppositeSide,
  wallNotchCutter,
  type CutoutFrame,
  type CutoutShape,
  type WallCutout,
  type WallCutouts,
  type WallSide,
} from "./cutouts"
import {
  allKeepOut,
  MIN_FILLET_RADIUS,
  filletFootprint,
  filletKeepOut,
  filletSegments,
  filletSolid as railFilletSolid,
  liveRemovable,
  nubHalfHeight,
  nubRadius,
  rectBoxes,
  railSolids,
  removablePlan,
  slotKeepOut,
  type Nub,
  type Plate,
  type RailFillet,
  type RemovablePlan,
  type WallModes,
} from "./removable"
import { junctionFillets, junctionFootprint, junctionPieces, junctionSolid, type JunctionFillet } from "./junctions"
import { raisedBottom, tallChecks, tallIds, tallNotes, tallOf, tallPlan, tallSolids, type TallContext, type TallOptions, type TallPlan } from "./tall"

import { loftRings, loftSections, roundedPrism, roundedRectPoints, type Resolution, type Section } from "@/shared/geometry/shapes"
import { EXPORT_RESOLUTION, PREVIEW_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import {
  DEFAULT_DIVIDER_THICKNESS,
  DEFAULT_FLOOR_TOP,
  DEFAULT_HOLE_BRIDGE_LAYER_HEIGHT,
  DEFAULT_LIP_FILLET_RADIUS,
  DEFAULT_LIP_TIP_TRUNCATION,
  DEFAULT_LITE_BOTTOM,
  DEFAULT_LITE_WALL,
  RECESS_RIM,
  RECESS_DEPTH,
  HALF_FOOT_RECESS_DEPTH,
  DEFAULT_WALL_CUTOUT_ANGLE,
  DEFAULT_PLATE_HEADROOM,
  DEFAULT_PLATE_NUB_HEIGHT,
  DEFAULT_PLATE_NUB_INTERFERENCE,
  DEFAULT_PLATE_LENGTH_CLEARANCE,
  DEFAULT_PLATE_WIDTH_CLEARANCE,
  DEFAULT_RAIL_DEPTH,
  DEFAULT_DIVIDER_FILLET_MODE,
  DEFAULT_DIVIDER_FILLET_RADIUS,
  DEFAULT_RAIL_FILLET_MODE,
  DEFAULT_RAIL_FILLET_RADIUS,
  DEFAULT_MAGNET_HOLE_DEPTH,
  DEFAULT_MAGNET_RELEASE_LENGTH,
  DEFAULT_MAGNET_RELEASE_WIDTH,
  DEFAULT_SCOOP_HEIGHT_FRACTION,
  DEFAULT_SCREW_HOLE_DEPTH,
  DEFAULT_TAB_DEPTH,
  DEFAULT_TAB_EDGE,
  DEFAULT_TAB_TEXT_DEPTH,
  DEFAULT_TAB_TEXT_RELIEF,
  DEFAULT_TAB_TEXT_RELIEF_GAP,
  DEFAULT_TAB_SUPPORT_ANGLE,
  DEFAULT_TAB_WIDTH,
  DEFAULT_VASE_BOTTOM_LAYERS,
  DEFAULT_VASE_DIVIDER_GAP,
  DEFAULT_VASE_EXTRUSION_WIDTH,
  DEFAULT_VASE_LAYER_HEIGHT,
  DEFAULT_SLICER_GAP_CLOSING_RADIUS,
  DEFAULT_VASE_SLICE_WIDTH,
  DEFAULT_VASE_VISIBLE_SLIT_WIDTH,
  DEFAULT_WALL_THICKNESS,
  DEFAULT_MIN_WALL,
  MAX_PATTERN_HOLES,
  DEFAULT_TEXT_DEPTH,
  DEFAULT_MAGNET_RIB_COUNT,
  DEFAULT_MAGNET_RIB_DIAMETER,
  DEFAULT_REFINED_DIAMETER,
  DEFAULT_REFINED_HEIGHT,
  DEFAULT_SIDE_POCKET_FLOOR,
  DEFAULT_CAPTIVE_HEIGHT,
  DEFAULT_THUMBSCREW_CLEARANCE,
  DEFAULT_THUMBSCREW_DEPTH,
  DEFAULT_THUMBSCREW_HEAD_DIAMETER,
  DEFAULT_THUMBSCREW_HEAD_HEIGHT,
  DEFAULT_THUMBSCREW_LENGTH,
  DEFAULT_THUMBSCREW_SLOT_WIDTH,
  DEFAULT_SLIDING_LID_CLEARANCE,
  DEFAULT_SLIDING_LID_HEADROOM,
  DEFAULT_SLIDING_LID_DETENT,
  DEFAULT_SLIDING_LID_THICKNESS,
  DEFAULT_FLOOR_FILLET,
  SIDE_POKE_FROM,
  SIDE_POKE_TO,
  SIDE_POKE_WIDTH,
} from "./conventions"
import {
  MAGNET_STYLES,
  SIDE_SLOT_LENGTH,
  entryChamfer,
  isSideStyle,
  magnetSection,
  sidePocketCutter,
  type MagnetHoleShape,
  type MagnetStyle,
  type SidePocket,
} from "./magnets"
import { THUMBSCREW, nutMajor, thumbscrewHole } from "./thumbscrew"
import { DEFAULT_BASEPLATE, seatedFootZOnBaseplate } from "./baseplate"
import { clipConvex, patternLayout, patternPrism, patternSection, type FaceFrame, type KeepOut, type PatternFace, type PatternLayout, type PatternSpec } from "@/shared/geometry/pattern"
import { DEFAULT_FLOOR_PATTERN, DEFAULT_WALL_PATTERN, patternValueErrors, type FloorPattern, type WallPattern } from "./patterns"
import { bottomTextCutter, bottomTextPad, planBottomText, planBox, type BottomTextPlan, type TextArea } from "./bottomText"
import { FONT_IDS, FONT_LABELS, fontLoaded, type FontId } from "@/shared/text/fonts"
import type { TextAlign } from "@/shared/text/layout"
import {
  BIN_OUTER_RADIUS,
  FOOT_HEIGHT,
  FOOT_SECTIONS,
  HOLE_OFFSET,
  LIP_DEPTH,
  LIP_NOMINAL_HEIGHT,
  LIP_PROFILE,
  MAGNET_HOLE_DIAMETER,
  PITCH,
  SCREW_HOLE_DIAMETER,
  HEIGHT_UNIT,
  binNominalHeight,
  binOuterSize,
} from "./spec"
import {
  LEAF,
  compartments,
  layoutErrors,
  span,
  wallCount,
  walls,
  withIds,
  type Layout,
  type LayoutContext,
  type Axis,
  type Rect,
  type Wall,
} from "./layout"
import { footProfile, sectionsProfile, seatHeight } from "./seating"
import {
  MAX_FILL_POCKETS,
  POCKET_OVERLAP,
  fillCapacity,
  fillErrors,
  firstFreeSpot,
  normalizeCore,
  floorFillets,
  trayCavity,
  type TrayCompartment,
  trayScoopNear,
  trayScoopRadius,
  type TrayScoop,
  placePockets,
  placedIssues,
  pocketColumns,
  pocketCutters,
  placedFootprint,
  shapeErrors,
  type Part,
  type PlacedPocket,
  type PocketArea,
  type PocketContext,
  type PocketFill,
  type PocketItem,
  type PocketShape,
  pocketClash,
  partGap,
} from "./pockets"
import {
  MAX_LIP_FILLET_RADIUS,
  clipToWall,
  lipArcTangentInset,
  lipCellPocket,
  lipInnerInset,
  lipOuterTop,
  lipPocketProfile,
  lipTopHeight,
  lipTopInset,
  type LipShape,
  type LipStyle,
  type LipTop,
  type ProfilePt,
} from "./lip"
import { SCOOP_STYLES, scoopNotes, scoopPlacements, scoopPrism, scoopProfile, scoopSolids, type ScoopPlacement, type ScoopStyle } from "./scoops"
import { TAB_STYLES, tabNotes, tabPlacements, tabSideFor, tabSolids, tabStyleFor, type TabPlacement, type TabStyle } from "./tabs"
import {
  largestFreeRect,
  planTabTexts,
  reliefFitText,
  reliefIssueText,
  tabTextCutters,
  type TabDepthContext,
  type TabTextIssue,
  type TabTextLabel,
  type TabTextMode,
  type TabTextPlan,
  type TabTextRegion,
} from "./tabText"
import {
  NOTCH_SETBACK,
  NOTCH_SIZE,
  SLIDING_LID_PULLS,
  slidingLidDetents,
  slidingLidFrontCut,
  slidingLidGroove,
  slidingLidPlan,
  slidingLidRails,
  slidingLidSolid,
  type SlidingLidPlan,
  type SlidingLidPull,
} from "./slidingLid"

export type HoleMode = "none" | "magnet" | "screw" | "magnet+screw"

export const HOLE_MODES: readonly HoleMode[] = ["none", "magnet", "screw", "magnet+screw"]

/** Plain JSON (no classes, no functions) so it can be saved as a preset. */
export interface BinParams {
  /** A multiple of 1 / footDivision. */
  cellsX: number
  cellsY: number
  /** Feet per cell along each axis: 1 = the spec foot; 2, 3, 4 = sub-grid feet on a 42 / k pitch. */
  footDivision: number
  /** 7 mm each, foot included, lip excluded. */
  heightUnits: number
  /** "external": foot bottom to body top, lip excluded; "internal": floor top to body top. */
  heightMode: HeightMode
  heightMm: number
  heightSnap: boolean
  /**
   * The floor the internal height is measured from when floorTop was limited to the body top at the switch;
   * floorTop keeps the user's requested floor.
   */
  internalFloorCap?: number
  /** No cavity: the body is filled up to 7N. */
  solid: boolean
  wallThickness: number
  floorTop: number
  lip: boolean
  /** "reduced" drops the lower 0.7 chamfer; "minimum" carries the outer wall up, cut by the profile. */
  lipStyle: LipStyle
  lipTop: LipTop
  /** Below the ideal knife-edge tip. */
  lipTipTruncation: number
  /** Tangent to the outer face and the upper chamfer. */
  lipFilletRadius: number
  /** One receiving pocket per cell in the lip's upper chamfer, so smaller stacked bins stay on their cell. */
  lipNotches: boolean
  holes: HoleMode
  holeLayout: "all" | "corners"
  /** "auto" = inner on a full floor, outer on a lite one. */
  magnetRelease: MagnetRelease
  magnetReleaseWidth: number
  magnetReleaseLength: number
  magnetStyle: MagnetStyle
  /** Extra radius at 45° (0 = none). */
  magnetChamfer: number
  /** Across the rib tips. */
  magnetRibDiameter: number
  magnetRibCount: number
  refinedDiameter: number
  refinedHeight: number
  sidePocketFloor: number
  /** Its diameter is the spec Ø6.5. */
  captiveHeight: number
  thumbscrew: boolean
  thumbscrewCells: "all" | "corners"
  thumbscrewDepth: number
  /** Normal to the flank. */
  thumbscrewClearance: number
  thumbscrewLength: number
  thumbscrewHeadDiameter: number
  thumbscrewHeadHeight: number
  thumbscrewSlotWidth: number
  /** Magnet+screw: bridge the magnet pocket's ceiling in two layers so the screw hole needs no supports. */
  supportlessHoles: boolean
  holeBridgeLayer: number
  floorStyle: FloorStyle
  liteBottom: number
  /** Horizontal shell thickness; normal to the foot's 45° chamfers it is liteWall / √2. */
  liteWall: number
  wallCutouts: WallCutouts
  /** Degrees from horizontal. */
  wallCutoutAngle: number
  /** Absent: fixed. */
  wallModes: WallModes
  dividerCutouts: Record<string, WallCutout>
  /** Total, across the plate. */
  plateWidthClearance: number
  /** Total, along the plate. */
  plateLengthClearance: number
  railDepth: number
  plateHeadroom: number
  /** A multiple of the bin's inner corner radius (1, ½, ¼), the custom radius, or none. */
  railFilletMode: FilletMode
  railFilletRadius: number
  /** Never along the floor; a multiple of the bin's inner corner radius, the custom radius, or none. */
  dividerFilletMode: FilletMode
  dividerFilletRadius: number
  plateNubs: boolean
  /** Per face. */
  plateNubInterference: number
  /** Nub axis above the floor. */
  plateNubHeight: number
  /** From the foot bottom. */
  magnetDepth: number
  /** From the foot bottom. */
  screwDepth: number
  layout: Layout
  dividerThickness: number
  dividerLowered: boolean
  /** Above the floor. */
  dividerHeight: number
  tabStyle: TabStyle
  /** By stable compartment id; falls back to tabStyle. */
  tabOverrides: Record<string, TabStyle>
  tabSide: WallSide
  /** By stable compartment id; falls back to tabSide. */
  tabSideOverrides: Record<string, WallSide>
  tabWidth: number
  /** From its mounting wall. */
  tabDepth: number
  /** Degrees from horizontal. */
  tabAngle: number
  tabEdge: number
  tabText: string
  /** "" suppresses it, a missing key inherits tabText. */
  tabTextOverrides: Record<string, string>
  tabTextFont: FontId
  /** 0 = automatic, the largest that fits. */
  tabTextSize: number
  tabTextDepth: number
  /** "raised": the letter tops at the tab top, a pocket cut round them. */
  tabTextMode: TabTextMode
  tabTextRelief: number
  /** From the letters' ink box. */
  tabTextReliefGap: number
  scoopStyle: ScoopStyle
  /** By stable compartment id; falls back to scoopStyle. */
  scoopOverrides: Record<string, ScoopStyle>
  scoopSide: WallSide
  /** By stable compartment id; falls back to scoopSide. */
  scoopSideOverrides: Record<string, WallSide>
  /** Radius or chamfer leg; 0 = automatic (half the compartment height). */
  scoopRadius: number
  vaseMode: boolean
  vaseExtrusionWidth: number
  vaseLayerHeight: number
  vaseBottomLayers: number
  /** Needs the slicer's gap closing at 0. */
  vaseSliceWidth: number
  vaseSlit: "fine" | "visible"
  /** Must exceed 2 × vaseSlicerGapClosing. */
  vaseVisibleSlitWidth: number
  vaseSlicerGapClosing: number
  vaseDividerGap: number
  vaseInserts: VaseInserts
  /** The outer face follows the lip at the wall thickness, so the lip prints as one fused two-line sheet. */
  vasePinch: boolean
  /** Line 1 of the bottom text: the bin size ("2×1×3"). */
  textSizeLine: boolean
  textFree: string
  textFont: FontId
  /** 0 = automatic, the largest that fits. */
  textSize: number
  textDepth: number
  textAlign: TextAlign
  /** From the foot centre as read with the bin turned over (x right, y up). */
  textOffsetX: number
  textOffsetY: number
  slidingLid: boolean
  slidingLidThickness: number
  /** Normal to every face but the one it rests on. */
  slidingLidClearance: number
  /** Per side, as the closed lid passes the rib in each groove. */
  slidingLidDetent: number
  /** From the lid's top to the body top 7N. */
  slidingLidHeadroom: number
  slidingLidPull: SlidingLidPull
  /** By stable compartment id, cut down into the floor from its top (7N when solid). */
  pocketFills: Record<string, PocketFill>
  /** Centres in bin coordinates. */
  pocketItems: PocketItem[]
  /** 0 = none. */
  floorFillet: number
  wallPattern: WallPattern
  /** The sieve: holes through each foot's bottom face. */
  floorPattern: FloorPattern
  /** Absent: the defaults; only walls in mode "tall" and raised sides use it. */
  tall?: TallOptions
}

export type VaseInserts = "all" | "corners" | "edges" | "auto"

export const VASE_INSERTS: readonly VaseInserts[] = ["all", "corners", "edges", "auto"]

export type { LipStyle, LipTop }

export const LIP_STYLES: readonly LipStyle[] = ["normal", "reduced", "minimum"]

export const LIP_TOPS: readonly LipTop[] = ["flat", "rounded"]

export const DEFAULT_BIN: BinParams = {
  cellsX: 2,
  cellsY: 1,
  footDivision: 1,
  heightUnits: 3,
  heightMode: "units",
  heightMm: 21,
  heightSnap: false,
  solid: false,
  wallThickness: DEFAULT_WALL_THICKNESS,
  floorTop: DEFAULT_FLOOR_TOP,
  lip: true,
  lipStyle: "normal",
  lipTop: "flat",
  lipTipTruncation: DEFAULT_LIP_TIP_TRUNCATION,
  lipFilletRadius: DEFAULT_LIP_FILLET_RADIUS,
  lipNotches: false,
  holes: "none",
  holeLayout: "all",
  magnetRelease: "off",
  magnetReleaseWidth: DEFAULT_MAGNET_RELEASE_WIDTH,
  magnetReleaseLength: DEFAULT_MAGNET_RELEASE_LENGTH,
  magnetStyle: "round",
  magnetChamfer: 0,
  magnetRibDiameter: DEFAULT_MAGNET_RIB_DIAMETER,
  magnetRibCount: DEFAULT_MAGNET_RIB_COUNT,
  refinedDiameter: DEFAULT_REFINED_DIAMETER,
  refinedHeight: DEFAULT_REFINED_HEIGHT,
  sidePocketFloor: DEFAULT_SIDE_POCKET_FLOOR,
  captiveHeight: DEFAULT_CAPTIVE_HEIGHT,
  thumbscrew: false,
  thumbscrewCells: "all",
  thumbscrewDepth: DEFAULT_THUMBSCREW_DEPTH,
  thumbscrewClearance: DEFAULT_THUMBSCREW_CLEARANCE,
  thumbscrewLength: DEFAULT_THUMBSCREW_LENGTH,
  thumbscrewHeadDiameter: DEFAULT_THUMBSCREW_HEAD_DIAMETER,
  thumbscrewHeadHeight: DEFAULT_THUMBSCREW_HEAD_HEIGHT,
  thumbscrewSlotWidth: DEFAULT_THUMBSCREW_SLOT_WIDTH,
  supportlessHoles: false,
  holeBridgeLayer: DEFAULT_HOLE_BRIDGE_LAYER_HEIGHT,
  floorStyle: "solid",
  liteBottom: DEFAULT_LITE_BOTTOM,
  liteWall: DEFAULT_LITE_WALL,
  wallCutouts: DEFAULT_WALL_CUTOUTS,
  wallCutoutAngle: DEFAULT_WALL_CUTOUT_ANGLE,
  wallModes: {},
  dividerCutouts: {},
  plateWidthClearance: DEFAULT_PLATE_WIDTH_CLEARANCE,
  plateLengthClearance: DEFAULT_PLATE_LENGTH_CLEARANCE,
  railDepth: DEFAULT_RAIL_DEPTH,
  plateHeadroom: DEFAULT_PLATE_HEADROOM,
  railFilletMode: DEFAULT_RAIL_FILLET_MODE,
  railFilletRadius: DEFAULT_RAIL_FILLET_RADIUS,
  dividerFilletMode: DEFAULT_DIVIDER_FILLET_MODE,
  dividerFilletRadius: DEFAULT_DIVIDER_FILLET_RADIUS,
  plateNubs: false,
  plateNubInterference: DEFAULT_PLATE_NUB_INTERFERENCE,
  plateNubHeight: DEFAULT_PLATE_NUB_HEIGHT,
  magnetDepth: DEFAULT_MAGNET_HOLE_DEPTH,
  screwDepth: DEFAULT_SCREW_HOLE_DEPTH,
  layout: LEAF,
  dividerThickness: DEFAULT_DIVIDER_THICKNESS,
  dividerLowered: false,
  dividerHeight: 10,
  tabStyle: "none",
  tabOverrides: {},
  tabSide: "back",
  tabSideOverrides: {},
  tabWidth: DEFAULT_TAB_WIDTH,
  tabDepth: DEFAULT_TAB_DEPTH,
  tabAngle: DEFAULT_TAB_SUPPORT_ANGLE,
  tabEdge: DEFAULT_TAB_EDGE,
  tabText: "",
  tabTextOverrides: {},
  tabTextFont: "atkinson",
  tabTextSize: 0,
  tabTextDepth: DEFAULT_TAB_TEXT_DEPTH,
  tabTextMode: "engraved",
  tabTextRelief: DEFAULT_TAB_TEXT_RELIEF,
  tabTextReliefGap: DEFAULT_TAB_TEXT_RELIEF_GAP,
  scoopStyle: "none",
  scoopOverrides: {},
  scoopSide: "front",
  scoopSideOverrides: {},
  scoopRadius: 0,
  vaseMode: false,
  vaseExtrusionWidth: DEFAULT_VASE_EXTRUSION_WIDTH,
  vaseLayerHeight: DEFAULT_VASE_LAYER_HEIGHT,
  vaseBottomLayers: DEFAULT_VASE_BOTTOM_LAYERS,
  vaseSliceWidth: DEFAULT_VASE_SLICE_WIDTH,
  vaseSlit: "fine",
  vaseVisibleSlitWidth: DEFAULT_VASE_VISIBLE_SLIT_WIDTH,
  vaseSlicerGapClosing: DEFAULT_SLICER_GAP_CLOSING_RADIUS,
  vaseDividerGap: DEFAULT_VASE_DIVIDER_GAP,
  vaseInserts: "all",
  vasePinch: true,
  textSizeLine: false,
  textFree: "",
  textFont: "atkinson",
  textSize: 0,
  textDepth: DEFAULT_TEXT_DEPTH,
  textAlign: "center",
  textOffsetX: 0,
  textOffsetY: 0,
  slidingLid: false,
  slidingLidThickness: DEFAULT_SLIDING_LID_THICKNESS,
  slidingLidClearance: DEFAULT_SLIDING_LID_CLEARANCE,
  slidingLidDetent: DEFAULT_SLIDING_LID_DETENT,
  slidingLidHeadroom: DEFAULT_SLIDING_LID_HEADROOM,
  slidingLidPull: "none",
  pocketFills: {},
  pocketItems: [],
  floorFillet: 0,
  wallPattern: DEFAULT_WALL_PATTERN,
  floorPattern: DEFAULT_FLOOR_PATTERN,
}

export const FLOOR_FILLET_ON = DEFAULT_FLOOR_FILLET

export function vaseSlitWidth(p: BinParams): number {
  return p.vaseSlit === "visible" ? p.vaseVisibleSlitWidth : p.vaseSliceWidth
}

export function vaseFloorTop(p: BinParams): number {
  return FOOT_HEIGHT + p.vaseLayerHeight * p.vaseBottomLayers
}

export function vaseBodyParams(p: BinParams): BinParams {
  const twoPasses = 2 * p.vaseExtrusionWidth
  return {
    ...p,
    vaseMode: false,
    solid: false,
    wallThickness: twoPasses,
    dividerThickness: twoPasses,
    wallModes: {},
    floorTop: vaseFloorTop(p),
    holes: "none",
    floorStyle: "solid",
    magnetRelease: "off",
    supportlessHoles: false,
    thumbscrew: false,
    tabStyle: "none",
    tabOverrides: {},
    tabSideOverrides: {},
    scoopStyle: "none",
    scoopOverrides: {},
    scoopSideOverrides: {},
    textSizeLine: false,
    textFree: "",
    pocketFills: {},
    pocketItems: [],
    floorFillet: 0,
    // A corner fillet would close the vase dividers' one-ended gap.
    dividerFilletMode: "off",
  }
}

const shaping = (p: BinParams): BinParams => (p.vaseMode ? vaseBodyParams(p) : p)

export type MagnetRelease = "off" | "auto" | "inner" | "outer"

export const MAGNET_RELEASES: readonly MagnetRelease[] = ["off", "auto", "inner", "outer"]

export type HeightMode = "units" | "external" | "internal"

export type FloorStyle = "solid" | "lite" | "recessed"

export const FLOOR_STYLES: readonly FloorStyle[] = ["solid", "lite", "recessed"]

/** Parts without a cavity have no floor to hollow the feet from. */
export type FootStyle = Exclude<FloorStyle, "lite">

export const FOOT_STYLES: readonly FootStyle[] = ["solid", "recessed"]

const isLite = (p: BinParams) => p.floorStyle === "lite"

export const HEIGHT_MODES: readonly HeightMode[] = ["units", "external", "internal"]

function floorPlane(p: BinParams): number {
  if (p.vaseMode) return vaseFloorTop(p)
  const cap = p.heightMode === "internal" ? p.internalFloorCap : undefined
  return cap !== undefined && Number.isFinite(cap) ? Math.min(p.floorTop, cap) : p.floorTop
}

/**
 * The "7N-equivalent" every other part follows (lip, caps, seating, envelope). The slack only absorbs float
 * noise (21.000000001 stays 21).
 */
export function bodyHeight(p: BinParams): number {
  if (p.heightMode === "units") return binNominalHeight(p.heightUnits)
  return snapHeight(p, p.heightMode === "external" ? p.heightMm : p.heightMm + floorPlane(p))
}

function snapHeight(p: BinParams, raw: number): number {
  return p.heightSnap ? HEIGHT_UNIT * Math.ceil(raw / HEIGHT_UNIT - 1e-9) : raw
}

const unitsFor = (H: number) => Math.max(1, Math.round(H / HEIGHT_UNIT))

/**
 * In units mode `heightMm` keeps the external height of the last millimetre mode until the units are edited,
 * so external 24.5 → units (4) → external is 24.5 again.
 */
function rawExternalHeight(p: BinParams): number {
  if (p.heightMode === "external") return p.heightMm
  if (p.heightMode === "internal") return p.heightMm + floorPlane(p)
  const kept = p.heightMm
  if (Number.isFinite(kept) && kept > 0 && unitsFor(snapHeight(p, kept)) === p.heightUnits) return kept
  return binNominalHeight(p.heightUnits)
}

export function withHeightUnits(p: BinParams, units: number): BinParams {
  return { ...p, heightUnits: units, heightMm: binNominalHeight(units) }
}

/**
 * Keeps the same body height; exact values, never rounded. To internal: a requested floor above the body
 * top stays as requested and the internal plane is capped at the floor as built (internalFloorCap).
 */
export function withHeightMode(p: BinParams, mode: HeightMode): BinParams {
  if (mode === p.heightMode) return p
  const raw = rawExternalHeight(p)
  const { internalFloorCap: _dropped, ...rest } = p
  void _dropped
  if (mode === "units") return { ...rest, heightMode: mode, heightUnits: unitsFor(bodyHeight(p)), heightMm: raw }
  if (mode === "external") return { ...rest, heightMode: mode, heightMm: raw }
  const H = bodyHeight(p)
  const limited = !p.vaseMode && p.floorTop > H
  const plane = limited ? H : floorPlane(rest)
  return {
    ...rest,
    heightMode: mode,
    heightMm: Math.max(0, raw - plane),
    ...(limited ? { internalFloorCap: H } : {}),
  }
}

/** Saved parts that lack the lip fields mean normal, flat, no notches. */
export function lipShape(p: BinParams): LipShape | null {
  if (!p.lip) return null
  return {
    style: p.lipStyle ?? "normal",
    top: p.lipTop ?? "flat",
    truncation: p.lipTipTruncation,
    filletRadius: p.lipFilletRadius ?? DEFAULT_LIP_FILLET_RADIUS,
    notches: p.lipNotches ?? false,
  }
}

export function lipHeight(p: BinParams): number {
  const l = lipShape(p)
  return l ? lipTopHeight(l) : 0
}

function lipEdge(p: BinParams): number {
  const l = lipShape(p)
  return l ? lipInnerInset(l.style) : 0
}

export function binEnvelope(p: BinParams): { x: number; y: number; z: number } {
  return {
    x: binOuterSize(p.cellsX),
    y: binOuterSize(p.cellsY),
    z: bodyHeight(p) + lipHeight(p),
  }
}

/**
 * The one place a value is limited instead of rejected: the stored floor is left alone so restoring the
 * height restores it.
 */
export function limitFloorToHeight(p: BinParams): { params: BinParams; floorLimited: boolean } {
  const floor = Math.min(p.vaseMode ? p.floorTop : floorPlane(p), bodyHeight(p))
  if (p.solid || !(p.floorTop > floor)) return { params: p, floorLimited: false }
  return { params: { ...p, floorTop: floor }, floorLimited: true }
}

export function cavityContext(params: BinParams): LayoutContext {
  const p = shaping(params)
  const hx = binOuterSize(p.cellsX) / 2 - p.wallThickness
  const hy = binOuterSize(p.cellsY) / 2 - p.wallThickness
  return { rect: { x0: -hx, y0: -hy, x1: hx, y1: hy }, thickness: p.dividerThickness }
}

/** The lowest point a stacked bin's foot reaches, so walls never hold it up; without a lip, the body top 7N. */
export function dividerMaxTop(params: BinParams): number {
  const p = shaping(params)
  const H = bodyHeight(p)
  const stack = p.lip ? Math.min(H, seatedFootZOnBin(p)) : H
  // A sliding lid passes over everything inside: up to its underside.
  const lid = slidingLidPlanOf(p)
  return lid ? Math.min(stack, lid.zBottom) : stack
}

export function slidingLidPlanOf(p: BinParams): SlidingLidPlan | null {
  if (!p.slidingLid || p.vaseMode || p.solid) return null
  return slidingLidPlan({
    width: binOuterSize(p.cellsX),
    depth: binOuterSize(p.cellsY),
    bodyTop: bodyHeight(p),
    top: binEnvelope(p).z,
    wall: p.wallThickness,
    lipEdge: lipEdge(p),
    thickness: p.slidingLidThickness,
    clearance: p.slidingLidClearance,
    detent: p.slidingLidDetent,
    headroom: p.slidingLidHeadroom,
    pull: p.slidingLidPull,
    stackSeat: p.lip ? seatedFootZOnBin(p) : null,
  })
}

function slidingLidChecks(p: BinParams): BinCheck[] {
  if (!p.slidingLid) return []
  const out: BinCheck[] = []
  const add = (instance: string, fields: (keyof BinParams)[], text: string, extra: Partial<BinCheck> = {}) => out.push({ rule: "bin.slidingLid", instance, fields, text, ...extra })
  // A solid bin's lid is one of its mode conflicts (solidConflicts).
  if (p.solid) return []
  const keys = ["slidingLidThickness", "slidingLidClearance", "slidingLidDetent", "slidingLidHeadroom"] as const
  if (!keys.every((k) => Number.isFinite(p[k]))) {
    add("values", keys.filter((k) => !Number.isFinite(p[k])), "Valores inválidos na tampa deslizante.")
    return out
  }
  if (!SLIDING_LID_PULLS.includes(p.slidingLidPull)) {
    add("pull", ["slidingLidPull"], "Puxador da tampa deslizante inválido.")
    return out
  }
  if (!(p.slidingLidThickness > 0)) add("thickness", ["slidingLidThickness"], "A espessura da tampa deslizante deve ser maior que 0.")
  if (!(p.slidingLidClearance >= 0)) add("clearance", ["slidingLidClearance"], "As folgas da tampa deslizante não podem ser negativas.")
  if (!(p.slidingLidDetent > 0)) add("detent", ["slidingLidDetent"], "A trava da tampa deslizante precisa de interferência maior que 0 (é ela que segura a tampa fechada).")
  if (out.length) return out
  const plan = slidingLidPlanOf(p)!
  if (!(plan.bearing > 0)) {
    add("bearing", ["slidingLidClearance", "slidingLidThickness"], `Com folga de ${fmt(p.slidingLidClearance)} a tampa não apoia nas guias; reduza a folga ou engrosse a tampa.`, {
      measured: [{ key: "bearing", value: plan.bearing }],
    })
  }
  if (!(p.slidingLidHeadroom >= p.slidingLidClearance)) {
    add(
      "headroom",
      ["slidingLidHeadroom"],
      `A folga acima da tampa (${fmt(p.slidingLidHeadroom)}) precisa ser pelo menos a folga da ranhura (${fmt(p.slidingLidClearance)}): ` + "senão a ranhura passa do topo do corpo.",
      { measured: [{ key: "need", value: p.slidingLidClearance }] }
    )
  }
  if (p.lip) {
    const seat = seatedFootZOnBin(p)
    if (plan.zTop > seat + 1e-9) {
      add(
        "stack",
        ["slidingLidHeadroom"],
        `O pé de uma caixa empilhada desce até z = ${fmt(seat)} e a tampa deslizante chega a ${fmt(plan.zTop)}: ` + `use folga acima da tampa de pelo menos ${fmt(bodyHeight(p) - seat)}.`,
        { measured: [{ key: "need", value: bodyHeight(p) - seat }] }
      )
    }
  }
  if (plan.railBottom < p.floorTop - 1e-9) {
    add(
      "floor",
      ["floorTop", "slidingLidThickness"],
      `Sem altura para a tampa deslizante: as guias começam em z = ${fmt(plan.railBottom)}, abaixo do piso (z = ${fmt(p.floorTop)}). ` + "Aumente a altura, baixe o piso ou afine a tampa.",
      { measured: [{ key: "railBottom", value: plan.railBottom }] }
    )
  }
  if (plan.detentY - plan.detentRadius < -plan.depth / 2 + plan.frontDepth + DEFAULT_MIN_WALL - 1e-9) {
    add("short", ["cellsY", "slidingLid"], "A caixa é curta demais para a trava da tampa deslizante (ela fica atrás da frente que a tampa leva).")
  }
  if (plan.railClip < plan.zTop + plan.clearance - 1e-9) {
    add(
      "stackRails",
      ["slidingLidThickness", "wallThickness", "slidingLidHeadroom"],
      `As guias da tampa deslizante chegariam a ${fmt(plan.railFace)} da face externa e o pé de uma caixa empilhada passa ali ` +
        `(desce até z = ${fmt(plan.stackSeat ?? 0)}): afine a tampa ou a parede, ou aumente a folga acima da tampa.`
    )
  }
  const topWidth = plan.width - 2 * (plan.edge + plan.chamfer)
  const topDepth = plan.depth - (plan.edge + plan.chamfer) - plan.frontDepth
  if (topWidth < DEFAULT_MIN_WALL - 1e-9 || topDepth < DEFAULT_MIN_WALL - 1e-9) {
    add(
      "narrow",
      ["wallThickness", "slidingLidThickness"],
      `A caixa é estreita demais para a tampa deslizante: sobram ${fmt(Math.max(0, Math.min(topWidth, topDepth)))} de tampa entre as guias ` + `(mínimo ${fmt(DEFAULT_MIN_WALL)}). Afine a parede ou a tampa.`
    )
  } else if (p.slidingLidPull === "notch" && (topWidth < NOTCH_SIZE + 2 * DEFAULT_MIN_WALL - 1e-9 || topDepth < NOTCH_SETBACK + NOTCH_SIZE + DEFAULT_MIN_WALL - 1e-9)) {
    add("notch", ["slidingLidPull"], `O entalhe para o dedo (${fmt(NOTCH_SIZE)} × ${fmt(NOTCH_SIZE)}) não cabe nesta tampa.`)
  }
  for (const side of WALL_SIDES) {
    if (!p.wallCutouts?.[side]?.enabled) continue
    out.push({
      rule: "bin.slidingLid",
      instance: `cutout:${side}`,
      fields: ["wallCutouts", "slidingLid"],
      sides: [side],
      text: `O recorte da parede ${WALL_SIDE_LABELS[side]} corta o encaixe da tampa deslizante (as ranhuras ou a frente que a tampa leva).`,
    })
  }
  return out
}

export function dividerTop(params: BinParams): number {
  const p = shaping(params)
  return p.dividerLowered ? p.floorTop + p.dividerHeight : dividerMaxTop(p)
}

export function binTabs(p: BinParams): { tabs: TabPlacement[]; noRoom: number[]; onRemovable: number[] } {
  if (p.solid || p.vaseMode) return { tabs: [], noRoom: [], onRemovable: [] }
  const placed = tabPlacementsFor(p)
  const removable = new Set(removableIds(p))
  if (!removable.size) return { ...placed, onRemovable: [] }
  const ctx = cavityContext(p)
  const d = ctx.thickness
  const ws = walls(withIds(p.layout), ctx)
  const hangsOnPlate = (t: TabPlacement) =>
    ws.some((w) => {
      if (!removable.has(w.id)) return false
      if (t.side === "back") return w.axis === "y" && Math.abs(w.pos - d / 2 - t.wallPos) < 1e-6 && w.from <= t.x0 + 1e-6 && w.to >= t.x1 - 1e-6
      if (t.side === "front") return w.axis === "y" && Math.abs(w.pos + d / 2 - t.wallPos) < 1e-6 && w.from <= t.x0 + 1e-6 && w.to >= t.x1 - 1e-6
      if (t.side === "left") return w.axis === "x" && Math.abs(w.pos + d / 2 - t.wallPos) < 1e-6 && w.from <= t.y0 + 1e-6 && w.to >= t.y1 - 1e-6
      return w.axis === "x" && Math.abs(w.pos - d / 2 - t.wallPos) < 1e-6 && w.from <= t.y0 + 1e-6 && w.to >= t.y1 - 1e-6
    })
  return {
    tabs: placed.tabs.filter((t) => !hangsOnPlate(t)),
    noRoom: placed.noRoom,
    onRemovable: placed.tabs.filter(hangsOnPlate).map((t) => t.index),
  }
}

function tabPlacementsFor(p: BinParams): { tabs: TabPlacement[]; noRoom: number[] } {
  const lid = slidingLidPlanOf(p)
  return tabPlacements(
    {
      style: p.tabStyle,
      overrides: p.tabOverrides ?? {},
      side: p.tabSide ?? "back",
      sideOverrides: p.tabSideOverrides ?? {},
      width: p.tabWidth,
      depth: p.tabDepth,
      angle: p.tabAngle,
      edge: p.tabEdge,
    },
    {
      layout: withIds(p.layout),
      ctx: cavityContext(p),
      wall: p.wallThickness,
      zTopOuter: dividerMaxTop(p),
      zTopDivider: Math.min(dividerMaxTop(p), dividerTop(p)),
      floorTop: p.floorTop,
      outerInnerFace: (side, z) => {
        // Offset sections, so the 1×1 profile gives the inset for any size.
        const half = sectionsProfile(cellOpenStacks(p))(z)
        let inset = half === undefined ? p.wallThickness : binOuterSize(1) / 2 - half
        if (lid && side !== "front" && z > lid.railBottom) {
          inset = Math.max(inset, Math.min(lid.railFace, lid.wall + (z - lid.railBottom)))
        }
        if (side === "front") return -binOuterSize(p.cellsY) / 2 + inset
        if (side === "back") return binOuterSize(p.cellsY) / 2 - inset
        if (side === "left") return -binOuterSize(p.cellsX) / 2 + inset
        return binOuterSize(p.cellsX) / 2 - inset
      },
    }
  )
}

/**
 * Applied to every bin change (same history entry), so undo restores them with the layout. Returns the same
 * object when nothing changes.
 */
export function pruneCompartmentOverrides(p: BinParams): BinParams {
  const q = pruneWallModes(p)
  if (q !== p) return pruneCompartmentOverrides(q)
  const tabKeys = Object.keys(p.tabOverrides ?? {})
  const tabSideKeys = Object.keys(p.tabSideOverrides ?? {})
  const tabTextKeys = Object.keys(p.tabTextOverrides ?? {})
  const scoopKeys = Object.keys(p.scoopOverrides ?? {})
  const scoopSideKeys = Object.keys(p.scoopSideOverrides ?? {})
  const fillKeys = Object.keys(p.pocketFills ?? {})
  if (!tabKeys.length && !tabSideKeys.length && !tabTextKeys.length && !scoopKeys.length && !scoopSideKeys.length && !fillKeys.length) return p
  const live = new Set(compartments(withIds(p.layout), cavityContext(p)).map((c) => c.id))
  const tabKept = tabKeys.filter((k) => live.has(k))
  const tabSideKept = tabSideKeys.filter((k) => live.has(k))
  const tabTextKept = tabTextKeys.filter((k) => live.has(k))
  const scoopKept = scoopKeys.filter((k) => live.has(k))
  const scoopSideKept = scoopSideKeys.filter((k) => live.has(k))
  const fillKept = fillKeys.filter((k) => live.has(k))
  if (
    tabKept.length === tabKeys.length &&
    tabSideKept.length === tabSideKeys.length &&
    tabTextKept.length === tabTextKeys.length &&
    scoopKept.length === scoopKeys.length &&
    scoopSideKept.length === scoopSideKeys.length &&
    fillKept.length === fillKeys.length
  ) {
    return p
  }
  return {
    ...p,
    tabOverrides: Object.fromEntries(tabKept.map((k) => [k, p.tabOverrides[k]])),
    tabSideOverrides: Object.fromEntries(tabSideKept.map((k) => [k, p.tabSideOverrides[k]])),
    tabTextOverrides: Object.fromEntries(tabTextKept.map((k) => [k, p.tabTextOverrides[k]])),
    scoopOverrides: Object.fromEntries(scoopKept.map((k) => [k, p.scoopOverrides[k]])),
    scoopSideOverrides: Object.fromEntries(scoopSideKept.map((k) => [k, p.scoopSideOverrides[k]])),
    pocketFills: Object.fromEntries(fillKept.map((k) => [k, p.pocketFills[k]])),
  }
}

/** The scoop is solid from here up, so it needs no support, and it ramps small parts up out of the hollow feet. */
export function scoopFloor(p: BinParams): number {
  return isLite(p) ? p.liteBottom : p.floorTop
}

export function binScoops(p: BinParams): { scoops: ScoopPlacement[]; omitted: number[] } {
  if (p.solid || p.vaseMode) return { scoops: [], omitted: [] }
  const tabsByComp = new Map(binTabs(p).tabs.map((t) => [t.compartmentId, t]))
  return scoopPlacements(
    {
      style: p.scoopStyle ?? "none",
      overrides: p.scoopOverrides ?? {},
      side: p.scoopSide ?? "front",
      sideOverrides: p.scoopSideOverrides ?? {},
      radius: p.scoopRadius ?? 0,
      heightFraction: DEFAULT_SCOOP_HEIGHT_FRACTION,
    },
    {
      layout: withIds(p.layout),
      ctx: cavityContext(p),
      wall: p.wallThickness,
      floorTop: scoopFloor(p),
      zTopOuter: dividerMaxTop(p),
      zTopDivider: Math.min(dividerMaxTop(p), dividerTop(p)),
      tabDepth: (id, side) => {
        const t = tabsByComp.get(id)
        return t && t.side === oppositeSide(side) ? t.depth : 0
      },
    }
  )
}

const WALL_SIDE_PHRASE: Record<WallSide, string> = {
  front: "da frente",
  back: "de trás",
  left: "da esquerda",
  right: "da direita",
}

function tabRemovableText(p: BinParams, compId: string | undefined, n: number): string {
  const side = compId ? tabSideFor({ side: p.tabSide ?? "back", sideOverrides: p.tabSideOverrides ?? {} }, compId) : (p.tabSide ?? "back")
  return `Compartimento ${n}: etiqueta omitida (a parede ${WALL_SIDE_PHRASE[side]} é removível).`
}

export function binNotes(p: BinParams): string[] {
  if (binParamErrors(p).length) return []
  return validBinNotes(p)
}

export function validBinNotes(p: BinParams): string[] {
  const tabs = binTabs(p)
  const comps = p.solid ? [] : compartments(withIds(p.layout), cavityContext(p))
  const notes = [...tabNotes(bodyHeight(p) / HEIGHT_UNIT, tabs), ...scoopNotes(binScoops(p))]
  for (const n of tabs.onRemovable) notes.push(tabRemovableText(p, comps[n - 1]?.id, n))
  notes.push(...filletNotes(p))
  if (p.lip && enabledCutouts(p).length) {
    notes.push("O recorte tira o lip naquele trecho; o empilhamento continua guiado pelo resto do lip.")
  }
  notes.push(...binBottomText(p).notes)
  notes.push(...binTabText(p).notes.map((n) => n.text))
  notes.push(...pocketNotes(p))
  notes.push(...dividerFilletNotes(p))
  return notes
}

/** Same order as validBinNotes for the existing notes. */
export function binAdvisories(requested: BinParams): BinCheck[] {
  const { floorLimited, params: p } = limitFloorToHeight(requested)
  const out: BinCheck[] = []
  const add = (rule: string, instance: string, fields: (keyof BinParams)[], severity: "warning" | "info", text: string, extra: Partial<BinCheck> = {}) =>
    out.push({ rule, instance, fields, severity, text, ...extra })
  const comps = p.solid ? [] : compartments(withIds(p.layout), cavityContext(p))
  const idOf = (n: number) => comps[n - 1]?.id
  const inComp = (n: number): Partial<BinCheck> => (idOf(n) ? { compartments: [idOf(n)!] } : {})
  const tabs = binTabs(p)
  if (tabs.tabs.length && bodyHeight(p) / HEIGHT_UNIT < 3) add("bin.tab", "low", ["tabStyle"], "warning", tabNotes(bodyHeight(p) / HEIGHT_UNIT, { tabs: tabs.tabs, noRoom: [] })[0])
  for (const n of tabs.noRoom) add("bin.tab", `omitted:${idOf(n) ?? n}`, ["tabStyle"], "warning", `Compartimento ${n}: sem espaço para a etiqueta (omitida).`, inComp(n))
  const scoops = binScoops(p)
  for (const s of scoops.scoops) {
    if (!s.reduced) continue
    const asked = p.scoopRadius > 0 ? ` (pedido: ${fmt(p.scoopRadius)})` : ""
    add("bin.scoop", `reduced:${s.compartmentId}`, ["scoopRadius", "scoopStyle"], "info", `Concha do compartimento ${s.index} reduzida para ${fmt(s.radius)} para caber${asked}.`, {
      compartments: [s.compartmentId],
      measured: [{ key: "radius", value: s.radius }],
    })
  }
  for (const n of scoops.omitted) add("bin.scoop", `omitted:${idOf(n) ?? n}`, ["scoopStyle"], "warning", `Compartimento ${n}: sem espaço para a concha (omitida).`, inComp(n))
  for (const n of tabs.onRemovable) add("bin.tab", `onRemovable:${idOf(n) ?? n}`, ["tabStyle"], "warning", tabRemovableText(p, idOf(n), n), inComp(n))
  filletNotes(p).forEach((t, i) => add("bin.fillet", `rail.note:${i}`, ["railFilletMode"], "info", t))
  if (p.lip && enabledCutouts(p).length) add("bin.cutout", "lip", ["wallCutouts"], "info", "O recorte tira o lip naquele trecho; o empilhamento continua guiado pelo resto do lip.")
  binBottomText(p).notes.forEach((t, i) => add("bin.text", `note:${i}`, ["textSize"], /perímetro/.test(t) ? "warning" : "info", t))
  for (const n of binTabText(p).notes) out.push(tabTextCheck(p, n, "warning"))
  pocketNotes(p).forEach((t, i) => add("bin.pocketItem", `stack:${i}`, ["pocketFills", "pocketItems"], "warning", t))
  dividerFilletNotes(p).forEach((t, i) => add("bin.fillet", `divider.note:${i}`, ["dividerFilletMode"], "info", t))
  out.push(...patternNotes(p))
  if (!p.vaseMode && binTall(p).active) out.push(...tallNotes(tallOf(p), tallContext(p), binTall(p)))

  if (p.lip && p.lipNotches && p.cellsX === 1 && p.cellsY === 1) {
    add("bin.lip", "notches.single", ["lipNotches"], "info", "Entalhes por célula: numa caixa 1 × 1 não há junção entre células; o lip fica igual.")
  }
  if (floorLimited) {
    add("bin.floor", "cap", ["floorTop"], "info", `Piso limitado a ${fmt(p.floorTop)} pela altura (pedido: ${fmt(requested.floorTop)}).`, {
      measured: [
        { key: "requested", value: requested.floorTop },
        { key: "effective", value: p.floorTop },
      ],
    })
  }
  for (const t of tabs.tabs) {
    const style = p.tabOverrides?.[t.compartmentId] ?? p.tabStyle
    const width = t.width
    if (style === "full" || !(width < p.tabWidth - 1e-6)) continue
    add("bin.tab", `width:${t.compartmentId}`, ["tabWidth"], "info", `Etiqueta do compartimento ${t.index}: largura de ${fmt(width)}, a do compartimento (pedida: ${fmt(p.tabWidth)}).`, {
      compartments: [t.compartmentId],
      measured: [
        { key: "requested", value: p.tabWidth },
        { key: "effective", value: width },
      ],
    })
  }

  const thin = (v: number) => Number.isFinite(v) && v > 0 && v < DEFAULT_MIN_WALL - 1e-9
  const perimeters = (what: string, v: number) => `${what} mede ${fmt(v)}, abaixo de 2 perímetros com bico de 0,4 mm (${fmt(DEFAULT_MIN_WALL)}).`
  if (!p.solid) {
    if (thin(p.wallThickness)) add("bin.walls", "thin", ["wallThickness"], "warning", perimeters("A parede", p.wallThickness), { measured: [{ key: "thickness", value: p.wallThickness }] })
    if (wallCount(p.layout) > 0 && thin(p.dividerThickness)) {
      add("bin.layout", "thin", ["dividerThickness"], "warning", perimeters("A divisória", p.dividerThickness), { measured: [{ key: "thickness", value: p.dividerThickness }] })
    }
    if (isLite(p)) {
      // The shell is offset horizontally: perpendicular to the 45° chamfers it is liteWall / √2.
      const shell = p.liteWall / Math.SQRT2
      if (thin(shell)) add("bin.lite", "thin", ["liteWall"], "warning", perimeters("A casca útil do piso leve (na perpendicular dos chanfros)", shell), { measured: [{ key: "thickness", value: shell }] })
      if (thin(p.liteBottom)) add("bin.lite", "thinBottom", ["liteBottom"], "warning", perimeters("O fundo dentro do pé", p.liteBottom), { measured: [{ key: "thickness", value: p.liteBottom }] })
    }
  }
  return out
}

/** Null for the styles that keep the whole profile. */
export function minimumLipBand(p: BinParams): number | null {
  const l = lipShape(p)
  if (l?.style !== "minimum" || p.solid || p.wallThickness >= LIP_DEPTH) return null
  // Notches don't combine with the minimum lip; read the plain profile.
  const [edge] = clipToWall(lipPocketProfile({ ...l, notches: false }, EXPORT_RESOLUTION), p.wallThickness)
  if (!edge) return null
  // The chamfer is z = 4.4 − d: the tangent point is at 4.4 − R·(1 + 1/√2).
  const top = l.top === "rounded" ? LIP_NOMINAL_HEIGHT - lipArcTangentInset(l.filletRadius) : lipTopHeight(l)
  return Math.max(0, top - edge.z)
}

export function lipSummary(p: BinParams): string[] {
  const l = lipShape(p)
  if (!l) return ["Sem lip: empilhamento não suportado. Uma caixa em cima afunda na cavidade e apoia no conteúdo e nas divisórias."]
  const sink = bodyHeight(p) - seatedFootZOnBin(p)
  const seat = sink > 1e-6 ? `o pé de cima desce ${fmt(sink)} abaixo do topo do corpo` : "o pé de cima apoia no topo do corpo"
  const out: string[] = []
  if (l.style === "normal") {
    out.push(`Perfil completo da especificação: caixas de qualquer gerador empilham travadas de lado; ${seat}.`)
  } else if (l.style === "reduced") {
    out.push(
      `Sem o chanfro de baixo: a borda interna fica a ${fmt(lipInnerInset("reduced"))} da face externa (normal: ${fmt(LIP_DEPTH)}), ` +
        `abrindo o topo. Empilha como o normal, travada de lado; ${seat}.`
    )
  } else {
    const band = minimumLipBand(p)
    const bearing = band === null ? "" : `, mas apoiada numa faixa de ${fmt(band)} do chanfro (segura menos que o normal)`
    out.push(`Só a parede sobe, cortada pelo chanfro de cima: a caixa de cima fica centrada e presa de lado${bearing}; ${seat}.`)
  }
  out.push(
    l.top === "flat"
      ? `Topo plano ${fmt(l.truncation)} abaixo da ponta ideal: lip de ${fmt(lipTopHeight(l))}.`
      : `Topo arredondado R${formatNumber(l.filletRadius)}, tangente às duas faces: lip de ${fmt(lipTopHeight(l))}.`
  )
  if (l.notches) {
    out.push(
      "Entalhes: ressaltos entre as células, como numa base; caixas menores empilhadas ficam na sua célula. " +
        "Caixas de fundo plano ou contínuo, sem um pé por célula, não assentam num lip com entalhes."
    )
  }
  return out
}

function lipChecks(p: BinParams): BinCheck[] {
  const l = lipShape(p)
  if (!l) return []
  const out: BinCheck[] = []
  const add = (instance: string, fields: (keyof BinParams)[], text: string, extra: Partial<BinCheck> = {}) => out.push({ rule: "bin.lip", instance, fields, text, ...extra })
  if (!LIP_STYLES.includes(l.style)) {
    add("style", ["lipStyle"], "Estilo de lip inválido.")
    return out
  }
  if (!LIP_TOPS.includes(l.top)) {
    add("top", ["lipTop"], "Topo do lip inválido.")
    return out
  }
  if (l.top === "flat" && !(l.truncation > 0 && l.truncation <= LIP_PROFILE.upperChamfer)) {
    add("truncation", ["lipTipTruncation"], `Truncamento do lip deve ficar entre 0 (exclusivo) e ${fmt(LIP_PROFILE.upperChamfer)}, ` + "para não cortar o trecho vertical do perfil.", {
      measured: [{ key: "max", value: LIP_PROFILE.upperChamfer }],
    })
  }
  if (l.top === "rounded" && !(l.filletRadius > 0 && l.filletRadius <= MAX_LIP_FILLET_RADIUS + 1e-9)) {
    add("radius", ["lipFilletRadius"], `O raio do topo arredondado deve ficar entre 0 (exclusivo) e ${fmt(MAX_LIP_FILLET_RADIUS)}, ` + "para o arco encontrar o chanfro de cima do perfil.", {
      measured: [{ key: "max", value: MAX_LIP_FILLET_RADIUS }],
    })
  }
  if (out.length) return out
  if (l.style === "minimum") {
    // The wall line must leave a planar piece of the upper chamfer, else the foot only touches the wall's corner and the arc.
    const edge = l.top === "rounded" ? lipArcTangentInset(l.filletRadius) : lipTopInset(l)
    if (p.solid) add("minimum.solid", ["lipStyle", "solid"], "O lip mínimo é a parede subindo; a caixa sólida não tem parede. Use o lip normal ou o reduzido.")
    else if (!(p.wallThickness > edge + 1e-9)) {
      add(
        "minimum",
        ["lipStyle", "wallThickness", "lipTop"],
        l.top === "rounded"
          ? `Lip mínimo com topo arredondado: com parede de ${fmt(p.wallThickness)} a parede corta o arco e não sobra chanfro reto; ` +
              `a caixa de cima tocaria só a quina. Use parede maior que ${fmt(edge)}, o topo plano ou outro estilo.`
          : `Lip mínimo: com parede de ${fmt(p.wallThickness)} não sobra chanfro para a caixa de cima apoiar ` + `(o topo começa a ${fmt(edge)} da face externa). Use parede maior ou outro estilo.`,
        { measured: [{ key: "edge", value: edge }] }
      )
    }
  }
  if (l.notches) {
    if (l.style === "minimum") add("notches.minimum", ["lipNotches", "lipStyle"], "Os entalhes por célula não combinam com o lip mínimo (não há chanfro onde fazer os ressaltos).")
    if (!Number.isInteger(p.cellsX) || !Number.isInteger(p.cellsY)) {
      add("notches.cells", ["lipNotches", "cellsX", "cellsY"], "Os entalhes por célula pedem largura e profundidade em células inteiras.")
    }
  }
  return out
}

export function deepestHole(p: BinParams): number {
  switch (p.holes) {
    case "none":
      return 0
    case "magnet":
      return magnetTop(p)
    case "screw":
      return p.screwDepth
    case "magnet+screw":
      return Math.max(magnetTop(p), p.screwDepth)
  }
}

function effectiveFloor(p: BinParams): number {
  return p.solid ? bodyHeight(p) : p.floorTop
}

const fmt = (v: number) => formatMm(v)

export function binParamErrors(p: BinParams): string[] {
  if (p.vaseMode) return vaseParamErrors(p)
  return binChecks(p).map((c) => c.text)
}

const checkCache = new WeakMap<BinParams, BinCheck[]>()

/** Memoized by params object (immutable). */
export function binChecks(p: BinParams): BinCheck[] {
  const hit = checkCache.get(p)
  if (hit) return hit
  const out = computeBinChecks(p)
  // While a text's font loads its checks are pending: cache nothing, or the verdict without the text's errors would stick.
  if (!binTextPending(p)) checkCache.set(p, out)
  return out
}

function computeBinChecks(p: BinParams): BinCheck[] {
  const out: BinCheck[] = []
  const add = (rule: string, instance: string, fields: (keyof BinParams)[], text: string, extra: Partial<BinCheck> = {}) =>
    out.push({ rule, instance, fields, text, ...extra })
  const posInt = (v: number) => Number.isInteger(v) && v >= 1
  const k = p.footDivision ?? 1
  if (!FOOT_DIVISIONS.includes(k)) {
    add("bin.grid", "footDivision", ["footDivision"], "Subdivisão do pé inválida (use 1, ½, ⅓ ou ¼).")
    return out
  }
  // The slack only absorbs float noise (4/3 · 3).
  const onGrid = (v: number) => Number.isFinite(v) && v * k >= 1 - 1e-9 && Math.abs(v * k - Math.round(v * k)) < 1e-9
  if (!onGrid(p.cellsX) || !onGrid(p.cellsY)) {
    const fields = [...(onGrid(p.cellsX) ? [] : (["cellsX"] as const)), ...(onGrid(p.cellsY) ? [] : (["cellsY"] as const))]
    add("bin.grid", "cells", fields, k === 1 ? "Largura e profundidade devem ser inteiros ≥ 1." : `Com pés de 1/${k}, largura e profundidade devem ser múltiplos de 1/${k} de célula.`)
    return out
  }
  if (!HEIGHT_MODES.includes(p.heightMode)) {
    add("bin.grid", "heightMode", ["heightMode"], "Modo de altura inválido.")
    return out
  }
  if (p.heightMode === "units" && !posInt(p.heightUnits)) {
    add("bin.grid", "heightUnits", ["heightUnits"], "A altura em unidades deve ser um inteiro ≥ 1.")
    return out
  }
  if (p.heightMode === "external" && !(Number.isFinite(p.heightMm) && p.heightMm > 0)) {
    add("bin.grid", "heightMm", ["heightMm"], "A altura em mm deve ser maior que 0.")
    return out
  }
  // Internal 0 puts the body top at the floor: valid with a lip, refused without one.
  if (p.heightMode === "internal" && !(Number.isFinite(p.heightMm) && p.heightMm >= 0)) {
    add("bin.grid", "heightMm", ["heightMm"], "A altura interna não pode ser negativa.")
    return out
  }
  for (const f of [
    "wallThickness",
    "floorTop",
    "lipTipTruncation",
    "lipFilletRadius",
    "magnetDepth",
    "screwDepth",
    "dividerThickness",
    "dividerHeight",
    "tabWidth",
    "tabDepth",
    "tabAngle",
    "tabEdge",
    "scoopRadius",
  ] as const) {
    if (!Number.isFinite(p[f])) add("bin.grid", `value:${f}`, [f], `Valor inválido: ${f}.`)
  }
  out.push(...attachmentChecks(p))
  if (out.length) return out

  const H = bodyHeight(p)
  // A typed or imported 1e308 u is 7e308 mm = Infinity.
  if (!Number.isFinite(H)) {
    const field = p.heightMode === "units" ? "heightUnits" : "heightMm"
    add("bin.grid", "finite", [field], "A altura é grande demais: o corpo não tem uma medida finita em mm. Use uma altura menor.")
    return out
  }
  if (!(H > FOOT_HEIGHT)) {
    const field = p.heightMode === "units" ? "heightUnits" : "heightMm"
    add("bin.grid", "body", [field], `A altura do corpo (${fmt(H)}) precisa passar da altura do pé (${fmt(FOOT_HEIGHT)}).`, { measured: [{ key: "body", value: H }, { key: "foot", value: FOOT_HEIGHT }] })
  }
  const minSide = Math.min(binOuterSize(p.cellsX), binOuterSize(p.cellsY))

  out.push(...lipChecks(p))

  if (!p.solid) {
    if (!(p.wallThickness > 0)) add("bin.walls", "positive", ["wallThickness"], "A parede deve ser maior que 0.")
    else if (minSide - 2 * p.wallThickness <= 0) {
      add("bin.walls", "cavity", ["wallThickness"], `Parede de ${fmt(p.wallThickness)} é grossa demais para um lado de ${fmt(minSide)}: não sobra cavidade.`, {
        measured: [{ key: "side", value: minSide }],
      })
    }
    if (!(p.floorTop > FOOT_HEIGHT)) {
      add("bin.floor", "foot", ["floorTop"], `O piso deve ficar acima do pé (z > ${fmt(FOOT_HEIGHT)}).`, { measured: [{ key: "foot", value: FOOT_HEIGHT }] })
    } else if (p.lip ? p.floorTop > H : p.floorTop >= H) {
      add(
        "bin.floor",
        "top",
        ["floorTop"],
        `O piso (z = ${fmt(p.floorTop)}) ${p.lip ? "passa" : "chega"} do topo do corpo (7·N = ${fmt(H)}). ` + "Aumente a altura, baixe o piso ou use o modo sólido.",
        { measured: [{ key: "body", value: H }] }
      )
    }
  }

  const styles = [p.tabStyle, ...Object.values(p.tabOverrides ?? {})]
  const overridesOk = p.tabOverrides === undefined || (typeof p.tabOverrides === "object" && p.tabOverrides !== null)
  const tabSideOk = WALL_SIDES.includes(p.tabSide ?? "back")
  const tabSideMapOk = p.tabSideOverrides === undefined || (typeof p.tabSideOverrides === "object" && p.tabSideOverrides !== null)
  const invalidTabSideIds = tabSideMapOk
    ? Object.entries(p.tabSideOverrides ?? {})
        .filter(([, side]) => !WALL_SIDES.includes(side))
        .map(([id]) => id)
    : []
  if (!overridesOk || !styles.every((s) => TAB_STYLES.includes(s))) {
    add("bin.tab", "style", ["tabStyle"], "Estilo de etiqueta inválido.")
  } else if (!tabSideOk || !tabSideMapOk || invalidTabSideIds.length) {
    if (!tabSideOk) add("bin.tab", "side", ["tabSide"], "Lado da etiqueta inválido.")
    if (!tabSideMapOk || invalidTabSideIds.length) {
      add("bin.tab", "sideOverrides", ["tabSideOverrides"], "Lado da etiqueta inválido.", invalidTabSideIds.length ? { compartments: invalidTabSideIds } : {})
    }
  } else if (!p.solid && styles.some((s) => s !== "none")) {
    if (!(p.tabWidth > 0 && p.tabDepth > 0)) add("bin.tab", "size", [...(p.tabWidth > 0 ? [] : (["tabWidth"] as const)), ...(p.tabDepth > 0 ? [] : (["tabDepth"] as const))], "Largura e profundidade da etiqueta devem ser maiores que 0.")
    if (!(p.tabAngle > 0 && p.tabAngle < 90)) add("bin.tab", "angle", ["tabAngle"], "O ângulo do apoio da etiqueta deve ficar entre 0° e 90°.")
    if (!(p.tabEdge >= 0)) add("bin.tab", "edge", ["tabEdge"], "A borda da etiqueta não pode ser negativa.")
  }

  const scoops = [p.scoopStyle, ...Object.values(p.scoopOverrides ?? {})]
  const scoopMapOk = p.scoopOverrides === undefined || (typeof p.scoopOverrides === "object" && p.scoopOverrides !== null)
  const scoopSideOk = WALL_SIDES.includes(p.scoopSide ?? "front")
  const scoopSideMapOk = p.scoopSideOverrides === undefined || (typeof p.scoopSideOverrides === "object" && p.scoopSideOverrides !== null)
  const invalidScoopSideIds = scoopSideMapOk
    ? Object.entries(p.scoopSideOverrides ?? {})
        .filter(([, side]) => !WALL_SIDES.includes(side))
        .map(([id]) => id)
    : []
  if (!scoopMapOk || !scoops.every((s) => SCOOP_STYLES.includes(s))) {
    add("bin.scoop", "style", ["scoopStyle"], "Estilo de concha inválido.")
  } else if (!scoopSideOk || !scoopSideMapOk || invalidScoopSideIds.length) {
    if (!scoopSideOk) add("bin.scoop", "side", ["scoopSide"], "Lado da concha inválido.")
    if (!scoopSideMapOk || invalidScoopSideIds.length) {
      add("bin.scoop", "sideOverrides", ["scoopSideOverrides"], "Lado da concha inválido.", invalidScoopSideIds.length ? { compartments: invalidScoopSideIds } : {})
    }
  } else if (!p.solid && !(p.scoopRadius >= 0)) {
    add("bin.scoop", "radius", ["scoopRadius"], "O raio da concha não pode ser negativo.")
  }
  out.push(...solidConflicts(p))
  out.push(...floorChecks(p))
  if (!out.length) out.push(...slidingLidChecks(p))
  if (!out.length) out.push(...wallCutoutChecks(p))
  if (!out.length) out.push(...removableChecks(p))
  if (!out.length) out.push(...dividerFilletChecks(p))
  if (!out.length) out.push(...dividerCutoutChecks(p))

  const layoutProblems = layoutErrors(p.layout)
  layoutProblems.forEach((t, i) => add("bin.layout", `structure:${i}`, ["layout"], t))
  if (!p.solid && !layoutProblems.length && wallCount(p.layout) > 0 && !out.length) {
    if (!(p.dividerThickness > 0)) add("bin.layout", "thickness", ["dividerThickness"], "A espessura das divisórias deve ser maior que 0.")
    else if (
      compartments(p.layout, cavityContext(p)).some(({ rect }) => {
        const w = rect.x1 - rect.x0
        const d = rect.y1 - rect.y0
        return !(Number.isFinite(w) && w > 0 && Number.isFinite(d) && d > 0)
      })
    ) {
      add("bin.layout", "fit", ["dividerThickness", "layout"], "As divisórias não cabem na cavidade: remova algumas ou reduza a espessura.")
    }
    const max = dividerMaxTop(p)
    if (p.dividerLowered) {
      if (!(p.dividerHeight > 0)) add("bin.layout", "height", ["dividerHeight"], "A altura das divisórias deve ser maior que 0.")
      else if (p.floorTop + p.dividerHeight > max + 1e-9) {
        add(
          "bin.layout",
          "height",
          ["dividerHeight"],
          `Divisórias de ${fmt(p.dividerHeight)} passam do máximo (${fmt(max - p.floorTop)} acima do piso), ` +
            (slidingLidPlanOf(p) ? "onde encostariam na tampa deslizante." : "onde encostariam no pé de um bin empilhado."),
          { measured: [{ key: "max", value: max - p.floorTop }] }
        )
      }
    }
    if (!(max > p.floorTop + 1e-9)) add("bin.layout", "room", ["floorTop", "layout"], "Não há altura para divisórias acima do piso.", { measured: [{ key: "max", value: max }] })
  }

  if (p.holes !== "none" && isLite(p) && !out.length) {
    // Lite: the boss top (hole + 2 × wall) must stay below a stacked bin's foot.
    const top = bossTop(p)
    const cap = dividerMaxTop(p)
    if (top > cap) {
      add("bin.lite", "boss", holeDepthFields(p), `No piso leve o reforço do furo vai até z = ${fmt(top)} e passa do limite (${fmt(cap)}); reduza a profundidade do furo ou aumente a altura.`, {
        measured: [
          { key: "top", value: top },
          { key: "cap", value: cap },
        ],
      })
    }
  } else if (p.holes !== "none") {
    const floor = effectiveFloor(p)
    const deepest = deepestHole(p)
    if (deepest >= floor) {
      add("bin.holes", "floor", holeDepthFields(p), `Furo de ${fmt(deepest)} atravessaria o piso (z = ${fmt(floor)}). ` + "Reduza a profundidade ou suba o piso.", {
        measured: [
          { key: "deepest", value: deepest },
          { key: "floor", value: floor },
        ],
      })
    }
  }
  if (!out.length) out.push(...binTallChecks(p))
  if (!out.length) out.push(...thumbscrewChecks(p))
  if (!out.length) out.push(...textChecks(p))
  if (!out.length && p.floorStyle === "recessed") out.push(...recessPadChecks(p))
  if (!out.length) out.push(...floorFilletChecks(p))
  if (!out.length) out.push(...pocketChecks(p))
  if (!out.length) out.push(...patternErrors(p))
  // The label texts last: an error in one must never hide a geometry error.
  if (!out.length) out.push(...tabTextChecks(p))
  return out
}

/** Each its own error with its own repair, so turning one off leaves the others in view. */
function solidConflicts(p: BinParams): BinCheck[] {
  if (!p.solid) return []
  const out: BinCheck[] = []
  if (p.floorStyle === "lite") out.push({ rule: "bin.solid", instance: "lite", fields: ["floorStyle", "solid"], text: "O piso leve não combina com o modo sólido." })
  if (p.slidingLid) out.push({ rule: "bin.solid", instance: "slidingLid", fields: ["slidingLid", "solid"], text: "A tampa deslizante precisa de uma cavidade; a caixa sólida não tem." })
  if (Number.isFinite(p.floorFillet) && p.floorFillet > 0) out.push({ rule: "bin.solid", instance: "tray", fields: ["floorFillet", "solid"], text: "O fundo arredondado precisa de uma cavidade; a caixa sólida não tem." })
  return out
}

function holeDepthFields(p: BinParams): (keyof BinParams)[] {
  const out: (keyof BinParams)[] = []
  const magnet = (p.holes === "magnet" || p.holes === "magnet+screw") && !sideInsert(p)
  const screw = p.holes === "screw" || p.holes === "magnet+screw"
  if (screw && (!magnet || p.screwDepth >= p.magnetDepth)) out.push("screwDepth")
  if (magnet) out.push("magnetDepth")
  if (screw && !out.includes("screwDepth")) out.push("screwDepth")
  return out.length ? out : ["holes"]
}

function textChecks(p: BinParams): BinCheck[] {
  return binBottomText(p).errors.map((text, i) => {
    const field: keyof BinParams = /^Fonte/.test(text)
      ? "textFont"
      : /^Alinhamento/.test(text)
        ? "textAlign"
        : /^O tamanho/.test(text)
          ? "textSize"
          : /^A profundidade/.test(text)
            ? "textDepth"
            : /^Deslocamento/.test(text)
              ? "textOffsetX"
              : /^A fonte/.test(text)
                ? "textFree"
                : "textSize"
    return { rule: "bin.text", instance: String(i), fields: [field], text }
  })
}

/**
 * This bin seated on the default Weighted plate, head top on the pocket roof. `seat`: foot bottom above the plate
 * bottom (6.4 for 1×1, 6.65 for larger); `passThrough`: 15 + 4c.
 */
export function thumbscrewJoint(p: BinParams): { seat: number; floor: number; pocketDepth: number; pocketSize: number; passThrough: number } {
  const plate = { ...DEFAULT_BASEPLATE, style: "weighted" as const }
  return {
    seat: seatedFootZOnBaseplate(plate, { cellsX: p.cellsX, cellsY: p.cellsY }),
    floor: plate.weightedFloor,
    pocketDepth: plate.weightPocketDepth,
    pocketSize: plate.weightPocketSize,
    passThrough: nutMajor(p.thumbscrewClearance),
  }
}

/**
 * Geometric bounds, not a strength rule: at least one pitch engaged in the bin's hole, and the tip at least one
 * pitch short of the hole bottom so it never bottoms out before the head bears.
 */
export function thumbscrewLengthRange(p: BinParams): { min: number; max: number } {
  const j = thumbscrewJoint(p)
  const P = THUMBSCREW.pitch
  return { min: j.seat - j.pocketDepth + P, max: j.seat + p.thumbscrewDepth - j.pocketDepth - P }
}

export function thumbscrewSites(p: BinParams): [number, number][] {
  if (!p.thumbscrew) return []
  const cells = cellCentres(p.cellsX, p.cellsY)
  if (p.thumbscrewCells !== "corners") return cells
  const xs = cells.map((c) => c[0])
  const ys = cells.map((c) => c[1])
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  return cells.filter(([x, y]) => (x === x0 || x === x1) && (y === y0 || y === y1))
}

/** Whole feet only: a sub-grid bin's cell centre is between feet. */
function thumbscrewChecks(p: BinParams): BinCheck[] {
  if (!p.thumbscrew) return []
  const out: BinCheck[] = []
  const add = (instance: string, fields: (keyof BinParams)[], text: string, extra: Partial<BinCheck> = {}) => out.push({ rule: "bin.thumbscrew", instance, fields, text, ...extra })
  if (!["all", "corners"].includes(p.thumbscrewCells)) {
    add("cells", ["thumbscrewCells"], "Células do thumbscrew inválidas.")
    return out
  }
  if ((p.footDivision ?? 1) !== 1) {
    add("feet", ["footDivision", "thumbscrew"], "O thumbscrew pede pés inteiros: com pés subdivididos o centro da célula fica entre os pés.")
    return out
  }
  const sizes = ["thumbscrewDepth", "thumbscrewLength", "thumbscrewHeadDiameter", "thumbscrewHeadHeight", "thumbscrewSlotWidth"] as const
  const bad = sizes.filter((k) => !(Number.isFinite(p[k]) && p[k] > 0))
  if (bad.length || !(Number.isFinite(p.thumbscrewClearance) && p.thumbscrewClearance >= 0)) {
    add("values", bad.length ? [...bad] : ["thumbscrewClearance"], "Medidas do thumbscrew devem ser maiores que 0 (folga ≥ 0).")
    return out
  }
  const wall = DEFAULT_MIN_WALL
  const joint = thumbscrewJoint(p)
  const bearing = joint.passThrough + 2 * wall
  if (!(p.thumbscrewHeadDiameter > bearing - 1e-9)) {
    add(
      "headBearing",
      ["thumbscrewHeadDiameter"],
      `A cabeça do thumbscrew (Ø${fmt(p.thumbscrewHeadDiameter)}) precisa cobrir o furo da base (Ø${fmt(joint.passThrough)}) com ${fmt(wall)} de apoio de cada lado: no mínimo Ø${fmt(bearing)}.`,
      { measured: [{ key: "min", value: bearing }] }
    )
  }
  if (!(p.thumbscrewHeadDiameter < joint.pocketSize)) {
    add("headPocket", ["thumbscrewHeadDiameter"], `A cabeça do thumbscrew (Ø${fmt(p.thumbscrewHeadDiameter)}) precisa caber no bolso do peso da base (${fmt(joint.pocketSize)}).`, {
      measured: [{ key: "max", value: joint.pocketSize }],
    })
  }
  if (!(p.thumbscrewHeadHeight <= joint.pocketDepth + 1e-9)) {
    add("headHeight", ["thumbscrewHeadHeight"], `A cabeça do thumbscrew (${fmt(p.thumbscrewHeadHeight)}) sairia por baixo da base: o bolso do peso tem ${fmt(joint.pocketDepth)} de fundo.`, {
      measured: [{ key: "max", value: joint.pocketDepth }],
    })
  }
  if (!(p.thumbscrewSlotWidth < p.thumbscrewHeadDiameter)) add("slot", ["thumbscrewSlotWidth"], "A fenda da cabeça precisa ser mais estreita que a cabeça.")
  const range = thumbscrewLengthRange(p)
  if (!(range.min <= range.max + 1e-9)) {
    add("shallow", ["thumbscrewDepth"], `Furo de ${fmt(p.thumbscrewDepth)} raso demais para o thumbscrew: precisa de duas voltas (${fmt(2 * THUMBSCREW.pitch)}) para engatar uma e deixar uma livre no fundo.`, {
      measured: [{ key: "min", value: 2 * THUMBSCREW.pitch }],
    })
  } else if (!(p.thumbscrewLength >= range.min - 1e-9 && p.thumbscrewLength <= range.max + 1e-9)) {
    add(
      "length",
      ["thumbscrewLength"],
      `O comprimento roscado do thumbscrew deve ficar entre ${fmt(range.min)} (pelo menos uma volta de ${fmt(THUMBSCREW.pitch)} dentro do furo) ` +
        `e ${fmt(range.max)} (a ponta uma volta antes do fundo do furo), com a caixa assentada na base Weighted.`,
      {
        measured: [
          { key: "min", value: range.min },
          { key: "max", value: range.max },
        ],
      }
    )
  }
  const r = nutMajor(p.thumbscrewClearance) / 2
  const half = footBottomHalf(1) - cornerSagitta(FOOT_SECTIONS[0].radius)
  if (!(r + wall < half)) add("face", ["thumbscrewClearance"], `O furo do thumbscrew (Ø${fmt(2 * r)}) deixaria menos de ${fmt(wall)} até a face de baixo do pé.`)
  const sites = binHoleSites(p)
  const close = thumbscrewSites(p).some(([x, y]) => sites.some((site) => siteFootprint(p, site).some((c) => segmentDistance([x, y], [x, y], c.a, c.b) < r + c.r + wall)))
  if (close) add("holes", ["thumbscrewClearance", "holes"], `O furo do thumbscrew fica a menos de ${fmt(wall)} de um furo do pé; reduza a folga ou os furos.`)
  const floor = effectiveFloor(p)
  const roofMin = Math.max(wall, isLite(p) ? p.liteWall : 0)
  if (floor - p.thumbscrewDepth < roofMin - 1e-9) {
    add(
      "roof",
      p.solid ? ["thumbscrewDepth"] : ["floorTop", "thumbscrewDepth"],
      `Sobrariam ${fmt(floor - p.thumbscrewDepth)} sobre o furo do thumbscrew (piso em ${fmt(floor)}); o mínimo é ${fmt(roofMin)}. Reduza a profundidade ou suba o piso.`,
      {
        measured: [
          { key: "floor", value: p.thumbscrewDepth + roofMin },
          { key: "depth", value: floor - roofMin },
        ],
      }
    )
  }
  if (isLite(p) && p.thumbscrewDepth + 2 * p.liteWall > dividerMaxTop(p) + 1e-9) {
    out.push({
      rule: "bin.lite",
      instance: "thumbscrewBoss",
      fields: ["thumbscrewDepth", "floorStyle"],
      text: `No piso leve o reforço do thumbscrew vai até z = ${fmt(p.thumbscrewDepth + 2 * p.liteWall)} e passa do limite (${fmt(dividerMaxTop(p))}).`,
      measured: [
        { key: "top", value: p.thumbscrewDepth + 2 * p.liteWall },
        { key: "cap", value: dividerMaxTop(p) },
        { key: "depth", value: dividerMaxTop(p) - 2 * p.liteWall },
      ],
    })
  }
  return out
}

function attachmentErrors(p: BinParams): string[] {
  return attachmentChecks(p).map((c) => c.text)
}

function attachmentChecks(p: BinParams): BinCheck[] {
  const out: BinCheck[] = []
  const add = (instance: string, fields: (keyof BinParams)[], text: string, extra: Partial<BinCheck> = {}) => out.push({ rule: "bin.holes", instance, fields, text, ...extra })
  if (!HOLE_MODES.includes(p.holes)) add("mode", ["holes"], `Modo de furo inválido: ${String(p.holes)}.`)
  if (!["all", "corners"].includes(p.holeLayout)) add("layout", ["holeLayout"], "Disposição dos furos inválida.")
  if (out.length || p.holes === "none") return out
  if (!activeHoleDepths(p).every((d) => Number.isFinite(d) && d > 0)) add("depth", holeDepthFields(p), "A profundidade dos furos deve ser maior que 0.")
  out.push(...magnetReleaseChecks(p))
  out.push(...magnetStyleChecks(p))
  if (bridgesHoles(p)) {
    if (!(Number.isFinite(p.holeBridgeLayer) && p.holeBridgeLayer > 0)) {
      add("bridge.layer", ["holeBridgeLayer"], "A altura de camada das pontes do furo deve ser maior que 0.")
    } else if (!(p.screwDepth > p.magnetDepth + 2 * p.holeBridgeLayer)) {
      add(
        "bridge.depth",
        ["screwDepth", "holeBridgeLayer"],
        `Para o furo sem suporte, o parafuso (${fmt(p.screwDepth)}) precisa passar das duas camadas de ponte acima do ímã (${fmt(p.magnetDepth + 2 * p.holeBridgeLayer)}).`,
        { measured: [{ key: "min", value: p.magnetDepth + 2 * p.holeBridgeLayer }] }
      )
    }
  }
  if (out.length) return out
  return footprintChecks(p)
}

function magnetReleaseChecks(p: BinParams): BinCheck[] {
  return magnetReleaseErrors(p).map((text, i) => ({
    rule: "bin.holes",
    instance: `release:${i}`,
    // The slot's size has no control of its own: the message shows at the release choice.
    fields: /^Tipo/.test(text) ? ["magnetRelease"] : ["magnetRelease", "magnetReleaseWidth", "magnetReleaseLength"],
    text,
  }))
}

function magnetStyleChecks(p: BinParams): BinCheck[] {
  const side = isSideStyle(p.magnetStyle ?? "round")
  return magnetStyleErrors(p).map((text, i): BinCheck => {
    const fields: (keyof BinParams)[] = /^Tipo/.test(text)
      ? ["magnetStyle"]
      : /chanfro/.test(text)
        ? ["magnetStyle", "magnetChamfer"]
        : /nervuras/.test(text)
          ? /número/.test(text)
            ? ["magnetStyle", "magnetRibCount"]
            : ["magnetStyle", "magnetRibDiameter"]
          : /sem parafuso/.test(text)
            ? ["holes", "magnetStyle"]
            : /alívio/.test(text)
              ? ["magnetRelease", "magnetStyle"]
              : /saída para a borda/.test(text)
                ? ["holeLayout", "magnetStyle"]
                : ["magnetStyle"]
    return { rule: side && !/^Tipo|chanfro/.test(text) ? "bin.sideMagnet" : "bin.holes", instance: `style:${i}`, fields, text }
  })
}

function footprintChecks(p: BinParams): BinCheck[] {
  return footprintProblems(p).map((text, i): BinCheck => {
    const release = /alívio/.test(text) && !/bolso/.test(text)
    const pocket = /bolso do ímã|fenda de inserção/.test(text)
    return {
      rule: pocket ? "bin.sideMagnet" : "bin.holes",
      instance: `fit:${i}`,
      fields: release ? ["magnetRelease", "magnetReleaseLength", "magnetReleaseWidth"] : pocket ? ["magnetStyle", "holeLayout"] : /pés de 1\//.test(text) ? ["holes", "footDivision"] : ["holes", "holeLayout"],
      text,
    }
  })
}

const STYLE_NAMES: Record<MagnetStyle, string> = { round: "redondo", ribs: "com nervuras", refined: "lateral", captive: "cativo" }

/**
 * Side-inserted pockets: magnet only (a coaxial screw would run through the magnet), no release slot (they have
 * their own poke-through), below the foot's vertical section (2.6, spec), and each with a way out to the outer
 * face (the 4.8 gap between feet is narrower than a Ø6 magnet).
 */
function magnetStyleErrors(p: BinParams): string[] {
  const st = p.magnetStyle ?? "round"
  if (!MAGNET_STYLES.includes(st)) return ["Tipo de furo do ímã inválido."]
  const c = p.magnetChamfer ?? 0
  if (!(Number.isFinite(c) && c >= 0)) return ["O chanfro de entrada não pode ser negativo."]
  if (!hasMagnet(p)) return []
  if (st === "ribs") {
    if (!(Number.isFinite(p.magnetRibDiameter) && p.magnetRibDiameter > 0 && p.magnetRibDiameter < MAGNET_HOLE_DIAMETER)) {
      return [`O diâmetro nas pontas das nervuras deve ficar entre 0 e o furo (Ø${fmt(MAGNET_HOLE_DIAMETER)}).`]
    }
    if (!(Number.isInteger(p.magnetRibCount) && p.magnetRibCount >= 3 && p.magnetRibCount <= 30)) {
      return ["O número de nervuras deve ser um inteiro de 3 a 30."]
    }
  }
  if (!isSideStyle(st)) return []
  const name = STYLE_NAMES[st]
  const errors: string[] = []
  if (p.holes !== "magnet") errors.push(`O ímã ${name} entra pelo lado: só com furo de ímã, sem parafuso (o parafuso coaxial atravessaria o ímã).`)
  if (p.magnetRelease !== "off") errors.push(`O ímã ${name} já tem o furo de empurrar por baixo; desligue o alívio do ímã.`)
  const pk = sidePocketSize(p)
  if (![pk.diameter, pk.height, pk.floor].every((v) => Number.isFinite(v) && v > 0)) {
    errors.push(`Diâmetro, altura e fundo do bolso do ímã ${name} devem ser maiores que 0.`)
    return errors
  }
  const vertical = FOOT_SECTIONS[2].z
  if (pk.floor + pk.height > vertical + 1e-9) {
    errors.push(
      `O bolso do ímã ${name} vai até ${fmt(pk.floor + pk.height)} e passaria do trecho vertical do pé (${fmt(vertical)}): ` +
        "a fenda abriria o chanfro de cima, onde o pé apoia na base. Reduza o fundo ou a altura."
    )
  }
  if (!errors.length) {
    const stuck = binHoleSites(p).filter((site) => !sideDirection(p, site)).length
    if (stuck) {
      errors.push(
        `${stuck} ${stuck === 1 ? "furo não tem" : "furos não têm"} saída para a borda da caixa: o ímã ${name} entra pelo lado e não passa entre dois pés ` +
          `(vão de ${fmt(PITCH - FOOT_SECTIONS[1].width)}). Use "Só nos 4 cantos" ou uma caixa de 1 célula de largura ou profundidade.`
      )
    }
  }
  return errors
}

function activeHoleDepths(p: BinParams): number[] {
  const d: number[] = []
  if (p.holes === "magnet" || p.holes === "magnet+screw") d.push(p.magnetDepth)
  if (p.holes === "screw" || p.holes === "magnet+screw") d.push(p.screwDepth)
  return d
}

export interface BinCheck {
  rule: string
  instance: string
  /** The first one holds the message and repairs. */
  fields: readonly (keyof BinParams)[]
  /** Free pocket id, or "fill:<compartment id>". */
  walls?: readonly string[]
  sides?: readonly WallSide[]
  compartments?: readonly string[]
  pockets?: readonly string[]
  measured?: readonly { key: string; value: number }[]
  severity?: "error" | "warning" | "info"
  text: string
}
export type VaseCheck = BinCheck

export const VASE_FIELD_LABELS: Partial<Record<keyof BinParams, string>> = {
  vaseExtrusionWidth: "Largura de extrusão",
  vaseLayerHeight: "Altura de camada",
  vaseBottomLayers: "Camadas de fundo",
  vaseSliceWidth: "Largura da fenda fina",
  vaseVisibleSlitWidth: "Largura da fenda visível",
  vaseSlicerGapClosing: "Fechamento de lacunas do fatiador",
  vaseDividerGap: "Folga das divisórias",
}

export const BIN_FIELD_LABELS: Partial<Record<keyof BinParams, string>> = {
  footDivision: "Subdivisão do pé",
  heightUnits: "Altura",
  heightMode: "Como medir a altura",
  heightMm: "Altura em mm",
  wallThickness: "Espessura da parede",
  floorTop: "Topo do piso",
  lipStyle: "Estilo do lip",
  lipTop: "Topo do lip",
  lipTipTruncation: "Truncamento do topo",
  lipFilletRadius: "Raio do topo",
  lipNotches: "Entalhes por célula",
  holes: "Furos no pé",
  holeLayout: "Onde ficam os furos",
  magnetRelease: "Alívio do ímã",
  magnetReleaseWidth: "Largura do alívio",
  magnetReleaseLength: "Comprimento do alívio",
  magnetStyle: "Tipo de furo do ímã",
  magnetChamfer: "Chanfro de entrada",
  magnetRibDiameter: "Diâmetro nas nervuras",
  magnetRibCount: "Número de nervuras",
  thumbscrewCells: "Células do thumbscrew",
  thumbscrewDepth: "Profundidade do furo do thumbscrew",
  thumbscrewClearance: "Folga do thumbscrew",
  thumbscrewLength: "Comprimento roscado",
  thumbscrewHeadDiameter: "Diâmetro da cabeça",
  thumbscrewHeadHeight: "Altura da cabeça",
  thumbscrewSlotWidth: "Largura da fenda da cabeça",
  holeBridgeLayer: "Camada das pontes",
  liteBottom: "Fundo dentro do pé",
  liteWall: "Espessura da casca",
  wallCutoutAngle: "Ângulo dos recortes",
  plateWidthClearance: "Folga na largura das placas",
  plateLengthClearance: "Folga no comprimento das placas",
  railDepth: "Encaixe nos trilhos",
  plateHeadroom: "Folga do topo das placas",
  railFilletMode: "Filete na raiz dos trilhos",
  railFilletRadius: "Raio do filete dos trilhos",
  dividerFilletMode: "Filete nos cantos das divisórias",
  dividerFilletRadius: "Raio do filete nos cantos",
  plateNubInterference: "Interferência da trava",
  plateNubHeight: "Altura da trava",
  dividerThickness: "Espessura das divisórias",
  dividerHeight: "Altura das divisórias",
  tabStyle: "Etiqueta",
  tabOverrides: "Etiqueta do compartimento",
  tabSide: "Lado da etiqueta",
  tabSideOverrides: "Lado da etiqueta do compartimento",
  tabWidth: "Largura máx. da etiqueta",
  tabDepth: "Profundidade da etiqueta",
  tabAngle: "Ângulo do apoio",
  tabEdge: "Borda frontal",
  tabText: "Texto padrão da etiqueta",
  tabTextOverrides: "Texto da etiqueta do compartimento",
  tabTextFont: "Fonte da etiqueta",
  tabTextSize: "Altura das letras da etiqueta",
  tabTextDepth: "Profundidade da gravação da etiqueta",
  tabTextMode: "Estilo do texto da etiqueta",
  tabTextRelief: "Altura do relevo da etiqueta",
  tabTextReliefGap: "Folga em volta das letras da etiqueta",
  scoopStyle: "Concha",
  scoopOverrides: "Concha do compartimento",
  scoopSide: "Lado da concha",
  scoopSideOverrides: "Lado da concha do compartimento",
  scoopRadius: "Raio da concha",
  textFree: "Texto",
  textFont: "Fonte",
  textSize: "Tamanho do texto",
  textDepth: "Profundidade do texto",
  textAlign: "Alinhamento do texto",
  textOffsetX: "Deslocamento do texto",
  slidingLidThickness: "Espessura da tampa",
  slidingLidClearance: "Folga na ranhura",
  slidingLidDetent: "Trava da tampa",
  slidingLidHeadroom: "Folga acima da tampa",
  slidingLidPull: "Puxador",
  magnetDepth: "Prof. do ímã",
  screwDepth: "Prof. do parafuso",
  floorFillet: "Raio do fundo arredondado",
  wallPattern: "Furos nas paredes",
  floorPattern: "Fundo furado",
}

export function vaseModeChecks(p: BinParams): VaseCheck[] {
  const out: VaseCheck[] = []
  const add = (instance: string, fields: (keyof BinParams)[], text: string, walls?: string[]) =>
    out.push({ rule: "bin.vase.mode", instance, fields, ...(walls ? { walls } : {}), text })
  if (p.solid) add("solid", ["solid"], "O modo vaso não combina com o modo sólido.")
  if (p.floorStyle === "recessed") add("recessed", ["floorStyle"], "O modo vaso usa pés separados para colar e não aceita o piso econômico.")
  if (isLite(p)) add("lite", ["floorStyle"], "O modo vaso não combina com o piso leve (o corpo em vaso já não tem piso maciço).")
  const removable = removableIds(p)
  if (removable.length) add("removable", ["wallModes"], "O modo vaso não suporta divisórias removíveis.", removable)
  const tall = tallIds(walls(withIds(p.layout), cavityContext(p)), p.wallModes)
  const sides = WALL_SIDES.filter((side) => tallOf(p).sides[side])
  if (tall.length || sides.length) add("tall", ["wallModes", "tall"], "O modo vaso não suporta divisórias altas.", tall)
  const cut = liveDividerCutouts(p)
  if (cut.length) {
    add(
      "dividerCutouts",
      ["dividerCutouts"],
      "Recortes nas divisórias não combinam com o modo vaso: a divisória do vaso fica presa numa ponta por camada, e acima do fundo do recorte o pedaço do lado solto ficaria uma ilha na camada (o vaso precisa de um contorno só).",
      cut
    )
  }
  if (p.thumbscrew) add("thumbscrew", ["thumbscrew"], "O modo vaso não suporta o thumbscrew: o pé-inserto colado teria de segurar o aperto do parafuso.")
  if (p.slidingLid) add("slidingLid", ["slidingLid"], "O modo vaso não suporta a tampa deslizante: a parede de duas linhas não segura as guias.")
  if (hasPockets(p)) add("pockets", ["pocketFills", "pocketItems"], "O modo vaso não suporta bolsões: o fundo do vaso tem só as camadas de fundo, sem piso maciço onde cortá-los.")
  if (p.floorFillet) add("floorFillet", ["floorFillet"], "O modo vaso não suporta o fundo arredondado (bandeja).")
  if (p.wallPattern?.enabled) add("wallPattern", ["wallPattern"], "O modo vaso não aceita furos nas paredes: cada furo abre a parede e a camada deixa de ter um contorno só.")
  if (p.floorPattern?.enabled) add("floorPattern", ["floorPattern"], "O modo vaso não aceita fundo furado: o fundo do vaso fica sobre pés-inserto colados.")
  return out
}

export function vaseEnumChecks(p: BinParams): VaseCheck[] {
  const out: VaseCheck[] = []
  if (!VASE_INSERTS.includes(p.vaseInserts)) out.push({ rule: "bin.vase.enums", instance: "vaseInserts", fields: ["vaseInserts"], text: "Seleção de pés inválida." })
  if (!["fine", "visible"].includes(p.vaseSlit)) out.push({ rule: "bin.vase.enums", instance: "vaseSlit", fields: ["vaseSlit"], text: "Tipo de fenda inválido." })
  return out
}

/**
 * At least 32 Float32 steps at the bin's largest half extent, so the kernel and the written file keep it open
 * (a 1e-6 slit loses its mesh on a 4 × 3 bin).
 */
export function vaseMinOpening(p: Pick<BinParams, "cellsX" | "cellsY">): number {
  const half = Math.max(binOuterSize(p.cellsX), binOuterSize(p.cellsY), 1) / 2
  const step = Number.isFinite(half) ? 2 ** (Math.floor(Math.log2(half)) - 23) : 0
  return Math.max(VASE_MIN_OPENING, 32 * step)
}

export const VASE_MIN_OPENING = 0.001

/** A value of an inactive alternative is not checked: its field is hidden and the builder never reads it. */
export function vaseDomainChecks(p: BinParams): VaseCheck[] {
  const out: VaseCheck[] = []
  const visible = p.vaseSlit === "visible"
  const min = vaseMinOpening(p)
  const positive = ["vaseExtrusionWidth", "vaseLayerHeight"] as const
  const dividers = wallCount(p.layout) > 0
  const openings = [visible ? ("vaseVisibleSlitWidth" as const) : ("vaseSliceWidth" as const), ...(dividers ? (["vaseDividerGap"] as const) : [])]
  const wallIds = (): string[] => {
    try {
      return walls(withIds(p.layout), cavityContext(p)).map((w) => w.id)
    } catch {
      return []
    }
  }
  for (const k of [...positive, ...openings]) {
    const v = p[k]
    const floor = k === "vaseExtrusionWidth" || k === "vaseLayerHeight" ? 0 : min
    if (Number.isFinite(v) && (floor ? v >= floor : v > 0)) continue
    const label = VASE_FIELD_LABELS[k]!
    const minText = formatMm(min, 3)
    const text = !Number.isFinite(v)
      ? `Valor inválido: ${label.toLowerCase()} do modo vaso.`
      : k === "vaseDividerGap"
        ? v <= 0
          ? `A folga das divisórias (${fmt(v)}) precisa ser maior que 0: sem folga a ponta livre encosta na parede e fecha o compartimento (o vaso precisa de um contorno só).`
          : `A folga das divisórias (${formatMm(v, 6)}) precisa ser de pelo menos ${minText}: mais estreita, o motor de geometria e o arquivo a fecham.`
        : floor
          ? `${label} (${formatMm(v, 6)}) precisa ser de pelo menos ${minText}: mais estreita, o motor de geometria e o arquivo a fecham.`
          : `${label} do modo vaso precisa ser maior que 0 (está em ${fmt(v)}).`
    const ws = k === "vaseDividerGap" ? wallIds() : []
    out.push({ rule: "bin.vase.domain", instance: k, fields: [k], ...(ws.length ? { walls: ws } : {}), ...(Number.isFinite(v) ? { measured: [{ key: k, value: v }, { key: "min", value: floor }] } : {}), text })
  }
  if (!(Number.isSafeInteger(p.vaseBottomLayers) && p.vaseBottomLayers >= 1)) {
    out.push({ rule: "bin.vase.domain", instance: "vaseBottomLayers", fields: ["vaseBottomLayers"], text: "As camadas de fundo do modo vaso devem ser um inteiro ≥ 1." })
  }
  if (visible && !(Number.isFinite(p.vaseSlicerGapClosing) && p.vaseSlicerGapClosing >= 0)) {
    out.push({ rule: "bin.vase.domain", instance: "vaseSlicerGapClosing", fields: ["vaseSlicerGapClosing"], text: "O fechamento de lacunas do fatiador não pode ser negativo." })
  }
  if (dividers && !out.some((c) => c.instance === "vaseLayerHeight")) {
    const blocks = vaseStepBlocks(p)
    const limit = vaseStepLimit(p)
    if (blocks > limit) {
      out.push({
        rule: "bin.vase.domain",
        instance: "vaseSteps",
        fields: ["vaseLayerHeight"],
        measured: [
          { key: "blocks", value: blocks },
          { key: "limit", value: limit },
        ],
        text: `Divisórias demais para a altura de camada: ${blocks} blocos alternados (limite ${limit} com ${vaseLayers(p).count} camadas). Aumente a altura da camada ou use menos divisórias.`,
      })
    }
  }
  return out
}

/** The slicer closes cracks narrower than 2 × its gap closing radius. */
export function vaseSlicerChecks(p: BinParams): VaseCheck[] {
  if (p.vaseSlit !== "visible") return []
  const out: VaseCheck[] = []
  const closes = 2 * p.vaseSlicerGapClosing
  if (!(p.vaseVisibleSlitWidth > closes)) {
    out.push({
      rule: "bin.vase.slicer",
      instance: "slit",
      fields: ["vaseVisibleSlitWidth", "vaseSlicerGapClosing"],
      measured: [{ key: "closes", value: closes }],
      text: `A fenda visível (${fmt(p.vaseVisibleSlitWidth)}) precisa passar de 2 × ${fmt(p.vaseSlicerGapClosing)} = ${fmt(closes)}, senão o fatiador a fecha.`,
    })
  }
  if (wallCount(p.layout) > 0 && !(p.vaseDividerGap > closes)) {
    out.push({
      rule: "bin.vase.slicer",
      instance: "gap",
      fields: ["vaseDividerGap", "vaseSlicerGapClosing"],
      measured: [{ key: "closes", value: closes }],
      text: `A folga das divisórias (${fmt(p.vaseDividerGap)}) precisa passar de ${fmt(closes)}, senão o fatiador a fecha.`,
    })
  }
  return out
}

export function vaseBodyChecks(p: BinParams): VaseCheck[] {
  return binParamErrors(vaseBodyParams(p)).map((text, i) => ({ rule: "bin.vase.body", instance: String(i), fields: [], text }))
}

export function vaseGeometryChecks(p: BinParams): VaseCheck[] {
  const q = vaseBodyParams(p)
  const cut = enabledCutouts(q)
  if (cut.length > 1) {
    return [
      {
        rule: "bin.vase.cutouts",
        instance: "count",
        fields: ["wallCutouts"],
        sides: cut.map((c) => c.side),
        text: `No modo vaso só uma parede pode ter recorte (há ${cut.length}): com dois, as camadas acima deles se partem em duas e o fatiador não faz um caminho só. Deixe o recorte em uma parede.`,
      },
    ]
  }
  const out: VaseCheck[] = []
  const plan = vaseSlitPlan(p)
  const sideLabel = WALL_SIDE_LABELS[plan.side]
  const slitField: keyof BinParams = p.vaseSlit === "visible" ? "vaseVisibleSlitWidth" : "vaseSliceWidth"
  if (plan.problem?.kind === "notch") {
    out.push({
      rule: "bin.vase.slit",
      instance: plan.side,
      fields: ["wallCutouts"],
      sides: [plan.side],
      text: `Recorte da parede ${sideLabel}: no modo vaso a fenda vai no fundo do recorte, e não sobra ponto do fundo livre das divisórias que encostam nessa parede. Alargue o recorte, reduza o raio ou mova o recorte ou as divisórias.`,
    })
  } else if (plan.problem?.kind === "band") {
    out.push({
      rule: "bin.vase.slit",
      instance: plan.side,
      fields: [slitField, ...(cut.length ? (["wallCutouts"] as const) : [])],
      sides: [plan.side],
      measured: [
        { key: "width", value: plan.width },
        { key: "room", value: plan.problem.room },
      ],
      text: `A fenda de ${formatMm(plan.width, 3)} sai da faixa autorizada da parede ${sideLabel}: ${cut.length ? "o fundo do recorte" : "o trecho reto entre os cantos e as divisórias"} tem ${fmt(plan.problem.room)} livres. Use uma fenda mais estreita.`,
    })
  } else if (plan.problem?.kind === "depth") {
    out.push({
      rule: "bin.vase.slit",
      instance: plan.side,
      fields: ["vaseExtrusionWidth"],
      sides: [plan.side],
      ...(plan.obstacle?.kind === "divider" ? { walls: [plan.obstacle.wall] } : {}),
      measured: [
        { key: "depth", value: plan.depth },
        { key: "reach", value: plan.reach },
        { key: "limit", value: plan.limit },
      ],
      text: `A fenda atravessa ${fmt(plan.depth)} de material na parede ${sideLabel} (com o lip) e precisa parar antes ${
        plan.obstacle?.kind === "divider" ? `da divisória ${plan.obstacle.index + 1}` : `da parede ${WALL_SIDE_LABELS[plan.obstacle?.kind === "wall" ? plan.obstacle.side : "back"]}`
      }, a ${fmt(plan.limit)} da face externa: sobram ${fmt(Math.max(0, plan.limit - plan.depth))}, e a fenda precisa de ${fmt(2 * VASE_MIN_OVERREACH)}. Reduza a largura de extrusão${plan.obstacle?.kind === "divider" ? ", afaste a divisória" : ""} ou desative o modo vaso.`,
    })
  }
  if (cut.length === 1 && !out.length) {
    // A divider along the notched wall within reach of the notch or the cut would be cut loose.
    const { side, shape } = cut[0]
    const ctx = cavityContext(q)
    const d = ctx.thickness
    const W = binOuterSize(q.cellsX)
    const D = binOuterSize(q.cellsY)
    const inset = Math.max(cutoutInset(q), plan.reach)
    const along = side === "front" || side === "back" ? "y" : "x"
    const reach = side === "front" ? -D / 2 + inset : side === "back" ? D / 2 - inset : side === "left" ? -W / 2 + inset : W / 2 - inset
    const close = walls(withIds(q.layout), ctx).filter((w) => {
      if (w.axis !== along || !(w.from < shape.u1 && w.to > shape.u0)) return false
      return side === "front" || side === "left" ? w.pos - d / 2 < reach : w.pos + d / 2 > reach
    })
    if (close.length) {
      out.push({
        rule: "bin.vase.cutouts",
        instance: "parallel",
        fields: ["wallCutouts"],
        sides: [side],
        walls: close.map((w) => w.id),
        measured: [{ key: "inset", value: inset }],
        text: `Recorte da parede ${WALL_SIDE_LABELS[side]}: uma divisória paralela fica a menos de ${fmt(inset)} da face externa no trecho do recorte; no modo vaso o recorte e a fenda a soltariam. Afaste a divisória ou mova o recorte.`,
      })
    }
  }
  vaseBars(p).forEach((bar) => {
    if (bar.free > BAR_MIN && bar.bonded) return
    const n = bar.index + 1
    const limit = bar.gapLimit
    const both = bar.uses.from && bar.uses.to
    const text = !(limit > 0)
      ? `A divisória ${n} não tem trecho útil no modo vaso (fica no canto da caixa ou presa numa divisória sem material ali). Mova a divisória ou desative o modo vaso.`
      : !bar.bonded
        ? `A divisória ${n} se apoia perto da ponta da divisória ${(bar.host ?? 0) + 1}, onde a folga alterna a cada camada, e fica sem ligação em metade delas. Reduza a folga para menos de ${fmt(limit)} ou mova a divisória.`
        : both
          ? `A folga de ${fmt(p.vaseDividerGap)} nas duas pontas deixa a divisória ${n} sem trecho comum entre as camadas (as pontas se alternam a cada camada). Reduza para menos de ${fmt(limit)} ou desative o modo vaso.`
          : `A folga de ${fmt(p.vaseDividerGap)} deixa a divisória ${n} sem trecho útil. Reduza para menos de ${fmt(limit)} ou desative o modo vaso.`
    out.push({
      rule: "bin.vase.bar",
      instance: bar.wall.id,
      fields: ["vaseDividerGap"],
      walls: [bar.wall.id],
      measured: [
        { key: "free", value: bar.free },
        { key: "gapLimit", value: limit },
      ],
      text,
    })
  })
  return out
}

export function vaseInsertChecks(p: BinParams): VaseCheck[] {
  const out: VaseCheck[] = []
  const add = (text: string, i: number, fields: (keyof BinParams)[] = []) => out.push({ rule: "bin.vase.inserts", instance: String(i), fields, text })
  const attachments = attachmentErrors(p)
  attachments.forEach((t, i) => add(t, i))
  if (p.holes !== "none" && !attachments.length) {
    const deepest = deepestHole(p)
    // None for the side-pocket magnets: their depth is the pocket's.
    const screw = (p.holes === "screw" || p.holes === "magnet+screw") && p.screwDepth >= FOOT_HEIGHT
    const magnet = (p.holes === "magnet" || p.holes === "magnet+screw") && !sideInsert(p) && p.magnetDepth >= FOOT_HEIGHT
    const fields: (keyof BinParams)[] = [...(screw ? (["screwDepth"] as const) : []), ...(magnet ? (["magnetDepth"] as const) : [])]
    if (deepest >= FOOT_HEIGHT) add(`No modo vaso os furos ficam nos pés (${fmt(FOOT_HEIGHT)} de altura): ${fmt(deepest)} atravessaria o pé.`, out.length, fields)
  }
  return out
}

export function vaseTextChecks(p: BinParams): VaseCheck[] {
  return binBottomText(p).errors.map((text, i) => ({ rule: "bin.vase.text", instance: String(i), fields: [], text }))
}

export function vaseChecks(p: BinParams): VaseCheck[] {
  const out = [...vaseModeChecks(p), ...vaseEnumChecks(p)]
  const domain = vaseDomainChecks(p)
  out.push(...domain)
  // Every number below needs the domain.
  if (domain.length) return out
  out.push(...vaseSlicerChecks(p))
  const body = vaseBodyChecks(p)
  out.push(...body)
  if (body.length) return out
  out.push(...vaseGeometryChecks(p))
  out.push(...vaseInsertChecks(p))
  if (!out.length) out.push(...vaseTextChecks(p))
  return out
}

function vaseParamErrors(p: BinParams): string[] {
  return vaseChecks(p).map((c) => c.text)
}

/** Numeric construction margin, not a printing value. */
export const VASE_SLIT_REACH = 3

/** Numeric construction margin, not a printing value. */
export const VASE_SLIT_MARGIN = 0.4

/** Numeric margins for a tight clearance: the cut then stops halfway between the wall's inner face and the obstacle. */
export const VASE_MIN_OVERREACH = 0.05

/** Numeric handling. */
const BAR_MIN = 1e-6

/** The built inner corner is inscribed, so material reaches up to this much further in than the true arc. */
const CORNER_SAG = BIN_OUTER_RADIUS * (1 - Math.cos(((PREVIEW_RESOLUTION.arcStepDeg / 2) * Math.PI) / 180))

/** Dir −1 approaches z from below, +1 from above; undefined outside the stack. */
function stackInset(stack: readonly Section[], W: number, z: number, dir: -1 | 1): number | undefined {
  for (let i = 0; i + 1 < stack.length; i++) {
    const a = stack[i]
    const b = stack[i + 1]
    if (!(b.z > a.z)) continue
    const inside = dir < 0 ? z > a.z && z <= b.z : z >= a.z && z < b.z
    if (!inside) continue
    const t = Math.min(1, Math.max(0, (z - a.z) / (b.z - a.z)))
    return (W - (a.width + t * (b.width - a.width))) / 2
  }
  return undefined
}

/**
 * The union of the stacks is the widest at every height, so this is the largest over z of the smallest stack
 * inset. Exact for piecewise-linear lofts: evaluated at every section height, both ends and every crossing.
 */
export function vaseMaxInset(stacks: readonly (readonly Section[])[], W: number, z0: number, z1: number): number {
  const zs = new Set<number>([z0, z1])
  for (const s of stacks) for (const sec of s) if (sec.z > z0 && sec.z < z1) zs.add(sec.z)
  for (let i = 0; i < stacks.length; i++) {
    for (let j = i + 1; j < stacks.length; j++) {
      for (let a = 0; a + 1 < stacks[i].length; a++) {
        const [a0, a1] = [stacks[i][a], stacks[i][a + 1]]
        if (!(a1.z > a0.z)) continue
        for (let b = 0; b + 1 < stacks[j].length; b++) {
          const [b0, b1] = [stacks[j][b], stacks[j][b + 1]]
          if (!(b1.z > b0.z)) continue
          const lo = Math.max(a0.z, b0.z, z0)
          const hi = Math.min(a1.z, b1.z, z1)
          if (!(hi > lo)) continue
          const fa = (z: number) => a0.width + ((z - a0.z) / (a1.z - a0.z)) * (a1.width - a0.width)
          const fb = (z: number) => b0.width + ((z - b0.z) / (b1.z - b0.z)) * (b1.width - b0.width)
          const g0 = fa(lo) - fb(lo)
          const g1 = fa(hi) - fb(hi)
          if (g0 * g1 < 0) zs.add(lo + (g0 / (g0 - g1)) * (hi - lo))
        }
      }
    }
  }
  let worst = -Infinity
  // An empty range is the one height z0, read from above.
  const point = !(z1 > z0)
  for (const z of zs) {
    for (const dir of [-1, 1] as const) {
      if (point ? dir < 0 : (dir < 0 && !(z > z0)) || (dir > 0 && !(z < z1))) continue
      let open = Infinity
      for (const s of stacks) {
        const d = stackInset(s, W, z, dir)
        if (d !== undefined) open = Math.min(open, d)
      }
      worst = Math.max(worst, open)
    }
  }
  return worst
}

/** Grows with d, so the deepest inset gives the deepest wall. */
export function vaseWallDepth(d: number, u: number, half: number): number {
  const R = BIN_OUTER_RADIUS
  const r = Math.max(0, R - d)
  const straight = half - Math.max(R, d)
  const a = Math.abs(u)
  if (a <= straight) return d
  const dx = a - straight
  if (!(dx < r)) return Infinity
  return d + r - Math.sqrt(r * r - dx * dx) + CORNER_SAG
}

export type VaseSlitProblem = { kind: "notch" } | { kind: "band"; room: number } | { kind: "depth" }

/**
 * The one plan the cutter (vase.ts) and validation share. `u` is x on the front and back walls, y on the left
 * and right; `band` keeps corners and divider attachments whole; `reach` = depth + VASE_SLIT_MARGIN; `limit`
 * is how far it may go without cutting a parallel divider.
 */
export interface VaseSlitPlan {
  side: WallSide
  obstacle?: { kind: "divider"; wall: string; index: number } | { kind: "wall"; side: WallSide }
  u: number | null
  width: number
  band: [number, number] | null
  depth: number
  reach: number
  limit: number
  problem: VaseSlitProblem | null
}

export function vaseSlitPlan(p: BinParams): VaseSlitPlan {
  const q = vaseBodyParams(p)
  const ctx = cavityContext(p)
  const d = ctx.thickness
  const s = vaseSlitWidth(p)
  const W = binOuterSize(p.cellsX)
  const D = binOuterSize(p.cellsY)
  const floor = vaseFloorTop(p)
  const notch = vaseNotch(p)
  const side: WallSide = notch?.side ?? "front"
  const alongX = side === "front" || side === "back"
  const half = (alongX ? W : D) / 2
  const across = (alongX ? D : W) / 2
  // The whole height, notch or not: where the lip is deeper than the notch's inset a ring of lip survives it.
  const zTop = binEnvelope(p).z
  const dMax = vaseMaxInset(openSpaceStacks(q), W, floor, zTop - floor > 1e-9 ? zTop : floor)
  const depthAt = (u: number) => Math.max(vaseWallDepth(dMax, u - s / 2, half), vaseWallDepth(dMax, u + s / 2, half))
  const opposite: WallSide = side === "front" ? "back" : side === "back" ? "front" : side === "left" ? "right" : "left"
  type Obstacle = NonNullable<VaseSlitPlan["obstacle"]>
  // The deepest inset again, measured from the near outer face.
  const far = 2 * across - dMax
  const reachOf = (depth: number, limit: number) => depth + Math.min(VASE_SLIT_MARGIN, (limit - depth) / 2)
  const fitsReach = (depth: number, limit: number) => limit - depth >= 2 * VASE_MIN_OVERREACH - 1e-12
  const plan = (u: number | null, band: [number, number] | null, limit: number, problem: VaseSlitProblem | null, obstacle: Obstacle = { kind: "wall", side: opposite }): VaseSlitPlan => {
    const depth = u === null ? dMax : depthAt(u)
    return { side, obstacle, u, width: s, band, depth, reach: Number.isFinite(depth) ? reachOf(depth, limit) : depth, limit, problem }
  }
  const eps = 1e-6
  const fits = (u: number, band: [number, number]) => u - s / 2 >= band[0] - 1e-9 && u + s / 2 <= band[1] + 1e-9

  if (notch) {
    const { shape } = notch
    const flat = Math.max(0, shape.bottomWidth / 2 - shape.radius)
    // The numeric margin includes touching.
    const ends = walls(withIds(p.layout), ctx).filter((w) => endsOn(w, false, side, ctx.rect) || endsOn(w, true, side, ctx.rect))
    const stretches = (lo: number, hi: number, grow: number): [number, number][] => {
      const blocked = ends.map((w) => [w.pos - d / 2 - grow - eps, w.pos + d / 2 + grow + eps] as const).sort((a, b) => a[0] - b[0])
      const free: [number, number][] = []
      let cursor = lo
      for (const [b0, b1] of blocked) {
        if (b0 > cursor && cursor <= hi) free.push([cursor, Math.min(b0, hi)])
        cursor = Math.max(cursor, b1)
      }
      if (cursor <= hi) free.push([cursor, hi])
      return free
    }
    const centres = stretches(shape.centre - flat, shape.centre + flat, s / 2)
    if (!centres.length) return plan(null, null, far, { kind: "notch" })
    const [lo, hi] = centres.reduce((x, y) => (y[1] - y[0] > x[1] - x[0] ? y : x))
    const u = (lo + hi) / 2
    const bands = stretches(shape.centre - shape.bottomWidth / 2, shape.centre + shape.bottomWidth / 2, 0)
    const band = bands.find((b) => u >= b[0] && u <= b[1]) ?? null
    if (!band || !fits(u, band) || !Number.isFinite(depthAt(u))) return plan(null, band, far, { kind: "band", room: band ? band[1] - band[0] : 0 })
    if (!fitsReach(depthAt(u), far)) return plan(null, band, far, { kind: "depth" })
    return plan(u, band, far, null)
  }

  const straight = half - Math.max(BIN_OUTER_RADIUS, dMax)
  const layout = withIds(p.layout)
  const front = compartments(layout, ctx).filter((c) => Math.abs(c.rect.y0 - ctx.rect.y0) < 1e-6)
  const ws = walls(layout, ctx)
  let room = 0
  let tight: { limit: number; obstacle: Obstacle } | null = null
  for (const c of front) {
    const band: [number, number] = [Math.max(c.rect.x0, -straight), Math.min(c.rect.x1, straight)]
    const behind = c.rect.y1 < ctx.rect.y1 - 1e-6 ? ws.findIndex((w) => w.axis === "y" && Math.abs(w.pos - ctx.thickness / 2 - c.rect.y1) < 1e-6 && w.from < c.rect.x1 && w.to > c.rect.x0) : -1
    const limit = c.rect.y1 < ctx.rect.y1 - 1e-6 ? Math.min(c.rect.y1 + across, far) : far
    const obstacle: Obstacle = behind >= 0 && c.rect.y1 + across <= far ? { kind: "divider", wall: ws[behind].id, index: behind } : { kind: "wall", side: opposite }
    const width = band[1] - band[0]
    if (!(width >= s)) {
      room = Math.max(room, Math.max(0, width))
      continue
    }
    const centre = (c.rect.x0 + c.rect.x1) / 2
    const u = fits(centre, band) ? centre : (band[0] + band[1]) / 2
    if (!fitsReach(depthAt(u), limit)) {
      if (!tight || limit > tight.limit) tight = { limit, obstacle }
      continue
    }
    return plan(u, band, limit, null, obstacle)
  }
  if (tight) return plan(null, null, tight.limit, { kind: "depth" }, tight.obstacle)
  return plan(null, null, far, { kind: "band", room })
}

export function vaseGapLimit(p: BinParams): number {
  return Math.min(Infinity, ...vaseBars(p).map((b) => b.gapLimit))
}

function vaseNotch(p: BinParams) {
  return enabledCutouts(vaseBodyParams(p))[0] ?? null
}

const nearly = (a: number, b: number) => Math.abs(a - b) < 1e-6

function endsOn(w: Wall, high: boolean, side: WallSide, rect: { x0: number; x1: number; y0: number; y1: number }): boolean {
  if (side === "front" || side === "back") return w.axis === "x" && (high ? side === "back" && nearly(w.to, rect.y1) : side === "front" && nearly(w.from, rect.y0))
  return w.axis === "y" && (high ? side === "right" && nearly(w.to, rect.x1) : side === "left" && nearly(w.from, rect.x0))
}

/**
 * mm: each end of a bar holds in the layers whose top is at or below its limit. An end standing against the
 * notched wall inside the notch's span would hang loose above the notch bottom.
 */
export function vaseEndLimits(p: BinParams, w: Wall): { from: number; to: number } {
  const free = { from: Infinity, to: Infinity }
  const notch = vaseNotch(p)
  if (!notch || !(notch.shape.zBottom < dividerTop(p))) return free
  const ctx = cavityContext(p)
  const d = ctx.thickness
  if (!(w.pos + d / 2 > notch.shape.u0 && w.pos - d / 2 < notch.shape.u1)) return free
  if (endsOn(w, false, notch.side, ctx.rect)) return { ...free, from: notch.shape.zBottom }
  if (endsOn(w, true, notch.side, ctx.rect)) return { ...free, to: notch.shape.zBottom }
  return free
}

/** Layer k spans [floor + k·h, min(floor + (k + 1)·h, top)); a last layer thinner than the slack merges down. */
export function vaseLayers(p: BinParams): { floor: number; h: number; top: number; count: number } {
  const floor = vaseFloorTop(p)
  const h = p.vaseLayerHeight
  const top = dividerTop(p)
  const span = (top - floor) / h
  const count = Number.isFinite(span) && span > 0 ? Math.max(1, Math.ceil(span - LAYER_SLACK)) : 1
  return { floor, h, top, count }
}

/**
 * mm, numeric: a bar's free end facing another bar stops this far off that bar's face, leaving a skin on it; the
 * gap is kept past the skin.
 */
export function vaseHostSkin(p: Pick<BinParams, "cellsX" | "cellsY">): number {
  return vaseMinOpening(p)
}

/** One block of air per divider and layer (an upper bound: a divider held at one end only merges its blocks). */
export function vaseStepBlocks(p: BinParams): number {
  return wallCount(p.layout) * vaseLayers(p).count
}

/**
 * The most blocks that keep the preview near ~500 ms. A block costs more with more layers, as one end's steps fan
 * out over the whole face they cut. Measured on the bench host (Node, preview):
 * t ≈ 0.2 ms × blocks × (1 + layers / 667) + ~40 ms.
 */
export function vaseStepLimit(p: BinParams): number {
  return Math.floor(VASE_STEP_BUDGET / (1 + vaseLayers(p).count / VASE_STEP_LAYERS))
}

/** Weighted blocks: the 500 ms preview budget less the ~40 ms base, at 0.2 ms each. */
export const VASE_STEP_BUDGET = 2300

/** Layers at which a block costs twice as much (fitted). */
export const VASE_STEP_LAYERS = 667

/** Layer counts; a grid height this close to the top is the top. */
const LAYER_SLACK = 1e-6

/** Even layers hold at `from`, odd at `to`, unless only one end can hold there. */
export function vaseLayerEnd(bar: Pick<VaseBar, "limits">, layers: ReturnType<typeof vaseLayers>, k: number): "from" | "to" {
  const top = Math.min(layers.floor + (k + 1) * layers.h, layers.top)
  const canFrom = top <= bar.limits.from + 1e-9
  const canTo = top <= bar.limits.to + 1e-9
  if (canFrom && canTo) return k % 2 === 0 ? "from" : "to"
  return canFrom ? "from" : "to"
}

export function vaseSlit(p: BinParams): { side: WallSide; u: number } | null {
  const plan = vaseSlitPlan(p)
  return plan.u === null || plan.problem ? null : { side: plan.side, u: plan.u }
}

/**
 * Along the wall: `held.from` is the bar in a layer held at `from` (the far end short by the gap), `held.to` the
 * same at `to`, and `core` what every layer shares. `uses` says which ends some layer holds at. `free`: the length a
 * layer adds to the one below (≤ 0: no useful bar). `bonded`: every end in use lands on material in every layer.
 * `gapLimit`: the largest gap that keeps a useful, bonded bar.
 */
export interface VaseBar {
  wall: Wall
  index: number
  held: { from: [number, number]; to: [number, number] }
  core: [number, number]
  limits: { from: number; to: number }
  uses: { from: boolean; to: boolean }
  free: number
  bonded: boolean
  /** Index of the bar this one fails to bond to. */
  host?: number
  gapLimit: number
}

export function vaseBars(p: BinParams): VaseBar[] {
  const q = vaseBodyParams(p)
  const ctx = cavityContext(p)
  const ws = walls(withIds(p.layout), ctx)
  if (!ws.length) return []
  const t = q.wallThickness
  const d = ctx.thickness
  const W = binOuterSize(p.cellsX)
  const D = binOuterSize(p.cellsY)
  const gap = p.vaseDividerGap
  const floor = vaseFloorTop(p)
  const layers = vaseLayers(p)
  const skin = vaseHostSkin(p)
  const dMax = vaseMaxInset(openSpaceStacks(q), W, floor, Math.max(floor, dividerTop(p)))
  // A face in the end wall's corner may lie inside the perpendicular wall at some heights: the bar is fused
  // there and closes no compartment, so those heights don't count, and a face buried at every height counts not at all.
  const faceDepth = (u: number, half: number) => {
    const deepest = vaseWallDepth(dMax, u, half)
    if (Number.isFinite(deepest)) return deepest
    return Number.isFinite(vaseWallDepth(t, u, half)) ? Math.max(BIN_OUTER_RADIUS + CORNER_SAG, dMax) : 0
  }
  const retreat = (w: Wall) => {
    const half = (w.axis === "x" ? W : D) / 2
    return Math.max(0, Math.max(faceDepth(w.pos - d / 2, half), faceDepth(w.pos + d / 2, half)) - t)
  }
  const bars = ws.map((w, index) => {
    const [c0, c1] = w.axis === "x" ? [ctx.rect.y0, ctx.rect.y1] : [ctx.rect.x0, ctx.rect.x1]
    const atFrom = nearly(w.from, c0)
    const atTo = nearly(w.to, c1)
    const backFrom = atFrom ? retreat(w) : 0
    const backTo = atTo ? retreat(w) : 0
    const held = {
      from: [w.from - (atFrom ? t : d / 2), w.to - gap - backTo - (atTo ? 0 : skin)] as [number, number],
      to: [w.from + gap + backFrom + (atFrom ? 0 : skin), w.to + (atTo ? t : d / 2)] as [number, number],
    }
    const limits = vaseEndLimits(p, w)
    const ends = Array.from({ length: Math.min(layers.count, 2) }, (_, k) => vaseLayerEnd({ limits }, layers, k))
    // Past the first two layers only a limited end can drop out, and the other end then holds.
    if (layers.count > 2 && (limits.from < Infinity || limits.to < Infinity)) ends.push(vaseLayerEnd({ limits }, layers, layers.count - 1))
    const uses = { from: ends.includes("from"), to: ends.includes("to") }
    const both = uses.from && uses.to
    const free = both ? held.from[1] - held.to[0] : uses.from ? held.from[1] - w.from : w.to - held.to[0]
    const skins = { from: atFrom ? 0 : skin, to: atTo ? 0 : skin }
    const room = both
      ? (w.to - w.from - backFrom - backTo - skins.from - skins.to) / 2
      : uses.from
        ? w.to - w.from - backTo - skins.to
        : w.to - w.from - backFrom - skins.from
    const core: [number, number] = [uses.to ? held.to[0] : held.from[0], uses.from ? held.from[1] : held.to[1]]
    return { wall: w, index, held, core, limits, uses, free, room }
  })
  return bars.map(({ room, ...b }) => {
    const w = b.wall
    const [c0, c1] = w.axis === "x" ? [ctx.rect.y0, ctx.rect.y1] : [ctx.rect.x0, ctx.rect.x1]
    let bonded = true
    let failed: number | undefined
    let bondLimit = Infinity
    for (const end of ["from", "to"] as const) {
      if (!b.uses[end]) continue
      const at = end === "from" ? w.from : w.to
      if (nearly(at, end === "from" ? c0 : c1)) continue
      const centre = end === "from" ? at - d / 2 : at + d / 2
      const host = bars.find((h) => h.wall.axis !== w.axis && nearly(h.wall.pos, centre) && w.pos >= h.wall.from - 1e-6 && w.pos <= h.wall.to + 1e-6)
      if (!host) continue
      // The host's material in every layer must cover this bar's whole width.
      if (!(host.core[0] <= w.pos - d / 2 + 1e-9 && host.core[1] >= w.pos + d / 2 - 1e-9)) {
        bonded = false
        failed ??= host.index
      }
      if (host.uses.to) bondLimit = Math.min(bondLimit, gap + (w.pos - d / 2 - host.core[0]))
      if (host.uses.from) bondLimit = Math.min(bondLimit, gap + (host.core[1] - (w.pos + d / 2)))
    }
    return { ...b, bonded, ...(failed !== undefined ? { host: failed } : {}), gapLimit: Math.min(room, bondLimit) }
  })
}

export function foot(wasm: ManifoldToplevel, res: Resolution, division = 1): Manifold {
  return loftSections(wasm, footSections(division), res)
}

export const FOOT_DIVISIONS: readonly number[] = [1, 2, 3, 4]

/**
 * Every width reduced by 42 − 42 / k, keeping the profile heights, insets and corner radii.
 * k = 1 is the spec foot.
 */
export function footSections(division = 1): Section[] {
  const shrink = PITCH - PITCH / division
  return FOOT_SECTIONS.map((s) => ({ z: s.z, width: s.width - shrink, depth: s.width - shrink, radius: s.radius }))
}

export function footBottomHalf(division = 1): number {
  return footSections(division)[0].width / 2
}

export function footCount(cells: number, division = 1): number {
  return Math.round(cells * division)
}

/** The nearest whole number of feet of 1/k, at least one. Shared by the size fields and the 3D resize handles. */
export function snapCellsToFeet(cells: number, division = 1): number {
  return Math.max(1, Math.round(cells * division)) / division
}

export function footCentres(p: Pick<BinParams, "cellsX" | "cellsY" | "footDivision">): [number, number][] {
  const k = p.footDivision ?? 1
  const pitch = PITCH / k
  const nx = footCount(p.cellsX, k)
  const ny = footCount(p.cellsY, k)
  const out: [number, number][] = []
  for (let ix = 0; ix < nx; ix++) {
    for (let iy = 0; iy < ny; iy++) out.push([(ix - (nx - 1) / 2) * pitch, (iy - (ny - 1) / 2) * pitch])
  }
  return out
}

export function cellCentres(cellsX: number, cellsY: number): [number, number][] {
  const out: [number, number][] = []
  for (let ix = 0; ix < cellsX; ix++) {
    for (let iy = 0; iy < cellsY; iy++) {
      out.push([(ix - (cellsX - 1) / 2) * PITCH, (iy - (cellsY - 1) / 2) * PITCH])
    }
  }
  return out
}

export function holeCentres(cellsX: number, cellsY: number): [number, number][] {
  const out: [number, number][] = []
  for (const [cx, cy] of cellCentres(cellsX, cellsY)) {
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) out.push([cx + sx * HOLE_OFFSET, cy + sy * HOLE_OFFSET])
    }
  }
  return out
}

/** A multiple of 4 so the polygon has vertices on both axes (its bounding box is the exact diameter). */
function circleSegments(res: Resolution): number {
  return 4 * Math.ceil(360 / res.arcStepDeg / 4)
}

export interface HoleSite {
  x: number
  y: number
  sx: 1 | -1
  sy: 1 | -1
}

/**
 * "corners" keeps the outward hole of each corner cell.
 */
export function binHoleSites(p: BinParams): HoleSite[] {
  if (p.holes === "none") return []
  const k = p.footDivision ?? 1
  if (k > 1) {
    // Sub-grid feet: only the bin's outer corners, 8 mm in from its grid edges (spec).
    const hx = (PITCH * p.cellsX) / 2 - (PITCH / 2 - HOLE_OFFSET)
    const hy = (PITCH * p.cellsY) / 2 - (PITCH / 2 - HOLE_OFFSET)
    return [-1, 1].flatMap((sx) => [-1, 1].map((sy) => ({ x: sx * hx, y: sy * hy, sx: sx as 1 | -1, sy: sy as 1 | -1 })))
  }
  const cells = cellCentres(p.cellsX, p.cellsY)
  const xs = cells.map((c) => c[0])
  const ys = cells.map((c) => c[1])
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  const sites: HoleSite[] = []
  for (const [cx, cy] of cells) {
    for (const sx of [-1, 1] as const) {
      for (const sy of [-1, 1] as const) {
        const outward = (sx < 0 ? cx === x0 : cx === x1) && (sy < 0 ? cy === y0 : cy === y1)
        if (p.holeLayout === "corners" && !outward) continue
        sites.push({ x: cx + sx * HOLE_OFFSET, y: cy + sy * HOLE_OFFSET, sx, sy })
      }
    }
  }
  return sites
}

function hasRelease(p: BinParams): boolean {
  return p.magnetRelease !== "off" && hasMagnet(p)
}

export type { MagnetStyle }
export { MAGNET_STYLES }

const hasMagnet = (p: BinParams) => p.holes === "magnet" || p.holes === "magnet+screw"

export function sideInsert(p: BinParams): boolean {
  return hasMagnet(p) && isSideStyle(p.magnetStyle)
}

export function sidePocketSize(p: BinParams): { diameter: number; height: number; floor: number } {
  if (p.magnetStyle === "captive") return { diameter: MAGNET_HOLE_DIAMETER, height: p.captiveHeight, floor: p.sidePocketFloor }
  return { diameter: p.refinedDiameter, height: p.refinedHeight, floor: p.sidePocketFloor }
}

function magnetTop(p: BinParams): number {
  if (!sideInsert(p)) return p.magnetDepth
  const pk = sidePocketSize(p)
  return pk.floor + pk.height
}

function holeShape(p: BinParams): MagnetHoleShape {
  return { style: p.magnetStyle ?? "round", chamfer: p.magnetChamfer ?? 0, ribDiameter: p.magnetRibDiameter, ribCount: p.magnetRibCount }
}

function bottomChamfer(p: BinParams): number {
  return sideInsert(p) ? 0 : (p.magnetChamfer ?? 0)
}

function openingRadius(p: BinParams): number {
  return (hasMagnet(p) ? MAGNET_HOLE_DIAMETER : SCREW_HOLE_DIAMETER) / 2
}

/**
 * The rotating pattern first, else the other axis;
 * null for an inner hole.
 */
export function sideDirection(p: BinParams, site: HoleSite): Vec2 | null {
  const reach = SIDE_SLOT_LENGTH
  const outX = Math.abs(Math.abs(site.x + site.sx * reach) - (PITCH * p.cellsX) / 2) < 1e-6
  const outY = Math.abs(Math.abs(site.y + site.sy * reach) - (PITCH * p.cellsY) / 2) < 1e-6
  const x: Vec2 = [site.sx, 0]
  const y: Vec2 = [0, site.sy]
  const preferX = site.sx * site.sy > 0
  if (preferX ? outX : outY) return preferX ? x : y
  if (preferX ? outY : outX) return preferX ? y : x
  return null
}

function releaseReach(p: BinParams): number {
  return MAGNET_HOLE_DIAMETER / 2 + p.magnetReleaseLength + p.magnetReleaseWidth / 2
}

function releaseDirection(p: BinParams, sx: 1 | -1, sy: 1 | -1): Vec2 {
  const inward = p.magnetRelease === "inner" || (p.magnetRelease === "auto" && !isLite(p))
  const s = inward ? -Math.SQRT1_2 : Math.SQRT1_2
  return [s * sx, s * sy]
}

function magnetReleaseErrors(p: BinParams): string[] {
  if (p.magnetRelease === undefined || p.magnetRelease === "off") return []
  if (!MAGNET_RELEASES.includes(p.magnetRelease)) return ["Tipo de alívio do ímã inválido."]
  if (!(Number.isFinite(p.magnetReleaseWidth) && p.magnetReleaseWidth > 0 && Number.isFinite(p.magnetReleaseLength) && p.magnetReleaseLength > 0)) {
    return ["Largura e comprimento do alívio do ímã devem ser maiores que 0."]
  }
  return []
}

/** The release slot's capsule is a slight superset at its start, inside the magnet disc. */
interface Capsule {
  a: Vec2
  b: Vec2
  r: number
  /** "pocket" and "slot" are inside the foot; the slot leaves the foot on purpose. */
  kind: "hole" | "release" | "pocket" | "slot"
}

function siteFootprint(p: BinParams, site: HoleSite): Capsule[] {
  const c: Vec2 = [site.x, site.y]
  if (sideInsert(p)) {
    const pk = sidePocketSize(p)
    const [dx, dy] = sideDirection(p, site) ?? [site.sx, 0]
    const r = pk.diameter / 2
    const at = (d: number): Vec2 => [site.x + dx * d, site.y + dy * d]
    return [
      { a: c, b: c, r, kind: "pocket" },
      { a: c, b: at(SIDE_SLOT_LENGTH), r, kind: "slot" },
      { a: at(-SIDE_POKE_FROM), b: at(-SIDE_POKE_TO), r: SIDE_POKE_WIDTH / 2, kind: "hole" },
    ]
  }
  const out: Capsule[] = [{ a: c, b: c, r: openingRadius(p) + bottomChamfer(p), kind: "hole" }]
  if (hasRelease(p)) {
    const [dx, dy] = releaseDirection(p, site.sx, site.sy)
    const w = p.magnetReleaseWidth
    const len = releaseReach(p) - w / 2
    out.push({ a: c, b: [site.x + dx * len, site.y + dy * len], r: w / 2, kind: "release" })
  }
  return out
}

/** Absorbs float noise so shapes touching up to rounding count as touching. Not a printing tolerance. */
const FOOTPRINT_EPS = 1e-6

/**
 * Checking against the rounded square shrunk by this is inside every generated polygon, whichever resolution
 * builds. The cutters' own circles are inscribed too, so they only get smaller.
 */
function cornerSagitta(R: number): number {
  return Math.max(
    ...[PREVIEW_RESOLUTION, EXPORT_RESOLUTION].map((res) => {
      const steps = Math.max(1, Math.ceil(90 / res.arcStepDeg))
      return R * (1 - Math.cos(Math.PI / (4 * steps)))
    })
  )
}

function discInsideRoundedSquare([x, y]: Vec2, r: number, o: Vec2, h: number, R: number): boolean {
  const u = Math.abs(x - o[0])
  const v = Math.abs(y - o[1])
  if (!(u + r < h - FOOTPRINT_EPS && v + r < h - FOOTPRINT_EPS)) return false
  if (r >= R) return true
  return Math.hypot(Math.max(0, u - (h - R)), Math.max(0, v - (h - R))) < R - r - FOOTPRINT_EPS
}

/** On the foot's bottom face (spec), the narrowest section the cutters open onto. No alternative layout is tried. */
function footprintProblems(p: BinParams): string[] {
  const sites = binHoleSites(p)
  if (!sites.length) return []
  const k = p.footDivision ?? 1
  const half = footBottomHalf(k)
  const radius = footSections(k)[0].radius
  const sag = cornerSagitta(radius)
  const h = half - sag
  const R = radius - sag
  const feet = footCentres(p)
  const errors = new Set<string>()
  const prints = sites.map((s) => siteFootprint(p, s))
  sites.forEach((site, i) => {
    let foot = feet[0]
    for (const f of feet) if (Math.hypot(f[0] - site.x, f[1] - site.y) < Math.hypot(foot[0] - site.x, foot[1] - site.y)) foot = f
    for (const c of prints[i]) {
      if (c.kind === "slot") continue
      if (c.kind === "pocket") {
        const floor = sidePocketSize(p).floor
        const sec = footSectionAt(footSections(k), floor)
        const sagZ = cornerSagitta(sec.radius)
        const wall = DEFAULT_MIN_WALL
        if (discInsideRoundedSquare(c.a, c.r + wall, foot, sec.width / 2 - sagZ, sec.radius - sagZ)) continue
        errors.add(`O bolso do ímã ficaria a menos de ${fmt(wall)} da face do pé; reduza o diâmetro do bolso.`)
        continue
      }
      if (discInsideRoundedSquare(c.a, c.r, foot, h, R) && discInsideRoundedSquare(c.b, c.r, foot, h, R)) continue
      errors.add(
        c.kind === "release"
          ? `O alívio do ímã sairia pela face de baixo do pé (${fmt(2 * half)}, cantos R${fmt(radius)}); reduza a largura ou o comprimento.`
          : k > 1
            ? `Furos não cabem em pés de 1/${k} (face de baixo de ${fmt(2 * half)}); use pés de ½ ou maiores, ou sem furos.`
            : `Os furos sairiam pela face de baixo do pé (${fmt(2 * half)}).`
      )
    }
  })
  // The margin covers the minimum wall.
  const reach = (cs: Capsule[], site: HoleSite) =>
    Math.max(...cs.flatMap((c) => [c.a, c.b].map((q) => Math.hypot(q[0] - site.x, q[1] - site.y) + c.r))) + DEFAULT_MIN_WALL
  const reaches = prints.map((cs, i) => reach(cs, sites[i]))
  for (let i = 0; i < sites.length; i++) {
    for (let j = i + 1; j < sites.length; j++) {
      if (Math.hypot(sites[i].x - sites[j].x, sites[i].y - sites[j].y) > reaches[i] + reaches[j] + FOOTPRINT_EPS) continue
      for (const a of prints[i]) {
        for (const b of prints[j]) {
          // Touching (gap ≈ 0) is refused; side pockets and their slots keep the minimum wall to everything.
          const inside = (c: Capsule) => c.kind === "pocket" || c.kind === "slot"
          const margin = inside(a) || inside(b) ? DEFAULT_MIN_WALL : FOOTPRINT_EPS
          if (segmentDistance(a.a, a.b, b.a, b.b) > a.r + b.r + margin) continue
          if (inside(a) || inside(b)) {
            errors.add(`O bolso ou a fenda de inserção do ímã fica a menos de ${fmt(DEFAULT_MIN_WALL)} de outro furo; aumente a caixa ou use "Só nos 4 cantos".`)
            continue
          }
          errors.add(
            a.kind === "hole" && b.kind === "hole"
              ? `Neste tamanho os furos se sobrepõem (centros a ${fmt(Math.hypot(sites[i].x - sites[j].x, sites[i].y - sites[j].y))}, menos que Ø${fmt(2 * a.r)}); aumente a caixa ou desligue os furos.`
              : "O alívio do ímã encosta em outro furo ou alívio; reduza o comprimento ou a largura, ou mude a direção."
          )
        }
      }
    }
  }
  return [...errors]
}

/**
 * The far top edge is rounded (radius min(depth, length + width / 2))
 * so the slot ramps up to the bottom face at the tip.
 */
function releaseSlot(wasm: ManifoldToplevel, p: BinParams, res: Resolution, dir: Vec2, s: Scope): Manifold {
  const { CrossSection } = wasm
  const seg = circleSegments(res)
  const w = p.magnetReleaseWidth
  const depth = p.magnetDepth
  const reach = releaseReach(p)
  const rho = Math.min(depth, p.magnetReleaseLength + w / 2)
  const plan: Vec2[] = [
    [0, -w / 2],
    [reach - w / 2, -w / 2],
  ]
  for (let i = 1; i < seg / 2; i++) {
    const a = -Math.PI / 2 + (Math.PI * i) / (seg / 2)
    plan.push([reach - w / 2 + (w / 2) * Math.cos(a), (w / 2) * Math.sin(a)])
  }
  plan.push([reach - w / 2, w / 2], [0, w / 2])
  const plan3 = s.own(s.own(s.own(new CrossSection([plan])).extrude(depth + 1)).translate([0, 0, -1]))
  // Roof at local z = 0: CrossSection rounds its coordinates, so translating afterwards keeps the flat roof
  // on the magnet pocket's roof plane.
  const prof: Vec2[] = [
    [-1, -1 - depth],
    [reach + 1, -1 - depth],
    [reach + 1, -rho],
  ]
  const steps = Math.max(2, Math.ceil(90 / res.arcStepDeg))
  for (let k = 0; k <= steps; k++) {
    const a = ((Math.PI / 2) * k) / steps
    prof.push([reach - rho + rho * Math.cos(a), -rho + rho * Math.sin(a)])
  }
  prof.push([-1, 0])
  const profPrism = s.own(s.own(new CrossSection([prof])).extrude(w + 2))
  // Extrusion axis (z') → −v; profile (u, z) → (u, z).
  const profPlaced = s.own(s.own(profPrism.rotate([90, 0, 0])).translate([0, w / 2 + 1, depth]))
  const slot = s.own(plan3.intersect(profPlaced))
  return s.own(slot.rotate([0, 0, (Math.atan2(dir[1], dir[0]) * 180) / Math.PI]))
}

function bridgesHoles(p: BinParams): boolean {
  return p.supportlessHoles === true && p.holes === "magnet+screw"
}

/**
 * Layer 1 opens a screw-wide strip across the magnet circle, layer 2 only
 * the screw hole, so each bridges the other way.
 */
function bridgeLayer(wasm: ManifoldToplevel, p: BinParams, res: Resolution, s: Scope): Manifold {
  const { Manifold } = wasm
  const L = p.holeBridgeLayer
  const z0 = p.magnetDepth - 0.5
  const z1 = p.magnetDepth + L
  // Inside the magnet hole's own outline: it never cuts the ribs.
  const prism = magnetPrism(wasm, p, res, z0, z1, s)
  const strip = s.own(s.own(Manifold.cube([MAGNET_HOLE_DIAMETER + 2, SCREW_HOLE_DIAMETER, z1 - z0], true)).translate([0, 0, (z0 + z1) / 2]))
  return s.own(prism.intersect(strip))
}

/** Owned by `s`. */
function magnetPrism(wasm: ManifoldToplevel, p: BinParams, res: Resolution, z0: number, z1: number, s: Scope): Manifold {
  const section = s.own(magnetSection(wasm, holeShape(p), circleSegments(res)))
  return s.own(s.own(section.extrude(z1 - z0)).translate([0, 0, z0]))
}

/** From 1 mm below z = 0. */
function holeTemplate(wasm: ManifoldToplevel, p: BinParams, res: Resolution, site: HoleSite, s: Scope): Manifold | null {
  const { Manifold } = wasm
  const seg = circleSegments(res)
  const cyl = (diameter: number, depth: number) =>
    s.own(s.own(Manifold.cylinder(depth + 1, diameter / 2, diameter / 2, seg)).translate([0, 0, -1]))
  const parts: Manifold[] = []
  if (sideInsert(p)) {
    const dir = sideDirection(p, site)
    if (!dir) throw new Error("Furo de ímã lateral sem saída para a borda (validação).")
    parts.push(sidePocketCutter(wasm, { ...sidePocketSize(p), dir } satisfies SidePocket, seg, s))
  } else if (hasMagnet(p)) parts.push(magnetPrism(wasm, p, res, -1, p.magnetDepth, s))
  if (p.holes === "screw" || p.holes === "magnet+screw") parts.push(cyl(SCREW_HOLE_DIAMETER, p.screwDepth))
  const c = bottomChamfer(p)
  if (c > 0) parts.push(s.own(entryChamfer(wasm, openingRadius(p), c, seg)))
  if (hasRelease(p)) parts.push(releaseSlot(wasm, p, res, releaseDirection(p, site.sx, site.sy), s))
  if (bridgesHoles(p)) parts.push(bridgeLayer(wasm, p, res, s))
  if (!parts.length) return null
  return s.own(Manifold.union(parts))
}

function templateKey(p: BinParams, site: HoleSite): string {
  if (sideInsert(p)) return `side ${sideDirection(p, site)?.join(",")}`
  return hasRelease(p) ? `${site.sx},${site.sy}` : ""
}

/**
 * One template per slot direction, translated to each site, then one union: reusing templates is where the
 * time goes. Validation keeps cutters of different holes apart.
 */
export function holeCutters(wasm: ManifoldToplevel, p: BinParams, res: Resolution, sites: readonly HoleSite[]): Manifold | null {
  if (!sites.length) return null
  return scoped((s) => {
    const templates = new Map<string, Manifold | null>()
    const instances: Manifold[] = []
    for (const site of sites) {
      const key = templateKey(p, site)
      if (!templates.has(key)) templates.set(key, holeTemplate(wasm, p, res, site, s))
      const template = templates.get(key)
      if (template) instances.push(s.own(template.translate([site.x, site.y, 0])))
    }
    if (!instances.length) return null
    return s.keep(s.own(wasm.Manifold.union(instances)))
  })
}

/** pt-BR: 2, 1,5, 1,333. */
const cellLabel = (cells: number) => formatNumber(cells, 3)

/** "2×1×3", "1,5×1×24,5mm"; no spaces, so the line stays short. */
export function binSizeLabel(p: BinParams): string {
  const h = p.heightMode === "units" ? String(p.heightUnits) : `${formatNumber(bodyHeight(p), 2)}mm`
  return `${cellLabel(p.cellsX)}×${cellLabel(p.cellsY)}×${h}`
}

export function bottomTextLines(p: BinParams): string[] {
  const out: string[] = []
  if (p.textSizeLine) out.push(binSizeLabel(p))
  const free = typeof p.textFree === "string" ? p.textFree.trim() : ""
  if (free) out.push(free)
  return out
}

/** Front row from the left first. In vase mode only the feet that get an insert. */
function textFeetCentres(p: BinParams): [number, number][] {
  const feet = p.vaseMode ? vaseInsertCentres(p) : footCentres(p)
  return [...feet].sort((a, b) => a[1] - b[1] || a[0] - b[0])
}

export function vaseInsertCentres(p: BinParams): [number, number][] {
  const all = footCentres(p)
  const k = p.footDivision ?? 1
  const nx = footCount(p.cellsX, k)
  const ny = footCount(p.cellsY, k)
  const edge = (i: number, n: number) => i === 0 || i === n - 1
  const keep = (ix: number, iy: number): boolean => {
    switch (p.vaseInserts) {
      case "corners":
        return edge(ix, nx) && edge(iy, ny)
      case "edges":
        return edge(ix, nx) || edge(iy, ny)
      case "auto":
        return (edge(ix, nx) && edge(iy, ny)) || (ix % 2 === 0 && iy % 2 === 0)
      default:
        return true
    }
  }
  return all.filter((_, i) => keep(Math.floor(i / ny), i % ny))
}

export function textFoot(p: BinParams): [number, number] | null {
  const plan = textPlan(p)
  return plan ? [plan.foot[0], plan.foot[1]] : null
}

/** Faces reduced by the corner faceting at the coarsest resolution, as footprintProblems. */
function textArea(p: BinParams): TextArea {
  const k = p.footDivision ?? 1
  const radius = footSections(k)[0].radius
  const sag = cornerSagitta(radius)
  const all = footCentres(p)
  const pitch = PITCH / k
  const nearest = (x: number, y: number) => all.reduce((a, f) => (Math.hypot(f[0] - x, f[1] - y) < Math.hypot(a[0] - x, a[1] - y) ? f : a))
  const sites = binHoleSites(p)
  // Each site's foot once: per foot, a 10 × 10 bin with holes took ~85 ms on every edit.
  const siteFeet = sites.map((site) => nearest(site.x, site.y))
  const x0 = Math.min(...all.map((c) => c[0]))
  const y0 = Math.min(...all.map((c) => c[1]))
  const feet = textFeetCentres(p).map((foot) => ({
    foot,
    label: `col ${Math.round((foot[0] - x0) / pitch) + 1}, lin ${Math.round((foot[1] - y0) / pitch) + 1}`,
    capsules: sites
      .filter((_, i) => siteFeet[i][0] === foot[0] && siteFeet[i][1] === foot[1])
      .flatMap((site) => siteFootprint(p, site).map(({ a, b, r }) => ({ a, b, r })))
      .concat(
        thumbscrewSites(p)
          .filter(([x, y]) => x === foot[0] && y === foot[1])
          .map((c) => ({ a: c, b: c, r: nutMajor(p.thumbscrewClearance) / 2 }))
      ),
  }))
  const lite = isLite(p)
  return {
    feet,
    half: footBottomHalf(k) - sag,
    radius: radius - sag,
    margin: DEFAULT_MIN_WALL,
    room: p.vaseMode ? FOOT_HEIGHT : effectiveFloor(p),
    roomWall: lite ? p.liteWall : DEFAULT_MIN_WALL,
    roomLabel: p.vaseMode ? "o topo do pé" : p.solid ? "o topo" : lite ? "o piso (pela base maciça sobre o texto)" : "o piso",
  }
}

export type BinBottomText = ReturnType<typeof planBottomText> & { pending?: boolean }

const textCache = new Map<string, BinBottomText>()

export function binTextFont(p: BinParams): FontId | null {
  return bottomTextLines(p).length && FONT_IDS.includes(p.textFont) ? p.textFont : null
}

/** Load them (loadFont) before building. */
export function binTextFonts(p: BinParams): FontId[] {
  const out = new Set<FontId>()
  const bottom = binTextFont(p)
  if (bottom) out.add(bottom)
  if (wantsTabText(p) && FONT_IDS.includes(p.tabTextFont)) out.add(p.tabTextFont)
  return [...out]
}

export function binTextPending(p: BinParams): boolean {
  return binTextFonts(p).some((f) => !fontLoaded(f))
}

/** Memoized: it runs at UI rate. While the font loads it is `pending` (never cached), and building throws. */
export function binBottomText(p: BinParams): BinBottomText {
  const lines = bottomTextLines(p)
  if (!lines.length) return { plan: null, errors: [], notes: [] }
  const font = binTextFont(p)
  if (font && !fontLoaded(font)) return { plan: null, errors: [], notes: [], pending: true }
  const settings = {
    sizeLine: p.textSizeLine,
    free: p.textFree,
    font: p.textFont,
    size: p.textSize,
    depth: p.textDepth,
    align: p.textAlign,
    offsetX: p.textOffsetX,
    offsetY: p.textOffsetY,
  }
  const area = textArea(p)
  const key = JSON.stringify([lines, settings, area])
  let hit = textCache.get(key)
  if (!hit) {
    hit = planBottomText(settings, lines, area)
    if (textCache.size > 64) textCache.clear()
    textCache.set(key, hit)
  }
  return hit
}

/** Throws if its font isn't loaded: never build without the text. */
function textPlan(p: BinParams): BottomTextPlan | null {
  const t = binBottomText(p)
  if (t.pending) throw new Error(`A fonte do texto (${FONT_LABELS[p.textFont]}) ainda não foi carregada.`)
  return t.errors.length ? null : t.plan
}

export function binTextCutter(wasm: ManifoldToplevel, p: BinParams, res: Resolution): Manifold | null {
  const plan = textPlan(p)
  return plan && bottomTextCutter(wasm, plan, res)
}

/** Override ("" suppresses it), else the bin's default; trimmed. */
export function tabTextFor(p: Pick<BinParams, "tabText" | "tabTextOverrides">, compartmentId: string): string {
  const o = p.tabTextOverrides?.[compartmentId]
  const t = o !== undefined ? o : p.tabText
  return typeof t === "string" ? t.trim() : ""
}

/** A tab the geometry omits still asks for the font: its note needs no glyphs, but this stays cheap. */
function wantsTabText(p: BinParams): boolean {
  if (p.solid || p.vaseMode) return false
  const overrides = p.tabTextOverrides && typeof p.tabTextOverrides === "object" ? Object.values(p.tabTextOverrides) : []
  if (!(typeof p.tabText === "string" && p.tabText.trim()) && !overrides.some((v) => typeof v === "string" && v.trim())) return false
  const styles = { style: p.tabStyle, overrides: p.tabOverrides ?? {} }
  try {
    return compartments(withIds(p.layout), cavityContext(p)).some((c) => tabStyleFor(styles, c.id) !== "none" && tabTextFor(p, c.id) !== "")
  } catch {
    return true
  }
}

/**
 * The open profile is piecewise linear in z, so the narrowest point is at an end or a break. Whole-bin stacks
 * only, so lip notches never widen it.
 */
function openInsetAbove(p: BinParams, z0: number): number {
  const one = { ...p, cellsX: 1, cellsY: 1 }
  const stacks = openSpaceStacks(one)
  const profile = sectionsProfile(stacks)
  const z1 = binEnvelope(one).z
  const zs = [z0, z1, ...stacks.flat().map((s) => s.z).filter((z) => z > z0 && z < z1)]
  let inset = p.wallThickness
  for (const z of zs) {
    const h = profile(z)
    if (h !== undefined) inset = Math.max(inset, binOuterSize(1) / 2 - h)
  }
  return inset
}

/** Its built chords at both resolutions; the profile is highest at the wall. */
function scoopReachAt(p: BinParams, sc: ScoopPlacement, z: number): number {
  const floor = scoopFloor(p)
  // Memoized: every label edit asks again for each scoop.
  const key = `${sc.style}|${sc.radius}|${floor}|${z}`
  const hit = scoopReach.get(key)
  if (hit !== undefined) return hit
  let reach = 0
  for (const res of [PREVIEW_RESOLUTION, EXPORT_RESOLUTION]) {
    const pts = scoopProfile(sc, floor, res)
    if (!(pts[0][1] > z + 1e-9)) continue
    let v = pts[pts.length - 1][0]
    for (let k = 1; k < pts.length; k++) {
      const [v0, z0] = pts[k - 1]
      const [v1, z1] = pts[k]
      if (z1 < z) {
        v = v0 + ((z0 - z) / (z0 - z1)) * (v1 - v0)
        break
      }
    }
    reach = Math.max(reach, v)
  }
  if (scoopReach.size > 256) scoopReach.clear()
  scoopReach.set(key, reach)
  return reach
}
const scoopReach = new Map<string, number>()

function scoopAbove(p: BinParams, sc: ScoopPlacement, z: number): Rect | null {
  const v = scoopReachAt(p, sc, z)
  if (!(v > 0)) return null
  const ends = sc.side === "front" || sc.side === "back" ? { x0: sc.x0 - sc.ext0, x1: sc.x1 + sc.ext1 } : { y0: sc.y0 - sc.ext0, y1: sc.y1 + sc.ext1 }
  if (sc.side === "front") return { ...ends, y0: sc.y0 - sc.wallExt, y1: sc.y0 + v } as Rect
  if (sc.side === "back") return { ...ends, y0: sc.y1 - v, y1: sc.y1 + sc.wallExt } as Rect
  if (sc.side === "left") return { ...ends, x0: sc.x0 - sc.wallExt, x1: sc.x0 + v } as Rect
  return { ...ends, x0: sc.x1 - v, x1: sc.x1 + sc.wallExt } as Rect
}

/**
 * On a solid floor the tab stands on it, so nothing is cut below its sloped body; on a lite floor it is hollow
 * under. Pockets are no concern: their own check keeps them the minimum wall off the tab's footprint.
 */
function tabDepthContext(p: BinParams, t: TabPlacement, rect: Rect, under: Underside): TabDepthContext {
  const m = DEFAULT_MIN_WALL
  const lite = isLite(p)
  const floor = lite
    ? { z: p.floorTop + m, why: `deixaria menos de ${fmt(m)} sobre o piso leve, oco embaixo (piso em z = ${fmt(p.floorTop)})` }
    : { z: p.floorTop, why: `desceria abaixo do piso (z = ${fmt(p.floorTop)})` }
  const face = t.side === "back" ? t.y0 : t.side === "front" ? t.y1 : t.side === "left" ? t.x1 : t.x0
  const box = boxPart(rect.x0, rect.x1, rect.y0, rect.y1)
  const cuts = rect.x1 > rect.x0 && rect.y1 > rect.y0 ? under.cuts.filter((h) => h.top + m > floor.z + 1e-9 && partGap(h.part, box) < m - 1e-9) : []
  return { section: { edge: p.tabEdge, angle: p.tabAngle, floor: lite ? null : p.floorTop }, face, floor, cuts }
}

function partBounds(part: Part): Rect {
  const xs = part.core.map((q) => q[0])
  const ys = part.core.map((q) => q[1])
  return { x0: Math.min(...xs) - part.r, x1: Math.max(...xs) + part.r, y0: Math.min(...ys) - part.r, y1: Math.max(...ys) + part.r }
}

/**
 * `band`: how far below the tab top the text cuts (the raised pocket's depth; 0 when engraved). What stands in
 * the compartment is taken from zTop − band up, so a scoop, boss or chamfer entering the pocket keeps its material.
 * Nothing else stands above a tab's top: walls and fillets stop at the divider top; holes, pockets and notches are cuts.
 */
function tabTextRegion(p: BinParams, t: TabPlacement, under: Underside, band: number): TabTextRegion {
  const m = DEFAULT_MIN_WALL
  const hx = binOuterSize(p.cellsX) / 2
  const hy = binOuterSize(p.cellsY) / 2
  const z = t.zTop - band
  const d = openInsetAbove(p, z)
  const lid = slidingLidPlanOf(p)
  const top = binEnvelope(p).z
  const rail = lid && top > lid.railBottom ? Math.min(lid.railFace, lid.wall + (top - lid.railBottom)) : 0
  // The rails' outline is rounded at the back corners (3.75 − inset) and open at the front.
  const dBack = Math.max(d, rail)
  const base: Rect = {
    x0: Math.max(t.x0, -hx + dBack) + m,
    x1: Math.min(t.x1, hx - dBack) - m,
    y0: Math.max(t.y0, -hy + d) + m,
    y1: Math.min(t.y1, hy - dBack) - m,
  }
  const rounded = (inset: number) => {
    const R = Math.max(0, BIN_OUTER_RADIUS - inset)
    const sag = cornerSagitta(R)
    return { hx: hx - inset - sag - m, hy: hy - inset - sag - m, r: Math.max(0, R - sag - m) }
  }
  const plan = binRemovable(p)
  const obstacles = plan.plates.length
    ? [...allKeepOut(plan), ...plan.rails, ...plan.stops, ...plan.fillets.filter((f) => f.radius > 0).map(filletFootprint), ...tabSlivers([t], allKeepOut(plan))]
    : []
  for (const sc of binScoops(p).scoops) {
    if (sc.compartmentId !== t.compartmentId) continue
    const over = scoopAbove(p, sc, z)
    if (over) obstacles.push(over)
  }
  for (const r of under.raised) if (r.top > z + 1e-9) obstacles.push(partBounds(r.part))
  const grown = obstacles.map((r) => ({ x0: r.x0 - m, x1: r.x1 + m, y0: r.y0 - m, y1: r.y1 + m }))
  const rect = largestFreeRect(base, grown)
  return { compartmentId: t.compartmentId, index: t.index, side: t.side, rect, open: rounded(d), openBack: rounded(dBack), zTop: t.zTop, depth: tabDepthContext(p, t, rect, under) }
}

export type BinTabText = TabTextPlan & { pending?: boolean }

const NO_TAB_TEXT: BinTabText = { labels: [], errors: [], notes: [] }
const tabTextCache = new WeakMap<BinParams, BinTabText>()

/** Memoized on the parameters object, and each label on what it reads, so typing re-plans only what changed. */
export function binTabText(p: BinParams): BinTabText {
  if (!wantsTabText(p)) return NO_TAB_TEXT
  // The bottom engraving is one of the cuts the letters keep the wall over.
  if (binTextPending(p)) return { ...NO_TAB_TEXT, pending: true }
  const hit = tabTextCache.get(p)
  if (hit) return hit
  const placed = binTabs(p)
  const comps = compartments(withIds(p.layout), cavityContext(p))
  const omitted: TabTextIssue[] = []
  const omit = (n: number, why: string) => {
    const id = comps[n - 1]?.id
    const text = id ? tabTextFor(p, id) : ""
    if (id && text) omitted.push({ kind: "omitted", compartmentId: id, index: n, text: `Compartimento ${n}: etiqueta omitida (${why}); o texto “${text}” não aparece.` })
  }
  for (const n of placed.noRoom) omit(n, "sem espaço")
  for (const n of placed.onRemovable) omit(n, "a parede onde ela encosta é removível")
  const geo = labelGeometry(p)
  const raised = p.tabTextMode === "raised"
  // Raised: the regions are taken over the whole recess band, so they depend on the relief.
  const planAt = (relief: number, band = relief) => {
    const b = raised && Number.isFinite(band) && band > 0 ? band : 0
    const entries = placed.tabs.flatMap((t) => {
      const text = tabTextFor(p, t.compartmentId)
      if (!text) return []
      const { region, key } = tabTextRegionOf(p, geo, t, b)
      return [{ region, regionKey: key, text }]
    })
    return planTabTexts(
      { font: p.tabTextFont, size: p.tabTextSize, mode: p.tabTextMode, depth: p.tabTextDepth, relief, gap: p.tabTextReliefGap },
      entries,
      DEFAULT_MIN_WALL
    )
  }
  const plan = planAt(p.tabTextRelief)
  const errors = raised ? verifiedReliefs(plan.errors, p.tabTextRelief, planAt) : plan.errors
  const out: BinTabText = { labels: plan.labels, errors, notes: [...omitted, ...plan.notes] }
  tabTextCache.set(p, out)
  return out
}

/**
 * A lower relief plans the regions over a thinner band where fewer things stand, so a label may move and take
 * another bound: each maximum is verified against the whole plan at it, then the least is the bin's (`all`).
 */
export function verifiedReliefs(errors: TabTextIssue[], relief: number, planAt: (relief: number, band?: number) => TabTextPlan): TabTextIssue[] {
  const high = (e: TabTextIssue) => e.kind === "relief" && e.compartmentId !== undefined && e.relief !== undefined
  const room = (e: TabTextIssue) => (e.kind === "fit" || e.kind === "area") && e.compartmentId !== undefined
  if (!errors.some((e) => high(e) || room(e))) return errors
  const own = errors.some(room) ? new Set(planAt(relief, 0).errors.filter(room).map((e) => e.compartmentId!)) : new Set<string>()
  const caused = (e: TabTextIssue) => high(e) || (room(e) && !own.has(e.compartmentId!))
  if (!errors.some(caused)) return errors
  const left = (c: number, id?: string) => planAt(c).errors.filter((x) => caused(x) && (id === undefined || x.compartmentId === id))
  /** The region only grows as the band thins: bisect. */
  const roomBelow = (c: number, id?: string) => {
    const fits = (k: number) => !left(k / 100, id).some(room)
    let hi = Math.ceil(c * 100 - 1e-6) - 1
    if (hi < 1 || !fits(1)) return 0
    let lo = 1
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2)
      if (fits(mid)) lo = mid
      else hi = mid - 1
    }
    return lo / 100
  }
  const settle = (c: number, id?: string) => {
    for (let i = 0; i < 8 && c > 0; i++) {
      const errs = left(c, id)
      if (!errs.length) return c
      const bounds = errs.filter(high).map((x) => x.max ?? 0)
      if (errs.some(room)) bounds.push(roomBelow(c, id))
      const next = Math.min(...bounds)
      c = next < c ? next : 0
    }
    return c > 0 && !left(c, id).length ? c : 0
  }
  const start = (e: TabTextIssue) => (high(e) ? (e.max ?? 0) : relief)
  const maxima = new Map<string, number>()
  for (const e of errors) if (caused(e)) maxima.set(e.compartmentId!, Math.min(maxima.get(e.compartmentId!) ?? Infinity, start(e)))
  for (const [id, c] of maxima) maxima.set(id, settle(c, id))
  const all = settle(Math.min(...maxima.values()))
  return errors.map((e) => {
    if (!caused(e)) return e
    const max = maxima.get(e.compartmentId!)!
    if (high(e)) return { ...e, max, all, text: reliefIssueText(e.index!, e.relief!.at, max, e.relief!.limit, DEFAULT_MIN_WALL) }
    return { ...e, all, reliefMax: max, text: reliefFitText(e, relief, max, DEFAULT_MIN_WALL) }
  })
}

function tabTextLabels(p: BinParams): TabTextLabel[] {
  const t = binTabText(p)
  if (t.pending) throw new Error(`A fonte da etiqueta (${FONT_LABELS[p.tabTextFont]}) ainda não foi carregada.`)
  return t.errors.length ? [] : t.labels
}

function tabTextField(p: BinParams, id: string | undefined): keyof BinParams {
  return id && p.tabTextOverrides?.[id] !== undefined ? "tabTextOverrides" : "tabText"
}

function tabTextCheck(p: BinParams, e: TabTextIssue, severity?: "warning"): BinCheck {
  const own = tabTextField(p, e.compartmentId)
  const fields: (keyof BinParams)[] =
    e.kind === "font"
      ? ["tabTextFont"]
      : e.kind === "size" || e.kind === "stroke"
        ? ["tabTextSize"]
        : e.kind === "depth"
          ? ["tabTextDepth"]
          : e.kind === "relief"
            ? ["tabTextRelief"]
            : e.kind === "gap"
              ? ["tabTextReliefGap"]
              : e.kind === "mode"
                ? ["tabTextMode"]
                : e.kind === "fit"
                  ? ["tabTextSize", own]
                  : [own]
  // A fit or area error the raised pocket's depth causes points at the relief too.
  if (e.kind !== "relief" && e.all !== undefined) fields.push("tabTextRelief")
  const measured = [
    ...(e.max !== undefined ? [{ key: "max", value: e.max }] : []),
    ...(e.all !== undefined ? [{ key: "all", value: e.all }] : []),
    ...(e.reliefMax !== undefined ? [{ key: "relief", value: e.reliefMax }] : []),
  ]
  return {
    rule: "bin.tabText",
    instance: e.compartmentId ? `${e.kind}:${e.compartmentId}` : e.kind,
    fields,
    text: e.text,
    ...(e.compartmentId ? { compartments: [e.compartmentId] } : {}),
    ...(measured.length ? { measured } : {}),
    ...(severity ? { severity } : {}),
  }
}

function tabTextChecks(p: BinParams): BinCheck[] {
  return binTabText(p).errors.map((e) => tabTextCheck(p, e))
}

export function removableIds(p: BinParams): string[] {
  if (!p.wallModes || typeof p.wallModes !== "object") return []
  return liveRemovable(withIds(p.layout), cavityContext(p), p.wallModes)
}

export type WallMode = "fixed" | "removable" | "tall"

export function wallModeOf(p: BinParams, id: string): WallMode {
  return p.wallModes?.[id] ?? "fixed"
}

export function withWallMode(p: BinParams, id: string, removable: boolean): BinParams {
  return setWallMode(p, id, removable ? "removable" : "fixed")
}

export function setWallMode(p: BinParams, id: string, mode: WallMode): BinParams {
  const modes = { ...(p.wallModes ?? {}) }
  if (mode === "fixed") delete modes[id]
  else modes[id] = mode
  return { ...p, layout: withIds(p.layout), wallModes: modes }
}

function pruneWallModes(p: BinParams): BinParams {
  const keys = Object.keys(p.wallModes ?? {})
  const cuts = Object.keys(p.dividerCutouts ?? {})
  if (!keys.length && !cuts.length) return p
  const live = new Set(walls(withIds(p.layout), cavityContext(p)).map((w) => w.id))
  const kept = keys.filter((k) => live.has(k))
  const cutsKept = cuts.filter((k) => live.has(k))
  if (kept.length === keys.length && cutsKept.length === cuts.length) return p
  return {
    ...p,
    wallModes: Object.fromEntries(kept.map((k) => [k, p.wallModes[k]])),
    dividerCutouts: Object.fromEntries(cutsKept.map((k) => [k, p.dividerCutouts[k]])),
  }
}

export function tallContext(params: BinParams): TallContext {
  const p = shaping(params)
  const ctx = cavityContext(p)
  const lip = lipShape(p)
  const t = p.wallThickness
  const edge = lip ? lipInnerInset(lip.style) : 0
  const chamfered = !!lip && !(lip.style === "minimum" && t < LIP_DEPTH) && t < edge
  return {
    walls: walls(withIds(p.layout), ctx),
    modes: p.wallModes ?? {},
    cavity: ctx.rect,
    outer: { x: binOuterSize(p.cellsX), y: binOuterSize(p.cellsY) },
    wall: t,
    thickness: ctx.thickness,
    body: bodyHeight(p),
    rim: binEnvelope(p).z,
    wallBottom: isLite(p) ? p.liteBottom / 2 : (FOOT_HEIGHT + p.floorTop) / 2,
    wallTop: dividerTop(p),
    supportEdge: chamfered ? edge : null,
    cutouts: enabledCutouts(p).map(({ side, shape }) => ({ side, u0: shape.u0, u1: shape.u1 })),
    cutWalls: new Set(liveDividerCutouts(p)),
  }
}

const tallCache = new WeakMap<BinParams, TallPlan>()

export function binTall(p: BinParams): TallPlan {
  const hit = tallCache.get(p)
  if (hit) return hit
  const plan = tallPlan(tallOf(p), tallContext(p))
  tallCache.set(p, plan)
  return plan
}

/** The part's bounding box: the cup's envelope, raised to the blades' top. */
export function binExtent(p: BinParams): { x: number; y: number; z: number } {
  const e = binEnvelope(p)
  const plan = p.vaseMode || layoutErrors(p.layout).length ? null : binTall(p)
  return plan?.active ? { ...e, z: Math.max(e.z, plan.options.top) } : e
}

function binTallChecks(p: BinParams): BinCheck[] {
  const plan = binTall(p)
  if (!plan.active) return []
  return tallChecks(tallOf(p), tallContext(p), plan, { solid: p.solid, vaseMode: p.vaseMode, floorFillet: Number.isFinite(p.floorFillet) ? p.floorFillet : 0, slidingLid: p.slidingLid })
}

/** The divider top, kept below the lip's support chamfer, minus the headroom. */
export function plateTop(p: BinParams): number {
  const H = bodyHeight(p)
  const edge = lipEdge(p)
  const chamfer = p.wallThickness < edge ? H - (edge - p.wallThickness) : Infinity
  return Math.min(dividerTop(p), chamfer) - p.plateHeadroom
}

export const FILLET_MODES = ["full", "half", "quarter", "custom", "off"] as const
export type FilletMode = (typeof FILLET_MODES)[number]
export const FILLET_FACTORS = { full: 1, half: 0.5, quarter: 0.25 } as const
export const FILLET_LABELS: Record<FilletMode, string> = {
  full: "igual ao canto da caixa",
  half: "metade do canto da caixa",
  quarter: "um quarto do canto da caixa",
  custom: "personalizado",
  off: "sem filete",
}

/** By the offset rule (spec). */
export function binInnerRadius(p: BinParams): number {
  return Math.max(0, BIN_OUTER_RADIUS - p.wallThickness)
}

/** 0: none, or an unknown mode. */
export function filletFor(p: BinParams, mode: FilletMode, custom: number): number {
  const r = askedFillet(p, mode, custom)
  // Below MIN_FILLET_RADIUS, the export's shortest curve segment: none.
  return Number.isFinite(r) && r >= MIN_FILLET_RADIUS ? r : 0
}

function askedFillet(p: BinParams, mode: FilletMode, custom: number): number {
  return mode === "custom" ? custom : mode === "full" || mode === "half" || mode === "quarter" ? FILLET_FACTORS[mode] * binInnerRadius(p) : 0
}

/** A custom one is not repeated: rounded it could read "0,1 é menos que 0,1". */
function underMinimumNote(p: BinParams, what: string, mode: FilletMode, custom: number): string[] {
  const asked = askedFillet(p, mode, custom)
  if (!(asked > 0 && asked < MIN_FILLET_RADIUS)) return []
  if (mode === "custom") return [`${what}: um raio abaixo de ${fmt(MIN_FILLET_RADIUS)} (o menor segmento de curva do export) não faz filete.`]
  return [`${what}: ${FILLET_LABELS[mode]} daria ${fmtDown(asked)}, abaixo de ${fmt(MIN_FILLET_RADIUS)} (o menor segmento de curva do export); sem filete.`]
}

export const railFilletFor = (p: BinParams, mode: FilletMode): number => filletFor(p, mode, p.railFilletRadius)

export const dividerFilletFor = (p: BinParams, mode: FilletMode): number => filletFor(p, mode, p.dividerFilletRadius)

/** Shown as the fillet control's dormant state. */
export const VASE_FILLET_NOTE = "Modo vaso: sem filete nos cantos das divisórias (cada divisória do vaso fica presa numa ponta por camada)."

export const dividerFillet = (p: BinParams): number => dividerFilletFor(p, p.dividerFilletMode)

/** Rounded DOWN, so the value the messages suggest is one that fits. */
const fmtDown = (v: number) => fmt(Math.floor(v * 100 + 1e-7) / 100)

/** The multiples are reduced per corner to what fits; a custom radius is refused where it doesn't fit. */
export function binJunctions(p: BinParams): JunctionFillet[] {
  const hit = junctionCache.get(p)
  if (hit) return hit
  const out = computeJunctions(p)
  junctionCache.set(p, out)
  return out
}

function computeJunctions(p: BinParams): JunctionFillet[] {
  const R = dividerFillet(p)
  if (p.solid || p.vaseMode || !(R > 0) || !Number.isFinite(R) || wallCount(p.layout) === 0) return []
  const plan = binRemovable(p)
  const obstacles: Rect[] = [...allKeepOut(plan), ...plan.rails, ...plan.stops, ...plan.fillets.filter((f) => f.radius > 0).map(filletFootprint)]
  return junctionFillets(withIds(p.layout), cavityContext(p), {
    radius: R,
    clamp: p.dividerFilletMode !== "custom",
    cavityRadius: binInnerRadius(p),
    wallThickness: p.wallThickness,
    removable: new Set(plan.plates.flatMap((pl) => pl.wallIds)),
    obstacles,
    clear: junctionFilletClear(p),
    wallCuts: wallCutRegions(p, dividerTop(p)),
  })
}

function dividerFilletChecks(p: BinParams): BinCheck[] {
  if (p.solid || wallCount(p.layout) === 0) return []
  if (!(FILLET_MODES as readonly string[]).includes(p.dividerFilletMode)) return [{ rule: "bin.fillet", instance: "divider.mode", fields: ["dividerFilletMode"], text: "Filete nos cantos das divisórias: opção inválida." }]
  if (p.dividerFilletMode === "custom" && !(Number.isFinite(p.dividerFilletRadius) && p.dividerFilletRadius >= 0)) {
    return [{ rule: "bin.fillet", instance: "divider.radius", fields: ["dividerFilletRadius"], text: "Filete nos cantos das divisórias: o raio personalizado deve ser um número ≥ 0 (0 desliga)." }]
  }
  const R = dividerFillet(p)
  if (!(R > 0)) return []
  const short = new Map<number, number[]>()
  const ids = new Map<number, string>()
  for (const f of binJunctions(p)) {
    if (f.fit < f.radius - 1e-9) short.set(f.compartment, [...(short.get(f.compartment) ?? []), f.fit])
  }
  if (short.size) compartments(withIds(p.layout), cavityContext(p)).forEach((c, i) => ids.set(i + 1, c.id))
  return fitRefusals(short, {
    who: (n) => `Compartimento ${n}`,
    what: `o filete nos cantos das divisórias (${p.dividerFilletMode === "custom" ? fmt(R) : `${fmt(R)}, ${FILLET_LABELS[p.dividerFilletMode]}`})`,
    where: (k) => `${k === 1 ? "um canto" : `${k} cantos`} (lado curto do compartimento, canto da caixa, trilhos de uma divisória removível, recorte de divisória ou bolsão)`,
    radiusOf: (m) => dividerFilletFor(p, m),
  }).map(([n, text, fit]) => ({
    rule: "bin.fillet",
    instance: `divider:${ids.get(n) ?? n}`,
    fields: ["dividerFilletRadius", "dividerFilletMode"],
    ...(ids.get(n) ? { compartments: [ids.get(n)!] } : {}),
    measured: [{ key: "fit", value: fit }],
    text,
  }))
}

function dividerFilletNotes(p: BinParams): string[] {
  if (p.solid || wallCount(p.layout) === 0) return []
  if (p.vaseMode) return dividerFillet(p) > 0 ? [VASE_FILLET_NOTE] : []
  const under = underMinimumNote(p, "Filete nos cantos das divisórias", p.dividerFilletMode, p.dividerFilletRadius)
  if (under.length) return under
  const R = dividerFillet(p)
  if (!(R > 0) || p.dividerFilletMode === "custom") return []
  const small = new Map<number, number[]>()
  for (const f of binJunctions(p)) if (f.radius < R - 1e-9) small.set(f.compartment, [...(small.get(f.compartment) ?? []), f.radius])
  return [...small.entries()].sort((a, b) => a[0] - b[0]).map(([n, rs]) => `Compartimento ${n}: filete nos cantos das divisórias ${reducedText(rs)} (falta espaço para ${fmt(R)}).`)
}

function reducedText(rs: readonly number[]): string {
  const built = rs.filter((r) => r > 0)
  const none = rs.length - built.length
  const corners = (k: number) => (k === 1 ? "um canto" : `${k} cantos`)
  const parts = []
  if (built.length) parts.push(`reduzido para ${fmtDown(Math.min(...built))} em ${corners(built.length)}`)
  if (none) parts.push(`omitido em ${built.length ? none : corners(none)}`)
  return parts.join(" e ")
}

/** All suggest the same radius, the smallest room in the bin rounded down, so it validates everywhere. */
function fitRefusals(
  short: ReadonlyMap<number, readonly number[]>,
  o: { who: (k: number) => string; what: string; where: (corners: number) => string; radiusOf: (m: "full" | "half" | "quarter") => number }
): [number, string, number][] {
  if (!short.size) return []
  const least = Math.min(...[...short.values()].flat())
  const multiple = (["full", "half", "quarter"] as const).find((m) => o.radiusOf(m) > 0 && o.radiusOf(m) <= least + 1e-9)
  const offer = multiple ? `"${FILLET_LABELS[multiple]}" (${fmt(o.radiusOf(multiple))}), ` : ""
  const advice = least >= MIN_FILLET_RADIUS ? `Escolha ${offer}um raio personalizado até ${fmtDown(least)} (o que cabe em toda a caixa) ou desligue o filete.` : "Desligue o filete ou mude o layout (em algum canto não há espaço para filete)."
  return [...short.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([k, fits]) => {
      const most = Math.min(...fits)
      const room = most > 0 ? `cabe no máximo ${fmtDown(most)} ali` : "não há espaço para filete ali"
      return [k, `${o.who(k)}: ${o.what} não cabe em ${o.where(fits.length)}; ${room}. ${advice}`, least]
    })
}

export const railFillet = (p: BinParams): number => railFilletFor(p, p.railFilletMode)

export function binRemovable(p: BinParams): RemovablePlan {
  const hit = removableCache.get(p)
  if (hit) return hit
  const plan = computeRemovable(p)
  removableCache.set(p, plan)
  return plan
}

/** Params are immutable: validation, notes, pockets and the build all ask for it. */
const removableCache = new WeakMap<BinParams, RemovablePlan>()
const junctionCache = new WeakMap<BinParams, JunctionFillet[]>()

function computeRemovable(p: BinParams): RemovablePlan {
  if (p.solid || p.vaseMode || !removableIds(p).length) return { plates: [], rails: [], channels: [], fillets: [], stops: [], keepOut: [], teeKeepOut: [], pads: [], errors: [], issues: [] }
  return removablePlan(withIds(p.layout), cavityContext(p), p.wallModes, {
    opening: (() => {
      // The lip's lowest section (inset 2.6 normal, 1.9 reduced) or the cavity. Notch ridges stay outside 1.9.
      const g = Math.max(p.wallThickness, lipEdge(p))
      return { hx: binOuterSize(p.cellsX) / 2 - g, hy: binOuterSize(p.cellsY) / 2 - g, r: Math.max(0, BIN_OUTER_RADIUS - g) }
    })(),
    wallThickness: p.wallThickness,
    widthClearance: p.plateWidthClearance,
    lengthClearance: p.plateLengthClearance,
    railDepth: p.railDepth,
    nubInterference: p.plateNubs ? p.plateNubInterference : undefined,
    cavityRadius: binInnerRadius(p),
    railFilletRadius: railFillet(p),
    // The multiples are a cosmetic default: reduced where they don't fit, never refused.
    railFilletClamp: p.railFilletMode !== "custom",
    obstacles: cutoutRegions(p),
    wallCuts: wallCutRegions(p, plateTop(p)),
    filletClear: railFilletClear(p),
  })
}

/** One rule for validation and the fillet's fit. */
function railFilletNotchZone(f: RailFillet, axis: Axis, d: number): [number, number] {
  const r = filletFootprint(f)
  const [q0, q1] = axis === "x" ? [r.y0, r.y1] : [r.x0, r.x1]
  return [q0 - d, q1 + d]
}

/** One rule for validation and the fillet's fit; the wall's own post is checked apart. */
function junctionNotchZone(f: JunctionFillet, wallId: string): [number, number] | null {
  if (f.walls[0] === wallId) return f.sy > 0 ? [f.y, f.y + f.radius] : [f.y - f.radius, f.y]
  if (f.walls[1] === wallId) return f.sx > 0 ? [f.x, f.x + f.radius] : [f.x - f.radius, f.x]
  return null
}

function notchHits(n: DividerNotch, [z0, z1]: [number, number]): boolean {
  const mid = (n.wall.from + n.wall.to) / 2
  return mid + n.shape.u0 < z1 - 1e-9 && mid + n.shape.u1 > z0 + 1e-9
}

/** The fillet's fit uses exactly these checks, so a layout valid without fillets stays valid at every multiple. */
function railFilletClear(p: BinParams): (f: RailFillet, plates: readonly Plate[]) => boolean {
  const d = p.dividerThickness
  const pockets = hasPockets(p) && !p.vaseMode ? pocketClash(binPockets(p)) : null
  const thin = thinHoleNear(p)
  let notchesFor: readonly Plate[] | null = null
  let notches: DividerNotch[] = []
  return (f, plates) => {
    if (notchesFor !== plates) {
      notchesFor = plates
      notches = liveDividerCutouts(p).length ? dividerNotchesWith(p, plates) : []
    }
    const keep = f.owner === null ? [filletFootprint(f)] : filletKeepOut(f)
    if (pockets && keep.some((r) => pockets(boxPart(r.x0, r.x1, r.y0, r.y1)))) return false
    if (thin && f.owner !== null && keep.some((r) => thin(r) !== undefined)) return false
    for (const n of notches) {
      const mine = n.plate ? f.owner === n.plate.index : f.owner === null && f.supportId === n.wall.id
      if (mine && notchHits(n, railFilletNotchZone(f, n.plate ? n.plate.axis : n.wall.axis, d))) return false
    }
    return true
  }
}

function junctionFilletClear(p: BinParams): (f: JunctionFillet) => boolean {
  const pockets = hasPockets(p) && !p.vaseMode ? pocketClash(binPockets(p)) : null
  const notches = enabledDividerCutouts(p).filter((n) => !n.plate)
  return (f) => {
    if (pockets && junctionPieces(f).some((core) => pockets({ core, r: 0 }))) return false
    for (const n of notches) {
      const zone = junctionNotchZone(f, n.wall.id)
      if (zone && notchHits(n, zone)) return false
    }
    return true
  }
}

/** Shared by validation and the rail fillets' fit. */
function thinHoleNear(p: BinParams): ((rc: Rect) => ReturnType<typeof holeCylinders>[number] | undefined) | null {
  const w = p.liteWall
  const thin = isLite(p) ? holeCylinders(p).filter((h) => h.depth + 2 * w > p.floorTop + 1e-9 && p.floorTop - h.depth < w - 1e-9) : []
  if (!thin.length) return null
  const sites = binHoleSites(p)
  return (rc) => thin.find((h) => sites.some((site) => Math.hypot(Math.max(rc.x0 - site.x, 0, site.x - rc.x1), Math.max(rc.y0 - site.y, 0, site.y - rc.y1)) < h.diameter / 2 + w))
}

/**
 * Where a fillet's end facet would overshoot into a cut, with a sliding lid a band behind every cavity face, and
 * the label tabs: an overshoot beside a tab face costs the export its fast weld.
 */
function wallCutRegions(p: BinParams, top: number): Rect[] {
  const out = cutoutRegions(p, top)
  for (const t of binTabs(p).tabs) out.push({ x0: t.x0, x1: t.x1, y0: t.y0, y1: t.y1 })
  if (slidingLidPlanOf(p)) {
    const c = cavityContext(p).rect
    const t = p.wallThickness
    out.push(
      { x0: c.x0 - t, x1: c.x1 + t, y0: c.y0 - t, y1: c.y0 },
      { x0: c.x0 - t, x1: c.x1 + t, y0: c.y1, y1: c.y1 + t },
      { x0: c.x0 - t, x1: c.x0, y0: c.y0 - t, y1: c.y1 + t },
      { x0: c.x1, x1: c.x1 + t, y0: c.y0 - t, y1: c.y1 + t }
    )
  }
  return out
}

function cutoutRegions(p: BinParams, top = plateTop(p)): Rect[] {
  const cut = enabledCutouts(p)
  if (!cut.length) return []
  const W = binOuterSize(p.cellsX)
  const D = binOuterSize(p.cellsY)
  const inset = cutoutInset(p)
  return cut
    .filter(({ shape }) => shape.zBottom < top)
    .map(({ side, shape }) =>
      side === "front"
        ? { x0: shape.u0, x1: shape.u1, y0: -D / 2 - 1, y1: -D / 2 + inset }
        : side === "back"
          ? { x0: shape.u0, x1: shape.u1, y0: D / 2 - inset, y1: D / 2 + 1 }
          : side === "left"
            ? { x0: -W / 2 - 1, x1: -W / 2 + inset, y0: shape.u0, y1: shape.u1 }
            : { x0: W / 2 - inset, x1: W / 2 + 1, y0: shape.u0, y1: shape.u1 }
    )
}

export function plateNub(p: BinParams, res: Resolution): Nub | null {
  if (!p.plateNubs || p.solid || p.vaseMode) return null
  return {
    z: p.floorTop + p.plateNubHeight,
    interference: p.plateNubInterference,
    radius: nubRadius(p.plateWidthClearance, p.plateNubInterference),
    segments: circleSegments(res),
  }
}

function removableChecks(p: BinParams): BinCheck[] {
  if (p.solid || !removableIds(p).length) return []
  const all = removableIds(p)
  const nums = [p.plateWidthClearance, p.plateLengthClearance, p.railDepth, p.plateHeadroom]
  if (!nums.every((v) => Number.isFinite(v) && v >= 0) || !(p.railDepth > 0)) {
    const keys = (["plateWidthClearance", "plateLengthClearance", "railDepth", "plateHeadroom"] as const).filter((k) => !(Number.isFinite(p[k]) && p[k] >= 0) || (k === "railDepth" && !(p.railDepth > 0)))
    // The plate settings have no control of their own: the message shows at the removable walls.
    return [{ rule: "bin.removable", instance: "values", fields: ["wallModes", ...keys], walls: all, text: "Folgas, encaixe e folga do topo das divisórias removíveis devem ser números ≥ 0 (encaixe > 0)." }]
  }
  const top = plateTop(p)
  if (!(top > p.floorTop + 1e-9)) {
    return [
      {
        rule: "bin.removable",
        instance: "height",
        fields: ["wallModes", "plateHeadroom", "floorTop"],
        walls: all,
        text: `Não há altura para as placas removíveis acima do piso (topo em ${fmt(top)}, piso em ${fmt(p.floorTop)}).`,
        measured: [{ key: "top", value: top }],
      },
    ]
  }
  if (!(FILLET_MODES as readonly string[]).includes(p.railFilletMode)) return [{ rule: "bin.fillet", instance: "rail.mode", fields: ["railFilletMode"], text: "Filete na raiz dos trilhos: opção inválida." }]
  if (p.railFilletMode === "custom" && !(Number.isFinite(p.railFilletRadius) && p.railFilletRadius >= 0)) {
    return [{ rule: "bin.fillet", instance: "rail.radius", fields: ["railFilletRadius"], text: "Filete na raiz dos trilhos: o raio personalizado deve ser um número ≥ 0 (0 desliga)." }]
  }
  const plan = binRemovable(p)
  const travelFields: BinCheck["fields"] = p.plateLengthClearance > 0
    ? ["plateLengthClearance", "plateWidthClearance", "wallModes"]
    : ["plateWidthClearance", "plateLengthClearance", "wallModes"]
  const out: BinCheck[] = plan.issues.map((x) => ({
    rule: "bin.removable",
    instance: `${x.kind}:${x.walls.join("+") || x.plate}`,
    fields: x.kind === "short" ? ["wallModes", "railDepth", "plateLengthClearance"] : x.kind === "teeTravel" ? travelFields : ["wallModes"],
    walls: x.walls,
    ...(x.measured ? { measured: x.measured } : {}),
    text: x.text,
  }))
  out.push(...nubChecks(p, top), ...railFilletChecks(p, plan))
  // Lite: a boss cut back under a plate's slot must keep a cap of liteWall over its hole.
  const w = p.liteWall
  const thinNear = thinHoleNear(p)
  if (thinNear) {
    plan.plates.forEach((pl, i) => {
      const rects = [plan.keepOut[i], ...plan.teeKeepOut.filter((t) => t.plate === pl.index).map((t) => t.rect)]
      const hit = rects.map(thinNear).find((h) => h !== undefined)
      if (hit) {
        const roof = Math.max(0, p.floorTop - hit.depth)
        out.push({
          rule: "bin.lite",
          instance: `plate:${pl.wallIds.join("+")}`,
          fields: ["floorTop", ...holeDepthFields(p), "wallModes"],
          walls: pl.wallIds,
          text: `Divisória removível ${pl.index}: passa sobre o reforço de um furo, que é cortado no piso (z = ${fmt(p.floorTop)}) para a placa apoiar; sobrariam ${fmt(roof)} sobre o furo de ${fmt(hit.depth)}, menos que a parede do piso leve (${fmt(w)}). Suba o piso, reduza o furo ou mova a divisória.`,
          measured: [
            { key: "floor", value: hit.depth + w },
            { key: "depth", value: p.floorTop - w },
          ],
        })
      }
    })
  }
  const sides = enabledCutouts(p).filter(({ shape }) => shape.zBottom < top)
  cutoutRegions(p).forEach((region, i) => {
    const hit = plan.plates.filter((pl) => {
      const rails = plan.rails.filter((_, j) => plan.channels[Math.floor(j / 2)]?.plate === pl.index)
      return [...rails, ...plan.stops].some((r) => r.x0 < region.x1 && region.x0 < r.x1 && r.y0 < region.y1 && region.y0 < r.y1)
    })
    if ([...plan.rails, ...plan.stops].some((r) => r.x0 < region.x1 && region.x0 < r.x1 && r.y0 < region.y1 && region.y0 < r.y1)) {
      out.push({
        rule: "bin.cutout",
        instance: `rails:${sides[i].side}`,
        fields: ["wallCutouts", "wallModes"],
        sides: [sides[i].side],
        walls: hit.flatMap((pl) => pl.wallIds),
        text: `Recorte da parede ${WALL_SIDE_LABELS[sides[i].side]}: cortaria os trilhos de uma divisória removível; mova o recorte.`,
      })
    }
  })
  return out
}

function railFilletChecks(p: BinParams, plan: RemovablePlan): BinCheck[] {
  const R = railFillet(p)
  if (!(R > 0)) return []
  const short = new Map<number, number[]>()
  for (const f of plan.fillets) if (f.fit < f.radius - 1e-9) short.set(f.plate, [...(short.get(f.plate) ?? []), f.fit])
  return fitRefusals(short, {
    who: (k) => `Divisória removível ${k}`,
    what: `o filete na raiz dos trilhos (${p.railFilletMode === "custom" ? fmt(R) : `${fmt(R)}, ${FILLET_LABELS[p.railFilletMode]}`})`,
    where: (k) => `${k === 1 ? "um trilho" : `${k} trilhos`} (canto da caixa, ponta da parede, trilho curto, outra parede ou placa, recorte ou bolsão)`,
    radiusOf: (m) => railFilletFor(p, m),
  }).map(([k, text, fit]) => {
    const walls = plan.plates.find((pl) => pl.index === k)?.wallIds ?? []
    return { rule: "bin.fillet", instance: `rail:${walls.join("+") || k}`, fields: ["railFilletRadius", "railFilletMode"], walls, measured: [{ key: "fit", value: fit }], text }
  })
}

function filletNotes(p: BinParams): string[] {
  if (p.solid || p.vaseMode) return []
  if (binRemovable(p).channels.length) {
    const under = underMinimumNote(p, "Filete na raiz dos trilhos", p.railFilletMode, p.railFilletRadius)
    if (under.length) return under
  }
  const R = railFillet(p)
  if (!(R > 0) || p.railFilletMode === "custom") return []
  const small = new Map<number, number[]>()
  for (const f of binRemovable(p).fillets) if (f.radius < R - 1e-9) small.set(f.plate, [...(small.get(f.plate) ?? []), f.radius])
  return [...small.entries()].sort((a, b) => a[0] - b[0]).map(([plate, rs]) => `Divisória removível ${plate}: filete na raiz dos trilhos ${reducedText(rs)} (falta espaço ao lado do trilho para ${fmt(R)}).`)
}

/**
 * Cut on the grid of the tab's and keep-outs' edges (exact coordinates, so the cuts share faces with the
 * keep-out boxes); the slivers grow 1e-3 toward anything that is not kept tab.
 */
export function tabSlivers(tabs: readonly TabPlacement[], keepOut: readonly Rect[]): Rect[] {
  const m = DEFAULT_MIN_WALL
  const g = 1e-3
  const out: Rect[] = []
  for (const t of tabs) {
    const tab = { x0: t.x0, x1: t.x1, y0: t.y0, y1: t.y1 }
    const ks = keepOut.filter((k) => k.x0 < tab.x1 && tab.x0 < k.x1 && k.y0 < tab.y1 && tab.y0 < k.y1)
    if (!ks.length) continue
    const cuts = (lo: number, hi: number, vals: number[]) => [...new Set([lo, hi, ...vals.filter((v) => v > lo && v < hi)])].sort((a, b) => a - b)
    const xs = cuts(tab.x0, tab.x1, ks.flatMap((k) => [k.x0, k.x1]))
    const ys = cuts(tab.y0, tab.y1, ks.flatMap((k) => [k.y0, k.y1]))
    const nx = xs.length - 1
    const ny = ys.length - 1
    const free = (i: number, j: number) =>
      i >= 0 && j >= 0 && i < nx && j < ny && !ks.some((k) => k.x0 < xs[i + 1] - 1e-9 && xs[i] < k.x1 - 1e-9 && k.y0 < ys[j + 1] - 1e-9 && ys[j] < k.y1 - 1e-9)
    const run = (i: number, j: number, inX: boolean) => {
      let a = i
      let b = i
      if (inX) {
        while (free(a - 1, j)) a--
        while (free(b + 1, j)) b++
        return xs[b + 1] - xs[a]
      }
      a = j
      b = j
      while (free(i, a - 1)) a--
      while (free(i, b + 1)) b++
      return ys[b + 1] - ys[a]
    }
    const sliver: boolean[][] = Array.from({ length: nx }, (_, i) => Array.from({ length: ny }, (_, j) => free(i, j) && (run(i, j, true) < m - 1e-9 || run(i, j, false) < m - 1e-9)))
    const kept = (i: number, j: number) => free(i, j) && !sliver[i][j]
    for (let i = 0; i < nx; i++) {
      for (let j = 0; j < ny; j++) {
        if (!sliver[i][j]) continue
        out.push({
          x0: xs[i] - (kept(i - 1, j) ? 0 : g),
          x1: xs[i + 1] + (kept(i + 1, j) ? 0 : g),
          y0: ys[j] - (kept(i, j - 1) ? 0 : g),
          y1: ys[j + 1] + (kept(i, j + 1) ? 0 : g),
        })
      }
    }
  }
  return out
}

/** d − 2i ≥ 0.9 (the rails are d wide); the ridge (axis ± R/√2) within the plate's height. */
function nubChecks(p: BinParams, top: number): BinCheck[] {
  if (!p.plateNubs) return []
  const i = p.plateNubInterference
  if (!(Number.isFinite(i) && i > 0) || !Number.isFinite(p.plateNubHeight)) {
    return [{ rule: "bin.removable", instance: "nub.values", fields: Number.isFinite(i) && i > 0 ? ["plateNubHeight"] : ["plateNubInterference"], text: "Trava das placas: a interferência deve ser maior que 0 e a altura um número." }]
  }
  const out: BinCheck[] = []
  const left = p.dividerThickness - 2 * i
  if (left < DEFAULT_MIN_WALL - 1e-9) {
    out.push({
      rule: "bin.removable",
      instance: "nub.wall",
      fields: ["plateNubInterference", "dividerThickness"],
      measured: [{ key: "max", value: (p.dividerThickness - DEFAULT_MIN_WALL) / 2 }],
      text: `Trava das placas: com ${fmt(i)} de interferência por face sobram ${fmt(left)} de placa no sulco, menos que a parede mínima (${fmt(DEFAULT_MIN_WALL)}). Reduza a interferência ou engrosse as divisórias.`,
    })
  }
  const z = p.floorTop + p.plateNubHeight
  const h = nubHalfHeight(p.plateWidthClearance, i)
  if (z - h < p.floorTop - 1e-9 || z + h > top + 1e-9) {
    out.push({
      rule: "bin.removable",
      instance: "nub.height",
      fields: ["plateNubHeight"],
      measured: [
        { key: "min", value: h },
        { key: "max", value: top - p.floorTop - h },
      ],
      text: `Trava das placas: a nervura (de ${fmt(z - h)} a ${fmt(z + h)}) precisa caber na altura da placa (de ${fmt(p.floorTop)} a ${fmt(top)}); mude a altura da trava.`,
    })
  }
  return out
}

export function cutoutFrame(p: BinParams, side: WallSide): CutoutFrame {
  const outer = binOuterSize(side === "front" || side === "back" ? p.cellsX : p.cellsY)
  return { outer, inner: outer - 2 * p.wallThickness, bodyTop: bodyHeight(p), floorTop: p.floorTop, top: binEnvelope(p).z }
}

export function withWallCutout(p: BinParams, side: WallSide, patch: Partial<WallCutout>): BinParams {
  return {
    ...p,
    wallCutouts: {
      ...Object.fromEntries(WALL_SIDES.map((s) => [s, p.wallCutouts?.[s] ?? DEFAULT_WALL_CUTOUT])),
      [side]: { ...(p.wallCutouts?.[side] ?? DEFAULT_WALL_CUTOUT), ...patch },
    } as WallCutouts,
  }
}

/** The wall, or the lip and its support chamfer when deeper. */
export function cutoutInset(p: BinParams): number {
  return Math.max(p.wallThickness, lipEdge(p))
}

export function enabledCutouts(p: BinParams): { side: WallSide; shape: ReturnType<typeof cutoutShape> }[] {
  const all = p.wallCutouts
  if (!all || typeof all !== "object" || p.solid) return []
  return WALL_SIDES.filter((side) => all[side]?.enabled).map((side) => ({
    side,
    shape: cutoutShape(all[side], cutoutFrame(p, side), p.wallCutoutAngle),
  }))
}

/** A tab hangs at the top of its wall and a scoop rises from the floor, so a notch may not share their span. */
function wallCutoutChecks(p: BinParams): BinCheck[] {
  const all = p.wallCutouts
  if (all === undefined) return []
  if (typeof all !== "object" || all === null || !WALL_SIDES.every((side) => typeof all[side] === "object" && all[side] !== null)) {
    return [{ rule: "bin.cutout", instance: "structure", fields: ["wallCutouts"], text: "Recortes das paredes inválidos." }]
  }
  const sides = WALL_SIDES.filter((side) => all[side].enabled)
  // Keep solid-bin cutout settings dormant.
  if (!sides.length || p.solid) return []
  if (!(Number.isFinite(p.wallCutoutAngle) && p.wallCutoutAngle > 0 && p.wallCutoutAngle <= 90)) {
    return [{ rule: "bin.cutout", instance: "angle", fields: ["wallCutoutAngle"], text: "O ângulo dos recortes deve ficar entre 0° (exclusivo) e 90°." }]
  }
  const out: BinCheck[] = sides.flatMap((side) =>
    cutoutErrors(side, all[side], cutoutFrame(p, side), p.wallCutoutAngle).map((text, i): BinCheck => ({ rule: "bin.cutout", instance: `${side}:${i}`, fields: ["wallCutouts"], sides: [side], text }))
  )
  if (out.length) return out
  const ctx = cavityContext(p)
  const r = ctx.rect
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-6
  type Occupant = { side: WallSide; u0: number; u1: number; z0: number; z1: number; what: string; id: string; kind: "tab" | "scoop" }
  const occ: Occupant[] = []
  for (const t of binTabs(p).tabs) {
    const z: [number, number] = [t.zTop - t.height, t.zTop]
    const what = `a etiqueta do compartimento ${t.index}`
    const o = { z0: z[0], z1: z[1], what, id: t.compartmentId, kind: "tab" as const }
    if (t.side !== "back" && near(t.y0, r.y0)) occ.push({ side: "front", u0: t.x0, u1: t.x1, ...o })
    if (t.side !== "front" && near(t.y1, r.y1)) occ.push({ side: "back", u0: t.x0, u1: t.x1, ...o })
    if (t.side !== "right" && near(t.x0, r.x0)) occ.push({ side: "left", u0: t.y0, u1: t.y1, ...o })
    if (t.side !== "left" && near(t.x1, r.x1)) occ.push({ side: "right", u0: t.y0, u1: t.y1, ...o })
  }
  const floor = scoopFloor(p)
  const scoopOcc: { side: WallSide; u0: number; u1: number; sc: ScoopPlacement; dir: "flat" | "asc" | "desc"; what: string }[] = []
  for (const sc of binScoops(p).scoops) {
    const what = `a concha do compartimento ${sc.index}`
    const xDir: "flat" | "asc" | "desc" = sc.side === "left" ? "asc" : sc.side === "right" ? "desc" : "flat"
    const yDir: "flat" | "asc" | "desc" = sc.side === "front" ? "asc" : sc.side === "back" ? "desc" : "flat"
    if (sc.side !== "back" && near(sc.y0, r.y0)) scoopOcc.push({ side: "front", u0: sc.x0, u1: sc.x1, sc, dir: xDir, what })
    if (sc.side !== "front" && near(sc.y1, r.y1)) scoopOcc.push({ side: "back", u0: sc.x0, u1: sc.x1, sc, dir: xDir, what })
    if (sc.side !== "right" && near(sc.x0, r.x0)) scoopOcc.push({ side: "left", u0: sc.y0, u1: sc.y1, sc, dir: yDir, what })
    if (sc.side !== "left" && near(sc.x1, r.x1)) scoopOcc.push({ side: "right", u0: sc.y0, u1: sc.y1, sc, dir: yDir, what })
  }
  const seen = new Set<string>()
  const cutTop = binEnvelope(p).z
  for (const { side, shape } of enabledCutouts(p)) {
    for (const o of occ) {
      if (o.side !== side) continue
      if (o.u1 <= shape.u0 || o.u0 >= shape.u1 || o.z1 <= shape.zBottom) continue
      const text = `Recorte da parede ${WALL_SIDE_LABELS[side]}: encosta n${o.what.startsWith("a ") ? "a" : "o"} ${o.what.slice(2)}; mova o recorte ou desligue a etiqueta/concha ali.`
      if (seen.has(text)) continue
      seen.add(text)
      out.push({ rule: "bin.cutout", instance: `${side}:${o.kind}:${o.id}`, fields: ["wallCutouts", "tabOverrides"], sides: [side], compartments: [o.id], text })
    }
    for (const o of scoopOcc) {
      if (o.side !== side) continue
      if (!scoopHitsCutout(o.sc, floor, o.u0, o.u1, o.dir, shape, cutTop)) continue
      const text = `Recorte da parede ${WALL_SIDE_LABELS[side]}: encosta n${o.what.startsWith("a ") ? "a" : "o"} ${o.what.slice(2)}; mova o recorte ou desligue a etiqueta/concha ali.`
      if (seen.has(text)) continue
      seen.add(text)
      out.push({ rule: "bin.cutout", instance: `${side}:scoop:${o.sc.compartmentId}`, fields: ["wallCutouts", "scoopOverrides"], sides: [side], compartments: [o.sc.compartmentId], text })
    }
  }
  return out
}

/**
 * At EXPORT_RESOLUTION, matching the exact chords handed to Manifold. `dir`: "flat" on the cut wall itself,
 * "asc" when v = u − u0, "desc" when v = u1 − u.
 */
function scoopHitsCutout(
  sc: ScoopPlacement,
  floor: number,
  u0: number,
  u1: number,
  dir: "flat" | "asc" | "desc",
  shape: CutoutShape,
  top: number,
  mid = 0
): boolean {
  if (!(Math.min(u1, mid + shape.u1) > Math.max(u0, mid + shape.u0) + 1e-6)) return false
  if (floor + sc.radius <= shape.zBottom + 1e-6) return false
  const sPts: Vec2[] =
    dir === "flat"
      ? [
          [u0, floor + sc.radius],
          [u1, floor + sc.radius],
        ]
      : dir === "asc"
        ? scoopProfile(sc, floor, EXPORT_RESOLUTION).map(([v, z]) => [u0 + v, z])
        : scoopProfile(sc, floor, EXPORT_RESOLUTION)
            .reverse()
            .map(([v, z]) => [u1 - v, z])
  const nPts = notchOutline(shape, top, EXPORT_RESOLUTION)
  for (let i = 0; i < sPts.length - 1; i++) {
    const [sx0, sz0] = sPts[i]
    const [sx1, sz1] = sPts[i + 1]
    if (sx1 <= sx0 + 1e-12) continue
    for (let j = 0; j < nPts.length - 1; j++) {
      const nx0 = mid + nPts[j][0]
      const nz0 = nPts[j][1]
      const nx1 = mid + nPts[j + 1][0]
      const nz1 = nPts[j + 1][1]
      if (nx1 <= nx0 + 1e-12) continue
      const a = Math.max(sx0, nx0)
      const b = Math.min(sx1, nx1)
      if (b <= a + 1e-9) continue
      const sa = sz0 + ((sz1 - sz0) * (a - sx0)) / (sx1 - sx0)
      const sb = sz0 + ((sz1 - sz0) * (b - sx0)) / (sx1 - sx0)
      const na = nz0 + ((nz1 - nz0) * (a - nx0)) / (nx1 - nx0)
      const nb = nz0 + ((nz1 - nz0) * (b - nx0)) / (nx1 - nx0)
      if (Math.max(sa - na, sb - nb) > 1e-6) return true
    }
  }
  return false
}

export function dividerCutoutFrame(p: BinParams, wall: Pick<Wall, "from" | "to">, isPlate = false): CutoutFrame {
  const top = isPlate ? plateTop(p) : dividerTop(p)
  const len = wall.to - wall.from
  const floor = isPlate ? p.floorTop + DEFAULT_MIN_WALL : p.floorTop
  return { outer: len, inner: len, bodyTop: top, floorTop: floor, top }
}

export function withDividerCutout(p: BinParams, id: string, patch: Partial<WallCutout>): BinParams {
  const current = p.dividerCutouts?.[id] ?? DEFAULT_WALL_CUTOUT
  return { ...p, layout: withIds(p.layout), dividerCutouts: { ...(p.dividerCutouts ?? {}), [id]: { ...current, ...patch } } }
}

function liveDividerCutouts(p: BinParams): string[] {
  const all = p.dividerCutouts
  if (!all || typeof all !== "object") return []
  const ids = Object.keys(all).filter((id) => all[id]?.enabled)
  if (!ids.length || layoutErrors(p.layout).length) return []
  const live = new Set(walls(withIds(p.layout), cavityContext(p)).map((w) => w.id))
  return ids.filter((id) => live.has(id))
}

export interface DividerNotch {
  wall: Wall
  plate?: Plate
  top: number
  frame: CutoutFrame
  shape: CutoutShape
}

/** A plate has nothing under it, so its notch floor is the minimum wall above the bin floor. */
export function enabledDividerCutouts(p: BinParams): DividerNotch[] {
  if (p.solid || p.vaseMode || !liveDividerCutouts(p).length) return []
  return dividerNotchesWith(p, binRemovable(p).plates)
}

/** The rail fillets' fit runs inside the plan, before binRemovable returns. */
function dividerNotchesWith(p: BinParams, plates: readonly Plate[]): DividerNotch[] {
  if (p.solid || p.vaseMode) return []
  const ids = new Set(liveDividerCutouts(p))
  if (!ids.size) return []
  const plateOf = new Map<string, Plate>()
  for (const pl of plates) for (const id of pl.wallIds) plateOf.set(id, pl)
  return walls(withIds(p.layout), cavityContext(p))
    .filter((w) => ids.has(w.id))
    .map((w) => {
      const plate = plateOf.get(w.id)
      const frame = dividerCutoutFrame(p, w, !!plate)
      return { wall: w, plate, top: frame.top, frame, shape: cutoutShape(p.dividerCutouts[w.id], frame, p.wallCutoutAngle) }
    })
}

function dividerName(w: Wall, p: BinParams): string {
  return `Recorte da divisória em ${w.axis.toUpperCase()} = ${fmt(w.pos - span(cavityContext(p).rect, w.axis)[0])}`
}

/** Both ends stay standing: the opening stays clear of the wall's ends and junctions by one divider thickness. */
function dividerCutoutChecks(p: BinParams): BinCheck[] {
  const all = p.dividerCutouts
  if (all === undefined) return []
  if (typeof all !== "object" || all === null || !Object.values(all).every((c) => typeof c === "object" && c !== null)) {
    return [{ rule: "bin.cutout", instance: "dividers", fields: ["dividerCutouts"], text: "Recortes das divisórias inválidos." }]
  }
  const notches = enabledDividerCutouts(p)
  if (!notches.length) return []
  if (!(Number.isFinite(p.wallCutoutAngle) && p.wallCutoutAngle > 0 && p.wallCutoutAngle <= 90)) {
    return [{ rule: "bin.cutout", instance: "angle", fields: ["wallCutoutAngle"], text: "O ângulo dos recortes deve ficar entre 0° (exclusivo) e 90°." }]
  }
  const ctx = cavityContext(p)
  const d = ctx.thickness
  const c = p.plateWidthClearance / 2
  const ws = walls(withIds(p.layout), ctx)
  const removablePlanOfBin = binRemovable(p)
  const removable = new Set(removablePlanOfBin.plates.flatMap((pl) => pl.wallIds))
  const fillets = removablePlanOfBin.fillets
  const corners = binJunctions(p).filter((f) => f.radius > 0)
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-6
  const errors: BinCheck[] = []
  const seen = new Set<string>()
  const push = (w: Wall, text: string, fields: (keyof BinParams)[] = ["dividerCutouts"], extra: Partial<BinCheck> = {}) => {
    if (seen.has(text)) return
    seen.add(text)
    errors.push({ rule: "bin.cutout", instance: `${w.id}:${errors.length}`, fields, walls: [w.id], text, ...extra })
  }
  const tabs = binTabs(p).tabs
  const scoops = binScoops(p).scoops
  for (const n of notches) {
    const w = n.wall
    const name = dividerName(w, p)
    if (n.plate && !(n.top > n.frame.floorTop + 1e-9)) {
      push(
        w,
        `${name}: a placa tem só ${fmt(Math.max(0, n.top - p.floorTop))} de altura; não sobra nada acima dos ${fmt(DEFAULT_MIN_WALL)} que precisam ficar embaixo do recorte. Desligue o recorte ou aumente a altura das divisórias.`,
        ["dividerCutouts", "plateHeadroom"]
      )
      continue
    }
    const own = notchErrors(name, p.dividerCutouts[w.id], n.frame, p.wallCutoutAngle, n.plate ? DEFAULT_MIN_WALL : undefined)
    if (own.length) {
      for (const t of own) push(w, t)
      continue
    }
    const mid = (w.from + w.to) / 2
    const a0 = mid + n.shape.u0
    const a1 = mid + n.shape.u1
    const zones: [number, number][] = []
    if (n.plate) {
      const pl = n.plate
      zones.push([-Infinity, pl.start + pl.ends[0].reach], [pl.end - pl.ends[1].reach, Infinity])
      for (const k of [...pl.lowNotches, ...pl.highNotches]) zones.push([k - d / 2 - c - d, k + d / 2 + c + d])
      for (const r of pl.teeRails) {
        const [q0, q1] = pl.axis === "x" ? [r.y0, r.y1] : [r.x0, r.x1]
        zones.push([q0 - d, q1 + d])
      }
      for (const f of fillets) if (f.owner === pl.index && f.radius > 0) zones.push(railFilletNotchZone(f, pl.axis, d))
    } else {
      zones.push([-Infinity, w.from + d], [w.to - d, Infinity])
      for (const x of ws) {
        if (x.axis === w.axis || !(x.pos > w.from && x.pos < w.to)) continue
        if (!(near(x.from, w.pos + d / 2) || near(x.to, w.pos - d / 2))) continue
        const half = removable.has(x.id) ? d / 2 + c + d : d / 2
        zones.push([x.pos - half - d, x.pos + half + d])
      }
      // As built: they are reduced where a notch is near, so the notch decides their room, not the other way round.
      for (const f of fillets) if (f.owner === null && f.supportId === w.id && f.radius > 0) zones.push(railFilletNotchZone(f, w.axis, d))
      for (const f of corners) {
        const z = junctionNotchZone(f, w.id)
        if (z) zones.push(z)
      }
    }
    if (zones.some(([z0, z1]) => a0 < z1 - 1e-9 && a1 > z0 + 1e-9)) {
      push(
        w,
        `${name}: a abertura no topo (${fmt(n.shape.topWidth)} + raios) chegaria a uma ponta ou junção da divisória; ` +
          `ela precisa de pelo menos ${fmt(d)} inteiros em cada ponta e em volta de cada junção${n.plate ? " (na placa, as pontas encaixadas nos trilhos também)" : ", e não pode cortar os filetes dos cantos"}. ` +
          "Reduza largura, profundidade ou o deslocamento, ou aumente o ângulo."
      )
      continue
    }
    if (n.plate) continue
    const occ: { u0: number; u1: number; top: number; what: string; id: string; kind: "tab" | "scoop" }[] = []
    for (const t of tabs) {
      const what = `na etiqueta do compartimento ${t.index}`
      const o = { id: t.compartmentId, kind: "tab" as const }
      if (w.axis === "y" && ((t.side !== "front" && near(t.y1, w.pos - d / 2)) || (t.side !== "back" && near(t.y0, w.pos + d / 2)))) {
        occ.push({ u0: t.x0, u1: t.x1, top: t.zTop, what, ...o })
      }
      if (w.axis === "x" && ((t.side !== "right" && near(t.x0, w.pos + d / 2)) || (t.side !== "left" && near(t.x1, w.pos - d / 2)))) {
        occ.push({ u0: t.y0, u1: t.y1, top: t.zTop, what, ...o })
      }
    }
    for (const o of occ) {
      if (o.u1 <= a0 || o.u0 >= a1 || o.top <= n.shape.zBottom) continue
      push(w, `${name}: encosta ${o.what}; mova o recorte ou desligue a etiqueta/concha ali.`, ["dividerCutouts", "tabOverrides"], { compartments: [o.id] })
    }
    const floor = scoopFloor(p)
    for (const sc of scoops) {
      const what = `na concha do compartimento ${sc.index}`
      const xDir: "flat" | "asc" | "desc" = sc.side === "left" ? "asc" : sc.side === "right" ? "desc" : "flat"
      const yDir: "flat" | "asc" | "desc" = sc.side === "front" ? "asc" : sc.side === "back" ? "desc" : "flat"
      let hit = false
      if (w.axis === "y" && ((sc.side !== "back" && near(sc.y0, w.pos + d / 2)) || (sc.side !== "front" && near(sc.y1, w.pos - d / 2)))) {
        hit = scoopHitsCutout(sc, floor, sc.x0, sc.x1, xDir, n.shape, n.top, mid)
      }
      if (!hit && w.axis === "x" && ((sc.side !== "right" && near(sc.x0, w.pos + d / 2)) || (sc.side !== "left" && near(sc.x1, w.pos - d / 2)))) {
        hit = scoopHitsCutout(sc, floor, sc.y0, sc.y1, yDir, n.shape, n.top, mid)
      }
      if (hit) {
        push(w, `${name}: encosta ${what}; mova o recorte ou desligue a etiqueta/concha ali.`, ["dividerCutouts", "scoopOverrides"], { compartments: [sc.compartmentId] })
      }
    }
  }
  return errors
}

export function recessDepth(p: Pick<BinParams, "footDivision">): number {
  return p.footDivision === 2 ? HALF_FOOT_RECESS_DEPTH : RECESS_DEPTH
}

export function recessSpan(p: Pick<BinParams, "footDivision">, z = recessDepth(p)): number {
  return 2 * (footBottomHalf(p.footDivision) - RECESS_RIM - z)
}

function recessChecks(p: BinParams): BinCheck[] {
  const out: BinCheck[] = []
  const add = (instance: string, fields: (keyof BinParams)[], text: string) =>
    out.push({ rule: "bin.recess", instance, fields, text })
  if (recessSpan(p) <= 1e-9) {
    add("foot", ["footDivision", "floorStyle"], `A faixa fixa de ${fmt(RECESS_RIM)} não cabe neste pé. Use pés inteiros, meios pés ou outro piso.`)
  } else if (effectiveFloor(p) - recessDepth(p) < DEFAULT_MIN_WALL - 1e-9) {
    const action = p.solid ? "Aumente a altura da peça" : `Suba o piso para pelo menos ${fmt(recessDepth(p) + DEFAULT_MIN_WALL)}`
    add("roof", [p.solid ? "heightMm" : "floorTop", "floorStyle"], `Deixe pelo menos ${fmt(DEFAULT_MIN_WALL)} de material acima do rebaixo. ${action} ou use o piso maciço.`)
  }
  if (!p.solid && p.floorPattern?.enabled) {
    add("pattern", ["floorStyle", "floorPattern"], "Os furos no fundo interrompem a ponte sobre o rebaixo do pé. Desligue o fundo furado ou troque o piso.")
  }
  return out
}

function recessPads(p: BinParams): Rect[] {
  return underside(p).cuts.map(({ part }) => grow(partBounds(part), DEFAULT_MIN_WALL))
}

function recessPadChecks(p: BinParams): BinCheck[] {
  const pads = recessPads(p)
  if (!pads.length) return []
  const half = recessSpan(p, 0) / 2
  const pitch = PITCH / p.footDivision
  const nx = footCount(p.cellsX, p.footDivision)
  const ny = footCount(p.cellsY, p.footDivision)
  // A large bin can have thousands of feet. Group pads by the openings they touch.
  const byFoot = new Map<number, Rect[]>()
  const firstX = -(nx - 1) * pitch / 2
  const firstY = -(ny - 1) * pitch / 2
  for (const pad of pads) {
    const ix0 = Math.max(0, Math.ceil((pad.x0 - half - firstX) / pitch))
    const iy0 = Math.max(0, Math.ceil((pad.y0 - half - firstY) / pitch))
    for (let ix = ix0; ix < nx && firstX + ix * pitch <= pad.x1 + half; ix++) {
      for (let iy = iy0; iy < ny && firstY + iy * pitch <= pad.y1 + half; iy++) {
        const key = ix * ny + iy
        const local = byFoot.get(key)
        if (local) local.push(pad)
        else byFoot.set(key, [pad])
      }
    }
  }
  // The opening is widest at the bed. Several pads can cover it together.
  for (const [key, local] of byFoot) {
    const x = firstX + Math.floor(key / ny) * pitch
    const y = firstY + (key % ny) * pitch
    if (!local.some((r) => r.x0 <= x && x <= r.x1 && r.y0 <= y && y <= r.y1)) continue
    const free = largestFreeRect({ x0: x - half, x1: x + half, y0: y - half, y1: y + half }, local)
    if (free.x1 > free.x0) continue
    return [{
      rule: "bin.recess",
      instance: "pad",
      fields: ["floorStyle"],
      text: "Os reforços dos furos ou da gravação ocupam todo o rebaixo de um pé. Altere a fixação, a gravação ou o piso.",
    }]
  }
  return []
}

function floorChecks(p: BinParams): BinCheck[] {
  if (p.floorStyle === "recessed") return recessChecks(p)
  if (p.floorStyle === undefined || p.floorStyle === "solid") return []
  if (!FLOOR_STYLES.includes(p.floorStyle)) return [{ rule: "bin.lite", instance: "style", fields: ["floorStyle"], text: "Tipo de piso inválido." }]
  const out: BinCheck[] = []
  if (p.solid) return []
  if (!(Number.isFinite(p.liteBottom) && p.liteBottom > 0 && p.liteBottom < FOOT_HEIGHT)) {
    out.push({ rule: "bin.lite", instance: "bottom", fields: ["liteBottom"], text: `O fundo do piso leve deve ficar entre 0 e a altura do pé (${fmt(FOOT_HEIGHT)}).`, measured: [{ key: "max", value: FOOT_HEIGHT }] })
  } else if (!(Number.isFinite(p.liteWall) && p.liteWall > 0)) {
    out.push({ rule: "bin.lite", instance: "wall", fields: ["liteWall"], text: "A parede do piso leve deve ser maior que 0." })
  } else if (!litePocketSections(p).every((sec) => sec.width > 0 && sec.depth > 0)) {
    out.push({ rule: "bin.lite", instance: "hollow", fields: ["liteWall"], text: `Paredes de ${fmt(p.liteWall)} não deixam espaço oco dentro do pé; reduza a parede do piso leve.` })
  }
  return out
}

function bossTop(p: BinParams): number {
  return deepestHole(p) + 2 * p.liteWall
}

function holeCylinders(p: BinParams): { diameter: number; depth: number }[] {
  const out: { diameter: number; depth: number }[] = []
  if (sideInsert(p)) out.push({ diameter: sidePocketSize(p).diameter, depth: magnetTop(p) })
  else if (hasMagnet(p)) out.push({ diameter: MAGNET_HOLE_DIAMETER, depth: p.magnetDepth })
  if (p.holes === "screw" || p.holes === "magnet+screw") out.push({ diameter: SCREW_HOLE_DIAMETER, depth: p.screwDepth })
  return out
}

function footSectionAt(sections: readonly Section[], z: number): Section {
  for (let i = 1; i < sections.length; i++) {
    const a = sections[i - 1]
    const b = sections[i]
    if (z <= b.z) {
      const t = (z - a.z) / (b.z - a.z)
      const mix = (u: number, v: number) => u + (v - u) * t
      return { z, width: mix(a.width, b.width), depth: mix(a.depth, b.depth), radius: mix(a.radius, b.radius) }
    }
  }
  return { ...sections[sections.length - 1], z }
}

/** The base profile offset inwards; leaves a rib 0.5 + 2 × liteWall wide between feet up to floorTop. */
export function litePocketSections(p: BinParams): Section[] {
  const d = p.liteWall
  const inset = (sec: Section): Section => ({ z: sec.z, width: sec.width - 2 * d, depth: sec.depth - 2 * d, radius: Math.max(0, sec.radius - d) })
  const foot = footSections(p.footDivision ?? 1)
  const b = p.liteBottom
  const out = [inset(footSectionAt(foot, b)), ...foot.filter((sec) => sec.z > b + 1e-9).map(inset)]
  const top = foot[foot.length - 1]
  if (p.floorTop > top.z + 1e-9) out.push(inset({ ...top, z: p.floorTop }))
  return out
}

/**
 * Each active cylinder grown by liteWall in radius and 2 × liteWall in height.
 * bossTemplate builds exactly these.
 */
function bossParts(p: BinParams, site: HoleSite): { kind: "side" | "round" | "release"; a: Vec2; b: Vec2; r: number; top: number }[] {
  const w = p.liteWall
  const out: ReturnType<typeof bossParts> = []
  // The entry chamfer widens the opening hole: its boss grows by the chamfer too.
  const c = bottomChamfer(p)
  const round = (diameter: number, depth: number) => out.push({ kind: "round", a: [0, 0], b: [0, 0], r: diameter / 2 + w, top: depth + 2 * w })
  if (sideInsert(p)) {
    for (const cap of siteFootprint(p, { ...site, x: 0, y: 0 })) out.push({ kind: "side", a: cap.a, b: cap.b, r: cap.r + w, top: magnetTop(p) + 2 * w })
  } else if (hasMagnet(p)) round(MAGNET_HOLE_DIAMETER + 2 * c, p.magnetDepth)
  if (p.holes === "screw" || p.holes === "magnet+screw") round(SCREW_HOLE_DIAMETER + (p.holes === "screw" ? 2 * c : 0), p.screwDepth)
  if (hasRelease(p)) {
    const [dx, dy] = releaseDirection(p, site.sx, site.sy)
    const len = releaseReach(p) - p.magnetReleaseWidth / 2
    out.push({ kind: "release", a: [0, 0], b: [dx * len, dy * len], r: p.magnetReleaseWidth / 2 + w, top: p.magnetDepth + 2 * w })
  }
  return out
}

/** Starts below z = 0; the caller clips it to the exterior. */
function bossTemplate(wasm: ManifoldToplevel, p: BinParams, res: Resolution, site: HoleSite, s: Scope): Manifold | null {
  const { Manifold, CrossSection } = wasm
  const seg = circleSegments(res)
  const parts: Manifold[] = []
  const all = bossParts(p, site)
  const side = all.filter((b) => b.kind === "side")
  if (side.length) {
    const plans = side.map((cap) => {
      const a = s.own(CrossSection.circle(cap.r, seg))
      const b = s.own(a.translate(cap.b))
      const a2 = s.own(a.translate(cap.a))
      return s.own(CrossSection.hull([a2, b]))
    })
    const plan = s.own(CrossSection.union(plans))
    parts.push(s.own(s.own(plan.extrude(side[0].top + 1)).translate([0, 0, -1])))
  }
  for (const b of all) {
    if (b.kind === "round") parts.push(s.own(s.own(Manifold.cylinder(b.top + 1, b.r, b.r, seg)).translate([0, 0, -1])))
    else if (b.kind === "release") {
      const a = s.own(CrossSection.circle(b.r, seg))
      const end = s.own(a.translate(b.b))
      const plan = s.own(CrossSection.hull([a, end]))
      parts.push(s.own(s.own(plan.extrude(b.top + 1)).translate([0, 0, -1])))
    }
  }
  if (!parts.length) return null
  return s.own(Manifold.union(parts))
}

/** The nut's major radius plus liteWall. */
function thumbscrewBossRadius(p: BinParams): number {
  return nutMajor(p.thumbscrewClearance) / 2 + p.liteWall
}

/**
 * Each clipped to its own foot and the column above it, so the exterior is untouched. One clipped template per
 * slot direction and position within the foot.
 */
export function holeBosses(wasm: ManifoldToplevel, p: BinParams, res: Resolution, sites: readonly HoleSite[]): Manifold | null {
  if (!sites.length) return null
  const feet = footCentres(p)
  const sections = footSections(p.footDivision ?? 1)
  const top = sections[sections.length - 1]
  return scoped((s) => {
    const column = s.own(loftSections(wasm, [...sections, { ...top, z: bossTop(p) + 1 }], res))
    const templates = new Map<string, Manifold | null>()
    const instances: Manifold[] = []
    for (const site of sites) {
      let foot = feet[0]
      for (const f of feet) if (Math.hypot(f[0] - site.x, f[1] - site.y) < Math.hypot(foot[0] - site.x, foot[1] - site.y)) foot = f
      const rel: [number, number] = [site.x - foot[0], site.y - foot[1]]
      const key = `${templateKey(p, site)}@${rel[0].toFixed(6)},${rel[1].toFixed(6)}`
      if (!templates.has(key)) {
        const raw = bossTemplate(wasm, p, res, site, s)
        templates.set(key, raw && s.own(raw.intersect(s.own(column.translate([-rel[0], -rel[1], 0])))))
      }
      const template = templates.get(key)
      if (template) instances.push(s.own(template.translate([site.x, site.y, 0])))
    }
    if (!instances.length) return null
    return s.keep(s.own(wasm.Manifold.union(instances)))
  })
}

export function hasPockets(p: BinParams): boolean {
  return Object.keys(p.pocketFills ?? {}).length > 0 || (p.pocketItems ?? []).length > 0
}

export function pocketSurface(p: BinParams): number {
  return effectiveFloor(p)
}

export function pocketArea(p: BinParams): PocketArea {
  const z = pocketSurface(p) + POCKET_OVERLAP
  const half = sectionsProfile(cellOpenStacks(p))(z)
  return areaAtInset(p, half === undefined ? (p.solid ? 0 : p.wallThickness) : binOuterSize(1) / 2 - half)
}

/**
 * Shrunk by the corner arcs' largest sagitta over the app's resolutions, so a wall checked against it holds
 * against the facets at every resolution.
 */
function areaAtInset(p: BinParams, inset: number): PocketArea {
  const R = Math.max(0, BIN_OUTER_RADIUS - inset)
  const sag = cornerSagitta(R)
  return { hx: binOuterSize(p.cellsX) / 2 - inset - sag, hy: binOuterSize(p.cellsY) / 2 - inset - sag, radius: Math.max(0, R - sag) }
}

/**
 * The support chamfer and the lip's lower edge overhang the floor near the walls. The profile is piecewise linear
 * in z, so its narrowest point is at an end or a break.
 */
export function itemPassArea(p: BinParams, rise: number): PocketArea {
  const z0 = pocketSurface(p) + POCKET_OVERLAP
  const z1 = Math.max(z0, pocketSurface(p) + rise)
  const stacks = cellOpenStacks(p)
  const profile = sectionsProfile(stacks)
  const zs = [z0, z1, ...stacks.flat().map((s) => s.z).filter((z) => z > z0 && z < z1)]
  let inset = -Infinity
  for (const z of zs) {
    const h = profile(z)
    if (h !== undefined) inset = Math.max(inset, binOuterSize(1) / 2 - h)
  }
  // A sliding lid's rails: a 45° chamfer from the wall to the rail face from railBottom up.
  const lid = slidingLidPlanOf(p)
  if (lid && z1 > lid.railBottom) inset = Math.max(inset, Math.min(lid.railFace, lid.wall + (z1 - lid.railBottom)))
  return inset === -Infinity ? pocketArea(p) : areaAtInset(p, inset)
}

const pocketCache = new Map<string, PlacedPocket[]>()

export function binPockets(p: BinParams): PlacedPocket[] {
  if (p.vaseMode || !hasPockets(p)) return []
  const key = JSON.stringify(p)
  const hit = pocketCache.get(key)
  if (hit) return hit
  const comps = compartments(withIds(p.layout), cavityContext(p))
  const placed = placePockets(p.pocketFills ?? {}, p.pocketItems ?? [], comps, pocketArea(p), (rise) => itemPassArea(p, rise))
  if (pocketCache.size > 64) pocketCache.clear()
  pocketCache.set(key, placed)
  return placed
}

const boxPart = (x0: number, x1: number, y0: number, y1: number): Part => ({ core: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], r: 0 })

interface Underside {
  /** Deepest first; pockets and the label text keep the minimum wall over them. */
  cuts: PocketContext["holes"]
  /** A superset of the built solid. */
  raised: { part: Part; top: number }[]
}

/** They never change the underside nor a tab's text region, so a label edit reuses them. */
const LABEL_TEXT_FIELDS: readonly (keyof BinParams)[] = ["tabText", "tabTextOverrides", "tabTextFont", "tabTextSize", "tabTextDepth", "tabTextMode", "tabTextRelief", "tabTextReliefGap"]
const undersideByParams = new WeakMap<BinParams, Underside>()

/** Planned once per bin: the bottom text it holds is costly on a large bin. Nothing is kept while a text font loads. */
function underside(p: BinParams): Underside {
  const hit = undersideByParams.get(p)
  if (hit) return hit
  const out = planUnderside(p)
  if (!binTextPending(p)) undersideByParams.set(p, out)
  return out
}

/**
 * Kept on every parameter but LABEL_TEXT_FIELDS (the relief is in each region's key), so typing a label reuses
 * them. Nothing is kept while a text font loads.
 */
interface LabelGeometry {
  under: Underside
  regions: Map<string, { region: TabTextRegion; key: string }>
}
const labelGeometryByParams = new WeakMap<BinParams, LabelGeometry>()
const labelGeometryByKey = new Map<string, LabelGeometry>()

function labelGeometry(p: BinParams): LabelGeometry {
  const hit = labelGeometryByParams.get(p)
  if (hit) return hit
  const rest: Record<string, unknown> = { ...p }
  for (const k of LABEL_TEXT_FIELDS) delete rest[k]
  // Non-finite numbers by name: JSON writes them all as null.
  const key = JSON.stringify(rest, (_, v) => (typeof v === "number" && !Number.isFinite(v) ? String(v) : v))
  let out = labelGeometryByKey.get(key)
  if (!out) {
    out = { under: underside(p), regions: new Map() }
    if (binTextPending(p)) return out
    if (labelGeometryByKey.size > 32) labelGeometryByKey.clear()
    labelGeometryByKey.set(key, out)
  }
  labelGeometryByParams.set(p, out)
  return out
}

function tabTextRegionOf(p: BinParams, geo: LabelGeometry, t: TabPlacement, band: number): { region: TabTextRegion; key: string } {
  const k = `${band}|${JSON.stringify(t)}`
  let hit = geo.regions.get(k)
  if (!hit) {
    const region = tabTextRegion(p, t, geo.under, band)
    hit = { region, key: JSON.stringify(region) }
    // Each relief typed or verified adds a band: bounded.
    if (geo.regions.size > 512) geo.regions.clear()
    geo.regions.set(k, hit)
  }
  return hit
}

/**
 * Each footprint with its own top, a superset of its cutter in plan and height: one top for every footprint
 * (the deepest) rejected safe text over a magnet hole.
 */
function siteCuts(p: BinParams, site: HoleSite): { part: Part; top: number }[] {
  const out: { part: Part; top: number }[] = []
  const at = (a: Vec2, b: Vec2, r: number, top: number) => out.push({ part: { core: normalizeCore([a, b]), r }, top })
  const c: Vec2 = [site.x, site.y]
  if (sideInsert(p)) {
    const pk = sidePocketSize(p)
    for (const cap of siteFootprint(p, site)) at(cap.a, cap.b, cap.r, cap.kind === "hole" ? pk.floor + pk.height / 2 : magnetTop(p))
  } else if (hasMagnet(p)) {
    at(c, c, MAGNET_HOLE_DIAMETER / 2, p.magnetDepth + (bridgesHoles(p) ? p.holeBridgeLayer : 0))
    for (const cap of siteFootprint(p, site)) if (cap.kind === "release") at(cap.a, cap.b, cap.r, p.magnetDepth)
  }
  if (p.holes === "screw" || p.holes === "magnet+screw") at(c, c, SCREW_HOLE_DIAMETER / 2, p.screwDepth)
  const ch = bottomChamfer(p)
  if (ch > 0) at(c, c, openingRadius(p) + ch, ch)
  return out
}

function planUnderside(p: BinParams): Underside {
  const sites = binHoleSites(p)
  const cuts: Underside["cuts"] = sites.flatMap((site) => siteCuts(p, site).map((c) => ({ ...c, name: "um furo do pé" })))
  const screws = thumbscrewSites(p)
  for (const [x, y] of screws) cuts.push({ part: { core: [[x, y]], r: nutMajor(p.thumbscrewClearance) / 2 }, top: p.thumbscrewDepth, name: "o furo do thumbscrew" })
  // Its ink box and its mirror about the block centre, whichever way the text reads.
  const text = binBottomText(p).plan
  let textBox: Rect | null = null
  if (text) {
    const b = planBox(text)
    const cy = text.centre[1]
    const hy = Math.max(Math.abs(b.y0 - cy), Math.abs(b.y1 - cy))
    textBox = { x0: b.x0, x1: b.x1, y0: cy - hy, y1: cy + hy }
    cuts.push({ part: boxPart(textBox.x0, textBox.x1, textBox.y0, textBox.y1), top: text.depth, name: "o texto gravado no fundo" })
  }
  const raised: Underside["raised"] = []
  if (isLite(p) && !p.solid) {
    const w = p.liteWall
    // Clipping them to the foot only takes away.
    for (const site of sites) {
      for (const b of bossParts(p, site)) {
        raised.push({ part: { core: normalizeCore([[site.x + b.a[0], site.y + b.a[1]], [site.x + b.b[0], site.y + b.b[1]]]), r: b.r }, top: b.top })
      }
    }
    for (const [x, y] of screws) raised.push({ part: { core: [[x, y]], r: thumbscrewBossRadius(p) }, top: p.thumbscrewDepth + 2 * w })
    if (text && textBox) raised.push({ part: boxPart(textBox.x0 - w, textBox.x1 + w, textBox.y0 - w, textBox.y1 + w), top: text.depth + w })
  }
  // Deepest first (stable): the pockets stop at the first one they cover, or at the first one they clear.
  cuts.sort((a, b) => b.top - a.top)
  return { cuts, raised }
}

export function pocketContext(p: BinParams): PocketContext {
  const ctx = cavityContext(p)
  const d = p.dividerThickness
  const removable = new Set(removableIds(p))
  const keepOut: PocketContext["keepOut"] = []
  // In solid mode the layout places compartment fills without building walls.
  for (const w of p.solid ? [] : walls(withIds(p.layout), ctx)) {
    if (removable.has(w.id)) continue
    keepOut.push({ part: w.axis === "x" ? boxPart(w.pos - d / 2, w.pos + d / 2, w.from, w.to) : boxPart(w.from, w.to, w.pos - d / 2, w.pos + d / 2), name: "uma divisória" })
  }
  const plan = binRemovable(p)
  for (const r of allKeepOut(plan)) keepOut.push({ part: boxPart(r.x0, r.x1, r.y0, r.y1), name: "uma divisória removível" })
  for (const r of plan.rails) keepOut.push({ part: boxPart(r.x0, r.x1, r.y0, r.y1), name: "um trilho de divisória removível" })
  for (const f of plan.fillets) {
    if (f.owner !== null || !(f.radius > 0)) continue
    const r = filletFootprint(f)
    keepOut.push({ part: boxPart(r.x0, r.x1, r.y0, r.y1), name: "o filete de um trilho de divisória removível" })
  }
  for (const r of plan.stops) keepOut.push({ part: boxPart(r.x0, r.x1, r.y0, r.y1), name: "um batente de divisória removível" })
  for (const f of binJunctions(p)) if (f.radius > 0) for (const core of junctionPieces(f)) keepOut.push({ part: { core, r: 0 }, name: "o filete de um canto de divisória" })
  for (const t of binTabs(p).tabs) keepOut.push({ part: boxPart(t.x0, t.x1, t.y0, t.y1), name: `a etiqueta do compartimento ${t.index}` })
  for (const sc of binScoops(p).scoops) keepOut.push({ part: boxPart(sc.x0, sc.x1, sc.y0, sc.y1), name: `a concha do compartimento ${sc.index}` })
  const holes = underside(p).cuts
  return {
    surface: pocketSurface(p),
    area: pocketArea(p),
    minBottom: FOOT_HEIGHT + DEFAULT_MIN_WALL,
    keepOut,
    holes,
    lidBottom: slidingLidPlanOf(p)?.zBottom ?? null,
    itemArea: (rise) => itemPassArea(p, rise),
  }
}

export function freePocketSpot(p: BinParams, shape: PocketShape, rotation = 0, maxProbes = Infinity): [number, number] | null {
  return firstFreeSpot(shape, binPockets(p), pocketContext(p), 1, rotation, maxProbes)
}

let pocketCheckCache: { key: string; checks: BinCheck[] } | null = null

/** Memoized on the whole bin: it runs on every validation and is the costliest check with many pockets. */
function pocketChecks(p: BinParams): BinCheck[] {
  if (!hasPockets(p)) return []
  // The engraving joins the checks once its font is loaded.
  const key = JSON.stringify(p) + (binBottomText(p).pending ? "|font pending" : "")
  if (pocketCheckCache?.key === key) return pocketCheckCache.checks
  const checks = computePocketChecks(p)
  pocketCheckCache = { key, checks }
  return checks
}

export function pocketEntity(q: PlacedPocket): string {
  return q.source.kind === "item" ? q.source.id : `fill:${q.source.compartmentId}`
}

function computePocketChecks(p: BinParams): BinCheck[] {
  const fills = p.pocketFills ?? {}
  const items = p.pocketItems ?? []
  const fieldsOf = (fill: boolean): (keyof BinParams)[] => (fill ? ["pocketFills"] : ["pocketItems"])
  if (typeof fills !== "object" || fills === null || !Array.isArray(items)) return [{ rule: "bin.pockets", instance: "structure", fields: ["pocketFills", "pocketItems"], text: "Bolsões inválidos." }]
  if (isLite(p)) {
    return [{ rule: "bin.pocketPlace", instance: "lite", fields: ["pocketFills", "floorStyle"], text: "Os bolsões não combinam com o piso leve: embaixo do piso os pés são ocos. Use o piso maciço." }]
  }
  const comps = compartments(withIds(p.layout), cavityContext(p))
  const number = new Map(comps.map((c, i) => [c.id, i + 1]))
  const out: BinCheck[] = []
  for (const [id, f] of Object.entries(fills)) {
    fillErrors(f, `bolsão do compartimento ${number.get(id) ?? "?"}`).forEach((text, i) =>
      out.push({ rule: "bin.pockets", instance: `fill:${id}:${i}`, fields: fieldsOf(true), compartments: [id], pockets: [`fill:${id}`], text })
    )
  }
  items.forEach((it, i) => {
    shapeErrors(it, `bolsão livre ${i + 1}`).forEach((text, j) => out.push({ rule: "bin.pockets", instance: `${it.id}:${j}`, fields: fieldsOf(false), pockets: [it.id], text }))
    if (![it.x, it.y, it.rotation].every(Number.isFinite)) out.push({ rule: "bin.pockets", instance: `${it.id}:position`, fields: fieldsOf(false), pockets: [it.id], text: `Posição inválida no bolsão livre ${i + 1}.` })
  })
  if (new Set(items.map((it) => it.id)).size !== items.length) out.push({ rule: "bin.pockets", instance: "ids", fields: fieldsOf(false), text: "Bolsões livres com ids repetidos." })
  if (out.length) return out
  const area = pocketArea(p)
  comps.forEach((c, i) => {
    const f = fills[c.id]
    if (!f) return
    const cap = fillCapacity(f, c, area, f.itemHeight > 0 ? itemPassArea(p, f.itemHeight - f.depth) : null)
    const nx = f.countX > 0 ? f.countX : cap.x
    const ny = f.countY > 0 ? f.countY : cap.y
    const base = { rule: "bin.pocketPlace", fields: fieldsOf(true), compartments: [c.id], pockets: [`fill:${c.id}`] }
    if (nx > cap.x || ny > cap.y) {
      out.push({ ...base, instance: `count:${c.id}`, text: `O compartimento ${i + 1} comporta no máximo ${cap.x} × ${cap.y} desses bolsões (pedidos ${nx} × ${ny}).`, measured: [{ key: "x", value: cap.x }, { key: "y", value: cap.y }] })
    } else if (nx * ny > MAX_FILL_POCKETS) {
      out.push({ ...base, instance: `max:${c.id}`, text: `O compartimento ${i + 1} teria ${nx * ny} bolsões; o máximo por compartimento é ${MAX_FILL_POCKETS}.` })
    }
  })
  if (out.length) return out
  const placed = binPockets(p)
  for (const id of Object.keys(fills)) {
    if (!placed.some((q) => q.source.kind === "fill" && q.source.compartmentId === id)) {
      out.push({ rule: "bin.pocketPlace", instance: `none:${id}`, fields: fieldsOf(true), compartments: [id], pockets: [`fill:${id}`], text: `Nenhum bolsão cabe no compartimento ${number.get(id) ?? "?"}: diminua o bolsão, o espaço entre eles ou a parede.` })
    }
  }
  placedIssues(placed, pocketContext(p)).forEach((x, i) => {
    const q = x.pocket
    const ids = [...(q ? [pocketEntity(q)] : []), ...(x.other ? [pocketEntity(x.other)] : [])]
    const fill = q?.source.kind === "fill"
    const fields: (keyof BinParams)[] = x.kind === "bottom" || x.kind === "cover" ? [...fieldsOf(!!fill), "floorTop"] : fieldsOf(!!fill)
    out.push({
      rule: x.kind === "itemPass" || x.kind === "itemLid" ? "bin.pocketItem" : "bin.pocketPlace",
      instance: `${x.kind}:${ids.join("+") || i}#${q ? q.source.index : i}${x.other ? `-${x.other.source.index}` : ""}`,
      fields,
      ...(q?.source.kind === "fill" ? { compartments: [q.source.compartmentId] } : {}),
      pockets: ids,
      ...(x.measured ? { measured: x.kind === "bottom" || x.kind === "cover" ? [...x.measured, { key: "depth", value: q!.shape.depth }] : x.measured } : {}),
      text: x.text,
    })
  })
  return out
}

function pocketNotes(p: BinParams): string[] {
  if (!p.lip) return []
  const cap = dividerMaxTop(p)
  const surface = pocketSurface(p)
  const over = binPockets(p).filter((q) => q.shape.itemHeight > 0 && surface - q.shape.depth + q.shape.itemHeight > cap + 1e-9)
  if (!over.length) return []
  let worst = 0
  for (const q of over) worst = Math.max(worst, surface - q.shape.depth + q.shape.itemHeight - cap)
  const who = over.length === 1 ? "O item de um bolsão passa" : `Os itens de ${over.length} bolsões passam`
  return [`${who} até ${fmt(worst)} acima de onde desce o pé de uma caixa ou tampa empilhada: aprofunde os bolsões ou aumente a altura para empilhar.`]
}

/** 2r below the compartment's smaller side, and under the divider tops. */
function floorFilletChecks(p: BinParams): BinCheck[] {
  const r = p.floorFillet ?? 0
  if (!Number.isFinite(r) || r < 0) return [{ rule: "bin.tray", instance: "radius", fields: ["floorFillet"], text: "O raio do fundo arredondado não pode ser negativo." }]
  if (r === 0) return []
  if (p.solid) return []
  if (isLite(p)) return [{ rule: "bin.tray", instance: "lite", fields: ["floorFillet", "floorStyle"], text: "O fundo arredondado não combina com o piso leve: embaixo do piso os pés são ocos." }]
  const out: BinCheck[] = []
  let least = Infinity
  const fits: BinCheck[] = []
  compartments(withIds(p.layout), cavityContext(p)).forEach((c, i) => {
    const side = Math.min(c.rect.x1 - c.rect.x0, c.rect.y1 - c.rect.y0)
    least = Math.min(least, side)
    if (!(2 * r < side - 1e-9)) {
      fits.push({ rule: "bin.tray", instance: `fit:${c.id}`, fields: ["floorFillet"], compartments: [c.id], text: `O fundo arredondado de raio ${fmt(r)} não cabe no compartimento ${i + 1} (lado de ${fmt(side)}).` })
    }
  })
  const top = dividerTop(p)
  const limit = Math.min(least / 2, top - p.floorTop)
  for (const f of fits) out.push({ ...f, measured: [{ key: "limit", value: limit }] })
  if (p.floorTop + r > top + 1e-9) {
    out.push({
      rule: "bin.tray",
      instance: "top",
      fields: ["floorFillet"],
      text: `O fundo arredondado (até z = ${fmt(p.floorTop + r)}) passa do topo das divisórias (${fmt(top)}).`,
      measured: [{ key: "limit", value: limit }],
    })
  }
  return out
}

/**
 * An inward offset d of the R3.75 envelope has corner radius R − d (0 once d ≥ R), so 45° segments loft exactly.
 * `res` samples the rounded lip top.
 */
export function openSpaceStacks(p: BinParams, res: Resolution = EXPORT_RESOLUTION): Section[][] {
  const W = binOuterSize(p.cellsX)
  const D = binOuterSize(p.cellsY)
  const H = bodyHeight(p)
  const inset = (d: number, z: number): Section => ({
    z,
    width: W - 2 * d,
    depth: D - 2 * d,
    radius: Math.max(0, BIN_OUTER_RADIUS - d),
  })

  // Lip receiving profile (spec) as insets: 2.6 at the bottom, 1.9 along the vertical, 0 at the ideal tip.
  // It starts at z = 7N: the spec doc's reading, not confirmed against the CAD.
  const lip = lipShape(p)
  const profile = lip ? lipPocketProfile(lip, res) : []
  const pocket = profile.map((pt) => inset(pt.d, H + pt.z))

  if (p.solid) return pocket.length ? [pocket] : []

  const t = p.wallThickness
  const floor = p.floorTop
  if (!lip) return [[inset(t, floor), inset(t, H + 1)]]

  // With a wall ≥ 2.6 nothing of the profile is left outside the wall line: the same as the normal lip, below.
  if (lip.style === "minimum" && t < LIP_DEPTH) {
    return [[inset(t, floor), ...clipToWall(profile, t).map((pt) => inset(pt.d, H + pt.z))]]
  }

  const edge = lipInnerInset(lip.style)
  if (t >= edge) {
    // The cavity pokes slightly into the pocket so the two cutters overlap.
    const cavity = floor < H ? [[inset(t, floor), inset(t, H + LIP_PROFILE.lowerChamfer / 2)]] : []
    return [...cavity, pocket]
  }

  // A 45° support chamfer from the wall up to the lip's inner edge at 7N, so the lip prints without supports.
  const chamferStart = H - (edge - t)
  const below: Section[] = []
  if (floor < chamferStart) below.push(inset(t, floor), inset(t, chamferStart))
  else if (floor < H) below.push(inset(edge - (H - floor), floor))
  return [[...below, ...pocket]]
}

/** Numeric construction margin. */
const CELL_POCKET_OVERLAP = 0.05

export function lipCellStack(p: BinParams, res: Resolution = EXPORT_RESOLUTION): Section[] | null {
  const lip = lipShape(p)
  if (!lip?.notches) return null
  const H = bodyHeight(p)
  const side = binOuterSize(1)
  const pts = lipCellPocket(lip, res)
  // Starting inside the whole-bin pocket's column makes the two lofts cross instead of sharing a ring of coincident
  // arcs, which welded into pinched edges at preview. The sliver lies inside the column: the solid is unchanged.
  const start = lipLoft(p) === loftSections ? [{ d: pts[0].d + CELL_POCKET_OVERLAP, z: pts[0].z - CELL_POCKET_OVERLAP }, ...pts] : pts
  return start.map((pt: ProfilePt) => ({
    z: H + pt.z,
    width: side - 2 * pt.d,
    depth: side - 2 * pt.d,
    radius: Math.max(0, BIN_OUTER_RADIUS - pt.d),
  }))
}

/** The result is the same for any cell count. */
export function cellOpenStacks(p: BinParams, res: Resolution = EXPORT_RESOLUTION): Section[][] {
  const one = { ...p, cellsX: 1, cellsY: 1 }
  const cell = lipCellStack(one, res)
  return [...openSpaceStacks(one, res), ...(cell ? [cell] : [])]
}

/**
 * With one cavity cutter loftRings' Float32 vertices, ~3e-6 off the air's Float64 corners on the same arcs, left
 * vertical needles after the intersection, so that case lofts with loftSections.
 */
function lipLoft(p: BinParams): typeof loftSections {
  return lipShape(p)?.top === "rounded" && !singleCavity(p) ? loftRings : loftSections
}

export function openSpaceSolids(wasm: ManifoldToplevel, p: BinParams, res: Resolution): Manifold[] {
  const loft = lipLoft(p)
  const extendedMould = loft === loftRings && !p.solid && p.floorFillet > 0 &&
    dividerTop(p) > p.floorTop + p.floorFillet && binJunctions(p).some(({ radius }) => radius > 0)
  const out = openSpaceStacks(p, res).map((stack) => {
    const open = loft(wasm, stack, res)
    const cap = stack[0].z
    const roundedCap = Math.fround(cap)
    if (!extendedMould || cap !== p.floorTop || roundedCap === cap) return open
    // Shift the Float32 loft's bottom ring to the common height so the cavity floor stays on the mould.
    return scoped((s) => {
      s.own(open)
      if (open.boundingBox().min[2] !== roundedCap) return s.keep(open)
      return open.warp((v) => {
        if (v[2] === roundedCap) v[2] = cap
      })
    })
  })
  const cell = lipCellStack(p, res)
  if (cell) {
    const template = loft(wasm, cell, res)
    // A cell away from the outer walls lies inside the whole-bin pocket's column: its pocket would add nothing.
    const hx = (PITCH * (p.cellsX - 1)) / 2
    const hy = (PITCH * (p.cellsY - 1)) / 2
    const onEdge = ([x, y]: [number, number]) => Math.abs(Math.abs(x) - hx) < 1e-6 || Math.abs(Math.abs(y) - hy) < 1e-6
    for (const c of cellCentres(p.cellsX, p.cellsY).filter(onEdge)) out.push(template.translate([c[0], c[1], 0]))
    template.delete()
  }
  return out
}

export function binBody(wasm: ManifoldToplevel, p: BinParams, res: Resolution): Manifold {
  const W = binOuterSize(p.cellsX)
  const D = binOuterSize(p.cellsY)
  const lip = lipShape(p)
  if (lip?.top !== "rounded") return roundedPrism(wasm, W, D, BIN_OUTER_RADIUS, FOOT_HEIGHT, binEnvelope(p).z, res)
  const H = bodyHeight(p)
  const at = (pt: ProfilePt): Section => ({
    z: H + pt.z,
    width: W - 2 * pt.d,
    depth: D - 2 * pt.d,
    radius: Math.max(0, BIN_OUTER_RADIUS - pt.d),
  })
  return lipLoft(p)(wasm, [at({ d: 0, z: FOOT_HEIGHT - H }), ...lipOuterTop(lip, res).map(at)], res)
}

/**
 * Hollow → 7N − 0.35 (the foot's 45° faces coincide with the lip's); solid or wall ≥ ~2.95 → 7N. Without a lip the
 * foot drops until its upper chamfer meets the wall top (7N − 3.8 with a 0.95 wall). Independent of the cell count.
 */
export function seatedFootZOnBin(params: BinParams): number {
  const p = shaping(params)
  // The layout (edited at pointer rate during a drag) doesn't shape the open space, so cache by these fields.
  const l = lipShape(p)
  const shape = [bodyHeight(p), p.solid, p.wallThickness, l && [l.style, l.top, l.truncation, l.filletRadius, l.notches].join("/")].join("|")
  // The floor only bounds the seat from below, so the seat with the lowest floor is the seat of every floor at or
  // below it; a repair that moves the floor there reuses it.
  const exact = () => seatFor(`${shape}|${p.floorTop}`, () => p)
  // Internal height moves the body with the floor; a solid bin has no cavity floor.
  if (p.solid || p.heightMode === "internal" || !(p.floorTop >= FOOT_HEIGHT + SEAT_LOW_FLOOR)) return exact()
  const low = seatFor(`${shape}|low`, () => ({ ...p, floorTop: FOOT_HEIGHT + SEAT_LOW_FLOOR }))
  return p.floorTop <= low ? low : exact()
}

export function seatOnBinExact(params: BinParams): number {
  return computeSeatOnBin(shaping(params))
}

/** Numeric handling. */
const SEAT_LOW_FLOOR = 0.01

function seatFor(key: string, params: () => BinParams): number {
  const hit = seatCache.get(key)
  if (hit !== undefined) return hit
  countPlan("seatOnBin")
  const z = computeSeatOnBin(params())
  if (seatCache.size > 256) seatCache.clear()
  seatCache.set(key, z)
  return z
}

const seatCache = new Map<string, number>()

function computeSeatOnBin(p: BinParams): number {
  const one = { ...p, cellsX: 1, cellsY: 1 }
  const H = bodyHeight(p)
  const stacks = cellOpenStacks(p)
  if (!stacks.length) return H
  const zFloor = Math.min(...stacks.map((s) => s[0].z))
  return seatHeight(
    footProfile(),
    sectionsProfile(stacks),
    stacks.flat().map((s) => s.z),
    zFloor,
    binEnvelope(one).z
  )
}

/** Centred on one foot. The caller owns it. */
export function footRecess(wasm: ManifoldToplevel, res: Resolution, division = 1): Manifold {
  const p = { footDivision: division }
  const section = (z: number) => {
    // Extend the 45° faces below the bed so the opening has the requested size at z = 0.
    const width = recessSpan(p, z)
    return { z, width, depth: width, radius: 0 }
  }
  return loftSections(wasm, [section(-1), section(recessDepth(p))], res)
}

function footRecesses(wasm: ManifoldToplevel, p: BinParams, centres: Vec2[], res: Resolution, s: Scope): Manifold {
  const template = s.own(footRecess(wasm, res, p.footDivision))
  const all = s.own(wasm.Manifold.union(centres.map(([x, y]) => s.own(template.translate([x, y, 0])))))
  // Keep full-height pads around the fasteners and the engraving so they still start at the bed.
  const pads = recessPads(p)
  if (!pads.length) return all
  const kept = s.own(wasm.Manifold.union(rectBoxes(wasm, pads, -2, FOOT_HEIGHT + 1, s)))
  return s.own(all.subtract(kept))
}

/** Throws on invalid parameters. */
export function buildBin(
  wasm: ManifoldToplevel,
  params: BinParams,
  res: Resolution
): Manifold {
  if (params.vaseMode) throw new Error("Modo vaso: use buildBinParts (corpo + pés).")
  const errors = binParamErrors(params)
  if (errors.length) throw new ValidationError(errors)

  const { Manifold } = wasm
  const { cellsX, cellsY } = params
  return scoped((s) => {
    const oneFoot = s.own(foot(wasm, res, params.footDivision ?? 1))
    const centres = footCentres(params)
    const feet = centres.map(([x, y]) => s.own(oneFoot.translate([x, y, 0])))
    const body = s.own(binBody(wasm, params, res))
    const outer = s.own(Manifold.union([...feet, body]))
    const recess = params.floorStyle === "recessed" ? footRecesses(wasm, params, centres, res, s) : null

    // One cutter, one boolean on the detailed solid: outer − ((open − kept) ∪ holes ∪ notches). Every boolean costs
    // about its whole input and output.
    const open = openSpaceSolids(wasm, params, res).map((m) => s.own(m))
    if (isLite(params)) {
      const pocket = s.own(loftSections(wasm, litePocketSections(params), res))
      for (const [x, y] of centres) open.push(s.own(pocket.translate([x, y, 0])))
    }
    const sites = binHoleSites(params)
    const holesRaw = holeCutters(wasm, params, res, sites)
    const holes = holesRaw && s.own(holesRaw)
    const kept: Manifold[] = []
    const bossesRaw = isLite(params) ? holeBosses(wasm, params, res, sites) : null
    let bosses = bossesRaw && s.own(bossesRaw)
    const screwSites = thumbscrewSites(params)
    let screwHoles: Manifold | null = null
    if (screwSites.length) {
      const template = s.own(thumbscrewHole(wasm, params.thumbscrewDepth, params.thumbscrewClearance, res))
      screwHoles = s.own(Manifold.union(screwSites.map(([x, y]) => s.own(template.translate([x, y, 0])))))
      if (isLite(params)) {
        const w = params.liteWall
        const r = thumbscrewBossRadius(params)
        const boss = s.own(s.own(Manifold.cylinder(params.thumbscrewDepth + 2 * w + 1, r, r, circleSegments(res))).translate([0, 0, -1]))
        const all = screwSites.map(([x, y]) => s.own(boss.translate([x, y, 0])))
        bosses = s.own(Manifold.union([...(bosses ? [bosses] : []), ...all]))
      }
    }
    const plates = bosses ? binRemovable(params) : null
    if (bosses && plates?.plates.length) {
      // A screw boss rising above the floor is cut back in a plate's slot.
      const slots = rectBoxes(wasm, allKeepOut(plates), params.floorTop, binEnvelope(params).z + 1, s)
      bosses = s.own(bosses.subtract(s.own(Manifold.union(slots))))
    }
    if (bosses) kept.push(bosses)
    const plan = textPlan(params)
    const padRaw = plan && isLite(params) ? bottomTextPad(wasm, plan, params.liteWall, params.liteBottom) : null
    if (padRaw) kept.push(s.own(padRaw))
    const textRaw = plan && bottomTextCutter(wasm, plan, res)
    const text = textRaw && s.own(textRaw)
    // One template per distinct line.
    const labels = tabTextCutters(wasm, tabTextLabels(params), res, s)
    // A pocket under the tray fillet keeps a column open through it.
    const placed = binPockets(params)
    const pocketsRaw = pocketCutters(wasm, placed, pocketSurface(params), res)
    const pockets = pocketsRaw && s.own(pocketsRaw)
    // With one cavity cutter the walls and fillets are the absence of the compartments' air.
    const pieces = cavityPieces(wasm, params, res, s)
    const cavity = pieces.air
    let additions = pieces.additions
    if (additions && !cavity && placed.length && params.floorFillet > 0) {
      const surface = pocketSurface(params)
      additions = s.own(additions.subtract(s.own(pocketColumns(wasm, placed, surface, surface + params.floorFillet + 1, res)!)))
    }
    if (additions) kept.push(additions)
    const lidPlan = slidingLidPlanOf(params)
    if (lidPlan) kept.push(slidingRails(wasm, params, lidPlan, res, s))
    const lidCuts = lidPlan
      ? [s.own(s.own(slidingLidGroove(wasm, lidPlan, res)).subtract(s.own(slidingLidDetents(wasm, lidPlan, res)))), s.own(slidingLidFrontCut(wasm, lidPlan))]
      : []
    let air = open.length ? s.own(Manifold.union(open)) : null
    if (air && cavity) air = s.own(air.intersect(cavity))
    if (air && kept.length) air = s.own(air.subtract(kept.length > 1 ? s.own(Manifold.union(kept)) : kept[0]))
    const notches = enabledCutouts(params).map(({ side, shape }) =>
      cutoutCutter(wasm, shape, side, { x: binOuterSize(cellsX), y: binOuterSize(cellsY) }, cutoutInset(params), binEnvelope(params).z, res, s)
    )
    const pattern = patternCutter(wasm, params, s)
    const cutters = [...(recess ? [recess] : []), ...(air ? [air] : []), ...(holes ? [holes] : []), ...(screwHoles ? [screwHoles] : []), ...(text ? [text] : []), ...labels, ...(pockets ? [pockets] : []), ...notches, ...lidCuts, ...(pattern ? [pattern] : [])]
    const cut = cutters.length > 1 ? s.own(Manifold.union(cutters)) : cutters[0]
    const cupBody = cut ? s.own(outer.subtract(cut)) : outer
    // After the cut, so the cutter never meets a blade; each blade overlaps its wall by volume.
    const tallParts = binTall(params)
    const blades = tallParts.active ? tallSolids(wasm, tallParts, tallContext(params), res, s) : []
    return s.keep(blades.length ? s.own(Manifold.union([cupBody, ...blades])) : cupBody)
  })
}

/** A slot wherever a removable plate stands or drops in. */
export function slidingRails(wasm: ManifoldToplevel, p: BinParams, plan: SlidingLidPlan, res: Resolution, s: Scope): Manifold {
  const rails = s.own(slidingLidRails(wasm, plan, res))
  const keepOut = allKeepOut(binRemovable(p))
  if (!keepOut.length) return rails
  return s.own(rails.subtract(s.own(wasm.Manifold.union(rectBoxes(wasm, keepOut, p.floorTop, binEnvelope(p).z + 1, s)))))
}

/** Cut from the plain shell (body and lip less the open space). `clearance` overrides the parameter. */
export function buildSlidingLid(wasm: ManifoldToplevel, p: BinParams, res: Resolution, clearance?: number): Manifold | null {
  const plan = slidingLidPlanOf(p)
  if (!plan) return null
  return scoped((s) => {
    const open = openSpaceSolids(wasm, p, res).map((m) => s.own(m))
    const body = s.own(binBody(wasm, p, res))
    const shell = open.length ? s.own(body.subtract(s.own(wasm.Manifold.union(open)))) : body
    return s.keep(slidingLidSolid(wasm, plan, shell, res, clearance))
  })
}

/**
 * Walls overlap the walls they meet and are clipped to the cavity grown by half the outer wall, so they end inside
 * the outer wall and never poke through its rounded inner corners.
 */
export function buildAdditions(wasm: ManifoldToplevel, p: BinParams, res: Resolution): Manifold | null {
  return scoped((s) => {
    const { additions } = cavityPieces(wasm, p, res, s)
    return additions && s.keep(additions)
  })
}

/**
 * Bins with removable walls use the floor mould instead: their slots, rails and plate travel met the translated
 * compartment air at exact contacts.
 */
export function singleCavity(p: BinParams): boolean {
  return !p.solid && p.floorFillet > 0 && !removableIds(p).length
}

/**
 * The fixed walls are where no compartment's air is, so the floor fillet's top ring meets no face of another
 * construction. Every other piece of air overlaps the compartments' air by real volume, never on a face: the
 * airs are translated templates whose faces sit an ulp off the layout's numbers.
 */
function cavityPieces(wasm: ManifoldToplevel, p: BinParams, res: Resolution, s: Scope): { additions: Manifold | null; air: Manifold | null } {
  const none = { additions: null, air: null }
  if (p.solid) return none
  const { tabs } = binTabs(p)
  const { scoops } = binScoops(p)
  const plan = binRemovable(p)
  const removable = new Set(plan.plates.flatMap((pl) => pl.wallIds))
  // The tray refuses the lite floor, so the floor is solid and everything rises from floorTop.
  const fillet = p.floorFillet > 0 ? p.floorFillet : 0
  if (wallCount(p.layout) === 0 && !tabs.length && !scoops.length && !fillet) return none
  const single = singleCavity(p)
  const { Manifold } = wasm
  const ctx = cavityContext(p)
  const d = p.dividerThickness
  const t = p.wallThickness
  const z0 = isLite(p) ? p.liteBottom / 2 : (FOOT_HEIGHT + p.floorTop) / 2
  const z1 = dividerTop(p)
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-6
  const notchOf = new Map(enabledDividerCutouts(p).filter((n) => !n.plate).map((n) => [n.wall.id, n]))
  // The fillets on a cut outer wall follow the notch's profile so none stands free above it. Only those: the deep
  // cutter would also reach an interior junction near the wall.
  const notchTop = plateTop(p)
  const cutouts = enabledCutouts(p).filter(({ shape }) => shape.zBottom < Math.max(z1, notchTop))
  const reachIn = cutoutInset(p) + Math.max(dividerFillet(p), railFillet(p)) + 1
  const cav = ctx.rect
  const outerSide = (axis: "x" | "y", at: number): WallSide | null =>
    axis === "x" ? (near(at, cav.x0) ? "left" : near(at, cav.x1) ? "right" : null) : near(at, cav.y0) ? "front" : near(at, cav.y1) ? "back" : null
  const cutoutOf = (side: WallSide | null, r: Rect) => {
    if (!side) return undefined
    const [a, b] = side === "front" || side === "back" ? [r.x0, r.x1] : [r.y0, r.y1]
    return cutouts.find((c) => c.side === side && c.shape.u0 < b + 1e-6 && a < c.shape.u1 + 1e-6)
  }
  const cutters = new Map<WallSide, Manifold>()
  const cutterOf = ({ side, shape }: (typeof cutouts)[number]) => {
    const existing = cutters.get(side)
    if (existing) return existing
    const size = { x: binOuterSize(p.cellsX), y: binOuterSize(p.cellsY) }
    const cutter = cutoutCutter(wasm, shape, side, size, reachIn, binEnvelope(p).z, res, s)
    cutters.set(side, cutter)
    return cutter
  }
  const junctionSide = (f: JunctionFillet) =>
    (f.walls[0] === null ? outerSide("x", f.x) : null) ?? (f.walls[1] === null ? outerSide("y", f.y) : null)
  const filletPrisms = <F>(fillets: readonly F[], sideOf: (f: F) => WallSide | null, foot: (f: F) => Rect, solid: (group: F[]) => Manifold | null): Manifold[] => {
    const groups = new Map<(typeof cutouts)[number] | undefined, F[]>()
    for (const f of fillets) {
      const cut = cutoutOf(sideOf(f), foot(f))
      groups.set(cut, [...(groups.get(cut) ?? []), f])
    }
    const out: Manifold[] = []
    for (const [cut, group] of groups) {
      const m = solid(group)
      if (m) out.push(cut ? s.own(m.subtract(cutterOf(cut))) : m)
    }
    return out
  }
  const layoutWalls = walls(withIds(p.layout), ctx)
  const fixed = layoutWalls.filter((w) => !removable.has(w.id))
  const junctionFilletsOf = binJunctions(p)
  const rectOf = (w: Wall): Rect => {
    const [c0, c1] = w.axis === "x" ? [ctx.rect.y0, ctx.rect.y1] : [ctx.rect.x0, ctx.rect.x1]
    const from = w.from - (near(w.from, c0) ? t : d / 2)
    const to = w.to + (near(w.to, c1) ? t : d / 2)
    return w.axis === "x" ? { x0: w.pos - d / 2, x1: w.pos + d / 2, y0: from, y1: to } : { x0: from, x1: to, y0: w.pos - d / 2, y1: w.pos + d / 2 }
  }
  const boxes = single
    ? []
    : fixed.map((w) => {
        const r = rectOf(w)
        const box = s.own(s.own(Manifold.cube([r.x1 - r.x0, r.y1 - r.y0, z1 - z0])).translate([r.x0, r.y0, z0]))
        // Its strip above the top must not reach anything else.
        const n = notchOf.get(w.id)
        if (!n) return box
        return s.own(box.subtract(wallNotchCutter(wasm, n.shape, { axis: w.axis, pos: w.pos, mid: (w.from + w.to) / 2 }, d, n.top, res, s)))
      })
  const removableTray = fillet > 0 && plan.plates.length > 0
  // Adjacent caps also meet at removable walls before their slot is cut.
  let tabSolid = tabSolids(wasm, tabs, p.tabAngle, removableTray ? (tab) => dividerCaps(tab, layoutWalls) : undefined)
  if (tabSolid) s.own(tabSolid)
  // A plate's keep-out may leave a sliver of a tab under the minimum wall: it goes too.
  const slivers = plan.plates.length ? tabSlivers(tabs, allKeepOut(plan)) : []
  if (tabSolid && slivers.length) tabSolid = s.own(tabSolid.subtract(s.own(Manifold.union(rectBoxes(wasm, slivers, z0, binEnvelope(p).z + 1, s)))))
  // A scoop nearly on the tray's own profile is built with its compartment's tray air: two such ramps unioned left
  // Float32 needles.
  const joined = fillet ? scoops.filter((sc) => trayScoopNear(sc.style, sc.radius, fillet)) : []
  const apart = scoops.filter((sc) => !joined.includes(sc))
  const scoopSolid = !apart.length ? null : single || removableTray ? scoopUnion(wasm, apart, layoutWalls, scoopFloor(p), z0, res, s) : s.own(scoopSolids(wasm, apart, scoopFloor(p), z0, res)!)
  const scoopOf = new Map(
    joined.map((sc): [string, TrayScoop] => {
      const profile = scoopProfile({ style: sc.style, radius: trayScoopRadius(sc.style, sc.radius, fillet) }, p.floorTop, res)
      return [sc.compartmentId, { side: sc.side, profile, wallExt: sc.wallExt, ext0: sc.ext0, ext1: sc.ext1 }]
    })
  )
  // A corner on a removable divider is sharp: the slot is cleared before adding the rails.
  const notchBelow = single ? z1 : p.floorTop + fillet
  const tray: TrayCompartment[] = fillet
    ? compartments(withIds(p.layout), ctx).map(({ id, rect }, i) => {
        const sides = [[1, 1], [-1, 1], [-1, -1], [1, -1]]
        const corners = sides.map(([sx, sy]) => {
          const x = sx > 0 ? rect.x0 : rect.x1
          const y = sy > 0 ? rect.y0 : rect.y1
          if (near(x, sx > 0 ? cav.x0 : cav.x1) && near(y, sy > 0 ? cav.y0 : cav.y1)) {
            return { radius: binInnerRadius(p), segments: Math.max(1, Math.ceil(90 / res.arcStepDeg)) }
          }
          const junction = junctionFilletsOf.find((f) => f.compartment === i + 1 && f.sx === sx && f.sy === sy)
          if (!junction?.radius) return { radius: 0, segments: 0 }
          const cut = cutoutOf(junctionSide(junction), junctionFootprint(junction))
          const notch = cut && cut.shape.zBottom < notchBelow ? cutterOf(cut) : undefined
          return {
            radius: junction.radius,
            segments: filletSegments(junction.radius, res),
            notch,
            vertical: removableTray && z1 > p.floorTop + fillet
              ? { behind: junction.behind, notch: cut && cut.shape.zBottom < z1 ? cutterOf(cut) : undefined }
              : undefined,
          }
        })
        return { rect, corners, scoop: scoopOf.get(id) }
      })
    : []
  let air: Manifold | null = null
  let filletSolid: Manifold | null = null
  let rampSolid: Manifold | null
  if (single) {
    const airTop = z1 + 1
    const trayRaw = trayCavity(wasm, tray, p.floorTop, fillet, airTop, z0, Math.min(d, t) / 2, res)!
    rampSolid = trayRaw.ramps ? s.own(trayRaw.ramps) : null
    const pieces = [s.own(trayRaw.air)]
    // Reaches 1 down into the compartments' air, so a divider's top is cut flat by this one face.
    const W = binOuterSize(p.cellsX) + 2
    const D = binOuterSize(p.cellsY) + 2
    const openTop = Math.max(...openSpaceStacks(p, res).flat().map((sec) => sec.z), binEnvelope(p).z) + 1
    pieces.push(s.own(s.own(Manifold.cube([W, D, openTop - z1])).translate([-W / 2, -D / 2, z1])))
    const placed = binPockets(p)
    const surface = pocketSurface(p)
    if (placed.length) pieces.push(s.own(pocketColumns(wasm, placed, surface, surface + fillet + 1, res)!))
    // Below the fillet's top through the wall only, so the floor fillets on both sides stay; above it AIR_REACH into
    // each side's air, overlapping it instead of meeting its faces.
    const top = p.floorTop + fillet
    for (const w of fixed) {
      const n = notchOf.get(w.id)
      if (!n) continue
      const r = rectOf(w)
      const g = AIR_REACH
      const wide = w.axis === "x" ? { ...r, x0: r.x0 - g, x1: r.x1 + g } : { ...r, y0: r.y0 - g, y1: r.y1 + g }
      const rooms = rectBoxes(wasm, [wide], top, airTop, s)
      if (n.shape.zBottom < top) rooms.push(...rectBoxes(wasm, [r], z0, airTop, s))
      const room = rooms.length > 1 ? s.own(Manifold.union(rooms)) : rooms[0]
      const cutter = wallNotchCutter(wasm, n.shape, { axis: w.axis, pos: w.pos, mid: (w.from + w.to) / 2 }, d, n.top, res, s)
      pieces.push(s.own(cutter.intersect(room)))
    }
    air = pieces.length > 1 ? s.own(Manifold.union(pieces)) : pieces[0]
  } else {
    const filletRaw = floorFillets(wasm, tray, p.floorTop, fillet, z0, Math.min(d, t) / 2, res, z1)
    filletSolid = filletRaw && s.own(filletRaw.fillets)
    rampSolid = filletRaw?.ramps ? s.own(filletRaw.ramps) : null
  }
  // Not merged with the walls in 2D: the 2D rounding moved the wall faces off the exact ones and lost the fast weld.
  const junctions = single || removableTray
    ? []
    : filletPrisms(
        junctionFilletsOf,
        junctionSide,
        (f) => junctionFootprint(f),
        (group) => junctionSolid(wasm, group, z0, z1, res, s)
      )
  const pieces = [...boxes, ...(tabSolid ? [tabSolid] : []), ...(scoopSolid ? [scoopSolid] : []), ...(rampSolid ? [rampSolid] : []), ...(filletSolid ? [filletSolid] : []), ...junctions]
  let all = pieces.length ? s.own(Manifold.union(pieces)) : null
  if (plan.plates.length) {
    // Clear the plate's full travel through the fixed additions, then add the rails and stops.
    if (all) all = s.own(all.subtract(s.own(Manifold.union(rectBoxes(wasm, slotKeepOut(plan), p.floorTop, binEnvelope(p).z + 1, s)))))
    // Lite floor: the plates and their channels stand on solid pads.
    const pads = isLite(p) ? rectBoxes(wasm, plan.pads, z0, p.floorTop, s) : []
    const binChannels = plan.channels.filter((ch) => ch.owner === null)
    const rails = railSolids(wasm, binChannels, d, p.plateWidthClearance, z0, plateTop(p), plateNub(p, res), s)
    rails.push(
      ...filletPrisms(
        plan.fillets.filter((f) => f.owner === null),
        (f) => (f.supportId === undefined ? outerSide(f.axis === "x" ? "y" : "x", f.along) : null),
        (f) => filletFootprint(f),
        (group) => railFilletSolid(wasm, group, z0, plateTop(p), res, s)
      )
    )
    // Stops under the lip keep the plates from sliding off their far channels.
    const stops = rectBoxes(wasm, plan.stops, z0, plateTop(p), s)
    all = s.own(Manifold.union([...(all ? [all] : []), ...rails, ...stops, ...pads]))
  }
  if (!all) return { additions: null, air }
  // Between the exterior and liteWall so additions never meet the lite pocket wall coplanarly.
  const inset = isLite(p) ? Math.min(t, p.liteWall) / 2 : t / 2
  const footprint = s.own(
    roundedPrism(
      wasm,
      binOuterSize(p.cellsX) - 2 * inset,
      binOuterSize(p.cellsY) - 2 * inset,
      Math.max(0, BIN_OUTER_RADIUS - inset),
      z0 - 1,
      Math.max(z1, dividerMaxTop(p)) + 1,
      res
    )
  )
  return { additions: s.own(all.intersect(footprint)), air }
}

/** Both caps use the shared wall centre: extruding by length lands an ulp off the neighbour's start and left a slit. */
function scoopUnion(wasm: ManifoldToplevel, scoops: readonly ScoopPlacement[], dividers: readonly Wall[], floorTop: number, z0: number, res: Resolution, s: Scope): Manifold {
  const parts = scoops.map((sc) => s.own(scoopPrism(wasm, sc, floorTop, z0, res, dividerCaps(sc, dividers))))
  return parts.length > 1 ? s.own(wasm.Manifold.union(parts)) : parts[0]
}

function dividerCaps(piece: Rect & { side: WallSide; ext0: number; ext1: number }, dividers: readonly Wall[]): [number, number] {
  const horizontal = piece.side === "front" || piece.side === "back"
  const axis = horizontal ? "x" : "y"
  const along = horizontal ? (piece.y0 + piece.y1) / 2 : (piece.x0 + piece.x1) / 2
  const shared = (at: number, ext: number) =>
    ext > 0 ? dividers.find((w) => w.axis === axis && along >= w.from && along <= w.to && Math.abs(at - w.pos) < 1e-6)?.pos ?? at : at
  return [shared((horizontal ? piece.x0 : piece.y0) - piece.ext0, piece.ext0), shared((horizontal ? piece.x1 : piece.y1) + piece.ext1, piece.ext1)]
}

/** Numeric handling: the compartments' faces lie an ulp off the layout's numbers, so meeting them on a face left a sheet. */
const AIR_REACH = 0.01

/**
 * Numeric: each prism passes its face by this much on both sides, so it meets air by volume and never ends on a
 * face. It is less than the smallest accepted border (DEFAULT_MIN_WALL), which keeps the prisms of different faces
 * apart: a hole stays `border` from every face that meets its own.
 */
const PATTERN_OVERRUN = 0.5

export interface PatternFacePlan {
  kind: "wall" | "divider" | "floor"
  /** The side, the divider's wall id, or the foot's index. */
  key: string
  face: PatternFace
  frame: FaceFrame
  spec: PatternSpec
  layout: PatternLayout
}

const rectPoly = (u0: number, v0: number, u1: number, v1: number): Vec2[] => [
  [u0, v0],
  [u1, v0],
  [u1, v1],
  [u0, v1],
]

const touches = (a: Rect, b: Rect) => a.x0 <= b.x1 + 1e-6 && b.x0 <= a.x1 + 1e-6 && a.y0 <= b.y1 + 1e-6 && b.y0 <= a.y1 + 1e-6

const grow = (r: Rect, d: number): Rect => ({ x0: r.x0 - d, y0: r.y0 - d, x1: r.x1 + d, y1: r.y1 + d })

function wallPatternSpec(w: WallPattern): PatternSpec {
  return { style: w.style, size: w.size, strength: w.strength, border: w.border, fill: "whole", rotation: 0 }
}

function floorPatternSpec(f: FloorPattern): PatternSpec {
  return { style: f.style, size: f.size, strength: f.strength, border: f.border, fill: f.fill, rotation: f.rotation }
}

function patternsLive(p: BinParams): { walls: boolean; floor: boolean } {
  if (p.solid || p.vaseMode) return { walls: false, floor: false }
  const w = p.wallPattern
  const f = p.floorPattern
  return {
    walls: !!w?.enabled && !patternValueErrors("paredes", w).length,
    floor: !!f?.enabled && !patternValueErrors("fundo", f).length,
  }
}

/** Where the inner wall face stops being plain: the lip's support chamfer, or a sliding lid's rails. */
function plainWallTop(p: BinParams): number {
  const H = bodyHeight(p)
  const edge = lipEdge(p)
  let top = p.wallThickness < edge ? H - (edge - p.wallThickness) : H
  const lid = slidingLidPlanOf(p)
  if (lid) top = Math.min(top, lid.railBottom, lid.zBottom)
  return top
}

/** Everything fixed to a wall or a divider, in plan. Fixed dividers by id so a divider can skip its own body. */
function patternAttachments(p: BinParams): { id?: string; rect: Rect }[] {
  const ctx = cavityContext(p)
  const t = ctx.thickness
  const plan = binRemovable(p)
  const removable = new Set(plan.plates.flatMap((pl) => pl.wallIds))
  const out: { id?: string; rect: Rect }[] = []
  for (const w of walls(withIds(p.layout), ctx)) {
    if (removable.has(w.id)) continue
    const rect = w.axis === "x" ? { x0: w.pos - t / 2, x1: w.pos + t / 2, y0: w.from, y1: w.to } : { x0: w.from, x1: w.to, y0: w.pos - t / 2, y1: w.pos + t / 2 }
    out.push({ id: w.id, rect })
  }
  for (const rect of [...allKeepOut(plan), ...plan.rails, ...plan.stops, ...plan.fillets.filter((f) => f.radius > 0).map(filletFootprint)]) out.push({ rect })
  for (const f of binJunctions(p)) out.push({ rect: junctionFootprint(f) })
  return out
}

interface FaceLine {
  /** Plan rect of the slab the holes go through. */
  slab: Rect
  alongX: boolean
  u0: number
  u1: number
}

function faceSegments(line: FaceLine, strips: readonly [number, number][]): [number, number][] {
  let free: [number, number][] = [[line.u0, line.u1]]
  for (const [a, b] of strips) {
    free = free.flatMap(([u0, u1]): [number, number][] => {
      if (b <= u0 || a >= u1) return [[u0, u1]]
      return [...(a > u0 ? [[u0, a] as [number, number]] : []), ...(b < u1 ? [[b, u1] as [number, number]] : [])]
    })
  }
  return free
}

/** The features every face reads, placed once per plan. */
interface PatternContext {
  attached: { id?: string; rect: Rect }[]
  tabs: TabPlacement[]
  scoops: ScoopPlacement[]
  scoopFloor: number
}

function patternContext(p: BinParams): PatternContext {
  return { attached: patternAttachments(p), tabs: binTabs(p).tabs, scoops: binScoops(p).scoops, scoopFloor: scoopFloor(p) }
}

function sideKeepOuts(ctx: PatternContext, line: FaceLine): KeepOut[] {
  const out: KeepOut[] = []
  const along = (r: Rect): [number, number] => (line.alongX ? [r.x0, r.x1] : [r.y0, r.y1])
  for (const tab of ctx.tabs) {
    const r = { x0: tab.x0, x1: tab.x1, y0: tab.y0, y1: tab.y1 }
    if (!touches(r, line.slab)) continue
    const [a, b] = along(r)
    out.push({ kind: "polygon", points: rectPoly(a, tab.zTop - tab.height, b, tab.zTop) })
  }
  const floor = ctx.scoopFloor
  for (const sc of ctx.scoops) {
    const r = scoopRect(sc)
    if (!touches(r, line.slab)) continue
    const [a, b] = along(r)
    out.push({ kind: "polygon", points: rectPoly(a, floor, b, floor + sc.radius) })
  }
  return out
}

function scoopRect(sc: ScoopPlacement): Rect {
  if (sc.side === "front") return { x0: sc.x0, x1: sc.x1, y0: sc.wallPos, y1: sc.wallPos + sc.radius }
  if (sc.side === "back") return { x0: sc.x0, x1: sc.x1, y0: sc.wallPos - sc.radius, y1: sc.wallPos }
  if (sc.side === "left") return { x0: sc.wallPos, x1: sc.wallPos + sc.radius, y0: sc.y0, y1: sc.y1 }
  return { x0: sc.wallPos - sc.radius, x1: sc.wallPos, y0: sc.y0, y1: sc.y1 }
}

/** The U cutout's trapezoid, top corners' tangents included. */
function notchPoly(shape: CutoutShape, mid: number, top: number): Vec2[] {
  return [
    [mid + shape.centre - shape.bottomWidth / 2, shape.zBottom],
    [mid + shape.centre + shape.bottomWidth / 2, shape.zBottom],
    [mid + shape.u1, top],
    [mid + shape.u0, top],
  ]
}

function wallFaces(p: BinParams, ctx: PatternContext, spec: PatternSpec): Omit<PatternFacePlan, "layout">[] {
  const w = p.wallPattern
  const W = binOuterSize(p.cellsX)
  const D = binOuterSize(p.cellsY)
  const t = p.wallThickness
  const v0 = p.floorTop + Math.max(0, p.floorFillet ?? 0)
  const v1 = plainWallTop(p)
  const attached = ctx.attached
  const out: Omit<PatternFacePlan, "layout">[] = []
  if (!(v1 > v0)) return out
  const lines: { side: WallSide; line: FaceLine; frame: Omit<FaceFrame, "n0" | "n1">; half: number }[] = [
    { side: "front", line: { slab: { x0: -W / 2, x1: W / 2, y0: -D / 2, y1: -D / 2 + t }, alongX: true, u0: -W / 2 + BIN_OUTER_RADIUS, u1: W / 2 - BIN_OUTER_RADIUS }, frame: { origin: [0, -D / 2 + t / 2, 0], u: [1, 0, 0], v: [0, 0, 1] }, half: t / 2 },
    { side: "back", line: { slab: { x0: -W / 2, x1: W / 2, y0: D / 2 - t, y1: D / 2 }, alongX: true, u0: -W / 2 + BIN_OUTER_RADIUS, u1: W / 2 - BIN_OUTER_RADIUS }, frame: { origin: [0, D / 2 - t / 2, 0], u: [1, 0, 0], v: [0, 0, 1] }, half: t / 2 },
    { side: "left", line: { slab: { x0: -W / 2, x1: -W / 2 + t, y0: -D / 2, y1: D / 2 }, alongX: false, u0: -D / 2 + BIN_OUTER_RADIUS, u1: D / 2 - BIN_OUTER_RADIUS }, frame: { origin: [-W / 2 + t / 2, 0, 0], u: [0, 1, 0], v: [0, 0, 1] }, half: t / 2 },
    { side: "right", line: { slab: { x0: W / 2 - t, x1: W / 2, y0: -D / 2, y1: D / 2 }, alongX: false, u0: -D / 2 + BIN_OUTER_RADIUS, u1: D / 2 - BIN_OUTER_RADIUS }, frame: { origin: [W / 2 - t / 2, 0, 0], u: [0, 1, 0], v: [0, 0, 1] }, half: t / 2 },
  ]
  const notches = new Map(enabledCutouts(p).map((c) => [c.side, c.shape]))
  const top = binEnvelope(p).z
  const tall = binTall(p)
  // A raised side is added after the cut: holes end below its support, so it never refills one.
  const raisedTop = tall.raised.length ? raisedBottom(tallContext(p), tall.options.top) : Infinity
  for (const { side, line, frame, half } of lines) {
    if (!w.sides?.[side]) continue
    const sideTop = tall.raised.some((r) => r.side === side) ? Math.min(v1, raisedTop) : v1
    if (!(sideTop > v0)) continue
    const strips = attached.filter((a) => touches(a.rect, line.slab)).map((a): [number, number] => (line.alongX ? [a.rect.x0, a.rect.x1] : [a.rect.y0, a.rect.y1]))
    const keepOut = sideKeepOuts(ctx, line)
    const notch = notches.get(side)
    if (notch) keepOut.push({ kind: "polygon", points: notchPoly(notch, 0, top) })
    for (const [a, b] of faceSegments(line, strips)) {
      out.push({
        kind: "wall",
        key: side,
        face: { outline: rectPoly(a, v0, b, sideTop), keepOut, vertical: true },
        frame: { ...frame, n0: -half - PATTERN_OVERRUN, n1: half + PATTERN_OVERRUN },
        spec,
      })
    }
  }
  if (!w.dividers) return out
  const cavity = cavityContext(p)
  const d = cavity.thickness
  const removable = new Set(binRemovable(p).plates.flatMap((pl) => pl.wallIds))
  const dTop = dividerTop(p)
  const dividerNotches = new Map(enabledDividerCutouts(p).filter((n) => !n.plate).map((n) => [n.wall.id, n]))
  for (const wall of walls(withIds(p.layout), cavity)) {
    // A tall wall's in-cup part is its plate's root, and the blade overlaps its top.
    if (removable.has(wall.id) || p.wallModes?.[wall.id] === "tall" || !(dTop > v0)) continue
    const alongX = wall.axis === "y"
    const slab = alongX ? { x0: wall.from, x1: wall.to, y0: wall.pos - d / 2, y1: wall.pos + d / 2 } : { x0: wall.pos - d / 2, x1: wall.pos + d / 2, y0: wall.from, y1: wall.to }
    const line: FaceLine = { slab, alongX, u0: wall.from, u1: wall.to }
    const strips = attached.filter((a) => a.id !== wall.id && touches(a.rect, slab)).map((a): [number, number] => (alongX ? [a.rect.x0, a.rect.x1] : [a.rect.y0, a.rect.y1]))
    const keepOut = sideKeepOuts(ctx, line)
    const notch = dividerNotches.get(wall.id)
    if (notch) keepOut.push({ kind: "polygon", points: notchPoly(notch.shape, (wall.from + wall.to) / 2, notch.top + 1) })
    const frame: Omit<FaceFrame, "n0" | "n1"> = alongX ? { origin: [0, wall.pos, 0], u: [1, 0, 0], v: [0, 0, 1] } : { origin: [wall.pos, 0, 0], u: [0, 1, 0], v: [0, 0, 1] }
    for (const [a, b] of faceSegments(line, strips)) {
      out.push({
        kind: "divider",
        key: wall.id,
        face: { outline: rectPoly(a, v0, b, dTop), keepOut, vertical: true },
        frame: { ...frame, n0: -d / 2 - PATTERN_OVERRUN, n1: d / 2 + PATTERN_OVERRUN },
        spec,
      })
    }
  }
  return out
}

function floorKeepOuts(p: BinParams, ctx: PatternContext, holeTop: number): KeepOut[] {
  const lite = isLite(p)
  const out: KeepOut[] = []
  const poly = (r: Rect) => out.push({ kind: "polygon", points: rectPoly(r.x0, r.y0, r.x1, r.y1) })
  for (const site of binHoleSites(p)) {
    for (const c of siteFootprint(p, site)) out.push({ kind: "capsule", a: c.a, b: c.b, r: c.r + (lite ? p.liteWall : 0) })
  }
  for (const [x, y] of thumbscrewSites(p)) out.push({ kind: "capsule", a: [x, y], b: [x, y], r: thumbscrewBossRadius(p) })
  const text = binBottomText(p)
  if (!text.pending && !text.errors.length && text.plan) {
    // Either way round the mirror: symmetric about the text centre.
    const b = planBox(text.plan)
    const cy = text.plan.centre[1]
    const hy = Math.max(Math.abs(b.y0 - cy), Math.abs(b.y1 - cy))
    poly(grow({ x0: b.x0, x1: b.x1, y0: cy - hy, y1: cy + hy }, lite ? p.liteWall : 0))
  }
  const tray = Math.max(0, p.floorFillet ?? 0)
  for (const a of ctx.attached) poly(a.id ? grow(a.rect, tray) : a.rect)
  for (const pad of binRemovable(p).pads) poly(pad)
  const tall = binTall(p)
  if (tall.raised.length && raisedBottom(tallContext(p), tall.options.top) < holeTop) {
    const W = binOuterSize(p.cellsX) / 2
    const D = binOuterSize(p.cellsY) / 2
    for (const r of tall.raised) {
      const q = r.inner
      if (r.side === "front") poly({ x0: r.u0, x1: r.u1, y0: -D, y1: -D + q })
      else if (r.side === "back") poly({ x0: r.u0, x1: r.u1, y0: D - q, y1: D })
      else if (r.side === "left") poly({ x0: -W, x1: -W + q, y0: r.u0, y1: r.u1 })
      else poly({ x0: W - q, x1: W, y0: r.u0, y1: r.u1 })
    }
  }
  for (const sc of ctx.scoops) poly(scoopRect(sc))
  for (const tab of ctx.tabs) if (tab.zTop - tab.height < holeTop) poly({ x0: tab.x0, x1: tab.x1, y0: tab.y0, y1: tab.y1 })
  for (const q of binPockets(p)) {
    for (const part of placedFootprint(q)) {
      const xs = part.core.map((c) => c[0])
      const ys = part.core.map((c) => c[1])
      poly(grow({ x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) }, part.r))
    }
  }
  return out
}

function keepOutRect(k: KeepOut): Rect {
  const pts = k.kind === "polygon" ? k.points : [k.a, k.b]
  const r = k.kind === "capsule" ? k.r : 0
  const xs = pts.map((q) => q[0])
  const ys = pts.map((q) => q[1])
  return grow({ x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) }, r)
}

function floorFaces(p: BinParams, ctx: PatternContext, spec: PatternSpec): Omit<PatternFacePlan, "layout">[] {
  const lite = isLite(p)
  const k = p.footDivision ?? 1
  const holeTop = (lite ? p.liteBottom : p.floorTop) + PATTERN_OVERRUN
  const rounded = (sec: Section) => roundedRectPoints(sec.width, sec.depth, sec.radius, PREVIEW_RESOLUTION)
  const bottom = footSections(k)[0]
  // A hole through a lite floor opens into the pocket, and the pocket can be wider than the foot's bottom it starts from.
  const corner = lite ? clipConvex(rounded(bottom), rounded(litePocketSections(p)[0])) : rounded(bottom)
  const c = cavityContext(p).rect
  const r = Math.max(0, p.floorFillet ?? 0)
  const cavity = rectPoly(c.x0 + r, c.y0 + r, c.x1 - r, c.y1 - r)
  const keepOut = floorKeepOuts(p, ctx, holeTop)
  const out: Omit<PatternFacePlan, "layout">[] = []
  footCentres(p).forEach(([x, y], i) => {
    const outline = clipConvex(
      corner.map(([u, v]): Vec2 => [u + x, v + y]),
      cavity
    )
    if (!outline.length) return
    const xs = outline.map((q) => q[0])
    const ys = outline.map((q) => q[1])
    const face = grow({ x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) }, spec.border)
    const near = keepOut.filter((ko) => touches(keepOutRect(ko), face))
    out.push({ kind: "floor", key: String(i), face: { outline, keepOut: near, vertical: false }, frame: { origin: [0, 0, 0], u: [1, 0, 0], v: [0, 1, 0], n0: -PATTERN_OVERRUN, n1: holeTop }, spec })
  })
  return out
}

const patternCache = new WeakMap<BinParams, PatternFacePlan[]>()

/** Memoized by params object; the bottom text keeps nothing while its font loads. */
export function binPatternPlan(p: BinParams): PatternFacePlan[] {
  const hit = patternCache.get(p)
  if (hit) return hit
  const live = patternsLive(p)
  const ctx = live.walls || live.floor ? patternContext(p) : null
  const faces = ctx ? [...(live.walls ? wallFaces(p, ctx, wallPatternSpec(p.wallPattern)) : []), ...(live.floor ? floorFaces(p, ctx, floorPatternSpec(p.floorPattern)) : [])] : []
  const out = faces.map((f) => ({ ...f, layout: patternLayout(f.spec, f.face, DEFAULT_MIN_WALL) }))
  if (!binTextPending(p)) patternCache.set(p, out)
  return out
}

export function binPatternCounts(p: BinParams): { walls: number; dividers: number; floor: number } {
  const n = { walls: 0, dividers: 0, floor: 0 }
  for (const f of binPatternPlan(p)) n[f.kind === "wall" ? "walls" : f.kind === "divider" ? "dividers" : "floor"] += f.layout.count
  return n
}

/** One section and prism per frame (a side's segments, all the feet); disjoint, so composed without a boolean. */
export function patternCutter(wasm: ManifoldToplevel, p: BinParams, s: Scope): Manifold | null {
  const groups = new Map<string, PatternFacePlan[]>()
  for (const f of binPatternPlan(p)) {
    if (!f.layout.holes.length) continue
    const key = JSON.stringify(f.frame)
    groups.set(key, [...(groups.get(key) ?? []), f])
  }
  const prisms = [...groups.values()]
    .map((fs) => patternPrism(patternSection(wasm, fs.map((f) => f.layout), s), fs[0].frame, s))
    .filter((m): m is Manifold => !!m)
  if (!prisms.length) return null
  return prisms.length > 1 ? s.own(wasm.Manifold.compose(prisms)) : prisms[0]
}

function patternErrors(p: BinParams): BinCheck[] {
  if (p.solid || p.vaseMode) return []
  const out: BinCheck[] = []
  const w = p.wallPattern
  const f = p.floorPattern
  if (w?.enabled) patternValueErrors("paredes", w).forEach((text, i) => out.push({ rule: "bin.pattern", instance: `walls:${i}`, fields: ["wallPattern"], text }))
  if (f?.enabled) patternValueErrors("fundo", f).forEach((text, i) => out.push({ rule: "bin.pattern", instance: `floor:${i}`, fields: ["floorPattern"], text }))
  if (out.length) return out
  const holes = binPatternPlan(p).reduce((n, face) => n + face.layout.holes.length, 0)
  if (holes > MAX_PATTERN_HOLES) {
    const fields = [...(w?.enabled ? (["wallPattern"] as const) : []), ...(f?.enabled ? (["floorPattern"] as const) : [])]
    out.push({
      rule: "bin.pattern",
      instance: "count",
      fields,
      text: `Muitos furos: ${formatCount(holes)} (o limite é ${formatCount(MAX_PATTERN_HOLES)}, para a prévia continuar rápida). Aumente o tamanho ou o espaçamento dos furos.`,
      measured: [{ key: "holes", value: holes }],
    })
  }
  return out
}

/** Only for a buildable bin: the plan reads every other feature. */
function patternNotes(p: BinParams): BinCheck[] {
  const w = p.wallPattern
  const f = p.floorPattern
  if (p.solid || p.vaseMode || !(w?.enabled || f?.enabled)) return []
  if (binChecks(p).some((c) => (c.severity ?? "error") === "error")) return []
  const out: BinCheck[] = []
  const n = binPatternCounts(p)
  const note = (instance: string, field: keyof BinParams, severity: "warning" | "info", text: string): void => {
    out.push({ rule: "bin.pattern", instance, fields: [field], severity, text })
  }
  if (w?.enabled) {
    if (!WALL_SIDES.some((side) => w.sides?.[side]) && !w.dividers) note("walls:none", "wallPattern", "warning", "Nenhuma parede escolhida para os furos.")
    else if (n.walls + n.dividers === 0) {
      const band = plainWallTop(p) - p.floorTop - Math.max(0, p.floorFillet ?? 0) - 2 * w.border
      const need = w.style === "hex" ? (2 * w.size) / Math.sqrt(3) : w.style === "square" ? w.size * Math.SQRT2 : w.size
      note("walls:empty", "wallPattern", "warning", `Nenhum furo cabe nas paredes: a faixa livre tem ${fmt(Math.max(0, band))} de altura e cada furo precisa de ${fmt(need)}. Diminua o furo ou a margem.`)
    }
    const removable = new Set(removableIds(p))
    if (w.dividers && !walls(withIds(p.layout), cavityContext(p)).some((x) => !removable.has(x.id))) {
      note("walls:noDividers", "wallPattern", "info", "Sem divisórias fixas, o padrão fica só nas paredes externas.")
    }
  }
  if (f?.enabled) {
    if (n.floor === 0) {
      note("floor:empty", "floorPattern", "warning", `Nenhum furo cabe no fundo: a face de baixo de cada pé tem ${fmt(footSections(p.footDivision ?? 1)[0].width)} e cada furo fica a ${fmt(f.border)} da borda e dos furos de fixação. Diminua o furo ou a margem.`)
    }
  }
  return out
}
