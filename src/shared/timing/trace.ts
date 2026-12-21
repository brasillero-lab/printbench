// Worker times are moved onto the page clock and kept inside the span the page saw, so a skewed clock never makes a step negative.

export interface WorkerClock {
  /** ms since the epoch. */
  origin: number
  start: number
  end: number
}

export interface JobTiming {
  postedAt: number
  receivedAt: number
  worker?: WorkerClock
}

export function workerClock(now: () => number = () => performance.now(), origin: number = performance.timeOrigin): () => WorkerClock {
  const start = now()
  return () => ({ origin, start, end: now() })
}

/** The whole span when the worker sent no timing. */
export function workerSpan(job: JobTiming, pageOrigin: number): { start: number; end: number } {
  if (!job.worker) return { start: job.postedAt, end: job.receivedAt }
  const shift = job.worker.origin - pageOrigin
  const clamp = (t: number) => Math.min(job.receivedAt, Math.max(job.postedAt, t))
  const start = clamp(job.worker.start + shift)
  return { start, end: Math.max(start, clamp(job.worker.end + shift)) }
}

/** The preview waited for it, so its steps add up to the wall time. */
export function criticalJob(jobs: readonly JobTiming[]): JobTiming | undefined {
  let last: JobTiming | undefined
  for (const j of jobs) if (!last || j.receivedAt > last.receivedAt) last = j
  return last
}
