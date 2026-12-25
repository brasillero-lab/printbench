import { existsSync, readFileSync } from "node:fs"
import { resolve } from "node:path"
import type { ManifoldToplevel, Vec2 } from "manifold-3d"
import { beforeAll, describe, expect, it } from "vitest"

import { loadKernel } from "@/shared/geometry/kernel"
import type { Resolution } from "@/shared/geometry/shapes"
import { FONT_IDS, getFont, loadAllFonts, type FontId } from "./fonts"

const COARSE_RESOLUTION: Resolution = { arcStepDeg: 10, minSegment: 0.25 }
const FINE_RESOLUTION: Resolution = { arcStepDeg: 3, minSegment: 0.1 }
import { blockContours, layoutText, missingChars } from "./layout"
import { angleBetween, bezierAt, endTangents, flattenParams } from "./bezier"
import type { PathCommand } from "opentype.js"
import { flattenPath, glyphContours, signedArea, strokeUnits } from "./outline"

let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
  await loadAllFonts()
})

/** Non-zero rule, font units. */
function region(font: FontId, ch: string, res: Resolution) {
  const g = getFont(font).charToGlyph(ch)
  const cs = new wasm.CrossSection(glyphContours(font, g, res), "NonZero")
  const loops = cs.toPolygons()
  const out = { area: cs.area(), outers: loops.filter((l) => signedArea(l) > 0).length, holes: loops.filter((l) => signedArea(l) < 0).length }
  cs.delete()
  return out
}

/** θ in rad; 16 samples per piece against the bound (L / 2) · tan(θ / 2). */
function curveMetrics(ctrl: Vec2[], step: number) {
  const ts = flattenParams(ctrl, step)
  const pts = ts.map((t) => bezierAt(ctrl, t))
  const chords = pts.slice(1).map((p, i): Vec2 => [p[0] - pts[i][0], p[1] - pts[i][1]])
  let chord = 0
  for (let i = 1; i < chords.length; i++) chord = Math.max(chord, angleBetween(chords[i - 1], chords[i]))
  const [t0, t1] = endTangents(ctrl)
  const end = Math.max(angleBetween(t0, chords[0]), angleBetween(chords[chords.length - 1], t1))
  let err = 0
  for (let i = 0; i < chords.length; i++) {
    const L = Math.hypot(chords[i][0], chords[i][1])
    if (L < 1e-9) continue
    const bound = (L / 2) * Math.tan(step / 2)
    for (let k = 1; k < 16; k++) {
      const [px, py] = bezierAt(ctrl, ts[i] + ((ts[i + 1] - ts[i]) * k) / 16)
      const d = Math.abs((px - pts[i][0]) * chords[i][1] - (py - pts[i][1]) * chords[i][0]) / L
      err = Math.max(err, d / bound)
    }
  }
  return { chord, end, err }
}

/** rad, keyed by coordinates (the largest if repeated). */
function outlineJumps(commands: readonly PathCommand[]): Map<string, number> {
  type Seg = { at: Vec2; to: Vec2; tin: Vec2; tout: Vec2 }
  const out = new Map<string, number>()
  let segs: Seg[] = []
  let start: Vec2 = [0, 0]
  let pen: Vec2 = [0, 0]
  const flush = () => {
    if (segs.length && (pen[0] !== start[0] || pen[1] !== start[1])) segs.push({ at: pen, to: start, tin: [start[0] - pen[0], start[1] - pen[1]], tout: [start[0] - pen[0], start[1] - pen[1]] })
    for (let i = 0; i < segs.length; i++) {
      const a = segs[i]
      const b = segs[(i + 1) % segs.length]
      const key = `${a.to[0]},${a.to[1]}`
      out.set(key, Math.max(out.get(key) ?? 0, angleBetween(a.tout, b.tin)))
    }
    segs = []
  }
  for (const c of commands) {
    if (c.type === "M") {
      flush()
      start = pen = [c.x, c.y]
    } else if (c.type === "L") {
      const d: Vec2 = [c.x - pen[0], c.y - pen[1]]
      if (d[0] || d[1]) segs.push({ at: pen, to: [c.x, c.y], tin: d, tout: d })
      pen = [c.x, c.y]
    } else if (c.type === "Q" || c.type === "C") {
      const ctrl: Vec2[] = c.type === "Q" ? [pen, [c.x1, c.y1], [c.x, c.y]] : [pen, [c.x1, c.y1], [c.x2, c.y2], [c.x, c.y]]
      const [tin, tout] = endTangents(ctrl)
      segs.push({ at: pen, to: [c.x, c.y], tin, tout })
      pen = [c.x, c.y]
    } else {
      flush()
      pen = start
    }
  }
  flush()
  return out
}

describe("bundled fonts", () => {
  it("are files in the repo with their OFL licences", () => {
    const dir = resolve(import.meta.dirname, "fonts")
    for (const f of ["AtkinsonHyperlegible-Bold.ttf", "BarlowCondensed-Bold.ttf", "OFL-AtkinsonHyperlegible.txt", "OFL-BarlowCondensed.txt", "README.md"]) {
      expect(existsSync(resolve(dir, f)), f).toBe(true)
    }
    for (const f of ["OFL-AtkinsonHyperlegible.txt", "OFL-BarlowCondensed.txt"]) {
      expect(readFileSync(resolve(dir, f), "utf8")).toContain("SIL Open Font License, Version 1.1")
    }
  })

  it("parse, with 1000 units per em and the cap heights of their OS/2 tables", () => {
    // Read from the bundled files (OS/2 sCapHeight).
    expect(getFont("atkinson").unitsPerEm).toBe(1000)
    expect(getFont("atkinson").tables.os2?.sCapHeight).toBe(668)
    expect(getFont("barlow-condensed").tables.os2?.sCapHeight).toBe(700)
  })

  it("cover Portuguese text and the × of the size line", () => {
    for (const f of FONT_IDS) expect(missingChars(f, "2×1×3 Ímãs, pregos e conexões ç ã õ é ê ó ú à °")).toEqual([])
    expect(missingChars("atkinson", "a→字b→")).toEqual(["→", "字"])
  })
})

describe("glyph outlines → polygons", () => {
  it.each(FONT_IDS)("%s: holes of o, A, B, 8 and none in l, I (non-zero fill)", (font) => {
    for (const [ch, holes] of [
      ["o", 1],
      ["A", 1],
      ["B", 2],
      ["8", 2],
      ["l", 0],
      ["I", 0],
      ["ã", 1],
    ] as const) {
      for (const res of [COARSE_RESOLUTION, FINE_RESOLUTION]) {
        const r = region(font, ch, res)
        expect(r.holes, `${ch} @ ${res.arcStepDeg}°`).toBe(holes)
        // ã: the a and the tilde.
        expect(r.outers, `${ch} @ ${res.arcStepDeg}°`).toBe(ch === "ã" ? 2 : 1)
      }
    }
  })

  it.each(FONT_IDS)("%s: area within tolerance of a 0.25° flattening (o, a, S, g, 8)", (font) => {
    for (const ch of "oaSg8") {
      const fine = region(font, ch, { arcStepDeg: 0.25 }).area
      // Preview 10°: within 1 %; export 3°: within 0.15 %.
      expect(Math.abs(region(font, ch, COARSE_RESOLUTION).area - fine) / fine, `${ch} preview`).toBeLessThan(0.01)
      expect(Math.abs(region(font, ch, FINE_RESOLUTION).area - fine) / fine, `${ch} export`).toBeLessThan(0.0015)
    }
  })

  it.each(FONT_IDS)("%s: every curve of every glyph meets the angle contract and the chord-error bound", (font) => {
    const f = getFont(font)
    for (const res of [COARSE_RESOLUTION, FINE_RESOLUTION]) {
      const step = (res.arcStepDeg * Math.PI) / 180
      let worst = { chord: 0, end: 0, err: 0, curves: 0 }
      for (let gi = 0; gi < f.numGlyphs; gi++) {
        let x = 0
        let y = 0
        for (const c of f.glyphs.get(gi).path.commands) {
          if (c.type === "Q" || c.type === "C") {
            const ctrl: Vec2[] = c.type === "Q" ? [[x, y], [c.x1, c.y1], [c.x, c.y]] : [[x, y], [c.x1, c.y1], [c.x2, c.y2], [c.x, c.y]]
            const m = curveMetrics(ctrl, step)
            worst = { chord: Math.max(worst.chord, m.chord), end: Math.max(worst.end, m.end), err: Math.max(worst.err, m.err), curves: worst.curves + 1 }
          }
          if (c.type !== "Z") [x, y] = [c.x, c.y]
        }
      }
      expect(worst.curves).toBeGreaterThan(1000)
      expect(worst.chord, `${font} @${res.arcStepDeg}° chord to chord`).toBeLessThanOrEqual(step + 1e-9)
      expect(worst.end, `${font} @${res.arcStepDeg}° end chord to tangent`).toBeLessThanOrEqual(step / 2 + 1e-9)
      expect(worst.err, `${font} @${res.arcStepDeg}° chord error / bound`).toBeLessThanOrEqual(1 + 1e-6)
    }
  })

  it.each(FONT_IDS)("%s: the glyph polygons turn by at most the step except at the outline's corners", (font) => {
    const f = getFont(font)
    for (const res of [COARSE_RESOLUTION, FINE_RESOLUTION]) {
      const step = (res.arcStepDeg * Math.PI) / 180
      let worst = 0
      for (let gi = 0; gi < f.numGlyphs; gi++) {
        const g = f.glyphs.get(gi)
        const jumps = outlineJumps(g.path.commands)
        for (const poly of glyphContours(font, g, res)) {
          for (let i = 0; i < poly.length; i++) {
            const a = poly[(i + poly.length - 1) % poly.length]
            const b = poly[i]
            const c = poly[(i + 1) % poly.length]
            const t = angleBetween([b[0] - a[0], b[1] - a[1]], [c[0] - b[0], c[1] - b[1]])
            const jump = jumps.get(`${b[0]},${b[1]}`) ?? 0
            if (jump > (1 * Math.PI) / 180) continue // a corner of the design
            worst = Math.max(worst, t - jump)
          }
        }
      }
      expect(worst, `${font} @${res.arcStepDeg}°`).toBeLessThanOrEqual(step + 1e-9)
    }
  })

  it("cubic curves: a circle quarter, an S with an inflection, a degenerate handle; a cusp terminates", () => {
    const k = 0.5522847498 * 100
    const step = (3 * Math.PI) / 180
    const cubics: Vec2[][] = [
      [[100, 0], [100, k], [k, 100], [0, 100]],
      [[0, 0], [60, 0], [40, 100], [100, 100]],
      [[0, 0], [0, 0], [100, 50], [100, 100]],
      [[0, 0], [100, 0], [100, 0], [100, 100]],
    ]
    for (const ctrl of cubics) {
      const m = curveMetrics(ctrl, step)
      expect(m.chord).toBeLessThanOrEqual(step + 1e-9)
      expect(m.end).toBeLessThanOrEqual(step / 2 + 1e-9)
      expect(m.err).toBeLessThanOrEqual(1 + 1e-6)
    }
    // About 90 / 3 = 30 chords, like our arcs.
    expect(flattenParams(cubics[0], step).length - 1).toBeGreaterThanOrEqual(30)
    expect(flattenParams(cubics[0], step).length - 1).toBeLessThanOrEqual(64)
    // A cusp: refinement must stop and return finite points.
    const cusp = flattenParams([[0, 0], [100, 100], [0, 100], [100, 0]], step)
    expect(cusp.length).toBeLessThan(5000)
    expect(cusp.every(Number.isFinite)).toBe(true)
    // An S that crosses its chord halfway still gets points where it bows.
    const s: Vec2[] = [[0, 0], [100, 4], [200, -4], [300, 0]]
    expect(flattenParams(s, Math.PI / 4)).toHaveLength(2)
    expect(flattenParams(s, Math.PI / 4, 0.1).length).toBeGreaterThan(4)
    // Midpoint (75, 75) of this quarter.
    const q = [
      { type: "M" as const, x: 100, y: 0 },
      { type: "Q" as const, x1: 100, y1: 100, x: 0, y: 100 },
      { type: "L" as const, x: 0, y: 0 },
      { type: "Z" as const },
    ]
    for (const [x, y] of flattenPath(q, { arcStepDeg: 45 })[0].slice(1, -1)) {
      // Points of B(t) satisfy sqrt(100 − x) + sqrt(100 − y) = 10 for this parabola.
      expect(Math.sqrt(100 - x) + Math.sqrt(100 - y)).toBeCloseTo(10, 9)
    }
  })

  it("measures the stroke on H: stems and crossbar", () => {
    // Read from the outlines (font units).
    expect(strokeUnits("atkinson")).toBeCloseTo(139, 0)
    expect(strokeUnits("barlow-condensed")).toBeCloseTo(121, 0)
  })
})

describe("layout", () => {
  it("scales to the cap height: an H of 5 mm is 5 mm tall", () => {
    const b = layoutText("atkinson", ["H"], 5, "left")
    expect(b.box.y1 - b.box.y0).toBeCloseTo(5, 9)
    // 44..635 units wide at 5 / 668 mm per unit.
    expect(b.box.x1 - b.box.x0).toBeCloseTo(((635 - 44) * 5) / 668, 9)
  })

  it("applies the font's pair kerning (GPOS)", () => {
    // Atkinson Bold, read from the file: advance of A = 690, kerning A→V = −89.
    const s = 10 / 668
    const av = layoutText("atkinson", ["AV"], 10, "left").glyphs
    expect(av[1].x - av[0].x).toBeCloseTo((690 - 89) * s, 9)
    // Barlow Condensed Bold: 482 and −76.
    const t = 10 / 700
    const bv = layoutText("barlow-condensed", ["AV"], 10, "left").glyphs
    expect(bv[1].x - bv[0].x).toBeCloseTo((482 - 76) * t, 9)
  })

  it("stacks lines with a gap of a quarter of the cap height between their ink boxes and centres the block", () => {
    const cap = 4
    const one = layoutText("atkinson", ["Hg"], cap, "center").box
    const two = layoutText("atkinson", ["Hg", "HH"], cap, "center").box
    // Line 1 ink: cap + descender of g. Gap 0.25 × 4 = 1.
    expect(two.y1 - two.y0).toBeCloseTo(one.y1 - one.y0 + 1 + cap, 9)
    expect(two.x0 + two.x1).toBeCloseTo(0, 9)
    expect(two.y0 + two.y1).toBeCloseTo(0, 9)
    // The gap is capped at 3 mm: cap 20 → gap 3, not 5.
    const big1 = layoutText("atkinson", ["H"], 20, "left").box
    const big2 = layoutText("atkinson", ["H", "H"], 20, "left").box
    expect(big2.y1 - big2.y0).toBeCloseTo(2 * (big1.y1 - big1.y0) + 3, 9)
  })

  it.each(["left", "center", "right"] as const)("aligns lines on their ink: %s", (align) => {
    const b = layoutText("atkinson", ["HHHH", "H"], 5, align)
    const lineBox = (from: number, to: number) => {
      const xs = b.glyphs.slice(from, to).flatMap((g) => {
        const gb = g.glyph.getBoundingBox()
        return [g.x + gb.x1 * g.scale, g.x + gb.x2 * g.scale]
      })
      return [Math.min(...xs), Math.max(...xs)]
    }
    const [a0, a1] = lineBox(0, 4)
    const [b0, b1] = lineBox(4, 5)
    if (align === "left") expect(b0).toBeCloseTo(a0, 9)
    if (align === "right") expect(b1).toBeCloseTo(a1, 9)
    if (align === "center") expect(b0 + b1).toBeCloseTo(a0 + a1, 9)
  })

  it("keeps every flattened polygon inside the ink box", () => {
    const b = layoutText("barlow-condensed", ["Gridfinity 2×1×3", "Ímãs ç @"], 3.7, "right")
    for (const res of [COARSE_RESOLUTION, FINE_RESOLUTION]) {
      const pts = blockContours("barlow-condensed", b, res, (p: Vec2) => p).flat()
      for (const [x, y] of pts) {
        expect(x).toBeGreaterThanOrEqual(b.box.x0 - 1e-9)
        expect(x).toBeLessThanOrEqual(b.box.x1 + 1e-9)
        expect(y).toBeGreaterThanOrEqual(b.box.y0 - 1e-9)
        expect(y).toBeLessThanOrEqual(b.box.y1 + 1e-9)
      }
    }
  })
})
