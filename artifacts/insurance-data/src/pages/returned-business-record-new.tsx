import { useRef } from 'react';
import { AlertCircle, ArrowLeft } from 'lucide-react';
import { Link, useLocation } from 'wouter';
import { useCreateReturnedBusinessRecord } from '@workspace/api-client-react';
import { ReturnedBusinessRecordForm, returnedBusinessRecordPayload, type ReturnedBusinessRecordFormValues } from '@/components/returned-business-record-form';
import { HelpTooltip } from "@/components/help-tooltip";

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
    <div >
      <div >
        <Link href={initialRequestId ? `/records-requests/${initialRequestId}` : '/returned-business-records'} className="inline-flex items-center gap-2 text-xs text-[#666666] hover:text-[#111111]" data-testid="link-back-new-returned-business-record"><ArrowLeft size={14} /> Back to {initialRequestId ? 'request' : 'returned records'}</Link>
        <div className="mt-8 animate-rise-in"><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">New source-evidence record</p><div className="mt-2 flex items-center gap-2 flex-wrap min-w-0">
<h1 className="font-sans text-[24px] font-semibold text-[#111111]" data-testid="heading-add-returned-business-record">Add vendor list entry</h1>
<HelpTooltip ariaLabel="More info about add vendor list entry">Capture one business or sole proprietor exactly as it appears in a public-records return.</HelpTooltip>
</div></div>
        <div className="mt-8"><ReturnedBusinessRecordForm initialRecordsRequestId={initialRequestId} isSaving={createRecord.isPending} onSubmit={handleSubmit} onCancel={() => setLocation(initialRequestId ? `/records-requests/${initialRequestId}` : '/returned-business-records')} />{createRecord.isError && <div className="mt-4 flex items-center gap-2 rounded-md border border-destructive/25 bg-destructive/5 px-4 py-3 text-sm text-destructive" data-testid="error-create-returned-business-record"><AlertCircle size={16} />  We could not save this vendor list entry. Check the details and try again.</div>}</div>
      </div>
    </div>
  );
}