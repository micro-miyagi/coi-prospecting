import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ArrowUpRight, CalendarDays, CheckCircle2, ClipboardList, Edit3, ExternalLink, FileClock, Inbox, Mail, MapPin, PencilLine, Plus } from 'lucide-react';
import { Link, useLocation, useParams } from 'wouter';
import { getGetRecordsRequestQueryKey, getListDeliveriesQueryKey, getListRecordsRequestsQueryKey, useGetRecordsRequest, useListDeliveries, useUpdateRecordsRequest } from '@workspace/api-client-react';
import type { Delivery, RecordsRequest } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { RecordsRequestForm, type RecordsRequestFormValues } from '@/components/records-request-form';
import { GmailDraftSection } from '@/components/gmail-draft-section';
import { GmailReplyImportSection } from '@/components/gmail-reply-import-section';
import { ReturnedBusinessRecordsSection } from '@/components/returned-business-records-section';
import { serverErrorMessage } from '@/lib/server-error-message';
import { formatPublicEntityLocation } from './stage-one-records-request-helpers';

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
  if (status === 'Complete') return 'border-chart-3/30 bg-chart-3/10 text-chart-3';
  if (status === 'Action needed' || status === 'Denied or closed') return 'border-destructive/25 bg-destructive/8 text-destructive';
  if (status === 'Sent' || status === 'Acknowledged' || status === 'Partial return') return 'border-primary/20 bg-primary/7 text-primary';
  return 'border-border bg-muted/65 text-muted-foreground';
}

function DetailSkeleton() {
  return <div className="animate-pulse space-y-5" data-testid="loading-records-request"><div className="h-4 w-36 rounded bg-muted" /><div className="h-12 w-3/5 rounded bg-muted" /><div className="h-4 w-2/5 rounded bg-muted" /><div className="grid gap-4 md:grid-cols-[1.1fr_0.9fr]"><div className="h-52 rounded-lg bg-muted" /><div className="h-52 rounded-lg bg-muted" /></div><div className="h-64 rounded-lg bg-muted" /></div>;
}

function DetailView({ request, deliveries, deliveriesLoading, deliveriesError, onEdit }: { request: RecordsRequest; deliveries: Delivery[]; deliveriesLoading: boolean; deliveriesError: boolean; onEdit: () => void }) {
  return (
    <div className="space-y-5 animate-rise-in">
      <section className="relative overflow-hidden rounded-lg border border-border bg-card p-6 shadow-xs sm:p-7" data-testid="card-records-request-overview">
        <div className="absolute inset-y-0 left-0 w-1 bg-accent" />
        <div className="flex flex-col justify-between gap-5 sm:flex-row sm:items-start">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2"><span className={`inline-flex rounded-full border px-2.5 py-1 font-mono text-[9px] uppercase tracking-[0.1em] ${statusClass(request.status)}`} data-testid="status-records-request-detail">{request.status}</span><span className="rounded-full border border-border bg-muted/45 px-2.5 py-1 font-mono text-[9px] uppercase tracking-[0.1em] text-muted-foreground" data-testid="stage-records-request-detail">{request.stage}</span></div>
            <h2 className="mt-4 max-w-[760px] font-serif text-[clamp(1.8rem,4vw,2.65rem)] leading-tight tracking-[-0.035em]" data-testid="text-records-request-title">{request.shortTitle}</h2>
            <p className="mt-2 break-all font-mono text-[10px] text-muted-foreground" data-testid="text-records-request-permanent-id">{request.id}</p>
          </div>
          <Button variant="outline" className="gap-2 self-start" onClick={onEdit} data-testid="button-edit-records-request"><PencilLine size={15} /> Edit details</Button>
        </div>
        <div className="mt-7 grid gap-5 border-t border-border/75 pt-5 sm:grid-cols-3">
          <div><p className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">Public entity</p><Link href={`/public-entities/${request.publicEntity.id}`} className="mt-2 inline-flex items-start gap-2 text-sm font-semibold text-primary underline-offset-4 hover:underline" data-testid="link-related-public-entity"><MapPin size={15} className="mt-0.5 shrink-0 text-primary/70" /><span>{request.publicEntity.officialName}<span className="block text-xs font-normal text-muted-foreground">{formatPublicEntityLocation(request.publicEntity)}</span></span></Link></div>
          <div><p className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">Record state</p><p className="mt-2 text-sm" data-testid="text-records-request-state">{request.state}</p></div>
          <div><p className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">Created</p><p className="mt-2 flex items-center gap-2 text-sm" data-testid="text-records-request-created"><CalendarDays size={14} className="text-primary/70" />{dateTimeLabel(request.createdAt)}</p></div>
        </div>
      </section>

      <div className="grid gap-5 md:grid-cols-[1.15fr_0.85fr]">
        <section className="rounded-lg border border-border bg-card p-6 shadow-xs sm:p-7" data-testid="card-records-request-text">
          <div className="flex items-start justify-between gap-4"><div><p className="font-mono text-[10px] uppercase tracking-[0.15em] text-primary/70">Original ask</p><h2 className="mt-2 font-serif text-[24px] tracking-[-0.03em]">Request language</h2></div><ClipboardList size={18} className="text-muted-foreground" /></div>
          <p className="mt-6 whitespace-pre-wrap border-t border-border/75 pt-5 text-sm leading-7 text-foreground/85" data-testid="text-records-request-body">{request.requestText}</p>
        </section>
        <section className="rounded-lg border border-border bg-card p-6 shadow-xs sm:p-7" data-testid="card-records-request-delivery">
          <div className="flex items-start justify-between gap-4"><div><p className="font-mono text-[10px] uppercase tracking-[0.15em] text-primary/70">Delivery</p><h2 className="mt-2 font-serif text-[24px] tracking-[-0.03em]">Route & reference</h2></div><FileClock size={18} className="text-muted-foreground" /></div>
          <div className="mt-6 space-y-4 border-t border-border/75 pt-5">
            {request.recipientEmail && <a href={`mailto:${request.recipientEmail}`} className="flex items-start gap-3 text-sm text-primary underline-offset-4 hover:underline" data-testid="link-records-request-email"><Mail size={15} className="mt-0.5 text-primary/70" /><span>{request.recipientEmail}</span></a>}
            {request.portalUrl && <a href={request.portalUrl} target="_blank" rel="noreferrer" className="flex items-start gap-3 break-all text-sm text-primary underline-offset-4 hover:underline" data-testid="link-records-request-portal"><ExternalLink size={15} className="mt-0.5 shrink-0 text-primary/70" /><span>{request.portalUrl}</span></a>}
            {request.externalCaseNumber && <div className="flex items-start gap-3 text-sm"><span className="mt-0.5 font-mono text-[10px] uppercase text-muted-foreground">Case</span><span data-testid="text-external-case-number">{request.externalCaseNumber}</span></div>}
            {!request.recipientEmail && !request.portalUrl && !request.externalCaseNumber && <p className="text-sm italic text-muted-foreground">No delivery details have been added.</p>}
          </div>
        </section>
      </div>
      <GmailDraftSection request={request} />
      <GmailReplyImportSection request={request} />
      <ReturnedBusinessRecordsSection requestId={request.id} />

      <section className="rounded-lg border border-border bg-card p-6 shadow-xs sm:p-7" data-testid="card-records-request-follow-up">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start"><div><p className="font-mono text-[10px] uppercase tracking-[0.15em] text-primary/70">Operations log</p><h2 className="mt-2 font-serif text-[24px] tracking-[-0.03em]">Dates & next action</h2></div><Button variant="outline" size="sm" className="gap-2 self-start" onClick={onEdit} data-testid="button-edit-records-request-log"><Edit3 size={14} /> Edit</Button></div>
        <div className="mt-6 grid gap-5 border-t border-border/75 pt-5 sm:grid-cols-2 lg:grid-cols-4">
          <div><p className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">Records from</p><p className="mt-2 flex items-center gap-2 text-sm" data-testid="text-records-start-date"><CalendarDays size={14} className="text-primary/70" />{dateLabel(request.recordsStartDate)}</p></div>
          <div><p className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">Records through</p><p className="mt-2 text-sm" data-testid="text-records-end-date">{dateLabel(request.recordsEndDate)}</p></div>
          <div><p className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">Date sent</p><p className="mt-2 text-sm" data-testid="text-date-sent">{dateLabel(request.dateSent)}</p></div>
          <div><p className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">Follow up on</p><p className="mt-2 text-sm" data-testid="text-follow-up-date">{dateLabel(request.followUpDate)}</p></div>
          <div className="sm:col-span-2 lg:col-span-4"><p className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">Next action</p><p className="mt-2 text-sm leading-6" data-testid="text-next-action">{request.nextAction || 'No next action recorded.'}</p></div>
          {request.notes && <div className="sm:col-span-2 lg:col-span-4"><p className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">Internal notes</p><p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-foreground/80" data-testid="text-records-request-notes">{request.notes}</p></div>}
        </div>
      </section>
      <section className="rounded-lg border border-border bg-card p-6 shadow-xs sm:p-7" data-testid="card-records-request-delivery-history">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
          <div><p className="font-mono text-[10px] uppercase tracking-[0.15em] text-primary/70">Inbound responses</p><h2 className="mt-2 font-serif text-[24px] tracking-[-0.03em]">Delivery history</h2><p className="mt-1 text-xs leading-5 text-muted-foreground">Meaningful responses connected to this request, in received-date order.</p></div>
          <Link href={`/records-requests/${request.id}/deliveries/new`} data-testid="link-add-delivery"><Button variant="outline" size="sm" className="gap-2 self-start"><Plus size={14} /> Add delivery</Button></Link>
        </div>
        <div className="mt-6 border-t border-border/75 pt-5">
          {deliveriesLoading ? <div className="space-y-3 animate-pulse" data-testid="loading-delivery-history"><div className="h-16 rounded-md bg-muted" /><div className="h-16 rounded-md bg-muted" /></div> : deliveriesError ? <div className="rounded-md border border-destructive/20 bg-destructive/5 px-4 py-5 text-sm text-destructive" data-testid="error-delivery-history">Delivery history could not be loaded.</div> : deliveries.length === 0 ? <div className="rounded-md border border-dashed border-border bg-muted/15 px-5 py-9 text-center" data-testid="empty-delivery-history"><Inbox size={20} className="mx-auto text-muted-foreground" /><p className="mt-3 text-sm font-semibold">No deliveries recorded</p><p className="mt-1 text-xs text-muted-foreground">Add the first meaningful inbound response when one arrives.</p></div> : <div className="divide-y divide-border/75" data-testid="list-delivery-history">{deliveries.map((delivery) => <Link href={`/deliveries/${delivery.id}`} key={delivery.id} className="group flex items-start gap-4 py-4 first:pt-0 last:pb-0" data-testid={`row-delivery-${delivery.id}`}><div className="w-[82px] shrink-0"><p className="font-mono text-[10px] uppercase tracking-[0.08em] text-muted-foreground">{dateLabel(delivery.dateReceived)}</p><p className="mt-1 font-mono text-[9px] text-muted-foreground/70">{delivery.deliveryMethod}</p></div><div className="min-w-0 flex-1"><div className="flex items-center gap-2"><p className="text-sm font-semibold text-foreground group-hover:text-primary">{delivery.deliveryType}</p><ArrowUpRight size={13} className="text-muted-foreground/0 transition-all group-hover:translate-x-0.5 group-hover:text-primary" /></div><p className="mt-1 line-clamp-2 text-sm leading-6 text-muted-foreground">{delivery.shortSummary}</p><p className="mt-1 break-all font-mono text-[9px] text-muted-foreground/70">{delivery.id}{delivery.senderName ? ` · ${delivery.senderName}` : ''}</p></div></Link>)}</div>}
        </div>
      </section>
      <div className="flex items-center gap-2 text-[11px] text-muted-foreground"><CheckCircle2 size={14} className="text-chart-3" /> Last updated {dateTimeLabel(request.updatedAt)}</div>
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
    <div className="app-grid min-h-[100dvh]">
      <div className="mx-auto max-w-[1120px] px-5 py-8 sm:px-8 lg:px-12 lg:py-11">
        <div className="flex items-center justify-between gap-3"><Link href="/records-requests" className="inline-flex items-center gap-2 text-xs text-muted-foreground hover:text-foreground" data-testid="link-back-records-request-detail"><ArrowLeft size={14} /> Back to requests</Link>{request && !editing && <Button variant="outline" size="sm" className="gap-2" onClick={() => setEditing(true)} data-testid="button-edit-records-request-top"><Edit3 size={14} /> Edit</Button>}</div>
        {isLoading ? <div className="mt-10"><DetailSkeleton /></div> : isError || !request ? (
          <div className="mt-12 rounded-lg border border-destructive/25 bg-card px-6 py-14 text-center" data-testid="error-records-request-detail"><h1 className="font-serif text-2xl">Request unavailable</h1><p className="mt-2 text-sm text-muted-foreground">This records request could not be found or loaded.</p><Button variant="outline" className="mt-5" onClick={() => refetch()} data-testid="button-retry-records-request">Try again</Button></div>
        ) : (
          <>
            <div className="mt-8 animate-rise-in"><p className="font-mono text-[10px] uppercase tracking-[0.17em] text-primary/70">Records request record</p><h1 className="mt-2 font-serif text-[clamp(2.2rem,5vw,3.5rem)] leading-none tracking-[-0.045em]" data-testid="heading-records-request-detail">{editing ? 'Edit records request' : request.shortTitle}</h1><p className="mt-3 max-w-[720px] text-sm leading-6 text-muted-foreground">{editing ? 'Update the request details used by your records operations team.' : `Permanent request record · ${request.id}`}</p></div>
             <div className="mt-8">{editing ? <div className="max-w-[920px]"><RecordsRequestForm request={request} isSaving={updateRequest.isPending} onSubmit={handleSubmit} onCancel={() => setEditing(false)} />{updateRequest.isError && <p className="mt-4 text-sm text-destructive" data-testid="error-update-records-request">{serverErrorMessage(updateRequest.error) ?? 'We couldn’t save these changes. Please try again.'}</p>}</div> : <DetailView request={request} deliveries={deliveries ?? []} deliveriesLoading={deliveriesLoading} deliveriesError={deliveriesError} onEdit={() => setEditing(true)} />}</div>
          </>
        )}
      </div>
    </div>
  );
}