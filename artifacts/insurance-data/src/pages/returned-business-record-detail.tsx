import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ArrowUpRight, CalendarDays, CheckCircle2, Download, Edit3, FileArchive, FileText, MapPin, PencilLine } from 'lucide-react';
import { Link, useLocation, useParams } from 'wouter';
import {
  getDownloadSourceFileUrl,
  getGetReturnedBusinessRecordQueryKey,
  getListReturnedBusinessRecordsQueryKey,
  getListRecordsRequestReturnedBusinessRecordsQueryKey,
  useGetReturnedBusinessRecord,
  useUpdateReturnedBusinessRecord,
} from '@workspace/api-client-react';
import type { ReturnedBusinessRecord } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { ReturnedBusinessRecordForm, returnedBusinessRecordPayload, type ReturnedBusinessRecordFormValues } from '@/components/returned-business-record-form';
import { ReturnedBusinessRecordCoiRecordsSection } from '@/components/returned-business-record-coi-records-section';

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

function DetailSkeleton() {
  return <div className="animate-pulse space-y-5" data-testid="loading-returned-business-record"><div className="h-4 w-40 rounded bg-muted" /><div className="h-12 w-3/5 rounded bg-muted" /><div className="h-4 w-2/5 rounded bg-muted" /><div className="grid gap-4 md:grid-cols-2"><div className="h-48 rounded-lg bg-muted" /><div className="h-48 rounded-lg bg-muted" /></div><div className="h-56 rounded-lg bg-muted" /></div>;
}

function DetailView({ record, onEdit }: { record: ReturnedBusinessRecord; onEdit: () => void }) {
  return (
    <div className="space-y-5 animate-rise-in">
      <section className="relative overflow-hidden rounded-lg border border-border bg-card p-6 shadow-xs sm:p-7" data-testid="card-returned-business-record-overview">
        <div className="absolute inset-y-0 left-0 w-1 bg-accent" />
        <div className="flex flex-col justify-between gap-5 sm:flex-row sm:items-start"><div className="min-w-0"><span className="inline-flex rounded-full border border-primary/20 bg-primary/7 px-2.5 py-1 font-mono text-[9px] uppercase tracking-[0.1em] text-primary">Returned evidence</span><h2 className="mt-4 max-w-[760px] break-words font-serif text-[clamp(1.8rem,4vw,2.65rem)] leading-tight tracking-[-0.035em]" data-testid="text-returned-business-record-name">{record.businessName}</h2><p className="mt-2 break-all font-mono text-[10px] text-muted-foreground" data-testid="text-returned-business-record-permanent-id">{record.id}</p></div><Button variant="outline" className="gap-2 self-start" onClick={onEdit} data-testid="button-edit-returned-business-record"><PencilLine size={15} /> Edit details</Button></div>
        <div className="mt-7 grid gap-5 border-t border-border/75 pt-5 sm:grid-cols-3"><div><p className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">Public entity</p><Link href={`/public-entities/${record.publicEntity.id}`} className="mt-2 inline-flex items-start gap-2 text-sm font-semibold text-primary underline-offset-4 hover:underline" data-testid="link-detail-returned-business-record-public-entity"><MapPin size={15} className="mt-0.5 shrink-0 text-primary/70" /><span>{record.publicEntity.officialName}<span className="block text-xs font-normal text-muted-foreground">{record.publicEntity.city}, {record.publicEntity.state}</span></span></Link></div><div><p className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">Relevant date</p><p className="mt-2 flex items-center gap-2 text-sm" data-testid="text-detail-returned-relevant-date"><CalendarDays size={14} className="text-primary/70" />{dateLabel(record.relevantDate)}</p></div><div><p className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">Recorded</p><p className="mt-2 text-sm" data-testid="text-returned-business-record-created">{dateTimeLabel(record.createdAt)}</p></div></div>
      </section>
      <div className="grid gap-5 md:grid-cols-[1.1fr_0.9fr]">
        <section className="rounded-lg border border-border bg-card p-6 shadow-xs sm:p-7" data-testid="card-returned-business-record-details"><div><p className="font-mono text-[10px] uppercase tracking-[0.15em] text-primary/70">Returned fields</p><h2 className="mt-2 font-serif text-[24px] tracking-[-0.03em]">Record details</h2></div><dl className="mt-6 grid gap-4 border-t border-border/75 pt-5 sm:grid-cols-2">{[['Vendor number', record.vendorNumber, 'text-returned-vendor-number'], ['Contract or order', record.contractOrOrderNumber, 'text-returned-contract-number'], ['Responsible department', record.responsibleDepartment, 'text-returned-department'], ['Source location', record.sourceLocation, 'text-returned-source-location']].map(([label, value, testId]) => <div key={label}><dt className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">{label}</dt><dd className="mt-2 break-words text-sm" data-testid={testId}>{value || 'Not recorded'}</dd></div>)}<div className="sm:col-span-2"><dt className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">Work description</dt><dd className="mt-2 whitespace-pre-wrap text-sm leading-7 text-foreground/85" data-testid="text-returned-work-description">{record.workDescription || 'Not recorded'}</dd></div></dl></section>
        <section className="rounded-lg border border-border bg-card p-6 shadow-xs sm:p-7" data-testid="card-returned-business-record-relationships"><div><p className="font-mono text-[10px] uppercase tracking-[0.15em] text-primary/70">Source chain</p><h2 className="mt-2 font-serif text-[24px] tracking-[-0.03em]">Relationships</h2></div><div className="mt-6 space-y-4 border-t border-border/75 pt-5"><div><p className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">Records request</p><Link href={`/records-requests/${record.recordsRequest.id}`} className="mt-2 inline-flex items-start gap-2 text-sm font-semibold text-primary underline-offset-4 hover:underline" data-testid="link-detail-returned-business-record-request"><span>{record.recordsRequest.shortTitle}<span className="block font-mono text-[10px] font-normal text-muted-foreground">{record.recordsRequest.id}</span></span><ArrowUpRight size={13} className="mt-0.5" /></Link></div>{record.delivery ? <div><p className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">Delivery</p><Link href={`/deliveries/${record.delivery.id}`} className="mt-2 inline-flex items-start gap-2 text-sm font-semibold text-primary underline-offset-4 hover:underline" data-testid="link-detail-returned-business-record-delivery"><span>{record.delivery.deliveryType}<span className="block font-mono text-[10px] font-normal text-muted-foreground">{record.delivery.id}</span></span><ArrowUpRight size={13} className="mt-0.5" /></Link></div> : <div><p className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">Delivery</p><p className="mt-2 text-sm italic text-muted-foreground" data-testid="text-detail-returned-business-record-no-delivery">No delivery linked</p></div>}{record.sourceFile && record.delivery ? <div><p className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">Source file</p><div className="mt-2 flex items-start justify-between gap-3"><div className="flex min-w-0 items-start gap-2 text-sm"><FileArchive size={15} className="mt-0.5 shrink-0 text-primary/70" /><span className="min-w-0"><span className="block break-all font-semibold">{record.sourceFile.originalFilename}</span><span className="mt-1 block break-all font-mono text-[10px] text-muted-foreground">{record.sourceFile.id}</span></span></div><Button asChild variant="outline" size="sm" className="shrink-0 gap-2"><a href={getDownloadSourceFileUrl(record.delivery.id, record.sourceFile.id)} download={record.sourceFile.originalFilename} data-testid="download-detail-returned-source-file"><Download size={14} /> Download</a></Button></div></div> : <div><p className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">Source file</p><p className="mt-2 text-sm italic text-muted-foreground" data-testid="text-detail-returned-business-record-no-source-file">No source file linked</p></div>}</div></section>
      </div>
       <ReturnedBusinessRecordCoiRecordsSection returnedBusinessRecordId={record.id} />
       <section className="rounded-lg border border-border bg-card p-6 shadow-xs sm:p-7" data-testid="card-returned-business-record-notes-detail"><div className="flex justify-between gap-4"><div><p className="font-mono text-[10px] uppercase tracking-[0.15em] text-primary/70">Working context</p><h2 className="mt-2 font-serif text-[24px] tracking-[-0.03em]">Notes</h2></div><FileText size={18} className="text-muted-foreground" /></div><p className="mt-6 whitespace-pre-wrap border-t border-border/75 pt-5 text-sm leading-7 text-foreground/85" data-testid="text-detail-returned-business-record-notes">{record.notes || 'No internal notes have been added.'}</p></section>
      <div className="flex items-center gap-2 text-[11px] text-muted-foreground"><CheckCircle2 size={14} className="text-chart-3" /> Last updated {dateTimeLabel(record.updatedAt)}</div>
    </div>
  );
}

export default function ReturnedBusinessRecordDetail() {
  const params = useParams<{ id: string }>();
  const [, setLocation] = useLocation();
  const queryClient = useQueryClient();
  const id = params.id ?? '';
  const { data: record, isLoading, isError, refetch } = useGetReturnedBusinessRecord(id, { query: { enabled: Boolean(id), queryKey: getGetReturnedBusinessRecordQueryKey(id) } });
  const [editing, setEditing] = useState(false);
  const updateRecord = useUpdateReturnedBusinessRecord();
  const mutateRef = useRef(updateRecord.mutate);
  mutateRef.current = updateRecord.mutate;

  const handleSubmit = (values: ReturnedBusinessRecordFormValues) => {
    mutateRef.current({ id, data: returnedBusinessRecordPayload(values) }, { onSuccess: (updated) => { queryClient.setQueryData(getGetReturnedBusinessRecordQueryKey(id), updated); queryClient.invalidateQueries({ queryKey: getListReturnedBusinessRecordsQueryKey() }); queryClient.invalidateQueries({ queryKey: getListRecordsRequestReturnedBusinessRecordsQueryKey(record?.recordsRequestId ?? updated.recordsRequestId) }); queryClient.invalidateQueries({ queryKey: getListRecordsRequestReturnedBusinessRecordsQueryKey(updated.recordsRequestId) }); setEditing(false); } });
  };

  return <div className="app-grid min-h-[100dvh]"><div className="mx-auto max-w-[1120px] px-5 py-8 sm:px-8 lg:px-12 lg:py-11"><div className="flex items-center justify-between gap-3"><Link href={record ? `/records-requests/${record.recordsRequest.id}` : '/returned-business-records'} className="inline-flex items-center gap-2 text-xs text-muted-foreground hover:text-foreground" data-testid="link-back-returned-business-record-detail"><ArrowLeft size={14} /> Back to {record ? 'request' : 'returned records'}</Link>{record && !editing && <Button variant="outline" size="sm" className="gap-2" onClick={() => setEditing(true)} data-testid="button-edit-returned-business-record-top"><Edit3 size={14} /> Edit</Button>}</div>{isLoading ? <div className="mt-10"><DetailSkeleton /></div> : isError || !record ? <div className="mt-12 rounded-lg border border-destructive/25 bg-card px-6 py-14 text-center" data-testid="error-returned-business-record-detail"><h1 className="font-serif text-2xl">Record unavailable</h1><p className="mt-2 text-sm text-muted-foreground">This returned business record could not be found or loaded.</p><Button variant="outline" className="mt-5" onClick={() => refetch()} data-testid="button-retry-returned-business-record">Try again</Button></div> : <><div className="mt-8 animate-rise-in"><p className="font-mono text-[10px] uppercase tracking-[0.17em] text-primary/70">Returned business record</p><h1 className="mt-2 font-serif text-[clamp(2.2rem,5vw,3.5rem)] leading-none tracking-[-0.045em]" data-testid="heading-returned-business-record-detail">{editing ? 'Edit returned record' : record.businessName}</h1><p className="mt-3 max-w-[720px] text-sm leading-6 text-muted-foreground">{editing ? 'Update source-evidence fields while keeping the permanent ID and relationships intact.' : `Permanent source-evidence record · ${record.id}`}</p></div><div className="mt-8">{editing ? <div className="max-w-[920px]"><ReturnedBusinessRecordForm record={record} isSaving={updateRecord.isPending} onSubmit={handleSubmit} onCancel={() => setEditing(false)} />{updateRecord.isError && <p className="mt-4 text-sm text-destructive" data-testid="error-update-returned-business-record">We could not save these changes. Please try again.</p>}</div> : <DetailView record={record} onEdit={() => setEditing(true)} />}</div></>}</div></div>;
}