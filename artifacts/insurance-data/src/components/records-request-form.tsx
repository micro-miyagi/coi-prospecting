import { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { ExternalLink, FileText, LoaderCircle, MapPin, Save } from 'lucide-react';
import { useListPublicEntities } from '@workspace/api-client-react';
import type { PublicEntity, RecordsRequest } from '@workspace/api-client-react';
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Button } from '@/components/ui/button';
import { formatPublicEntityLabel } from '@/pages/stage-one-records-request-helpers';

const stageOptions = ['Stage 1', 'Stage 2'] as const;
const statusOptions = ['Draft', 'Ready to send', 'Sent', 'Acknowledged', 'Action needed', 'Partial return', 'Complete', 'Denied or closed'] as const;

const requestSchema = z.object({
  publicEntityId: z.string().trim().min(1, 'Choose a public entity.'),
  shortTitle: z.string().trim().min(1, 'A short title is required.'),
  stage: z.enum(stageOptions),
  status: z.enum(statusOptions),
  requestText: z.string().trim().min(1, 'Request text is required.'),
  recipientEmail: z.string().trim().email('Enter a valid email address.').or(z.literal('')),
  portalUrl: z.string().trim().url('Enter a valid URL.').or(z.literal('')),
  recordsStartDate: z.string(),
  recordsEndDate: z.string(),
  dateSent: z.string(),
  externalCaseNumber: z.string(),
  nextAction: z.string(),
  followUpDate: z.string(),
  notes: z.string(),
});

export type RecordsRequestFormValues = z.input<typeof requestSchema>;

type RecordsRequestFormProps = {
  request?: RecordsRequest;
  isSaving: boolean;
  onSubmit: (values: RecordsRequestFormValues) => void;
  onCancel: () => void;
};

const inputClass = 'h-11 rounded-md border-[#DDDDDD] bg-[#FFFFFF] px-3.5 shadow-none placeholder:text-[#666666]/60 focus-visible:ring-0 focus-visible:border-[#111111] focus-visible:ring-transparent';
const selectClass = 'h-11 w-full rounded-md border border-[#DDDDDD] bg-[#FFFFFF] px-3.5 text-sm text-[#111111] outline-none focus:border-ring focus:ring-2 focus:ring-ring/30 disabled:cursor-not-allowed disabled:opacity-60';
const textareaClass = 'min-h-[130px] resize-y rounded-md border-[#DDDDDD] bg-[#FFFFFF] px-3.5 py-3 shadow-none placeholder:text-[#666666]/60 focus-visible:ring-0 focus-visible:border-[#111111] focus-visible:ring-transparent';

function valuesFromRequest(request: RecordsRequest): RecordsRequestFormValues {
  const dateValue = (value: string | null) => value?.slice(0, 10) ?? '';
  return {
    publicEntityId: request.publicEntityId,
    shortTitle: request.shortTitle,
    stage: request.stage,
    status: request.status,
    requestText: request.requestText,
    recipientEmail: request.recipientEmail ?? '',
    portalUrl: request.portalUrl ?? '',
    recordsStartDate: dateValue(request.recordsStartDate),
    recordsEndDate: dateValue(request.recordsEndDate),
    dateSent: dateValue(request.dateSent),
    externalCaseNumber: request.externalCaseNumber ?? '',
    nextAction: request.nextAction ?? '',
    followUpDate: dateValue(request.followUpDate),
    notes: request.notes ?? '',
  };
}

export function RecordsRequestForm({ request, isSaving, onSubmit, onCancel }: RecordsRequestFormProps) {
  const form = useForm<RecordsRequestFormValues>({
    resolver: zodResolver(requestSchema),
    defaultValues: {
      publicEntityId: '',
      shortTitle: '',
      stage: 'Stage 1',
      status: 'Draft',
      requestText: '',
      recipientEmail: '',
      portalUrl: '',
      recordsStartDate: '',
      recordsEndDate: '',
      dateSent: '',
      externalCaseNumber: '',
      nextAction: '',
      followUpDate: '',
      notes: '',
    },
  });
  const { data: entities, isLoading: entitiesLoading, isError: entitiesError } = useListPublicEntities();
  const hasUnsentGmailDraft = Boolean(
    request?.gmailDraftId && !request.dateSent && request.status !== 'Sent',
  );
  const hasGmailSentEvidence = Boolean(
    request?.gmailSentMessageId || request?.gmailSentAt,
  );
  const availableStatusOptions = hasGmailSentEvidence
    ? statusOptions.filter((status) => status !== 'Draft' && status !== 'Ready to send')
    : hasUnsentGmailDraft
    ? statusOptions.filter(
        (status) =>
          status !== 'Sent'
          && (status !== 'Ready to send' || request?.status === 'Ready to send'),
      )
    : statusOptions;
  const entityList = entities ?? [];

  useEffect(() => {
    if (request) form.reset(valuesFromRequest(request));
  }, [form, request]);

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6" data-testid="form-records-request">
        <section className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-5 shadow-none sm:p-7">
          <div className="mb-6 flex items-start justify-between gap-4">
            <div>
              <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Request identity</p>
              <h2 className="mt-1 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">What are you asking for?</h2>
              <p className="mt-1 text-xs leading-5 text-[#666666]">Start with the receiving organization and a title your team can scan quickly.</p>
            </div>
            <span className="rounded-[6px] bg-[#FFFFFF] px-2.5 py-1 font-sans text-[9px] uppercase tracking-[0.12em] text-[#111111]">Core fields</span>
          </div>
          <div className="grid gap-5 md:grid-cols-2">
            {request ? (
              <FormItem className="md:col-span-2">
                <FormLabel className="text-xs font-semibold text-[#111111]">Public entity <span className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">(read-only)</span></FormLabel>
                <div className="flex min-h-11 items-center gap-2 rounded-md border border-input bg-muted/35 px-3.5 text-sm text-[#111111]" data-testid="text-records-request-entity-readonly">
                  <MapPin size={15} className="shrink-0 text-[#666666]" />
                  <span>{formatPublicEntityLabel(request.publicEntity)}</span>
                </div>
                <FormDescription className="text-[11px]">The receiving public entity is permanent once this request is created.</FormDescription>
              </FormItem>
            ) : (
              <FormField control={form.control} name="publicEntityId" render={({ field }) => (
                <FormItem className="md:col-span-2">
                  <FormLabel className="text-xs font-semibold text-[#111111]">Public entity <span className="text-destructive">*</span></FormLabel>
                  <FormControl>
                    <select {...field} disabled={entitiesLoading} className={selectClass} data-testid="select-records-request-entity">
                      <option value="">{entitiesLoading ? 'Loading public entities…' : 'Select a public entity'}</option>
                      {entityList.map((entity: PublicEntity) => <option value={entity.id} key={entity.id}>{formatPublicEntityLabel(entity)}</option>)}
                    </select>
                  </FormControl>
                  {entitiesError && <FormDescription className="text-destructive">The public entity directory could not be loaded.</FormDescription>}
                  {!entitiesError && <FormDescription className="text-[11px]">Requests stay connected to the organization that will receive them.</FormDescription>}
                  <FormMessage />
                </FormItem>
              )} />
            )}
            <FormField control={form.control} name="shortTitle" render={({ field }) => (
              <FormItem className="md:col-span-2">
                <FormLabel className="text-xs font-semibold text-[#111111]">Short title <span className="text-destructive">*</span></FormLabel>
                <FormControl><Input {...field} disabled={hasGmailSentEvidence} className={inputClass} placeholder="e.g. 2023–2024 use of force reports" data-testid="input-records-request-title" /></FormControl>
                <FormMessage />
              </FormItem>
            )} />
            <FormField control={form.control} name="stage" render={({ field }) => (
              <FormItem>
                <FormLabel className="text-xs font-semibold text-[#111111]">Stage</FormLabel>
                <FormControl><select {...field} disabled={hasGmailSentEvidence} className={selectClass} data-testid="select-records-request-stage">{stageOptions.map((stage) => <option value={stage} key={stage}>{stage}</option>)}</select></FormControl>
                <FormDescription className="text-[11px]">The work phase for this request.</FormDescription>
                <FormMessage />
              </FormItem>
            )} />
            <FormField control={form.control} name="status" render={({ field }) => (
              <FormItem>
                <FormLabel className="text-xs font-semibold text-[#111111]">Status</FormLabel>
                <FormControl><select {...field} className={selectClass} data-testid="select-records-request-status">{availableStatusOptions.map((status) => <option value={status} key={status}>{status}</option>)}</select></FormControl>
                {hasUnsentGmailDraft && <FormDescription>Use the Gmail draft controls to approve or send this request.</FormDescription>}
                <FormMessage />
              </FormItem>
            )} />
          </div>
        </section>

        <section className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-5 shadow-none sm:p-7">
          <div className="mb-6">
            <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">The request</p>
            <h2 className="mt-1 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Exact language</h2>
            <p className="mt-1 text-xs leading-5 text-[#666666]">Keep the submitted language here so the team can compare returns against the original ask.</p>
          </div>
          <FormField control={form.control} name="requestText" render={({ field }) => (
            <FormItem>
              <FormLabel className="text-xs font-semibold text-[#111111]">Request text <span className="text-destructive">*</span></FormLabel>
              <FormControl><Textarea {...field} disabled={hasGmailSentEvidence} className={textareaClass} placeholder="Paste or write the records request..." data-testid="textarea-records-request-text" /></FormControl>
              <FormMessage />
            </FormItem>
          )} />
        </section>

        <section className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-5 shadow-none sm:p-7">
          <div className="mb-6">
            <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Delivery channel</p>
            <h2 className="mt-1 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Where it goes</h2>
          </div>
          <div className="grid gap-5 md:grid-cols-2">
            <FormField control={form.control} name="recipientEmail" render={({ field }) => (
              <FormItem>
                <FormLabel className="text-xs font-semibold text-[#111111]">Recipient email</FormLabel>
                <FormControl><Input {...field} type="email" disabled={hasGmailSentEvidence} className={inputClass} placeholder="records@agency.gov" data-testid="input-recipient-email" /></FormControl>
                <FormMessage />
              </FormItem>
            )} />
            <FormField control={form.control} name="portalUrl" render={({ field }) => (
              <FormItem>
                <FormLabel className="text-xs font-semibold text-[#111111]">Portal URL</FormLabel>
                <FormControl><div className="relative"><ExternalLink size={15} className="pointer-events-none absolute left-3.5 top-3 text-[#666666]" /><Input {...field} type="url" className={`${inputClass} pl-10`} placeholder="https://records.example.gov" data-testid="input-portal-url" /></div></FormControl>
                <FormMessage />
              </FormItem>
            )} />
          </div>
        </section>

        <section className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-5 shadow-none sm:p-7">
          <div className="mb-6">
            <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Scope & follow-up</p>
            <h2 className="mt-1 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Dates and next step</h2>
          </div>
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            <FormField control={form.control} name="recordsStartDate" render={({ field }) => (
              <FormItem><FormLabel className="text-xs font-semibold text-[#111111]">Records from</FormLabel><FormControl><Input {...field} type="date" disabled={hasGmailSentEvidence} className={inputClass} data-testid="input-records-start-date" /></FormControl><FormMessage /></FormItem>
            )} />
            <FormField control={form.control} name="recordsEndDate" render={({ field }) => (
              <FormItem><FormLabel className="text-xs font-semibold text-[#111111]">Records through</FormLabel><FormControl><Input {...field} type="date" disabled={hasGmailSentEvidence} className={inputClass} data-testid="input-records-end-date" /></FormControl><FormMessage /></FormItem>
            )} />
            <FormField control={form.control} name="dateSent" render={({ field }) => (
              <FormItem><FormLabel className="text-xs font-semibold text-[#111111]">Date sent</FormLabel><FormControl><Input {...field} type="date" disabled={hasUnsentGmailDraft || hasGmailSentEvidence} className={inputClass} data-testid="input-date-sent" /></FormControl>{(hasUnsentGmailDraft || hasGmailSentEvidence) && <FormDescription>Recorded automatically after Gmail confirms the send.</FormDescription>}<FormMessage /></FormItem>
            )} />
            <FormField control={form.control} name="followUpDate" render={({ field }) => (
              <FormItem><FormLabel className="text-xs font-semibold text-[#111111]">Follow up on</FormLabel><FormControl><Input {...field} type="date" className={inputClass} data-testid="input-follow-up-date" /></FormControl><FormMessage /></FormItem>
            )} />
            <FormField control={form.control} name="externalCaseNumber" render={({ field }) => (
              <FormItem className="sm:col-span-2"><FormLabel className="text-xs font-semibold text-[#111111]">External case number</FormLabel><FormControl><Input {...field} className={inputClass} placeholder="Agency reference number" data-testid="input-external-case-number" /></FormControl><FormMessage /></FormItem>
            )} />
            <FormField control={form.control} name="nextAction" render={({ field }) => (
              <FormItem className="sm:col-span-2"><FormLabel className="text-xs font-semibold text-[#111111]">Next action</FormLabel><FormControl><Input {...field} className={inputClass} placeholder="Follow up with records officer" data-testid="input-next-action" /></FormControl><FormMessage /></FormItem>
            )} />
          </div>
        </section>

        <section className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-5 shadow-none sm:p-7">
          <div className="mb-6">
            <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Working context</p>
            <h2 className="mt-1 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Internal notes</h2>
          </div>
          <FormField control={form.control} name="notes" render={({ field }) => (
            <FormItem><FormLabel className="text-xs font-semibold text-[#111111]">Notes</FormLabel><FormControl><Textarea {...field} className={textareaClass} placeholder="Capture delivery details, exceptions, or useful context..." data-testid="textarea-records-request-notes" /></FormControl><FormDescription className="text-[11px]">Visible only to the Insurance Data team.</FormDescription><FormMessage /></FormItem>
          )} />
        </section>

        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
          <Button type="button" variant="ghost" onClick={onCancel} className="min-h-10 text-[#666666] hover:text-[#111111]" data-testid="button-cancel-records-request">Cancel</Button>
          <Button type="submit" disabled={isSaving} className="min-h-11 gap-2 rounded-md px-5" data-testid="button-save-records-request">
            {isSaving ? <LoaderCircle size={16} className="animate-spin" /> : <Save size={16} />}
            {isSaving ? 'Saving request…' : request ? 'Save changes' : 'Add records request'}
          </Button>
        </div>
        <p className="flex items-center gap-2 text-[11px] text-[#666666]"><FileText size={13} className="text-[#111111]/65" /> Fields marked with <span className="text-destructive">*</span> are required.</p>
      </form>
    </Form>
  );
}