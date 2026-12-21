import { createContext, useContext } from "react"
import * as THREE from "three"

import type { Bounds3 } from "./DimensionOverlay"

// Display coordinates throughout: geometry mm, Z-up, exploded offsets included. View-only: nothing reaches the parameters, history or worker.

export type SectionAxis = "x" | "y" | "z"
export const SECTION_AXES: readonly SectionAxis[] = ["x", "y", "z"]
const AXIS_INDEX: Record<SectionAxis, 0 | 1 | 2> = { x: 0, y: 1, z: 2 }

export type Vec3 = [number, number, number]

export interface SectionSettings {
  axis: SectionAxis
  /** mm, display coordinates. */
  position: number
  /** false keeps the side at or below `position`; true keeps the side at or above. */
  flip: boolean
}

export interface SectionState {
  enabled: boolean
  settings: SectionSettings | null
}

export const SECTION_OFF: SectionState = { enabled: false, settings: null }

export interface SectionPlane {
  axis: SectionAxis
  position: number
  flip: boolean
  min: number
  max: number
}

// Numeric handling: the drawn plane sits this far inside the kept side so a face exactly at `position` is cut
// for every fragment instead of flickering with float noise, and the cap never shares a depth with a kept face.
export const SECTION_EPS = 0.002

/** Z-up geometry → Y-up three.js world. */
export const GEOMETRY_ROTATION: Vec3 = [-Math.PI / 2, 0, 0]
const GEOMETRY_TO_WORLD = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...GEOMETRY_ROTATION))
const WORLD_TO_GEOMETRY = GEOMETRY_TO_WORLD.clone().invert()

const round2 = (v: number) => Math.round(v * 100) / 100

// Numeric handling: bounds come from Float32 meshes or irrational heights, so a position rounded to 0,01 mm
// could never reach them; within half a step of an end it snaps to the end exactly.
export const SECTION_END_SNAP = 0.005
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

// Shared by the reducer and the slider's endpoint, so a slider stop is the end exactly when the reducer stores it.
export function sectionPosition(requested: number, lo: number, hi: number): number {
  const v = clamp(requested, lo, hi)
  return v - lo < SECTION_END_SNAP ? lo : hi - v < SECTION_END_SNAP ? hi : round2(v)
}

export function axisIndex(axis: SectionAxis): 0 | 1 | 2 {
  return AXIS_INDEX[axis]
}

export function resolveSection(state: SectionState, bounds: Bounds3 | null): SectionPlane | null {
  if (!state.enabled || !state.settings || !bounds) return null
  const { axis, position, flip } = state.settings
  const i = AXIS_INDEX[axis]
  const min = bounds.min[i]
  const max = bounds.max[i]
  if (!Number.isFinite(min) || !Number.isFinite(max) || !Number.isFinite(position)) return null
  return { axis, position: clamp(position, min, max), flip, min, max }
}

export function sectionKey(plane: SectionPlane | null): string {
  return plane ? `${plane.axis}:${plane.position}:${plane.flip ? 1 : 0}` : ""
}

// Just past the bounds when the position is at their kept end: the whole part kept, no cap on its outer faces.
export function cutCoordinate(plane: SectionPlane): number {
  if (plane.flip) return plane.position <= plane.min ? plane.min - SECTION_EPS : plane.position + SECTION_EPS
  return plane.position >= plane.max ? plane.max + SECTION_EPS : plane.position - SECTION_EPS
}

// Same test as the clipping. Every overlay asks it before a hit may hover, claim the orbit or edit.
export function retains(plane: SectionPlane | null, p: readonly number[]): boolean {
  if (!plane) return true
  const v = p[AXIS_INDEX[plane.axis]]
  if (!Number.isFinite(v)) return false
  return plane.flip ? v >= cutCoordinate(plane) : v <= cutCoordinate(plane)
}

// The cut is a plane, so a segment or box is visible when one corner is kept.
export function retainsAny(plane: SectionPlane | null, points: readonly (readonly number[])[]): boolean {
  return !plane || points.some((p) => retains(plane, p))
}

/** distanceToPoint ≥ 0 exactly where `retains` holds. */
export function displayPlane(plane: SectionPlane, target = new THREE.Plane()): THREE.Plane {
  const i = AXIS_INDEX[plane.axis]
  const normal = new THREE.Vector3()
  // Keep v ≤ c: −v + c ≥ 0. Keep v ≥ c: v − c ≥ 0.
  normal.setComponent(i, plane.flip ? 1 : -1)
  return target.set(normal, plane.flip ? -cutCoordinate(plane) : cutCoordinate(plane))
}

// Material clipping planes are world-space.
export function worldPlane(plane: SectionPlane, matrix: THREE.Matrix4 = GEOMETRY_TO_WORLD, target = new THREE.Plane()): THREE.Plane {
  return displayPlane(plane, target).applyMatrix4(matrix)
}

const tmpPoint = new THREE.Vector3()

export function worldToDisplay(p: { x: number; y: number; z: number }): Vec3 {
  const v = tmpPoint.set(p.x, p.y, p.z).applyMatrix4(WORLD_TO_GEOMETRY)
  return [v.x, v.y, v.z]
}

// three's raycaster ignores material clipping, so a hit on the removed part would still hover, block what
// is behind (R3F remembers who stopped a pointer-over) or start an edit.
export function keptRaycast(section: SectionPlane | null): THREE.Mesh["raycast"] {
  if (!section) return THREE.Mesh.prototype.raycast
  return function (this: THREE.Mesh, raycaster, intersects) {
    const start = intersects.length
    THREE.Mesh.prototype.raycast.call(this, raycaster, intersects)
    let kept = start
    for (let i = start; i < intersects.length; i++) if (retains(section, worldToDisplay(intersects[i].point))) intersects[kept++] = intersects[i]
    intersects.length = kept
  }
}

// Keeps the half away from the camera so the section faces the viewer; null camera keeps the lower half.
export function defaultSection(bounds: Bounds3, camera: readonly number[] | null, axis: SectionAxis = "x"): SectionSettings {
  const i = AXIS_INDEX[axis]
  const mid = (bounds.min[i] + bounds.max[i]) / 2
  const flip = camera ? camera[i] < mid : false
  return { axis, position: round2(mid), flip }
}

export type SectionAction =
  | { type: "toggle"; bounds: Bounds3 | null; camera: readonly number[] | null }
  | { type: "axis"; axis: SectionAxis; bounds: Bounds3 | null; camera: readonly number[] | null }
  | { type: "flip" }
  | { type: "position"; position: number; bounds: Bounds3 | null }
  | { type: "reset" }

// Turning it off keeps the settings, so the next activation brings the same plane back.
export function sectionReducer(state: SectionState, action: SectionAction): SectionState {
  switch (action.type) {
    case "toggle": {
      if (state.enabled) return { ...state, enabled: false }
      if (!action.bounds) return state
      return { enabled: true, settings: state.settings ?? defaultSection(action.bounds, action.camera) }
    }
    case "axis": {
      if (!state.settings || !action.bounds || state.settings.axis === action.axis) return state
      return { ...state, settings: defaultSection(action.bounds, action.camera, action.axis) }
    }
    case "flip":
      return state.settings ? { ...state, settings: { ...state.settings, flip: !state.settings.flip } } : state
    case "position": {
      if (!state.settings || !action.bounds || !Number.isFinite(action.position)) return state
      const i = AXIS_INDEX[state.settings.axis]
      const position = sectionPosition(action.position, action.bounds.min[i], action.bounds.max[i])
      return position === state.settings.position ? state : { ...state, settings: { ...state.settings, position } }
    }
    case "reset":
      return state.enabled || state.settings ? SECTION_OFF : state
  }
}

export function objectBounds(positions: ArrayLike<number>, offset: readonly number[] = [0, 0, 0]): Bounds3 | null {
  if (positions.length < 3) return null
  const min: Vec3 = [Infinity, Infinity, Infinity]
  const max: Vec3 = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < positions.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const v = positions[i + k] + (offset[k] ?? 0)
      if (v < min[k]) min[k] = v
      if (v > max[k]) max[k] = v
    }
  }
  return { min, max }
}

export function sectionCrosses(plane: SectionPlane, bounds: Bounds3): boolean {
  const i = AXIS_INDEX[plane.axis]
  const c = cutCoordinate(plane)
  return bounds.min[i] < c && c < bounds.max[i]
}

/** mm; room for float noise. */
export const CAP_MARGIN = 1

export interface CapLayout {
  position: Vec3
  quaternion: [number, number, number, number]
  size: [number, number]
}

// Faces the removed side; from the kept side it is back-facing and culled.
export function capLayout(plane: SectionPlane, bounds: Bounds3): CapLayout {
  const i = AXIS_INDEX[plane.axis]
  const position: Vec3 = [0, 0, 0]
  for (let k = 0; k < 3; k++) position[k] = (bounds.min[k] + bounds.max[k]) / 2
  position[i] = cutCoordinate(plane)
  const outward = new THREE.Vector3()
  outward.setComponent(i, plane.flip ? -1 : 1)
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), outward)
  const extent = (local: THREE.Vector3) => {
    const d = local.applyQuaternion(q)
    let e = 0
    for (let k = 0; k < 3; k++) e += Math.abs(d.getComponent(k)) * (bounds.max[k] - bounds.min[k])
    return e + 2 * CAP_MARGIN
  }
  return { position, quaternion: [q.x, q.y, q.z, q.w], size: [extent(new THREE.Vector3(1, 0, 0)), extent(new THREE.Vector3(0, 1, 0))] }
}

export const SectionContext = createContext<SectionPlane | null>(null)

export function useSection(): SectionPlane | null {
  return useContext(SectionContext)
}
