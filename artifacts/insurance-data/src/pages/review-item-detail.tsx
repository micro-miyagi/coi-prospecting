import { Link, useParams } from 'wouter';
import { AlertCircle, ArrowLeft, ClipboardCheck, FileJson } from 'lucide-react';
import {
  getGetReviewItemQueryKey,
  useGetReviewItem,
} from '@workspace/api-client-react';
import type { ReviewItem } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';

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
  if (status === 'Open') return 'border-accent/60 bg-accent/20 text-primary';
  if (status === 'Approved' || status === 'Resolved') {
    return 'border-chart-3/30 bg-chart-3/10 text-chart-3';
  }
  return 'border-destructive/25 bg-destructive/8 text-destructive';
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
    <div className="border-b border-border/70 py-3.5 last:border-b-0">
      <dt className="font-mono text-[9px] uppercase tracking-[0.14em] text-muted-foreground">
        {label}
      </dt>
      <dd
        className="mt-1 break-words text-sm text-foreground/85"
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
        <div className="h-80 rounded-lg bg-muted" />
        <div className="h-80 rounded-lg bg-muted" />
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
    <div className="app-grid min-h-[100dvh]">
      <div className="mx-auto max-w-[1180px] px-5 py-8 sm:px-8 lg:px-12 lg:py-11">
        <div className="animate-rise-in">
          <Link
            href="/review-items"
            className="inline-flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground hover:text-primary"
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
            className="mt-9 rounded-lg border border-dashed border-border bg-card/65 px-6 py-16 text-center"
            data-testid="missing-review-item-detail"
          >
            <ClipboardCheck size={25} className="mx-auto text-muted-foreground" />
            <h1 className="mt-4 font-serif text-[25px] tracking-[-0.03em]">
              Review item not specified
            </h1>
            <p className="mx-auto mt-2 max-w-[390px] text-sm leading-6 text-muted-foreground">
              Return to the queue to choose a review item to inspect.
            </p>
            <Button asChild className="mt-6">
              <Link href="/review-items" data-testid="link-missing-review-items">
                Return to queue
              </Link>
            </Button>
          </div>
        ) : isError || !item ? (
          <div
            className="mt-9 rounded-lg border border-destructive/25 bg-card px-6 py-16 text-center"
            data-testid="error-review-item-detail"
          >
            <AlertCircle size={25} className="mx-auto text-destructive" />
            <h1 className="mt-4 font-serif text-[25px] tracking-[-0.03em]">
              Review item unavailable
            </h1>
            <p className="mx-auto mt-2 max-w-[410px] text-sm leading-6 text-muted-foreground">
              This review item could not be loaded. It may have been removed or
              the service may be unavailable.
            </p>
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
            <div className="flex flex-col justify-between gap-5 border-b border-border/80 pb-7 lg:flex-row lg:items-end">
              <div className="min-w-0">
                <div className="flex items-center gap-3">
                  <span className="flex h-9 w-9 items-center justify-center rounded-lg border border-accent/55 bg-accent/20 text-primary">
                    <ClipboardCheck size={19} strokeWidth={1.8} />
                  </span>
                  <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-primary/70">
                    Review item detail
                  </span>
                </div>
                <h1
                  className="mt-4 max-w-[780px] break-words font-serif text-[clamp(2rem,4.8vw,3.35rem)] leading-[1] tracking-[-0.045em]"
                  data-testid="heading-review-item-detail"
                >
                  {item.summary}
                </h1>
                <p
                  className="mt-3 break-all font-mono text-[11px] text-muted-foreground"
                  data-testid="text-review-item-detail-id"
                >
                  {item.id}
                </p>
              </div>
              <div className="flex shrink-0 flex-col items-start gap-2 lg:items-end">
                <span
                  className={`inline-flex rounded-full border px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.1em] ${statusClass(item.status)}`}
                  data-testid="status-review-item-detail"
                >
                  {item.status}
                </span>
                <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-muted-foreground">
                  Read-only inspection
                </span>
              </div>
            </div>

            <div className="mt-7 grid gap-4 lg:grid-cols-[0.92fr_1.08fr]">
              <section
                className="rounded-lg border border-border/90 bg-card px-5 py-5 sm:px-6"
                data-testid="panel-review-item-metadata"
              >
                <div className="flex items-center justify-between border-b border-border/75 pb-4">
                  <div>
                    <p className="font-mono text-[10px] uppercase tracking-[0.15em] text-primary/70">
                      Item context
                    </p>
                    <h2 className="mt-1 font-serif text-[22px] tracking-[-0.03em]">
                      Lineage & timing
                    </h2>
                  </div>
                  <span className="h-2 w-2 rounded-full bg-accent" />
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
                className="rounded-lg border border-border/90 bg-card px-5 py-5 sm:px-6"
                data-testid="panel-review-item-proposed-data"
              >
                <div className="flex items-start justify-between gap-4 border-b border-border/75 pb-4">
                  <div>
                    <p className="font-mono text-[10px] uppercase tracking-[0.15em] text-primary/70">
                      Proposed change
                    </p>
                    <h2 className="mt-1 font-serif text-[22px] tracking-[-0.03em]">
                      Data payload
                    </h2>
                  </div>
                  <FileJson size={20} className="mt-1 text-muted-foreground" />
                </div>
                {item.proposedData ? (
                  <pre
                    className="quiet-scrollbar mt-5 max-h-[460px] overflow-auto rounded-md border border-border/70 bg-muted/35 p-4 font-mono text-[11px] leading-6 text-foreground/80"
                    data-testid="text-review-item-proposed-data"
                  >
                    {JSON.stringify(item.proposedData, null, 2)}
                  </pre>
                ) : (
                  <div
                    className="mt-5 rounded-md border border-dashed border-border bg-muted/20 px-4 py-12 text-center"
                    data-testid="empty-review-item-proposed-data"
                  >
                    <p className="font-serif text-lg">No proposed payload</p>
                    <p className="mt-1 text-sm text-muted-foreground">
                      This item does not include proposed data.
                    </p>
                  </div>
                )}
              </section>
            </div>

            <section
              className="mt-4 rounded-lg border border-border/90 bg-card px-5 py-5 sm:px-6"
              data-testid="panel-review-item-resolution"
            >
              <p className="font-mono text-[10px] uppercase tracking-[0.15em] text-primary/70">
                Resolution record
              </p>
              <h2 className="mt-1 font-serif text-[22px] tracking-[-0.03em]">
                Notes
              </h2>
              <p
                className={`mt-4 whitespace-pre-wrap text-sm leading-6 ${
                  item.resolutionNotes
                    ? 'text-foreground/80'
                    : 'text-muted-foreground'
                }`}
                data-testid="text-review-item-resolution-notes"
              >
                {item.resolutionNotes || 'No resolution notes recorded.'}
              </p>
            </section>

            <p className="mt-6 flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground/65">
              <span className="h-1.5 w-1.5 rounded-full bg-chart-3" />
              Shared queue · Source record is read-only
            </p>
          </div>
        )}
      </div>
    </div>
  );
}