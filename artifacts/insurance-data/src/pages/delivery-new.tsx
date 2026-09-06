import { useRef } from 'react';
import { AlertCircle, ArrowLeft } from 'lucide-react';
import { useLocation, useParams, Link } from 'wouter';
import { getGetRecordsRequestQueryKey, useCreateDelivery, useGetRecordsRequest } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { DeliveryForm, type DeliveryFormValues } from '@/components/delivery-form';
import { HelpTooltip } from "@/components/help-tooltip";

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
    <div >
      <div >
        <Link href={`/records-requests/${requestId}`} className="inline-flex items-center gap-2 text-xs text-[#666666] hover:text-[#111111]" data-testid="link-back-delivery-request"><ArrowLeft size={14} /> Back to request</Link>
        {requestLoading ? (
          <div className="mt-12 animate-pulse space-y-4"><div className="h-4 w-28 rounded bg-muted" /><div className="h-12 w-3/5 rounded bg-muted" /><div className="h-4 w-2/5 rounded bg-muted" /><div className="h-80 rounded-[6px] bg-muted" /></div>
        ) : requestError || !request ? (
          <div className="mt-12 rounded-[6px] border border-destructive/25 bg-[#FFFFFF] px-6 py-14 text-center" data-testid="error-delivery-request">
            <h1 className="font-sans text-[24px] font-semibold text-[#111111]">Request unavailable</h1>
            <p className="mt-2 text-sm text-[#666666]">This delivery cannot be added because its request could not be loaded.</p>
            <Button variant="outline" className="mt-5" onClick={() => refetch()} data-testid="button-retry-delivery-request">Try again</Button>
          </div>
        ) : (
          <>
            <div className="mt-8 animate-rise-in">
              <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">New delivery record</p>
              <div className="mt-2 flex items-center gap-2 flex-wrap min-w-0">
<h1 className="font-sans text-[24px] font-semibold text-[#111111]" data-testid="heading-add-delivery">Add delivery</h1>
<HelpTooltip ariaLabel="More info about add delivery">Capture one meaningful inbound response connected to this request.</HelpTooltip>
</div>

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