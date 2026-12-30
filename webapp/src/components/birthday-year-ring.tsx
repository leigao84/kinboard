"use client";

import { useMemo, useRef, useState, useLayoutEffect } from "react";
import { useTranslations } from "next-intl";
import { format, getDayOfYear, startOfDay } from "date-fns";
import { personOn } from "@/lib/person-color";
import { isImageAvatar } from "@/components/person-avatar";
import { useDateFnsLocale } from "@/hooks/use-intl-locale";

interface BirthdayDot {
  id: string;
  name: string;
  date: Date;
  daysUntil: number;
  color: string;
  avatarUrl?: string | null;
}

interface BirthdayYearRingProps {
  birthdays: BirthdayDot[];
  size?: number;
  /** The family's today: where the marker sits and which month is current. */
  today: Date;
  /** Next-birthday person name for the center label. */
  nextName?: string;
  /** "wird 10" / "wird heute 10" for the next person; omit without a year. */
  nextTurns?: string;
  /** "Heute 🎉" / "Morgen" / "in 15 Tagen": the same words as the list's. */
  nextWhen?: string;
  /**
   * A month (0-11) was tapped: the page jumps to it in the list. With this,
   * each month label is a button named after the month and who is in it,
   * which is also the ring's text alternative.
   */
  onMonth?: (month: number) => void;
}

function dayToAngle(dayOfYear: number, daysInYear: number) {
  return (dayOfYear / daysInYear) * 360 - 90;
}

function angleToXY(angleDeg: number, radius: number, center: number) {
  const rad = (angleDeg * Math.PI) / 180;
  return {
    x: center + radius * Math.cos(rad),
    y: center + radius * Math.sin(rad),
  };
}

export function BirthdayYearRing({
  birthdays,
  size = 360,
  today: todayProp,
  nextName,
  nextTurns,
  nextWhen,
  onMonth,
}: BirthdayYearRingProps) {
  const t = useTranslations("components.birthdayYearRing");
  const dateLocale = useDateFnsLocale();
  const center = size / 2;
  // The month labels are counter-scaled below, so on a phone they occupy ~19
  // user units instead of ~13 and reach further in towards the ring than they
  // used to. At the old radii that swallowed the first letter of the months
  // sitting behind an avatar ("Feb." rendering as "eb."). Pulling the ring in
  // by 6 units and the labels out by 2 restores the clearance for the largest
  // corrected size while keeping the labels inside the viewBox.
  const ringRadius = size / 2 - 46;
  const labelRadius = size / 2 - 12;
  const avatarRadius = 13;

  // The month labels' size is divided by the scale the ring is drawn at, so
  // that it is the same on screen at every width. Text inside a viewBox is
  // drawn in user units and scaled with the rest of the drawing: the ring is
  // 360px on a wall or a desktop (scale 1.0) but about 0.71 of that on a phone,
  // where an 11px label would come out at 7.86px. The size stays in rem so it
  // still follows the "larger text" setting; only the correction factor is
  // computed here.
  const svgRef = useRef<SVGSVGElement>(null);
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => {
    const el = svgRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const w = el.getBoundingClientRect().width;
      if (w > 0) setScale(Math.min(1, Math.max(0.4, w / size)));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [size]);
  // Never shrink below the CSS size — only ever compensate for downscaling.
  const labelFontSize = `calc(0.8125rem / ${scale})`;
  // The next birthday = the smallest daysUntil among the supplied dots.
  const nextId = useMemo(() => {
    if (birthdays.length === 0) return null;
    return birthdays.reduce((min, b) => (b.daysUntil < min.daysUntil ? b : min), birthdays[0]).id;
  }, [birthdays]);

  const monthLabels = useMemo(
    () => Array.from({ length: 12 }, (_, i) => format(new Date(2000, i, 1), "MMM", { locale: dateLocale })),
    [dateLocale]
  );
  const monthNames = useMemo(
    () => Array.from({ length: 12 }, (_, i) => format(new Date(2000, i, 1), "MMMM", { locale: dateLocale })),
    [dateLocale]
  );
  // Who is in each month, for the month buttons' names.
  const namesByMonth = useMemo(() => {
    const out: string[][] = Array.from({ length: 12 }, () => []);
    for (const b of birthdays) out[b.date.getMonth()].push(b.name);
    return out;
  }, [birthdays]);

  const today = startOfDay(todayProp);
  const todayDayOfYear = getDayOfYear(today);
  const currentYear = today.getFullYear();
  const isLeapYear = new Date(currentYear, 1, 29).getDate() === 29;
  const daysInYear = isLeapYear ? 366 : 365;
  const currentMonth = today.getMonth();

  const todayAngle = dayToAngle(todayDayOfYear, daysInYear);

  // Twelve points of arithmetic, worked out on each render: not memoized,
  // because the year it depends on comes from a Date made in render, which
  // the compiler has to treat as changeable, so it could not keep a memo here.
  const monthTicks = monthLabels.map((label, i) => {
    const monthStart = new Date(currentYear, i, 1);
    const doy = getDayOfYear(monthStart);
    const angle = dayToAngle(doy, daysInYear);
    const tickStart = angleToXY(angle, ringRadius - 8, center);
    const tickEnd = angleToXY(angle, ringRadius + 8, center);
    const labelPos = angleToXY(angle, labelRadius, center);
    return { label, angle, tickStart, tickEnd, labelPos };
  });

  // Birthdays too close to draw side by side share one mark with a "+N", the
  // convention of the compact month strip on this page. A large family has
  // around fifty; one avatar each would stack six or more discs in the crowded
  // months, with only slivers left to see.
  //
  // Two marks can sit side by side only if their centres are at least one
  // diameter apart along the circumference, which is a fixed angle for a given
  // ring radius — so the threshold is derived, not guessed.
  const dots = useMemo(() => {
    const placed = birthdays
      .map((b) => {
        const doy = getDayOfYear(b.date);
        return { ...b, angle: dayToAngle(doy, daysInYear) };
      })
      .sort((a, b) => a.angle - b.angle);

    const minSeparation =
      (2 * Math.asin(Math.min(1, (avatarRadius + 2) / ringRadius)) * 180) / Math.PI;

    // Compare against the cluster's FIRST member, not its most recent one.
    // Chaining off the last member merges everything: with ~52 birthdays,
    // consecutive angles differ by ~7deg, each is within the ~17deg threshold of
    // the one before it, and the whole year collapses into a single cluster.
    const clusters: (typeof placed)[] = [];
    for (const b of placed) {
      const current = clusters[clusters.length - 1];
      if (current && b.angle - current[0].angle < minSeparation) current.push(b);
      else clusters.push([b]);
    }

    // The ring is a circle, so the last cluster and the first are neighbours
    // even though their angles are ~359deg apart. Without this, a birthday on
    // 31 Dec and one on 1 Jan render on top of each other — the single
    // remaining overlap after clustering.
    if (clusters.length > 1) {
      const first = clusters[0];
      const last = clusters[clusters.length - 1];
      if (360 - last[0].angle + first[0].angle < minSeparation) {
        first.unshift(...last);
        clusters.pop();
      }
    }

    return clusters.map((group) => {
      // The next birthday is the one the page is about, so it always represents
      // its cluster visually rather than being hidden behind an earlier one.
      const lead = group.find((g) => g.id === nextId) ?? group[0];
      // ...but POSITION comes from the cluster's first member, not the lead.
      // Cluster boundaries are computed from group[0], so rendering at the
      // lead's angle lets a cluster drift forward into the following one when
      // the next birthday happens to sit late within it — which reintroduced
      // exactly one overlapping pair after the clustering was in place.
      const angle = group[0].angle;
      return { ...lead, angle, pos: angleToXY(angle, ringRadius, center), extra: group.length - 1 };
    });
  }, [birthdays, daysInYear, ringRadius, center, avatarRadius, nextId]);

  return (
    <div className="flex items-center justify-center">
      <svg ref={svgRef} viewBox={`0 0 ${size} ${size}`} role="group" aria-label={t("ringLabel")} className="w-full h-auto overflow-visible">
        {/* Background ring */}
        <circle
          cx={center}
          cy={center}
          r={ringRadius}
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          className="text-border"
        />

        {/* Month tick marks and labels */}
        {monthTicks.map((tick, i) => (
          <g key={`month-${i}`}>
            <line
              x1={tick.tickStart.x}
              y1={tick.tickStart.y}
              x2={tick.tickEnd.x}
              y2={tick.tickEnd.y}
              stroke="currentColor"
              strokeWidth={1}
              className={i === currentMonth ? "text-primary/60" : "text-foreground/15"}
            />
            {onMonth ? (
              <g
                role="button"
                tabIndex={0}
                data-ring-month={i}
                aria-label={
                  namesByMonth[i].length > 0
                    ? t("monthButton", { month: monthNames[i], names: namesByMonth[i].join(", ") })
                    : t("monthButtonEmpty", { month: monthNames[i] })
                }
                className="cursor-pointer outline-none [&:focus-visible>circle]:stroke-ring"
                onClick={() => onMonth(i)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onMonth(i);
                  }
                }}
              >
                {/* A finger-sized target around the label; the ring shows on keyboard focus. */}
                <circle cx={tick.labelPos.x} cy={tick.labelPos.y} r={22 / scale} fill="transparent" stroke="transparent" strokeWidth={2} />
                <text
                  x={tick.labelPos.x}
                  y={tick.labelPos.y}
                  textAnchor="middle"
                  dominantBaseline="central"
                  style={{ fontSize: labelFontSize }}
                  className={`font-medium ${
                    i === currentMonth ? "fill-primary" : namesByMonth[i].length > 0 ? "fill-foreground/80" : "fill-muted-foreground/60"
                  }`}
                >
                  {tick.label}
                </text>
              </g>
            ) : (
              <text
                x={tick.labelPos.x}
                y={tick.labelPos.y}
                textAnchor="middle"
                dominantBaseline="central"
                style={{ fontSize: labelFontSize }}
                className={`font-medium ${
                  i === currentMonth ? "fill-primary" : "fill-muted-foreground/60"
                }`}
              >
                {tick.label}
              </text>
            )}
          </g>
        ))}

        {/* Today marker */}
        <line
          x1={angleToXY(todayAngle, ringRadius - 12, center).x}
          y1={angleToXY(todayAngle, ringRadius - 12, center).y}
          x2={angleToXY(todayAngle, ringRadius + 12, center).x}
          y2={angleToXY(todayAngle, ringRadius + 12, center).y}
          stroke="hsl(var(--primary))"
          strokeWidth={2}
          strokeLinecap="round"
          opacity={0.8}
        />

        {/* Birthday avatar marks */}
        {dots.map((dot) => {
          const isNext = dot.id === nextId;
          const hasImage = isImageAvatar(dot.avatarUrl);
          const clipId = `bday-clip-${dot.id}`;
          return (
            <g key={dot.id} aria-hidden="true">
              {/* Next-birthday highlight ring */}
              {isNext && (
                <circle
                  cx={dot.pos.x}
                  cy={dot.pos.y}
                  r={avatarRadius + 4}
                  fill="none"
                  stroke="hsl(var(--primary))"
                  strokeWidth={2.5}
                  opacity={0.9}
                />
              )}
              {/* Background contrast circle */}
              <circle
                cx={dot.pos.x}
                cy={dot.pos.y}
                r={avatarRadius + 1.5}
                fill="hsl(var(--background))"
              />
              {hasImage ? (
                <>
                  <clipPath id={clipId}>
                    <circle cx={dot.pos.x} cy={dot.pos.y} r={avatarRadius} />
                  </clipPath>
                  <image
                    href={dot.avatarUrl as string}
                    x={dot.pos.x - avatarRadius}
                    y={dot.pos.y - avatarRadius}
                    width={avatarRadius * 2}
                    height={avatarRadius * 2}
                    clipPath={`url(#${clipId})`}
                    preserveAspectRatio="xMidYMid slice"
                  />
                </>
              ) : (
                <>
                  <circle cx={dot.pos.x} cy={dot.pos.y} r={avatarRadius} fill={dot.color} />
                  <text
                    x={dot.pos.x}
                    y={dot.pos.y}
                    textAnchor="middle"
                    dominantBaseline="central"
                    className="text-2xs font-bold pointer-events-none"
                    fill={personOn(dot.color)}
                  >
                    {(dot.name.trim()[0] ?? "?").toUpperCase()}
                  </text>
                </>
              )}

              {/* "+N" for the birthdays this mark stands in for, so a dense
                  month reads as a count rather than a smear. */}
              {dot.extra > 0 && (
                <g className="pointer-events-none">
                  <circle
                    cx={dot.pos.x + avatarRadius * 0.85}
                    cy={dot.pos.y - avatarRadius * 0.85}
                    r={9}
                    fill="hsl(var(--background))"
                    stroke="hsl(var(--border))"
                  />
                  <text
                    x={dot.pos.x + avatarRadius * 0.85}
                    y={dot.pos.y - avatarRadius * 0.85}
                    textAnchor="middle"
                    dominantBaseline="central"
                    className="text-3xs font-bold"
                    fill="hsl(var(--foreground))"
                  >
                    +{dot.extra}
                  </text>
                </g>
              )}
            </g>
          );
        })}

        {/* Center text — next birthday, or fallback to count */}
        {nextName ? (
          <>
            <text
              x={center}
              y={center - 14}
              textAnchor="middle"
              style={{ fontSize: `calc(1.125rem / ${scale})` }}
              className="fill-foreground font-display font-medium"
            >
              {/* The inner circle holds about twenty letters. */}
              {nextName.length > 20 ? `${nextName.slice(0, 19).trimEnd()}…` : nextName}
            </text>
            {nextTurns && (
              <text
                x={center}
                y={center + 8}
                textAnchor="middle"
                style={{ fontSize: `calc(0.875rem / ${scale})` }}
                className="fill-primary font-medium"
              >
                {nextTurns}
              </text>
            )}
            {nextWhen && (
              <text
                x={center}
                y={center + 30}
                textAnchor="middle"
                style={{ fontSize: `calc(0.8125rem / ${scale})` }}
                className="fill-muted-foreground tabular-nums"
              >
                {nextWhen}
              </text>
            )}
          </>
        ) : (
          <>
            <text
              x={center}
              y={center - 8}
              textAnchor="middle"
              className="fill-foreground text-lg font-bold"
            >
              {birthdays.length}
            </text>
            <text
              x={center}
              y={center + 10}
              textAnchor="middle"
              className="fill-muted-foreground text-3xs"
            >
              {t("centerLabel")}
            </text>
          </>
        )}
      </svg>
    </div>
  );
}
