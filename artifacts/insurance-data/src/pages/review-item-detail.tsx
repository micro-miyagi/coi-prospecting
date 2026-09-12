import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'wouter';
import { AlertCircle, ArrowLeft, ClipboardCheck, FileJson } from 'lucide-react';
import {
  getGetPublicEntityQueryKey,
  getGetRecordsRequestQueryKey,
  getGetReviewItemQueryKey,
  getListPublicEntitiesQueryKey,
  getListRecordsRequestsQueryKey,
  getListReviewItemsQueryKey,
  useGetRecordsRequest,
  useGetReviewItem,
  useRecoverStageTwoReview,
} from '@workspace/api-client-react';
import type { ReviewItem } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { VendorListReview } from '@/components/vendor-list-review';
import { CoiExtractionReview } from '@/components/coi-extraction-review';
import { HelpTooltip } from "@/components/help-tooltip";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { serverErrorMessage } from '@/lib/server-error-message';

type StageTwoRecoveryKind = 'authorization' | 'recipient' | null;
const BUSINESS_IDENTITY_REVIEW_TYPE = 'returned-business-identity';

function BusinessIdentityResolutionControls({ item }: { item: ReviewItem }) {
  const data = item.proposedData as Record<string, unknown> | null;
  const returnedBusinessRecordId = typeof data?.returnedBusinessRecordId === 'string'
    ? data.returnedBusinessRecordId
    : item.relatedRecordId;
  const candidateCompanyIds = Array.isArray(data?.candidateCompanyIds)
    ? data.candidateCompanyIds.filter((id): id is string => typeof id === 'string')
    : [];
  if (!returnedBusinessRecordId || item.status !== 'Open') return null;
  return (
    <section className="mt-4 rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] px-5 py-5 sm:px-6" data-testid="business-identity-resolution">
      <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Identity decision required</p>
      <h2 className="mt-1 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Connect or create a Vendor</h2>
      <p className="mt-4 text-sm leading-6 text-[#111111]/80">
        A matching name alone does not prove that Vendors from different Custodians are the same Business. Review the source entry, then connect a confirmed Vendor or create a separate one. Saving that connection resolves this review and resumes eligible deferred COI work without sending email.
      </p>
      <div className="mt-5 flex flex-wrap gap-2">
        <Button asChild>
          <Link href={`/returned-business-records/${returnedBusinessRecordId}`} data-testid="link-resolve-business-identity">
            Resolve Vendor identity
          </Link>
        </Button>
        {candidateCompanyIds.map((companyId) => (
          <Button asChild key={companyId} variant="outline">
            <Link href={`/companies/${companyId}`} data-testid={`link-business-identity-candidate-${companyId}`}>
              View possible Vendor
            </Link>
          </Button>
        ))}
      </div>
    </section>
  );
}

function stageTwoRecoveryKind(item: ReviewItem): StageTwoRecoveryKind {
  if (item.reviewType !== 'stage-two-authorization' || item.status !== 'Open') return null;
  const blocker = typeof item.proposedData === 'object' && item.proposedData !== null
    && 'blocker' in item.proposedData && typeof item.proposedData.blocker === 'string'
    ? item.proposedData.blocker.toLowerCase()
    : '';
  if (blocker.includes('recipient') || item.idempotencyKey.endsWith(':recipient')) return 'recipient';
  if (blocker.includes('authorization') || item.idempotencyKey.endsWith(':authorization')) return 'authorization';
  return null;
}

function StageTwoRecoveryControls({ item, kind }: { item: ReviewItem; kind: Exclude<StageTwoRecoveryKind, null> }) {
  const queryClient = useQueryClient();
  const recover = useRecoverStageTwoReview();
  const [confirming, setConfirming] = useState(false);
  const { data: request } = useGetRecordsRequest(item.relatedRecordId ?? '', {
    query: {
      enabled: kind === 'recipient' && Boolean(item.relatedRecordId),
      queryKey: getGetRecordsRequestQueryKey(item.relatedRecordId ?? ''),
    },
  });
  const entityId = request?.publicEntityId;
  const returnTo = `/review-items/${item.id}`;

  const continueStageTwo = () => {
    recover.mutate({ id: item.id, data: { confirmed: true } }, {
      onSuccess: (updated) => {
        queryClient.setQueryData(getGetReviewItemQueryKey(item.id), updated);
        void Promise.all([
          queryClient.invalidateQueries({ queryKey: getGetReviewItemQueryKey(item.id) }),
          queryClient.invalidateQueries({ queryKey: getListReviewItemsQueryKey() }),
          queryClient.invalidateQueries({ queryKey: getListRecordsRequestsQueryKey() }),
          queryClient.invalidateQueries({ queryKey: getGetRecordsRequestQueryKey(item.relatedRecordId ?? '') }),
          queryClient.invalidateQueries({ queryKey: getListPublicEntitiesQueryKey() }),
          ...(entityId ? [queryClient.invalidateQueries({ queryKey: getGetPublicEntityQueryKey(entityId) })] : []),
        ]);
        setConfirming(false);
      },
    });
  };

  if (kind === 'authorization') {
    return (
      <>
        <section className="mt-4 rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] px-5 py-5 sm:px-6" data-testid="stage-two-authorization-recovery">
          <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Stage 2 recovery</p>
          <h2 className="mt-1 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Authorization required</h2>
          <p className="mt-4 text-sm leading-6 text-[#111111]/80">
            Confirmation explicitly authorizes Stage 2, resolves this review, and requeues the background worker. The worker will prepare and send the request when existing send controls permit it. Recovery does not resume a paused queue or send immediately.
          </p>
          {recover.isError && <p className="mt-3 text-sm text-destructive" data-testid="error-recover-stage-two">{serverErrorMessage(recover.error) ?? 'Stage 2 could not be continued. Please try again.'}</p>}
          <Button className="mt-5" onClick={() => setConfirming(true)} data-testid="button-authorize-stage-two">Authorize Stage 2</Button>
        </section>
        <AlertDialog open={confirming} onOpenChange={setConfirming}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Authorize Stage 2 for this Request?</AlertDialogTitle>
              <AlertDialogDescription>
                This authorizes Stage 2, resolves the review, and requeues the background worker. The worker will prepare and send the request when existing send controls permit it. Recovery does not resume a paused queue or send immediately.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction onClick={(event) => { event.preventDefault(); continueStageTwo(); }} disabled={recover.isPending} data-testid="button-confirm-authorize-stage-two">
                {recover.isPending ? 'Authorizing…' : 'Confirm authorization'}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </>
    );
  }

  const custodianHref = entityId
    ? `/public-entities/${entityId}?edit=contact&returnTo=${encodeURIComponent(returnTo)}`
    : null;
  return (
    <section className="mt-4 rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] px-5 py-5 sm:px-6" data-testid="stage-two-recipient-recovery">
      <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Stage 2 recovery</p>
      <h2 className="mt-1 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Records-contact email required</h2>
      <p className="mt-4 text-sm leading-6 text-[#111111]/80">
        Save a valid public-records email for this Custodian, then return here and click Continue Stage 2.
      </p>
      <div className="mt-5 flex flex-wrap gap-2">
        {custodianHref ? <Button asChild variant="outline"><Link href={custodianHref} data-testid="link-edit-stage-two-recipient">Edit Custodian contact</Link></Button> : <p className="text-sm text-destructive" data-testid="error-stage-two-recipient-custodian">The related Custodian could not be loaded.</p>}
        <Button onClick={() => setConfirming(true)} disabled={recover.isPending} data-testid="button-continue-stage-two">
          {recover.isPending ? 'Continuing…' : 'Continue Stage 2'}
        </Button>
      </div>
      {recover.isError && <p className="mt-3 text-sm text-destructive" data-testid="error-recover-stage-two">{serverErrorMessage(recover.error) ?? 'Stage 2 could not be continued. Correct the email and try again.'}</p>}
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Continue Stage 2 with this Custodian email?</AlertDialogTitle>
            <AlertDialogDescription>
              This validates the saved public-records email, resolves the review, and requeues the background worker. The worker will prepare and send the request when existing send controls permit it. Recovery does not resume a paused queue or send immediately.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={(event) => { event.preventDefault(); continueStageTwo(); }} disabled={recover.isPending} data-testid="button-confirm-continue-stage-two">
              {recover.isPending ? 'Continuing…' : 'Confirm and continue'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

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
                    {item.reviewType === 'stage-one-vendor-list' || item.reviewType === BUSINESS_IDENTITY_REVIEW_TYPE
                     ? 'Operator decision'
                     : 'Read-only inspection'}
                </span>
              </div>
            </div>

             {item.reviewType === 'stage-one-vendor-list' && (
               <VendorListReview item={item} />
             )}
             {item.reviewType === 'coi-extraction' && (
               <CoiExtractionReview item={item} />
             )}
             {item.reviewType !== 'stage-one-vendor-list' && (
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

            {stageTwoRecoveryKind(item) && (
              <StageTwoRecoveryControls
                item={item}
                kind={stageTwoRecoveryKind(item) as Exclude<StageTwoRecoveryKind, null>}
              />
            )}
             {item.reviewType === BUSINESS_IDENTITY_REVIEW_TYPE && (
               <BusinessIdentityResolutionControls item={item} />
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