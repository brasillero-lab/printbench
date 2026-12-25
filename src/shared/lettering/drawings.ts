import type { PathCommand } from "opentype.js"
import type { Vec2 } from "manifold-3d"

/** Drawn for this project, one capital letter high: y = 0 is the baseline and y = 1 the top of an H. */
interface Drawing {
  /** Runs the way that the fonts' contours do, clockwise around the ink. The other way, an overlap with a letter would cancel out. */
  path: readonly PathCommand[]
  /** Room that it takes in the line, its own margins included. */
  advance: number
}

/** Order of the buttons. Each drawing is a character, so it lives in the text like any letter. */
export const DRAWING_IDS = ["heart", "star", "sparkles", "flower", "moon", "cloud", "crown"] as const
export type DrawingId = (typeof DRAWING_IDS)[number]
export const DRAWING_CHARS: Readonly<Record<DrawingId, string>> = {
  heart: "♥",
  star: "★",
  sparkles: "✨",
  flower: "🌸",
  moon: "🌙",
  cloud: "☁",
  crown: "👑",
}
/** What keyboards and chats write for the same drawing. The colour comes from the filament. */
const ALIASES: Readonly<Record<DrawingId, string>> = {
  heart: "❤♡💙💚💛💜🧡🤍🖤🤎🩷🩵🩶💗💖",
  star: "⭐☆🌟",
  sparkles: "✦✧",
  flower: "✿❀🌼🌺💮",
  moon: "☾☽🌛🌜",
  cloud: "",
  crown: "♛♕",
}
const byChar = new Map<string, DrawingId>(DRAWING_IDS.flatMap((id) => [...DRAWING_CHARS[id], ...ALIASES[id]].map((c) => [c, id] as const)))

export const drawingOf = (char: string): DrawingId | undefined => byChar.get(char)

/** Share of the capital height left free on each side. */
const MARGIN = 0.08
/** Handle of a cubic that follows a quarter of a circle. */
const QUARTER = 0.5523

function circle(x: number, y: number, r: number, hole = false): PathCommand[] {
  const k = QUARTER * r
  const s = hole ? -1 : 1
  return [
    { type: "M", x: x + r, y },
    { type: "C", x1: x + r, y1: y + s * k, x2: x + k, y2: y + s * r, x, y: y + s * r },
    { type: "C", x1: x - k, y1: y + s * r, x2: x - r, y2: y + s * k, x: x - r, y },
    { type: "C", x1: x - r, y1: y - s * k, x2: x - k, y2: y - s * r, x, y: y - s * r },
    { type: "C", x1: x + k, y1: y - s * r, x2: x + r, y2: y - s * k, x: x + r, y },
    { type: "Z" },
  ]
}

/** A polygon whose corners start to turn `r` before the point. */
function rounded(points: readonly Vec2[], r: number | ((i: number) => number)): PathCommand[] {
  const path = points.flatMap(([x, y], i): PathCommand[] => {
    const towards = ([tx, ty]: Vec2) => {
      const length = Math.hypot(tx - x, ty - y)
      const share = Math.min(0.5, (typeof r === "number" ? r : r(i)) / length)
      return { x: x + (tx - x) * share, y: y + (ty - y) * share }
    }
    const from = towards(points[(i + points.length - 1) % points.length])
    return [{ type: i ? "L" : "M", ...from }, { type: "Q", x1: x, y1: y, ...towards(points[(i + 1) % points.length]) }]
  })
  return [...path, { type: "Z" }]
}

/** Points in turns on two circles, from the top. */
const spokes = (count: number, [x, y]: Vec2, outer: number, inner: number) =>
  Array.from({ length: 2 * count }, (_, i): Vec2 => {
    const a = Math.PI / 2 + (Math.PI * i) / count
    const r = i % 2 ? inner : outer
    return [x + r * Math.cos(a), y + r * Math.sin(a)]
  })

const sparkle = (at: Vec2, r: number) => rounded(spokes(4, at, r, 0.42 * r), (i) => (i % 2 ? 0.4 * r : 0.16 * r))

const petals = Array.from({ length: 5 }, (_, i) => {
  const a = Math.PI / 2 + (2 * Math.PI * i) / 5
  return circle(0.5 + 0.31 * Math.cos(a), 0.475 + 0.31 * Math.sin(a), 0.21)
})

const PATHS: Readonly<Record<DrawingId, readonly PathCommand[]>> = {
  heart: [
    { type: "M", x: 0.6, y: 0.02 },
    { type: "C", x1: 0.86, y1: 0.23, x2: 1.1, y2: 0.45, x: 1.1, y: 0.71 },
    { type: "C", x1: 1.1, y1: 0.89, x2: 0.97, y2: 1.01, x: 0.81, y: 1.01 },
    { type: "C", x1: 0.7, y1: 1.01, x2: 0.61, y2: 0.95, x: 0.55, y: 0.85 },
    { type: "C", x1: 0.49, y1: 0.95, x2: 0.4, y2: 1.01, x: 0.29, y: 1.01 },
    { type: "C", x1: 0.13, y1: 1.01, x2: 0, y2: 0.89, x: 0, y: 0.71 },
    { type: "C", x1: 0, y1: 0.45, x2: 0.24, y2: 0.23, x: 0.5, y: 0.02 },
    { type: "Q", x1: 0.55, y1: -0.02, x: 0.6, y: 0.02 },
    { type: "Z" },
  ],
  star: rounded(spokes(5, [0.55, 0.47], 0.585, 0.3), (i) => (i % 2 ? 0.02 : 0.08)),
  sparkles: [...sparkle([0.44, 0.44], 0.47), ...sparkle([0.94, 0.79], 0.26)],
  // The middle disc closes the gaps between the petals, and its hole is left open.
  flower: [...petals.flat(), ...circle(0.5, 0.475, 0.2), ...circle(0.5, 0.475, 0.1, true)],
  moon: [
    { type: "M", x: 0.5, y: 0.99 },
    { type: "C", x1: 0.2, y1: 0.96, x2: 0, y2: 0.75, x: 0, y: 0.49 },
    { type: "C", x1: 0, y1: 0.21, x2: 0.22, y2: -0.01, x: 0.5, y: -0.01 },
    { type: "C", x1: 0.69, y1: -0.01, x2: 0.84, y2: 0.09, x: 0.92, y: 0.24 },
    { type: "Q", x1: 0.95, y1: 0.32, x: 0.86, y: 0.31 },
    { type: "C", x1: 0.6, y1: 0.26, x2: 0.4, y2: 0.44, x: 0.4, y: 0.65 },
    { type: "C", x1: 0.4, y1: 0.75, x2: 0.45, y2: 0.84, x: 0.53, y: 0.9 },
    { type: "Q", x1: 0.6, y1: 0.98, x: 0.5, y: 0.99 },
    { type: "Z" },
  ],
  cloud: [
    ...rounded([[0, 0], [1.3, 0], [1.3, 0.42], [0, 0.42]], 0.2),
    ...circle(0.25, 0.25, 0.25),
    ...circle(0.57, 0.5, 0.33),
    ...circle(0.93, 0.42, 0.24),
    ...circle(1.09, 0.21, 0.21),
  ],
  crown: [
    ...rounded([[0.14, 0], [1.06, 0], [1.16, 0.72], [0.85, 0.44], [0.6, 0.86], [0.35, 0.44], [0.04, 0.72]], 0.05),
    ...circle(0.6, 0.88, 0.12),
    ...circle(0.1, 0.73, 0.1),
    ...circle(1.1, 0.73, 0.1),
  ],
}

/** Every contour of `path` in the opposite direction. */
function reversed(path: readonly PathCommand[]): PathCommand[] {
  const out: PathCommand[] = []
  let contour: Exclude<PathCommand, { type: "Z" }>[] = []
  for (const c of path) {
    if (c.type !== "Z") {
      contour.push(c)
      continue
    }
    const { x, y } = contour[contour.length - 1]
    out.push({ type: "M", x, y })
    for (let i = contour.length - 1; i > 0; i--) {
      const curve = contour[i]
      const { x, y } = contour[i - 1]
      if (curve.type === "C") out.push({ type: "C", x1: curve.x2, y1: curve.y2, x2: curve.x1, y2: curve.y1, x, y })
      else out.push({ ...curve, x, y })
    }
    out.push(c)
    contour = []
  }
  return out
}

/** `path` runs counter-clockwise around the ink. */
function drawing(path: readonly PathCommand[]): Drawing {
  const xs = path.flatMap((c) => (c.type === "Z" ? [] : [c.x]))
  const x0 = Math.min(...xs) - MARGIN
  const shift = (c: PathCommand): PathCommand => {
    if (c.type === "Z") return c
    if (c.type === "C") return { ...c, x: c.x - x0, x1: c.x1 - x0, x2: c.x2 - x0 }
    if (c.type === "Q") return { ...c, x: c.x - x0, x1: c.x1 - x0 }
    return { ...c, x: c.x - x0 }
  }
  return { path: reversed(path).map(shift), advance: Math.max(...xs) - x0 + MARGIN }
}

export const DRAWINGS = Object.fromEntries(DRAWING_IDS.map((id) => [id, drawing(PATHS[id])])) as Readonly<Record<DrawingId, Drawing>>

/** The path for an SVG whose y runs down, with y = 0 on the baseline. */
export const svgPath = (path: readonly PathCommand[]) =>
  path
    .map((c) => {
      const at = (x: number, y: number) => `${+x.toFixed(3)} ${+(-y).toFixed(3)}`
      if (c.type === "Z") return "Z"
      if (c.type === "C") return `C${at(c.x1, c.y1)} ${at(c.x2, c.y2)} ${at(c.x, c.y)}`
      if (c.type === "Q") return `Q${at(c.x1, c.y1)} ${at(c.x, c.y)}`
      return `${c.type}${at(c.x, c.y)}`
    })
    .join("")
