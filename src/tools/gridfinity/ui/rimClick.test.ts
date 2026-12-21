// drei's OrbitControls (three-stdlib) bind to the same element as R3F and register after it: a primary press runs
// R3F's pointerdown first, then OrbitControls' (which emits `start` even when the pointer never moves).
import { createRequire } from "node:module"
import { dirname, join } from "node:path"
import { pathToFileURL } from "node:url"
import * as THREE from "three"
import { describe, expect, it } from "vitest"

import { ClickGestureTracker, acceptClick, trackPointerTravel } from "@/shared/ui/clickGesture"
import { INITIAL_CUTOUT_GESTURE, acceptRimClick, bindRimClickTracking, stepCutoutGesture, type CutoutGestureState } from "./CutoutOverlay"

const require = createRequire(import.meta.url)
const drei = createRequire(require.resolve("@react-three/drei"))
const stdlibDir = dirname(drei.resolve("three-stdlib"))

type OrbitLike = THREE.EventDispatcher & {
  enabled: boolean
  connect: (el: unknown) => void
  dispose: () => void
  addEventListener: (type: string, fn: () => void) => void
  removeEventListener: (type: string, fn: () => void) => void
}

async function loadOrbitControls(): Promise<new (camera: THREE.Camera) => OrbitLike> {
  const mod = await import(/* @vite-ignore */ pathToFileURL(join(stdlibDir, "controls/OrbitControls.js")).href)
  return mod.OrbitControls
}

class FakeElement extends EventTarget {
  style: Record<string, string> = {}
  clientWidth = 800
  clientHeight = 600
  readonly ownerDocument: EventTarget
  constructor(ownerDocument: EventTarget) {
    super()
    this.ownerDocument = ownerDocument
  }
  setPointerCapture() {}
  releasePointerCapture() {}
  hasPointerCapture() {
    return false
  }
  getRootNode() {
    return this.ownerDocument
  }
}

function pointer(type: string, x: number, y: number, pointerId = 1): Event {
  return Object.assign(new Event(type, { bubbles: true }), { pointerId, pointerType: "mouse", button: 0, clientX: x, clientY: y, ctrlKey: false, metaKey: false, shiftKey: false })
}

type Step = ["down" | "move" | "up" | "cancel", number, number, number?]

async function scene(overlay: "rim" | "plane", controlsEnabled: boolean) {
  const OrbitControls = await loadOrbitControls()
  const doc = new EventTarget()
  const el = new FakeElement(doc)
  const camera = new THREE.PerspectiveCamera(45, 800 / 600, 0.1, 1000)
  camera.position.set(0, -80, 60)
  const tracker = new ClickGestureTracker()
  let gesture: CutoutGestureState = INITIAL_CUTOUT_GESTURE
  let starts = 0
  let changes = 0
  el.addEventListener("pointerdown", (e) => {
    const p = e as PointerEvent
    if (p.button === 0 && gesture.owner !== "handle") tracker.down(p.pointerId, p.clientX, p.clientY)
  })
  const controls = new OrbitControls(camera)
  controls.connect(el)
  controls.enabled = controlsEnabled
  controls.addEventListener("start", () => starts++)
  controls.addEventListener("change", () => changes++)
  const detach =
    overlay === "rim"
      ? bindRimClickTracking(doc, controls, tracker, (e) => {
          gesture = stepCutoutGesture(gesture, e)
        })
      : trackPointerTravel(doc, tracker)
  const run = (steps: readonly Step[], dispatchClick = true) => {
    starts = 0
    changes = 0
    // R3F measures the click's delta from the last press, whichever pointer.
    let press: [number, number] = [0, 0]
    let last: [number, number] = [0, 0]
    for (const [type, x, y, id = 1] of steps) {
      if (type === "down") el.dispatchEvent(pointer("pointerdown", x, y, id))
      else doc.dispatchEvent(pointer(type === "move" ? "pointermove" : type === "up" ? "pointerup" : "pointercancel", x, y, id))
      if (type === "down") press = [x, y]
      if (type === "up") last = [x, y]
    }
    const delta = Math.hypot(last[0] - press[0], last[1] - press[1])
    const click = { delta, nativeEvent: { button: 0, clientX: last[0], clientY: last[1] } }
    const accepted = dispatchClick && (overlay === "rim" ? acceptRimClick(tracker, gesture, click) : acceptClick(tracker, click))
    return { accepted, starts, orbited: changes > 0, owner: gesture.owner }
  }
  return { run, cleanup: () => (detach(), controls.dispose()) }
}

const GESTURES: { name: string; steps: Step[]; click: boolean; controls?: boolean; orbits?: boolean }[] = [
  { name: "stationary click (OrbitControls still emits start)", steps: [["down", 400, 300], ["up", 400, 300]], click: true },
  { name: "jitter within 5 px", steps: [["down", 400, 300], ["move", 403, 301], ["move", 401, 300], ["up", 401, 300]], click: true },
  { name: "orbit that returns to its start pixel", steps: [["down", 400, 300], ["move", 460, 300], ["move", 400, 300], ["up", 400, 300]], click: false, orbits: true },
  { name: "camera motion (an orbit drag)", steps: [["down", 400, 300], ["move", 440, 300], ["move", 480, 320], ["up", 480, 320]], click: false, orbits: true },
  { name: "pointercancel", steps: [["down", 400, 300], ["cancel", 400, 300], ["up", 400, 300]], click: false },
  { name: "an unrelated pointer moving far", steps: [["down", 400, 300], ["move", 700, 500, 2], ["move", 100, 50, 2], ["up", 400, 300]], click: true },
  { name: "a second pointer pressed (pinch; the click comes from the second)", steps: [["down", 400, 300], ["down", 600, 300, 2], ["up", 400, 300], ["up", 600, 300, 2]], click: false },
  { name: "stationary click, controls disabled", steps: [["down", 400, 300], ["up", 400, 300]], click: true, controls: false },
  { name: "return-to-origin drag, controls disabled", steps: [["down", 400, 300], ["move", 460, 300], ["move", 400, 300], ["up", 400, 300]], click: false, controls: false },
]

describe.each(["rim", "plane"] as const)("%s overlay clicks: gesture truth table", (overlay) => {
  it("accepts a new touch after the previous pointer ended without a click", async () => {
    const s = await scene(overlay, true)
    try {
      s.run([["down", 400, 300], ["move", 480, 320], ["up", 480, 320]], false)
      expect(s.run([["down", 400, 300, 2], ["up", 400, 300, 2]]).accepted).toBe(true)
    } finally {
      s.cleanup()
    }
  })

  it.each(GESTURES)("$name → click $click", async ({ steps, click, controls = true, orbits }) => {
    const s = await scene(overlay, controls)
    const r = s.run(steps)
    expect(r.accepted).toBe(click)
    expect(r.starts > 0).toBe(controls)
    if (orbits) expect(r.orbited).toBe(controls)
    expect(r.owner).toBe("none")
    expect(s.run([["down", 400, 300], ["up", 400, 300]]).accepted).toBe(true)
    s.cleanup()
  })
})
