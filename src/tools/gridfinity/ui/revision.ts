// Numbers only grow, so a reply for an older revision is recognised as late.
let last = 0
const revisions = new WeakMap<object, number>()

export function revisionOf(part: object): number {
  let r = revisions.get(part)
  if (r === undefined) {
    r = ++last
    revisions.set(part, r)
  }
  return r
}

export function freezeSnapshot<T>(value: T): T {
  const copy = structuredClone(value)
  const freeze = (v: unknown) => {
    if (v && typeof v === "object" && !Object.isFrozen(v)) {
      Object.freeze(v)
      for (const x of Object.values(v)) freeze(x)
    }
  }
  freeze(copy)
  return copy
}
