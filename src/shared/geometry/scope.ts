interface Deletable {
  delete(): void
}

// Owned objects are deleted when the scope ends, even on a throw; code inside never deletes them itself, it `keep`s the one it returns.
export class Scope {
  private items: Deletable[] = []

  own<T extends Deletable>(m: T): T {
    this.items.push(m)
    return m
  }

  keep<T extends Deletable>(m: T): T {
    const i = this.items.lastIndexOf(m)
    if (i >= 0) this.items.splice(i, 1)
    return m
  }

  dispose(): void {
    const items = this.items.splice(0)
    for (let i = items.length - 1; i >= 0; i--) items[i].delete()
  }
}

export function scoped<T>(fn: (s: Scope) => T): T {
  const s = new Scope()
  try {
    return fn(s)
  } finally {
    s.dispose()
  }
}
