import { useRef } from 'react';
import { useLocation } from 'wouter';
import { ArrowLeft, AlertCircle } from 'lucide-react';
import { getListPublicEntitiesQueryKey, useCreatePublicEntity } from '@workspace/api-client-react';
import { useQueryClient } from '@tanstack/react-query';
import { Link } from 'wouter';
import { Button } from '@/components/ui/button';
import { EntityForm, type EntityFormValues } from '@/components/entity-form';

function nullable(value?: string) {
  const trimmed = value?.trim() ?? '';
  return trimmed ? trimmed : null;
}

export default function PublicEntityNew() {
  const [, setLocation] = useLocation();
  const queryClient = useQueryClient();
  const createEntity = useCreatePublicEntity();
  const mutateRef = useRef(createEntity.mutate);
  mutateRef.current = createEntity.mutate;

  const handleSubmit = (values: EntityFormValues) => {
    mutateRef.current({ data: {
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
      onSuccess: (entity) => {
        queryClient.invalidateQueries({ queryKey: getListPublicEntitiesQueryKey() });
        setLocation(`/public-entities/${entity.id}`);
      },
    });
  };

  return (
    <div className="app-grid min-h-[100dvh]">
      <div className="mx-auto max-w-[920px] px-5 py-8 sm:px-8 lg:py-11">
        <Link href="/" className="inline-flex items-center gap-2 text-xs text-muted-foreground hover:text-foreground" data-testid="link-back-directory"><ArrowLeft size={14} /> Back to directory</Link>
        <div className="mt-8 animate-rise-in">
          <p className="font-mono text-[10px] uppercase tracking-[0.17em] text-primary/70">New directory record</p>
          <h1 className="mt-2 font-serif text-[clamp(2.1rem,5vw,3.3rem)] leading-none tracking-[-0.045em]" data-testid="heading-add-entity">Add public entity</h1>
          <p className="mt-3 max-w-[530px] text-sm leading-6 text-muted-foreground">Create a permanent record for a government organization that produces source records.</p>
        </div>
        <div className="mt-8">
          <EntityForm isSaving={createEntity.isPending} onSubmit={handleSubmit} />
          {createEntity.isError && <div className="mt-4 flex items-center gap-2 rounded-md border border-destructive/25 bg-destructive/5 px-4 py-3 text-sm text-destructive" data-testid="error-create-entity"><AlertCircle size={16} /> We couldn’t save this entity. Check the details and try again.</div>}
        </div>
        <div className="mt-7 flex items-center justify-between text-[11px] text-muted-foreground">
          <span>Fields marked with <span className="text-destructive">*</span> are required.</span>
          <Button variant="ghost" size="sm" onClick={() => setLocation('/')} data-testid="button-cancel-new">Cancel</Button>
        </div>
      </div>
    </div>
  );
}