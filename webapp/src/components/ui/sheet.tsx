"use client"

import * as React from "react"
import * as SheetPrimitive from "@radix-ui/react-dialog"
import { cva, type VariantProps } from "class-variance-authority"
import { X } from "lucide-react"

import { cn } from "@/lib/utils"
import { useReturnFocus } from "@/lib/return-focus"
import { CloseLabel } from "./close-label"

const Sheet = SheetPrimitive.Root

const SheetTrigger = SheetPrimitive.Trigger

const SheetClose = SheetPrimitive.Close

const SheetPortal = SheetPrimitive.Portal

const SheetOverlay = React.forwardRef<
  React.ElementRef<typeof SheetPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof SheetPrimitive.Overlay>
>(({ className, ...props }, ref) => (
  <SheetPrimitive.Overlay
    className={cn(
      "fixed inset-0 z-50 bg-black/80  data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0",
      className
    )}
    {...props}
    ref={ref}
  />
))
SheetOverlay.displayName = SheetPrimitive.Overlay.displayName

// The content itself, mounted only while the dialog is: focus goes back to the
// control that opened it, also without a trigger (lib/return-focus.ts).
const FocusReturningContent = React.forwardRef<
  React.ElementRef<typeof SheetPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof SheetPrimitive.Content>
>(({ onCloseAutoFocus, ...props }, ref) => (
  <SheetPrimitive.Content ref={ref} onCloseAutoFocus={useReturnFocus(onCloseAutoFocus)} {...props} />
))
FocusReturningContent.displayName = "FocusReturningContent"

// The panel is FULLY OPAQUE on purpose. It used to be a 95%-opacity background with
// backdrop-blur-xl — frosted glass, where the blur diffused whatever sat behind
// it. When the blur was removed (blur is banned on a wall display, see the
// eslint rule) the alpha was left behind at 98%, which is strictly worse than
// either: a sharp, undiffused ghost of the page bleeds through every modal in
// the app. If you are tempted to add alpha back here, add the blur back too or
// leave it alone.
const sheetVariants = cva(
  "fixed z-50 gap-4 border-border bg-background p-6 elev-lg duration-200 ease-out data-[state=open]:animate-in data-[state=closed]:animate-out",
  {
    variants: {
      side: {
        // Every side gets a ceiling and something to scroll with.
        //
        // A top or bottom sheet is pinned to its edge and grows away from it,
        // so content taller than the screen runs off the opposite edge, where
        // the scroll-locked page behind it cannot reach. Left and right are
        // already `h-full`, which clips instead of running off — same result,
        // the bottom of a long sheet is simply not there. Sheets that already
        // set their own `max-h` or `overflow` keep it: `cn` is tailwind-merge.
        //
        // `dvh` rather than `vh` so a phone's URL bar does not push the far
        // edge out of sight.
        //
        // A sheet pinned to the top, left or right starts under the live
        // safety banner, which sits above every sheet (safety-banner.tsx);
        // the variable is unset, so 0, when no alarm is going. Left and right
        // take their height from top and bottom rather than `h-full`.
        top: "inset-x-0 top-[var(--safety-banner-offset,0px)] max-h-[calc(100dvh-2rem-var(--safety-banner-offset,0px))] overflow-y-auto border-b data-[state=closed]:slide-out-to-top data-[state=open]:slide-in-from-top",
        //
        // A bottom sheet grows up towards that banner, so its ceiling stops
        // 1rem under the banner's lower edge (or under the top inset when no
        // alarm is going); a taller sheet scrolls instead of sliding beneath it.
        // A sheet with a lower cap of its own writes `min(<cap>, var(--bottom-sheet-ceiling))`
        // (globals.css): a bare `max-h-[80vh]` would replace this one, banner and all.
        bottom:
          "inset-x-0 bottom-0 max-h-[var(--bottom-sheet-ceiling)] overflow-y-auto border-t data-[state=closed]:slide-out-to-bottom data-[state=open]:slide-in-from-bottom",
        left: "inset-y-0 top-[var(--safety-banner-offset,0px)] left-0 w-3/4 overflow-y-auto border-r data-[state=closed]:slide-out-to-left data-[state=open]:slide-in-from-left sm:max-w-sm",
        right:
          "inset-y-0 top-[var(--safety-banner-offset,0px)] right-0 w-3/4 overflow-y-auto border-l data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right sm:max-w-sm",
        // Where the app's other windows are: from the bottom edge on a phone,
        // in the middle from `sm` on. Centred by its margins, not a transform,
        // so the opening animation has nothing to make up for.
        center: [
          "inset-x-0 bottom-0 max-h-[var(--bottom-sheet-ceiling)] overflow-y-auto rounded-t-2xl border-t",
          "sm:inset-0 sm:top-[var(--safety-banner-offset,0px)] sm:m-auto sm:h-fit sm:max-h-[calc(100dvh-2rem-var(--safety-banner-offset,0px))] sm:w-[calc(100vw-2rem)] sm:max-w-2xl sm:rounded-2xl sm:border",
          "max-sm:data-[state=open]:slide-in-from-bottom max-sm:data-[state=closed]:slide-out-to-bottom",
          "sm:data-[state=open]:fade-in-0 sm:data-[state=open]:zoom-in-95 sm:data-[state=closed]:fade-out-0 sm:data-[state=closed]:zoom-out-95",
        ],
      },
    },
    defaultVariants: {
      side: "right",
    },
  }
)

interface SheetContentProps
  extends React.ComponentPropsWithoutRef<typeof SheetPrimitive.Content>,
    VariantProps<typeof sheetVariants> {
  /** For a panel that leaves part of the page in use beside it: a lighter dimming. */
  overlayClassName?: string
}

const SheetContent = React.forwardRef<
  React.ElementRef<typeof SheetPrimitive.Content>,
  SheetContentProps
>(({ side = "right", className, overlayClassName, children, ...props }, ref) => (
  <SheetPortal>
    <SheetOverlay className={overlayClassName} />
    <FocusReturningContent
      ref={ref}
      className={cn(sheetVariants({ side }), className)}
      {...props}
    >
      {/* 44px minimum touch target — see the matching note in dialog.tsx. */}
      <SheetPrimitive.Close className="absolute right-2.5 top-2.5 inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg opacity-70 ring-offset-background transition-all hover:opacity-100 hover:bg-white/10 focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 disabled:pointer-events-none data-[state=open]:bg-secondary">
        <X className="h-5 w-5" />
        <CloseLabel />
      </SheetPrimitive.Close>
      {children}
    </FocusReturningContent>
  </SheetPortal>
))
SheetContent.displayName = SheetPrimitive.Content.displayName

const SheetHeader = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn(
      // Clears the close button's hit area (44px + inset); at pr-8 the tail of
      // a long title sat under it and tapping the title dismissed the sheet.
      "flex flex-col space-y-2 text-center sm:text-left pr-14",
      className
    )}
    {...props}
  />
)
SheetHeader.displayName = "SheetHeader"

const SheetFooter = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn(
      "flex flex-col-reverse sm:flex-row sm:justify-end sm:space-x-2",
      className
    )}
    {...props}
  />
)
SheetFooter.displayName = "SheetFooter"

const SheetTitle = React.forwardRef<
  React.ElementRef<typeof SheetPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof SheetPrimitive.Title>
>(({ className, ...props }, ref) => (
  <SheetPrimitive.Title
    ref={ref}
    className={cn("text-lg font-semibold text-foreground", className)}
    {...props}
  />
))
SheetTitle.displayName = SheetPrimitive.Title.displayName

const SheetDescription = React.forwardRef<
  React.ElementRef<typeof SheetPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof SheetPrimitive.Description>
>(({ className, ...props }, ref) => (
  <SheetPrimitive.Description
    ref={ref}
    className={cn("text-sm text-muted-foreground", className)}
    {...props}
  />
))
SheetDescription.displayName = SheetPrimitive.Description.displayName

export {
  Sheet,
  SheetPortal,
  SheetOverlay,
  SheetTrigger,
  SheetClose,
  SheetContent,
  SheetHeader,
  SheetFooter,
  SheetTitle,
  SheetDescription,
}
