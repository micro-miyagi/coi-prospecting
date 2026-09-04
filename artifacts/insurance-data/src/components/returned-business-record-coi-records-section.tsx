import { AlertCircle, ArrowUpRight, CalendarDays, FileArchive, Inbox, Plus } from 'lucide-react';
import { Link } from 'wouter';
import {
  getListReturnedBusinessRecordCoiRecordsQueryKey,
  useListReturnedBusinessRecordCoiRecords,
} from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';

function dateLabel(value: string | null) {
  if (!value) return 'No issue date';
  const date = new Date(`${value.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(date.getTime())) return 'No issue date';
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).format(date);
}

export function ReturnedBusinessRecordCoiRecordsSection({ returnedBusinessRecordId }: { returnedBusinessRecordId: string }) {
  const { data: records, isLoading, isError, refetch } = useListReturnedBusinessRecordCoiRecords(returnedBusinessRecordId, {
    query: { enabled: Boolean(returnedBusinessRecordId), queryKey: getListReturnedBusinessRecordCoiRecordsQueryKey(returnedBusinessRecordId) },
  });
  const list = records ?? [];

  return (
    <section className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-6 shadow-none sm:p-7" data-testid="card-returned-business-record-coi-records">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
        <div><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Certificate evidence</p><h2 className="mt-2 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">COI records</h2><p className="mt-1 max-w-[640px] text-xs leading-5 text-[#666666]">Certificates connected to this returned business record, with the original source file available for review.</p></div>
        <Link href={`/coi-records/new?returnedBusinessRecordId=${encodeURIComponent(returnedBusinessRecordId)}`} className="inline-flex min-h-8 shrink-0 items-center justify-center gap-2 rounded-md border border-[color:var(--button-outline)] px-3 text-xs font-medium shadow-none hover-elevate" data-testid="link-add-coi-record-from-returned-business-record"><Plus size={14} /> Add COI record</Link>
      </div>
      <div className="mt-6 border-t border-[#DDDDDD] pt-5">
        {isLoading ? <div className="space-y-3 animate-pulse" data-testid="loading-returned-business-record-coi-records"><div className="h-16 rounded-md bg-muted" /><div className="h-16 rounded-md bg-muted" /></div> : isError ? <div className="flex items-center gap-2 rounded-md border border-destructive/25 bg-destructive/5 px-4 py-4 text-sm text-destructive" data-testid="error-returned-business-record-coi-records"><AlertCircle size={16} /> COI records could not be loaded. <Button variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => refetch()}>Try again</Button></div> : list.length === 0 ? <div className="rounded-md border border-dashed border-[#DDDDDD] bg-muted/15 px-5 py-9 text-center" data-testid="empty-returned-business-record-coi-records"><Inbox size={20} className="mx-auto text-[#666666]" /><p className="mt-3 text-sm font-semibold">No COI records</p><p className="mt-1 text-xs text-[#666666]">Add a certificate connection when its source file is available.</p><Link href={`/coi-records/new?returnedBusinessRecordId=${encodeURIComponent(returnedBusinessRecordId)}`} className="mt-4 inline-flex items-center gap-2 text-xs font-semibold text-[#111111] underline-offset-4 hover:underline" data-testid="link-empty-add-coi-record-from-returned-business-record"><Plus size={13} /> Add the first COI record</Link></div> : <div className="divide-y divide-border/75" data-testid="list-returned-business-record-coi-records">{list.map((coiRecord) => <Link href={`/coi-records/${coiRecord.id}`} key={coiRecord.id} className="group flex items-start gap-4 py-4 first:pt-0 last:pb-0" data-testid={`row-returned-business-record-coi-record-${coiRecord.id}`}><div className="w-[112px] shrink-0"><p className="flex items-center gap-1.5 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]"><CalendarDays size={12} />{dateLabel(coiRecord.certificateIssueDate)}</p><p className="mt-1 break-all font-sans text-[9px] text-[#666666]/70">{coiRecord.id}</p></div><div className="min-w-0 flex-1"><div className="flex items-center gap-2"><p className="text-sm font-semibold group-hover:text-[#111111]">{coiRecord.insuredName}</p><ArrowUpRight size={13} className="text-[#666666]/0 transition-all group-hover:translate-x-0.5 group-hover:text-[#111111]" /></div><p className="mt-1 flex items-center gap-1.5 truncate text-[14px] text-[#666666]"><FileArchive size={13} className="shrink-0 text-[#111111]/65" />{coiRecord.sourceFile.originalFilename}</p><p className="mt-1 text-xs text-[#666666]">{coiRecord.certificateHolder ? `Holder: ${coiRecord.certificateHolder}` : 'No certificate holder recorded'}</p></div></Link>)}</div>}
      </div>
    </section>
  );
}