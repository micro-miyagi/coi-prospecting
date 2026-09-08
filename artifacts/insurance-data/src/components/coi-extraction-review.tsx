import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  getGetReviewItemQueryKey, getListCoiRecordsQueryKey, getListReviewItemsQueryKey,
  useApproveCoiExtractionReview, useRejectCoiExtractionReview,
} from '@workspace/api-client-react';
import type { ReviewItem } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { serverErrorMessage } from '@/lib/server-error-message';

type Proposal = {
  sourceFileId: string; candidates: Array<{ returnedBusinessRecordId: string; businessName: string; companyId: string; legalName: string | null; dbaName: string | null }>;
  extraction: { insuredLegalName: string | null; insuredDbas: string[]; insuredAddress: string | null; certificateHolder: string | null; issueDate: string | null; uncertainFields: string[]; evidence: Array<{ page: number; text: string }>; policies: Array<{ coverage: string | null; carrier: string | null; policyNumber: string | null; effectiveDate: string | null; expirationDate: string | null; limits: Array<{ type: string; amount: number | null; statedValue: string | null; currency: string | null }> }> };
};
function proposalFrom(item: ReviewItem): Proposal | null {
  const value = item.proposedData as Partial<Proposal> | null;
  return value?.extraction && Array.isArray(value.candidates) && typeof value.sourceFileId === 'string' ? value as Proposal : null;
}

export function CoiExtractionReview({ item }: { item: ReviewItem }) {
  const proposal = proposalFrom(item);
  const queryClient = useQueryClient();
  const approve = useApproveCoiExtractionReview();
  const reject = useRejectCoiExtractionReview();
  const [candidateId, setCandidateId] = useState('');
  const [decision, setDecision] = useState<'approve' | 'reject' | null>(null);
  const [notes, setNotes] = useState('');
  if (!proposal) return <p className="mt-7 text-sm text-destructive">This COI extraction proposal is malformed and cannot be reviewed.</p>;
  const extraction = proposal.extraction;
  const hasExtractionUncertainty = extraction.uncertainFields.length > 0;
  const save = async () => {
    if (!decision) return;
    try {
      const updated = decision === 'approve'
        ? await approve.mutateAsync({ id: item.id, data: { returnedBusinessRecordId: candidateId, confirmed: true, notes: notes.trim() || null } })
        : await reject.mutateAsync({ id: item.id, data: { confirmed: true, notes: notes.trim() || null } });
      queryClient.setQueryData(getGetReviewItemQueryKey(item.id), updated);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: getGetReviewItemQueryKey(item.id) }),
        queryClient.invalidateQueries({ queryKey: getListReviewItemsQueryKey() }),
        queryClient.invalidateQueries({ queryKey: getListCoiRecordsQueryKey() }),
      ]);
      setDecision(null); setNotes('');
    } catch { await queryClient.invalidateQueries({ queryKey: getGetReviewItemQueryKey(item.id) }); }
  };
  const error = serverErrorMessage(approve.error) ?? serverErrorMessage(reject.error);
  return <div className="mt-7 space-y-4" data-testid="coi-extraction-review">
    <section className="rounded-[6px] border border-[#DDDDDD] bg-white p-5">
      <h2 className="font-semibold">Certificate of insurance extraction</h2>
      <dl className="mt-4 grid gap-4 sm:grid-cols-2">
        <div><dt className="text-xs uppercase text-[#666666]">Insured</dt><dd className="mt-1">{extraction.insuredLegalName || 'Not recorded'}{extraction.insuredDbas.length ? ` · DBA: ${extraction.insuredDbas.join(', ')}` : ''}</dd></div>
        <div><dt className="text-xs uppercase text-[#666666]">Certificate holder</dt><dd className="mt-1">{extraction.certificateHolder || 'Not recorded'}</dd></div>
        <div><dt className="text-xs uppercase text-[#666666]">Insured address</dt><dd className="mt-1">{extraction.insuredAddress || 'Not recorded'}</dd></div>
        <div><dt className="text-xs uppercase text-[#666666]">Issue date</dt><dd className="mt-1">{extraction.issueDate || 'Not recorded'}</dd></div>
      </dl>
      {extraction.uncertainFields.length > 0 && <p className="mt-4 text-sm text-destructive">Uncertain fields: {extraction.uncertainFields.join(', ')}</p>}
      <div className="mt-5 overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-b text-left text-xs uppercase text-[#666666]"><th>Coverage</th><th>Carrier</th><th>Policy number</th><th>Effective</th><th>Expiration</th><th>Limits</th></tr></thead><tbody>{extraction.policies.map((policy, index) => <tr className="border-b" key={index}><td className="py-2">{policy.coverage || '—'}</td><td>{policy.carrier || '—'}</td><td>{policy.policyNumber || '—'}</td><td>{policy.effectiveDate || '—'}</td><td>{policy.expirationDate || '—'}</td><td>{policy.limits.map((limit) => `${limit.type}: ${limit.amount ?? limit.statedValue ?? '—'}${limit.currency ? ` ${limit.currency}` : ''}`).join('; ') || '—'}</td></tr>)}</tbody></table></div>
      {extraction.evidence.length > 0 && <p className="mt-4 text-xs text-[#666666]">Page evidence: {extraction.evidence.map((e) => `p. ${e.page}: ${e.text}`).join(' · ')}</p>}
    </section>
    {item.status === 'Open' && <section className="rounded-[6px] border border-[#DDDDDD] bg-white p-5"><h2 className="font-semibold">Select returned business for this request</h2><div className="mt-4 grid gap-2">{proposal.candidates.map((candidate) => <label className="flex cursor-pointer gap-3 rounded border p-3" key={candidate.returnedBusinessRecordId}><input type="radio" name="coi-candidate" checked={candidateId === candidate.returnedBusinessRecordId} onChange={() => setCandidateId(candidate.returnedBusinessRecordId)} data-testid={`coi-candidate-${candidate.returnedBusinessRecordId}`} /><span><b>{candidate.businessName}</b><br /><span className="text-xs text-[#666666]">{candidate.legalName || 'No legal name'}{candidate.dbaName ? ` · ${candidate.dbaName}` : ''}</span></span></label>)}</div>
      {hasExtractionUncertainty && <p className="mt-3 text-sm text-destructive">This extraction has unresolved field uncertainty and cannot be approved unchanged. Reject it instead.</p>}
      {error && <p className="mt-3 text-sm text-destructive">{error}</p>}<div className="mt-5 flex gap-2"><Button variant="outline" onClick={() => setDecision('reject')} data-testid="button-reject-coi-extraction">Reject</Button><Button disabled={!candidateId || hasExtractionUncertainty} onClick={() => setDecision('approve')} data-testid="button-approve-coi-extraction">Approve</Button></div></section>}
    <AlertDialog open={decision !== null} onOpenChange={(open) => !open && setDecision(null)}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>{decision === 'approve' ? 'Approve this COI extraction?' : 'Reject this COI extraction?'}</AlertDialogTitle><AlertDialogDescription>{decision === 'approve' ? 'This creates the COI and related profile evidence for the selected returned business.' : 'This rejects the extraction without creating COI or profile records.'}</AlertDialogDescription></AlertDialogHeader><Textarea value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={2000} placeholder="Optional decision notes" /><AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction onClick={(event) => { event.preventDefault(); void save(); }} disabled={approve.isPending || reject.isPending} data-testid="button-confirm-coi-extraction-decision">{approve.isPending || reject.isPending ? 'Saving…' : 'Confirm decision'}</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>
  </div>;
}