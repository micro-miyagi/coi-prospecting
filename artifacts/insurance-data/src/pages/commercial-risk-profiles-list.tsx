import { useMemo, useState } from 'react';
import { AlertCircle, ArrowUpRight, ClipboardCheck, Inbox, Plus, Search } from 'lucide-react';
import { Link } from 'wouter';
import { useListCommercialRiskProfiles } from '@workspace/api-client-react';
import type { CommercialRiskProfileSummary } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { HelpTooltip } from "@/components/help-tooltip";

function dateLabel(value: string | null) {
  if (!value) return 'Not verified';
  const date = new Date(`${value.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(date.getTime())) return 'Not verified';
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).format(date);
}

function statusClass(status: CommercialRiskProfileSummary['profileStatus']) {
  if (status === 'Current') return 'border-[#DDDDDD] bg-[#FFFFFF] text-[#111111]';
  if (status === 'Stale') return 'border-[#DDDDDD] bg-[#FFFFFF] text-[#666666]';
  if (status === 'Archived') return 'border-muted-foreground/20 bg-muted/50 text-[#666666]';
  return 'border-[#DDDDDD] bg-[#FFFFFF] text-[#111111]';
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
    <div >
      <div >
        <div className="animate-rise-in">
          <div className="flex items-center gap-2 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]"><span>Workspace</span><span className="text-accent-foreground/45">/</span><span className="text-[#111111]">Risk Profiles</span></div>
          <div className="mt-7 flex flex-col justify-between gap-6 lg:flex-row lg:items-end">
            <div>
              <div className="flex items-center gap-3"><p className="font-sans text-[11px] uppercase tracking-[0.17em] text-[#666666]">Underwriting workspace</p></div>
              <div className="mt-3 flex items-center gap-2 flex-wrap min-w-0">
<h1 className="font-sans text-[24px] font-semibold text-[#111111]" data-testid="heading-commercial-risk-profiles">Risk Profiles</h1>
<HelpTooltip ariaLabel="More info about risk profiles">A living operator view of vendor risk — grounded in vendor lists and certificates of insurance.</HelpTooltip>
</div>

            </div>
            <Link href="/commercial-risk-profiles/new" className="inline-flex h-11 items-center justify-center gap-2 rounded-md border border-primary bg-primary px-4 text-sm font-medium text-[#FFFFFF] hover-elevate" data-testid="link-add-commercial-risk-profile"><Plus size={16} /> New risk profile</Link>
          </div>
        </div>

        <div className="mt-9 grid gap-3 border-y border-[#DDDDDD] py-4 sm:grid-cols-4 sm:gap-0 sm:divide-x sm:divide-border/75 animate-rise-in delay-1">
          <div className="px-1 sm:px-5 sm:first:pl-0"><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Total profiles</p><p className="mt-1 font-sans text-[24px] font-semibold text-[#111111]" data-testid="text-total-commercial-risk-profiles">{isLoading ? '—' : list.length}</p></div>
          <div className="px-1 sm:px-5"><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Current</p><p className="mt-1 font-sans text-[24px] font-semibold text-[#111111]">{isLoading ? '—' : list.filter((profile) => profile.profileStatus === 'Current').length}</p></div>
          <div className="px-1 sm:px-5"><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Needs review</p><p className="mt-1 font-sans text-[24px] font-semibold text-[#111111]">{isLoading ? '—' : list.filter((profile) => profile.profileStatus === 'Stale').length}</p></div>
          <div className="px-1 sm:px-5"><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Source links</p><p className="mt-1 font-sans text-[24px] font-semibold text-[#111111]">{isLoading ? '—' : list.reduce((total, profile) => total + profile.returnedBusinessRecordCount + profile.coiRecordCount, 0)}</p></div>
        </div>

        <div className="mt-7 flex flex-col gap-3 animate-rise-in delay-2 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex w-full flex-col gap-3 sm:flex-row lg:max-w-[690px]">
            <div className="relative w-full sm:max-w-[440px]"><Search size={16} className="pointer-events-none absolute left-3.5 top-3 text-[#666666]" /><Input type="search" value={query} onChange={(event) => setQuery(event.target.value)} className="h-10 rounded-md border-[#DDDDDD] bg-[#FFFFFF]/70 pl-10 shadow-none" placeholder="Search vendor, status, notes or ID" data-testid="input-search-commercial-risk-profiles" /></div>
            <select value={status} onChange={(event) => setStatus(event.target.value)} className="h-10 rounded-md border border-[#DDDDDD] bg-[#FFFFFF]/70 px-3 text-sm text-[#111111] shadow-none focus:outline-none focus:ring-2 focus:ring-ring" aria-label="Filter profiles by status" data-testid="select-filter-commercial-risk-profile-status"><option>All statuses</option><option>Draft</option><option>Current</option><option>Stale</option><option>Archived</option></select>
          </div>
          <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">{filtered.length} of {list.length} profiles shown</p>
        </div>

        <div className="mt-4 animate-rise-in delay-3">
          {isLoading ? <div className="space-y-2" data-testid="loading-commercial-risk-profiles">{[1, 2, 3, 4].map((item) => <div key={item} className="grid animate-pulse gap-3 rounded-md border border-[#DDDDDD] bg-[#FFFFFF] px-5 py-4 md:grid-cols-[1.3fr_150px_140px_150px_24px]"><div className="h-3 w-3/5 rounded bg-muted" /><div className="h-5 w-20 rounded-[6px] bg-muted" /><div className="h-3 w-2/3 rounded bg-muted" /><div className="h-3 w-2/3 rounded bg-muted" /><div className="h-4 w-4 rounded bg-muted" /></div>)}</div>
            : isError ? <div className="rounded-[6px] border border-destructive/25 bg-[#FFFFFF] px-6 py-12 text-center" data-testid="error-commercial-risk-profiles"><h2 className="mt-3 font-sans text-xl font-semibold text-[#111111]">Risk profiles unavailable</h2><p className="mt-1 text-sm text-[#666666]">We could not load the underwriting workspace.</p><Button variant="outline" className="mt-5" onClick={() => refetch()} data-testid="button-retry-commercial-risk-profiles">Try again</Button></div>
            : filtered.length === 0 ? <div className="rounded-[6px] border border-dashed border-[#DDDDDD] bg-[#FFFFFF]/65 px-6 py-16 text-center" data-testid="empty-commercial-risk-profiles"><div className="mt-5 flex items-center gap-2 flex-wrap min-w-0">
<h2 className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">{list.length === 0 ? 'No risk profiles yet' : 'No profiles match that filter'}</h2>
<HelpTooltip ariaLabel="Help for Risk Profiles empty state">{list.length === 0 ? 'Create a profile for an existing vendor when there is enough source evidence to begin a review.' : 'Try a different vendor, status, note, or permanent ID.'}</HelpTooltip>
</div>{list.length === 0 && <Link href="/commercial-risk-profiles/new" className="mt-6 inline-flex min-h-10 items-center gap-2 rounded-md border border-primary bg-primary px-4 text-sm font-medium text-[#FFFFFF]" data-testid="link-empty-add-commercial-risk-profile"><Plus size={16} /> Create first profile</Link>}</div>
            : <div className="overflow-hidden rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] shadow-none"><div className="hidden grid-cols-[1.3fr_150px_140px_150px_24px] gap-4 border-b border-[#DDDDDD] bg-muted/35 px-5 py-3 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666] md:grid"><span>Vendor / profile</span><span>Status</span><span>Source links</span><span>Last verified</span><span /></div><div className="divide-y divide-border/75" data-testid="list-commercial-risk-profiles">{filtered.map((profile: CommercialRiskProfileSummary) => <Link href={`/commercial-risk-profiles/${profile.id}`} key={profile.id} className="group grid gap-2 px-5 py-4 hover:bg-[#F5F5F5] md:grid-cols-[1.3fr_150px_140px_150px_24px] md:items-center md:gap-4" data-testid={`row-commercial-risk-profile-${profile.id}`}><div className="min-w-0"><div className="flex items-center gap-2"><p className="truncate text-sm font-semibold text-[#111111]">{profile.companyName}</p><ArrowUpRight size={14} className="shrink-0 text-[#666666]/0 transition-all group-hover:translate-x-0.5 group-hover:text-[#111111]" /></div><p className="mt-1 truncate font-sans text-[10px] text-[#666666]">{profile.id} · v{profile.profileVersion}</p></div><div className="flex items-center gap-2 md:block"><span className="font-sans text-[9px] uppercase tracking-wider text-[#666666] md:hidden">Status</span><span className={`inline-flex rounded-[6px] border px-2.5 py-1 font-sans text-[9px] uppercase tracking-[0.09em] ${statusClass(profile.profileStatus)}`}>{profile.profileStatus}</span></div><div className="flex items-center gap-2 md:block"><span className="font-sans text-[9px] uppercase tracking-wider text-[#666666] md:hidden">Source links</span><span className="text-xs text-[#111111]/75">{profile.returnedBusinessRecordCount} returned · {profile.coiRecordCount} COI</span></div><div className="flex items-center gap-2 md:block"><span className="font-sans text-[9px] uppercase tracking-wider text-[#666666] md:hidden">Verified</span><span className="text-xs text-[#666666]">{dateLabel(profile.lastVerifiedDate)}</span></div><ArrowUpRight size={15} className="hidden text-[#666666]/50 group-hover:text-[#111111] md:block" /></Link>)}</div><div className="border-t border-[#DDDDDD] bg-muted/20 px-5 py-3 text-[11px] text-[#666666]" data-testid="text-commercial-risk-profile-result-count">Showing {filtered.length} of {list.length} profiles</div></div>}
        </div>
        <p className="mt-6 flex items-center gap-2 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]/65"><span className="h-1.5 w-1.5 rounded-[6px] bg-chart-3" /> Operator-maintained · Source evidence remains unchanged</p>
      </div>
    </div>
  );
}