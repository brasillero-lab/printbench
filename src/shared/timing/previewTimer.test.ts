import { afterEach, describe, expect, it } from "vitest"

import { causalInput, recordInput, resetInputClock } from "./inputClock"
import { PreviewTimer } from "./previewTimer"
import { criticalJob, workerSpan } from "./trace"

function clocked() {
  let t = 0
  const timer = new PreviewTimer({ now: () => t, pageOrigin: 1000 })
  return { timer, at: (v: number) => (t = v) }
}

const input = (t: number) => recordInput({ type: "input", timeStamp: t }, t)

function show(timer: PreviewTimer, at: (v: number) => void, key: object, [committed, frame, drawn, presented]: number[]) {
  at(committed)
  timer.committed(key)
  at(frame)
  timer.frameStart(key)
  at(drawn)
  timer.drawn(key)
  at(presented)
  timer.presented(key)
}

afterEach(() => resetInputClock())

describe("worker clocks on the page clock", () => {
  it("moves a worker's times by the difference of the origins and keeps them inside the job's span", () => {
    // Worker clock 3 ms after the page's: its 10 → 14 is the page's 13 → 17.
    expect(workerSpan({ postedAt: 12, receivedAt: 20, worker: { origin: 1003, start: 10, end: 14 } }, 1000)).toEqual({ start: 13, end: 17 })
    // Clamped to posted → received.
    expect(workerSpan({ postedAt: 12, receivedAt: 20, worker: { origin: 990, start: 10, end: 40 } }, 1000)).toEqual({ start: 12, end: 20 })
    expect(workerSpan({ postedAt: 12, receivedAt: 20 }, 1000)).toEqual({ start: 12, end: 20 })
    expect(criticalJob([{ postedAt: 0, receivedAt: 9 }, { postedAt: 0, receivedAt: 15 }, { postedAt: 1, receivedAt: 12 }])?.receivedAt).toBe(15)
  })
})

describe("the user's input clock", () => {
  it("takes the input that caused a change, never a hover or an old one", () => {
    recordInput({ type: "pointermove", timeStamp: 5, buttons: 0 }, 5)
    expect(causalInput(6)).toBeNull()
    recordInput({ type: "pointermove", timeStamp: 8, buttons: 1 }, 8)
    expect(causalInput(20)).toBe(8)
    expect(causalInput(150)).toBe(8) // a heavy render 142 ms later: still this change's cause
    expect(causalInput(209)).toBeNull() // 201 ms later: not this change's cause
    recordInput({ type: "keydown", timeStamp: 1e12 }, 100)
    expect(causalInput(110)).toBe(100)
    // A busy page handles an input late: it still caused the change, and its wait counts.
    recordInput({ type: "pointermove", timeStamp: 120, buttons: 1 }, 300)
    expect(causalInput(310)).toBe(120)
  })
})

describe("the edit-to-screen timer", () => {
  it("cached preview: the steps of one edit add up to its time on screen", () => {
    const { timer, at } = clocked()
    input(100)
    at(103)
    const trace = timer.begin("cache")
    const key = {}
    timer.bind(key, trace, 2) // laid out in 2 ms, in the commit at 104
    show(timer, at, key, [104, 110, 112, 125])
    const last = timer.getSnapshot().last!
    expect(last.totalMs).toBe(25)
    expect(last.drawMs).toBe(12)
    expect(last.steps).toEqual([
      { key: "prep", ms: 2 }, // input 100 → layout start 102
      { key: "app", ms: 2 },
      { key: "frame", ms: 6 },
      { key: "webgl", ms: 2 },
      { key: "present", ms: 13 },
    ])
    expect(last.steps.reduce((n, s) => n + s.ms, 0)).toBe(last.totalMs)
  })

  it("worker preview: queue, transfer, engine and the slowest of parallel jobs", () => {
    const { timer, at } = clocked()
    input(100)
    at(104)
    const trace = timer.begin("worker")
    // The second waited 6 ms in its worker's queue and came back last.
    timer.addJobs(trace, [
      { postedAt: 105, receivedAt: 120, worker: { origin: 1000, start: 106, end: 119 } },
      { postedAt: 110, receivedAt: 140, worker: { origin: 1000, start: 111, end: 138 } },
    ])
    const key = {}
    timer.bind(key, trace)
    show(timer, at, key, [143, 150, 151, 167])
    const last = timer.getSnapshot().last!
    expect(last.path).toBe("worker")
    expect(last.workers).toBe(2)
    expect(last.workerSumMs).toBe(13 + 27)
    expect(last.steps).toEqual([
      { key: "prep", ms: 4 },
      { key: "queue", ms: 6 },
      { key: "transfer", ms: 1 + 2 },
      { key: "engine", ms: 27 },
      { key: "app", ms: 3 },
      { key: "frame", ms: 7 },
      { key: "webgl", ms: 1 },
      { key: "present", ms: 16 },
    ])
    expect(last.totalMs).toBe(67)
    expect(last.steps.reduce((n, s) => n + s.ms, 0)).toBe(67)
  })

  it("a newer edit that waited on an earlier edit's job: timed from the newer edit, the steps still adding up", () => {
    const { timer, at } = clocked()
    // Posted at 101 for an earlier edit; edited again at 300; reply at 400.
    input(300)
    at(301)
    const trace = timer.begin("cache")
    timer.addJobs(trace, [{ postedAt: 101, receivedAt: 400, worker: { origin: 1000, start: 102, end: 398 } }])
    const key = {}
    timer.bind(key, trace)
    show(timer, at, key, [402, 405, 406, 420])
    const last = timer.getSnapshot().last!
    expect(last.totalMs).toBe(120)
    expect(last.steps.find((x) => x.key === "engine")!.ms).toBe(97) // 301 (the edit's request) → 398: only what it waited for
    expect(last.steps.reduce((n, x) => n + x.ms, 0)).toBe(120)
  })

  it("a cached preview no input caused starts where its layout started", () => {
    const { timer, at } = clocked()
    at(200) // no input; the layout took 6 ms before this commit
    const trace = timer.begin("cache")
    const key = {}
    timer.bind(key, trace, 6)
    show(timer, at, key, [203, 205, 206, 220])
    const last = timer.getSnapshot().last!
    expect(last.totalMs).toBe(23) // from 197, the layout's start
    expect(last.steps.reduce((n, x) => n + x.ms, 0)).toBe(23)
  })

  it("binds in either order, skips what never reached the screen, and sums up a drag", () => {
    const { timer, at } = clocked()
    const frames: Array<[number, number]> = []
    for (let i = 0; i < 5; i++) {
      const t0 = 100 + 30 * i
      input(t0)
      at(t0 + 1)
      const trace = timer.begin("worker")
      if (i % 2 === 1) continue
      const key = {}
      at(t0 + 20)
      timer.committed(key)
      timer.bind(key, trace)
      at(t0 + 25)
      timer.frameStart(key)
      timer.drawn(key)
      at(t0 + 40)
      timer.presented(key)
      frames.push([t0, t0 + 40])
    }
    const snap = timer.getSnapshot()
    expect(snap.last!.skipped).toBe(1)
    expect(snap.last!.totalMs).toBe(40)
    expect(snap.burst).toEqual({ frames: 3, durationMs: 260 - 100, worstGapMs: 60, skipped: 2 })
    expect(snap.recent).toEqual({ count: 3, medianMs: 40, p90Ms: 40, maxMs: 40 })
  })

  it("times nothing across a hidden page, and labels a preview no input caused", () => {
    const { timer, at } = clocked()
    input(100)
    at(101)
    const hidden = timer.begin("cache")
    const key = {}
    timer.bind(key, hidden)
    at(102)
    timer.committed(key)
    timer.setHidden(true) // the tab was hidden: frames paused
    at(5000)
    timer.setHidden(false)
    // A reply that started before the hide lands after it: not recorded.
    const late = {}
    timer.bind(late, hidden)
    show(timer, at, late, [5001, 5002, 5003, 5010])
    timer.drawn(key)
    timer.presented(key)
    expect(timer.getSnapshot().last).toBeNull()

    at(9000) // a reply, a load: no input in the last 200 ms
    const trace = timer.begin("worker")
    expect(trace.fromInput).toBe(false)
    const other = {}
    timer.bind(other, trace)
    show(timer, at, other, [9010, 9012, 9013, 9030])
    expect(timer.getSnapshot().last).toMatchObject({ fromInput: false, totalMs: 30 })
    expect(timer.getSnapshot().recent).toBeNull()
  })
})
