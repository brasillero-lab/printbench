import { MessageError, sourceText } from "@/shared/errors"
import { message } from "@/shared/message"

// Callers pass a literal `new Worker(new URL(...), { type: "module" })` factory: the bundler needs it beside each worker entry.

export interface WorkerLike {
  postMessage(message: unknown, transfer: Transferable[]): void
  terminate(): void
  onmessage: ((event: MessageEvent) => unknown) | null
  onerror: ((event: ErrorEvent) => unknown) | null
  onmessageerror: ((event: MessageEvent) => unknown) | null
}

export type WorkerFactory = () => WorkerLike

export function workerCount(hardwareConcurrency: number | undefined): number {
  return Math.max(1, Math.min(4, (hardwareConcurrency ?? 2) - 1))
}

const defaultAbortError = () => new DOMException(sourceText(message("shared.worker.cancelled")), "AbortError")
const defaultDisposedError = () => new MessageError(message("shared.worker.disposed"))

export interface WorkerProtocol<TReq extends { id: number }, TMsg extends { id: number }, TProgress = never> {
  parseProgress?: (message: TMsg) => TProgress | undefined
  parseError?: (message: TMsg, id: number) => Error | null | undefined
  transportError: (id: number) => Error
  abortError?: () => Error
  disposedError?: () => Error
  warmRequest?: (id: number) => TReq
}

export interface WorkerPoolOptions<TReq extends { id: number }, TMsg extends { id: number }, TProgress = never> {
  workers?: number
  createWorker: WorkerFactory
  protocol: WorkerProtocol<TReq, TMsg, TProgress>
}

interface Call<TMsg, TProgress> {
  resolve: (m: TMsg) => void
  reject: (e: Error) => void
  onProgress?: (progress: TProgress) => void
}

/** A fatal event (error, messageerror, or a reply without a numeric id) rejects every call in flight and lets the pool replace the worker. */
export class WorkerHandle<TReq extends { id: number }, TMsg extends { id: number }, TProgress = never> {
  private readonly worker: WorkerLike
  private readonly calls = new Map<number, Call<TMsg, TProgress>>()
  private dead = false
  private readonly protocol: WorkerProtocol<TReq, TMsg, TProgress>
  private readonly onFatal: (h: WorkerHandle<TReq, TMsg, TProgress>) => void

  constructor(
    create: WorkerFactory,
    protocol: WorkerProtocol<TReq, TMsg, TProgress>,
    onFatal: (h: WorkerHandle<TReq, TMsg, TProgress>) => void
  ) {
    this.protocol = protocol
    this.onFatal = onFatal
    this.worker = create()
    this.worker.onerror = (event) => {
      event.preventDefault?.()
      this.fail()
    }
    this.worker.onmessageerror = () => this.fail()
    this.worker.onmessage = (event: MessageEvent) => {
      const m = event.data as TMsg
      // No call can match an id-less reply: fail as transport, as for an unreadable message.
      if (!m || typeof m !== "object" || typeof m.id !== "number") return this.fail()
      const call = this.calls.get(m.id)
      if (!call) return
      if (this.protocol.parseProgress) {
        const progress = this.protocol.parseProgress(m)
        if (progress !== undefined) {
          call.onProgress?.(progress)
          return
        }
      }
      this.calls.delete(m.id)
      const err = this.protocol.parseError?.(m, m.id)
      if (err) call.reject(err)
      else call.resolve(m)
    }
  }

  private fail() {
    if (this.dead) return
    this.dead = true
    this.worker.terminate()
    for (const [id, call] of this.calls) call.reject(this.protocol.transportError(id))
    this.calls.clear()
    this.onFatal(this)
  }

  call(req: TReq, transfer: Transferable[] = [], onProgress?: (progress: TProgress) => void): Promise<TMsg> {
    return new Promise((resolve, reject) => {
      if (this.dead) return reject(this.protocol.transportError(req.id))
      this.calls.set(req.id, { resolve, reject, onProgress })
      this.worker.postMessage(req, transfer)
    })
  }

  terminate() {
    this.dead = true
    this.worker.terminate()
    const abort = this.protocol.abortError ?? defaultAbortError
    for (const call of this.calls.values()) call.reject(abort())
    this.calls.clear()
  }
}

export class WorkerPool<TReq extends { id: number }, TMsg extends { id: number }, TProgress = never> {
  readonly size: number
  private readonly create: WorkerFactory
  private readonly protocol: WorkerProtocol<TReq, TMsg, TProgress>
  private pool: WorkerHandle<TReq, TMsg, TProgress>[] = []
  private exporter: WorkerHandle<TReq, TMsg, TProgress> | null = null
  private readonly extras = new Set<WorkerHandle<TReq, TMsg, TProgress>>()
  private exporting = false
  private nextId = 1
  private _disposed = false

  constructor(options: WorkerPoolOptions<TReq, TMsg, TProgress>) {
    this.size = options.workers ?? workerCount(typeof navigator === "undefined" ? undefined : navigator.hardwareConcurrency)
    this.create = options.createWorker
    this.protocol = options.protocol
    this.pool = [this.handle()]
    // Warmed at startup so the first export doesn't wait for a worker and its WASM kernel.
    this.exporter = this.warmExporter()
  }

  get disposed(): boolean {
    return this._disposed
  }

  allocId(): number {
    return this.nextId++
  }

  private disposedError(): Error {
    return (this.protocol.disposedError ?? defaultDisposedError)()
  }

  private abortError(): Error {
    return (this.protocol.abortError ?? defaultAbortError)()
  }

  private handle(): WorkerHandle<TReq, TMsg, TProgress> {
    if (this._disposed) throw this.disposedError()
    return new WorkerHandle(this.create, this.protocol, (dead) => this.replace(dead))
  }

  private warmExporter(): WorkerHandle<TReq, TMsg, TProgress> {
    const h = this.handle()
    if (this.protocol.warmRequest) h.call(this.protocol.warmRequest(this.allocId())).catch(() => {})
    return h
  }

  private replace(dead: WorkerHandle<TReq, TMsg, TProgress>) {
    if (this._disposed) return
    const i = this.pool.indexOf(dead)
    if (i >= 0) this.pool[i] = this.handle()
    if (this.exporter === dead) this.exporter = this.warmExporter()
  }

  poolOf(n: number): WorkerHandle<TReq, TMsg, TProgress>[] {
    if (this._disposed) throw this.disposedError()
    while (this.pool.length < n) this.pool.push(this.handle())
    return this.pool.slice(0, n)
  }

  /** Calls in flight reject with an AbortError. */
  resetPool(): void {
    if (this._disposed) return
    for (const h of this.pool) h.terminate()
    this.pool = this.pool.map(() => this.handle())
  }

  /** One export at a time: two would share the kept worker, and cancelling one would stop the other. */
  async withExportWorkers<T>(
    fn: (
      workers: (n: number) => WorkerHandle<TReq, TMsg, TProgress>[],
      exporter: WorkerHandle<TReq, TMsg, TProgress>
    ) => Promise<T>,
    signal?: AbortSignal
  ): Promise<T> {
    if (this._disposed) throw this.disposedError()
    if (signal?.aborted) throw this.abortError()
    if (this.exporting) throw new Error("WorkerPool: one export at a time")
    this.exporting = true
    const exporter = (this.exporter ??= this.warmExporter())
    const extra: WorkerHandle<TReq, TMsg, TProgress>[] = []
    const workers = (n: number) => {
      while (extra.length < n - 1) {
        const h = this.handle()
        extra.push(h)
        this.extras.add(h)
      }
      return [exporter, ...extra.slice(0, n - 1)]
    }
    const stopAll = () => {
      for (const w of [exporter, ...extra]) w.terminate()
      if (this.exporter === exporter) this.exporter = this._disposed ? null : this.warmExporter()
    }
    signal?.addEventListener("abort", stopAll)
    try {
      return await fn(workers, exporter)
    } catch (e) {
      // A failed share leaves the others building, and the kept worker would still be busy on the retry.
      if ((e as Error).name !== "AbortError") stopAll()
      throw e
    } finally {
      signal?.removeEventListener("abort", stopAll)
      for (const w of extra) {
        w.terminate()
        this.extras.delete(w)
      }
      this.exporting = false
    }
  }

  dispose(): void {
    this._disposed = true
    for (const w of this.pool) w.terminate()
    this.pool = []
    this.exporter?.terminate()
    this.exporter = null
    for (const w of this.extras) w.terminate()
    this.extras.clear()
  }
}
