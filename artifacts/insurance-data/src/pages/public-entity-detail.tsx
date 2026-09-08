import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CalendarDays, CheckCircle2, Edit3, ExternalLink, Mail, MapPin, PencilLine, UserRound } from 'lucide-react';
import { Link, useLocation, useParams } from 'wouter';
import {
  getGetPublicEntityQueryKey,
  getGetReviewItemQueryKey,
  getListPublicEntitiesQueryKey,
  getListReviewItemsQueryKey,
  useGetPublicEntity,
  useUpdatePublicEntity,
} from '@workspace/api-client-react';
import type { PublicEntity } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { EntityForm, type EntityFormValues } from '@/components/entity-form';
import { HelpTooltip } from "@/components/help-tooltip";

function dateLabel(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).format(date);
}

function nullable(value?: string) {
  const trimmed = value?.trim() ?? '';
  return trimmed ? trimmed : null;
}

function formatLocation(entity: PublicEntity) {
  return [entity.city, entity.state].filter(Boolean).join(', ');
}

function reviewOrRequestReturnTo(location: string) {
  const rawReturnTo = new URLSearchParams(location.split('?')[1] ?? '').get('returnTo');
  if (!rawReturnTo || !/^\/(?:review-items|records-requests)\//.test(rawReturnTo)) return null;
  return rawReturnTo;
}

function DetailSkeleton() {
  return (
    <div className="animate-pulse space-y-5" data-testid="loading-entity">
      <div className="h-4 w-28 rounded bg-muted" /><div className="h-12 w-3/5 rounded bg-muted" /><div className="h-4 w-2/5 rounded bg-muted" />
      <div className="grid gap-4 md:grid-cols-2"><div className="h-44 rounded-[6px] bg-muted" /><div className="h-44 rounded-[6px] bg-muted" /></div>
    </div>
  );
}

function DetailView({ entity, onEdit }: { entity: PublicEntity; onEdit: () => void }) {
  return (
    <div className="space-y-5 animate-rise-in">
      <div className="grid gap-5 md:grid-cols-[1.05fr_0.95fr]">
        <section className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-6 shadow-none sm:p-7" data-testid="card-entity-overview">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Organization</p>
              <h2 className="mt-2 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]" data-testid="text-entity-name">{entity.officialName}</h2>
              <p className="mt-2 text-sm text-[#666666]">{entity.entityType}</p>
            </div>
            <span className="inline-flex shrink-0 items-center gap-1.5 rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] px-2.5 py-1 font-sans text-[9px] uppercase tracking-[0.1em] text-chart-3"><CheckCircle2 size={12} /> Active</span>
          </div>
          <div className="mt-8 space-y-4 border-t border-[#DDDDDD] pt-5">
            <div className="flex items-center gap-3 text-sm"><MapPin size={16} className="text-[#666666]" /><span data-testid="text-entity-location">{formatLocation(entity)}</span></div>
            <div className="flex items-center gap-3 text-sm"><CalendarDays size={16} className="text-[#666666]" /><span className="text-[#666666]">Added {dateLabel(entity.createdAt)}</span></div>
          </div>
        </section>
        <section className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-6 shadow-none sm:p-7" data-testid="card-entity-contact">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Records desk</p>
              <h2 className="mt-2 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Public records contact</h2>
            </div>
            <UserRound size={18} className="text-[#666666]" />
          </div>
          <div className="mt-7 space-y-4 border-t border-[#DDDDDD] pt-5">
            {entity.publicRecordsContactName && <div className="flex items-center gap-3 text-sm"><UserRound size={15} className="text-[#666666]" /><span data-testid="text-contact-name">{entity.publicRecordsContactName}</span></div>}
            {entity.publicRecordsEmail && <a href={`mailto:${entity.publicRecordsEmail}`} className="flex items-center gap-3 text-sm text-[#111111] underline-offset-4 hover:underline" data-testid="link-contact-email"><Mail size={15} className="text-[#666666]" /><span>{entity.publicRecordsEmail}</span></a>}
            {entity.publicRecordsPortalUrl && <a href={entity.publicRecordsPortalUrl} target="_blank" rel="noreferrer" className="flex items-center gap-3 break-all text-sm text-[#111111] underline-offset-4 hover:underline" data-testid="link-contact-portal"><ExternalLink size={15} className="shrink-0 text-[#666666]" /><span>{entity.publicRecordsPortalUrl}</span></a>}
            {!entity.publicRecordsContactName && !entity.publicRecordsEmail && !entity.publicRecordsPortalUrl && <p className="text-sm italic text-[#666666]">No records contact has been added.</p>}
          </div>
        </section>
      </div>
      <section className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-6 shadow-none sm:p-7" data-testid="card-entity-reference">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
          <div>
            <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Reference</p>
            <h2 className="mt-2 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Record details</h2>
          </div>
          <Button variant="outline" className="gap-2 self-start" onClick={onEdit} data-testid="button-edit-entity"><PencilLine size={15} /> Edit details</Button>
        </div>
        <div className="mt-6 grid gap-5 border-t border-[#DDDDDD] pt-5 sm:grid-cols-2">
          <div><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Permanent ID</p><p className="mt-2 break-all font-sans text-xs text-[#111111]" data-testid="text-permanent-id">{entity.id}</p></div>
          <div><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Last updated</p><p className="mt-2 text-sm" data-testid="text-updated-at">{dateLabel(entity.updatedAt)}</p></div>
          <div className="sm:col-span-2"><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Website</p>{entity.website ? <a href={entity.website} target="_blank" rel="noreferrer" className="mt-2 inline-flex items-center gap-2 break-all text-sm text-[#111111] underline-offset-4 hover:underline" data-testid="link-entity-website">{entity.website}<ExternalLink size={13} /></a> : <p className="mt-2 text-sm italic text-[#666666]">No website listed</p>}</div>
          {entity.notes && <div className="sm:col-span-2"><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Internal notes</p><p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-[#111111]/80" data-testid="text-entity-notes">{entity.notes}</p></div>}
        </div>
      </section>
    </div>
  );
}

export default function PublicEntityDetail() {
  const params = useParams<{ id: string }>();
  const [location, setLocation] = useLocation();
  const queryClient = useQueryClient();
  const id = params.id ?? '';
  const returnTo = reviewOrRequestReturnTo(location);
  const shouldEditContact = new URLSearchParams(location.split('?')[1] ?? '').get('edit') === 'contact';
  const { data: entity, isLoading, isError, refetch } = useGetPublicEntity(id);
  const [editing, setEditing] = useState(() => shouldEditContact);
  const updateEntity = useUpdatePublicEntity();
  const mutateRef = useRef(updateEntity.mutate);
  mutateRef.current = updateEntity.mutate;

  const handleSubmit = (values: EntityFormValues) => {
    mutateRef.current({ id, data: {
      officialName: values.officialName.trim(),
      entityType: values.entityType.trim(),
      city: nullable(values.city),
      state: values.state.trim().toUpperCase(),
      website: nullable(values.website),
      publicRecordsContactName: nullable(values.publicRecordsContactName),
      publicRecordsEmail: nullable(values.publicRecordsEmail),
      publicRecordsPortalUrl: nullable(values.publicRecordsPortalUrl),
      notes: nullable(values.notes),
    } }, {
      onSuccess: (updated) => {
        queryClient.setQueryData(getGetPublicEntityQueryKey(id), updated);
        queryClient.invalidateQueries({ queryKey: getListPublicEntitiesQueryKey() });
        queryClient.invalidateQueries({ queryKey: getGetPublicEntityQueryKey(id) });
        queryClient.invalidateQueries({ queryKey: getListReviewItemsQueryKey() });
        if (returnTo?.startsWith('/review-items/')) {
          const reviewId = returnTo.split(/[?#]/)[0].split('/')[2];
          if (reviewId) queryClient.invalidateQueries({ queryKey: getGetReviewItemQueryKey(reviewId) });
        }
        setEditing(false);
        if (returnTo) setLocation(returnTo);
      },
    });
  };

  return (
    <div >
      <div >
        <div className="flex items-center justify-between gap-3">
          <Link href="/" className="inline-flex items-center gap-2 text-xs text-[#666666] hover:text-[#111111]" data-testid="link-back-directory-detail"><ArrowLeft size={14} /> Back to directory</Link>
          <div className="flex items-center gap-3">
            {returnTo && <Link href={returnTo} className="inline-flex items-center gap-2 text-xs text-[#666666] hover:text-[#111111]" data-testid="link-return-to-review-request"><ArrowLeft size={14} /> Return to {returnTo.startsWith('/review-items/') ? 'review' : 'request'}</Link>}
            {entity && !editing && <Button variant="outline" size="sm" className="gap-2" onClick={() => setEditing(true)} data-testid="button-edit-entity-top"><Edit3 size={14} /> Edit</Button>}
          </div>
        </div>
        {isLoading ? <div className="mt-10"><DetailSkeleton /></div> : isError || !entity ? (
          <div className="mt-12 rounded-[6px] border border-destructive/25 bg-[#FFFFFF] px-6 py-14 text-center" data-testid="error-entity-detail">
            <h1 className="font-sans text-[24px] font-semibold text-[#111111]">Record unavailable</h1>
            <p className="mt-2 text-sm text-[#666666]">This custodian could not be found or loaded.</p>
            <Button variant="outline" className="mt-5" onClick={() => refetch()} data-testid="button-retry-entity">Try again</Button>
          </div>
        ) : (
          <>
            <div className="mt-8 animate-rise-in">
              <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Custodian record</p>
              <div className="mt-2 flex items-center gap-2 flex-wrap min-w-0">
<h1 className="font-sans text-[24px] font-semibold text-[#111111]" data-testid="heading-entity-detail">{editing ? 'Edit custodian' : entity.officialName}</h1>
<HelpTooltip ariaLabel="Help for Custodian details">{editing ? 'Update the organization details used by your records operations team.' : `Permanent record · ${entity.id}`}</HelpTooltip>
</div>

            </div>
            <div className="mt-8">
              {editing ? (
                <div className="max-w-[920px]">
                  <EntityForm entity={entity} isSaving={updateEntity.isPending} onSubmit={handleSubmit} />
                  {updateEntity.isError && <p className="mt-4 text-sm text-destructive" data-testid="error-update-entity">We couldn’t save these changes. Please try again.</p>}
                </div>
              ) : <DetailView entity={entity} onEdit={() => setEditing(true)} />}
            </div>
          </>
        )}
      </div>
    </div>
  );
}