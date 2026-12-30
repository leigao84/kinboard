"use client"

import * as React from "react"
import * as ToggleGroupPrimitive from "@radix-ui/react-toggle-group"

import { cn } from "@/lib/utils"

/**
 * A single-select control that switches what is shown elsewhere on the page:
 * pick a vehicle, a ticker, a period, month-or-week.
 *
 * It is a group of toggle buttons, not Radix Tabs. The ARIA tab role is a
 * promise that the tab owns a tabpanel, and Radix emits
 * `aria-controls="…-content-<value>"` on every trigger to keep it. The content
 * of these controls lives elsewhere in the page, so every trigger would point
 * at an element that does not exist, and a screen reader following the
 * reference would land nowhere.
 *
 * Radix's ToggleGroup gives the same roving focus and arrow-key movement,
 * exposes state as `aria-pressed`, and makes no claim about a panel. The
 * styling is that of ui/tabs.tsx, so the two look alike.
 */

const SegmentedControl = React.forwardRef<
  React.ElementRef<typeof ToggleGroupPrimitive.Root>,
  Omit<
    React.ComponentPropsWithoutRef<typeof ToggleGroupPrimitive.Root>,
    "type" | "onValueChange" | "value" | "defaultValue"
  > & {
    value: string
    defaultValue?: string
    onValueChange?: (value: string) => void
  }
>(({ className, value, onValueChange, ...props }, ref) => (
  <ToggleGroupPrimitive.Root
    ref={ref}
    type="single"
    value={value}
    // ToggleGroup lets you press the active item again to clear the selection.
    // A "which vehicle am I looking at" control has no empty state, so an
    // unset value is dropped rather than passed on.
    onValueChange={(v) => { if (v) onValueChange?.(v) }}
    className={cn(
      "inline-flex h-10 items-center justify-center rounded-md bg-muted p-1 text-muted-foreground",
      className
    )}
    {...props}
  />
))
SegmentedControl.displayName = "SegmentedControl"

const SegmentedControlItem = React.forwardRef<
  React.ElementRef<typeof ToggleGroupPrimitive.Item>,
  React.ComponentPropsWithoutRef<typeof ToggleGroupPrimitive.Item>
>(({ className, ...props }, ref) => (
  <ToggleGroupPrimitive.Item
    ref={ref}
    className={cn(
      "inline-flex items-center justify-center whitespace-nowrap rounded-md px-3 py-1.5 text-sm font-medium ring-offset-background transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 data-[state=on]:bg-card data-[state=on]:text-foreground data-[state=on]:elev-sm",
      className
    )}
    {...props}
  />
))
SegmentedControlItem.displayName = "SegmentedControlItem"

export { SegmentedControl, SegmentedControlItem }
