import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Text that takes the room of the widest of `widest`, whatever it says now:
 * what is fitted to a box, or sets a panel's width, then keeps its size when
 * a live value gets longer or shorter. The alternatives are drawn from an
 * attribute, so they are in neither the text nor the accessibility tree.
 */
export function SteadyText({ widest, className, children }: { widest: readonly string[]; className?: string; children?: ReactNode }) {
  return (
    <span className={cn("inline-grid whitespace-nowrap [&>*]:[grid-area:1/1]", className)}>
      {widest.map((text) => (
        <span key={text} aria-hidden="true" data-widest={text} className="invisible after:content-[attr(data-widest)]" />
      ))}
      <span>{children}</span>
    </span>
  );
}
