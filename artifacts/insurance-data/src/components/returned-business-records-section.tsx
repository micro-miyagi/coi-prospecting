import { AlertCircle, ArrowUpRight, Inbox, Plus } from 'lucide-react';
import { Link } from 'wouter';
import { getListRecordsRequestReturnedBusinessRecordsQueryKey, useListRecordsRequestReturnedBusinessRecords } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';

function dateLabel(value: string | null) {
  if (!value) return 'No date';
  const date = new Date(`${value.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(date.getTime())) return 'No date';
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).format(date);
}

export function ReturnedBusinessRecordsSection({ requestId }: { requestId: string }) {
  const { data: records, isLoading, isError, refetch } = useListRecordsRequestReturnedBusinessRecords(requestId, {
    query: { enabled: Boolean(requestId), queryKey: getListRecordsRequestReturnedBusinessRecordsQueryKey(requestId) },
  });
  const list = records ?? [];

  return (
    <section className="rounded-lg border border-border bg-card p-6 shadow-xs sm:p-7" data-testid="card-records-request-returned-business-records">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
        <div><p className="font-mono text-[10px] uppercase tracking-[0.15em] text-primary/70">Source return</p><h2 className="mt-2 font-serif text-[24px] tracking-[-0.03em]">Returned business records</h2><p className="mt-1 max-w-[640px] text-xs leading-5 text-muted-foreground">Business names captured from this request, with their permanent IDs and source relationships intact.</p></div>
        <Link href={`/returned-business-records/new?requestId=${encodeURIComponent(requestId)}`} className="inline-flex min-h-8 shrink-0 items-center justify-center gap-2 rounded-md border border-[color:var(--button-outline)] px-3 text-xs font-medium shadow-xs hover-elevate" data-testid="link-add-returned-business-record"><Plus size={14} /> Add record</Link>
      </div>
      <div className="mt-6 border-t border-border/75 pt-5">
        {isLoading ? <div className="space-y-3 animate-pulse" data-testid="loading-request-returned-business-records"><div className="h-16 rounded-md bg-muted" /><div className="h-16 rounded-md bg-muted" /></div> : isError ? <div className="flex items-center gap-2 rounded-md border border-destructive/25 bg-destructive/5 px-4 py-4 text-sm text-destructive" data-testid="error-request-returned-business-records"><AlertCircle size={16} /> Records could not be loaded. <Button variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => refetch()}>Try again</Button></div> : list.length === 0 ? <div className="rounded-md border border-dashed border-border bg-muted/15 px-5 py-9 text-center" data-testid="empty-request-returned-business-records"><Inbox size={20} className="mx-auto text-muted-foreground" /><p className="mt-3 text-sm font-semibold">No returned business records</p><p className="mt-1 text-xs text-muted-foreground">Record a business exactly as it appears in a response.</p><Link href={`/returned-business-records/new?requestId=${encodeURIComponent(requestId)}`} className="mt-4 inline-flex items-center gap-2 text-xs font-semibold text-primary underline-offset-4 hover:underline" data-testid="link-empty-add-returned-business-record"><Plus size={13} /> Add the first record</Link></div> : <div className="divide-y divide-border/75" data-testid="list-request-returned-business-records">{list.map((record) => <Link href={`/returned-business-records/${record.id}`} key={record.id} className="group flex items-start gap-4 py-4 first:pt-0 last:pb-0" data-testid={`row-request-returned-business-record-${record.id}`}><div className="w-[88px] shrink-0"><p className="font-mono text-[10px] uppercase tracking-[0.08em] text-muted-foreground">{dateLabel(record.relevantDate)}</p><p className="mt-1 font-mono text-[9px] text-muted-foreground/70">Evidence</p></div><div className="min-w-0 flex-1"><div className="flex items-center gap-2"><p className="text-sm font-semibold group-hover:text-primary">{record.businessName}</p><ArrowUpRight size={13} className="text-muted-foreground/0 transition-all group-hover:translate-x-0.5 group-hover:text-primary" /></div><p className="mt-1 line-clamp-2 text-sm leading-6 text-muted-foreground">{record.workDescription || record.sourceLocation || 'No description recorded.'}</p><p className="mt-1 break-all font-mono text-[9px] text-muted-foreground/70">{record.id}{record.vendorNumber ? ` · vendor ${record.vendorNumber}` : ''}</p></div></Link>)}</div>}
      </div>
    </section>
  );
}