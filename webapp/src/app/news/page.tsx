"use client";

import { Newspaper, Search, RefreshCw, Settings as SettingsIcon, ExternalLink } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState, useMemo } from "react";
import { useKept } from "@/hooks/use-page-memory";
import { formatDistanceToNow } from "date-fns";
import { useDateFnsLocale } from "@/hooks/use-intl-locale";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/page-header";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { useFailedNewsSources, useNews, type NewsItem } from "@/hooks/use-news";
import { useNameList } from "@/hooks/use-name-list";
import { useKeyboardShortcuts, useSwipeNavigation } from "@/hooks";
import { NewsArticleSheet } from "@/components/news-article-sheet";

export default function NewsPage() {
  useKeyboardShortcuts();
  useSwipeNavigation();
  const t = useTranslations("news");
  const router = useRouter();
  const { data: news, isLoading, isFetching, error, refetch } = useNews();
  const failedSources = useFailedNewsSources();
  const names = useNameList();

  const [query, setQuery] = useKept("query", "");
  const [activeSource, setActiveSource] = useKept<string | null>("source", null);
  const [openArticle, setOpenArticle] = useState<NewsItem | null>(null);

  const sources = useMemo(() => {
    if (!news) return [];
    const set = new Map<string, string>();
    for (const n of news) set.set(n.source, n.sourceName);
    return Array.from(set.entries()).map(([id, name]) => ({ id, name }));
  }, [news]);

  const filtered = useMemo(() => {
    if (!news) return [];
    let out = news;
    if (activeSource) out = out.filter((n) => n.source === activeSource);
    if (query.trim()) {
      const q = query.trim().toLowerCase();
      out = out.filter(
        (n) =>
          n.title.toLowerCase().includes(q) ||
          (n.description?.toLowerCase().includes(q) ?? false),
      );
    }
    return out;
  }, [news, query, activeSource]);

  return (
    <main id="main-content" className="min-h-page p-4 md:p-8 relative safe-area-inset">
      <div className="fixed inset-0 bg-gradient-to-b from-background via-background to-month-primary/5 pointer-events-none" />

      <div className="relative z-10 max-w-3xl mx-auto pb-20">
        <PageHeader
          icon={Newspaper}
          title={t("title")}
          subtitle={t("subtitle")}
          backHref="/"
        />

        {/* Toolbar */}
        <div className="my-4 flex flex-wrap items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input
              type="search"
              placeholder={t("searchPlaceholder")}
              aria-label={t("searchPlaceholder")}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="h-12 rounded-2xl bg-card pl-10 text-base"
            />
          </div>
          <Button
            variant="outline"
            size="icon" className="size-11 rounded-full"
            onClick={() => refetch()}
            disabled={isFetching}
            aria-label={t("refresh")}
          >
            <RefreshCw className={`size-4 ${isFetching ? "animate-spin" : ""}`} />
          </Button>
          <Button asChild variant="outline" size="icon" className="size-11 rounded-full" aria-label={t("manageSources")}>
            <Link href="/settings/news">
              <SettingsIcon className="size-4" />
            </Link>
          </Button>
        </div>

        {/* Source pills */}
        {sources.length > 1 && (
          <div className="mb-4 flex flex-wrap gap-2">
            <Button
              aria-pressed={activeSource === null}
              variant={activeSource === null ? "default" : "outline"}
              className="h-auto min-h-11 max-w-full whitespace-normal rounded-full px-3 [overflow-wrap:anywhere]"
              onClick={() => setActiveSource(null)}
            >
              {t("allSources")}
            </Button>
            {sources.map((s) => (
              <Button
                key={s.id}
                aria-pressed={activeSource === s.id}
                variant={activeSource === s.id ? "default" : "outline"}
                className="h-auto min-h-11 max-w-full whitespace-normal rounded-full px-3 [overflow-wrap:anywhere]"
                onClick={() => setActiveSource(s.id)}
              >
                {s.name}
              </Button>
            ))}
          </div>
        )}

        {failedSources.length > 0 && (
          <p className="mb-4 text-sm text-muted-foreground [overflow-wrap:anywhere]" role="status" data-testid="news-failed-sources">
            {t("sourcesFailed", { names: names(failedSources) })}
          </p>
        )}

        {/* Articles */}
        {isLoading && (
          <div className="space-y-3">
            {[1, 2, 3, 4, 5].map((i) => (
              <Skeleton key={i} className="h-32" />
            ))}
          </div>
        )}

        {!isLoading && filtered.length === 0 && (
          /* A failed fetch leaves us with nothing to show, which used to
             read as "no headlines match the current filter" even when no
             filter was set. */
          error ? (
            <ErrorState message={t("loadFailed")} onRetry={() => refetch()} />
          ) : news && news.length === 0 ? (
            <EmptyState
              icon={Newspaper}
              title={t("emptyNoSources")}
              description={t("emptyNoSourcesHint")}
              action={{ label: t("chooseSources"), onClick: () => router.push("/settings/news") }}
            />
          ) : (
            <EmptyState
              icon={Search}
              title={t("emptyFiltered")}
              description={t("emptyFilteredHint")}
              onReset={() => {
                setQuery("");
                setActiveSource(null);
              }}
            />
          )
        )}

        {!isLoading && filtered.length > 0 && (
          <div className="space-y-3">
            {filtered.map((item) => (
              <NewsCard
                key={item.link}
                item={item}
                onOpen={() => setOpenArticle(item)}
              />
            ))}
          </div>
        )}
      </div>

      <NewsArticleSheet
        url={openArticle?.link ?? null}
        open={!!openArticle}
        onOpenChange={(o) => !o && setOpenArticle(null)}
        fallbackSourceName={openArticle?.sourceName}
      />
    </main>
  );
}

function NewsCard({
  item,
  onOpen,
}: {
  item: NewsItem;
  onOpen: () => void;
}) {
  const t = useTranslations("news");
  const dateLocale = useDateFnsLocale();
  const relativeDate = item.pubDate
    ? formatDistanceToNow(new Date(item.pubDate), {
        addSuffix: true,
        locale: dateLocale,
      })
    : "";

  return (
    <article
    >
      <Card className="flex items-center gap-1 p-2 transition-colors hover:bg-muted/30">
        <button
          type="button"
          className="flex min-w-0 flex-1 flex-col items-start gap-3 rounded-xl p-2 text-left min-[420px]:flex-row min-[420px]:items-center"
          aria-label={t("readArticle") + " · " + item.title}
          onClick={onOpen}
        >
          {item.image && (
            <img src={item.image} alt="" className="h-24 w-full shrink-0 rounded-xl bg-muted object-cover min-[420px]:size-16 sm:size-20" loading="lazy" />
          )}
          <span className="min-w-0 space-y-1">
            <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <Badge variant="outline" className="max-w-full whitespace-normal [overflow-wrap:anywhere]">{item.sourceName}</Badge>
              {relativeDate}
            </span>
            <span className="block font-semibold leading-snug [overflow-wrap:anywhere]">{item.title}</span>
            {item.description && <span className="hidden text-sm text-muted-foreground sm:line-clamp-1">{item.description}</span>}
          </span>
        </button>
        <a
          href={item.link}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-accent"
          aria-label={t("openOriginal") + " · " + item.title}
        >
          <ExternalLink className="size-4" />
        </a>
      </Card>
    </article>
  );
}
