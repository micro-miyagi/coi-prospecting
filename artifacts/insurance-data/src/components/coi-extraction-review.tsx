import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  getGetReviewItemQueryKey, getListCoiRecordsQueryKey, getListReviewItemsQueryKey,
  useApproveCoiExtractionReview, useRejectCoiExtractionReview, useRecheckCoiExtractionMatching,
} from '@workspace/api-client-react';
import type { ReviewItem, CoiExtraction, CoiPolicy, CoiLimit, CoiEvidence } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Input } from '@/components/ui/input';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { serverErrorMessage } from '@/lib/server-error-message';
import { CoiDocumentReading, needsWholeDocumentReview, type CoiDocumentReadingData } from './coi-document-reading';

type Proposal = CoiDocumentReadingData & {
  sourceFileId: string;
  deliveryId: string;
  sourceSha256: string;
  sourceStorageGeneration: string;
  candidates: Array<{ returnedBusinessRecordId: string; businessName: string; companyId: string; legalName: string | null; dbaName: string | null }>;
  extraction: CoiExtraction;
  resolvedExtraction?: CoiExtraction;
  remainingMatchingIssues?: string[];
  carrierAssociations?: Array<{
    policyIndex: number;
    kind: 'inferred-single-insurer';
    originalInsurerLetter: null;
    roster: { letter: string; carrier: string; naic: string | null; evidence: CoiEvidence };
  }>;
  approvedExtraction?: CoiExtraction;
  checkboxAudit?: Array<{ policyIndex: number; selection: string; state: string }>;
  verificationCheckboxAudit?: Array<{ policyIndex: number; selection: string; state: string }>;
};

const blankEvidence = (): CoiEvidence => ({ page: 1, text: '' });
const blankPolicy = (): CoiPolicy => ({
  coverage: null,
  carrier: null,
  carrierIdentifier: null,
  policyNumber: null,
  effectiveDate: null,
  expirationDate: null,
  formBasis: null,
  limits: [],
  evidence: [],
});

function proposalFrom(item: ReviewItem): Proposal | null {
  const value = item.proposedData as Partial<Proposal> | null;
  return value?.extraction && Array.isArray(value.candidates) && typeof value.sourceFileId === 'string' && typeof value.deliveryId === 'string'
    ? value as Proposal
    : null;
}

function hasIndependentAuditConflict(proposal: Proposal) {
  const primary = proposal.checkboxAudit ?? [];
  const verifier = proposal.verificationCheckboxAudit ?? [];
  const negative = new Set(["unmarked", "not-present"]);
  return primary.some((item) => verifier.some((other) =>
    item.policyIndex === other.policyIndex &&
    item.selection === other.selection &&
    item.state !== other.state &&
    !(negative.has(item.state) && negative.has(other.state))
  ));
}

export function CoiExtractionReview({ item }: { item: ReviewItem }) {
  const proposal = proposalFrom(item);
  const queryClient = useQueryClient();
  const approve = useApproveCoiExtractionReview();
  const reject = useRejectCoiExtractionReview();
  const recheckMatching = useRecheckCoiExtractionMatching();
  const [candidateId, setCandidateId] = useState('');
  const [decision, setDecision] = useState<'approve' | 'reject' | null>(null);
  const [notes, setNotes] = useState('');

  const [draft, setDraft] = useState<CoiExtraction | null>(
    proposal?.approvedExtraction ?? proposal?.resolvedExtraction ?? proposal?.extraction ?? null,
  );
  const [resolvedUncertainties, setResolvedUncertainties] = useState<Set<string>>(new Set());

  if (!proposal || !draft) return <p className="mt-7 text-sm text-destructive">This COI extraction proposal is malformed and cannot be reviewed.</p>;

  const originalUncertainties = (proposal.resolvedExtraction ?? proposal.extraction).uncertainFields;
  const allUncertaintiesResolved = originalUncertainties.every(f => resolvedUncertainties.has(f));
  const activeAuditConflict = hasIndependentAuditConflict(proposal);
  const sourceBoundRows = draft.policies.some(policy => Boolean(policy.sourceRowToken));
  const draftIssues = [
    !draft.insuredLegalName ? 'Insured legal name is required.' : null,
    draft.policies.length === 0 ? 'At least one policy is required.' : null,
    ...draft.policies.flatMap((policy, policyIndex) => {
      const label = policy.coverage || `Policy ${policyIndex + 1}`;
      return [
        !policy.coverage ? `${label}: coverage is required.` : null,
        !policy.carrier ? `${label}: carrier is required.` : null,
        !policy.policyNumber ? `${label}: policy number is required.` : null,
        !policy.effectiveDate ? `${label}: effective date is required.` : null,
        !policy.expirationDate ? `${label}: expiration date is required.` : null,
        policy.limits.length === 0 ? `${label}: at least one limit is required.` : null,
        ...policy.limits.map((limit, limitIndex) => (
          !limit.type ||
          (limit.amount === null && !limit.statedValue) ||
          (limit.amount !== null && !limit.currency) ||
          !limit.evidence.text
            ? `${label}, limit ${limitIndex + 1}: type, value, and evidence are required.`
            : null
        )),
        ...policy.evidence.map((evidence, evidenceIndex) => (
          !evidence.text ? `${label}, evidence ${evidenceIndex + 1}: text is required.` : null
        )),
      ];
    }),
    ...draft.evidence.map((evidence, evidenceIndex) => (
      !evidence.text ? `General evidence ${evidenceIndex + 1}: text is required.` : null
    )),
  ].filter((issue): issue is string => issue !== null);
  const canApprove = Boolean(
    !needsWholeDocumentReview(proposal) &&
    candidateId &&
    allUncertaintiesResolved &&
    !activeAuditConflict &&
    draftIssues.length === 0,
  );

  const toggleUncertainty = (field: string, checked: boolean) => {
    setResolvedUncertainties(prev => {
      const next = new Set(prev);
      if (checked) next.add(field);
      else next.delete(field);
      return next;
    });
  };

  const updatePolicy = <K extends keyof CoiPolicy>(
    index: number,
    field: K,
    value: CoiPolicy[K],
  ) => {
    setDraft(prev => {
      if (!prev) return prev;
      const newPolicies = [...prev.policies];
      newPolicies[index] = { ...newPolicies[index], [field]: value };
      return { ...prev, policies: newPolicies };
    });
  };

  const updateLimit = <K extends keyof CoiLimit>(
    policyIndex: number,
    limitIndex: number,
    field: K,
    value: CoiLimit[K],
  ) => {
    setDraft(prev => {
      if (!prev) return prev;
      const newPolicies = [...prev.policies];
      const newLimits = [...newPolicies[policyIndex].limits];
      newLimits[limitIndex] = { ...newLimits[limitIndex], [field]: value };
      newPolicies[policyIndex] = { ...newPolicies[policyIndex], limits: newLimits };
      return { ...prev, policies: newPolicies };
    });
  };

  const addLimit = (policyIndex: number) => {
    setDraft(prev => {
      if (!prev) return prev;
      const newPolicies = [...prev.policies];
      newPolicies[policyIndex] = {
        ...newPolicies[policyIndex],
        limits: [
          ...newPolicies[policyIndex].limits,
          { type: '', amount: null, statedValue: '', currency: null, evidence: blankEvidence() }
        ]
      };
      return { ...prev, policies: newPolicies };
    });
  };

  const addPolicy = () => {
    setDraft((previous) => previous
      ? { ...previous, policies: [...previous.policies, blankPolicy()] }
      : previous);
  };

  const removePolicy = (policyIndex: number) => {
    setDraft((previous) => previous
      ? {
          ...previous,
          policies: previous.policies.filter((_, index) => index !== policyIndex),
        }
      : previous);
  };

  const removeLimit = (policyIndex: number, limitIndex: number) => {
    setDraft(prev => {
      if (!prev) return prev;
      const newPolicies = [...prev.policies];
      const newLimits = newPolicies[policyIndex].limits.filter((_, i) => i !== limitIndex);
      newPolicies[policyIndex] = { ...newPolicies[policyIndex], limits: newLimits };
      return { ...prev, policies: newPolicies };
    });
  };

  const updateExtractionEvidence = <K extends keyof CoiEvidence>(
    idx: number,
    field: K,
    value: CoiEvidence[K],
  ) => {
    setDraft(prev => {
      if (!prev) return prev;
      const newEvidence = [...prev.evidence];
      newEvidence[idx] = { ...newEvidence[idx], [field]: value };
      return { ...prev, evidence: newEvidence };
    });
  };

  const updatePolicyEvidence = <K extends keyof CoiEvidence>(
    policyIndex: number,
    evidenceIndex: number,
    field: K,
    value: CoiEvidence[K],
  ) => {
    setDraft((previous) => {
      if (!previous) return previous;
      const policies = [...previous.policies];
      const evidence = [...policies[policyIndex].evidence];
      evidence[evidenceIndex] = { ...evidence[evidenceIndex], [field]: value };
      policies[policyIndex] = { ...policies[policyIndex], evidence };
      return { ...previous, policies };
    });
  };

  const save = async () => {
    if (!decision) return;
    if (decision === 'approve' && needsWholeDocumentReview(proposal)) return;
    try {
      const updated = decision === 'approve'
        ? await approve.mutateAsync({
            id: item.id,
            data: {
              returnedBusinessRecordId: candidateId,
              confirmed: true,
              correctedExtraction: { ...draft, uncertainFields: [] },
              resolvedUncertainties: Array.from(resolvedUncertainties),
              notes: notes.trim() || null
            }
          })
        : await reject.mutateAsync({
            id: item.id,
            data: {
              confirmed: true,
              notes: notes.trim() || null
            }
          });
      queryClient.setQueryData(getGetReviewItemQueryKey(item.id), updated);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: getGetReviewItemQueryKey(item.id) }),
        queryClient.invalidateQueries({ queryKey: getListReviewItemsQueryKey() }),
        queryClient.invalidateQueries({ queryKey: getListCoiRecordsQueryKey() }),
      ]);
      setDecision(null); setNotes('');
    } catch {
      await queryClient.invalidateQueries({ queryKey: getGetReviewItemQueryKey(item.id) });
    }
  };

  const recheck = async () => {
    try {
      const updated = await recheckMatching.mutateAsync({
        id: item.id,
        data: { confirmed: true },
      });
      queryClient.setQueryData(getGetReviewItemQueryKey(item.id), updated);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: getGetReviewItemQueryKey(item.id) }),
        queryClient.invalidateQueries({ queryKey: getListReviewItemsQueryKey() }),
        queryClient.invalidateQueries({ queryKey: getListCoiRecordsQueryKey() }),
      ]);
    } catch {
      await queryClient.invalidateQueries({ queryKey: getGetReviewItemQueryKey(item.id) });
    }
  };

  const error = serverErrorMessage(approve.error) ??
    serverErrorMessage(reject.error) ??
    serverErrorMessage(recheckMatching.error);
  const pdfUrl = `/api/deliveries/${proposal.deliveryId}/source-files/${proposal.sourceFileId}/download?inline=true`;

  return (
    <div className="mt-7 grid xl:grid-cols-2 gap-6" data-testid="coi-extraction-review">
      {/* Left: Document Viewer */}
      <div className="flex flex-col gap-2 h-[80vh] xl:h-[calc(100vh-8rem)] xl:sticky xl:top-8">
        <div className="flex justify-between items-center bg-card p-3 border rounded-md">
          <span className="font-semibold text-sm">Source Document</span>
          <a href={pdfUrl} target="_blank" rel="noreferrer" className="text-sm text-blue-600 hover:underline">
            Open in new tab
          </a>
        </div>
        <iframe
          src={pdfUrl}
          className="w-full h-full border rounded-md flex-1 bg-muted/20"
          title="Source Document"
        />
      </div>

      {/* Right: Review Form */}
      <div className="flex flex-col gap-6">
        <CoiDocumentReading data={proposal} />
        {!needsWholeDocumentReview(proposal) && <>
        {item.status === 'Open' && (
          <section className="rounded-md border bg-card p-4">
            <h2 className="font-semibold text-sm">Saved matching</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Recheck only the saved extraction against the eligible Stage 1 Businesses. It does not read the PDF or request AI.
            </p>
            {proposal.remainingMatchingIssues?.map(issue => (
              <p key={issue} className="mt-2 text-xs text-muted-foreground">{issue}</p>
            ))}
            {proposal.carrierAssociations?.map(association => (
              <p key={association.policyIndex} className="mt-2 text-xs text-muted-foreground">
                Policy {association.policyIndex + 1}: blank insurer letter; inferred from sole roster entry
                {' '}({association.roster.letter}: {association.roster.carrier}).
              </p>
            ))}
            <Button
              className="mt-3"
              size="sm"
              variant="outline"
              onClick={() => void recheck()}
              disabled={recheckMatching.isPending}
              data-testid="recheck-coi-matching"
            >
              {recheckMatching.isPending ? 'Rechecking matching…' : 'Recheck matching'}
            </Button>
          </section>
        )}
        {item.status === 'Open' && (
          <section className="rounded-md border bg-card p-5">
            <h2 className="font-semibold mb-3">Select Vendor (Returned Business)</h2>
            <div className="grid gap-2">
              {proposal.candidates.map((candidate) => (
                <label className="flex cursor-pointer gap-3 rounded border p-3 items-center hover:bg-muted/50 transition-colors" key={candidate.returnedBusinessRecordId}>
                  <input
                    type="radio"
                    name="coi-candidate"
                    className="h-4 w-4 text-primary focus:ring-primary border-gray-300"
                    checked={candidateId === candidate.returnedBusinessRecordId}
                    onChange={() => setCandidateId(candidate.returnedBusinessRecordId)}
                    data-testid={`coi-candidate-${candidate.returnedBusinessRecordId}`}
                  />
                  <span className="text-sm">
                    <span className="font-medium">{candidate.businessName}</span>
                    <br />
                    <span className="text-xs text-muted-foreground">
                      {candidate.legalName || 'No legal name'}{candidate.dbaName ? ` · ${candidate.dbaName}` : ''}
                    </span>
                  </span>
                </label>
              ))}
              {proposal.candidates.length === 0 && <p className="text-sm text-muted-foreground italic">No candidates found.</p>}
            </div>
          </section>
        )}

        <section className="rounded-md border bg-card p-5">
          <h2 className="font-semibold mb-3">Extracted Data</h2>

          {originalUncertainties.length > 0 && (
            <div className="mb-6 p-4 border border-destructive/30 bg-destructive/5 rounded-md">
              <h3 className="text-sm font-semibold text-destructive mb-2">Uncertain Fields Need Review</h3>
              <p className="text-xs text-destructive/80 mb-4">
                The extraction system was uncertain about the following fields. Please review them against the document, make any necessary corrections, and check them off. Truly unresolved issues should be rejected, not checked.
              </p>
              <div className="space-y-2">
                {originalUncertainties.map(field => (
                  <label key={field} className="flex items-start gap-2 text-sm cursor-pointer">
                  <input
                      type="checkbox"
                      className="mt-0.5 h-4 w-4 rounded border-destructive/50 text-destructive focus:ring-destructive"
                      checked={resolvedUncertainties.has(field)}
                      onChange={(e) => toggleUncertainty(field, e.target.checked)}
                    />
                    <span className="leading-tight text-destructive">{field}</span>
                  </label>
                ))}
              </div>
            </div>
          )}
          {activeAuditConflict && (
            <div className="mb-6 rounded-md border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
              Independent source audits disagree on a policy selection. It remains blocked even if every warning is acknowledged; reject this review until the source can be read consistently.
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2 text-sm">
            <div className="space-y-1">
              <label className="text-xs uppercase text-muted-foreground font-medium">Insured Legal Name</label>
              <Input
                value={draft.insuredLegalName || ''}
                onChange={e => setDraft({...draft, insuredLegalName: e.target.value || null})}
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs uppercase text-muted-foreground font-medium">Insured DBAs (comma separated)</label>
              <Input
                value={draft.insuredDbas.join(', ')}
                onChange={e => setDraft({...draft, insuredDbas: e.target.value.split(',').map(s => s.trim()).filter(Boolean)})}
              />
            </div>
            <div className="space-y-1 sm:col-span-2">
              <label className="text-xs uppercase text-muted-foreground font-medium">Insured Address</label>
              <Textarea
                value={draft.insuredAddress || ''}
                onChange={e => setDraft({...draft, insuredAddress: e.target.value || null})}
                rows={2}
                className="resize-none"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs uppercase text-muted-foreground font-medium">Certificate Holder</label>
              <Input
                value={draft.certificateHolder || ''}
                onChange={e => setDraft({...draft, certificateHolder: e.target.value || null})}
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs uppercase text-muted-foreground font-medium">Issue Date</label>
              <Input
                type="date"
                value={draft.issueDate || ''}
                onChange={e => setDraft({...draft, issueDate: e.target.value || null})}
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs uppercase text-muted-foreground font-medium">Agency Name</label>
              <Input
                value={draft.agencyName || ''}
                onChange={e => setDraft({...draft, agencyName: e.target.value || null})}
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs uppercase text-muted-foreground font-medium">Agency Address</label>
              <Input
                value={draft.agencyAddress || ''}
                onChange={e => setDraft({...draft, agencyAddress: e.target.value || null})}
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs uppercase text-muted-foreground font-medium">Producer Name</label>
              <Input
                value={draft.producerName || ''}
                onChange={e => setDraft({...draft, producerName: e.target.value || null})}
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs uppercase text-muted-foreground font-medium">Insurers (comma separated)</label>
              <Input
                value={draft.insurers.join(', ')}
                onChange={e => setDraft({...draft, insurers: e.target.value.split(',').map(s => s.trim()).filter(Boolean)})}
              />
            </div>
          </div>

          <div className="mt-6 pt-4 border-t space-y-3">
            <h3 className="text-xs font-semibold uppercase text-muted-foreground">General Evidence</h3>
            {draft.evidence.length > 0 ? draft.evidence.map((ev, i) => (
              <div key={i} className="flex gap-2">
                <Input type="number" className="w-20" placeholder="Pg" value={ev.page} onChange={e => updateExtractionEvidence(i, 'page', parseInt(e.target.value) || 1)} title="Page number" />
                <Input className="flex-1" placeholder="Evidence text" value={ev.text} onChange={e => updateExtractionEvidence(i, 'text', e.target.value)} title="Evidence text" />
                <Button type="button" variant="ghost" size="icon" className="text-destructive" onClick={() => setDraft({ ...draft, evidence: draft.evidence.filter((_, index) => index !== i) })} title="Remove evidence">×</Button>
              </div>
            )) : <p className="text-xs text-muted-foreground italic">No general evidence recorded.</p>}
            <Button type="button" variant="outline" size="sm" onClick={() => setDraft({ ...draft, evidence: [...draft.evidence, blankEvidence()] })}>Add evidence</Button>
          </div>
        </section>

        <section className="rounded-md border bg-card p-5">
          <div className="mb-4 flex items-center justify-between gap-3">
            <h2 className="font-semibold">Policies</h2>
            {!sourceBoundRows && <Button type="button" variant="outline" size="sm" onClick={addPolicy}>Add policy</Button>}
          </div>
          {sourceBoundRows && (
            <p className="mb-4 text-xs text-muted-foreground">
              Policy rows are bound to the original document. You may correct values, including a policy number, but cannot add, remove, reorder, or transfer rows.
            </p>
          )}
          <div className="space-y-6">
            {draft.policies.map((policy, pIdx) => (
              <div key={pIdx} className="border rounded-md p-4 bg-muted/20 space-y-4">
                {!sourceBoundRows && <div className="flex justify-end">
                  <Button type="button" variant="ghost" size="sm" className="text-destructive" onClick={() => removePolicy(pIdx)}>Remove policy</Button>
                </div>}
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 text-sm">
                  <div className="space-y-1">
                    <label className="text-xs uppercase text-muted-foreground font-medium">Coverage</label>
                    <Input value={policy.coverage || ''} onChange={e => updatePolicy(pIdx, 'coverage', e.target.value || null)} />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs uppercase text-muted-foreground font-medium">Carrier</label>
                    <Input value={policy.carrier || ''} onChange={e => updatePolicy(pIdx, 'carrier', e.target.value || null)} />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs uppercase text-muted-foreground font-medium">NAIC (Carrier ID)</label>
                    <Input value={policy.carrierIdentifier || ''} onChange={e => updatePolicy(pIdx, 'carrierIdentifier', e.target.value || null)} />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs uppercase text-muted-foreground font-medium">Policy Number</label>
                    <Input value={policy.policyNumber || ''} onChange={e => updatePolicy(pIdx, 'policyNumber', e.target.value || null)} />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs uppercase text-muted-foreground font-medium">Effective Date</label>
                    <Input type="date" value={policy.effectiveDate || ''} onChange={e => updatePolicy(pIdx, 'effectiveDate', e.target.value || null)} />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs uppercase text-muted-foreground font-medium">Expiration Date</label>
                    <Input type="date" value={policy.expirationDate || ''} onChange={e => updatePolicy(pIdx, 'expirationDate', e.target.value || null)} />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs uppercase text-muted-foreground font-medium">Form Basis</label>
                    <Input value={policy.formBasis || ''} onChange={e => updatePolicy(pIdx, 'formBasis', e.target.value || null)} />
                  </div>
                </div>

                <div className="mt-4 pt-3 border-t border-border/50">
                  <div className="flex justify-between items-center mb-3">
                    <h4 className="text-xs font-semibold uppercase text-muted-foreground">Limits</h4>
                    {!sourceBoundRows && <Button type="button" variant="outline" size="sm" className="h-7 text-xs" onClick={() => addLimit(pIdx)}>Add Limit</Button>}
                  </div>
                  {policy.limits.length > 0 ? (
                    <div className="space-y-2">
                      {policy.limits.map((limit, lIdx) => (
                        <div key={lIdx} className="flex gap-2 items-center flex-wrap sm:flex-nowrap">
                          <Input placeholder="Type" className="flex-1 min-w-[120px]" value={limit.type} onChange={e => updateLimit(pIdx, lIdx, 'type', e.target.value)} title="Limit Type" />
                           <Input placeholder="Amount" type="number" className="w-28" value={limit.amount ?? ''} onChange={e => {
                             const amount = e.target.value ? Number(e.target.value) : null;
                             updateLimit(pIdx, lIdx, 'amount', amount);
                             updateLimit(pIdx, lIdx, 'statedValue', amount === null ? limit.statedValue : null);
                             updateLimit(pIdx, lIdx, 'currency', amount === null ? null : limit.currency || 'USD');
                           }} title="Amount" />
                           <Input placeholder="Stated value" className="w-32" value={limit.statedValue || ''} onChange={e => {
                             const statedValue = e.target.value || null;
                             updateLimit(pIdx, lIdx, 'statedValue', statedValue);
                             if (statedValue) {
                               updateLimit(pIdx, lIdx, 'amount', null);
                               updateLimit(pIdx, lIdx, 'currency', null);
                             }
                           }} title="Stated Value" />
                           <Input placeholder="Currency" className="w-20" value={limit.currency || ''} onChange={e => updateLimit(pIdx, lIdx, 'currency', e.target.value || null)} title="Currency" />
                           <Button type="button" variant="ghost" size="icon" className="h-9 w-9 text-destructive shrink-0" onClick={() => removeLimit(pIdx, lIdx)} title="Remove limit">×</Button>
                            <Input type="number" readOnly={sourceBoundRows} className="w-20" placeholder="Page" value={limit.evidence.page} onChange={e => updateLimit(pIdx, lIdx, 'evidence', { ...limit.evidence, page: parseInt(e.target.value) || 1 })} title="Limit evidence page" />
                            <Input readOnly={sourceBoundRows} className="min-w-[220px] flex-[2]" placeholder="Exact limit evidence" value={limit.evidence.text} onChange={e => updateLimit(pIdx, lIdx, 'evidence', { ...limit.evidence, text: e.target.value })} title="Exact limit evidence" />
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-muted-foreground italic">No limits recorded.</p>
                  )}
                </div>
                <div className="mt-4 border-t border-border/50 pt-3">
                  <div className="mb-3 flex items-center justify-between">
                    <h4 className="text-xs font-semibold uppercase text-muted-foreground">Policy evidence</h4>
                    {!sourceBoundRows && <Button type="button" variant="outline" size="sm" className="h-7 text-xs" onClick={() => updatePolicy(pIdx, 'evidence', [...policy.evidence, blankEvidence()])}>Add evidence</Button>}
                  </div>
                  <div className="space-y-2">
                    {policy.evidence.map((evidence, evidenceIndex) => (
                      <div className="flex gap-2" key={evidenceIndex}>
                        <Input type="number" readOnly={sourceBoundRows} className="w-20" value={evidence.page} onChange={(event) => updatePolicyEvidence(pIdx, evidenceIndex, 'page', parseInt(event.target.value) || 1)} title="Policy evidence page" />
                        <Input readOnly={sourceBoundRows} className="flex-1" value={evidence.text} onChange={(event) => updatePolicyEvidence(pIdx, evidenceIndex, 'text', event.target.value)} placeholder="Exact policy evidence" />
                        {!sourceBoundRows && <Button type="button" variant="ghost" size="icon" className="text-destructive" onClick={() => updatePolicy(pIdx, 'evidence', policy.evidence.filter((_, index) => index !== evidenceIndex))} title="Remove evidence">×</Button>}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            ))}
            {draft.policies.length === 0 && <p className="text-sm text-muted-foreground">No policies extracted.</p>}
          </div>
        </section>

        </>}
        {item.status === 'Open' && (
          <section className="rounded-md border bg-card p-5">
            <h2 className="font-semibold mb-4">Final Action</h2>
            {error && (
              <div className="mb-4 p-3 bg-destructive/10 text-destructive text-sm rounded-md border border-destructive/20">
                {error}
              </div>
            )}
            {!needsWholeDocumentReview(proposal) && draftIssues.length > 0 && (
              <div className="mb-4 rounded-md border border-destructive/20 bg-destructive/5 p-3 text-sm text-destructive">
                <p className="font-medium">Complete these fields before approval:</p>
                <ul className="mt-2 list-disc space-y-1 pl-5">
                  {draftIssues.slice(0, 8).map((issue) => <li key={issue}>{issue}</li>)}
                </ul>
              </div>
            )}
            <div className="flex gap-3">
              <Button variant="outline" className="flex-1" onClick={() => setDecision('reject')} data-testid="button-reject-coi-extraction">
                Reject
              </Button>
              <Button
                className="flex-1"
                disabled={!canApprove}
                onClick={() => setDecision('approve')}
                data-testid="button-approve-coi-extraction"
                title={!canApprove ? "Resolve all active source issues, including audit disagreements, and select a candidate before approving." : undefined}
              >
                Approve Corrected
              </Button>
            </div>
            {!canApprove && !needsWholeDocumentReview(proposal) && (
              <p className="mt-3 text-xs text-center text-muted-foreground">
                Please select a vendor and check all uncertain fields above to enable approval.
              </p>
            )}
          </section>
        )}
      </div>

      <AlertDialog open={decision !== null} onOpenChange={(open) => !open && setDecision(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{decision === 'approve' ? 'Approve this COI extraction?' : 'Reject this COI extraction?'}</AlertDialogTitle>
            <AlertDialogDescription>
              {decision === 'approve'
                ? 'This creates the COI and related profile evidence for the selected returned business using your corrected data.'
                : 'This rejects the extraction without creating COI or profile records.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <Textarea value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={2000} placeholder="Optional decision notes" className="min-h-[100px]" />
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(event) => { event.preventDefault(); void save(); }}
              disabled={approve.isPending || reject.isPending}
              data-testid="button-confirm-coi-extraction-decision"
            >
              {approve.isPending || reject.isPending ? 'Saving…' : 'Confirm decision'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
