import { useMemo, useState } from 'react';
import { Link } from 'wouter';
import { AlertCircle, ArrowUpRight, ClipboardList, Inbox, Plus, Search, SlidersHorizontal, MailPlus } from 'lucide-react';
import { useListRecordsRequests } from '@workspace/api-client-react';
import type { RecordsRequest } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

const statusOptions = ['Draft', 'Ready to send', 'Sent', 'Acknowledged', 'Action needed', 'Partial return', 'Complete', 'Denied or closed'];

function dateLabel(value: string | null) {
  if (!value) return '—';
  const date = new Date(`${value.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).format(date);
}

function statusClass(status: string) {
  if (status === 'Complete') return 'border-chart-3/30 bg-chart-3/10 text-chart-3';
  if (status === 'Action needed' || status === 'Denied or closed') return 'border-destructive/25 bg-destructive/8 text-destructive';
  if (status === 'Sent' || status === 'Acknowledged' || status === 'Partial return') return 'border-primary/20 bg-primary/7 text-primary';
  return 'border-border bg-muted/65 text-muted-foreground';
}

function RequestSkeleton() {
  return (
    <div className="space-y-2" data-testid="loading-records-requests">
      {[1, 2, 3, 4].map((item) => (
        <div key={item} className="grid animate-pulse gap-3 rounded-md border border-border/70 bg-card px-5 py-4 md:grid-cols-[1.35fr_1fr_110px_120px_24px] md:items-center">
          <div className="space-y-2"><div className="h-3 w-3/5 rounded bg-muted" /><div className="h-2.5 w-2/5 rounded bg-muted" /></div>
          <div className="h-3 w-2/3 rounded bg-muted" /><div className="h-6 w-20 rounded-full bg-muted" /><div className="h-3 w-3/5 rounded bg-muted" /><div className="h-4 w-4 rounded bg-muted" />
        </div>
      ))}
    </div>
  );
}

export default function RecordsRequestsList() {
  const { data: requests, isLoading, isError, refetch } = useListRecordsRequests();
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [stageFilter, setStageFilter] = useState('all');
  const requestList = requests ?? [];
  const filteredRequests = useMemo(() => requestList.filter((request) => {
    const haystack = `${request.shortTitle} ${request.publicEntity.officialName} ${request.publicEntity.city} ${request.publicEntity.state} ${request.externalCaseNumber ?? ''} ${request.nextAction ?? ''}`.toLowerCase();
    return haystack.includes(query.trim().toLowerCase()) && (statusFilter === 'all' || request.status === statusFilter) && (stageFilter === 'all' || request.stage === stageFilter);
  }), [requestList, query, statusFilter, stageFilter]);
  const openCount = requestList.filter((request) => !['Complete', 'Denied or closed'].includes(request.status)).length;
  const attentionCount = requestList.filter((request) => request.status === 'Action needed' || request.followUpDate).length;

  return (
    <div className="app-grid min-h-[100dvh]">
      <div className="mx-auto max-w-[1380px] px-5 py-8 sm:px-8 lg:px-12 lg:py-11">
        <div className="animate-rise-in">
          <div className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.16em] text-muted-foreground" data-testid="text-records-breadcrumb"><span>Workspace</span><span className="text-accent-foreground/45">/</span><span className="text-primary">Records requests</span></div>
          <div className="mt-7 flex flex-col justify-between gap-6 lg:flex-row lg:items-end">
            <div>
              <div className="flex items-center gap-3"><span className="flex h-9 w-9 items-center justify-center rounded-lg border border-accent/55 bg-accent/20 text-primary"><ClipboardList size={19} strokeWidth={1.8} /></span><p className="font-mono text-[11px] uppercase tracking-[0.17em] text-primary/70">Request desk</p></div>
              <h1 className="mt-3 font-serif text-[clamp(2.2rem,5vw,3.55rem)] leading-[0.98] tracking-[-0.045em]" data-testid="heading-records-requests">Records requests</h1>
              <p className="mt-3 max-w-[570px] text-[15px] leading-6 text-muted-foreground">Track every public-records ask from first draft through an approved source return.</p>
            </div>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Link href="/records-requests/gmail-drafts" data-testid="link-create-gmail-drafts"><Button variant="outline" className="h-11 w-full gap-2 rounded-md px-4 sm:w-auto"><MailPlus size={16} /> Create Gmail drafts</Button></Link>
              <Link href="/records-requests/stage-1-batch" data-testid="link-create-stage-one-requests"><Button variant="outline" className="h-11 w-full gap-2 rounded-md px-4 sm:w-auto"><ClipboardList size={16} /> Create Stage 1 requests</Button></Link>
              <Link href="/records-requests/new" data-testid="link-add-records-request"><Button className="h-11 w-full gap-2 rounded-md px-4 sm:w-auto"><Plus size={16} /> Add records request</Button></Link>
            </div>
          </div>
        </div>

        <div className="mt-9 grid gap-3 border-y border-border/75 py-4 sm:grid-cols-3 sm:gap-0 sm:divide-x sm:divide-border/75 animate-rise-in delay-1">
          <div className="px-1 sm:px-5 sm:first:pl-0"><p className="font-mono text-[10px] uppercase tracking-[0.15em] text-muted-foreground">Total requests</p><p className="mt-1 font-serif text-[27px] leading-none tracking-[-0.03em]" data-testid="text-total-records-requests">{isLoading ? '—' : requestList.length}</p></div>
          <div className="px-1 sm:px-5"><p className="font-mono text-[10px] uppercase tracking-[0.15em] text-muted-foreground">In progress</p><p className="mt-1 font-serif text-[27px] leading-none tracking-[-0.03em]" data-testid="text-open-records-requests">{isLoading ? '—' : openCount}</p></div>
          <div className="px-1 sm:px-5"><p className="font-mono text-[10px] uppercase tracking-[0.15em] text-muted-foreground">Needs attention</p><p className="mt-1 font-serif text-[27px] leading-none tracking-[-0.03em]" data-testid="text-attention-records-requests">{isLoading ? '—' : attentionCount}</p></div>
        </div>

        <div className="mt-7 flex flex-col gap-3 animate-rise-in delay-2 lg:flex-row lg:items-center lg:justify-between">
          <div className="relative w-full lg:max-w-[390px]"><Search size={16} className="pointer-events-none absolute left-3.5 top-3 text-muted-foreground" /><Input type="search" value={query} onChange={(event) => setQuery(event.target.value)} className="h-10 rounded-md border-border/90 bg-card/70 pl-10 shadow-none" placeholder="Search title, entity or case number" data-testid="input-search-records-requests" /></div>
          <div className="grid grid-cols-2 gap-2 sm:flex">
            <div className="relative"><SlidersHorizontal size={14} className="pointer-events-none absolute left-3 top-3 text-muted-foreground" /><select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} className="h-10 w-full appearance-none rounded-md border border-border/90 bg-card/70 pl-9 pr-3 text-xs text-foreground outline-none focus:border-ring focus:ring-2 focus:ring-ring/30 sm:w-[168px]" data-testid="select-filter-records-status"><option value="all">All statuses</option>{statusOptions.map((status) => <option value={status} key={status}>{status}</option>)}</select></div>
            <select value={stageFilter} onChange={(event) => setStageFilter(event.target.value)} className="h-10 w-full appearance-none rounded-md border border-border/90 bg-card/70 px-3 text-xs text-foreground outline-none focus:border-ring focus:ring-2 focus:ring-ring/30 sm:w-[132px]" data-testid="select-filter-records-stage"><option value="all">All stages</option><option value="Stage 1">Stage 1</option><option value="Stage 2">Stage 2</option></select>
          </div>
        </div>

        <div className="mt-4 animate-rise-in delay-3">
          {isLoading ? <RequestSkeleton /> : isError ? (
            <div className="rounded-lg border border-destructive/25 bg-card px-6 py-12 text-center" data-testid="error-records-requests"><AlertCircle size={24} className="mx-auto text-destructive" /><h2 className="mt-3 font-serif text-xl">Request desk unavailable</h2><p className="mt-1 text-sm text-muted-foreground">We couldn’t load the records requests.</p><Button variant="outline" className="mt-5" onClick={() => refetch()} data-testid="button-retry-records-requests">Try again</Button></div>
          ) : filteredRequests.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border bg-card/65 px-6 py-16 text-center" data-testid="empty-records-requests"><span className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-accent/25 text-primary"><Inbox size={21} strokeWidth={1.6} /></span><h2 className="mt-5 font-serif text-[24px] tracking-[-0.025em]">{requestList.length === 0 ? 'No records requests yet' : 'No requests match that search'}</h2><p className="mx-auto mt-2 max-w-[410px] text-sm leading-6 text-muted-foreground">{requestList.length === 0 ? 'Create the first request and connect it to a public entity in the directory.' : 'Try a different title, entity, case number, status, or stage.'}</p>{requestList.length === 0 && <Link href="/records-requests/new" data-testid="link-empty-add-records-request"><Button className="mt-6"><Plus size={16} /> Add first request</Button></Link>}</div>
          ) : (
            <div className="overflow-hidden rounded-lg border border-border/90 bg-card shadow-xs">
              <div className="hidden grid-cols-[1.35fr_1fr_110px_120px_24px] gap-4 border-b border-border bg-muted/35 px-5 py-3 font-mono text-[10px] uppercase tracking-[0.13em] text-muted-foreground md:grid"><span>Request</span><span>Public entity</span><span>Stage</span><span>Status</span><span /></div>
              <div className="divide-y divide-border/75" data-testid="list-records-requests">
                {filteredRequests.map((request: RecordsRequest) => (
                  <Link href={`/records-requests/${request.id}`} key={request.id} className="group grid gap-2 px-5 py-4 hover:bg-accent/10 md:grid-cols-[1.35fr_1fr_110px_120px_24px] md:items-center md:gap-4" data-testid={`row-records-request-${request.id}`}>
                    <div className="min-w-0"><div className="flex items-center gap-2"><p className="truncate text-sm font-semibold text-foreground">{request.shortTitle}</p><ArrowUpRight size={14} className="shrink-0 text-muted-foreground/0 transition-all group-hover:translate-x-0.5 group-hover:text-primary" /></div><p className="mt-1 truncate font-mono text-[10px] text-muted-foreground" data-testid={`text-records-request-id-${request.id}`}>{request.id} · updated {dateLabel(request.updatedAt)}</p></div>
                    <div className="flex items-center gap-2 md:block"><span className="font-mono text-[9px] uppercase tracking-wider text-muted-foreground md:hidden">Entity</span><span className="truncate text-xs text-foreground/75">{request.publicEntity.officialName}</span></div>
                    <div className="flex items-center gap-2 md:block"><span className="font-mono text-[9px] uppercase tracking-wider text-muted-foreground md:hidden">Stage</span><span className="text-xs text-muted-foreground">{request.stage}</span></div>
                    <div className="flex items-center gap-2 md:block"><span className="font-mono text-[9px] uppercase tracking-wider text-muted-foreground md:hidden">Status</span><span className={`inline-flex rounded-full border px-2 py-1 font-mono text-[9px] uppercase tracking-[0.08em] ${statusClass(request.status)}`} data-testid={`status-records-request-${request.id}`}>{request.status}</span></div>
                    <ArrowUpRight size={15} className="hidden text-muted-foreground/50 group-hover:text-primary md:block" />
                  </Link>
                ))}
              </div>
              <div className="border-t border-border bg-muted/20 px-5 py-3 text-[11px] text-muted-foreground" data-testid="text-records-request-result-count">Showing {filteredRequests.length} of {requestList.length} {requestList.length === 1 ? 'request' : 'requests'}</div>
            </div>
          )}
        </div>
        <p className="mt-6 flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground/65"><span className="h-1.5 w-1.5 rounded-full bg-chart-3" /> Request desk · Internal source of truth</p>
      </div>
    </div>
  );
}