import { useMemo, useState } from 'react';
import { AlertCircle, ArrowUpRight, Building2, Inbox, Plus, Search } from 'lucide-react';
import { Link } from 'wouter';
import { useListCompanies } from '@workspace/api-client-react';
import type { CompanySummary } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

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
    <div className="app-grid min-h-[100dvh]">
      <div className="mx-auto max-w-[1380px] px-5 py-8 sm:px-8 lg:px-12 lg:py-11">
        <div className="animate-rise-in">
          <div className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.16em] text-muted-foreground"><span>Workspace</span><span className="text-accent-foreground/45">/</span><span className="text-primary">Companies</span></div>
          <div className="mt-7 flex flex-col justify-between gap-6 lg:flex-row lg:items-end">
            <div><div className="flex items-center gap-3"><span className="flex h-9 w-9 items-center justify-center rounded-lg border border-accent/55 bg-accent/20 text-primary"><Building2 size={19} strokeWidth={1.8} /></span><p className="font-mono text-[11px] uppercase tracking-[0.17em] text-primary/70">Normalized identities</p></div><h1 className="mt-3 font-serif text-[clamp(2.2rem,5vw,3.55rem)] leading-[0.98] tracking-[-0.045em]" data-testid="heading-companies">Companies</h1><p className="mt-3 max-w-[680px] text-[15px] leading-6 text-muted-foreground">The operator-maintained business directory. Connect source records here only after deciding they represent the same company.</p></div>
            <Link href="/companies/new" className="inline-flex h-11 items-center justify-center gap-2 rounded-md border border-primary bg-primary px-4 text-sm font-medium text-primary-foreground hover-elevate" data-testid="link-add-company"><Plus size={16} /> Add company</Link>
          </div>
        </div>
        <div className="mt-9 grid gap-3 border-y border-border/75 py-4 sm:grid-cols-3 sm:gap-0 sm:divide-x sm:divide-border/75 animate-rise-in delay-1">
          <div className="px-1 sm:px-5 sm:first:pl-0"><p className="font-mono text-[10px] uppercase tracking-[0.15em] text-muted-foreground">Total companies</p><p className="mt-1 font-serif text-[27px] leading-none tracking-[-0.03em]" data-testid="text-total-companies">{isLoading ? '—' : list.length}</p></div>
          <div className="px-1 sm:px-5"><p className="font-mono text-[10px] uppercase tracking-[0.15em] text-muted-foreground">With connected evidence</p><p className="mt-1 font-serif text-[27px] leading-none tracking-[-0.03em]" data-testid="text-companies-with-evidence">{isLoading ? '—' : list.filter((company) => company.returnedBusinessRecordCount > 0).length}</p></div>
          <div className="px-1 sm:px-5"><p className="font-mono text-[10px] uppercase tracking-[0.15em] text-muted-foreground">Connected source records</p><p className="mt-1 font-serif text-[27px] leading-none tracking-[-0.03em]" data-testid="text-connected-returned-records">{isLoading ? '—' : connectedRecords}</p></div>
        </div>
        <div className="mt-7 flex flex-col gap-3 animate-rise-in delay-2 lg:flex-row lg:items-center lg:justify-between"><div className="relative w-full lg:max-w-[470px]"><Search size={16} className="pointer-events-none absolute left-3.5 top-3 text-muted-foreground" /><Input type="search" value={query} onChange={(event) => setQuery(event.target.value)} className="h-10 rounded-md border-border/90 bg-card/70 pl-10 shadow-none" placeholder="Search company, alternate name, city or ID" data-testid="input-search-companies" /></div><p className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">{filtered.length} of {list.length} companies shown</p></div>
        <div className="mt-4 animate-rise-in delay-3">
          {isLoading ? <div className="space-y-2" data-testid="loading-companies">{[1, 2, 3, 4].map((item) => <div key={item} className="grid animate-pulse gap-3 rounded-md border border-border/70 bg-card px-5 py-4 md:grid-cols-[1.3fr_1fr_1fr_150px_24px]"><div className="h-3 w-3/5 rounded bg-muted" /><div className="h-3 w-3/5 rounded bg-muted" /><div className="h-3 w-3/5 rounded bg-muted" /><div className="h-3 w-2/3 rounded bg-muted" /><div className="h-4 w-4 rounded bg-muted" /></div>)}</div> : isError ? <div className="rounded-lg border border-destructive/25 bg-card px-6 py-12 text-center" data-testid="error-companies"><AlertCircle size={24} className="mx-auto text-destructive" /><h2 className="mt-3 font-serif text-xl">Companies unavailable</h2><p className="mt-1 text-sm text-muted-foreground">We could not load the normalized company directory.</p><Button variant="outline" className="mt-5" onClick={() => refetch()} data-testid="button-retry-companies">Try again</Button></div> : filtered.length === 0 ? <div className="rounded-lg border border-dashed border-border bg-card/65 px-6 py-16 text-center" data-testid="empty-companies"><span className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-accent/25 text-primary"><Inbox size={21} strokeWidth={1.6} /></span><h2 className="mt-5 font-serif text-[24px] tracking-[-0.025em]">{list.length === 0 ? 'No companies yet' : 'No companies match that search'}</h2><p className="mx-auto mt-2 max-w-[500px] text-sm leading-6 text-muted-foreground">{list.length === 0 ? 'Add a company identity before manually connecting any returned business records.' : 'Try a different Company Name, alternate name, location, or permanent ID.'}</p>{list.length === 0 && <Link href="/companies/new" className="mt-6 inline-flex items-center gap-2 rounded-md border border-primary bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground" data-testid="link-empty-add-company"><Plus size={16} /> Add first company</Link>}</div> : <div className="overflow-hidden rounded-lg border border-border/90 bg-card shadow-xs"><div className="hidden grid-cols-[1.3fr_1fr_1fr_150px_24px] gap-4 border-b border-border bg-muted/35 px-5 py-3 font-mono text-[10px] uppercase tracking-[0.13em] text-muted-foreground md:grid"><span>Company</span><span>Alternate names</span><span>Location</span><span>Connected records</span><span /></div><div className="divide-y divide-border/75" data-testid="list-companies">{filtered.map((company) => <Link href={`/companies/${company.id}`} key={company.id} className="group grid gap-2 px-5 py-4 hover:bg-accent/10 md:grid-cols-[1.3fr_1fr_1fr_150px_24px] md:items-center md:gap-4" data-testid={`row-company-${company.id}`}><div className="min-w-0"><div className="flex items-center gap-2"><p className="truncate text-sm font-semibold text-foreground">{company.legalName}</p><ArrowUpRight size={14} className="shrink-0 text-muted-foreground/0 transition-all group-hover:translate-x-0.5 group-hover:text-primary" /></div><p className="mt-1 truncate font-mono text-[10px] text-muted-foreground">{company.id}</p></div><div className="flex items-center gap-2 md:block"><span className="font-mono text-[9px] uppercase tracking-wider text-muted-foreground md:hidden">Alternate names</span><span className="truncate text-xs text-foreground/75">{alternateNamesLabel(company)}</span></div><div className="flex items-center gap-2 md:block"><span className="font-mono text-[9px] uppercase tracking-wider text-muted-foreground md:hidden">Location</span><span className="truncate text-xs text-foreground/75">{locationLabel(company)}</span></div><div className="flex items-center gap-2 md:block"><span className="font-mono text-[9px] uppercase tracking-wider text-muted-foreground md:hidden">Connected records</span><span className="text-xs text-foreground/75">{company.returnedBusinessRecordCount} returned {company.returnedBusinessRecordCount === 1 ? 'record' : 'records'}</span></div><ArrowUpRight size={15} className="hidden text-muted-foreground/50 group-hover:text-primary md:block" /></Link>)}</div><div className="border-t border-border bg-muted/20 px-5 py-3 text-[11px] text-muted-foreground" data-testid="text-company-result-count">Showing {filtered.length} of {list.length} companies</div></div>}
        </div>
        <p className="mt-6 flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground/65"><span className="h-1.5 w-1.5 rounded-full bg-chart-3" /> Manual identity decisions · Source evidence stays unchanged</p>
      </div>
    </div>
  );
}