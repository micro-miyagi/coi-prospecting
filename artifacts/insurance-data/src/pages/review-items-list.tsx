import { useMemo, useState } from 'react';
import { Link } from 'wouter';
import {
  AlertCircle,
  ArrowUpRight,
  ClipboardCheck,
  Inbox,
  Search,
  SlidersHorizontal,
} from 'lucide-react';
import {
  getListReviewItemsQueryKey,
  useListReviewItems,
} from '@workspace/api-client-react';
import type { ReviewItem } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

const statusOptions = ['Open', 'Approved', 'Rejected', 'Resolved'] as const;
type StatusFilter = (typeof statusOptions)[number];

function dateLabel(value: string | null | undefined) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}

function statusClass(status: ReviewItem['status']) {
  if (status === 'Open') return 'border-accent/60 bg-accent/20 text-primary';
  if (status === 'Approved' || status === 'Resolved') {
    return 'border-chart-3/30 bg-chart-3/10 text-chart-3';
  }
  return 'border-destructive/25 bg-destructive/8 text-destructive';
}

function ReviewItemSkeleton() {
  return (
    <div className="space-y-2" data-testid="loading-review-items">
      {[1, 2, 3, 4].map((item) => (
        <div
          key={item}
          className="grid animate-pulse gap-3 rounded-md border border-border/70 bg-card px-5 py-4 md:grid-cols-[1.4fr_1fr_130px_120px_24px] md:items-center"
        >
          <div className="space-y-2">
            <div className="h-3 w-3/5 rounded bg-muted" />
            <div className="h-2.5 w-2/5 rounded bg-muted" />
          </div>
          <div className="h-3 w-2/3 rounded bg-muted" />
          <div className="h-3 w-3/5 rounded bg-muted" />
          <div className="h-6 w-20 rounded-full bg-muted" />
          <div className="h-4 w-4 rounded bg-muted" />
        </div>
      ))}
    </div>
  );
}

export default function ReviewItemsList() {
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | StatusFilter>('Open');
  const [reviewTypeFilter, setReviewTypeFilter] = useState('all');
  const params = useMemo(
    () => ({
      status:
        statusFilter === 'all' ? undefined : (statusFilter as ReviewItem['status']),
      reviewType: reviewTypeFilter === 'all' ? undefined : reviewTypeFilter,
    }),
    [reviewTypeFilter, statusFilter],
  );
  const {
    data: reviewItems,
    isLoading,
    isError,
    refetch,
  } = useListReviewItems(params, {
    query: { queryKey: getListReviewItemsQueryKey(params) },
  });
  const itemList = reviewItems ?? [];
  const reviewTypes = useMemo(
    () => Array.from(new Set(itemList.map((item) => item.reviewType))).sort(),
    [itemList],
  );
  const filteredItems = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    if (!normalizedQuery) return itemList;
    return itemList.filter((item) =>
      [
        item.id,
        item.reviewType,
        item.summary,
        item.idempotencyKey,
        item.processingJobId,
        item.relatedRecordType,
        item.relatedRecordId,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(normalizedQuery),
    );
  }, [itemList, query]);
  const openCount = itemList.filter((item) => item.status === 'Open').length;
  const otherCount = itemList.length - openCount;
  const hasFilters =
    query.length > 0 || statusFilter !== 'Open' || reviewTypeFilter !== 'all';

  return (
    <div className="app-grid min-h-[100dvh]">
      <div className="mx-auto max-w-[1380px] px-5 py-8 sm:px-8 lg:px-12 lg:py-11">
        <div className="animate-rise-in">
          <div
            className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.16em] text-muted-foreground"
            data-testid="text-review-items-breadcrumb"
          >
            <span>Workspace</span>
            <span className="text-accent-foreground/45">/</span>
            <span className="text-primary">Review queue</span>
          </div>
          <div className="mt-7 flex flex-col justify-between gap-6 lg:flex-row lg:items-end">
            <div>
              <div className="flex items-center gap-3">
                <span className="flex h-9 w-9 items-center justify-center rounded-lg border border-accent/55 bg-accent/20 text-primary">
                  <ClipboardCheck size={19} strokeWidth={1.8} />
                </span>
                <p className="font-mono text-[11px] uppercase tracking-[0.17em] text-primary/70">
                  Shared review queue
                </p>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <h1
                  className="font-serif text-[clamp(2.2rem,5vw,3.55rem)] leading-[0.98] tracking-[-0.045em]"
                  data-testid="heading-review-items"
                >
                  Review items
                </h1>
                <span className="rounded-full border border-border bg-card/70 px-2.5 py-1 font-mono text-[9px] uppercase tracking-[0.12em] text-muted-foreground">
                  Read only
                </span>
              </div>
              <p className="mt-3 max-w-[610px] text-[15px] leading-6 text-muted-foreground">
                Inspect proposed data changes from processing jobs before any
                downstream decision is made.
              </p>
            </div>
            <div className="rounded-md border border-accent/45 bg-accent/10 px-4 py-3 lg:min-w-[220px]">
              <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
                Queue posture
              </p>
              <p className="mt-1 text-sm font-semibold text-primary">
                {isLoading ? 'Reading queue…' : `${openCount} open for review`}
              </p>
              <p className="mt-1 text-[11px] text-muted-foreground">
                No approval actions available here
              </p>
            </div>
          </div>
        </div>

        <div className="mt-9 grid gap-3 border-y border-border/75 py-4 sm:grid-cols-3 sm:gap-0 sm:divide-x sm:divide-border/75 animate-rise-in delay-1">
          <div className="px-1 sm:px-5 sm:first:pl-0">
            <p className="font-mono text-[10px] uppercase tracking-[0.15em] text-muted-foreground">
              Items in view
            </p>
            <p
              className="mt-1 font-serif text-[27px] leading-none tracking-[-0.03em]"
              data-testid="text-total-review-items"
            >
              {isLoading ? '—' : itemList.length}
            </p>
          </div>
          <div className="px-1 sm:px-5">
            <p className="font-mono text-[10px] uppercase tracking-[0.15em] text-muted-foreground">
              Open
            </p>
            <p
              className="mt-1 font-serif text-[27px] leading-none tracking-[-0.03em] text-primary"
              data-testid="text-open-review-items"
            >
              {isLoading ? '—' : openCount}
            </p>
          </div>
          <div className="px-1 sm:px-5">
            <p className="font-mono text-[10px] uppercase tracking-[0.15em] text-muted-foreground">
              Other statuses
            </p>
            <p
              className="mt-1 font-serif text-[27px] leading-none tracking-[-0.03em]"
              data-testid="text-other-review-items"
            >
              {isLoading ? '—' : otherCount}
            </p>
          </div>
        </div>

        <div className="mt-7 flex flex-col gap-3 animate-rise-in delay-2 lg:flex-row lg:items-center lg:justify-between">
          <div className="relative w-full lg:max-w-[430px]">
            <Search
              size={16}
              className="pointer-events-none absolute left-3.5 top-3 text-muted-foreground"
            />
            <Input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="h-10 rounded-md border-border/90 bg-card/70 pl-10 shadow-none"
              placeholder="Search ID, summary, job or related record"
              data-testid="input-search-review-items"
            />
          </div>
          <div className="grid grid-cols-2 gap-2 sm:flex">
            <div className="relative">
              <SlidersHorizontal
                size={14}
                className="pointer-events-none absolute left-3 top-3 text-muted-foreground"
              />
              <select
                value={statusFilter}
                onChange={(event) =>
                  setStatusFilter(event.target.value as 'all' | StatusFilter)
                }
                className="h-10 w-full appearance-none rounded-md border border-border/90 bg-card/70 pl-9 pr-3 text-xs text-foreground outline-none focus:border-ring focus:ring-2 focus:ring-ring/30 sm:w-[150px]"
                data-testid="select-filter-review-status"
              >
                <option value="all">All statuses</option>
                {statusOptions.map((status) => (
                  <option value={status} key={status}>
                    {status}
                  </option>
                ))}
              </select>
            </div>
            <select
              value={reviewTypeFilter}
              onChange={(event) => setReviewTypeFilter(event.target.value)}
              className="h-10 w-full appearance-none rounded-md border border-border/90 bg-card/70 px-3 text-xs text-foreground outline-none focus:border-ring focus:ring-2 focus:ring-ring/30 sm:w-[180px]"
              data-testid="select-filter-review-type"
            >
              <option value="all">All review types</option>
              {reviewTypes.map((reviewType) => (
                <option value={reviewType} key={reviewType}>
                  {reviewType}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="mt-4 animate-rise-in delay-3">
          {isLoading ? (
            <ReviewItemSkeleton />
          ) : isError ? (
            <div
              className="rounded-lg border border-destructive/25 bg-card px-6 py-12 text-center"
              data-testid="error-review-items"
            >
              <AlertCircle size={24} className="mx-auto text-destructive" />
              <h2 className="mt-3 font-serif text-xl">Queue unavailable</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                We couldn’t load the shared review items.
              </p>
              <Button
                variant="outline"
                className="mt-5"
                onClick={() => refetch()}
                data-testid="button-retry-review-items"
              >
                Try again
              </Button>
            </div>
          ) : filteredItems.length === 0 ? (
            <div
              className="rounded-lg border border-dashed border-border bg-card/65 px-6 py-16 text-center"
              data-testid="empty-review-items"
            >
              <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-accent/25 text-primary">
                <Inbox size={21} strokeWidth={1.6} />
              </span>
              <h2 className="mt-5 font-serif text-[24px] tracking-[-0.025em]">
                {itemList.length === 0
                  ? 'No review items yet'
                  : 'No items match these filters'}
              </h2>
              <p className="mx-auto mt-2 max-w-[430px] text-sm leading-6 text-muted-foreground">
                {itemList.length === 0
                  ? 'Proposed changes will appear here when a processing job sends them for review.'
                  : 'Try a different search term, status, or review type.'}
              </p>
              {hasFilters && (
                <Button
                  variant="outline"
                  className="mt-6"
                  onClick={() => {
                    setQuery('');
                    setStatusFilter('Open');
                    setReviewTypeFilter('all');
                  }}
                  data-testid="button-clear-review-filters"
                >
                  Clear filters
                </Button>
              )}
            </div>
          ) : (
            <div className="overflow-hidden rounded-lg border border-border/90 bg-card shadow-xs">
              <div className="hidden grid-cols-[1.4fr_1fr_130px_120px_24px] gap-4 border-b border-border bg-muted/35 px-5 py-3 font-mono text-[10px] uppercase tracking-[0.13em] text-muted-foreground md:grid">
                <span>Review item</span>
                <span>Related record</span>
                    <span>Created</span>
                <span>Status</span>
                <span />
              </div>
              <div className="divide-y divide-border/75" data-testid="list-review-items">
                {filteredItems.map((item) => (
                  <Link
                    href={`/review-items/${item.id}`}
                    key={item.id}
                    className="group grid gap-2 px-5 py-4 hover:bg-accent/10 md:grid-cols-[1.4fr_1fr_130px_120px_24px] md:items-center md:gap-4"
                    data-testid={`row-review-item-${item.id}`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <p
                          className="truncate text-sm font-semibold text-foreground"
                          data-testid={`text-review-summary-${item.id}`}
                        >
                          {item.summary}
                        </p>
                        <ArrowUpRight
                          size={14}
                          className="shrink-0 text-muted-foreground/0 transition-all group-hover:translate-x-0.5 group-hover:text-primary"
                        />
                      </div>
                      <p
                        className="mt-1 truncate font-mono text-[10px] text-muted-foreground"
                        data-testid={`text-review-meta-${item.id}`}
                      >
                        {item.reviewType} · {item.id} · created{' '}
                        {dateLabel(item.createdAt)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 md:block">
                      <span className="font-mono text-[9px] uppercase tracking-wider text-muted-foreground md:hidden">
                        Related
                      </span>
                      <span
                        className="truncate text-xs text-foreground/75"
                        data-testid={`text-review-related-${item.id}`}
                      >
                        {item.relatedRecordType
                          ? `${item.relatedRecordType}${item.relatedRecordId ? ` · ${item.relatedRecordId}` : ''}`
                          : 'No related record'}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 md:block">
                      <span className="font-mono text-[9px] uppercase tracking-wider text-muted-foreground md:hidden">
                        Created
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {dateLabel(item.createdAt)}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 md:block">
                      <span className="font-mono text-[9px] uppercase tracking-wider text-muted-foreground md:hidden">
                        Status
                      </span>
                      <span
                        className={`inline-flex rounded-full border px-2 py-1 font-mono text-[9px] uppercase tracking-[0.08em] ${statusClass(item.status)}`}
                        data-testid={`status-review-item-${item.id}`}
                      >
                        {item.status}
                      </span>
                    </div>
                    <ArrowUpRight
                      size={15}
                      className="hidden text-muted-foreground/50 group-hover:text-primary md:block"
                    />
                  </Link>
                ))}
              </div>
              <div
                className="border-t border-border bg-muted/20 px-5 py-3 text-[11px] text-muted-foreground"
                data-testid="text-review-item-result-count"
              >
                Showing {filteredItems.length} of {itemList.length}{' '}
                {itemList.length === 1 ? 'review item' : 'review items'}
              </div>
            </div>
          )}
        </div>
        <p className="mt-6 flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground/65">
          <span className="h-1.5 w-1.5 rounded-full bg-chart-3" />
          Shared queue · Read-only inspection surface
        </p>
      </div>
    </div>
  );
}