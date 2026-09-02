import { useRef } from 'react';
import { Link, useLocation } from 'wouter';
import { ArrowLeft, AlertCircle } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { getListRecordsRequestsQueryKey, useCreateRecordsRequest } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { RecordsRequestForm, type RecordsRequestFormValues } from '@/components/records-request-form';
import { serverErrorMessage } from '@/lib/server-error-message';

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
    <div className="app-grid min-h-[100dvh]">
      <div className="mx-auto max-w-[920px] px-5 py-8 sm:px-8 lg:py-11">
        <Link href="/records-requests" className="inline-flex items-center gap-2 text-xs text-muted-foreground hover:text-foreground" data-testid="link-back-records-requests"><ArrowLeft size={14} /> Back to requests</Link>
        <div className="mt-8 animate-rise-in"><p className="font-mono text-[10px] uppercase tracking-[0.17em] text-primary/70">New request record</p><h1 className="mt-2 font-serif text-[clamp(2.1rem,5vw,3.3rem)] leading-none tracking-[-0.045em]" data-testid="heading-add-records-request">Add records request</h1><p className="mt-3 max-w-[580px] text-sm leading-6 text-muted-foreground">Capture the ask, delivery route, and follow-up details that keep public records work moving.</p></div>
        <div className="mt-8">
          <RecordsRequestForm isSaving={createRequest.isPending} onSubmit={handleSubmit} onCancel={() => setLocation('/records-requests')} />
          {createRequest.isError && <div className="mt-4 flex items-center gap-2 rounded-md border border-destructive/25 bg-destructive/5 px-4 py-3 text-sm text-destructive" data-testid="error-create-records-request"><AlertCircle size={16} /> {serverErrorMessage(createRequest.error) ?? 'We couldn’t save this request. Check the details and try again.'}</div>}
        </div>
        <div className="mt-7 flex items-center justify-end text-[11px] text-muted-foreground"><Button variant="ghost" size="sm" onClick={() => setLocation('/records-requests')} data-testid="button-cancel-new-records-request">Cancel</Button></div>
      </div>
    </div>
  );
}