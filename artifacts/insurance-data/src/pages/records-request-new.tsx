import { useRef } from 'react';
import { Link, useLocation } from 'wouter';
import { ArrowLeft, AlertCircle } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { getListRecordsRequestsQueryKey, useCreateRecordsRequest } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { RecordsRequestForm, type RecordsRequestFormValues } from '@/components/records-request-form';
import { serverErrorMessage } from '@/lib/server-error-message';
import { HelpTooltip } from "@/components/help-tooltip";

function nullable(value?: string) {
  const trimmed = value?.trim() ?? '';
  return trimmed ? trimmed : null;
}

export default function RecordsRequestNew() {
  const [, setLocation] = useLocation();
  const queryClient = useQueryClient();
  const createRequest = useCreateRecordsRequest();
  const mutateRef = useRef(createRequest.mutate);
  mutateRef.current = createRequest.mutate;

  const handleSubmit = (values: RecordsRequestFormValues) => {
    mutateRef.current({ data: {
      publicEntityId: values.publicEntityId,
      shortTitle: values.shortTitle.trim(),
      stage: values.stage,
      status: values.status,
      requestText: values.requestText.trim(),
      recipientEmail: nullable(values.recipientEmail),
      portalUrl: nullable(values.portalUrl),
      recordsStartDate: nullable(values.recordsStartDate),
      recordsEndDate: nullable(values.recordsEndDate),
      dateSent: nullable(values.dateSent),
      externalCaseNumber: nullable(values.externalCaseNumber),
      nextAction: nullable(values.nextAction),
      followUpDate: nullable(values.followUpDate),
      notes: nullable(values.notes),
    } }, {
      onSuccess: (request) => {
        queryClient.invalidateQueries({ queryKey: getListRecordsRequestsQueryKey() });
        setLocation(`/records-requests/${request.id}`);
      },
    });
  };

  return (
    <div >
      <div >
        <Link href="/records-requests" className="inline-flex items-center gap-2 text-xs text-[#666666] hover:text-[#111111]" data-testid="link-back-records-requests"><ArrowLeft size={14} /> Back to requests</Link>
        <div className="mt-8 animate-rise-in"><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">New request record</p><div className="mt-2 flex items-center gap-2 flex-wrap min-w-0">
<h1 className="font-sans text-[24px] font-semibold text-[#111111]" data-testid="heading-add-records-request">Add request</h1>
<HelpTooltip ariaLabel="More info about add request">Capture the ask, delivery route, and follow-up details that keep public records work moving.</HelpTooltip>
</div></div>
        <div className="mt-8">
          <RecordsRequestForm isSaving={createRequest.isPending} onSubmit={handleSubmit} onCancel={() => setLocation('/records-requests')} />
          {createRequest.isError && <div className="mt-4 flex items-center gap-2 rounded-md border border-destructive/25 bg-destructive/5 px-4 py-3 text-sm text-destructive" data-testid="error-create-records-request"><AlertCircle size={16} /> {serverErrorMessage(createRequest.error) ?? 'We couldn’t save this request. Check the details and try again.'}</div>}
        </div>
        <div className="mt-7 flex items-center justify-end text-[11px] text-[#666666]"><Button variant="ghost" size="sm" onClick={() => setLocation('/records-requests')} data-testid="button-cancel-new-records-request">Cancel</Button></div>
      </div>
    </div>
  );
}