import { useMemo, useState } from 'react';
import { Link } from 'wouter';
import {
  AlertCircle,
  ArrowUpRight,
  ClipboardCheck,
  Inbox,
  Search,
  SlidersHorizontal,
  Paperclip,
} from 'lucide-react';
import {
  getListReviewItemsQueryKey,
  useListReviewItems,
} from '@workspace/api-client-react';
import type { ReviewItem } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { formatGmailReplyPreview } from '@/lib/gmail-reply-preview';
import { HelpTooltip } from "@/components/help-tooltip";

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
  if (status === 'Open') return 'border-[#DDDDDD] bg-[#FFFFFF] text-[#111111]';
  if (status === 'Approved' || status === 'Resolved') {
    return 'border-[#DDDDDD] bg-[#FFFFFF] text-[#111111]';
  }
  return 'border-[#DDDDDD] bg-[#FFFFFF] text-[#111111]';
}

function ReviewItemSkeleton() {
  return (
    <div className="space-y-2" data-testid="loading-review-items">
      {[1, 2, 3, 4].map((item) => (
        <div
          key={item}
          className="grid animate-pulse gap-3 rounded-md border border-[#DDDDDD] bg-[#FFFFFF] px-5 py-4 md:grid-cols-[1.4fr_1fr_130px_120px_24px] md:items-center"
        >
          <div className="space-y-2">
            <div className="h-3 w-3/5 rounded bg-muted" />
            <div className="h-2.5 w-2/5 rounded bg-muted" />
          </div>
          <div className="h-3 w-2/3 rounded bg-muted" />
          <div className="h-3 w-3/5 rounded bg-muted" />
          <div className="h-6 w-20 rounded-[6px] bg-muted" />
          <div className="h-4 w-4 rounded bg-muted" />
        </div>
      ))}
    </div>
  );
}

function GmailReplyReviewRow({ item }: { item: ReviewItem }) {
  const data = (item.proposedData ?? {}) as Record<string, unknown>;
  const requestId = typeof data.requestId === 'string'
    ? data.requestId
    : item.relatedRecordId;
  const attachmentNames = Array.isArray(data.attachmentNames)
    ? data.attachmentNames.filter((name): name is string => typeof name === 'string')
    : [];
  return (
    <Link
      href={requestId ? `/records-requests/${requestId}` : `/review-items/${item.id}`}
      className="block px-5 py-5 hover:bg-[#F5F5F5]"
      data-testid={`row-gmail-reply-review-${item.id}`}
    >
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
        <div>
          <p className="text-sm font-semibold text-[#111111]">
            {typeof data.custodian === 'string' ? data.custodian : 'Unknown custodian'}
          </p>
          <p className="mt-1 text-xs text-[#666666]">
            Request {requestId ?? '—'} · {typeof data.senderName === 'string' && data.senderName
              ? `${data.senderName} <${String(data.senderEmail ?? '')}>`
              : typeof data.senderEmail === 'string' ? data.senderEmail : 'Unknown sender'}
          </p>
        </div>
        <div className="text-xs text-[#666666]">
          {dateLabel(typeof data.receivedAt === 'string' ? data.receivedAt : null)}
        </div>
      </div>
      <p className="mt-3 text-sm font-medium text-[#111111]">
        {typeof data.subject === 'string' && data.subject ? data.subject : '(No subject)'}
      </p>
      <p className="mt-1 line-clamp-3 text-xs leading-5 text-[#666666]">
        {formatGmailReplyPreview(
          typeof data.preview === 'string' ? data.preview : undefined,
        )}
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px] text-[#666666]">
        <Paperclip size={12} />
        <span>{attachmentNames.length} {attachmentNames.length === 1 ? 'attachment' : 'attachments'}</span>
        {attachmentNames.map((name) => (
          <span key={name} className="rounded border border-[#DDDDDD] px-2 py-0.5">
            {name}
          </span>
        ))}
      </div>
    </Link>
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
    <div >
      <div >
        <div className="animate-rise-in">
          <div
            className="flex items-center gap-2 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]"
            data-testid="text-review-items-breadcrumb"
          >
            <span>Workspace</span>
            <span className="text-accent-foreground/45">/</span>
            <span className="text-[#111111]">Review queue</span>
          </div>
          <div className="mt-7 flex flex-col justify-between gap-6 lg:flex-row lg:items-end">
            <div>
              <div className="flex items-center gap-3">
                <span className="flex h-9 w-9 items-center justify-center rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] text-[#111111]">
                  <ClipboardCheck size={19} strokeWidth={1.8} />
                </span>
                <p className="font-sans text-[11px] uppercase tracking-[0.17em] text-[#666666]">
                  Shared review queue
                </p>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <h1
                  className="font-sans text-[24px] font-semibold text-[#111111]"
                  data-testid="heading-review-items"
                >

                                                    Review Queue
                                                  </h1>
                <span className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF]/70 px-2.5 py-1 font-sans text-[9px] uppercase tracking-[0.12em] text-[#666666]">
                   Vendor List actions
                </span>
              </div>
              <p className="mt-3 max-w-[610px] text-[14px] text-[#666666]">
                Inspect proposed data changes from processing jobs before any
                downstream decision is made.
              </p>
            </div>
            <div className="rounded-md border border-[#DDDDDD] bg-[#FFFFFF] px-4 py-3 lg:min-w-[220px]">
              <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">
                Queue posture
              </p>
              <p className="mt-1 text-sm font-semibold text-[#111111]">
                {isLoading ? 'Reading queue…' : `${openCount} open for review`}
              </p>
              <p className="mt-1 text-[11px] text-[#666666]">
                 Vendor Lists can be approved from their detail page
              </p>
            </div>
          </div>
        </div>

        <div className="mt-9 grid gap-3 border-y border-[#DDDDDD] py-4 sm:grid-cols-3 sm:gap-0 sm:divide-x sm:divide-border/75 animate-rise-in delay-1">
          <div className="px-1 sm:px-5 sm:first:pl-0">
            <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">
              Items in view
            </p>
            <p
              className="mt-1 font-sans text-[24px] font-semibold text-[#111111]"
              data-testid="text-total-review-items"
            >
              {isLoading ? '—' : itemList.length}
            </p>
          </div>
          <div className="px-1 sm:px-5">
            <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">
              Open
            </p>
            <p
              className="mt-1 font-sans text-[24px] font-semibold text-[#111111] text-[#111111]"
              data-testid="text-open-review-items"
            >
              {isLoading ? '—' : openCount}
            </p>
          </div>
          <div className="px-1 sm:px-5">
            <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">
              Other statuses
            </p>
            <p
              className="mt-1 font-sans text-[24px] font-semibold text-[#111111]"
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
              className="pointer-events-none absolute left-3.5 top-3 text-[#666666]"
            />
            <Input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="h-10 rounded-md border-[#DDDDDD] bg-[#FFFFFF]/70 pl-10 shadow-none"
              placeholder="Search ID, summary, job or related record"
              data-testid="input-search-review-items"
            />
          </div>
          <div className="grid grid-cols-2 gap-2 sm:flex">
            <div className="relative">
              <SlidersHorizontal
                size={14}
                className="pointer-events-none absolute left-3 top-3 text-[#666666]"
              />
              <select
                value={statusFilter}
                onChange={(event) =>
                  setStatusFilter(event.target.value as 'all' | StatusFilter)
                }
                className="h-10 w-full appearance-none rounded-md border border-[#DDDDDD] bg-[#FFFFFF]/70 pl-9 pr-3 text-xs text-[#111111] outline-none focus:border-ring focus:ring-2 focus:ring-ring/30 sm:w-[150px]"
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
              className="h-10 w-full appearance-none rounded-md border border-[#DDDDDD] bg-[#FFFFFF]/70 px-3 text-xs text-[#111111] outline-none focus:border-ring focus:ring-2 focus:ring-ring/30 sm:w-[180px]"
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
              className="rounded-[6px] border border-destructive/25 bg-[#FFFFFF] px-6 py-12 text-center"
              data-testid="error-review-items"
            >

              <h2 className="mt-3 font-sans text-xl font-semibold text-[#111111]">Queue unavailable</h2>
              <p className="mt-1 text-sm text-[#666666]">

                                                  We couldn’t load the shared review queue.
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
              className="rounded-[6px] border border-dashed border-[#DDDDDD] bg-[#FFFFFF]/65 px-6 py-16 text-center"
              data-testid="empty-review-items"
            >
              <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-[6px] bg-[#FFFFFF] text-[#111111]">

              </span>
              <div className="mt-5 flex items-center gap-2 flex-wrap min-w-0">
<h2 className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">
                                                  {itemList.length === 0
                                                    ? 'No reviews yet'
                                                    : 'No items match these filters'}
                                                </h2>
<HelpTooltip ariaLabel="Help for Review Queue empty state">{itemList.length === 0
                                                    ? 'Proposed changes will appear here when a processing job sends them for review.'
                                                    : 'Try a different search term, status, or review type.'}</HelpTooltip>
</div>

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
            <div className="overflow-hidden rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] shadow-none">
              <div className="hidden grid-cols-[1.4fr_1fr_130px_120px_24px] gap-4 border-b border-[#DDDDDD] bg-muted/35 px-5 py-3 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666] md:grid">
                <span>Review Queue</span>
                <span>Related record</span>
                    <span>Created</span>
                <span>Status</span>
                <span />
              </div>
              <div className="divide-y divide-border/75" data-testid="list-review-items">
                {filteredItems.map((item) => item.reviewType === 'stage-one-gmail-reply' ? (
                  <GmailReplyReviewRow key={item.id} item={item} />
                ) : (
                  <Link
                    href={`/review-items/${item.id}`}
                    key={item.id}
                    className="group grid gap-2 px-5 py-4 hover:bg-[#F5F5F5] md:grid-cols-[1.4fr_1fr_130px_120px_24px] md:items-center md:gap-4"
                    data-testid={`row-review-item-${item.id}`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <p
                          className="truncate text-sm font-semibold text-[#111111]"
                          data-testid={`text-review-summary-${item.id}`}
                        >
                          {item.summary}
                        </p>
                        <ArrowUpRight
                          size={14}
                          className="shrink-0 text-[#666666]/0 transition-all group-hover:translate-x-0.5 group-hover:text-[#111111]"
                        />
                      </div>
                      <p
                        className="mt-1 truncate font-sans text-[10px] text-[#666666]"
                        data-testid={`text-review-meta-${item.id}`}
                      >
                        {item.reviewType} · {item.id} · created{' '}
                        {dateLabel(item.createdAt)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 md:block">
                      <span className="font-sans text-[9px] uppercase tracking-wider text-[#666666] md:hidden">
                        Related
                      </span>
                      <span
                        className="truncate text-xs text-[#111111]/75"
                        data-testid={`text-review-related-${item.id}`}
                      >
                        {item.relatedRecordType
                          ? `${item.relatedRecordType}${item.relatedRecordId ? ` · ${item.relatedRecordId}` : ''}`
                          : 'No related record'}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 md:block">
                      <span className="font-sans text-[9px] uppercase tracking-wider text-[#666666] md:hidden">
                        Created
                      </span>
                      <span className="text-xs text-[#666666]">
                        {dateLabel(item.createdAt)}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 md:block">
                      <span className="font-sans text-[9px] uppercase tracking-wider text-[#666666] md:hidden">
                        Status
                      </span>
                      <span
                        className={`inline-flex rounded-[6px] border px-2 py-1 font-sans text-[9px] uppercase tracking-[0.08em] ${statusClass(item.status)}`}
                        data-testid={`status-review-item-${item.id}`}
                      >
                        {item.status}
                      </span>
                    </div>
                    <ArrowUpRight
                      size={15}
                      className="hidden text-[#666666]/50 group-hover:text-[#111111] md:block"
                    />
                  </Link>
                ))}
              </div>
              <div
                className="border-t border-[#DDDDDD] bg-muted/20 px-5 py-3 text-[11px] text-[#666666]"
                data-testid="text-review-item-result-count"
              >
                Showing {filteredItems.length} of {itemList.length} {itemList.length === 1 ? 'review' : 'reviews'}
                {itemList.length === 1 ? 'review queue' : 'review queue'}
              </div>
            </div>
          )}
        </div>
        <p className="mt-6 flex items-center gap-2 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]/65">
          <span className="h-1.5 w-1.5 rounded-[6px] bg-chart-3" />
           Shared queue · Vendor List decisions are explicitly confirmed
        </p>
      </div>
    </div>
  );
}