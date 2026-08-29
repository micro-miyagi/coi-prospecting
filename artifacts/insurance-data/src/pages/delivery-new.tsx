import { useRef } from 'react';
import { AlertCircle, ArrowLeft } from 'lucide-react';
import { useLocation, useParams, Link } from 'wouter';
import { getGetRecordsRequestQueryKey, useCreateDelivery, useGetRecordsRequest } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { DeliveryForm, type DeliveryFormValues } from '@/components/delivery-form';

function nullable(value?: string) {
  const trimmed = value?.trim() ?? '';
  return trimmed ? trimmed : null;
}

function payloadFromValues(values: DeliveryFormValues) {
  return {
    dateReceived: values.dateReceived,
    deliveryType: values.deliveryType,
    deliveryMethod: values.deliveryMethod,
    senderName: nullable(values.senderName),
    senderEmail: nullable(values.senderEmail),
    messageSubject: nullable(values.messageSubject),
    externalReferenceNumber: nullable(values.externalReferenceNumber),
    shortSummary: values.shortSummary.trim(),
    notes: nullable(values.notes),
  };
}

export default function DeliveryNew() {
  const params = useParams<{ requestId: string }>();
  const [, setLocation] = useLocation();
  const requestId = params.requestId ?? '';
  const { data: request, isLoading: requestLoading, isError: requestError, refetch } = useGetRecordsRequest(requestId, { query: { enabled: Boolean(requestId), queryKey: getGetRecordsRequestQueryKey(requestId) } });
  const createDelivery = useCreateDelivery();
  const mutateRef = useRef(createDelivery.mutate);
  mutateRef.current = createDelivery.mutate;

  const handleSubmit = (values: DeliveryFormValues) => {
    mutateRef.current({ requestId, data: payloadFromValues(values) }, {
      onSuccess: (delivery) => setLocation(`/deliveries/${delivery.id}`),
    });
  };

  return (
    <div className="app-grid min-h-[100dvh]">
      <div className="mx-auto max-w-[920px] px-5 py-8 sm:px-8 lg:py-11">
        <Link href={`/records-requests/${requestId}`} className="inline-flex items-center gap-2 text-xs text-muted-foreground hover:text-foreground" data-testid="link-back-delivery-request"><ArrowLeft size={14} /> Back to request</Link>
        {requestLoading ? (
          <div className="mt-12 animate-pulse space-y-4"><div className="h-4 w-28 rounded bg-muted" /><div className="h-12 w-3/5 rounded bg-muted" /><div className="h-4 w-2/5 rounded bg-muted" /><div className="h-80 rounded-lg bg-muted" /></div>
        ) : requestError || !request ? (
          <div className="mt-12 rounded-lg border border-destructive/25 bg-card px-6 py-14 text-center" data-testid="error-delivery-request">
            <h1 className="font-serif text-2xl">Request unavailable</h1>
            <p className="mt-2 text-sm text-muted-foreground">This delivery cannot be added because its records request could not be loaded.</p>
            <Button variant="outline" className="mt-5" onClick={() => refetch()} data-testid="button-retry-delivery-request">Try again</Button>
          </div>
        ) : (
          <>
            <div className="mt-8 animate-rise-in">
              <p className="font-mono text-[10px] uppercase tracking-[0.17em] text-primary/70">New delivery record</p>
              <h1 className="mt-2 font-serif text-[clamp(2.1rem,5vw,3.3rem)] leading-none tracking-[-0.045em]" data-testid="heading-add-delivery">Add delivery</h1>
              <p className="mt-3 max-w-[620px] text-sm leading-6 text-muted-foreground">Capture one meaningful inbound response connected to this records request.</p>
            </div>
            <div className="mt-8">
              <DeliveryForm request={request} isSaving={createDelivery.isPending} onSubmit={handleSubmit} onCancel={() => setLocation(`/records-requests/${requestId}`)} />
              {createDelivery.isError && <div className="mt-4 flex items-center gap-2 rounded-md border border-destructive/25 bg-destructive/5 px-4 py-3 text-sm text-destructive" data-testid="error-create-delivery"><AlertCircle size={16} /> We couldn’t save this delivery. Check the details and try again.</div>}
            </div>
          </>
        )}
      </div>
    </div>
  );
}