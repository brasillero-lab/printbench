import { memo, useId, useEffect, useRef, type PointerEvent } from "react"
import { useTranslations } from "next-intl"
import { formatMm } from "@/shared/format"
import {
  assembly,
  boreKey,
  lengthKey,
  lengthRange,
  inserts,
  hasInsert,
  lengthText,
  screws,
  series,
  threadOf,
  type Thread,
} from "../core/fasteners"
import { wood } from "./wood"
import type { Pull } from "../core/params"

const primary = "var(--primary)",
  muted = "var(--muted-foreground)",
  panel = "var(--warning)"
function Bolt({
  thread,
  length,
  k,
}: {
  thread: Thread
  length: number
  k: number
}) {
  const id = useId()
  const { diameter, pitch, auto } = screws[thread]
  const r = (diameter * k) / 2,
    a = pitch * k,
    L = length * k,
    h = 1.76 * r,
    b = 1.65 * r
  const tip = auto ? Math.min(L * 0.45, 2.6 * r) : Math.min(0.27 * r, L * 0.1),
    root = auto ? 0.67 * r : r - 0.57 * a
  const contour = (radius: number) =>
    `M0 ${-radius}H${L - tip}L${L} ${auto ? 0 : -0.69 * radius}V${auto ? 0 : 0.69 * radius}L${L - tip} ${radius}H0Z`
  const cap = (x: number) =>
    x < L - tip
      ? r
      : Math.max(0, r * (1 - ((auto ? 1 : 0.31) * (x - L + tip)) / tip))
  const ridges = []
  for (let u = 0; u < L + a; u += a) {
    const up = cap(u),
      down = cap(u + a * 0.32),
      w = a * (auto ? 0.28 : 0.48),
      v = u + a * 0.32
    ridges.push(
      <path
        key={u}
        d={`M${u} ${-up}L${u + w} ${(-root * up) / r}L${v + w} ${(root * down) / r}L${v} ${down}L${v - w} ${(root * down) / r}L${u - w} ${(-root * up) / r}Z`}
        fill={`url(#${id}ridge)`}
        stroke="#384957"
        strokeWidth={Math.max(0.4, r * 0.018)}
      />
    )
  }
  return (
    <g>
      <defs>
        <clipPath id={id + "clip"}>
          <path d={contour(r)} />
        </clipPath>
        {Object.entries({
          steel: [
            "#394b59",
            "#afc4d3",
            "#f5fafb",
            "#9cafbd",
            "#718797",
            "#405766",
            "#879eac",
            "#374751",
          ],
          ridge: ["#4a5e6e", "#f6fdff", "#a1b4c2", "#374957", "#7e99aa"],
        }).map(([key, colors]) => (
          <linearGradient key={key} id={id + key} x2="0" y2="1">
            {colors.map((color, i) => (
              <stop
                key={color}
                offset={i / (colors.length - 1)}
                stopColor={color}
              />
            ))}
          </linearGradient>
        ))}
      </defs>
      <g clipPath={`url(#${id}clip)`}>
        <path d={contour(root)} fill={`url(#${id}steel)`} />
        {ridges}
      </g>
      <path
        d={`M0 ${-h}H${-b * 0.8}L${-b} ${-h * 0.83}V${h * 0.83}L${-b * 0.8} ${h}H0Z`}
        fill={`url(#${id}steel)`}
        stroke="#415564"
      />
      {Array.from({ length: 17 }, (_, j) => (
        <path
          key={j}
          d={`M${-b * 0.75} ${(h * (j - 8)) / 9}h${b * 0.58}`}
          stroke="#193445"
          opacity=".35"
        />
      ))}
      <path
        d={`M${-b * 0.77} ${-h * 0.97}v${h * 1.94}M${-b * 0.1} ${-h}v${2 * h}M0 ${-h}v${2 * h}`}
        stroke="#354e60"
        strokeWidth="1.3"
      />
    </g>
  )
}

function Materials({ id }: { id: string }) {
  return (
    <>
      <pattern
        id={id + "wood"}
        width="26"
        height="76"
        patternUnits="userSpaceOnUse"
      >
        <rect width="26" height="76" fill={wood.base} />
        <path
          d="M3 0 Q0 24 4 38T3 76M10 0C14 30 6 44 10 76M22 0C16 25 26 64 22 76M16 8q2 14 0 34"
          fill="none"
          stroke={wood.grain}
          opacity=".6"
        />
      </pattern>
      <linearGradient id={id + "brass"} x2="0" y2="1">
        <stop stopColor="#96601a" />
        <stop offset=".45" stopColor="#ffe9a7" />
        <stop offset="1" stopColor="#b37419" />
      </linearGradient>
    </>
  )
}

function InsertBands({
  id,
  x,
  y,
  r,
  body,
  width,
}: {
  id: string
  x: number
  y: number
  r: number
  body: number
  width: number
}) {
  return (
    <g data-material="insert">
      {[-1, 1].map((side) => (
        <g
          key={side}
          transform={`translate(${x} ${y + (side < 0 ? -body : r - 0.5)})`}
        >
          <rect
            width={width}
            height={body - r + 0.5}
            fill={`url(#${id}brass)`}
            stroke="#88632e"
          />
          {Array.from({ length: Math.floor(width / 4) }, (_, i) => (
            <path
              key={i}
              d={`M${4 * i + 1} 0l2 ${body - r + 0.5}`}
              stroke="#925709"
              opacity=".45"
            />
          ))}
        </g>
      ))}
    </g>
  )
}

export const ScrewThumbnail = memo(function ScrewThumbnail({
  thread,
  length,
  panel,
  mounting,
}: {
  thread: Thread
  length: number
  panel: number
  mounting: Pull["mounting"]
}) {
  const id = useId()
  const insert =
    mounting === "insert" && hasInsert(thread) ? inserts[thread] : undefined
  const { diameter, tpi } = screws[thread]
  const span = Math.max(length, panel + (insert?.length ?? 0))
  const k = Math.min(
    316 / (span + 0.825 * diameter),
    31 / diameter,
    54 / (insert?.diameter ?? diameter)
  )
  const r = (diameter * k) / 2,
    x = 170 + (1.65 * r - span * k) / 2,
    y = 61,
    stop = x + length * k,
    joint = x + panel * k
  return (
    <svg
      className="w-full text-xs font-medium tabular-nums"
      aria-hidden
      viewBox="0 0 340 94"
      textAnchor="middle"
    >
      <defs>
        <Materials id={id} />
      </defs>
      <g fill={primary}>
        <path
          stroke={primary}
          fill="none"
          d={`M${x} 18V30M${stop} 18V30M${x} 23H${stop}`}
        />
        <path d={`M${x} 23l6 -2.5v5zM${stop} 23l-6 -2.5v5z`} />
        <text x={(x + stop) / 2} y="13">
          {lengthText(length, !!tpi)}
        </text>
      </g>
      {panel > 0 && (
        <path
          data-material="panel"
          d={`M${x} 33H${joint}V${y - r - 2}H${x}ZM${x} ${y + r + 2}H${joint}V89H${x}Z`}
          fill={`url(#${id}wood)`}
          stroke="#b78b52"
        />
      )}
      {insert && (
        <InsertBands
          id={id}
          x={joint}
          y={y}
          r={r}
          body={(insert.diameter * k) / 2}
          width={insert.length * k}
        />
      )}
      <g transform={`translate(${x} ${y})`}>
        <Bolt thread={thread} length={length} k={k} />
      </g>
    </svg>
  )
})

function Dimension({
  a,
  b,
  y,
  color,
  label,
}: {
  a: number
  b: number
  y: number
  color: string
  label: string
}) {
  return (
    <g fill={color}>
      <path
        d={`M${a} ${y - 6}v12m0 -6H${b}m0 -6v12`}
        stroke={color}
        fill="none"
      />
      <path d={`M${a} ${y}l7 -3v6zM${b} ${y}l-7 -3v6z`} />
      <text
        x={
          color === panel
            ? Math.max(56, (a + b) / 2)
            : b - a < 132
              ? b + 72
              : (a + b) / 2
        }
        y={y - 10}
      >
        {label}
      </text>
    </g>
  )
}

type Key = "len" | "panel" | "size"
interface Drag {
  id: number
  key: Key
  origin: number
  step: number
  start: number
  original: Pull
}
interface Props {
  p: Pull
  show: boolean
  onChange: (p: Pull) => void
  onThread: (t: Thread) => void
}

export function ScrewProfile({ p, show, onChange, onThread }: Props) {
  const t = useTranslations("furniture.profile")
  const id = useId(),
    drag = useRef<Drag | null>(null)
  const thread = threadOf(p),
    spec = screws[thread],
    imperial = !!spec.tpi
  const options = series(spec.auto, imperial)
  const length = p[lengthKey(p)],
    { boreDepth: depth, issue, insert } = assembly(p)
  const k = Math.min(
    15,
    460 / Math.max(length, show ? p.panel + depth : 0),
    show ? 112 / p[boreKey(p)] : 15
  )
  const x = 80,
    y = 132,
    joint = x + p.panel * k,
    end = joint + depth * k,
    stop = x + length * k
  const r = (spec.diameter * k) / 2,
    body = insert ? (insert.diameter * k) / 2 : r,
    drill = (p[boreKey(p)] * k) / 2
  const ruler = 286
  const data = {
    len: {
      ...lengthRange(imperial),
      value: length,
      label: t("length"),
      text: lengthText(length, imperial),
    },
    size: {
      min: 0,
      max: options.length - 1,
      step: 1,
      value: options.indexOf(thread),
      label: t("diameter"),
      text: thread,
    },
    panel: {
      min: 0,
      max: 40,
      step: 1,
      value: p.panel,
      label: t("panelThickness"),
      text: formatMm(p.panel),
    },
  }
  function change(key: Key, ticks: number) {
    const { min, max, step } = data[key],
      next = Math.max(min, Math.min(max, Math.round(ticks)))
    if (next * step === data[key].value) return
    if (key === "size") onThread(options[next])
    else
      onChange({
        ...p,
        [key === "len" ? lengthKey(p) : "panel"]: +(next * step).toFixed(4),
      })
  }
  function start(e: PointerEvent<SVGGElement>, key: Key) {
    if (e.button !== 0 || drag.current) return
    e.preventDefault()
    const svg = e.currentTarget.ownerSVGElement!
    const scale = svg.getBoundingClientRect().width / 680
    const { value, step } = data[key]
    drag.current = {
      key,
      id: e.pointerId,
      origin: key === "size" ? -e.clientY : e.clientX,
      step: key === "size" ? Math.max(16, scale * 22) : scale * k * step,
      start: value / step,
      original: p,
    }
    svg.setPointerCapture(e.pointerId)
  }
  useEffect(() => {
    function cancel() {
      const session = drag.current
      if (session) {
        drag.current = null
        onChange(session.original)
      }
    }
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape" && drag.current) {
        e.preventDefault()
        e.stopImmediatePropagation()
        cancel()
      }
    }
    window.addEventListener("keydown", escape, true)
    window.addEventListener("blur", cancel)
    return () => {
      window.removeEventListener("keydown", escape, true)
      window.removeEventListener("blur", cancel)
    }
  }, [onChange])
  function startHandle(e: PointerEvent<SVGGElement>) {
    start(e, e.currentTarget.dataset.drag as Key)
  }
  function handle(key: Key, cx: number, cy: number) {
    const vertical = key === "size",
      color = key === "panel" ? panel : primary
    const { min, max, value, step, label, text } = data[key]
    const w = vertical ? 74 : 44
    return (
      <g
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuetext={text}
        aria-valuemin={min * step}
        aria-valuemax={max * step}
        aria-valuenow={value}
        aria-orientation={vertical ? "vertical" : "horizontal"}
        data-drag={key}
        transform={`translate(${cx} ${cy})`}
        className={`group touch-none outline-none ${vertical ? "cursor-ns-resize" : "cursor-ew-resize"}`}
        onPointerDown={startHandle}
        onKeyDown={(e) => {
          const action = {
            ArrowLeft: -1,
            ArrowRight: 1,
            ArrowUp: 1,
            ArrowDown: -1,
            Home: -Infinity,
            End: Infinity,
          }[e.key]
          if (action) {
            e.preventDefault()
            change(key, value / step + action)
          }
        }}
      >
        <title>
          {label} · {text}
        </title>
        <rect
          x={-w / 2 - 6}
          y="-22"
          width={w + 12}
          height="44"
          className="origin-center [transform-box:fill-box] max-sm:scale-150"
          fill="transparent"
        />
        <rect
          x={-w / 2}
          y="-15"
          width={w}
          height="30"
          rx="7"
          stroke={color}
          fill="var(--card)"
          className="group-hover:fill-accent group-focus-visible:stroke-ring group-focus-visible:stroke-[3]"
        />
        {vertical && (
          <text x="-7" y="6" fill={color}>
            {thread.split("-")[0]}
          </text>
        )}
        <path
          d="M-11 0H11m-5 -5 5 5-5 5M-6 -5l-5 5 5 5"
          stroke={color}
          fill="none"
          strokeWidth="2"
          transform={vertical ? "translate(25 0) rotate(90)" : undefined}
        />
      </g>
    )
  }
  function cancelPointer(e: PointerEvent<SVGSVGElement>) {
    const d = drag.current
    if (d?.id === e.pointerId) {
      drag.current = null
      onChange(d.original)
    }
  }
  const plastic = `M${joint} 54H573V210H${joint}V${y + drill}H${end}V${y - drill}H${joint}Z`
  return (
    <svg
      viewBox={`0 0 680 ${ruler + 28}`}
      className="w-full text-[19px] font-semibold tabular-nums select-none sm:text-[16px] [&_text]:pointer-events-none"
      textAnchor="middle"
      onPointerMove={(e) => {
        const d = drag.current
        if (!d || d.id !== e.pointerId) return
        const delta =
          ((d.key === "size" ? -e.clientY : e.clientX) - d.origin) / d.step
        change(d.key, d.start + delta)
      }}
      onPointerUp={(e) => {
        if (drag.current?.id === e.pointerId) drag.current = null
      }}
      onPointerCancel={cancelPointer}
      onLostPointerCapture={cancelPointer}
    >
      <defs>
        <Materials id={id} />
        <pattern
          id={id + "layers"}
          width="7"
          height="7"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(38)"
        >
          <path
            d="M0 0V7"
            stroke={primary}
            strokeOpacity=".2"
            strokeWidth="1.5"
          />
        </pattern>
      </defs>
      {show && (
        <>
          {p.panel > 0 && (
            <g
              data-drag="board"
              className="cursor-ew-resize touch-none"
              onPointerDown={(e) => start(e, "panel")}
            >
              <title>{t("dragPanel")}</title>
              <path
                d={`M${x} 54H${joint}V${y - r - 3}H${x}ZM${x} ${y + r + 3}H${joint}V210H${x}Z`}
                fill={`url(#${id}wood)`}
                stroke="#b78b52"
              />
              {joint - x > 98 && (
                <text x={(x + joint) / 2} y="75" fill="#6b401a">
                  {t("panel")}
                </text>
              )}
            </g>
          )}
          <path d={plastic} fill="var(--selection)" stroke={primary} />
          <path d={plastic} fill={`url(#${id}layers)`} />
          {573 - joint > 105 && drill < 53 && (
            <text
              x={(joint + 573) / 2}
              y="75"
              fill="var(--selection-foreground)"
            >
              {t("plastic")}
            </text>
          )}
          <path
            d={`M${joint} ${y - drill}H${end}V${y + drill}H${joint}`}
            stroke={primary}
            strokeDasharray="4 3"
            fill="var(--card)"
          />
          {insert && (
            <InsertBands
              id={id}
              x={joint}
              y={y}
              r={r}
              body={body}
              width={k * insert.length}
            />
          )}
          <path
            d={`M${x} 210V253M${joint} 210V253M${end} ${y + drill}V253`}
            stroke={muted}
            strokeDasharray="4 4"
          />
          {p.panel > 0 && (
            <Dimension
              a={x}
              b={joint}
              y={250}
              color={panel}
              label={formatMm(p.panel)}
            />
          )}
          <Dimension
            a={joint}
            b={end}
            y={250}
            color={primary}
            label={formatMm(depth, 4)}
          />
        </>
      )}
      <path
        d={`M${x} 35V${y - 1.76 * r}M${stop} 35V${y - r}M${stop} ${y - r}H592V${y + r}H${stop}`}
        stroke={primary}
        fill="none"
        strokeDasharray="4 4"
      />
      <g
        className="cursor-ew-resize touch-none"
        onPointerDown={(e) => start(e, "len")}
      >
        <rect x={x} y="0" width={length * k} height="50" fill="transparent" />
        <Dimension
          a={x}
          b={stop}
          y={32}
          color={primary}
          label={lengthText(length, imperial)}
        />
        <g transform={`translate(${x} ${y})`}>
          <Bolt thread={thread} length={length} k={k} />
        </g>
      </g>
      {show && issue && (
        <path
          d={`M${stop} ${y - r - 8}v${2 * r + 16}`}
          stroke="var(--destructive)"
          strokeWidth="3"
        />
      )}
      {handle("len", stop, 32)}
      {handle("size", 636, y)}
      {show && p.panel > 0 && handle("panel", joint, 202)}
      <g fill={muted} fontSize="13" fontWeight="500">
        <path d={`M${x} ${ruler}H570`} stroke={muted} />
        {Array.from({ length: Math.floor(490 / k) + 1 }, (_, i) => (
          <g key={i} transform={`translate(${x + i * k} ${ruler})`}>
            <path d={i % 5 ? "M0 0v-5" : "M0 0v-10"} stroke={muted} />
            {i % 5 === 0 && <text y="20">{i}</text>}
          </g>
        ))}
        <text x="600" y={ruler + 5}>
          mm
        </text>
      </g>
    </svg>
  )
}
