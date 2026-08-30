import { useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AlertCircle, ArrowLeft } from 'lucide-react';
import { Link, useLocation } from 'wouter';
import { getListCoiRecordsQueryKey, getListReturnedBusinessRecordCoiRecordsQueryKey, useCreateCoiRecord } from '@workspace/api-client-react';
import { CoiRecordForm, coiRecordPayload, type CoiRecordFormValues } from '@/components/coi-record-form';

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
    <div className="app-grid min-h-[100dvh]">
      <div className="mx-auto max-w-[920px] px-5 py-8 sm:px-8 lg:py-11">
        <Link href={initialReturnedBusinessRecordId ? `/returned-business-records/${initialReturnedBusinessRecordId}` : '/coi-records'} className="inline-flex items-center gap-2 text-xs text-muted-foreground hover:text-foreground" data-testid="link-back-new-coi-record"><ArrowLeft size={14} /> Back to {initialReturnedBusinessRecordId ? 'returned record' : 'COI records'}</Link>
        <div className="mt-8 animate-rise-in"><p className="font-mono text-[10px] uppercase tracking-[0.17em] text-primary/70">New certificate evidence</p><h1 className="mt-2 font-serif text-[clamp(2.1rem,5vw,3.3rem)] leading-none tracking-[-0.045em]" data-testid="heading-add-coi-record">Add COI record</h1><p className="mt-3 max-w-[650px] text-sm leading-6 text-muted-foreground">Preserve one certificate of insurance connection exactly as entered, without extracting or normalizing insurance details.</p></div>
        <div className="mt-8"><CoiRecordForm initialReturnedBusinessRecordId={initialReturnedBusinessRecordId} isSaving={createRecord.isPending} onSubmit={handleSubmit} onCancel={() => setLocation(initialReturnedBusinessRecordId ? `/returned-business-records/${initialReturnedBusinessRecordId}` : '/coi-records')} />{createRecord.isError && <div className="mt-4 flex items-center gap-2 rounded-md border border-destructive/25 bg-destructive/5 px-4 py-3 text-sm text-destructive" data-testid="error-create-coi-record"><AlertCircle size={16} /> We could not save this COI record. Check the relationships and try again.</div>}</div>
      </div>
    </div>
  );
}