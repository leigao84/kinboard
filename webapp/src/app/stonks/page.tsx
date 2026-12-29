"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { LineChart } from "lucide-react";
import { useTickers } from "@/hooks/use-tickers";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/page-header";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { getDriver } from "@/plugins/stonks/drivers/registry";

export default function StonksPage() {
  const t = useTranslations("stonks");
  const router = useRouter();
  const { data: tickers = [], isPending, error, refetch } = useTickers();
  const [activeId, setActiveId] = useState<string | null>(null);


  if (isPending) {
    return (
      <main id="main-content" className="p-4 md:p-8 max-w-2xl mx-auto space-y-3">
        <Skeleton className="h-10 w-48" />
        <Skeleton className="h-32" />
        <Skeleton className="h-32" />
      </main>
    );
  }

  if (tickers.length === 0) {
    return (
      <main id="main-content" className="p-4 md:p-8 max-w-2xl mx-auto">
        <PageHeader backHref="/" className="mb-6" title={t("title")} icon={LineChart} />
        {/* A failed fetch also lands here with an empty list — offering
            "add your first ticker" would be the wrong thing to do. */}
        {error ? (
          <ErrorState onRetry={() => refetch()} />
        ) : (
          <EmptyState
            icon={LineChart}
            title={t("emptyState")}
            description={t("emptyDescription")}
            action={{ label: t("addFirst"), onClick: () => router.push("/settings/stonks") }}
          />
        )}
      </main>
    );
  }

  const active = tickers.find((tk) => tk.id === activeId) ?? tickers[0];
  const driver = getDriver("yahoo-finance");

  return (
    <main id="main-content" className="min-h-page p-4 md:p-8 max-w-7xl mx-auto space-y-6 safe-area-inset">
      <PageHeader backHref="/"
        title={t("title")}
        icon={LineChart}
        actions={
          <Button asChild variant="outline" size="sm">
            <Link href="/settings/stonks">{t("manage")}</Link>
          </Button>
        }
      />

      {driver ? (
        <div key={active.id}>
          <driver.Card ticker={active} />
        </div>
      ) : (
        <Card className="p-6">{t("driverMissing")}</Card>
      )}
      {tickers.length > 1 && (
        <Card className="space-y-3 p-4">
          <h2 className="font-display text-lg font-semibold">{t("watchlistTitle")}</h2>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
            {tickers.map(tk => (
              <Button
                key={tk.id}
                variant={active.id === tk.id ? "default" : "outline"}
                aria-pressed={active.id === tk.id}
                onClick={() => setActiveId(tk.id)}
                className="h-auto min-h-11 justify-start whitespace-normal text-left [overflow-wrap:anywhere]"
              >
                {tk.nickname ?? tk.symbol}
              </Button>
            ))}
          </div>
        </Card>
      )}
    </main>
  );
}
