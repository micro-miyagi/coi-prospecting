import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ArrowUpRight, CalendarDays, CheckCircle2, Download, Edit3, ExternalLink, FileArchive, FileText, PencilLine } from 'lucide-react';
import { Link, useLocation, useParams } from 'wouter';
import {
  getDownloadSourceFileUrl,
  getGetCoiRecordQueryKey,
  getListCoiRecordsQueryKey,
  getListReturnedBusinessRecordCoiRecordsQueryKey,
  useGetCoiRecord,
  useUpdateCoiRecord,
} from '@workspace/api-client-react';
import type { CoiRecord } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { CoiRecordForm, coiRecordPayload, type CoiRecordFormValues } from '@/components/coi-record-form';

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
  return <div className="animate-pulse space-y-5" data-testid="loading-coi-record"><div className="h-4 w-40 rounded bg-muted" /><div className="h-12 w-3/5 rounded bg-muted" /><div className="h-4 w-2/5 rounded bg-muted" /><div className="grid gap-4 md:grid-cols-2"><div className="h-48 rounded-lg bg-muted" /><div className="h-48 rounded-lg bg-muted" /></div><div className="h-56 rounded-lg bg-muted" /></div>;
}

function DetailView({ record, onEdit }: { record: CoiRecord; onEdit: () => void }) {
  return (
    <div className="space-y-5 animate-rise-in">
      <section className="relative overflow-hidden rounded-lg border border-border bg-card p-6 shadow-xs sm:p-7" data-testid="card-coi-record-overview">
        <div className="absolute inset-y-0 left-0 w-1 bg-accent" />
        <div className="flex flex-col justify-between gap-5 sm:flex-row sm:items-start"><div className="min-w-0"><span className="inline-flex rounded-full border border-primary/20 bg-primary/7 px-2.5 py-1 font-mono text-[9px] uppercase tracking-[0.1em] text-primary">Certificate evidence</span><h2 className="mt-4 max-w-[760px] break-words font-serif text-[clamp(1.8rem,4vw,2.65rem)] leading-tight tracking-[-0.035em]" data-testid="text-coi-insured-name">{record.insuredName}</h2><p className="mt-2 break-all font-mono text-[10px] text-muted-foreground" data-testid="text-coi-record-permanent-id">{record.id}</p></div><Button variant="outline" className="gap-2 self-start" onClick={onEdit} data-testid="button-edit-coi-record"><PencilLine size={15} /> Edit details</Button></div>
        <div className="mt-7 grid gap-5 border-t border-border/75 pt-5 sm:grid-cols-3"><div><p className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">Returned business</p><Link href={`/returned-business-records/${record.returnedBusinessRecord.id}`} className="mt-2 inline-flex items-start gap-2 text-sm font-semibold text-primary underline-offset-4 hover:underline" data-testid="link-coi-returned-business-record"><span>{record.returnedBusinessRecord.businessName}<span className="block font-mono text-[10px] font-normal text-muted-foreground">{record.returnedBusinessRecord.id}</span></span><ArrowUpRight size={13} className="mt-0.5" /></Link></div><div><p className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">Certificate issue date</p><p className="mt-2 flex items-center gap-2 text-sm" data-testid="text-coi-certificate-issue-date"><CalendarDays size={14} className="text-primary/70" />{dateLabel(record.certificateIssueDate)}</p></div><div><p className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">Recorded</p><p className="mt-2 text-sm" data-testid="text-coi-record-created">{dateTimeLabel(record.createdAt)}</p></div></div>
      </section>
      <div className="grid gap-5 md:grid-cols-[1.1fr_0.9fr]">
        <section className="rounded-lg border border-border bg-card p-6 shadow-xs sm:p-7" data-testid="card-coi-record-details"><div><p className="font-mono text-[10px] uppercase tracking-[0.15em] text-primary/70">Evidence fields</p><h2 className="mt-2 font-serif text-[24px] tracking-[-0.03em]">Certificate details</h2></div><dl className="mt-6 grid gap-4 border-t border-border/75 pt-5 sm:grid-cols-2"><div><dt className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">Certificate holder</dt><dd className="mt-2 break-words text-sm" data-testid="text-coi-certificate-holder">{record.certificateHolder || 'Not recorded'}</dd></div><div><dt className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">Source location</dt><dd className="mt-2 break-words text-sm" data-testid="text-coi-source-location">{record.sourceLocation || 'Not recorded'}</dd></div></dl></section>
        <section className="rounded-lg border border-border bg-card p-6 shadow-xs sm:p-7" data-testid="card-coi-record-source-file"><div><p className="font-mono text-[10px] uppercase tracking-[0.15em] text-primary/70">Original evidence</p><h2 className="mt-2 font-serif text-[24px] tracking-[-0.03em]">Source file</h2></div><div className="mt-6 border-t border-border/75 pt-5"><div className="flex items-start gap-2 text-sm"><FileArchive size={15} className="mt-0.5 shrink-0 text-primary/70" /><span className="min-w-0"><span className="block break-all font-semibold" data-testid="text-coi-source-filename">{record.sourceFile.originalFilename}</span><span className="mt-1 block break-all font-mono text-[10px] text-muted-foreground">{record.sourceFile.id}</span></span></div><div className="mt-5 flex flex-wrap gap-2"><Button asChild variant="outline" size="sm" className="gap-2"><Link href={`/deliveries/${record.sourceFile.deliveryId}`} data-testid="link-coi-source-delivery"><ExternalLink size={14} /> Open delivery</Link></Button><Button asChild size="sm" className="gap-2"><a href={getDownloadSourceFileUrl(record.sourceFile.deliveryId, record.sourceFile.id)} download={record.sourceFile.originalFilename} data-testid="download-coi-source-file"><Download size={14} /> Download file</a></Button></div></div></section>
      </div>
      <section className="rounded-lg border border-border bg-card p-6 shadow-xs sm:p-7" data-testid="card-coi-record-notes-detail"><div className="flex justify-between gap-4"><div><p className="font-mono text-[10px] uppercase tracking-[0.15em] text-primary/70">Working context</p><h2 className="mt-2 font-serif text-[24px] tracking-[-0.03em]">Notes</h2></div><FileText size={18} className="text-muted-foreground" /></div><p className="mt-6 whitespace-pre-wrap border-t border-border/75 pt-5 text-sm leading-7 text-foreground/85" data-testid="text-coi-record-notes">{record.notes || 'No internal notes have been added.'}</p></section>
      <div className="flex items-center gap-2 text-[11px] text-muted-foreground"><CheckCircle2 size={14} className="text-chart-3" /> Last updated {dateTimeLabel(record.updatedAt)}</div>
    </div>
  );
}

export default function CoiRecordDetail() {
  const params = useParams<{ id: string }>();
  const [, setLocation] = useLocation();
  const queryClient = useQueryClient();
  const id = params.id ?? '';
  const { data: record, isLoading, isError, refetch } = useGetCoiRecord(id, { query: { enabled: Boolean(id), queryKey: getGetCoiRecordQueryKey(id) } });
  const [editing, setEditing] = useState(false);
  const updateRecord = useUpdateCoiRecord();
  const mutateRef = useRef(updateRecord.mutate);
  mutateRef.current = updateRecord.mutate;

  const handleSubmit = (values: CoiRecordFormValues) => {
    mutateRef.current({ id, data: coiRecordPayload(values) }, { onSuccess: (updated) => { queryClient.setQueryData(getGetCoiRecordQueryKey(id), updated); queryClient.invalidateQueries({ queryKey: getListCoiRecordsQueryKey() }); queryClient.invalidateQueries({ queryKey: getListReturnedBusinessRecordCoiRecordsQueryKey(record?.returnedBusinessRecordId ?? updated.returnedBusinessRecordId) }); queryClient.invalidateQueries({ queryKey: getListReturnedBusinessRecordCoiRecordsQueryKey(updated.returnedBusinessRecordId) }); setEditing(false); } });
  };

  return <div className="app-grid min-h-[100dvh]"><div className="mx-auto max-w-[1120px] px-5 py-8 sm:px-8 lg:px-12 lg:py-11"><div className="flex items-center justify-between gap-3"><Link href={record ? `/returned-business-records/${record.returnedBusinessRecord.id}` : '/coi-records'} className="inline-flex items-center gap-2 text-xs text-muted-foreground hover:text-foreground" data-testid="link-back-coi-record-detail"><ArrowLeft size={14} /> Back to {record ? 'returned record' : 'COI records'}</Link>{record && !editing && <Button variant="outline" size="sm" className="gap-2" onClick={() => setEditing(true)} data-testid="button-edit-coi-record-top"><Edit3 size={14} /> Edit</Button>}</div>{isLoading ? <div className="mt-10"><DetailSkeleton /></div> : isError || !record ? <div className="mt-12 rounded-lg border border-destructive/25 bg-card px-6 py-14 text-center" data-testid="error-coi-record-detail"><h1 className="font-serif text-2xl">Record unavailable</h1><p className="mt-2 text-sm text-muted-foreground">This COI record could not be found or loaded.</p><Button variant="outline" className="mt-5" onClick={() => refetch()} data-testid="button-retry-coi-record">Try again</Button></div> : <><div className="mt-8 animate-rise-in"><p className="font-mono text-[10px] uppercase tracking-[0.17em] text-primary/70">COI record</p><h1 className="mt-2 font-serif text-[clamp(2.2rem,5vw,3.5rem)] leading-none tracking-[-0.045em]" data-testid="heading-coi-record-detail">{editing ? 'Edit COI record' : record.insuredName}</h1><p className="mt-3 max-w-[720px] text-sm leading-6 text-muted-foreground">{editing ? 'Update preserved certificate evidence while keeping the permanent ID.' : `Permanent evidence record · ${record.id}`}</p></div><div className="mt-8">{editing ? <div className="max-w-[920px]"><CoiRecordForm record={record} isSaving={updateRecord.isPending} onSubmit={handleSubmit} onCancel={() => setEditing(false)} />{updateRecord.isError && <p className="mt-4 text-sm text-destructive" data-testid="error-update-coi-record">We could not save these changes. Please try again.</p>}</div> : <DetailView record={record} onEdit={() => setEditing(true)} />}</div></>}</div></div>;
}