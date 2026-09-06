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

  if (!proposal) {
    return <p className="mt-7 text-sm text-destructive">This Vendor List proposal is malformed and cannot be reviewed.</p>;
  }

  const isOpen = item.status === 'Open';
  const canApprove =
    isOpen && proposal.invalidRows === 0 && proposal.validRows > 0;
  const decide = async () => {
    if (!decision) return;
    const mutation = decision === 'approve' ? approve : reject;
    try {
      const updated = await mutation.mutateAsync({
        id: item.id,
        data: { confirmed: true, notes: notes.trim() || null },
      });
      queryClient.setQueryData(getGetReviewItemQueryKey(item.id), updated);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: getListReviewItemsQueryKey() }),
        queryClient.invalidateQueries({ queryKey: getListReturnedBusinessRecordsQueryKey() }),
      ]);
      toast({
        title: decision === 'approve' ? 'Vendor List approved' : 'Vendor List rejected',
        description: decision === 'approve'
          ? `${proposal.validRows} Returned Business ${proposal.validRows === 1 ? 'Record was' : 'Records were'} created.`
          : 'No Returned Business Records were created.',
      });
      setDecision(null);
      setNotes('');
    } catch (error) {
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

      {isOpen && (
        <section className="flex flex-col justify-between gap-4 rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-5 sm:flex-row sm:items-center">
          <div>
            <p className="font-semibold">Operator decision</p>
            <p className="mt-1 text-xs text-[#666666]">
              {proposal.invalidRows > 0
                ? 'Correct the source data and prepare a new immutable Source File before approval.'
                : proposal.validRows === 0
                  ? 'At least one valid vendor row is required before approval.'
                : 'Approval creates all Returned Business Records in one transaction.'}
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
                ? `This will create ${proposal.validRows} authoritative Returned Business ${proposal.validRows === 1 ? 'Record' : 'Records'}.`
                : 'No Returned Business Records will be created.'}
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