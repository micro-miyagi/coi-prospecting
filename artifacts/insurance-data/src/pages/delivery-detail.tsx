import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CalendarDays, CheckCircle2, Edit3, Mail, PencilLine, Tag } from 'lucide-react';
import { Link, useLocation, useParams } from 'wouter';
import { getGetDeliveryQueryKey, useGetDelivery, useUpdateDelivery } from '@workspace/api-client-react';
import type { Delivery } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { DeliveryForm, type DeliveryFormValues } from '@/components/delivery-form';
import { SourceFilesSection } from '@/components/source-files-section';

function dateLabel(value: string) {
  const date = new Date(`${value.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(date.getTime())) return 'Not recorded';
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).format(date);
}

function dateTimeLabel(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).format(date);
}

function nullable(value?: string) {
  const trimmed = value?.trim() ?? '';
  return trimmed ? trimmed : null;
}

function payloadFromValues(values: DeliveryFormValues) {
  return {
    dateReceived: values.dateReceived,
    deliveryType: values.deliveryType,
    deliveryMethod: values.deliveryMethod,
    senderName: nullable(values.senderName),
    senderEmail: nullable(values.senderEmail),
    messageSubject: nullable(values.messageSubject),
    externalReferenceNumber: nullable(values.externalReferenceNumber),
    shortSummary: values.shortSummary.trim(),
    notes: nullable(values.notes),
  };
}

function DetailSkeleton() {
  return <div className="animate-pulse space-y-5" data-testid="loading-delivery"><div className="h-4 w-32 rounded bg-muted" /><div className="h-12 w-3/5 rounded bg-muted" /><div className="h-4 w-2/5 rounded bg-muted" /><div className="grid gap-4 md:grid-cols-2"><div className="h-48 rounded-lg bg-muted" /><div className="h-48 rounded-lg bg-muted" /></div><div className="h-56 rounded-lg bg-muted" /></div>;
}

function DetailView({ delivery, onEdit }: { delivery: Delivery; onEdit: () => void }) {
  return (
    <div className="space-y-5 animate-rise-in">
      <section className="relative overflow-hidden rounded-lg border border-border bg-card p-6 shadow-xs sm:p-7" data-testid="card-delivery-overview">
        <div className="absolute inset-y-0 left-0 w-1 bg-accent" />
        <div className="flex flex-col justify-between gap-5 sm:flex-row sm:items-start">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2"><span className="inline-flex rounded-full border border-primary/20 bg-primary/7 px-2.5 py-1 font-mono text-[9px] uppercase tracking-[0.1em] text-primary" data-testid="text-delivery-type">{delivery.deliveryType}</span><span className="rounded-full border border-border bg-muted/45 px-2.5 py-1 font-mono text-[9px] uppercase tracking-[0.1em] text-muted-foreground" data-testid="text-delivery-method">{delivery.deliveryMethod}</span></div>
            <h2 className="mt-4 max-w-[760px] font-serif text-[clamp(1.8rem,4vw,2.65rem)] leading-tight tracking-[-0.035em]" data-testid="text-delivery-summary">{delivery.shortSummary}</h2>
            <p className="mt-2 break-all font-mono text-[10px] text-muted-foreground" data-testid="text-delivery-permanent-id">{delivery.id}</p>
          </div>
          <Button variant="outline" className="gap-2 self-start" onClick={onEdit} data-testid="button-edit-delivery"><PencilLine size={15} /> Edit details</Button>
        </div>
        <div className="mt-7 grid gap-5 border-t border-border/75 pt-5 sm:grid-cols-3">
          <div><p className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">Date received</p><p className="mt-2 flex items-center gap-2 text-sm" data-testid="text-delivery-date-received"><CalendarDays size={14} className="text-primary/70" />{dateLabel(delivery.dateReceived)}</p></div>
          <div><p className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">Records request</p><Link href={`/records-requests/${delivery.recordsRequest.id}`} className="mt-2 inline-flex items-start gap-2 text-sm font-semibold text-primary underline-offset-4 hover:underline" data-testid="link-delivery-records-request"><span>{delivery.recordsRequest.shortTitle}<span className="block font-mono text-[10px] font-normal text-muted-foreground">{delivery.recordsRequest.id}</span></span></Link></div>
          <div><p className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">Added</p><p className="mt-2 text-sm" data-testid="text-delivery-created">{dateTimeLabel(delivery.createdAt)}</p></div>
        </div>
      </section>

      <div className="grid gap-5 md:grid-cols-[0.85fr_1.15fr]">
        <section className="rounded-lg border border-border bg-card p-6 shadow-xs sm:p-7" data-testid="card-delivery-sender">
          <div className="flex items-start justify-between gap-4"><div><p className="font-mono text-[10px] uppercase tracking-[0.15em] text-primary/70">Response source</p><h2 className="mt-2 font-serif text-[24px] tracking-[-0.03em]">Sender</h2></div><Mail size={18} className="text-muted-foreground" /></div>
          <div className="mt-6 space-y-4 border-t border-border/75 pt-5">
            {delivery.senderName && <p className="text-sm" data-testid="text-delivery-sender-name">{delivery.senderName}</p>}
            {delivery.senderEmail && <a href={`mailto:${delivery.senderEmail}`} className="flex items-start gap-3 break-all text-sm text-primary underline-offset-4 hover:underline" data-testid="link-delivery-sender-email"><Mail size={15} className="mt-0.5 shrink-0 text-primary/70" /><span>{delivery.senderEmail}</span></a>}
            {!delivery.senderName && !delivery.senderEmail && <p className="text-sm italic text-muted-foreground">No sender details have been added.</p>}
          </div>
        </section>
        <section className="rounded-lg border border-border bg-card p-6 shadow-xs sm:p-7" data-testid="card-delivery-message">
          <div className="flex items-start justify-between gap-4"><div><p className="font-mono text-[10px] uppercase tracking-[0.15em] text-primary/70">Response details</p><h2 className="mt-2 font-serif text-[24px] tracking-[-0.03em]">Message & reference</h2></div><Tag size={18} className="text-muted-foreground" /></div>
          <div className="mt-6 space-y-4 border-t border-border/75 pt-5">
            <div><p className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">Message subject</p><p className="mt-2 text-sm" data-testid="text-delivery-message-subject">{delivery.messageSubject || 'Not recorded'}</p></div>
            <div><p className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">External case or reference number</p><p className="mt-2 text-sm" data-testid="text-delivery-reference-number">{delivery.externalReferenceNumber || 'Not recorded'}</p></div>
          </div>
        </section>
      </div>

      <SourceFilesSection deliveryId={delivery.id} />

      <section className="rounded-lg border border-border bg-card p-6 shadow-xs sm:p-7" data-testid="card-delivery-notes">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start"><div><p className="font-mono text-[10px] uppercase tracking-[0.15em] text-primary/70">Working context</p><h2 className="mt-2 font-serif text-[24px] tracking-[-0.03em]">Notes</h2></div><Button variant="outline" size="sm" className="gap-2 self-start" onClick={onEdit} data-testid="button-edit-delivery-notes"><Edit3 size={14} /> Edit</Button></div>
        <div className="mt-6 border-t border-border/75 pt-5"><p className="whitespace-pre-wrap text-sm leading-7 text-foreground/85" data-testid="text-delivery-notes">{delivery.notes || 'No internal notes have been added.'}</p></div>
      </section>
      <div className="flex items-center gap-2 text-[11px] text-muted-foreground"><CheckCircle2 size={14} className="text-chart-3" /> Last updated {dateTimeLabel(delivery.updatedAt)}</div>
    </div>
  );
}

export default function DeliveryDetail() {
  const params = useParams<{ id: string }>();
  const [, setLocation] = useLocation();
  const queryClient = useQueryClient();
  const id = params.id ?? '';
  const { data: delivery, isLoading, isError, refetch } = useGetDelivery(id, { query: { enabled: Boolean(id), queryKey: getGetDeliveryQueryKey(id) } });
  const [editing, setEditing] = useState(false);
  const updateDelivery = useUpdateDelivery();
  const mutateRef = useRef(updateDelivery.mutate);
  mutateRef.current = updateDelivery.mutate;

  const handleSubmit = (values: DeliveryFormValues) => {
    mutateRef.current({ id, data: payloadFromValues(values) }, {
      onSuccess: (updated) => {
        queryClient.setQueryData(getGetDeliveryQueryKey(id), updated);
        setEditing(false);
      },
    });
  };

  return (
    <div className="app-grid min-h-[100dvh]">
      <div className="mx-auto max-w-[1120px] px-5 py-8 sm:px-8 lg:px-12 lg:py-11">
        <div className="flex items-center justify-between gap-3"><Link href={delivery ? `/records-requests/${delivery.recordsRequest.id}` : '/records-requests'} className="inline-flex items-center gap-2 text-xs text-muted-foreground hover:text-foreground" data-testid="link-back-delivery-detail"><ArrowLeft size={14} /> Back to request</Link>{delivery && !editing && <Button variant="outline" size="sm" className="gap-2" onClick={() => setEditing(true)} data-testid="button-edit-delivery-top"><Edit3 size={14} /> Edit</Button>}</div>
        {isLoading ? <div className="mt-10"><DetailSkeleton /></div> : isError || !delivery ? (
          <div className="mt-12 rounded-lg border border-destructive/25 bg-card px-6 py-14 text-center" data-testid="error-delivery-detail"><h1 className="font-serif text-2xl">Delivery unavailable</h1><p className="mt-2 text-sm text-muted-foreground">This delivery could not be found or loaded.</p><Button variant="outline" className="mt-5" onClick={() => refetch()} data-testid="button-retry-delivery">Try again</Button></div>
        ) : (
          <>
            <div className="mt-8 animate-rise-in"><p className="font-mono text-[10px] uppercase tracking-[0.17em] text-primary/70">Delivery history record</p><h1 className="mt-2 font-serif text-[clamp(2.2rem,5vw,3.5rem)] leading-none tracking-[-0.045em]" data-testid="heading-delivery-detail">{editing ? 'Edit delivery' : 'Inbound response'}</h1><p className="mt-3 max-w-[720px] text-sm leading-6 text-muted-foreground">{editing ? 'Update the response details while keeping its request connection and permanent ID.' : `Permanent delivery record · ${delivery.id}`}</p></div>
            <div className="mt-8">{editing ? <div className="max-w-[920px]"><DeliveryForm request={delivery.recordsRequest} delivery={delivery} isSaving={updateDelivery.isPending} onSubmit={handleSubmit} onCancel={() => setEditing(false)} />{updateDelivery.isError && <p className="mt-4 text-sm text-destructive" data-testid="error-update-delivery">We couldn’t save these changes. Please try again.</p>}</div> : <DetailView delivery={delivery} onEdit={() => setEditing(true)} />}</div>
          </>
        )}
      </div>
    </div>
  );
}