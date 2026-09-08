import { useState } from 'react';
import { Link } from 'wouter';
import { useQueryClient } from '@tanstack/react-query';
import {
  getGetReviewItemQueryKey,
  getListReviewItemsQueryKey,
  getListReturnedBusinessRecordsQueryKey,
  useApproveVendorList,
  useRejectVendorList,
} from '@workspace/api-client-react';
import type { ReviewItem } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';

type VendorRow = {
  rowNumber: number;
  vendorName: string;
  vendorNumber: string;
  valid: boolean;
  errors: string[];
};

type VendorProposal = {
  custodian: string;
  recordsRequestId: string;
  requestTitle: string;
  deliveryId: string;
  sourceFileId: string;
  sourceFileName: string;
  totalRows: number;
  validRows: number;
  blankRows: number;
  invalidRows: number;
  vendorNameColumn?: { index: number; name: string };
  vendorNumberColumn?: { index: number; name: string };
  rows: VendorRow[];
  automatic?: boolean;
  reason?: string;
  worksheetName?: string;
  candidateFiles?: Array<{
    sourceFileId: string;
    sourceFileName: string;
    worksheets: Array<{
      name: string;
      headerRow: number | null;
      headers: Array<{ index: number; name: string }>;
    }>;
  }>;
};

function proposalFrom(item: ReviewItem): VendorProposal | null {
  const value = item.proposedData as Partial<VendorProposal> | null;
  if (!value || !Array.isArray(value.rows)) return null;
  return value as VendorProposal;
}

function ContextRow({ label, value, href }: { label: string; value: string; href?: string }) {
  return (
    <div>
      <dt className="font-sans text-[9px] uppercase tracking-[0.14em] text-[#666666]">{label}</dt>
      <dd className="mt-1 break-words text-sm text-[#111111]">
        {href ? <Link href={href} className="underline-offset-4 hover:underline">{value}</Link> : value}
      </dd>
    </div>
  );
}

export function VendorListReview({ item }: { item: ReviewItem }) {
  const proposal = proposalFrom(item);
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const approve = useApproveVendorList();
  const reject = useRejectVendorList();
  const [decision, setDecision] = useState<'approve' | 'reject' | null>(null);
  const [notes, setNotes] = useState('');
  const candidates = proposal?.candidateFiles ?? [];
  const [sourceFileId, setSourceFileId] = useState(
    candidates[0]?.sourceFileId ?? proposal?.sourceFileId ?? '',
  );
  const selectedFile = candidates.find((file) => file.sourceFileId === sourceFileId);
  const [worksheet, setWorksheet] = useState(
    selectedFile?.worksheets[0]?.name ?? proposal?.worksheetName ?? '',
  );
  const selectedSheet = selectedFile?.worksheets.find((sheet) => sheet.name === worksheet)
    ?? selectedFile?.worksheets[0];
  const [nameColumn, setNameColumn] = useState<number | ''>('');
  const [numberColumn, setNumberColumn] = useState<number | ''>('');

  if (!proposal) {
    return <p className="mt-7 text-sm text-destructive">This Vendor List proposal is malformed and cannot be reviewed.</p>;
  }

  const isOpen = item.status === 'Open';
  const needsSelection = proposal.automatic === true &&
    (['ambiguous-file', 'ambiguous-worksheet', 'unclear-worksheet', 'unclear-columns']
      .includes(proposal.reason ?? '') ||
      (candidates.length > 0 && ['invalid-rows', 'no-valid-rows'].includes(proposal.reason ?? '')));
  const canApprove = isOpen && (needsSelection
    ? Boolean(sourceFileId && selectedSheet && nameColumn !== '' && numberColumn !== '' &&
      nameColumn !== numberColumn)
    : proposal.invalidRows === 0 && proposal.validRows > 0);
  const decide = async () => {
    if (!decision) return;
    const mutation = decision === 'approve' ? approve : reject;
    try {
      const updated = await mutation.mutateAsync({
        id: item.id,
        data: {
          confirmed: true,
          notes: notes.trim() || null,
          ...(decision === 'approve' && needsSelection
            ? {
                sourceFileId,
                worksheet: worksheet || undefined,
                nameColumn: nameColumn as number,
                numberColumn: numberColumn as number,
              }
            : {}),
        },
      });
      queryClient.setQueryData(getGetReviewItemQueryKey(item.id), updated);
      setDecision(null);
      setNotes('');
      toast({
        title: decision === 'approve' ? 'Vendor List approved' : 'Vendor List rejected',
        description: decision === 'approve'
          ? `${((updated.proposedData as Partial<VendorProposal> | null)?.validRows ?? proposal.validRows)} Returned Business ${((updated.proposedData as Partial<VendorProposal> | null)?.validRows ?? proposal.validRows) === 1 ? 'Record was' : 'Records were'} created.`
          : 'No Vendor Lists were created.',
      });
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: getListReviewItemsQueryKey() }),
        queryClient.invalidateQueries({ queryKey: getListReturnedBusinessRecordsQueryKey() }),
      ]);
    } catch (error) {
      await queryClient.invalidateQueries({ queryKey: getGetReviewItemQueryKey(item.id) });
      toast({
        variant: 'destructive',
        title: 'Decision could not be saved',
        description: error instanceof Error ? error.message : 'Please try again.',
      });
    }
  };

  return (
    <div className="mt-7 space-y-5" data-testid="vendor-list-review">
      <section className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-6">
        <div className="flex flex-col justify-between gap-5 sm:flex-row sm:items-start">
          <div>
            <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Complete Vendor List</p>
            <h2 className="mt-2 text-lg font-semibold">{proposal.sourceFileName}</h2>
          </div>
          <div className="flex flex-wrap gap-2">
            <span className="rounded border px-2.5 py-1 text-xs">{proposal.totalRows} total</span>
            <span className="rounded border px-2.5 py-1 text-xs">{proposal.validRows} valid</span>
            <span className="rounded border px-2.5 py-1 text-xs">{proposal.blankRows} blank</span>
            <span className="rounded border px-2.5 py-1 text-xs">{proposal.invalidRows} invalid</span>
          </div>
        </div>
        <dl className="mt-5 grid gap-4 border-t pt-5 sm:grid-cols-2 lg:grid-cols-4">
          <ContextRow label="Custodian" value={proposal.custodian} />
          <ContextRow label="Request" value={`${proposal.requestTitle} · ${proposal.recordsRequestId}`} href={`/records-requests/${proposal.recordsRequestId}`} />
          <ContextRow label="Delivery" value={proposal.deliveryId} href={`/deliveries/${proposal.deliveryId}`} />
          <ContextRow label="Source File" value={proposal.sourceFileId} />
        </dl>
        <dl className="mt-5 grid gap-4 border-t pt-5 sm:grid-cols-2">
          <ContextRow
            label="Selected name column"
            value={proposal.vendorNameColumn?.name || 'vendorName'}
          />
          <ContextRow
            label="Selected number column"
            value={proposal.vendorNumberColumn?.name || 'vendorNumber'}
          />
        </dl>
      </section>

      <section className="overflow-hidden rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF]">
        <div className="border-b px-5 py-4">
          <h2 className="font-semibold">Proposed vendor rows</h2>
          <p className="mt-1 text-xs text-[#666666]">Original CSV values are preserved. Invalid rows prevent approval.</p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-muted/35 text-[11px] uppercase tracking-wide text-[#666666]">
              <tr><th className="px-5 py-3">Row</th><th className="px-5 py-3">Vendor name</th><th className="px-5 py-3">Vendor number</th><th className="px-5 py-3">Status</th></tr>
            </thead>
            <tbody className="divide-y">
              {proposal.rows.map((row) => (
                <tr key={row.rowNumber} data-testid={`vendor-list-row-${row.rowNumber}`}>
                  <td className="px-5 py-3 font-mono text-xs">{row.rowNumber}</td>
                  <td className="px-5 py-3 whitespace-pre-wrap">{row.vendorName || '—'}</td>
                  <td className="px-5 py-3 whitespace-pre-wrap">{row.vendorNumber || '—'}</td>
                  <td className="px-5 py-3">
                    <span className={row.valid ? 'text-[#111111]' : 'text-destructive'}>
                      {row.valid ? 'Valid' : row.errors.join(' ')}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {isOpen && needsSelection && candidates.length > 0 && (
        <section className="space-y-4 rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-5" data-testid="vendor-list-mapping">
          <div>
            <h2 className="font-semibold">Confirm source and columns</h2>
            <p className="mt-1 text-xs text-[#666666]">Choose from the preserved files and worksheet headers. The original file will be read and fully validated again.</p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="text-sm">
              <span className="mb-1 block font-medium">Source file</span>
              <select
                className="h-10 w-full rounded-md border bg-background px-3"
                value={sourceFileId}
                onChange={(event) => {
                  const file = candidates.find((candidate) => candidate.sourceFileId === event.target.value);
                  setSourceFileId(event.target.value);
                  setWorksheet(file?.worksheets[0]?.name ?? '');
                  setNameColumn('');
                  setNumberColumn('');
                }}
                data-testid="select-vendor-list-source"
              >
                {candidates.map((file) => <option key={file.sourceFileId} value={file.sourceFileId}>{file.sourceFileName}</option>)}
              </select>
            </label>
            <label className="text-sm">
              <span className="mb-1 block font-medium">Worksheet</span>
              <select
                className="h-10 w-full rounded-md border bg-background px-3"
                value={selectedSheet?.name ?? ''}
                onChange={(event) => {
                  setWorksheet(event.target.value);
                  setNameColumn('');
                  setNumberColumn('');
                }}
                disabled={!selectedFile || selectedFile.worksheets.length <= 1}
                data-testid="select-vendor-list-worksheet"
              >
                {selectedFile?.worksheets.map((sheet) => <option key={sheet.name} value={sheet.name}>{sheet.name}</option>)}
              </select>
            </label>
            {(['name', 'number'] as const).map((kind) => {
              const value = kind === 'name' ? nameColumn : numberColumn;
              const setter = kind === 'name' ? setNameColumn : setNumberColumn;
              return (
                <label className="text-sm" key={kind}>
                  <span className="mb-1 block font-medium">Vendor {kind} column</span>
                  <select
                    className="h-10 w-full rounded-md border bg-background px-3"
                    value={value}
                    onChange={(event) => setter(event.target.value === '' ? '' : Number(event.target.value))}
                    data-testid={`select-vendor-${kind}-column`}
                  >
                    <option value="">Select column</option>
                    {selectedSheet?.headers.map((header) => (
                      <option key={header.index} value={header.index}>{header.name || `Column ${header.index + 1}`}</option>
                    ))}
                  </select>
                </label>
              );
            })}
          </div>
        </section>
      )}

      {isOpen && (
        <section className="flex flex-col justify-between gap-4 rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-5 sm:flex-row sm:items-center">
          <div>
            <p className="font-semibold">Operator decision</p>
            <p className="mt-1 text-xs text-[#666666]">
              {needsSelection
                ? 'Confirm the preserved source, worksheet, and two distinct columns.'
                : proposal.invalidRows > 0
                ? 'Correct the source data and prepare a new immutable Source File before approval.'
                : proposal.validRows === 0
                  ? 'At least one valid vendor row is required before approval.'
                : 'Approval creates all Vendor Lists in one transaction.'}
            </p>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => setDecision('reject')} data-testid="button-reject-vendor-list">Reject Vendor List</Button>
            <Button disabled={!canApprove} onClick={() => setDecision('approve')} data-testid="button-approve-vendor-list">Approve Vendor List</Button>
          </div>
        </section>
      )}

      <AlertDialog open={decision !== null} onOpenChange={(open) => !open && setDecision(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{decision === 'approve' ? 'Approve this Vendor List?' : 'Reject this Vendor List?'}</AlertDialogTitle>
            <AlertDialogDescription>
              {decision === 'approve'
                ? needsSelection
                  ? 'This will validate the selected worksheet and import the complete valid list.'
                  : `This will create ${proposal.validRows} authoritative Returned Business ${proposal.validRows === 1 ? 'Record' : 'Records'}.`
                : 'No Vendor Lists will be created.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <Textarea value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Optional decision notes" maxLength={2000} />
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={(event) => { event.preventDefault(); void decide(); }} disabled={approve.isPending || reject.isPending} data-testid="button-confirm-vendor-list-decision">
              {approve.isPending || reject.isPending ? 'Saving…' : 'Confirm decision'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}