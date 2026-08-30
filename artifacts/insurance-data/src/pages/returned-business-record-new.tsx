import { useRef } from 'react';
import { AlertCircle, ArrowLeft } from 'lucide-react';
import { Link, useLocation } from 'wouter';
import { useCreateReturnedBusinessRecord } from '@workspace/api-client-react';
import { ReturnedBusinessRecordForm, returnedBusinessRecordPayload, type ReturnedBusinessRecordFormValues } from '@/components/returned-business-record-form';

export default function ReturnedBusinessRecordNew() {
  const [, setLocation] = useLocation();
  const createRecord = useCreateReturnedBusinessRecord();
  const mutateRef = useRef(createRecord.mutate);
  mutateRef.current = createRecord.mutate;
  const initialRequestId = new URLSearchParams(window.location.search).get('requestId') ?? '';

  const handleSubmit = (values: ReturnedBusinessRecordFormValues) => {
    mutateRef.current({ data: returnedBusinessRecordPayload(values) }, {
      onSuccess: (record) => setLocation(`/returned-business-records/${record.id}`),
    });
  };

  return (
    <div className="app-grid min-h-[100dvh]">
      <div className="mx-auto max-w-[920px] px-5 py-8 sm:px-8 lg:py-11">
        <Link href={initialRequestId ? `/records-requests/${initialRequestId}` : '/returned-business-records'} className="inline-flex items-center gap-2 text-xs text-muted-foreground hover:text-foreground" data-testid="link-back-new-returned-business-record"><ArrowLeft size={14} /> Back to {initialRequestId ? 'request' : 'returned records'}</Link>
        <div className="mt-8 animate-rise-in"><p className="font-mono text-[10px] uppercase tracking-[0.17em] text-primary/70">New source-evidence record</p><h1 className="mt-2 font-serif text-[clamp(2.1rem,5vw,3.3rem)] leading-none tracking-[-0.045em]" data-testid="heading-add-returned-business-record">Add returned business record</h1><p className="mt-3 max-w-[650px] text-sm leading-6 text-muted-foreground">Capture one business or sole proprietor exactly as it appears in a public-records return.</p></div>
        <div className="mt-8"><ReturnedBusinessRecordForm initialRecordsRequestId={initialRequestId} isSaving={createRecord.isPending} onSubmit={handleSubmit} onCancel={() => setLocation(initialRequestId ? `/records-requests/${initialRequestId}` : '/returned-business-records')} />{createRecord.isError && <div className="mt-4 flex items-center gap-2 rounded-md border border-destructive/25 bg-destructive/5 px-4 py-3 text-sm text-destructive" data-testid="error-create-returned-business-record"><AlertCircle size={16} /> We could not save this returned business record. Check the details and try again.</div>}</div>
      </div>
    </div>
  );
}