"use client"

import * as React from "react"
import { cn } from "cn"
import { Slider as SliderPrimitive } from "radix-ui"

/** px that a finger moves before it is a drag and not a tap. */
const TOUCH_SLOP = 6

/**
 * A finger that lands on the slider may only want to scroll the page. The slider waits: it takes a sideways drag or a
 * tap, and leaves an up or down swipe to the browser.
 */
function useTouchIntent({ onPointerDown, onPointerMove, onPointerUp, onPointerCancel }: Pick<RootProps, "onPointerDown" | "onPointerMove" | "onPointerUp" | "onPointerCancel">) {
  const root = React.useRef<HTMLSpanElement>(null)
  const waiting = React.useRef<{ id: number; x: number; y: number; target: Element } | null>(null)
  const sliding = React.useRef(false)
  const replaying = React.useRef(false)

  React.useEffect(() => {
    const element = root.current
    // Once a drag has begun, a curve in its path must not turn it into a scroll.
    const hold = (event: TouchEvent) => {
      if (sliding.current && event.cancelable) event.preventDefault()
    }
    element?.addEventListener("touchmove", hold, { passive: false })
    return () => element?.removeEventListener("touchmove", hold)
  }, [])

  /** Hands the slider an event that it did not get to see. */
  const replay = (type: string, target: Element, { pointerId, clientX, clientY }: React.PointerEvent) => {
    replaying.current = true
    target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId, pointerType: "touch", isPrimary: true, clientX, clientY, buttons: type === "pointerup" ? 0 : 1 }))
    replaying.current = false
  }

  return {
    ref: root,
    onPointerDown: (event: React.PointerEvent<HTMLSpanElement>) => {
      if (event.pointerType !== "touch" || replaying.current) return onPointerDown?.(event)
      waiting.current = { id: event.pointerId, x: event.clientX, y: event.clientY, target: event.target as Element }
      event.preventDefault()
    },
    onPointerMove: (event: React.PointerEvent<HTMLSpanElement>) => {
      const from = waiting.current
      if (from?.id !== event.pointerId) return onPointerMove?.(event)
      event.preventDefault()
      const across = Math.abs(event.clientX - from.x)
      if (across < TOUCH_SLOP || across < Math.abs(event.clientY - from.y)) return
      waiting.current = null
      sliding.current = true
      replay("pointerdown", from.target, event)
    },
    onPointerUp: (event: React.PointerEvent<HTMLSpanElement>) => {
      const from = waiting.current
      if (from?.id !== event.pointerId || replaying.current) {
        sliding.current = false
        return onPointerUp?.(event)
      }
      event.preventDefault()
      waiting.current = null
      if (Math.hypot(event.clientX - from.x, event.clientY - from.y) >= TOUCH_SLOP) return
      replay("pointerdown", from.target, event)
      replay("pointerup", from.target, event)
    },
    onPointerCancel: (event: React.PointerEvent<HTMLSpanElement>) => {
      sliding.current = false
      if (waiting.current?.id === event.pointerId) waiting.current = null
      else onPointerCancel?.(event)
    },
  }
}

type RootProps = React.ComponentProps<typeof SliderPrimitive.Root>

function Slider({
  className,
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

  const touch = useTouchIntent({ onPointerDown, onPointerMove, onPointerUp, onPointerCancel })

  return (
    <SliderPrimitive.Root
      data-slot="slider"
      defaultValue={defaultValue}
      value={value}
      min={min}
      max={max}
      className={cn(
        "relative flex w-full touch-none items-center data-horizontal:touch-pan-y data-horizontal:h-4 select-none data-disabled:opacity-50 data-vertical:h-full data-vertical:min-h-40 data-vertical:w-auto data-vertical:flex-col",
        className
      )}
      {...props}
      {...touch}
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
          className="relative block size-4 shrink-0 rounded-full border-2 border-primary bg-background shadow-xs ring-ring/35 transition-[color,box-shadow] select-none after:absolute after:-inset-1 hover:ring-3 focus-visible:ring-3 focus-visible:outline-hidden active:ring-3 disabled:pointer-events-none disabled:opacity-50"
        />
      ))}
    </SliderPrimitive.Root>
  )
}

export { Slider }
