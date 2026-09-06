import { useMemo, useState } from 'react';
import { AlertCircle, ArrowUpRight, Building2, Inbox, Plus, Search } from 'lucide-react';
import { Link } from 'wouter';
import { useListCompanies } from '@workspace/api-client-react';
import type { CompanySummary } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { HelpTooltip } from "@/components/help-tooltip";

function locationLabel(company: CompanySummary) {
  return [company.city, company.state].filter(Boolean).join(', ') || 'No address recorded';
}

function alternateNamesLabel(company: CompanySummary) {
  return company.alternateNames.map((alternateName) => alternateName.name).join(', ') || '—';
}

export default function CompaniesList() {
  const { data: companies, isLoading, isError, refetch } = useListCompanies();
  const [query, setQuery] = useState('');
  const list = companies ?? [];
  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return list;
    return list.filter((company) => `${company.legalName} ${company.alternateNames.map((alternateName) => alternateName.name).join(' ')} ${company.city ?? ''} ${company.state ?? ''} ${company.id}`.toLowerCase().includes(term));
  }, [list, query]);
  const connectedRecords = list.reduce((total, company) => total + company.returnedBusinessRecordCount, 0);

  return (
    <div >
      <div >
        <div className="animate-rise-in">
          <div className="flex items-center gap-2 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]"><span>Workspace</span><span className="text-accent-foreground/45">/</span><span className="text-[#111111]">Vendors</span></div>
          <div className="mt-7 flex flex-col justify-between gap-6 lg:flex-row lg:items-end">
            <div><div className="flex items-center gap-3"><p className="font-sans text-[11px] uppercase tracking-[0.17em] text-[#666666]">Normalized identities</p></div><div className="mt-3 flex items-center gap-2 flex-wrap min-w-0">
<h1 className="font-sans text-[24px] font-semibold text-[#111111]" data-testid="heading-companies">Vendors</h1>
<HelpTooltip ariaLabel="More info about vendors">The operator-maintained business directory. Connect source records here only after deciding they represent the same vendor.</HelpTooltip>
</div></div>
            <Link href="/companies/new" className="inline-flex h-11 items-center justify-center gap-2 rounded-md border border-primary bg-primary px-4 text-sm font-medium text-[#FFFFFF] hover-elevate" data-testid="link-add-company"><Plus size={16} />  Add vendor</Link>
          </div>
        </div>
        <div className="mt-9 grid gap-3 border-y border-[#DDDDDD] py-4 sm:grid-cols-3 sm:gap-0 sm:divide-x sm:divide-border/75 animate-rise-in delay-1">
          <div className="px-1 sm:px-5 sm:first:pl-0"><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Total vendors</p><p className="mt-1 font-sans text-[24px] font-semibold text-[#111111]" data-testid="text-total-companies">{isLoading ? '—' : list.length}</p></div>
          <div className="px-1 sm:px-5"><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">With connected evidence</p><p className="mt-1 font-sans text-[24px] font-semibold text-[#111111]" data-testid="text-companies-with-evidence">{isLoading ? '—' : list.filter((company) => company.returnedBusinessRecordCount > 0).length}</p></div>
          <div className="px-1 sm:px-5"><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Connected source records</p><p className="mt-1 font-sans text-[24px] font-semibold text-[#111111]" data-testid="text-connected-returned-records">{isLoading ? '—' : connectedRecords}</p></div>
        </div>
        <div className="mt-7 flex flex-col gap-3 animate-rise-in delay-2 lg:flex-row lg:items-center lg:justify-between"><div className="relative w-full lg:max-w-[470px]"><Search size={16} className="pointer-events-none absolute left-3.5 top-3 text-[#666666]" /><Input type="search" value={query} onChange={(event) => setQuery(event.target.value)} className="h-10 rounded-md border-[#DDDDDD] bg-[#FFFFFF]/70 pl-10 shadow-none" placeholder="Search vendor, alternate name, city or ID" data-testid="input-search-companies" /></div><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">{filtered.length} of {list.length}  vendors shown</p></div>
        <div className="mt-4 animate-rise-in delay-3">
          {isLoading ? <div className="space-y-2" data-testid="loading-companies">{[1, 2, 3, 4].map((item) => <div key={item} className="grid animate-pulse gap-3 rounded-md border border-[#DDDDDD] bg-[#FFFFFF] px-5 py-4 md:grid-cols-[1.3fr_1fr_1fr_150px_24px]"><div className="h-3 w-3/5 rounded bg-muted" /><div className="h-3 w-3/5 rounded bg-muted" /><div className="h-3 w-3/5 rounded bg-muted" /><div className="h-3 w-2/3 rounded bg-muted" /><div className="h-4 w-4 rounded bg-muted" /></div>)}</div> : isError ? <div className="rounded-[6px] border border-destructive/25 bg-[#FFFFFF] px-6 py-12 text-center" data-testid="error-companies"><h2 className="mt-3 font-sans text-xl font-semibold text-[#111111]">Vendors unavailable</h2><p className="mt-1 text-sm text-[#666666]">We could not load the normalized vendor directory.</p><Button variant="outline" className="mt-5" onClick={() => refetch()} data-testid="button-retry-companies">Try again</Button></div> : filtered.length === 0 ? <div className="rounded-[6px] border border-dashed border-[#DDDDDD] bg-[#FFFFFF]/65 px-6 py-16 text-center" data-testid="empty-companies"><div className="mt-5 flex items-center gap-2 flex-wrap min-w-0">
<h2 className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">{list.length === 0 ? 'No vendors yet' : 'No vendors match that search'}</h2>
<HelpTooltip ariaLabel="Help for Vendor empty state">{list.length === 0 ? 'Add a vendor identity before manually connecting any vendor lists.' : 'Try a different Vendor Name, alternate name, location, or permanent ID.'}</HelpTooltip>
</div>{list.length === 0 && <Link href="/companies/new" className="mt-6 inline-flex items-center gap-2 rounded-md border border-primary bg-primary px-4 py-2.5 text-sm font-medium text-[#FFFFFF]" data-testid="link-empty-add-company"><Plus size={16} />  Add first vendor</Link>}</div> : <div className="overflow-hidden rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] shadow-none"><div className="hidden grid-cols-[1.3fr_1fr_1fr_150px_24px] gap-4 border-b border-[#DDDDDD] bg-muted/35 px-5 py-3 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666] md:grid"><span>Vendor</span><span>Alternate names</span><span>Location</span><span>Connected records</span><span /></div><div className="divide-y divide-border/75" data-testid="list-companies">{filtered.map((company) => <Link href={`/companies/${company.id}`} key={company.id} className="group grid gap-2 px-5 py-4 hover:bg-[#F5F5F5] md:grid-cols-[1.3fr_1fr_1fr_150px_24px] md:items-center md:gap-4" data-testid={`row-company-${company.id}`}><div className="min-w-0"><div className="flex items-center gap-2"><p className="truncate text-sm font-semibold text-[#111111]">{company.legalName}</p><ArrowUpRight size={14} className="shrink-0 text-[#666666]/0 transition-all group-hover:translate-x-0.5 group-hover:text-[#111111]" /></div><p className="mt-1 truncate font-sans text-[10px] text-[#666666]">{company.id}</p></div><div className="flex items-center gap-2 md:block"><span className="font-sans text-[9px] uppercase tracking-wider text-[#666666] md:hidden">Alternate names</span><span className="truncate text-xs text-[#111111]/75">{alternateNamesLabel(company)}</span></div><div className="flex items-center gap-2 md:block"><span className="font-sans text-[9px] uppercase tracking-wider text-[#666666] md:hidden">Location</span><span className="truncate text-xs text-[#111111]/75">{locationLabel(company)}</span></div><div className="flex items-center gap-2 md:block"><span className="font-sans text-[9px] uppercase tracking-wider text-[#666666] md:hidden">Connected records</span><span className="text-xs text-[#111111]/75">{company.returnedBusinessRecordCount} returned {company.returnedBusinessRecordCount === 1 ? 'record' : 'records'}</span></div><ArrowUpRight size={15} className="hidden text-[#666666]/50 group-hover:text-[#111111] md:block" /></Link>)}</div><div className="border-t border-[#DDDDDD] bg-muted/20 px-5 py-3 text-[11px] text-[#666666]" data-testid="text-company-result-count">Showing {filtered.length} of {list.length}  vendors</div></div>}
        </div>
        <p className="mt-6 flex items-center gap-2 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]/65"><span className="h-1.5 w-1.5 rounded-[6px] bg-chart-3" /> Manual identity decisions · Source evidence stays unchanged</p>
      </div>
    </div>
  );
}