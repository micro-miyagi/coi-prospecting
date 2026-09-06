import { useEffect, useMemo } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { ArrowUpRight, FileText, LoaderCircle, Save } from 'lucide-react';
import {
  getListDeliveriesQueryKey,
  getListSourceFilesQueryKey,
  useListDeliveries,
  useListPublicEntities,
  useListRecordsRequests,
  useListSourceFiles,
} from '@workspace/api-client-react';
import type { ReturnedBusinessRecord } from '@workspace/api-client-react';
import { Link } from 'wouter';
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Button } from '@/components/ui/button';
import { HelpTooltip } from "@/components/help-tooltip";

const recordSchema = z.object({
  businessName: z.string().refine((value) => value.trim().length > 0, 'A business name is required.'),
  vendorNumber: z.string(),
  contractOrOrderNumber: z.string(),
  relevantDate: z.string(),
  workDescription: z.string(),
  responsibleDepartment: z.string(),
  sourceLocation: z.string(),
  notes: z.string(),
  recordsRequestId: z.string().min(1, 'Choose a records request.'),
  publicEntityId: z.string().min(1, 'A public entity is required.'),
  deliveryId: z.string(),
  sourceFileId: z.string(),
});

export type ReturnedBusinessRecordFormValues = z.input<typeof recordSchema>;

type ReturnedBusinessRecordFormProps = {
  record?: ReturnedBusinessRecord;
  initialRecordsRequestId?: string;
  isSaving: boolean;
  onSubmit: (values: ReturnedBusinessRecordFormValues) => void;
  onCancel: () => void;
};

const inputClass = 'h-11 rounded-md border-[#DDDDDD] bg-[#FFFFFF] px-3.5 shadow-none placeholder:text-[#666666]/60 focus-visible:ring-0 focus-visible:border-[#111111] focus-visible:ring-transparent';
const selectClass = 'h-11 w-full rounded-md border border-[#DDDDDD] bg-[#FFFFFF] px-3.5 text-sm text-[#111111] outline-none focus:border-ring focus:ring-2 focus:ring-ring/30 disabled:cursor-not-allowed disabled:opacity-60';
const textareaClass = 'min-h-[125px] resize-y rounded-md border-[#DDDDDD] bg-[#FFFFFF] px-3.5 py-3 shadow-none placeholder:text-[#666666]/60 focus-visible:ring-0 focus-visible:border-[#111111] focus-visible:ring-transparent';

function nullable(value: string) {
  // Blank optional fields become null; non-blank source text is preserved exactly.
  return value.trim() ? value : null;
}

function valuesFromRecord(record: ReturnedBusinessRecord): ReturnedBusinessRecordFormValues {
  return {
    businessName: record.businessName,
    vendorNumber: record.vendorNumber ?? '',
    contractOrOrderNumber: record.contractOrOrderNumber ?? '',
    relevantDate: record.relevantDate?.slice(0, 10) ?? '',
    workDescription: record.workDescription ?? '',
    responsibleDepartment: record.responsibleDepartment ?? '',
    sourceLocation: record.sourceLocation ?? '',
    notes: record.notes ?? '',
    recordsRequestId: record.recordsRequestId,
    publicEntityId: record.publicEntityId,
    deliveryId: record.deliveryId ?? '',
    sourceFileId: record.sourceFileId ?? '',
  };
}

export function returnedBusinessRecordPayload(values: ReturnedBusinessRecordFormValues) {
  return {
    // Do not trim this field: the Vendor List entry name is source evidence.
    businessName: values.businessName,
    vendorNumber: nullable(values.vendorNumber),
    contractOrOrderNumber: nullable(values.contractOrOrderNumber),
    relevantDate: nullable(values.relevantDate),
    workDescription: nullable(values.workDescription),
    responsibleDepartment: nullable(values.responsibleDepartment),
    sourceLocation: nullable(values.sourceLocation),
    notes: nullable(values.notes),
    publicEntityId: values.publicEntityId,
    recordsRequestId: values.recordsRequestId,
    deliveryId: nullable(values.deliveryId),
    sourceFileId: nullable(values.sourceFileId),
  };
}

export function ReturnedBusinessRecordForm({
  record,
  initialRecordsRequestId,
  isSaving,
  onSubmit,
  onCancel,
}: ReturnedBusinessRecordFormProps) {
  const form = useForm<ReturnedBusinessRecordFormValues>({
    resolver: zodResolver(recordSchema),
    defaultValues: {
      businessName: '',
      vendorNumber: '',
      contractOrOrderNumber: '',
      relevantDate: '',
      workDescription: '',
      responsibleDepartment: '',
      sourceLocation: '',
      notes: '',
      recordsRequestId: initialRecordsRequestId ?? '',
      publicEntityId: '',
      deliveryId: '',
      sourceFileId: '',
    },
  });
  const { data: requests, isLoading: requestsLoading, isError: requestsError, refetch: refetchRequests } = useListRecordsRequests();
  const { data: entities, isLoading: entitiesLoading, isError: entitiesError } = useListPublicEntities();
  const selectedRequestValue = form.watch('recordsRequestId');
  const selectedRequestId = selectedRequestValue.split('::')[0] ?? '';
  const selectedRequest = useMemo(
    () => (requests ?? []).find((request) => request.id === selectedRequestId),
    [requests, selectedRequestId],
  );
  const selectedEntity = useMemo(
    () => (entities ?? []).find((entity) => entity.id === selectedRequest?.publicEntityId) ?? (record ? record.publicEntity : selectedRequest?.publicEntity),
    [entities, record, selectedRequest],
  );
  const deliveriesQueryKey = useMemo(() => getListDeliveriesQueryKey(selectedRequestId), [selectedRequestId]);
  const { data: deliveries, isLoading: deliveriesLoading, isError: deliveriesError } = useListDeliveries(
    selectedRequestId,
    { query: { enabled: Boolean(selectedRequestId), queryKey: deliveriesQueryKey } },
  );
  const selectedDeliveryId = form.watch('deliveryId');
  const sourceFilesQueryKey = useMemo(() => getListSourceFilesQueryKey(selectedDeliveryId), [selectedDeliveryId]);
  const { data: sourceFiles, isLoading: sourceFilesLoading, isError: sourceFilesError } = useListSourceFiles(
    selectedDeliveryId,
    { query: { enabled: Boolean(selectedDeliveryId), queryKey: sourceFilesQueryKey } },
  );

  useEffect(() => {
    if (record) {
      form.reset(valuesFromRecord(record));
    } else if (initialRecordsRequestId) {
      const request = (requests ?? []).find((item) => item.id === initialRecordsRequestId);
      if (request) {
        form.setValue('recordsRequestId', request.id);
        form.setValue('publicEntityId', request.publicEntityId);
      }
    }
  }, [form, initialRecordsRequestId, record, requests]);

  useEffect(() => {
    if (selectedRequest) form.setValue('publicEntityId', selectedRequest.publicEntityId);
    else if (record?.recordsRequestId === selectedRequestId) form.setValue('publicEntityId', record.publicEntityId);
    else form.setValue('publicEntityId', '');
  }, [form, record?.publicEntityId, record?.recordsRequestId, selectedRequest, selectedRequestId]);

  useEffect(() => {
    const currentDelivery = form.getValues('deliveryId');
    if (deliveries && currentDelivery && !deliveries.some((delivery) => delivery.id === currentDelivery)) {
      form.setValue('deliveryId', '');
      form.setValue('sourceFileId', '');
    }
  }, [deliveries, form]);

  useEffect(() => {
    const currentSourceFile = form.getValues('sourceFileId');
    if (sourceFiles && currentSourceFile && !sourceFiles.some((sourceFile) => sourceFile.id === currentSourceFile)) {
      form.setValue('sourceFileId', '');
    }
  }, [form, sourceFiles]);

  const handleValidSubmit = (values: ReturnedBusinessRecordFormValues) => {
    onSubmit(values);
  };

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(handleValidSubmit)} className="space-y-6" data-testid="form-returned-business-record">
        <section className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-5 shadow-none sm:p-7" data-testid="card-returned-record-relationship">
          <div className="mb-6 flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
            <div>
              <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Source relationship</p>
              <h2 className="mt-2 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Where did this return come from?</h2>
              <p className="mt-1 max-w-[600px] text-xs leading-5 text-[#666666]">Each Vendor List entry belongs to one Request. The Custodian follows that Request and cannot be changed here.</p>

            </div>
            <span className="rounded-[6px] bg-[#FFFFFF] px-2.5 py-1 font-sans text-[9px] uppercase tracking-[0.12em] text-[#111111]">Required connection</span>
          </div>
          <FormField control={form.control} name="recordsRequestId" render={({ field }) => (
            <FormItem>
              <FormLabel className="text-xs font-semibold text-[#111111]">Request <span className="text-destructive">*</span></FormLabel>
              {requestsLoading ? <div className="h-11 animate-pulse rounded-md bg-muted" data-testid="loading-returned-record-requests" /> : requestsError ? (
                <div className="rounded-md border border-destructive/25 bg-destructive/5 px-3 py-3 text-xs text-destructive" data-testid="error-returned-record-requests">
                  Requests could not be loaded. <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => refetchRequests()}>Try again</Button>
                </div>
              ) : (requests ?? []).length === 0 ? (
                <div className="rounded-md border border-dashed border-[#DDDDDD] bg-muted/15 px-4 py-4 text-xs text-[#666666]" data-testid="empty-returned-record-requests">

                                                        Add a request before recording Vendor List evidence.
                                                        <Link href="/records-requests/new" className="ml-1 font-semibold text-[#111111] underline-offset-4 hover:underline" data-testid="link-create-request-from-returned-record">Create a request</Link>
                </div>
              ) : (
                <FormControl>
                  <select {...field} className={selectClass} data-testid="select-returned-record-request">
                    <option value="">Select a request</option>
                    {(requests ?? []).map((request) => <option value={request.id} key={request.id}>{request.shortTitle} · {request.id}</option>)}
                  </select>
                </FormControl>
              )}
              <FormDescription className="text-[11px]">The request list is shown as recorded; no records are combined or deduplicated.</FormDescription>
              <FormMessage />
            </FormItem>
          )} />
          <div className="mt-5 grid gap-5 border-t border-[#DDDDDD] pt-5 sm:grid-cols-2">
            <div>
              <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Custodian</p>
              {selectedEntity ? <Link href={`/public-entities/${selectedEntity.id}`} className="mt-2 inline-flex items-start gap-2 text-sm font-semibold text-[#111111] underline-offset-4 hover:underline" data-testid="link-returned-record-public-entity">
                <span>{selectedEntity.officialName}<span className="block text-xs font-normal text-[#666666]">{selectedEntity.city}, {selectedEntity.state} · {selectedEntity.id}</span></span><ArrowUpRight size={13} className="mt-0.5" />
              </Link> : <p className="mt-2 text-sm italic text-[#666666]" data-testid="text-returned-record-entity-placeholder">{entitiesLoading || !selectedRequestValue ? 'Select a request to show its custodian.' : entitiesError ? 'Custodian details unavailable.' : 'Custodian not available.'}</p>}
            </div>
            <div>
              <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Permanent request ID</p>
              <p className="mt-2 break-all font-sans text-xs text-[#111111]" data-testid="text-returned-record-request-id">{selectedRequest?.id ?? record?.recordsRequestId ?? '—'}</p>
            </div>
          </div>
        </section>

        <section className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-5 shadow-none sm:p-7" data-testid="card-returned-record-evidence">
          <div className="mb-6">
            <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Returned evidence</p>
            <h2 className="mt-1 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">What was named?</h2>
            <p className="mt-1 text-xs leading-5 text-[#666666]">Keep the business name exactly as it appears in the public-records return.</p>
          </div>
          <div className="space-y-5">
            <FormField control={form.control} name="businessName" render={({ field }) => <FormItem><FormLabel className="text-xs font-semibold text-[#111111]">Business or sole proprietor name <span className="text-destructive">*</span></FormLabel><FormControl><Input {...field} className={inputClass} placeholder="Enter the returned name exactly" data-testid="input-returned-business-name" /></FormControl><FormDescription className="text-[11px]">Spacing, punctuation, casing, and suffixes are preserved as entered.</FormDescription><FormMessage /></FormItem>} />
            <div className="grid gap-5 sm:grid-cols-2">
              <FormField control={form.control} name="vendorNumber" render={({ field }) => <FormItem><FormLabel className="text-xs font-semibold text-[#111111]">Vendor number</FormLabel><FormControl><Input {...field} className={inputClass} data-testid="input-returned-vendor-number" /></FormControl><FormMessage /></FormItem>} />
              <FormField control={form.control} name="contractOrOrderNumber" render={({ field }) => <FormItem><FormLabel className="text-xs font-semibold text-[#111111]">Contract or order number</FormLabel><FormControl><Input {...field} className={inputClass} data-testid="input-returned-contract-number" /></FormControl><FormMessage /></FormItem>} />
              <FormField control={form.control} name="relevantDate" render={({ field }) => <FormItem><FormLabel className="text-xs font-semibold text-[#111111]">Relevant date</FormLabel><FormControl><Input {...field} type="date" className={inputClass} data-testid="input-returned-relevant-date" /></FormControl><FormMessage /></FormItem>} />
              <FormField control={form.control} name="responsibleDepartment" render={({ field }) => <FormItem><FormLabel className="text-xs font-semibold text-[#111111]">Responsible department</FormLabel><FormControl><Input {...field} className={inputClass} data-testid="input-returned-department" /></FormControl><FormMessage /></FormItem>} />
            </div>
            <FormField control={form.control} name="workDescription" render={({ field }) => <FormItem><FormLabel className="text-xs font-semibold text-[#111111]">Work description</FormLabel><FormControl><Textarea {...field} className={textareaClass} placeholder="Describe the work as returned..." data-testid="textarea-returned-work-description" /></FormControl><FormMessage /></FormItem>} />
            <FormField control={form.control} name="sourceLocation" render={({ field }) => <FormItem><FormLabel className="text-xs font-semibold text-[#111111]">Source location</FormLabel><FormControl><Input {...field} className={inputClass} placeholder="Page, row, sheet, or other location in the return" data-testid="input-returned-source-location" /></FormControl><FormMessage /></FormItem>} />
          </div>
        </section>

        <section className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-5 shadow-none sm:p-7" data-testid="card-returned-record-source-links">
          <div className="mb-6">
            <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Traceability</p>
            <h2 className="mt-1 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Optional source links</h2>
            <p className="mt-1 text-xs leading-5 text-[#666666]">Choose only a delivery from the selected request, then a source file from that delivery.</p>
          </div>
          <div className="grid gap-5 sm:grid-cols-2">
            <FormField control={form.control} name="deliveryId" render={({ field }) => <FormItem><FormLabel className="text-xs font-semibold text-[#111111]">Delivery</FormLabel><FormControl><select {...field} disabled={!selectedRequestId || deliveriesLoading} className={selectClass} data-testid="select-returned-record-delivery"><option value="">{deliveriesLoading ? 'Loading deliveries…' : 'No delivery selected'}</option>{(deliveries ?? []).map((delivery) => <option value={delivery.id} key={delivery.id}>{delivery.deliveryType} · {delivery.id} · {delivery.shortSummary}</option>)}</select></FormControl>{deliveriesError && <FormMessage>Deliveries could not be loaded for this request.</FormMessage>}<FormDescription className="text-[11px]">Only deliveries belonging to the selected request are available.</FormDescription><FormMessage /></FormItem>} />
            <FormField control={form.control} name="sourceFileId" render={({ field }) => <FormItem><FormLabel className="text-xs font-semibold text-[#111111]">Source file</FormLabel><FormControl><select {...field} disabled={!selectedDeliveryId || sourceFilesLoading} className={selectClass} data-testid="select-returned-record-source-file"><option value="">{sourceFilesLoading ? 'Loading source files…' : 'No source file selected'}</option>{(sourceFiles ?? []).map((sourceFile) => <option value={sourceFile.id} key={sourceFile.id}>{sourceFile.originalFilename} · {sourceFile.id}</option>)}</select></FormControl>{sourceFilesError && <FormMessage>Source files could not be loaded for this delivery.</FormMessage>}<FormDescription className="text-[11px]">Only files attached to the selected delivery are available.</FormDescription><FormMessage /></FormItem>} />
          </div>
        </section>

        <section className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-5 shadow-none sm:p-7" data-testid="card-returned-record-notes">
          <div className="mb-6"><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Working context</p><h2 className="mt-1 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Notes</h2></div>
          <FormField control={form.control} name="notes" render={({ field }) => <FormItem><FormLabel className="text-xs font-semibold text-[#111111]">Internal notes</FormLabel><FormControl><Textarea {...field} className={textareaClass} placeholder="Add context without changing the returned evidence..." data-testid="textarea-returned-record-notes" /></FormControl><FormMessage /></FormItem>} />
        </section>

        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
          <Button type="button" variant="ghost" onClick={onCancel} className="min-h-10 text-[#666666] hover:text-[#111111]" data-testid="button-cancel-returned-record">Cancel</Button>
          <Button type="submit" disabled={isSaving || requestsLoading || requestsError || (requests ?? []).length === 0} className="min-h-11 gap-2 rounded-md px-5" data-testid="button-save-returned-record">
            {isSaving ? <LoaderCircle size={16} className="animate-spin" /> : <Save size={16} />}
            {isSaving ? 'Saving record…' : record ? 'Save changes' : 'Add Vendor List entry'}
          </Button>
        </div>
        <p className="flex items-center gap-2 text-[11px] text-[#666666]"><FileText size={13} className="text-[#111111]/65" /> Fields marked with <span className="text-destructive">*</span> are required.</p>
      </form>
    </Form>
  );
}