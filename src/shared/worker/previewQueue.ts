// Let the running build finish. Only the newest waiting edit needs the worker.
export class PreviewQueue {
  private busy = false
  private waiting?: { start: () => void; skip: () => void }

  run<T>(build: () => Promise<T>): Promise<T | null> {
    if (!this.busy) return this.start(build)
    this.clear()
    return new Promise((resolve) => {
      this.waiting = {
        start: () => resolve(this.start(build)),
        skip: () => resolve(null),
      }
    })
  }

  clear() {
    this.waiting?.skip()
    this.waiting = undefined
  }

  private async start<T>(build: () => Promise<T>) {
    this.busy = true
    try {
      return await build()
    } finally {
      this.busy = false
      const next = this.waiting
      this.waiting = undefined
      next?.start()
    }
  }
}
