import type { SVGProps } from "react";
import { Loader2, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * The icon of a button that may be at work. It stays as it is for the first
 * half second, and only then a spinner turns in its place: most answers are
 * back before that, and a spinner that flashes up looks like a fault
 * (.busy-icon in globals.css).
 */
export function BusyIcon({ busy, icon: Icon, className, ...props }: { busy: boolean | undefined; icon: LucideIcon } & Omit<SVGProps<SVGSVGElement>, "ref">) {
  if (!busy) return <Icon className={className} aria-hidden="true" {...props} />;
  return (
    <span className="busy-icon">
      <Icon className={className} aria-hidden="true" {...props} />
      <Loader2 className={cn(className, "animate-spin")} aria-hidden="true" />
    </span>
  );
}
