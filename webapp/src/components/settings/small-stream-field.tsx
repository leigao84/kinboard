"use client";

import { useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { CircleAlert, CircleCheck, Equal, Loader2, Video } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { suggestSmallStream } from "@/lib/camera-small-stream";
import type { SmallStreamTest } from "@/lib/camera-test";
import { isPinRequired, relockSettings } from "@/lib/pin-session";
import { cn } from "@/lib/utils";
import type { CameraConfig } from "@/types/home-assistant";

type Problem = "address" | "small_stream" | "password_again" | "rate_limited" | "failed";
type Result = SmallStreamTest | { outcome: "problem"; problem: Problem };

/** Asks the server to try the small stream of a camera as the dialog has it now (api/cameras/test). */
async function askForTest(camera: Partial<CameraConfig>): Promise<Result | null> {
  try {
    const response = await fetch("/api/cameras/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ camera }),
    });
    if (response.ok) return (await response.json()) as SmallStreamTest;
    if (await isPinRequired(response)) {
      relockSettings();
      return null;
    }
    const body = (await response.json().catch(() => null)) as { error?: string; problem?: string } | null;
    const problem = body?.problem === "small_stream" ? "small_stream" : body?.error;
    return {
      outcome: "problem",
      problem: problem === "small_stream" || problem === "address" || problem === "password_again" || problem === "rate_limited" ? problem : "failed",
    };
  } catch {
    return { outcome: "problem", problem: "failed" };
  }
}

const BOX = "flex items-center gap-3 rounded-xl border p-3 text-sm";

/**
 * The optional small stream of a camera, with a suggestion where the maker's
 * addresses follow a pattern, and a test. The suggestion is only entered when
 * it is tapped, and saving works whatever the test said.
 */
export function SmallStreamField({
  large,
  named,
  value,
  onChange,
  show,
  cameraWith,
  children,
}: {
  /** The camera's own address as typed. */
  large: string;
  /** The camera plays a named go2rtc stream. */
  named: boolean;
  value: string;
  onChange: (value: string) => void;
  show: boolean;
  /** The camera as it would be saved, with this small stream. */
  cameraWith: (small: string) => Partial<CameraConfig>;
  children?: ReactNode;
}) {
  const t = useTranslations("settings.cameras");
  const [busy, setBusy] = useState(false);
  // A result counts for the camera it was asked for, not for one changed since.
  const [test, setTest] = useState<{ asked: string; result: Result } | null>(null);
  const suggestion = value ? null : suggestSmallStream(large);
  const result = test?.asked === JSON.stringify(cameraWith(value)) ? test.result : null;

  const run = async (small: string) => {
    const camera = cameraWith(small);
    setBusy(true);
    setTest(null);
    const found = await askForTest(camera);
    setBusy(false);
    setTest(found && { asked: JSON.stringify(camera), result: found });
  };
  const size = ({ width, height }: { width: number; height: number }) => `${width} × ${height}`;

  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor="small-stream-url">{t("smallStreamLabel")}</Label>
      <div className="flex gap-2">
        <Input
          id="small-stream-url"
          type={show ? "text" : "password"}
          autoComplete="off"
          placeholder={t(named ? "smallStreamPlaceholderNamed" : "smallStreamPlaceholder")}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="min-w-0 flex-1"
        />
        {value.trim() && (
          <Button type="button" variant="outline" className="h-11 md:h-12" disabled={busy} onClick={() => void run(value)}>
            {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
            {t("smallStreamTest")}
          </Button>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        {t("smallStreamHint")}
        {!value && !suggestion && large.trim() && ` ${t(named ? "smallStreamHintNamed" : "smallStreamHintFind")}`}
      </p>
      {children}
      {suggestion && (
        <div className={`${BOX} flex-wrap border-primary/40 bg-primary/[0.08]`} data-testid="small-stream-suggestion">
          <Video className="size-5 shrink-0 text-primary-strong" aria-hidden="true" />
          <div className="min-w-[12rem] flex-1">
            <p className="font-medium">{t(suggestion.maker === "hikvision" ? "smallStreamHikvision" : "smallStreamDahua")}</p>
            <p className="text-muted-foreground">
              {suggestion.channel ? t("smallStreamHikvisionText", suggestion.channel) : t("smallStreamDahuaText")}
            </p>
          </div>
          <Button
            type="button"
            className="h-auto min-h-11 w-full whitespace-normal sm:w-auto md:min-h-12"
            onClick={() => {
              onChange(suggestion.address);
              void run(suggestion.address);
            }}
          >
            {t("smallStreamAdopt")}
          </Button>
        </div>
      )}
      {result?.outcome === "ok" && (
        <div role="status" className={`${BOX} bg-muted/40`}>
          <img src={result.image} alt="" className="aspect-video w-28 shrink-0 rounded-lg object-cover" />
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-1.5 font-medium">
              <CircleCheck className="size-4 shrink-0 text-success" aria-hidden="true" />
              {t("smallStreamOk")}
            </p>
            <p className="text-muted-foreground">
              {result.large
                ? t("smallStreamOkSizes", { size: size(result.size), large: size(result.large) })
                : t("smallStreamOkSize", { size: size(result.size) })}
            </p>
          </div>
        </div>
      )}
      {result?.outcome === "none" && (
        <Finding icon={<CircleAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden="true" />} title={t("smallStreamNone")} text={t("smallStreamNoneText")} />
      )}
      {result?.outcome === "same" && (
        <Finding
          icon={<Equal className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />}
          title={t(size(result.size) === size(result.large) ? "smallStreamSame" : "smallStreamLarger")}
          text={
            size(result.size) === size(result.large)
              ? t("smallStreamSameText", { size: size(result.size) })
              : t("smallStreamLargerText", { size: size(result.size), large: size(result.large) })
          }
        />
      )}
      {result?.outcome === "problem" && (
        <Finding
          icon={<CircleAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden="true" />}
          title={t("smallStreamNotTested")}
          text={t(
            (
              {
                address: "smallStreamProblemAddress",
                small_stream: "errorSmallStream",
                password_again: "errorPasswordAgain",
                rate_limited: "smallStreamProblemLimit",
                failed: "smallStreamProblemFailed",
              } as const
            )[result.problem],
          )}
        />
      )}
    </div>
  );
}

function Finding({ icon, title, text }: { icon: ReactNode; title: string; text: string }) {
  return (
    <div role="status" className={cn(BOX, "items-start bg-muted/40")}>
      {icon}
      <div className="min-w-0 flex-1">
        <p className="font-medium">{title}</p>
        <p className="text-muted-foreground">{text}</p>
      </div>
    </div>
  );
}
