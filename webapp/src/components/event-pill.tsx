import { type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { personStrongTint, personText } from "@/lib/person-color";
import { MarqueeText } from "@/components/marquee-text";

export interface EventPillProps {
  title: string;
  color: string;
  /** Optional leading icon, e.g. Trash2 for garbage events (rendered 10px). */
  icon?: LucideIcon;
  /** "pill" = dense calendar-cell chip. "agenda" = mobile card w/ left border. */
  variant?: "pill" | "agenda";
  /** Agenda mode: time shown mono before the title. */
  time?: string;
  className?: string;
}

export function EventPill({
  title,
  color,
  icon: Icon,
  variant = "pill",
  time,
  className,
}: EventPillProps) {
  if (variant === "agenda") {
    return (
      <div
        className={cn(
          "flex items-center gap-3 rounded-xl border border-border bg-card px-4 py-2.5 elev-sm",
          className
        )}
        style={{ borderLeft: `4px solid ${color}` }}
      >
        {time && (
          <span
            className="shrink-0 text-sm font-bold tabular-nums"
            style={{ color: personText(color) }}
          >
            {time}
          </span>
        )}
        {Icon && <Icon className="size-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />}
        <MarqueeText text={title} className="min-w-0 flex-1 text-sm font-medium" />
      </div>
    );
  }

  // Size and height come from --event-pill-size / --event-pill-min-h so the
  // month grid has a single density lever, big enough for a wall and for a
  // finger (see globals.css).
  return (
    <span
      className={cn(
        // Tight horizontal padding and icon gap: the type is large enough for a
        // wall, and at px-1.5 ordinary titles clip ("Family movie night" needs
        // 118px and has 115). This buys back about 6px.
        "flex items-center gap-0.5 truncate rounded-sm px-1 py-0.5 font-semibold",
        className
      )}
      style={{
        backgroundColor: personStrongTint(color),
        color: personText(color),
        fontSize: "var(--event-pill-size)",
        minHeight: "var(--event-pill-min-h)",
      }}
    >
      {Icon && <Icon className="size-[1em] shrink-0" strokeWidth={1.75} aria-hidden="true" />}
      <span className="truncate">{title}</span>
    </span>
  );
}
