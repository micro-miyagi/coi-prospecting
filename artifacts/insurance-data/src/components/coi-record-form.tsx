import { useEffect, useMemo } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { FileArchive, FileText, LoaderCircle, Save } from 'lucide-react';
import {
  getListSourceFilesQueryKey,
  useListReturnedBusinessRecords,
  useListSourceFiles,
} from '@workspace/api-client-react';
import type { CoiRecord, ReturnedBusinessRecord } from '@workspace/api-client-react';
import { Link } from 'wouter';
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Button } from '@/components/ui/button';
import { HelpTooltip } from "@/components/help-tooltip";

const coiSchema = z.object({
  returnedBusinessRecordId: z.string().min(1, 'Choose a Vendor List entry record.'),
  sourceFileId: z.string().min(1, 'Choose a source file.'),
  insuredName: z.string().refine((value) => value.trim().length > 0, 'An insured name is required.'),
  certificateHolder: z.string(),
  certificateIssueDate: z.string(),
  sourceLocation: z.string(),
  notes: z.string(),
});

export type CoiRecordFormValues = z.input<typeof coiSchema>;

type CoiRecordFormProps = {
  record?: CoiRecord;
  initialReturnedBusinessRecordId?: string;
  isSaving: boolean;
  onSubmit: (values: CoiRecordFormValues) => void;
  onCancel: () => void;
};

const inputClass = 'h-11 rounded-md border-[#DDDDDD] bg-[#FFFFFF] px-3.5 shadow-none placeholder:text-[#666666]/60 focus-visible:ring-0 focus-visible:border-[#111111] focus-visible:ring-transparent';
const selectClass = 'h-11 w-full rounded-md border border-[#DDDDDD] bg-[#FFFFFF] px-3.5 text-sm text-[#111111] outline-none focus:border-ring focus:ring-2 focus:ring-ring/30 disabled:cursor-not-allowed disabled:opacity-60';
const textareaClass = 'min-h-[125px] resize-y rounded-md border-[#DDDDDD] bg-[#FFFFFF] px-3.5 py-3 shadow-none placeholder:text-[#666666]/60 focus-visible:ring-0 focus-visible:border-[#111111] focus-visible:ring-transparent';

function nullable(value: string) {
  return value.trim() ? value : null;
}

function valuesFromRecord(record: CoiRecord): CoiRecordFormValues {
  return {
    returnedBusinessRecordId: record.returnedBusinessRecordId,
    sourceFileId: record.sourceFileId,
    insuredName: record.insuredName,
    certificateHolder: record.certificateHolder ?? '',
    certificateIssueDate: record.certificateIssueDate?.slice(0, 10) ?? '',
    sourceLocation: record.sourceLocation ?? '',
    notes: record.notes ?? '',
  };
}

export function coiRecordPayload(values: CoiRecordFormValues) {
  return {
    // Do not trim this field: the insured name is source evidence.
    insuredName: values.insuredName,
    returnedBusinessRecordId: values.returnedBusinessRecordId,
    sourceFileId: values.sourceFileId,
    certificateHolder: nullable(values.certificateHolder),
    certificateIssueDate: nullable(values.certificateIssueDate),
    sourceLocation: nullable(values.sourceLocation),
    notes: nullable(values.notes),
  };
}

function deliveryIdForRecord(record?: ReturnedBusinessRecord) {
  return record?.deliveryId ?? record?.sourceFile?.deliveryId ?? '';
}

export function CoiRecordForm({
  record,
  initialReturnedBusinessRecordId,
  isSaving,
  onSubmit,
  onCancel,
}: CoiRecordFormProps) {
  const form = useForm<CoiRecordFormValues>({
    resolver: zodResolver(coiSchema),
    defaultValues: {
      returnedBusinessRecordId: initialReturnedBusinessRecordId ?? '',
      sourceFileId: '',
      insuredName: '',
      certificateHolder: '',
      certificateIssueDate: '',
      sourceLocation: '',
      notes: '',
    },
  });
  const { data: returnedRecords, isLoading: recordsLoading, isError: recordsError, refetch: refetchRecords } = useListReturnedBusinessRecords();
  const selectedReturnedBusinessRecordId = form.watch('returnedBusinessRecordId');
  const selectedReturnedBusinessRecord = useMemo(
    () => (returnedRecords ?? []).find((item) => item.id === selectedReturnedBusinessRecordId),
    [returnedRecords, selectedReturnedBusinessRecordId],
  );
  const selectedDeliveryId = deliveryIdForRecord(selectedReturnedBusinessRecord);
  const sourceFilesQueryKey = useMemo(() => getListSourceFilesQueryKey(selectedDeliveryId), [selectedDeliveryId]);
  const { data: sourceFiles, isLoading: sourceFilesLoading, isError: sourceFilesError } = useListSourceFiles(
    selectedDeliveryId,
    { query: { enabled: Boolean(selectedDeliveryId), queryKey: sourceFilesQueryKey } },
  );

  useEffect(() => {
    if (record) {
      form.reset(valuesFromRecord(record));
    } else if (initialReturnedBusinessRecordId && returnedRecords?.some((item) => item.id === initialReturnedBusinessRecordId)) {
      form.setValue('returnedBusinessRecordId', initialReturnedBusinessRecordId);
    }
  }, [form, initialReturnedBusinessRecordId, record, returnedRecords]);

  useEffect(() => {
    const currentSourceFileId = form.getValues('sourceFileId');
    if (sourceFiles && currentSourceFileId && !sourceFiles.some((sourceFile) => sourceFile.id === currentSourceFileId)) {
      form.setValue('sourceFileId', '');
    }
  }, [form, sourceFiles]);

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6" data-testid="form-coi-record">
        <section className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-5 shadow-none sm:p-7" data-testid="card-coi-record-relationship">
          <div className="mb-6 flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
            <div>
              <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Source relationship</p>
              <div className="mt-1 flex items-center gap-2 flex-wrap min-w-0">
<h2 className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Which evidence does this certificate belong to?</h2>
<HelpTooltip ariaLabel="More info about which evidence does this certificate belong to?">Connect one certificate record to one Vendor List entry and an existing source file. The source file can be reused for other Vendor List entries.</HelpTooltip>
</div>

            </div>
            <span className="rounded-[6px] bg-[#FFFFFF] px-2.5 py-1 font-sans text-[9px] uppercase tracking-[0.12em] text-[#111111]">Required connection</span>
          </div>
          <FormField control={form.control} name="returnedBusinessRecordId" render={({ field }) => (
            <FormItem>
              <FormLabel className="text-xs font-semibold text-[#111111]">Vendor List entry <span className="text-destructive">*</span></FormLabel>
              {recordsLoading ? <div className="h-11 animate-pulse rounded-md bg-muted" data-testid="loading-coi-record-returned-business-records" /> : recordsError ? (
                <div className="rounded-md border border-destructive/25 bg-destructive/5 px-3 py-3 text-xs text-destructive" data-testid="error-coi-record-returned-business-records">

                                                    Vendor Lists could not be loaded. <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => refetchRecords()}>Try again</Button>
                </div>
              ) : (returnedRecords ?? []).length === 0 ? (
                <div className="rounded-md border border-dashed border-[#DDDDDD] bg-muted/15 px-4 py-4 text-xs text-[#666666]" data-testid="empty-coi-record-returned-business-records">

                                                        Add a vendor list entry before recording COI evidence.
                                                        <Link href="/returned-business-records/new" className="ml-1 font-semibold text-[#111111] underline-offset-4 hover:underline" data-testid="link-create-returned-business-record-from-coi">Create a returned record</Link>
                </div>
              ) : (
                <FormControl>
                  <select {...field} className={selectClass} data-testid="select-coi-returned-business-record">
                    <option value="">Select a vendor list entry</option>
                    {(returnedRecords ?? []).map((item) => <option value={item.id} key={item.id}>{item.businessName} · {item.id}</option>)}
                  </select>
                </FormControl>
              )}
              <FormDescription className="text-[11px]">Available source files are limited to the selected record’s delivery or source chain.</FormDescription>
              <FormMessage />
            </FormItem>
          )} />
          <div className="mt-5 grid gap-5 border-t border-[#DDDDDD] pt-5 sm:grid-cols-2">
            <div>
              <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Selected record</p>
              <p className="mt-2 text-sm" data-testid="text-coi-selected-returned-business-record">{selectedReturnedBusinessRecord?.businessName ?? 'Select a vendor list entry above.'}</p>
              {selectedReturnedBusinessRecord && <p className="mt-1 break-all font-sans text-[10px] text-[#666666]">{selectedReturnedBusinessRecord.id}</p>}
            </div>
            <FormField control={form.control} name="sourceFileId" render={({ field }) => (
              <FormItem>
                <FormLabel className="text-xs font-semibold text-[#111111]">Source file <span className="text-destructive">*</span></FormLabel>
                <FormControl>
                  <select {...field} disabled={!selectedDeliveryId || sourceFilesLoading} className={selectClass} data-testid="select-coi-source-file">
                    <option value="">{sourceFilesLoading ? 'Loading source files…' : 'Select a source file'}</option>
                    {(sourceFiles ?? []).map((sourceFile) => <option value={sourceFile.id} key={sourceFile.id}>{sourceFile.originalFilename} · {sourceFile.id}</option>)}
                  </select>
                </FormControl>
                {!selectedDeliveryId && selectedReturnedBusinessRecord && <FormDescription className="text-[11px] text-destructive">This returned record has no delivery or source file in its source chain.</FormDescription>}
                {sourceFilesError && <FormMessage>Source files could not be loaded. Try again after refreshing the page.</FormMessage>}
                <FormDescription className="text-[11px]">The same source file may be used by multiple COIs.</FormDescription>
                <FormMessage />
              </FormItem>
            )} />
          </div>
        </section>

        <section className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-5 shadow-none sm:p-7" data-testid="card-coi-record-evidence">
          <div className="mb-6">
            <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Certificate evidence</p>
            <h2 className="mt-1 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">What does the source show?</h2>
            <p className="mt-1 text-xs leading-5 text-[#666666]">Record only what is visible or entered from the source evidence. No carrier, policy, coverage, or limit extraction is performed here.</p>
          </div>
          <div className="space-y-5">
            <FormField control={form.control} name="insuredName" render={({ field }) => <FormItem><FormLabel className="text-xs font-semibold text-[#111111]">Insured name exactly as shown <span className="text-destructive">*</span></FormLabel><FormControl><Input {...field} className={inputClass} placeholder="Enter the insured name exactly" data-testid="input-coi-insured-name" /></FormControl><FormDescription className="text-[11px]">Spacing, punctuation, casing, and suffixes are preserved as entered.</FormDescription><FormMessage /></FormItem>} />
            <div className="grid gap-5 sm:grid-cols-2">
              <FormField control={form.control} name="certificateHolder" render={({ field }) => <FormItem><FormLabel className="text-xs font-semibold text-[#111111]">Certificate holder</FormLabel><FormControl><Input {...field} className={inputClass} placeholder="Optional" data-testid="input-coi-certificate-holder" /></FormControl><FormMessage /></FormItem>} />
              <FormField control={form.control} name="certificateIssueDate" render={({ field }) => <FormItem><FormLabel className="text-xs font-semibold text-[#111111]">Certificate issue date</FormLabel><FormControl><Input {...field} type="date" className={inputClass} data-testid="input-coi-certificate-issue-date" /></FormControl><FormMessage /></FormItem>} />
            </div>
            <FormField control={form.control} name="sourceLocation" render={({ field }) => <FormItem><FormLabel className="text-xs font-semibold text-[#111111]">Source location</FormLabel><FormControl><Input {...field} className={inputClass} placeholder="Page, row, sheet, or other location" data-testid="input-coi-source-location" /></FormControl><FormDescription className="text-[11px]">Use the location as it appears in the source file.</FormDescription><FormMessage /></FormItem>} />
          </div>
        </section>

        <section className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-5 shadow-none sm:p-7" data-testid="card-coi-record-notes">
          <div className="mb-6"><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Working context</p><h2 className="mt-1 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Notes</h2></div>
          <FormField control={form.control} name="notes" render={({ field }) => <FormItem><FormLabel className="text-xs font-semibold text-[#111111]">Internal notes</FormLabel><FormControl><Textarea {...field} className={textareaClass} placeholder="Add context without changing the certificate evidence..." data-testid="textarea-coi-record-notes" /></FormControl><FormMessage /></FormItem>} />
        </section>

        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
          <Button type="button" variant="ghost" onClick={onCancel} className="min-h-10 text-[#666666] hover:text-[#111111]" data-testid="button-cancel-coi-record">Cancel</Button>
          <Button type="submit" disabled={isSaving || recordsLoading || recordsError || (returnedRecords ?? []).length === 0} className="min-h-11 gap-2 rounded-md px-5" data-testid="button-save-coi-record">
            {isSaving ? <LoaderCircle size={16} className="animate-spin" /> : <Save size={16} />}
            {isSaving ? 'Saving COI…' : record ? 'Save changes' : 'Add COI'}
          </Button>
        </div>
        <p className="flex items-center gap-2 text-[11px] text-[#666666]"><FileText size={13} className="text-[#111111]/65" /> Fields marked with <span className="text-destructive">*</span> are required. Source bytes remain unchanged.</p>
      </form>
    </Form>
  );
}