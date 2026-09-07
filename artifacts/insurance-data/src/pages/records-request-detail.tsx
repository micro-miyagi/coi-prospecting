import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ArrowUpRight, CalendarDays, CheckCircle2, ClipboardList, Edit3, ExternalLink, FileClock, Inbox, Mail, MapPin, PencilLine, Plus } from 'lucide-react';
import { Link, useLocation, useParams } from 'wouter';
import { getGetRecordsRequestQueryKey, getListDeliveriesQueryKey, getListRecordsRequestsQueryKey, getListReviewItemsQueryKey, useGetRecordsRequest, useListDeliveries, useListReviewItems, useUpdateRecordsRequest } from '@workspace/api-client-react';
import type { Delivery, RecordsRequest, ReviewItem } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { RecordsRequestForm, type RecordsRequestFormValues } from '@/components/records-request-form';
import { GmailDraftSection } from '@/components/gmail-draft-section';
import { GmailReplyImportSection } from '@/components/gmail-reply-import-section';
import { ReturnedBusinessRecordsSection } from '@/components/returned-business-records-section';
import { serverErrorMessage } from '@/lib/server-error-message';
import { formatPublicEntityLocation } from './stage-one-records-request-helpers';
import { HelpTooltip } from "@/components/help-tooltip";

function dateLabel(value: string | null) {
  if (!value) return 'Not recorded';
  const date = new Date(`${value.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(date.getTime())) return 'Not recorded';
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).format(date);
}

function dateTimeLabel(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).format(date);
}

function statusClass(status: string) {
  if (status === 'Complete') return 'border-[#DDDDDD] bg-[#FFFFFF] text-[#111111]';
  if (status === 'Action needed' || status === 'Denied or closed') return 'border-[#DDDDDD] bg-[#FFFFFF] text-[#111111]';
  if (status === 'Sent' || status === 'Acknowledged' || status === 'Partial return') return 'border-[#DDDDDD] bg-[#FFFFFF] text-[#111111]';
  return 'border-[#DDDDDD] bg-[#FFFFFF] text-[#111111]';
}

function DetailSkeleton() {
  return <div className="animate-pulse space-y-5" data-testid="loading-records-request"><div className="h-4 w-36 rounded bg-muted" /><div className="h-12 w-3/5 rounded bg-muted" /><div className="h-4 w-2/5 rounded bg-muted" /><div className="grid gap-4 md:grid-cols-[1.1fr_0.9fr]"><div className="h-52 rounded-[6px] bg-muted" /><div className="h-52 rounded-[6px] bg-muted" /></div><div className="h-64 rounded-[6px] bg-muted" /></div>;
}

function DetailView({ request, deliveries, deliveriesLoading, deliveriesError, intakeProblems, onEdit }: { request: RecordsRequest; deliveries: Delivery[]; deliveriesLoading: boolean; deliveriesError: boolean; intakeProblems: ReviewItem[]; onEdit: () => void }) {
  return (
    <div className="space-y-5 animate-rise-in">
      <section className="relative overflow-hidden rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-6 shadow-none sm:p-7" data-testid="card-records-request-overview">
        <div className="absolute inset-y-0 left-0 w-1 bg-accent" />
        <div className="flex flex-col justify-between gap-5 sm:flex-row sm:items-start">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2"><span className={`inline-flex rounded-[6px] border px-2.5 py-1 font-sans text-[9px] uppercase tracking-[0.1em] ${statusClass(request.status)}`} data-testid="status-records-request-detail">{request.status}</span><span className="rounded-[6px] border border-[#DDDDDD] bg-muted/45 px-2.5 py-1 font-sans text-[9px] uppercase tracking-[0.1em] text-[#666666]" data-testid="stage-records-request-detail">{request.stage}</span></div>
            <h2 className="mt-4 max-w-[760px] font-sans text-[24px] font-semibold text-[#111111]" data-testid="text-records-request-title">{request.shortTitle}</h2>
            <p className="mt-2 break-all font-sans text-[10px] text-[#666666]" data-testid="text-records-request-permanent-id">{request.id}</p>
          </div>
          <Button variant="outline" className="gap-2 self-start" onClick={onEdit} data-testid="button-edit-records-request"><PencilLine size={15} /> Edit details</Button>
        </div>
        <div className="mt-7 grid gap-5 border-t border-[#DDDDDD] pt-5 sm:grid-cols-3">
          <div><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Custodian</p><Link href={`/public-entities/${request.publicEntity.id}`} className="mt-2 inline-flex items-start gap-2 text-sm font-semibold text-[#111111] underline-offset-4 hover:underline" data-testid="link-related-public-entity"><MapPin size={15} className="mt-0.5 shrink-0 text-[#666666]" /><span>{request.publicEntity.officialName}<span className="block text-xs font-normal text-[#666666]">{formatPublicEntityLocation(request.publicEntity)}</span></span></Link></div>
          <div><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Record state</p><p className="mt-2 text-sm" data-testid="text-records-request-state">{request.state}</p></div>
          <div><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Created</p><p className="mt-2 flex items-center gap-2 text-sm" data-testid="text-records-request-created"><CalendarDays size={14} className="text-[#666666]" />{dateTimeLabel(request.createdAt)}</p></div>
        </div>
      </section>

      <div className="grid gap-5 md:grid-cols-[1.15fr_0.85fr]">
        <section className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-6 shadow-none sm:p-7" data-testid="card-records-request-text">
          <div className="flex items-start justify-between gap-4"><div><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Original ask</p><h2 className="mt-2 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Request language</h2></div><ClipboardList size={18} className="text-[#666666]" /></div>
          <p className="mt-6 whitespace-pre-wrap border-t border-[#DDDDDD] pt-5 text-sm leading-7 text-[#111111]/85" data-testid="text-records-request-body">{request.requestText}</p>
        </section>
        <section className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-6 shadow-none sm:p-7" data-testid="card-records-request-delivery">
          <div className="flex items-start justify-between gap-4"><div><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Delivery</p><h2 className="mt-2 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Route & reference</h2></div><FileClock size={18} className="text-[#666666]" /></div>
          <div className="mt-6 space-y-4 border-t border-[#DDDDDD] pt-5">
            {request.recipientEmail && <a href={`mailto:${request.recipientEmail}`} className="flex items-start gap-3 text-sm text-[#111111] underline-offset-4 hover:underline" data-testid="link-records-request-email"><Mail size={15} className="mt-0.5 text-[#666666]" /><span>{request.recipientEmail}</span></a>}
            {request.portalUrl && <a href={request.portalUrl} target="_blank" rel="noreferrer" className="flex items-start gap-3 break-all text-sm text-[#111111] underline-offset-4 hover:underline" data-testid="link-records-request-portal"><ExternalLink size={15} className="mt-0.5 shrink-0 text-[#666666]" /><span>{request.portalUrl}</span></a>}
            {request.externalCaseNumber && <div className="flex items-start gap-3 text-sm"><span className="mt-0.5 font-sans text-[10px] uppercase text-[#666666]">Case</span><span data-testid="text-external-case-number">{request.externalCaseNumber}</span></div>}
            {!request.recipientEmail && !request.portalUrl && !request.externalCaseNumber && <p className="text-sm italic text-[#666666]">No delivery details have been added.</p>}
          </div>
        </section>
      </div>
      <GmailDraftSection request={request} />
      <GmailReplyImportSection request={request} />
      <ReturnedBusinessRecordsSection requestId={request.id} />
      {intakeProblems.length > 0 && (
        <section className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-6 sm:p-7" data-testid="card-gmail-intake-problems">
          <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Action needed</p>
          <h2 className="mt-2 text-sm font-semibold">Gmail intake problems</h2>
          <div className="mt-5 divide-y divide-border/75 border-t border-[#DDDDDD]">
            {intakeProblems.map((item) => (
              <Link key={item.id} href={`/review-items/${item.id}`} className="flex items-center justify-between gap-4 py-4 text-sm hover:underline">
                <span>{item.summary}</span><ArrowUpRight size={14} className="shrink-0 text-[#666666]" />
              </Link>
            ))}
          </div>
        </section>
      )}

      <section className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-6 shadow-none sm:p-7" data-testid="card-records-request-follow-up">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start"><div><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Operations log</p><h2 className="mt-2 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Dates & next action</h2></div><Button variant="outline" size="sm" className="gap-2 self-start" onClick={onEdit} data-testid="button-edit-records-request-log"><Edit3 size={14} /> Edit</Button></div>
        <div className="mt-6 grid gap-5 border-t border-[#DDDDDD] pt-5 sm:grid-cols-2 lg:grid-cols-4">
          <div><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Records from</p><p className="mt-2 flex items-center gap-2 text-sm" data-testid="text-records-start-date"><CalendarDays size={14} className="text-[#666666]" />{dateLabel(request.recordsStartDate)}</p></div>
          <div><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Records through</p><p className="mt-2 text-sm" data-testid="text-records-end-date">{dateLabel(request.recordsEndDate)}</p></div>
          <div><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Date sent</p><p className="mt-2 text-sm" data-testid="text-date-sent">{dateLabel(request.dateSent)}</p></div>
          <div><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Follow up on</p><p className="mt-2 text-sm" data-testid="text-follow-up-date">{dateLabel(request.followUpDate)}</p></div>
          <div className="sm:col-span-2 lg:col-span-4"><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Next action</p><p className="mt-2 text-sm leading-6" data-testid="text-next-action">{request.nextAction || 'No next action recorded.'}</p></div>
          {request.notes && <div className="sm:col-span-2 lg:col-span-4"><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Internal notes</p><p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-[#111111]/80" data-testid="text-records-request-notes">{request.notes}</p></div>}
        </div>
      </section>
      <section className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-6 shadow-none sm:p-7" data-testid="card-records-request-delivery-history">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
          <div><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Inbound responses</p><h2 className="mt-2 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Delivery history</h2><p className="mt-1 text-xs leading-5 text-[#666666]">Meaningful responses connected to this request, in received-date order.</p></div>
          <Link href={`/records-requests/${request.id}/deliveries/new`} data-testid="link-add-delivery"><Button variant="outline" size="sm" className="gap-2 self-start"><Plus size={14} /> Add delivery</Button></Link>
        </div>
        <div className="mt-6 border-t border-[#DDDDDD] pt-5">
          {deliveriesLoading ? <div className="space-y-3 animate-pulse" data-testid="loading-delivery-history"><div className="h-16 rounded-md bg-muted" /><div className="h-16 rounded-md bg-muted" /></div> : deliveriesError ? <div className="rounded-md border border-destructive/20 bg-destructive/5 px-4 py-5 text-sm text-destructive" data-testid="error-delivery-history">Delivery history could not be loaded.</div> : deliveries.length === 0 ? <div className="rounded-md border border-dashed border-[#DDDDDD] bg-muted/15 px-5 py-9 text-center" data-testid="empty-delivery-history"><Inbox size={20} className="mx-auto text-[#666666]" /><p className="mt-3 text-sm font-semibold">No deliveries recorded</p><p className="mt-1 text-xs text-[#666666]">Add the first meaningful inbound response when one arrives.</p></div> : <div className="divide-y divide-border/75" data-testid="list-delivery-history">{deliveries.map((delivery) => <Link href={`/deliveries/${delivery.id}`} key={delivery.id} className="group flex items-start gap-4 py-4 first:pt-0 last:pb-0" data-testid={`row-delivery-${delivery.id}`}><div className="w-[82px] shrink-0"><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">{dateLabel(delivery.dateReceived)}</p><p className="mt-1 font-sans text-[9px] text-[#666666]/70">{delivery.deliveryMethod}</p></div><div className="min-w-0 flex-1"><div className="flex items-center gap-2"><p className="text-sm font-semibold text-[#111111] group-hover:text-[#111111]">{delivery.deliveryType}</p><ArrowUpRight size={13} className="text-[#666666]/0 transition-all group-hover:translate-x-0.5 group-hover:text-[#111111]" /></div><p className="mt-1 line-clamp-2 text-[14px] text-[#666666]">{delivery.shortSummary}</p>{delivery.gmailMessageId && <p className="mt-1 text-[11px] text-[#666666]">Automatically received from Gmail · Open to view source files</p>}<p className="mt-1 break-all font-sans text-[9px] text-[#666666]/70">{delivery.id}{delivery.senderName ? ` · ${delivery.senderName}` : ''}</p></div></Link>)}</div>}
        </div>
      </section>
      <div className="flex items-center gap-2 text-[11px] text-[#666666]"><CheckCircle2 size={14} className="text-chart-3" /> Last updated {dateTimeLabel(request.updatedAt)}</div>
    </div>
  );
}

function payloadFromValues(values: RecordsRequestFormValues) {
  const nullable = (value?: string) => {
    const trimmed = value?.trim() ?? '';
    return trimmed ? trimmed : null;
  };
  return {
    shortTitle: values.shortTitle.trim(),
    stage: values.stage,
    status: values.status,
    requestText: values.requestText.trim(),
    recipientEmail: nullable(values.recipientEmail),
    portalUrl: nullable(values.portalUrl),
    recordsStartDate: nullable(values.recordsStartDate),
    recordsEndDate: nullable(values.recordsEndDate),
    dateSent: nullable(values.dateSent),
    externalCaseNumber: nullable(values.externalCaseNumber),
    nextAction: nullable(values.nextAction),
    followUpDate: nullable(values.followUpDate),
    notes: nullable(values.notes),
  };
}

export default function RecordsRequestDetail() {
  const params = useParams<{ id: string }>();
  const [, setLocation] = useLocation();
  const queryClient = useQueryClient();
  const id = params.id ?? '';
  const { data: request, isLoading, isError, refetch } = useGetRecordsRequest(id, { query: { enabled: Boolean(id), queryKey: getGetRecordsRequestQueryKey(id) } });
  const { data: deliveries, isLoading: deliveriesLoading, isError: deliveriesError } = useListDeliveries(id, { query: { enabled: Boolean(id), queryKey: getListDeliveriesQueryKey(id) } });
  const intakeReviewParams = { status: 'Open' as const, reviewType: 'stage-one-gmail-intake-problem' };
  const { data: intakeReviews } = useListReviewItems(intakeReviewParams, { query: { enabled: Boolean(id), queryKey: getListReviewItemsQueryKey(intakeReviewParams) } });
  const intakeProblems = (intakeReviews ?? []).filter((item) => item.relatedRecordId === id);
  const [editing, setEditing] = useState(false);
  const updateRequest = useUpdateRecordsRequest();
  const mutateRef = useRef(updateRequest.mutate);
  mutateRef.current = updateRequest.mutate;

  const handleSubmit = (values: RecordsRequestFormValues) => {
    mutateRef.current({ id, data: payloadFromValues(values) }, {
      onSuccess: (updated) => {
        queryClient.setQueryData(getGetRecordsRequestQueryKey(id), updated);
        queryClient.invalidateQueries({ queryKey: getListRecordsRequestsQueryKey() });
        setEditing(false);
      },
    });
  };

  return (
    <div >
      <div >
        <div className="flex items-center justify-between gap-3"><Link href="/records-requests" className="inline-flex items-center gap-2 text-xs text-[#666666] hover:text-[#111111]" data-testid="link-back-records-request-detail"><ArrowLeft size={14} /> Back to requests</Link>{request && !editing && <Button variant="outline" size="sm" className="gap-2" onClick={() => setEditing(true)} data-testid="button-edit-records-request-top"><Edit3 size={14} /> Edit</Button>}</div>
        {isLoading ? <div className="mt-10"><DetailSkeleton /></div> : isError || !request ? (
          <div className="mt-12 rounded-[6px] border border-destructive/25 bg-[#FFFFFF] px-6 py-14 text-center" data-testid="error-records-request-detail"><h1 className="font-sans text-[24px] font-semibold text-[#111111]">Request unavailable</h1><p className="mt-2 text-sm text-[#666666]">This request could not be found or loaded.</p><Button variant="outline" className="mt-5" onClick={() => refetch()} data-testid="button-retry-records-request">Try again</Button></div>
        ) : (
          <>
            <div className="mt-8 animate-rise-in"><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Request record</p><div className="mt-2 flex items-center gap-2 flex-wrap min-w-0">
<h1 className="font-sans text-[24px] font-semibold text-[#111111]" data-testid="heading-records-request-detail">{editing ? 'Edit request' : request.shortTitle}</h1>
<HelpTooltip ariaLabel="Help for Request details">{editing ? 'Update the request details used by your records operations team.' : `Permanent request record · ${request.id}`}</HelpTooltip>
</div></div>
             <div className="mt-8">{editing ? <div className="max-w-[920px]"><RecordsRequestForm request={request} isSaving={updateRequest.isPending} onSubmit={handleSubmit} onCancel={() => setEditing(false)} />{updateRequest.isError && <p className="mt-4 text-sm text-destructive" data-testid="error-update-records-request">{serverErrorMessage(updateRequest.error) ?? 'We couldn’t save these changes. Please try again.'}</p>}</div> : <DetailView request={request} deliveries={deliveries ?? []} deliveriesLoading={deliveriesLoading} deliveriesError={deliveriesError} intakeProblems={intakeProblems} onEdit={() => setEditing(true)} />}</div>
          </>
        )}
      </div>
    </div>
  );
}