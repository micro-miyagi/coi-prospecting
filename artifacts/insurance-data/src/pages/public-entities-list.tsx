import { useMemo, useState } from 'react';
import { Link } from 'wouter';
import { AlertCircle, ArrowUpRight, Building2, ChevronDown, FileUp, Inbox, Plus, Search, SlidersHorizontal } from 'lucide-react';
import { useListPublicEntities } from '@workspace/api-client-react';
import type { PublicEntity } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { formatContact, hasRecordsContact } from './public-entities-list-helpers';

function formatLocation(entity: PublicEntity) {
  return [entity.city, entity.state].filter(Boolean).join(', ');
}

function EntitySkeleton() {
  return (
    <div className="space-y-2" data-testid="loading-entities">
      {[1, 2, 3, 4].map((item) => (
        <div key={item} className="grid animate-pulse grid-cols-[1.3fr_1fr_1fr_1fr_24px] items-center gap-4 rounded-md border border-[#DDDDDD] bg-[#FFFFFF] px-5 py-4">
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
    <div >
      <div >
        <div className="animate-rise-in">
          <div className="flex items-center gap-2 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]" data-testid="text-breadcrumb">
            <span>Directory</span><span className="text-accent-foreground/45">/</span><span className="text-[#111111]">Public entities</span>
          </div>
          <div className="mt-7 flex flex-col justify-between gap-6 lg:flex-row lg:items-end">
            <div>
              <div className="flex items-center gap-3">

                <p className="font-sans text-[11px] uppercase tracking-[0.17em] text-[#666666]">Source directory</p>
              </div>
              <h1 className="mt-3 font-sans text-[24px] font-semibold text-[#111111]" data-testid="heading-public-entities">Public entities</h1>
              <p className="mt-3 max-w-[550px] text-[14px] text-[#666666]">The government organizations that receive records requests and produce source records.</p>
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

        <div className="mt-9 grid gap-3 border-y border-[#DDDDDD] py-4 sm:grid-cols-3 sm:gap-0 sm:divide-x sm:divide-border/75 animate-rise-in delay-1">
          <div className="px-1 sm:px-5 sm:first:pl-0">
            <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Total entities</p>
            <p className="mt-1 font-sans text-[24px] font-semibold text-[#111111]" data-testid="text-total-entities">{isLoading ? '—' : entityList.length}</p>
          </div>
          <div className="px-1 sm:px-5">
            <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">With records contact</p>
            <p className="mt-1 font-sans text-[24px] font-semibold text-[#111111]" data-testid="text-contact-count">{isLoading ? '—' : entityList.filter(hasRecordsContact).length}</p>
          </div>
          <div className="px-1 sm:px-5">
            <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Entity types</p>
            <p className="mt-1 font-sans text-[24px] font-semibold text-[#111111]" data-testid="text-type-count">{isLoading ? '—' : types.length}</p>
          </div>
        </div>

        <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between animate-rise-in delay-2">
          <div className="relative w-full sm:max-w-[360px]">
            <Search size={16} className="pointer-events-none absolute left-3.5 top-3 text-[#666666]" />
            <Input type="search" value={query} onChange={(event) => setQuery(event.target.value)} className="h-10 rounded-md border-[#DDDDDD] bg-[#FFFFFF]/70 pl-10 shadow-none" placeholder="Search name, city or contact" data-testid="input-search-entities" />
          </div>
          <div className="flex gap-2">
            <div className="relative">
              <SlidersHorizontal size={14} className="pointer-events-none absolute left-3 top-3 text-[#666666]" />
              <select value={typeFilter} onChange={(event) => setTypeFilter(event.target.value)} className="h-10 w-full appearance-none rounded-md border border-[#DDDDDD] bg-[#FFFFFF]/70 pl-9 pr-8 text-xs text-[#111111] outline-none focus:border-ring focus:ring-2 focus:ring-ring/30 sm:w-[190px]" data-testid="select-entity-type">
                <option value="all">All entity types</option>
                {types.map((type) => <option value={type} key={type}>{type}</option>)}
              </select>
              <ChevronDown size={14} className="pointer-events-none absolute right-2.5 top-3 text-[#666666]" />
            </div>
          </div>
        </div>

        <div className="mt-4 animate-rise-in delay-3">
          {isLoading ? <EntitySkeleton /> : isError ? (
            <div className="rounded-[6px] border border-destructive/25 bg-[#FFFFFF] px-6 py-12 text-center" data-testid="error-entities">

              <h2 className="mt-3 font-sans text-xl font-semibold text-[#111111]">Directory unavailable</h2>
              <p className="mt-1 text-sm text-[#666666]">We couldn’t load the public entity directory.</p>
              <Button variant="outline" className="mt-5" onClick={() => refetch()} data-testid="button-retry-entities">Try again</Button>
            </div>
          ) : filteredEntities.length === 0 ? (
            <div className="rounded-[6px] border border-dashed border-[#DDDDDD] bg-[#FFFFFF]/65 px-6 py-16 text-center" data-testid="empty-entities">

              <h2 className="mt-5 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">{entityList.length === 0 ? 'Your directory starts here' : 'No entities match that search'}</h2>
              <p className="mx-auto mt-2 max-w-[390px] text-[14px] text-[#666666]">{entityList.length === 0 ? 'Add the first government organization your team requests records from.' : 'Try a different name, city, contact, or entity type.'}</p>
              {entityList.length === 0 && <Link href="/public-entities/new" data-testid="link-empty-add"><Button className="mt-6"><Plus size={16} /> Add first entity</Button></Link>}
            </div>
          ) : (
            <div className="overflow-hidden rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] shadow-none">
              <div className="hidden grid-cols-[1.3fr_1fr_1fr_1fr_24px] gap-4 border-b border-[#DDDDDD] bg-muted/35 px-5 py-3 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666] md:grid">
                <span>Official name</span><span>Type</span><span>Location</span><span>Records contact</span><span />
              </div>
              <div className="divide-y divide-border/75" data-testid="list-public-entities">
                {filteredEntities.map((entity) => (
                  <Link href={`/public-entities/${entity.id}`} key={entity.id} className="group grid gap-2 px-5 py-4 hover:bg-[#F5F5F5] md:grid-cols-[1.3fr_1fr_1fr_1fr_24px] md:items-center md:gap-4" data-testid={`row-public-entity-${entity.id}`}>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <p className="truncate text-sm font-semibold text-[#111111]">{entity.officialName}</p>
                        <ArrowUpRight size={14} className="shrink-0 text-[#666666]/0 transition-all group-hover:translate-x-0.5 group-hover:text-[#111111]" />
                      </div>
                      <p className="mt-1 truncate font-sans text-[10px] text-[#666666]" data-testid={`text-entity-id-${entity.id}`}>{entity.id}</p>
                    </div>
                    <div className="flex items-center gap-2 md:block"><span className="font-sans text-[9px] uppercase tracking-wider text-[#666666] md:hidden">Type</span><span className="text-xs text-[#666666]">{entity.entityType}</span></div>
                    <div className="flex items-center gap-2 md:block"><span className="font-sans text-[9px] uppercase tracking-wider text-[#666666] md:hidden">Location</span><span className="text-xs text-[#111111]/75">{formatLocation(entity)}</span></div>
                    <div className="flex items-center gap-2 md:block"><span className="font-sans text-[9px] uppercase tracking-wider text-[#666666] md:hidden">Contact</span><span className={`truncate text-xs ${formatContact(entity) === 'No contact listed' ? 'italic text-[#666666]/70' : 'text-[#111111]/75'}`}>{formatContact(entity)}</span></div>
                    <ArrowUpRight size={15} className="hidden text-[#666666]/50 group-hover:text-[#111111] md:block" />
                  </Link>
                ))}
              </div>
              <div className="border-t border-[#DDDDDD] bg-muted/20 px-5 py-3 text-[11px] text-[#666666]" data-testid="text-result-count">
                Showing {filteredEntities.length} of {entityList.length} {entityList.length === 1 ? 'entity' : 'entities'}
              </div>
            </div>
          )}
        </div>
        <p className="mt-6 flex items-center gap-2 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]/65"><span className="h-1.5 w-1.5 rounded-[6px] bg-chart-3" /> Records directory · Source of truth</p>
      </div>
    </div>
  );
}