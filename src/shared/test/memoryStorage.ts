// `failWrites` keys throw QuotaExceededError; `afterGet` interleaves another tab's work after each read.
export class MemoryStorage implements Pick<Storage, "getItem" | "setItem" | "removeItem"> {
  data = new Map<string, string>()
  writes: string[] = []
  readonly failWrites: readonly string[]
  afterGet: ((key: string) => void) | null = null
  constructor(failWrites: readonly string[] = []) {
    this.failWrites = failWrites
  }
  getItem(k: string) {
    const v = this.data.get(k) ?? null
    this.afterGet?.(k)
    return v
  }
  setItem(k: string, v: string) {
    if (this.failWrites.includes(k)) throw new DOMException("full", "QuotaExceededError")
    this.writes.push(k)
    this.data.set(k, v)
  }
  removeItem(k: string) {
    this.writes.push(`-${k}`)
    this.data.delete(k)
  }
}
