import { useMemo, useState } from 'react';
import { AlertCircle, ArrowUpRight, ClipboardCheck, Inbox, Plus, Search } from 'lucide-react';
import { Link } from 'wouter';
import { useListCommercialRiskProfiles } from '@workspace/api-client-react';
import type { CommercialRiskProfileSummary } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

function dateLabel(value: string | null) {
  if (!value) return 'Not verified';
  const date = new Date(`${value.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(date.getTime())) return 'Not verified';
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).format(date);
}

function statusClass(status: CommercialRiskProfileSummary['profileStatus']) {
  if (status === 'Current') return 'border-chart-3/30 bg-chart-3/10 text-chart-3';
  if (status === 'Stale') return 'border-chart-5/35 bg-chart-5/10 text-chart-5';
  if (status === 'Archived') return 'border-muted-foreground/20 bg-muted/50 text-muted-foreground';
  return 'border-accent/60 bg-accent/20 text-primary';
}

export default function CommercialRiskProfilesList() {
  const { data: profiles, isLoading, isError, refetch } = useListCommercialRiskProfiles();
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('All statuses');
  const list = profiles ?? [];
  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    return list.filter((profile) => {
      const matchesStatus = status === 'All statuses' || profile.profileStatus === status;
      const matchesTerm = !term || `${profile.companyName} ${profile.id} ${profile.profileStatus} ${profile.internalNotes ?? ''}`.toLowerCase().includes(term);
      return matchesStatus && matchesTerm;
    });
  }, [list, query, status]);

  return (
    <div className="app-grid min-h-[100dvh]">
      <div className="mx-auto max-w-[1380px] px-5 py-8 sm:px-8 lg:px-12 lg:py-11">
        <div className="animate-rise-in">
          <div className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.16em] text-muted-foreground"><span>Workspace</span><span className="text-accent-foreground/45">/</span><span className="text-primary">Commercial risk profiles</span></div>
          <div className="mt-7 flex flex-col justify-between gap-6 lg:flex-row lg:items-end">
            <div>
              <div className="flex items-center gap-3"><span className="flex h-9 w-9 items-center justify-center rounded-lg border border-accent/55 bg-accent/20 text-primary"><ClipboardCheck size={19} strokeWidth={1.8} /></span><p className="font-mono text-[11px] uppercase tracking-[0.17em] text-primary/70">Underwriting workspace</p></div>
              <h1 className="mt-3 font-serif text-[clamp(2.2rem,5vw,3.55rem)] leading-[0.98] tracking-[-0.045em]" data-testid="heading-commercial-risk-profiles">Commercial risk profiles</h1>
              <p className="mt-3 max-w-[700px] text-[15px] leading-6 text-muted-foreground">A living operator view of company risk — grounded in returned business records and certificates of insurance.</p>
            </div>
            <Link href="/commercial-risk-profiles/new" className="inline-flex h-11 items-center justify-center gap-2 rounded-md border border-primary bg-primary px-4 text-sm font-medium text-primary-foreground hover-elevate" data-testid="link-add-commercial-risk-profile"><Plus size={16} /> New risk profile</Link>
          </div>
        </div>

        <div className="mt-9 grid gap-3 border-y border-border/75 py-4 sm:grid-cols-4 sm:gap-0 sm:divide-x sm:divide-border/75 animate-rise-in delay-1">
          <div className="px-1 sm:px-5 sm:first:pl-0"><p className="font-mono text-[10px] uppercase tracking-[0.15em] text-muted-foreground">Total profiles</p><p className="mt-1 font-serif text-[27px] leading-none tracking-[-0.03em]" data-testid="text-total-commercial-risk-profiles">{isLoading ? '—' : list.length}</p></div>
          <div className="px-1 sm:px-5"><p className="font-mono text-[10px] uppercase tracking-[0.15em] text-muted-foreground">Current</p><p className="mt-1 font-serif text-[27px] leading-none tracking-[-0.03em]">{isLoading ? '—' : list.filter((profile) => profile.profileStatus === 'Current').length}</p></div>
          <div className="px-1 sm:px-5"><p className="font-mono text-[10px] uppercase tracking-[0.15em] text-muted-foreground">Needs review</p><p className="mt-1 font-serif text-[27px] leading-none tracking-[-0.03em]">{isLoading ? '—' : list.filter((profile) => profile.profileStatus === 'Stale').length}</p></div>
          <div className="px-1 sm:px-5"><p className="font-mono text-[10px] uppercase tracking-[0.15em] text-muted-foreground">Source links</p><p className="mt-1 font-serif text-[27px] leading-none tracking-[-0.03em]">{isLoading ? '—' : list.reduce((total, profile) => total + profile.returnedBusinessRecordCount + profile.coiRecordCount, 0)}</p></div>
        </div>

        <div className="mt-7 flex flex-col gap-3 animate-rise-in delay-2 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex w-full flex-col gap-3 sm:flex-row lg:max-w-[690px]">
            <div className="relative w-full sm:max-w-[440px]"><Search size={16} className="pointer-events-none absolute left-3.5 top-3 text-muted-foreground" /><Input type="search" value={query} onChange={(event) => setQuery(event.target.value)} className="h-10 rounded-md border-border/90 bg-card/70 pl-10 shadow-none" placeholder="Search company, status, notes or ID" data-testid="input-search-commercial-risk-profiles" /></div>
            <select value={status} onChange={(event) => setStatus(event.target.value)} className="h-10 rounded-md border border-border/90 bg-card/70 px-3 text-sm text-foreground shadow-none focus:outline-none focus:ring-2 focus:ring-ring" aria-label="Filter profiles by status" data-testid="select-filter-commercial-risk-profile-status"><option>All statuses</option><option>Draft</option><option>Current</option><option>Stale</option><option>Archived</option></select>
          </div>
          <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">{filtered.length} of {list.length} profiles shown</p>
        </div>

        <div className="mt-4 animate-rise-in delay-3">
          {isLoading ? <div className="space-y-2" data-testid="loading-commercial-risk-profiles">{[1, 2, 3, 4].map((item) => <div key={item} className="grid animate-pulse gap-3 rounded-md border border-border/70 bg-card px-5 py-4 md:grid-cols-[1.3fr_150px_140px_150px_24px]"><div className="h-3 w-3/5 rounded bg-muted" /><div className="h-5 w-20 rounded-full bg-muted" /><div className="h-3 w-2/3 rounded bg-muted" /><div className="h-3 w-2/3 rounded bg-muted" /><div className="h-4 w-4 rounded bg-muted" /></div>)}</div>
            : isError ? <div className="rounded-lg border border-destructive/25 bg-card px-6 py-12 text-center" data-testid="error-commercial-risk-profiles"><AlertCircle size={24} className="mx-auto text-destructive" /><h2 className="mt-3 font-serif text-xl">Risk profiles unavailable</h2><p className="mt-1 text-sm text-muted-foreground">We could not load the underwriting workspace.</p><Button variant="outline" className="mt-5" onClick={() => refetch()} data-testid="button-retry-commercial-risk-profiles">Try again</Button></div>
            : filtered.length === 0 ? <div className="rounded-lg border border-dashed border-border bg-card/65 px-6 py-16 text-center" data-testid="empty-commercial-risk-profiles"><span className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-accent/25 text-primary"><Inbox size={21} strokeWidth={1.6} /></span><h2 className="mt-5 font-serif text-[24px] tracking-[-0.025em]">{list.length === 0 ? 'No risk profiles yet' : 'No profiles match that filter'}</h2><p className="mx-auto mt-2 max-w-[510px] text-sm leading-6 text-muted-foreground">{list.length === 0 ? 'Create a profile for an existing company when there is enough source evidence to begin a review.' : 'Try a different company, status, note, or permanent ID.'}</p>{list.length === 0 && <Link href="/commercial-risk-profiles/new" className="mt-6 inline-flex min-h-10 items-center gap-2 rounded-md border border-primary bg-primary px-4 text-sm font-medium text-primary-foreground" data-testid="link-empty-add-commercial-risk-profile"><Plus size={16} /> Create first profile</Link>}</div>
            : <div className="overflow-hidden rounded-lg border border-border/90 bg-card shadow-xs"><div className="hidden grid-cols-[1.3fr_150px_140px_150px_24px] gap-4 border-b border-border bg-muted/35 px-5 py-3 font-mono text-[10px] uppercase tracking-[0.13em] text-muted-foreground md:grid"><span>Company / profile</span><span>Status</span><span>Source links</span><span>Last verified</span><span /></div><div className="divide-y divide-border/75" data-testid="list-commercial-risk-profiles">{filtered.map((profile: CommercialRiskProfileSummary) => <Link href={`/commercial-risk-profiles/${profile.id}`} key={profile.id} className="group grid gap-2 px-5 py-4 hover:bg-accent/10 md:grid-cols-[1.3fr_150px_140px_150px_24px] md:items-center md:gap-4" data-testid={`row-commercial-risk-profile-${profile.id}`}><div className="min-w-0"><div className="flex items-center gap-2"><p className="truncate text-sm font-semibold text-foreground">{profile.companyName}</p><ArrowUpRight size={14} className="shrink-0 text-muted-foreground/0 transition-all group-hover:translate-x-0.5 group-hover:text-primary" /></div><p className="mt-1 truncate font-mono text-[10px] text-muted-foreground">{profile.id} · v{profile.profileVersion}</p></div><div className="flex items-center gap-2 md:block"><span className="font-mono text-[9px] uppercase tracking-wider text-muted-foreground md:hidden">Status</span><span className={`inline-flex rounded-full border px-2.5 py-1 font-mono text-[9px] uppercase tracking-[0.09em] ${statusClass(profile.profileStatus)}`}>{profile.profileStatus}</span></div><div className="flex items-center gap-2 md:block"><span className="font-mono text-[9px] uppercase tracking-wider text-muted-foreground md:hidden">Source links</span><span className="text-xs text-foreground/75">{profile.returnedBusinessRecordCount} returned · {profile.coiRecordCount} COI</span></div><div className="flex items-center gap-2 md:block"><span className="font-mono text-[9px] uppercase tracking-wider text-muted-foreground md:hidden">Verified</span><span className="text-xs text-muted-foreground">{dateLabel(profile.lastVerifiedDate)}</span></div><ArrowUpRight size={15} className="hidden text-muted-foreground/50 group-hover:text-primary md:block" /></Link>)}</div><div className="border-t border-border bg-muted/20 px-5 py-3 text-[11px] text-muted-foreground" data-testid="text-commercial-risk-profile-result-count">Showing {filtered.length} of {list.length} profiles</div></div>}
        </div>
        <p className="mt-6 flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground/65"><span className="h-1.5 w-1.5 rounded-full bg-chart-3" /> Operator-maintained · Source evidence remains unchanged</p>
      </div>
    </div>
  );
}