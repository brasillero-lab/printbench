import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"
import { Slot } from "radix-ui"

const buttonVariants = cva(
  "group/button inline-flex shrink-0 items-center justify-center rounded-md border border-transparent bg-clip-padding text-xs/relaxed font-medium whitespace-nowrap transition-[color,background-color,border-color,box-shadow,translate] outline-none select-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 active:not-aria-[haspopup]:not-aria-disabled:translate-y-px disabled:pointer-events-none disabled:opacity-50 aria-disabled:not-focus-visible:opacity-50 aria-invalid:border-destructive aria-invalid:ring-2 aria-invalid:ring-destructive/20 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-primary-hover",
        outline:
          "border-border bg-card hover:bg-accent hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_5%)] aria-expanded:bg-secondary aria-expanded:text-secondary-foreground",
        ghost:
          "hover:bg-accent hover:text-accent-foreground aria-expanded:bg-muted aria-expanded:text-foreground dark:hover:bg-muted/50",
        destructive:
          "bg-destructive/10 text-destructive hover:bg-destructive/20 focus-visible:border-destructive/40 focus-visible:ring-destructive/20 dark:bg-destructive/20 dark:hover:bg-destructive/30 dark:focus-visible:ring-destructive/40",
        link: "text-primary underline-offset-4 hover:underline",
      },
      size: {
        default:
          "h-control gap-1.5 px-3 text-(length:--text-control)/4.5 has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3.5",
        xs: "h-6 gap-1 rounded-sm px-2 text-xs has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-2.5",
        sm: "h-7 gap-1 px-2 text-xs has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3",
        lg: "h-action gap-2 px-4 text-sm has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2 [&_svg:not([class*='size-'])]:size-4",
        icon: "size-control [&_svg:not([class*='size-'])]:size-3.5",
        "icon-xs": "size-6 rounded-sm [&_svg:not([class*='size-'])]:size-2.5",
        "icon-sm": "size-7 [&_svg:not([class*='size-'])]:size-3",
        "icon-lg": "size-action [&_svg:not([class*='size-'])]:size-4",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

const stop = (e: React.SyntheticEvent) => e.stopPropagation()
const cancel = (e: React.SyntheticEvent) => {
  e.preventDefault()
  e.stopPropagation()
}
const blockedPress = new WeakMap<HTMLButtonElement, number>()

// On the way down the tree, before the handlers of a menu that opens from the button.
function workHandlers(busy: boolean | undefined, props: React.ComponentProps<"button">) {
  if (busy === undefined) return
  return {
    ...(busy && { "aria-disabled": true }),
    onPointerDownCapture(e: React.PointerEvent<HTMLButtonElement>) {
      if (busy) {
        blockedPress.set(e.currentTarget, e.pointerId)
        stop(e)
      } else {
        blockedPress.delete(e.currentTarget)
        props.onPointerDownCapture?.(e)
      }
    },
    onPointerCancelCapture(e: React.PointerEvent<HTMLButtonElement>) {
      if (blockedPress.get(e.currentTarget) === e.pointerId) blockedPress.delete(e.currentTarget)
      props.onPointerCancelCapture?.(e)
    },
    onClickCapture(e: React.MouseEvent<HTMLButtonElement>) {
      // A press can outlast the job. Keyboard clicks have no pointer.
      const pointer = blockedPress.get(e.currentTarget)
      const held = e.detail > 0 && pointer !== undefined && (!("pointerId" in e.nativeEvent) || e.nativeEvent.pointerId === pointer)
      if (held) blockedPress.delete(e.currentTarget)
      if (busy || held) cancel(e)
      else props.onClickCapture?.(e)
    },
    onKeyDownCapture(e: React.KeyboardEvent<HTMLButtonElement>) {
      // A held Enter would start the work again each time it ends.
      if (e.key === "Enter" && (busy || e.repeat)) cancel(e)
      else if (busy && e.key === " ") cancel(e)
      // Opens a menu, and scrolls the page when there is none.
      else if (busy && e.key === "ArrowDown") stop(e)
      else props.onKeyDownCapture?.(e)
    },
  }
}

function Button({
  className,
  variant = "default",
  size = "default",
  asChild = false,
  busy,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
    /** For a button that starts work: whether it runs. Meanwhile it is off but keeps the focus, which a disabled button would drop. */
    busy?: boolean
  }) {
  const handlers = workHandlers(busy, props)
  const Comp = asChild ? Slot.Root : "button"

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
      {...handlers}
    />
  )
}

export { Button, buttonVariants }
