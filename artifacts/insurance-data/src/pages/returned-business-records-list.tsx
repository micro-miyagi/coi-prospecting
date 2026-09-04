import { useMemo, useState } from 'react';
import { AlertCircle, ArrowUpRight, FileArchive, Inbox, Plus, Search } from 'lucide-react';
import { Link } from 'wouter';
import { useListReturnedBusinessRecords } from '@workspace/api-client-react';
import type { ReturnedBusinessRecord } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

function dateLabel(value: string | null) {
  if (!value) return '—';
  const date = new Date(`${value.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).format(date);
}

export default function ReturnedBusinessRecordsList() {
  const { data: records, isLoading, isError, refetch } = useListReturnedBusinessRecords();
  const [query, setQuery] = useState('');
  const list = records ?? [];
  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return list;
    return list.filter((record) => `${record.businessName} ${record.vendorNumber ?? ''} ${record.contractOrOrderNumber ?? ''} ${record.publicEntity.officialName} ${record.recordsRequest.shortTitle} ${record.id}`.toLowerCase().includes(term));
  }, [list, query]);

  return (
    <div >
      <div >
        <div className="animate-rise-in">
          <div className="flex items-center gap-2 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]"><span>Workspace</span><span className="text-accent-foreground/45">/</span><span className="text-[#111111]">Returned business records</span></div>
          <div className="mt-7 flex flex-col justify-between gap-6 lg:flex-row lg:items-end">
            <div><div className="flex items-center gap-3"><p className="font-sans text-[11px] uppercase tracking-[0.17em] text-[#666666]">Source evidence</p></div><h1 className="mt-3 font-sans text-[24px] font-semibold text-[#111111]" data-testid="heading-returned-business-records">Returned business records</h1><p className="mt-3 max-w-[620px] text-[14px] text-[#666666]">Preserve the businesses and sole proprietors named in public-records returns, exactly as recorded.</p></div>
            <Link href="/returned-business-records/new" className="inline-flex h-11 items-center justify-center gap-2 rounded-md border border-primary bg-primary px-4 text-sm font-medium text-[#FFFFFF] hover-elevate" data-testid="link-add-returned-business-record"><Plus size={16} /> Add returned record</Link>
          </div>
        </div>
        <div className="mt-9 grid gap-3 border-y border-[#DDDDDD] py-4 sm:grid-cols-2 sm:gap-0 sm:divide-x sm:divide-border/75 animate-rise-in delay-1"><div className="px-1 sm:px-5 sm:first:pl-0"><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Total captured</p><p className="mt-1 font-sans text-[24px] font-semibold text-[#111111]" data-testid="text-total-returned-business-records">{isLoading ? '—' : list.length}</p></div><div className="px-1 sm:px-5"><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">With source file</p><p className="mt-1 font-sans text-[24px] font-semibold text-[#111111]" data-testid="text-returned-business-records-with-source-file">{isLoading ? '—' : list.filter((record) => Boolean(record.sourceFileId)).length}</p></div></div>
        <div className="mt-7 flex flex-col gap-3 animate-rise-in delay-2 lg:flex-row lg:items-center lg:justify-between"><div className="relative w-full lg:max-w-[420px]"><Search size={16} className="pointer-events-none absolute left-3.5 top-3 text-[#666666]" /><Input type="search" value={query} onChange={(event) => setQuery(event.target.value)} className="h-10 rounded-md border-[#DDDDDD] bg-[#FFFFFF]/70 pl-10 shadow-none" placeholder="Search business, entity, request or ID" data-testid="input-search-returned-business-records" /></div><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">{filtered.length} of {list.length} records shown</p></div>
        <div className="mt-4 animate-rise-in delay-3">
          {isLoading ? <div className="space-y-2" data-testid="loading-returned-business-records">{[1, 2, 3, 4].map((item) => <div key={item} className="grid animate-pulse gap-3 rounded-md border border-[#DDDDDD] bg-[#FFFFFF] px-5 py-4 md:grid-cols-[1.3fr_1fr_1fr_120px_24px]"><div className="h-3 w-3/5 rounded bg-muted" /><div className="h-3 w-3/5 rounded bg-muted" /><div className="h-3 w-3/5 rounded bg-muted" /><div className="h-3 w-2/3 rounded bg-muted" /><div className="h-4 w-4 rounded bg-muted" /></div>)}</div> : isError ? <div className="rounded-[6px] border border-destructive/25 bg-[#FFFFFF] px-6 py-12 text-center" data-testid="error-returned-business-records"><h2 className="mt-3 font-sans text-xl font-semibold text-[#111111]">Returned records unavailable</h2><p className="mt-1 text-sm text-[#666666]">We could not load the source-evidence records.</p><Button variant="outline" className="mt-5" onClick={() => refetch()} data-testid="button-retry-returned-business-records">Try again</Button></div> : filtered.length === 0 ? <div className="rounded-[6px] border border-dashed border-[#DDDDDD] bg-[#FFFFFF]/65 px-6 py-16 text-center" data-testid="empty-returned-business-records"><h2 className="mt-5 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">{list.length === 0 ? 'No returned business records yet' : 'No records match that search'}</h2><p className="mx-auto mt-2 max-w-[430px] text-[14px] text-[#666666]">{list.length === 0 ? 'Add one business from a returned public record. The record will remain connected to its request.' : 'Try a different business name, entity, request, or permanent ID.'}</p>{list.length === 0 && <Link href="/returned-business-records/new" className="mt-6 inline-flex min-h-10 items-center gap-2 rounded-md border border-primary bg-primary px-4 text-sm font-medium text-[#FFFFFF]" data-testid="link-empty-add-returned-business-record"><Plus size={16} /> Add first record</Link>}</div> : <div className="overflow-hidden rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] shadow-none"><div className="hidden grid-cols-[1.3fr_1fr_1fr_120px_24px] gap-4 border-b border-[#DDDDDD] bg-muted/35 px-5 py-3 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666] md:grid"><span>Business as returned</span><span>Public entity</span><span>Records request</span><span>Relevant date</span><span /></div><div className="divide-y divide-border/75" data-testid="list-returned-business-records">{filtered.map((record: ReturnedBusinessRecord) => <Link href={`/returned-business-records/${record.id}`} key={record.id} className="group grid gap-2 px-5 py-4 hover:bg-[#F5F5F5] md:grid-cols-[1.3fr_1fr_1fr_120px_24px] md:items-center md:gap-4" data-testid={`row-returned-business-record-${record.id}`}><div className="min-w-0"><div className="flex items-center gap-2"><p className="truncate text-sm font-semibold text-[#111111]">{record.businessName}</p><ArrowUpRight size={14} className="shrink-0 text-[#666666]/0 transition-all group-hover:translate-x-0.5 group-hover:text-[#111111]" /></div><p className="mt-1 truncate font-sans text-[10px] text-[#666666]" data-testid={`text-returned-business-record-id-${record.id}`}>{record.id}</p></div><div className="flex items-center gap-2 md:block"><span className="font-sans text-[9px] uppercase tracking-wider text-[#666666] md:hidden">Entity</span><span className="truncate text-xs text-[#111111]/75">{record.publicEntity.officialName}</span></div><div className="flex items-center gap-2 md:block"><span className="font-sans text-[9px] uppercase tracking-wider text-[#666666] md:hidden">Request</span><span className="truncate text-xs text-[#111111]/75">{record.recordsRequest.shortTitle}</span></div><div className="flex items-center gap-2 md:block"><span className="font-sans text-[9px] uppercase tracking-wider text-[#666666] md:hidden">Date</span><span className="text-xs text-[#666666]">{dateLabel(record.relevantDate)}</span></div><ArrowUpRight size={15} className="hidden text-[#666666]/50 group-hover:text-[#111111] md:block" /></Link>)}</div><div className="border-t border-[#DDDDDD] bg-muted/20 px-5 py-3 text-[11px] text-[#666666]" data-testid="text-returned-business-record-result-count">Showing {filtered.length} of {list.length} records</div></div>}
        </div>
        <p className="mt-6 flex items-center gap-2 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]/65"><span className="h-1.5 w-1.5 rounded-[6px] bg-chart-3" /> Source evidence · No normalization</p>
      </div>
    </div>
  );
}