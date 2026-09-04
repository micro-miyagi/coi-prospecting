import { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { FileText, LoaderCircle, Save } from 'lucide-react';
import type { Delivery, RecordsRequest } from '@workspace/api-client-react';
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Button } from '@/components/ui/button';

const deliveryTypeOptions = ['Acknowledgment', 'Records produced', 'Partial production', 'No responsive records', 'Clarification requested', 'Fee notice', 'Extension', 'Denial', 'Portal notice', 'Other'] as const;
const deliveryMethodOptions = ['Email', 'Portal', 'Mail', 'Other'] as const;

const deliverySchema = z.object({
  dateReceived: z.string().min(1, 'A received date is required.'),
  deliveryType: z.enum(deliveryTypeOptions),
  deliveryMethod: z.enum(deliveryMethodOptions),
  senderName: z.string(),
  senderEmail: z.string().trim().email('Enter a valid email address.').or(z.literal('')),
  messageSubject: z.string(),
  externalReferenceNumber: z.string(),
  shortSummary: z.string().trim().min(1, 'A short summary is required.'),
  notes: z.string(),
});

export type DeliveryFormValues = z.input<typeof deliverySchema>;

type DeliveryFormProps = {
  request: Pick<RecordsRequest, 'id' | 'shortTitle' | 'state'>;
  delivery?: Delivery;
  isSaving: boolean;
  onSubmit: (values: DeliveryFormValues) => void;
  onCancel: () => void;
};

const inputClass = 'h-11 rounded-md border-[#DDDDDD] bg-[#FFFFFF] px-3.5 shadow-none placeholder:text-[#666666]/60 focus-visible:ring-0 focus-visible:border-[#111111] focus-visible:ring-transparent';
const selectClass = 'h-11 w-full rounded-md border border-[#DDDDDD] bg-[#FFFFFF] px-3.5 text-sm text-[#111111] outline-none focus:border-ring focus:ring-2 focus:ring-ring/30 disabled:cursor-not-allowed disabled:opacity-60';
const textareaClass = 'min-h-[130px] resize-y rounded-md border-[#DDDDDD] bg-[#FFFFFF] px-3.5 py-3 shadow-none placeholder:text-[#666666]/60 focus-visible:ring-0 focus-visible:border-[#111111] focus-visible:ring-transparent';

function valuesFromDelivery(delivery: Delivery): DeliveryFormValues {
  return {
    dateReceived: delivery.dateReceived.slice(0, 10),
    deliveryType: delivery.deliveryType,
    deliveryMethod: delivery.deliveryMethod,
    senderName: delivery.senderName ?? '',
    senderEmail: delivery.senderEmail ?? '',
    messageSubject: delivery.messageSubject ?? '',
    externalReferenceNumber: delivery.externalReferenceNumber ?? '',
    shortSummary: delivery.shortSummary,
    notes: delivery.notes ?? '',
  };
}

export function DeliveryForm({ request, delivery, isSaving, onSubmit, onCancel }: DeliveryFormProps) {
  const form = useForm<DeliveryFormValues>({
    resolver: zodResolver(deliverySchema),
    defaultValues: {
      dateReceived: '',
      deliveryType: 'Acknowledgment',
      deliveryMethod: 'Email',
      senderName: '',
      senderEmail: '',
      messageSubject: '',
      externalReferenceNumber: '',
      shortSummary: '',
      notes: '',
    },
  });

  useEffect(() => {
    if (delivery) form.reset(valuesFromDelivery(delivery));
  }, [delivery, form]);

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6" data-testid="form-delivery">
        <section className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-5 shadow-none sm:p-7">
          <div className="mb-6 flex items-start justify-between gap-4">
            <div>
              <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Connected record</p>
              <h2 className="mt-1 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Which request received this?</h2>
              <p className="mt-1 text-xs leading-5 text-[#666666]">Every delivery stays permanently connected to its records request.</p>
            </div>
            <span className="rounded-[6px] bg-[#FFFFFF] px-2.5 py-1 font-sans text-[9px] uppercase tracking-[0.12em] text-[#111111]">Read-only link</span>
          </div>
          <div className="grid gap-5 sm:grid-cols-2">
            <div>
              <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Records request</p>
              <p className="mt-2 text-sm font-semibold">{request.shortTitle}</p>
            </div>
            <div>
              <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Permanent request ID</p>
              <p className="mt-2 break-all font-sans text-xs text-[#111111]">{request.id}</p>
            </div>
          </div>
        </section>

        <section className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-5 shadow-none sm:p-7">
          <div className="mb-6">
            <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Inbound response</p>
            <h2 className="mt-1 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">What arrived?</h2>
            <p className="mt-1 text-xs leading-5 text-[#666666]">Record the response type and the channel that carried it.</p>
          </div>
          <div className="grid gap-5 sm:grid-cols-3">
            <FormField control={form.control} name="dateReceived" render={({ field }) => (
              <FormItem>
                <FormLabel className="text-xs font-semibold text-[#111111]">Date received <span className="text-destructive">*</span></FormLabel>
                <FormControl><Input {...field} type="date" className={inputClass} data-testid="input-delivery-date-received" /></FormControl>
                <FormMessage />
              </FormItem>
            )} />
            <FormField control={form.control} name="deliveryType" render={({ field }) => (
              <FormItem>
                <FormLabel className="text-xs font-semibold text-[#111111]">Delivery type <span className="text-destructive">*</span></FormLabel>
                <FormControl><select {...field} className={selectClass} data-testid="select-delivery-type">{deliveryTypeOptions.map((type) => <option value={type} key={type}>{type}</option>)}</select></FormControl>
                <FormMessage />
              </FormItem>
            )} />
            <FormField control={form.control} name="deliveryMethod" render={({ field }) => (
              <FormItem>
                <FormLabel className="text-xs font-semibold text-[#111111]">Delivery method <span className="text-destructive">*</span></FormLabel>
                <FormControl><select {...field} className={selectClass} data-testid="select-delivery-method">{deliveryMethodOptions.map((method) => <option value={method} key={method}>{method}</option>)}</select></FormControl>
                <FormMessage />
              </FormItem>
            )} />
          </div>
        </section>

        <section className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-5 shadow-none sm:p-7">
          <div className="mb-6">
            <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Response source</p>
            <h2 className="mt-1 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Who sent it?</h2>
          </div>
          <div className="grid gap-5 sm:grid-cols-2">
            <FormField control={form.control} name="senderName" render={({ field }) => (
              <FormItem>
                <FormLabel className="text-xs font-semibold text-[#111111]">Sender name</FormLabel>
                <FormControl><Input {...field} className={inputClass} placeholder="Records officer or office" data-testid="input-delivery-sender-name" /></FormControl>
                <FormMessage />
              </FormItem>
            )} />
            <FormField control={form.control} name="senderEmail" render={({ field }) => (
              <FormItem>
                <FormLabel className="text-xs font-semibold text-[#111111]">Sender email</FormLabel>
                <FormControl><Input {...field} type="email" className={inputClass} placeholder="records@agency.gov" data-testid="input-delivery-sender-email" /></FormControl>
                <FormMessage />
              </FormItem>
            )} />
          </div>
        </section>

        <section className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-5 shadow-none sm:p-7">
          <div className="mb-6">
            <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Response details</p>
            <h2 className="mt-1 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">What did it say?</h2>
          </div>
          <div className="space-y-5">
            <FormField control={form.control} name="messageSubject" render={({ field }) => (
              <FormItem>
                <FormLabel className="text-xs font-semibold text-[#111111]">Message subject</FormLabel>
                <FormControl><Input {...field} className={inputClass} placeholder="Subject line or portal notice title" data-testid="input-delivery-message-subject" /></FormControl>
                <FormMessage />
              </FormItem>
            )} />
            <FormField control={form.control} name="externalReferenceNumber" render={({ field }) => (
              <FormItem>
                <FormLabel className="text-xs font-semibold text-[#111111]">External case or reference number</FormLabel>
                <FormControl><Input {...field} className={inputClass} placeholder="Agency reference number" data-testid="input-delivery-reference-number" /></FormControl>
                <FormMessage />
              </FormItem>
            )} />
            <FormField control={form.control} name="shortSummary" render={({ field }) => (
              <FormItem>
                <FormLabel className="text-xs font-semibold text-[#111111]">Short summary <span className="text-destructive">*</span></FormLabel>
                <FormControl><Textarea {...field} className={textareaClass} placeholder="Summarize the meaningful response..." data-testid="textarea-delivery-summary" /></FormControl>
                <FormDescription className="text-[11px]">Keep this concise so the request timeline is easy to scan.</FormDescription>
                <FormMessage />
              </FormItem>
            )} />
          </div>
        </section>

        <section className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-5 shadow-none sm:p-7">
          <div className="mb-6">
            <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Working context</p>
            <h2 className="mt-1 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Internal notes</h2>
          </div>
          <FormField control={form.control} name="notes" render={({ field }) => (
            <FormItem>
              <FormLabel className="text-xs font-semibold text-[#111111]">Notes</FormLabel>
              <FormControl><Textarea {...field} className={textareaClass} placeholder="Capture useful context about this response..." data-testid="textarea-delivery-notes" /></FormControl>
              <FormDescription className="text-[11px]">Visible only to the Insurance Data team.</FormDescription>
              <FormMessage />
            </FormItem>
          )} />
        </section>

        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
          <Button type="button" variant="ghost" onClick={onCancel} className="min-h-10 text-[#666666] hover:text-[#111111]" data-testid="button-cancel-delivery">Cancel</Button>
          <Button type="submit" disabled={isSaving} className="min-h-11 gap-2 rounded-md px-5" data-testid="button-save-delivery">
            {isSaving ? <LoaderCircle size={16} className="animate-spin" /> : <Save size={16} />}
            {isSaving ? 'Saving delivery…' : delivery ? 'Save changes' : 'Add delivery'}
          </Button>
        </div>
        <p className="flex items-center gap-2 text-[11px] text-[#666666]"><FileText size={13} className="text-[#111111]/65" /> Fields marked with <span className="text-destructive">*</span> are required.</p>
      </form>
    </Form>
  );
}