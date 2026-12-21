import { causalInput } from "./inputClock"
import { criticalJob, workerSpan, type JobTiming } from "./trace"

export type PreviewPath = "cache" | "worker"

export interface Trace {
  readonly id: number
  /** The request time when no input caused it. */
  readonly originAt: number
  readonly fromInput: boolean
  readonly path: PreviewPath
  /** When the worker jobs were handed to the client. */
  readonly requestedAt: number
  jobs: JobTiming[]
  /** A trace from before the page was hidden is never recorded. */
  readonly epoch: number
  /** A trace is recorded once. */
  recorded: boolean
}

export type StepKey = "prep" | "queue" | "engine" | "transfer" | "app" | "frame" | "webgl" | "present"

export interface StepTime {
  key: StepKey
  ms: number
}

export interface PreviewRecord {
  key: object
  traceId: number
  path: PreviewPath
  fromInput: boolean
  totalMs: number
  drawMs: number
  steps: StepTime[]
  /** 0: from cache. */
  workers: number
  workerSumMs: number
  skipped: number
  originAt: number
  presentedAt: number
}

export interface BurstSummary {
  frames: number
  durationMs: number
  worstGapMs: number
  skipped: number
}

export interface TimerSnapshot {
  last: PreviewRecord | null
  recent: { count: number; medianMs: number; p90Ms: number; maxMs: number } | null
  burst: BurstSummary | null
}

interface Frame {
  trace?: Trace
  assembleMs: number
  committedAt?: number
  frameAt?: number
  drawnAt?: number
}

/** A drag sends an edit every frame or two. */
const BURST_GAP_MS = 250
const RECENT = 16
const KEPT_FRAMES = 8

export interface TimerOptions {
  now?: () => number
  pageOrigin?: number
  /** ms. */
  inputWindowMs?: number
}

export class PreviewTimer {
  private readonly now: () => number
  private readonly pageOrigin: number
  private readonly inputWindowMs: number
  private nextId = 1
  private readonly frames = new Map<object, Frame>()
  private readonly listeners = new Set<() => void>()
  private readonly recent: PreviewRecord[] = []
  private lastRecord: PreviewRecord | null = null
  private burst: (BurstSummary & { lastOrigin: number; lastPresented: number }) | null = null
  private shownBurst: BurstSummary | null = null
  private snapshot: TimerSnapshot = { last: null, recent: null, burst: null }
  private epoch = 0
  private hidden = false

  constructor(options: TimerOptions = {}) {
    this.now = options.now ?? (() => performance.now())
    this.pageOrigin = options.pageOrigin ?? (typeof performance !== "undefined" ? performance.timeOrigin : 0)
    this.inputWindowMs = options.inputWindowMs ?? 200
  }

  begin(path: PreviewPath): Trace {
    const now = this.now()
    const input = causalInput(now, this.inputWindowMs)
    return {
      id: this.nextId++,
      originAt: input ?? now,
      fromInput: input !== null,
      path,
      requestedAt: now,
      jobs: [],
      epoch: this.hidden ? -1 : this.epoch,
      recorded: false,
    }
  }

  addJobs(trace: Trace, jobs: readonly JobTiming[]): void {
    trace.jobs.push(...jobs)
  }

  bind(frameKey: object, trace: Trace, assembleMs = 0): void {
    const f = this.frame(frameKey)
    f.trace = trace
    f.assembleMs = assembleMs
  }

  committed(frameKey: object): void {
    const f = this.frame(frameKey)
    // React's strict mode commits twice in development.
    if (f.committedAt === undefined) f.committedAt = this.now()
  }

  frameStart(frameKey: object): void {
    const f = this.frames.get(frameKey)
    if (f && f.frameAt === undefined) f.frameAt = this.now()
  }

  drawn(frameKey: object): void {
    const f = this.frames.get(frameKey)
    if (f && f.drawnAt === undefined) f.drawnAt = this.now()
  }

  /** The drawn frame had its chance to reach the screen. */
  presented(frameKey: object): void {
    const f = this.frames.get(frameKey)
    this.frames.delete(frameKey)
    if (!f?.trace || f.trace.recorded || f.trace.epoch !== this.epoch || f.committedAt === undefined || f.drawnAt === undefined) return
    this.record(frameKey, f.trace, f, this.now())
  }

  /** Frames pause while hidden, so nothing started before or during that time is recorded. */
  setHidden(hidden: boolean): void {
    if (hidden) {
      this.epoch++
      this.frames.clear()
      this.burst = null
    }
    this.hidden = hidden
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getSnapshot = (): TimerSnapshot => this.snapshot

  private frame(frameKey: object): Frame {
    let f = this.frames.get(frameKey)
    if (!f) {
      f = { assembleMs: 0 }
      this.frames.set(frameKey, f)
      while (this.frames.size > KEPT_FRAMES) this.frames.delete(this.frames.keys().next().value!)
    }
    return f
  }

  private record(key: object, trace: Trace, f: Frame, presentedAt: number): void {
    trace.recorded = true
    const committedAt = f.committedAt!
    const drawnAt = f.drawnAt!
    const frameAt = f.frameAt ?? drawnAt
    const ms = (a: number, b: number) => Math.max(0, b - a)
    const critical = criticalJob(trace.jobs)
    const origin = Math.min(committedAt, trace.originAt, critical ? trace.requestedAt : committedAt - f.assembleMs)
    const steps: StepTime[] = []
    let workerSumMs = 0
    if (critical) {
      const span = workerSpan(critical, this.pageOrigin)
      for (const j of trace.jobs) {
        const s = workerSpan(j, this.pageOrigin)
        workerSumMs += s.end - s.start
      }
      // Work that started before this edit (a job a newer edit waited on) counts from the edit, so the steps add up.
      let at = origin
      const next = (t: number) => (at = Math.min(committedAt, Math.max(at, t)))
      const requested = next(trace.requestedAt)
      const posted = next(critical.postedAt)
      const started = next(span.start)
      const ended = next(span.end)
      const received = next(critical.receivedAt)
      steps.push(
        { key: "prep", ms: requested - origin },
        { key: "queue", ms: posted - requested },
        { key: "transfer", ms: started - posted + (received - ended) },
        { key: "engine", ms: ended - started },
        { key: "app", ms: ms(received, committedAt) }
      )
    } else {
      steps.push({ key: "prep", ms: ms(origin, committedAt - f.assembleMs) }, { key: "app", ms: Math.min(f.assembleMs, committedAt - origin) })
    }
    steps.push({ key: "frame", ms: ms(committedAt, frameAt) }, { key: "webgl", ms: ms(frameAt, drawnAt) }, { key: "present", ms: ms(drawnAt, presentedAt) })

    const prev = this.lastRecord
    const record: PreviewRecord = {
      key,
      traceId: trace.id,
      path: trace.jobs.length ? "worker" : trace.path,
      fromInput: trace.fromInput,
      totalMs: presentedAt - origin,
      drawMs: drawnAt - origin,
      steps,
      workers: trace.jobs.length,
      workerSumMs,
      skipped: prev ? Math.max(0, trace.id - prev.traceId - 1) : 0,
      originAt: origin,
      presentedAt,
    }
    this.lastRecord = record
    if (record.fromInput) {
      this.recent.push(record)
      if (this.recent.length > RECENT) this.recent.shift()
      this.trackBurst(record)
    }
    this.publish()
  }

  private trackBurst(r: PreviewRecord): void {
    const b = this.burst
    // A slow part's drag stays one run.
    if (b && r.originAt - Math.max(b.lastOrigin, b.lastPresented) <= BURST_GAP_MS) {
      b.frames++
      b.worstGapMs = Math.max(b.worstGapMs, r.presentedAt - b.lastPresented)
      b.skipped += r.skipped
      b.durationMs = r.presentedAt - (b.lastPresented - b.durationMs)
      b.lastOrigin = r.originAt
      b.lastPresented = r.presentedAt
    } else {
      this.burst = { frames: 1, durationMs: r.presentedAt - r.originAt, worstGapMs: 0, skipped: 0, lastOrigin: r.originAt, lastPresented: r.presentedAt }
    }
    const cur = this.burst!
    if (cur.frames >= 3) this.shownBurst = { frames: cur.frames, durationMs: cur.durationMs, worstGapMs: cur.worstGapMs, skipped: cur.skipped }
  }

  private publish(): void {
    const totals = this.recent.map((r) => r.totalMs).sort((a, b) => a - b)
    const at = (q: number) => totals[Math.min(totals.length - 1, Math.floor(q * totals.length))]
    this.snapshot = {
      last: this.lastRecord,
      recent: totals.length ? { count: totals.length, medianMs: at(0.5), p90Ms: at(0.9), maxMs: totals[totals.length - 1] } : null,
      burst: this.shownBurst,
    }
    for (const l of this.listeners) l()
  }
}
