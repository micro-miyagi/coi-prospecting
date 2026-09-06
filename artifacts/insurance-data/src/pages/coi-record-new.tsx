import { useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AlertCircle, ArrowLeft } from 'lucide-react';
import { Link, useLocation } from 'wouter';
import { getListCoiRecordsQueryKey, getListReturnedBusinessRecordCoiRecordsQueryKey, useCreateCoiRecord } from '@workspace/api-client-react';
import { CoiRecordForm, coiRecordPayload, type CoiRecordFormValues } from '@/components/coi-record-form';
import { HelpTooltip } from "@/components/help-tooltip";

export default function CoiRecordNew() {
  const [, setLocation] = useLocation();
  const queryClient = useQueryClient();
  const createRecord = useCreateCoiRecord();
  const mutateRef = useRef(createRecord.mutate);
  mutateRef.current = createRecord.mutate;
  const initialReturnedBusinessRecordId = new URLSearchParams(window.location.search).get('returnedBusinessRecordId') ?? '';

  const handleSubmit = (values: CoiRecordFormValues) => {
    mutateRef.current({ data: coiRecordPayload(values) }, {
      onSuccess: (record) => {
        queryClient.invalidateQueries({ queryKey: getListCoiRecordsQueryKey() });
        queryClient.invalidateQueries({ queryKey: getListReturnedBusinessRecordCoiRecordsQueryKey(record.returnedBusinessRecordId) });
        setLocation(`/coi-records/${record.id}`);
      },
    });
  };

  return (
    <div >
      <div >
        <Link href={initialReturnedBusinessRecordId ? `/returned-business-records/${initialReturnedBusinessRecordId}` : '/coi-records'} className="inline-flex items-center gap-2 text-xs text-[#666666] hover:text-[#111111]" data-testid="link-back-new-coi-record"><ArrowLeft size={14} /> Back to {initialReturnedBusinessRecordId ? 'returned record' : 'COIs'}</Link>
        <div className="mt-8 animate-rise-in"><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">New certificate evidence</p><div className="mt-2 flex items-center gap-2 flex-wrap min-w-0">
<h1 className="font-sans text-[24px] font-semibold text-[#111111]" data-testid="heading-add-coi-record">Add COI</h1>
<HelpTooltip ariaLabel="More info about add coi">Preserve one certificate of insurance connection exactly as entered, without extracting or normalizing insurance details.</HelpTooltip>
</div></div>
        <div className="mt-8"><CoiRecordForm initialReturnedBusinessRecordId={initialReturnedBusinessRecordId} isSaving={createRecord.isPending} onSubmit={handleSubmit} onCancel={() => setLocation(initialReturnedBusinessRecordId ? `/returned-business-records/${initialReturnedBusinessRecordId}` : '/coi-records')} />{createRecord.isError && <div className="mt-4 flex items-center gap-2 rounded-md border border-destructive/25 bg-destructive/5 px-4 py-3 text-sm text-destructive" data-testid="error-create-coi-record"><AlertCircle size={16} />  We could not save this COI. Check the relationships and try again.</div>}</div>
      </div>
    </div>
  );
}