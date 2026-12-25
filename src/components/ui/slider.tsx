"use client"

import * as React from "react"
import { flushSync } from "react-dom"
import { cn } from "cn"
import { Slider as SliderPrimitive } from "radix-ui"

/** px sideways that turn a touch into a drag. */
const DRAG = 6
/** px up or down that turn it into a scroll. */
const SCROLL = 6
/** px between where a tap lands and where it lifts. */
const TAP = 10
/** px that a finger on the thumb moves to nudge it. */
const NUDGE = 3

interface Gesture {
  id: number
  x: number
  y: number
  target: Element
  phase: "waiting" | "sliding" | "scrolling"
}

/**
 * A finger that lands on the slider may only want to scroll the page. The slider waits: it takes a sideways drag or a
 * tap, and leaves an up or down swipe to the browser. One finger at a time, and what it began as is what it stays.
 */
function useTouchIntent(
  vertical: boolean,
  { onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onLostPointerCapture }: Pick<RootProps, "onPointerDown" | "onPointerMove" | "onPointerUp" | "onPointerCancel" | "onLostPointerCapture">
) {
  const root = React.useRef<HTMLSpanElement>(null)
  const gesture = React.useRef<Gesture | null>(null)
  const replaying = React.useRef(false)
  const [held, setHeld] = React.useState(false)

  React.useEffect(() => {
    const element = root.current
    // Once a drag has begun, a curve in its path must not turn it into a scroll.
    const hold = (event: TouchEvent) => {
      if (gesture.current?.phase === "sliding" && event.cancelable) event.preventDefault()
    }
    element?.addEventListener("touchmove", hold, { passive: false })
    return () => element?.removeEventListener("touchmove", hold)
  }, [])

  /** Hands the slider an event that it did not get to see. */
  const replay = (type: string, target: Element, { pointerId, pointerType, clientX, clientY }: React.PointerEvent) => {
    replaying.current = true
    target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId, pointerType, isPrimary: true, clientX, clientY, buttons: type === "pointerup" ? 0 : 1 }))
    replaying.current = false
  }
  const direct = (event: React.PointerEvent) => vertical || replaying.current || event.pointerType === "mouse"
  const own = (event: React.PointerEvent) => (gesture.current?.id === event.pointerId ? gesture.current : null)

  return {
    root,
    held,
    handlers: {
      onPointerDown: (event: React.PointerEvent<HTMLSpanElement>) => {
        if (direct(event)) return onPointerDown?.(event)
        event.preventDefault()
        const target = event.target as Element
        // A pen is not captured by itself, and lifting it elsewhere would leave its gesture open.
        target.setPointerCapture(event.pointerId)
        if (event.isPrimary) gesture.current = null
        gesture.current ??= { id: event.pointerId, x: event.clientX, y: event.clientY, target, phase: "waiting" }
      },
      onPointerMove: (event: React.PointerEvent<HTMLSpanElement>) => {
        const g = own(event)
        if (direct(event) || g?.phase === "sliding") return onPointerMove?.(event)
        event.preventDefault()
        if (g?.phase !== "waiting") return
        const across = Math.abs(event.clientX - g.x)
        const along = Math.abs(event.clientY - g.y)
        if (across >= DRAG && across >= along) {
          g.phase = "sliding"
          setHeld(true)
          replay("pointerdown", g.target, event)
          replay("pointermove", g.target, event)
        } else if (along >= SCROLL) g.phase = "scrolling"
      },
      onPointerUp: (event: React.PointerEvent<HTMLSpanElement>) => {
        if (direct(event)) return onPointerUp?.(event)
        const g = own(event)
        if (g) {
          gesture.current = null
          setHeld(false)
        }
        if (g?.phase === "sliding") return onPointerUp?.(event)
        event.preventDefault()
        const across = event.clientX - (g?.x ?? 0)
        const along = event.clientY - (g?.y ?? 0)
        if (g?.phase !== "waiting" || Math.hypot(across, along) > TAP) return
        // The slider compares the value before and after, so the first change has to be in place.
        flushSync(() => replay("pointerdown", g.target, event))
        if (Math.abs(across) >= NUDGE && Math.abs(across) > Math.abs(along)) replay("pointermove", g.target, event)
        replay("pointerup", g.target, event)
      },
      onPointerCancel: (event: React.PointerEvent<HTMLSpanElement>) => {
        const g = own(event)
        if (g) {
          gesture.current = null
          setHeld(false)
        }
        if (direct(event) || g?.phase === "sliding") onPointerCancel?.(event)
      },
      onLostPointerCapture: (event: React.PointerEvent<HTMLSpanElement>) => {
        // Another finger lifting does not end the drag of this one.
        if (!gesture.current || own(event)) onLostPointerCapture?.(event)
      },
    },
  }
}

type RootProps = React.ComponentProps<typeof SliderPrimitive.Root>

function Slider({
  ref,
  className,
  orientation,
  defaultValue,
  value,
  min = 0,
  max = 100,
  thumbLabel,
  thumbDescribedBy,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
  onLostPointerCapture,
  ...props
}: RootProps & {
  thumbLabel?: string
  thumbDescribedBy?: string
}) {
  const _values = React.useMemo(
    () =>
      Array.isArray(value)
        ? value
        : Array.isArray(defaultValue)
          ? defaultValue
          : [min, max],
    [value, defaultValue, min, max]
  )

  const { root, held, handlers } = useTouchIntent(orientation === "vertical", { onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onLostPointerCapture })
  React.useImperativeHandle(ref, () => root.current!)

  return (
    <SliderPrimitive.Root
      ref={root}
      data-slot="slider"
      data-held={held || undefined}
      orientation={orientation}
      defaultValue={defaultValue}
      value={value}
      min={min}
      max={max}
      className={cn(
        "group/slider relative flex w-full touch-none items-center data-horizontal:[touch-action:pan-y_pinch-zoom] data-horizontal:h-4 select-none data-disabled:opacity-50 data-vertical:h-full data-vertical:min-h-40 data-vertical:w-auto data-vertical:flex-col",
        className
      )}
      {...props}
      {...handlers}
    >
      <SliderPrimitive.Track
        data-slot="slider-track"
        className="relative grow overflow-hidden rounded-full bg-track data-horizontal:h-1 data-horizontal:w-full data-vertical:h-full data-vertical:w-1.5"
      >
        <SliderPrimitive.Range
          data-slot="slider-range"
          className="absolute bg-primary select-none data-horizontal:h-full data-vertical:w-full"
        />
      </SliderPrimitive.Track>
      {Array.from({ length: _values.length }, (_, index) => (
        <SliderPrimitive.Thumb
          data-slot="slider-thumb"
          aria-label={thumbLabel}
          aria-describedby={thumbDescribedBy}
          key={index}
          className="relative block size-4 shrink-0 rounded-full border-2 border-primary bg-background shadow-xs ring-ring/35 transition-[color,box-shadow] select-none after:absolute after:-inset-1 hover:ring-3 focus-visible:ring-3 focus-visible:outline-hidden active:ring-3 group-data-held/slider:ring-3 disabled:pointer-events-none disabled:opacity-50"
        />
      ))}
    </SliderPrimitive.Root>
  )
}

export { Slider }
