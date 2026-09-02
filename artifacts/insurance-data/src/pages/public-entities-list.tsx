import { useMemo, useState } from 'react';
import { Link } from 'wouter';
import { AlertCircle, ArrowUpRight, Building2, ChevronDown, FileUp, Inbox, Plus, Search, SlidersHorizontal } from 'lucide-react';
import { useListPublicEntities } from '@workspace/api-client-react';
import type { PublicEntity } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

function formatContact(entity: PublicEntity) {
  return entity.publicRecordsContactName || entity.publicRecordsEmail || 'No contact listed';
}

function formatLocation(entity: PublicEntity) {
  return [entity.city, entity.state].filter(Boolean).join(', ');
}

function EntitySkeleton() {
  return (
    <div className="space-y-2" data-testid="loading-entities">
      {[1, 2, 3, 4].map((item) => (
        <div key={item} className="grid animate-pulse grid-cols-[1.3fr_1fr_1fr_1fr_24px] items-center gap-4 rounded-md border border-border/70 bg-card px-5 py-4">
          <div className="space-y-2"><div className="h-3 w-3/5 rounded bg-muted" /><div className="h-2.5 w-2/5 rounded bg-muted" /></div>
          <div className="h-3 w-2/3 rounded bg-muted" /><div className="h-3 w-1/2 rounded bg-muted" /><div className="h-3 w-3/5 rounded bg-muted" /><div className="h-4 w-4 rounded bg-muted" />
        </div>
      ))}
    </div>
  );
}

export default function PublicEntitiesList() {
  const { data: entities, isLoading, isError, refetch } = useListPublicEntities();
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');
  const entityList = entities ?? [];

  const types = useMemo(() => Array.from(new Set(entityList.map((entity) => entity.entityType))).sort(), [entityList]);
  const filteredEntities = useMemo(() => entityList.filter((entity) => {
    const haystack = `${entity.officialName} ${entity.city} ${entity.state} ${entity.entityType} ${formatContact(entity)}`.toLowerCase();
    return haystack.includes(query.trim().toLowerCase()) && (typeFilter === 'all' || entity.entityType === typeFilter);
  }), [entityList, query, typeFilter]);

  return (
    <div className="app-grid min-h-[100dvh]">
      <div className="mx-auto max-w-[1380px] px-5 py-8 sm:px-8 lg:px-12 lg:py-11">
        <div className="animate-rise-in">
          <div className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.16em] text-muted-foreground" data-testid="text-breadcrumb">
            <span>Directory</span><span className="text-accent-foreground/45">/</span><span className="text-primary">Public entities</span>
          </div>
          <div className="mt-7 flex flex-col justify-between gap-6 lg:flex-row lg:items-end">
            <div>
              <div className="flex items-center gap-3">
                <span className="flex h-9 w-9 items-center justify-center rounded-lg border border-accent/55 bg-accent/20 text-primary"><Building2 size={19} strokeWidth={1.8} /></span>
                <p className="font-mono text-[11px] uppercase tracking-[0.17em] text-primary/70">Source directory</p>
              </div>
              <h1 className="mt-3 font-serif text-[clamp(2.2rem,5vw,3.55rem)] leading-[0.98] tracking-[-0.045em] text-foreground" data-testid="heading-public-entities">Public entities</h1>
              <p className="mt-3 max-w-[550px] text-[15px] leading-6 text-muted-foreground">The government organizations that receive records requests and produce source records.</p>
            </div>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Link href="/public-entities/import" data-testid="link-import-public-entities">
                <Button variant="outline" className="h-11 w-full gap-2 rounded-md px-4 sm:w-auto"><FileUp size={16} /> Import CSV</Button>
              </Link>
              <Link href="/public-entities/new" data-testid="link-add-public-entity">
                <Button className="h-11 w-full gap-2 rounded-md px-4 sm:w-auto"><Plus size={16} /> Add public entity</Button>
              </Link>
            </div>
          </div>
        </div>

        <div className="mt-9 grid gap-3 border-y border-border/75 py-4 sm:grid-cols-3 sm:gap-0 sm:divide-x sm:divide-border/75 animate-rise-in delay-1">
          <div className="px-1 sm:px-5 sm:first:pl-0">
            <p className="font-mono text-[10px] uppercase tracking-[0.15em] text-muted-foreground">Total entities</p>
            <p className="mt-1 font-serif text-[27px] leading-none tracking-[-0.03em]" data-testid="text-total-entities">{isLoading ? '—' : entityList.length}</p>
          </div>
          <div className="px-1 sm:px-5">
            <p className="font-mono text-[10px] uppercase tracking-[0.15em] text-muted-foreground">With records contact</p>
            <p className="mt-1 font-serif text-[27px] leading-none tracking-[-0.03em]" data-testid="text-contact-count">{isLoading ? '—' : entityList.filter((entity) => entity.publicRecordsEmail || entity.publicRecordsContactName).length}</p>
          </div>
          <div className="px-1 sm:px-5">
            <p className="font-mono text-[10px] uppercase tracking-[0.15em] text-muted-foreground">Entity types</p>
            <p className="mt-1 font-serif text-[27px] leading-none tracking-[-0.03em]" data-testid="text-type-count">{isLoading ? '—' : types.length}</p>
          </div>
        </div>

        <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between animate-rise-in delay-2">
          <div className="relative w-full sm:max-w-[360px]">
            <Search size={16} className="pointer-events-none absolute left-3.5 top-3 text-muted-foreground" />
            <Input type="search" value={query} onChange={(event) => setQuery(event.target.value)} className="h-10 rounded-md border-border/90 bg-card/70 pl-10 shadow-none" placeholder="Search name, city or contact" data-testid="input-search-entities" />
          </div>
          <div className="flex gap-2">
            <div className="relative">
              <SlidersHorizontal size={14} className="pointer-events-none absolute left-3 top-3 text-muted-foreground" />
              <select value={typeFilter} onChange={(event) => setTypeFilter(event.target.value)} className="h-10 w-full appearance-none rounded-md border border-border/90 bg-card/70 pl-9 pr-8 text-xs text-foreground outline-none focus:border-ring focus:ring-2 focus:ring-ring/30 sm:w-[190px]" data-testid="select-entity-type">
                <option value="all">All entity types</option>
                {types.map((type) => <option value={type} key={type}>{type}</option>)}
              </select>
              <ChevronDown size={14} className="pointer-events-none absolute right-2.5 top-3 text-muted-foreground" />
            </div>
          </div>
        </div>

        <div className="mt-4 animate-rise-in delay-3">
          {isLoading ? <EntitySkeleton /> : isError ? (
            <div className="rounded-lg border border-destructive/25 bg-card px-6 py-12 text-center" data-testid="error-entities">
              <AlertCircle size={24} className="mx-auto text-destructive" />
              <h2 className="mt-3 font-serif text-xl">Directory unavailable</h2>
              <p className="mt-1 text-sm text-muted-foreground">We couldn’t load the public entity directory.</p>
              <Button variant="outline" className="mt-5" onClick={() => refetch()} data-testid="button-retry-entities">Try again</Button>
            </div>
          ) : filteredEntities.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border bg-card/65 px-6 py-16 text-center" data-testid="empty-entities">
              <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-accent/25 text-primary"><Inbox size={21} strokeWidth={1.6} /></span>
              <h2 className="mt-5 font-serif text-[24px] tracking-[-0.025em]">{entityList.length === 0 ? 'Your directory starts here' : 'No entities match that search'}</h2>
              <p className="mx-auto mt-2 max-w-[390px] text-sm leading-6 text-muted-foreground">{entityList.length === 0 ? 'Add the first government organization your team requests records from.' : 'Try a different name, city, contact, or entity type.'}</p>
              {entityList.length === 0 && <Link href="/public-entities/new" data-testid="link-empty-add"><Button className="mt-6"><Plus size={16} /> Add first entity</Button></Link>}
            </div>
          ) : (
            <div className="overflow-hidden rounded-lg border border-border/90 bg-card shadow-xs">
              <div className="hidden grid-cols-[1.3fr_1fr_1fr_1fr_24px] gap-4 border-b border-border bg-muted/35 px-5 py-3 font-mono text-[10px] uppercase tracking-[0.13em] text-muted-foreground md:grid">
                <span>Official name</span><span>Type</span><span>Location</span><span>Records contact</span><span />
              </div>
              <div className="divide-y divide-border/75" data-testid="list-public-entities">
                {filteredEntities.map((entity) => (
                  <Link href={`/public-entities/${entity.id}`} key={entity.id} className="group grid gap-2 px-5 py-4 hover:bg-accent/10 md:grid-cols-[1.3fr_1fr_1fr_1fr_24px] md:items-center md:gap-4" data-testid={`row-public-entity-${entity.id}`}>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <p className="truncate text-sm font-semibold text-foreground">{entity.officialName}</p>
                        <ArrowUpRight size={14} className="shrink-0 text-muted-foreground/0 transition-all group-hover:translate-x-0.5 group-hover:text-primary" />
                      </div>
                      <p className="mt-1 truncate font-mono text-[10px] text-muted-foreground" data-testid={`text-entity-id-${entity.id}`}>{entity.id}</p>
                    </div>
                    <div className="flex items-center gap-2 md:block"><span className="font-mono text-[9px] uppercase tracking-wider text-muted-foreground md:hidden">Type</span><span className="text-xs text-muted-foreground">{entity.entityType}</span></div>
                    <div className="flex items-center gap-2 md:block"><span className="font-mono text-[9px] uppercase tracking-wider text-muted-foreground md:hidden">Location</span><span className="text-xs text-foreground/75">{formatLocation(entity)}</span></div>
                    <div className="flex items-center gap-2 md:block"><span className="font-mono text-[9px] uppercase tracking-wider text-muted-foreground md:hidden">Contact</span><span className={`truncate text-xs ${formatContact(entity) === 'No contact listed' ? 'italic text-muted-foreground/70' : 'text-foreground/75'}`}>{formatContact(entity)}</span></div>
                    <ArrowUpRight size={15} className="hidden text-muted-foreground/50 group-hover:text-primary md:block" />
                  </Link>
                ))}
              </div>
              <div className="border-t border-border bg-muted/20 px-5 py-3 text-[11px] text-muted-foreground" data-testid="text-result-count">
                Showing {filteredEntities.length} of {entityList.length} {entityList.length === 1 ? 'entity' : 'entities'}
              </div>
            </div>
          )}
        </div>
        <p className="mt-6 flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground/65"><span className="h-1.5 w-1.5 rounded-full bg-chart-3" /> Records directory · Source of truth</p>
      </div>
    </div>
  );
}