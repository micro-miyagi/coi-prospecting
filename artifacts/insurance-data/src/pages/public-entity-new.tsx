import { useRef } from 'react';
import { useLocation } from 'wouter';
import { ArrowLeft, AlertCircle } from 'lucide-react';
import { getListPublicEntitiesQueryKey, useCreatePublicEntity } from '@workspace/api-client-react';
import { useQueryClient } from '@tanstack/react-query';
import { Link } from 'wouter';
import { Button } from '@/components/ui/button';
import { EntityForm, type EntityFormValues } from '@/components/entity-form';
import { HelpTooltip } from "@/components/help-tooltip";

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
    <div >
      <div >
        <Link href="/" className="inline-flex items-center gap-2 text-xs text-[#666666] hover:text-[#111111]" data-testid="link-back-directory"><ArrowLeft size={14} /> Back to directory</Link>
        <div className="mt-8 animate-rise-in">
          <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">New directory record</p>
          <div className="mt-2 flex items-center gap-2 flex-wrap min-w-0">
<h1 className="font-sans text-[24px] font-semibold text-[#111111]" data-testid="heading-add-entity">Add custodian</h1>
<HelpTooltip ariaLabel="More info about add custodian">Create a permanent record for a government organization that produces source records.</HelpTooltip>
</div>

        </div>
        <div className="mt-8">
          <EntityForm isSaving={createEntity.isPending} onSubmit={handleSubmit} />
          {createEntity.isError && <div className="mt-4 flex items-center gap-2 rounded-md border border-destructive/25 bg-destructive/5 px-4 py-3 text-sm text-destructive" data-testid="error-create-entity"><AlertCircle size={16} /> We couldn’t save this entity. Check the details and try again.</div>}
        </div>
        <div className="mt-7 flex items-center justify-between text-[11px] text-[#666666]">
          <span>Fields marked with <span className="text-destructive">*</span> are required.</span>
          <Button variant="ghost" size="sm" onClick={() => setLocation('/')} data-testid="button-cancel-new">Cancel</Button>
        </div>
      </div>
    </div>
  );
}