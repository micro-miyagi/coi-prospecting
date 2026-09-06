import { Link, useParams } from 'wouter';
import { AlertCircle, ArrowLeft, ClipboardCheck, FileJson } from 'lucide-react';
import {
  getGetReviewItemQueryKey,
  useGetReviewItem,
} from '@workspace/api-client-react';
import type { ReviewItem } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { VendorListReview } from '@/components/vendor-list-review';
import { HelpTooltip } from "@/components/help-tooltip";

function dateLabel(value: string | null | undefined) {
  if (!value) return 'Not recorded';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Not recorded';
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

function DetailRow({
  label,
  value,
  testId,
}: {
  label: string;
  value: string | null | undefined;
  testId: string;
}) {
  return (
    <div className="border-b border-[#DDDDDD] py-3.5 last:border-b-0">
      <dt className="font-sans text-[9px] uppercase tracking-[0.14em] text-[#666666]">
        {label}
      </dt>
      <dd
        className="mt-1 break-words text-sm text-[#111111]/85"
        data-testid={testId}
      >
        {value || 'Not recorded'}
      </dd>
    </div>
  );
}

function DetailSkeleton() {
  return (
    <div className="space-y-4 animate-pulse" data-testid="loading-review-item-detail">
      <div className="h-4 w-32 rounded bg-muted" />
      <div className="h-12 w-3/4 rounded bg-muted" />
      <div className="h-4 w-1/2 rounded bg-muted" />
      <div className="grid gap-4 lg:grid-cols-[1fr_1.15fr]">
        <div className="h-80 rounded-[6px] bg-muted" />
        <div className="h-80 rounded-[6px] bg-muted" />
      </div>
    </div>
  );
}

export default function ReviewItemDetail() {
  const params = useParams<{ id?: string }>();
  const reviewItemId = params.id ?? '';
  const { data: item, isLoading, isError, refetch } = useGetReviewItem(
    reviewItemId,
    {
      query: {
        enabled: !!reviewItemId,
        queryKey: getGetReviewItemQueryKey(reviewItemId),
      },
    },
  );

  return (
    <div >
      <div >
        <div className="animate-rise-in">
          <Link
            href="/review-items"
            className="inline-flex items-center gap-2 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666] hover:text-[#111111]"
            data-testid="link-back-review-items"
          >
            <ArrowLeft size={14} />
            Review queue
          </Link>
        </div>

        {isLoading ? (
          <div className="mt-9">
            <DetailSkeleton />
          </div>
        ) : !reviewItemId ? (
          <div
            className="mt-9 rounded-[6px] border border-dashed border-[#DDDDDD] bg-[#FFFFFF]/65 px-6 py-16 text-center"
            data-testid="missing-review-item-detail"
          >
            <ClipboardCheck size={25} className="mx-auto text-[#666666]" />
            <div className="mt-4 flex items-center gap-2 flex-wrap min-w-0">
<h1 className="font-sans text-[24px] font-semibold text-[#111111]">
                                                                          Review not specified
                                                                        </h1>
<HelpTooltip ariaLabel="Help for Review not specified">Return to the queue to choose a review to inspect.
                                                                    </HelpTooltip>
</div>

            <Button asChild className="mt-6">
              <Link href="/review-items" data-testid="link-missing-review-items">
                Return to queue
              </Link>
            </Button>
          </div>
        ) : isError || !item ? (
          <div
            className="mt-9 rounded-[6px] border border-destructive/25 bg-[#FFFFFF] px-6 py-16 text-center"
            data-testid="error-review-item-detail"
          >

            <div className="mt-4 flex items-center gap-2 flex-wrap min-w-0">
<h1 className="font-sans text-[24px] font-semibold text-[#111111]">
                                                                                  Review unavailable
                                                                                </h1>
<HelpTooltip ariaLabel="Help for Review unavailable">This review could not be loaded. It may have been removed or
                                                                              the service may be unavailable.
                                                                            </HelpTooltip>
</div>

            <div className="mt-6 flex justify-center gap-2">
              <Button
                variant="outline"
                onClick={() => refetch()}
                data-testid="button-retry-review-item-detail"
              >
                Try again
              </Button>
              <Button asChild>
                <Link href="/review-items" data-testid="link-error-review-items">
                  Return to queue
                </Link>
              </Button>
            </div>
          </div>
        ) : (
          <div className="mt-9 animate-rise-in delay-1">
            <div className="flex flex-col justify-between gap-5 border-b border-[#DDDDDD] pb-7 lg:flex-row lg:items-end">
              <div className="min-w-0">
                <div className="flex items-center gap-3">
                  <span className="flex h-9 w-9 items-center justify-center rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] text-[#111111]">
                    <ClipboardCheck size={19} strokeWidth={1.8} />
                  </span>
                  <span className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">

                                                                      Review Queue detail
                                                                    </span>
                </div>
                <h1
                  className="mt-4 max-w-[780px] break-words font-sans text-[24px] font-semibold text-[#111111]"
                  data-testid="heading-review-item-detail"
                >
                  {item.summary}
                </h1>
                <p
                  className="mt-3 break-all font-sans text-[11px] text-[#666666]"
                  data-testid="text-review-item-detail-id"
                >
                  {item.id}
                </p>
              </div>
              <div className="flex shrink-0 flex-col items-start gap-2 lg:items-end">
                <span
                  className={`inline-flex rounded-[6px] border px-3 py-1.5 font-sans text-[10px] uppercase tracking-[0.1em] ${statusClass(item.status)}`}
                  data-testid="status-review-item-detail"
                >
                  {item.status}
                </span>
                <span className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">
                   {item.reviewType === 'stage-one-vendor-list'
                     ? 'Operator decision'
                     : 'Read-only inspection'}
                </span>
              </div>
            </div>

            {item.reviewType === 'stage-one-vendor-list' ? (
              <VendorListReview item={item} />
            ) : (
            <div className="mt-7 grid gap-4 lg:grid-cols-[0.92fr_1.08fr]">
              <section
                className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] px-5 py-5 sm:px-6"
                data-testid="panel-review-item-metadata"
              >
                <div className="flex items-center justify-between border-b border-[#DDDDDD] pb-4">
                  <div>
                    <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">
                      Item context
                    </p>
                    <h2 className="mt-1 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">
                      Lineage & timing
                    </h2>
                  </div>
                  <span className="h-2 w-2 rounded-[6px] bg-accent" />
                </div>
                <dl className="mt-1">
                  <DetailRow
                    label="Review type"
                    value={item.reviewType}
                    testId="text-review-item-review-type"
                  />
                  <DetailRow
                    label="Idempotency key"
                    value={item.idempotencyKey}
                    testId="text-review-item-idempotency-key"
                  />
                  <DetailRow
                    label="Processing job"
                    value={item.processingJobId}
                    testId="text-review-item-processing-job"
                  />
                  <DetailRow
                    label="Related record type"
                    value={item.relatedRecordType}
                    testId="text-review-item-related-record-type"
                  />
                  <DetailRow
                    label="Related record ID"
                    value={item.relatedRecordId}
                    testId="text-review-item-related-record-id"
                  />
                  <DetailRow
                    label="Created"
                    value={dateLabel(item.createdAt)}
                    testId="text-review-item-created-at"
                  />
                  <DetailRow
                    label="Last updated"
                    value={dateLabel(item.updatedAt)}
                    testId="text-review-item-updated-at"
                  />
                  <DetailRow
                    label="Resolved"
                    value={dateLabel(item.resolvedAt)}
                    testId="text-review-item-resolved-at"
                  />
                </dl>
              </section>

              <section
                className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] px-5 py-5 sm:px-6"
                data-testid="panel-review-item-proposed-data"
              >
                <div className="flex items-start justify-between gap-4 border-b border-[#DDDDDD] pb-4">
                  <div>
                    <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">
                      Proposed change
                    </p>
                    <h2 className="mt-1 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">
                      Data payload
                    </h2>
                  </div>
                  <FileJson size={20} className="mt-1 text-[#666666]" />
                </div>
                {item.proposedData ? (
                  <pre
                    className="quiet-scrollbar mt-5 max-h-[460px] overflow-auto rounded-md border border-[#DDDDDD] bg-muted/35 p-4 font-sans text-[11px] leading-6 text-[#111111]/80"
                    data-testid="text-review-item-proposed-data"
                  >
                    {JSON.stringify(item.proposedData, null, 2)}
                  </pre>
                ) : (
                  <div
                    className="mt-5 rounded-md border border-dashed border-[#DDDDDD] bg-muted/20 px-4 py-12 text-center"
                    data-testid="empty-review-item-proposed-data"
                  >
                    <p className="font-sans text-lg">No proposed payload</p>
                    <p className="mt-1 text-sm text-[#666666]">
                      This item does not include proposed data.
                    </p>
                  </div>
                )}
              </section>
            </div>
            )}

            <section
              className="mt-4 rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] px-5 py-5 sm:px-6"
              data-testid="panel-review-item-resolution"
            >
              <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">
                Resolution record
              </p>
              <h2 className="mt-1 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">
                Notes
              </h2>
              <p
                className={`mt-4 whitespace-pre-wrap text-sm leading-6 ${
                  item.resolutionNotes
                    ? 'text-[#111111]/80'
                    : 'text-[#666666]'
                }`}
                data-testid="text-review-item-resolution-notes"
              >
                {item.resolutionNotes || 'No resolution notes recorded.'}
              </p>
            </section>

            <p className="mt-6 flex items-center gap-2 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]/65">
              <span className="h-1.5 w-1.5 rounded-[6px] bg-chart-3" />
               Shared queue · Source record remains unchanged
            </p>
          </div>
        )}
      </div>
    </div>
  );
}