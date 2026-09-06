import { useMemo, useState } from 'react';
import { AlertCircle, ArrowUpRight, FileArchive, Inbox, Plus, Search } from 'lucide-react';
import { Link } from 'wouter';
import { useListCoiRecords } from '@workspace/api-client-react';
import type { CoiRecord } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { HelpTooltip } from "@/components/help-tooltip";

function dateLabel(value: string | null) {
  if (!value) return '—';
  const date = new Date(`${value.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).format(date);
}

export default function CoiRecordsList() {
  const { data: records, isLoading, isError, refetch } = useListCoiRecords();
  const [query, setQuery] = useState('');
  const list = records ?? [];
  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return list;
    return list.filter((record) => `${record.insuredName} ${record.certificateHolder ?? ''} ${record.returnedBusinessRecord.businessName} ${record.sourceFile.originalFilename} ${record.id}`.toLowerCase().includes(term));
  }, [list, query]);

  return (
    <div >
      <div >
        <div className="animate-rise-in">
          <div className="flex items-center gap-2 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]"><span>Workspace</span><span className="text-accent-foreground/45">/</span><span className="text-[#111111]">COIs</span></div>
          <div className="mt-7 flex flex-col justify-between gap-6 lg:flex-row lg:items-end">
            <div><div className="flex items-center gap-3"><p className="font-sans text-[11px] uppercase tracking-[0.17em] text-[#666666]">Certificate evidence</p></div><div className="mt-3 flex items-center gap-2 flex-wrap min-w-0">
<h1 className="font-sans text-[24px] font-semibold text-[#111111]" data-testid="heading-coi-records">COIs</h1>
<HelpTooltip ariaLabel="More info about cois">Preserve the connection between Vendor List entries and the source files containing their certificates of insurance.</HelpTooltip>
</div></div>
            <Link href="/coi-records/new" className="inline-flex h-11 items-center justify-center gap-2 rounded-md border border-primary bg-primary px-4 text-sm font-medium text-[#FFFFFF] hover-elevate" data-testid="link-add-coi-record"><Plus size={16} />  Add COI</Link>
          </div>
        </div>
        <div className="mt-9 grid gap-3 border-y border-[#DDDDDD] py-4 sm:grid-cols-3 sm:gap-0 sm:divide-x sm:divide-border/75 animate-rise-in delay-1"><div className="px-1 sm:px-5 sm:first:pl-0"><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Total captured</p><p className="mt-1 font-sans text-[24px] font-semibold text-[#111111]" data-testid="text-total-coi-records">{isLoading ? '—' : list.length}</p></div><div className="px-1 sm:px-5"><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">With issue date</p><p className="mt-1 font-sans text-[24px] font-semibold text-[#111111]" data-testid="text-coi-records-with-issue-date">{isLoading ? '—' : list.filter((record) => Boolean(record.certificateIssueDate)).length}</p></div><div className="px-1 sm:px-5"><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Source files referenced</p><p className="mt-1 font-sans text-[24px] font-semibold text-[#111111]" data-testid="text-coi-records-source-files">{isLoading ? '—' : new Set(list.map((record) => record.sourceFileId)).size}</p></div></div>
        <div className="mt-7 flex flex-col gap-3 animate-rise-in delay-2 lg:flex-row lg:items-center lg:justify-between"><div className="relative w-full lg:max-w-[450px]"><Search size={16} className="pointer-events-none absolute left-3.5 top-3 text-[#666666]" /><Input type="search" value={query} onChange={(event) => setQuery(event.target.value)} className="h-10 rounded-md border-[#DDDDDD] bg-[#FFFFFF]/70 pl-10 shadow-none" placeholder="Search insured, business, file or ID" data-testid="input-search-coi-records" /></div><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">{filtered.length} of {list.length} records shown</p></div>
        <div className="mt-4 animate-rise-in delay-3">
          {isLoading ? <div className="space-y-2" data-testid="loading-coi-records">{[1, 2, 3, 4].map((item) => <div key={item} className="grid animate-pulse gap-3 rounded-md border border-[#DDDDDD] bg-[#FFFFFF] px-5 py-4 md:grid-cols-[1.25fr_1.1fr_1.1fr_130px_24px]"><div className="h-3 w-3/5 rounded bg-muted" /><div className="h-3 w-3/5 rounded bg-muted" /><div className="h-3 w-3/5 rounded bg-muted" /><div className="h-3 w-2/3 rounded bg-muted" /><div className="h-4 w-4 rounded bg-muted" /></div>)}</div> : isError ? <div className="rounded-[6px] border border-destructive/25 bg-[#FFFFFF] px-6 py-12 text-center" data-testid="error-coi-records"><h2 className="mt-3 font-sans text-xl font-semibold text-[#111111]">COIs unavailable</h2><p className="mt-1 text-sm text-[#666666]">We could not load the certificate evidence records.</p><Button variant="outline" className="mt-5" onClick={() => refetch()} data-testid="button-retry-coi-records">Try again</Button></div> : filtered.length === 0 ? <div className="rounded-[6px] border border-dashed border-[#DDDDDD] bg-[#FFFFFF]/65 px-6 py-16 text-center" data-testid="empty-coi-records"><div className="mt-5 flex items-center gap-2 flex-wrap min-w-0">
<h2 className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">{list.length === 0 ? 'No COIs yet' : 'No records match that search'}</h2>
<HelpTooltip ariaLabel="Help for COI empty state">{list.length === 0 ? 'Add a certificate record after a Vendor List entry and source file are available.' : 'Try a different insured name, business, source file, or permanent ID.'}</HelpTooltip>
</div>{list.length === 0 && <Link href="/coi-records/new" className="mt-6 inline-flex min-h-10 items-center gap-2 rounded-md border border-primary bg-primary px-4 text-sm font-medium text-[#FFFFFF]" data-testid="link-empty-add-coi-record"><Plus size={16} />  Add first COI</Link>}</div> : <div className="overflow-hidden rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] shadow-none"><div className="hidden grid-cols-[1.25fr_1.1fr_1.1fr_130px_24px] gap-4 border-b border-[#DDDDDD] bg-muted/35 px-5 py-3 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666] md:grid"><span>Insured as shown</span><span>Vendor List entry</span><span>Source file</span><span>Issue date</span><span /></div><div className="divide-y divide-border/75" data-testid="list-coi-records">{filtered.map((record: CoiRecord) => <Link href={`/coi-records/${record.id}`} key={record.id} className="group grid gap-2 px-5 py-4 hover:bg-[#F5F5F5] md:grid-cols-[1.25fr_1.1fr_1.1fr_130px_24px] md:items-center md:gap-4" data-testid={`row-coi-record-${record.id}`}><div className="min-w-0"><div className="flex items-center gap-2"><p className="truncate text-sm font-semibold text-[#111111]">{record.insuredName}</p><ArrowUpRight size={14} className="shrink-0 text-[#666666]/0 transition-all group-hover:translate-x-0.5 group-hover:text-[#111111]" /></div><p className="mt-1 truncate font-sans text-[10px] text-[#666666]">{record.id}</p></div><div className="flex items-center gap-2 md:block"><span className="font-sans text-[9px] uppercase tracking-wider text-[#666666] md:hidden">Vendor List entry</span><span className="truncate text-xs text-[#111111]/75">{record.returnedBusinessRecord.businessName}</span></div><div className="flex items-center gap-2 md:block"><span className="font-sans text-[9px] uppercase tracking-wider text-[#666666] md:hidden">Source file</span><span className="flex items-center gap-1.5 truncate text-xs text-[#111111]/75"><FileArchive size={13} className="shrink-0 text-[#111111]/65" />{record.sourceFile.originalFilename}</span></div><div className="flex items-center gap-2 md:block"><span className="font-sans text-[9px] uppercase tracking-wider text-[#666666] md:hidden">Issue date</span><span className="text-xs text-[#666666]">{dateLabel(record.certificateIssueDate)}</span></div><ArrowUpRight size={15} className="hidden text-[#666666]/50 group-hover:text-[#111111] md:block" /></Link>)}</div><div className="border-t border-[#DDDDDD] bg-muted/20 px-5 py-3 text-[11px] text-[#666666]" data-testid="text-coi-record-result-count">Showing {filtered.length} of {list.length} records</div></div>}
        </div>
        <p className="mt-6 flex items-center gap-2 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]/65"><span className="h-1.5 w-1.5 rounded-[6px] bg-chart-3" /> Source evidence · No extraction</p>
      </div>
    </div>
  );
}