import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  FileText,
  Link2,
  Minus,
  PencilLine,
  Plus,
  Save,
  ShieldCheck,
  Trash2,
  Unlink
} from 'lucide-react';
import { Link } from 'wouter';
import {
  PolicyCoverage,
  type CommercialRiskProfile,
  type CommercialRiskProfilePolicyRecord,
  type CommercialRiskProfilePolicyRecordInput
} from '@workspace/api-client-react';
import {
  useCreateCommercialRiskProfilePolicyRecord,
  useUpdateCommercialRiskProfilePolicyRecord,
  useDeleteCommercialRiskProfilePolicyRecord,
  useLinkCommercialRiskProfilePolicyRecordCoiRecord,
  useUnlinkCommercialRiskProfilePolicyRecordCoiRecord,
  getGetCommercialRiskProfileQueryKey,
  getListCommercialRiskProfilesQueryKey
} from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

const formatAmount = (value: number) =>
  new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(value);

function DeductibleFields({ values, onChange }: { values: number[], onChange: (v: number[]) => void }) {
  return (
    <div className="space-y-2" data-testid="field-group-deductibles">
      <div className="flex items-center justify-between">
         <span className="text-[11px] font-semibold text-foreground">Deductible amounts</span>
         <Button type="button" variant="ghost" size="sm" className="h-6 gap-1 px-2 text-[11px] text-primary" onClick={() => onChange([...values, 0])} data-testid="button-add-deductible">
           <Plus size={13} /> Add
         </Button>
      </div>
      {values.length === 0 ? <p className="text-[11px] text-muted-foreground" data-testid="empty-policy-deductibles">No deductibles added.</p> : (
        <div className="space-y-2">
          {values.map((v, i) => (
            <div key={i} className="flex items-center gap-2">
               <Input type="number" min={0} step="0.01" value={v} onChange={(e) => {
                 const next = [...values];
                  next[i] = Math.max(0, Number(e.target.value));
                 onChange(next);
               }} className="h-8 bg-card text-xs" data-testid={`input-deductible-${i}`} placeholder="0" />
               <Button type="button" variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground hover:text-destructive" onClick={() => {
                 const next = [...values];
                 next.splice(i, 1);
                 onChange(next);
               }} data-testid={`button-remove-deductible-${i}`}>
                 <Minus size={15} />
               </Button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function PolicyRecordForm({
  profileId,
  policy,
  onCancel,
  onSaved
}: {
  profileId: string;
  policy?: CommercialRiskProfilePolicyRecord;
  onCancel: () => void;
  onSaved: (profile: CommercialRiskProfile) => void;
}) {
  const queryClient = useQueryClient();
  const createPolicy = useCreateCommercialRiskProfilePolicyRecord();
  const updatePolicy = useUpdateCommercialRiskProfilePolicyRecord();

  const isSaving = createPolicy.isPending || updatePolicy.isPending;
  const isError = createPolicy.isError || updatePolicy.isError;

  const [values, setValues] = useState<CommercialRiskProfilePolicyRecordInput>({
    coverage: policy?.coverage || PolicyCoverage.General_liability,
    carrier: policy?.carrier || '',
    carrierIdentifier: policy?.carrierIdentifier || '',
    policyNumber: policy?.policyNumber || '',
    effectiveDate: policy?.effectiveDate ? policy.effectiveDate.slice(0, 10) : '',
    expirationDate: policy?.expirationDate ? policy.expirationDate.slice(0, 10) : '',
    policyFormBasis: policy?.policyFormBasis || '',
    deductibleAmounts: policy?.deductibleAmounts ? [...policy.deductibleAmounts] : []
  });

  const update = <K extends keyof CommercialRiskProfilePolicyRecordInput>(key: K, value: CommercialRiskProfilePolicyRecordInput[K]) => {
    setValues(prev => ({ ...prev, [key]: value }));
  };

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const payload = {
      ...values,
      effectiveDate: values.effectiveDate || null,
      expirationDate: values.expirationDate || null,
      policyFormBasis: values.policyFormBasis?.trim() || null,
      carrier: values.carrier.trim(),
      carrierIdentifier: values.carrierIdentifier.trim(),
      policyNumber: values.policyNumber.trim(),
      deductibleAmounts: values.deductibleAmounts.filter(Number.isFinite),
    };

    const options = {
      onSuccess: (updated: CommercialRiskProfile) => {
        queryClient.setQueryData(getGetCommercialRiskProfileQueryKey(profileId), updated);
        queryClient.invalidateQueries({ queryKey: getListCommercialRiskProfilesQueryKey() });
        onSaved(updated);
      }
    };

    if (!payload.carrier || !payload.carrierIdentifier || !payload.policyNumber) return;
    if (policy) {
      updatePolicy.mutate({ id: profileId, policyRecordId: policy.id, data: payload }, options);
    } else {
      createPolicy.mutate({ id: profileId, data: payload }, options);
    }
  };

  return (
    <form onSubmit={onSubmit} className="space-y-4 rounded-md border border-accent/40 bg-accent/5 p-4 shadow-sm" data-testid={policy ? `form-edit-policy-${policy.id}` : 'form-create-policy'}>
      {isError && (
        <div className="text-xs text-destructive flex items-center gap-1.5 rounded bg-destructive/10 p-2 border border-destructive/20" data-testid="error-save-policy-record">
          <AlertCircle size={14} /> Could not save policy record.
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="space-y-1.5 sm:col-span-2">
          <span className="text-[11px] font-semibold text-foreground">Coverage <span className="text-destructive">*</span></span>
          <select value={values.coverage} onChange={e => update('coverage', e.target.value as PolicyCoverage)} className="h-8 w-full rounded-md border border-input bg-card px-2 text-xs text-foreground focus:ring-1 focus:ring-ring focus:outline-none" required data-testid="select-policy-coverage">
             {Object.values(PolicyCoverage).map(c => <option key={c} value={c}>{c}</option>)}
          </select>
        </label>
        <label className="space-y-1.5">
          <span className="text-[11px] font-semibold text-foreground">Carrier <span className="text-destructive">*</span></span>
          <Input value={values.carrier} onChange={e => update('carrier', e.target.value)} required className="h-8 text-xs bg-card" data-testid="input-policy-carrier" />
        </label>
        <label className="space-y-1.5">
          <span className="text-[11px] font-semibold text-foreground">Carrier Identifier <span className="text-destructive">*</span></span>
          <Input value={values.carrierIdentifier} onChange={e => update('carrierIdentifier', e.target.value)} required className="h-8 text-xs bg-card" data-testid="input-policy-carrier-id" />
        </label>
        <label className="space-y-1.5">
          <span className="text-[11px] font-semibold text-foreground">Policy Number <span className="text-destructive">*</span></span>
          <Input value={values.policyNumber} onChange={e => update('policyNumber', e.target.value)} required className="h-8 text-xs bg-card" data-testid="input-policy-number" />
        </label>
        <label className="space-y-1.5">
          <span className="text-[11px] font-semibold text-foreground">Form Basis</span>
          <Input value={values.policyFormBasis || ''} onChange={e => update('policyFormBasis', e.target.value)} className="h-8 text-xs bg-card" data-testid="input-policy-basis" />
        </label>
        <label className="space-y-1.5">
          <span className="text-[11px] font-semibold text-foreground">Effective Date</span>
          <Input type="date" value={values.effectiveDate || ''} onChange={e => update('effectiveDate', e.target.value)} className="h-8 text-xs bg-card" data-testid="input-policy-effective-date" />
        </label>
        <label className="space-y-1.5">
          <span className="text-[11px] font-semibold text-foreground">X-Date</span>
          <Input type="date" value={values.expirationDate || ''} onChange={e => update('expirationDate', e.target.value)} className="h-8 text-xs bg-card" data-testid="input-policy-x-date" />
        </label>
      </div>

      <div className="border-t border-border/70 pt-4">
         <DeductibleFields values={values.deductibleAmounts} onChange={v => update('deductibleAmounts', v)} />
      </div>

      <div className="flex items-center justify-end gap-2 border-t border-border/70 pt-4">
         <Button type="button" variant="ghost" size="sm" onClick={onCancel} disabled={isSaving} className="h-8 text-xs" data-testid="button-cancel-policy">Cancel</Button>
         <Button type="submit" size="sm" disabled={isSaving} className="h-8 gap-1.5 text-xs" data-testid="button-save-policy">
            <Save size={13} /> {isSaving ? 'Saving...' : 'Save policy'}
         </Button>
      </div>
    </form>
  );
}

function PolicyCard({ profile, policy }: { profile: CommercialRiskProfile, policy: CommercialRiskProfilePolicyRecord }) {
  const [editing, setEditing] = useState(false);
  const queryClient = useQueryClient();
  const deletePolicy = useDeleteCommercialRiskProfilePolicyRecord();
  const linkCoi = useLinkCommercialRiskProfilePolicyRecordCoiRecord();
  const unlinkCoi = useUnlinkCommercialRiskProfilePolicyRecordCoiRecord();

  const [selectedCoiId, setSelectedCoiId] = useState('');

  const patch = (updated: CommercialRiskProfile) => {
    queryClient.setQueryData(getGetCommercialRiskProfileQueryKey(profile.id), updated);
    queryClient.invalidateQueries({ queryKey: getListCommercialRiskProfilesQueryKey() });
  };

  const handleDelete = () => {
    if (!window.confirm(`Remove ${policy.id}? The profile, company, COIs, source files, and other evidence will remain unchanged.`)) return;
    deletePolicy.mutate({ id: profile.id, policyRecordId: policy.id }, { onSuccess: patch });
  };

  const handleLink = () => {
    if (!selectedCoiId) return;
    linkCoi.mutate({ id: profile.id, policyRecordId: policy.id, data: { coiRecordId: selectedCoiId } }, { 
      onSuccess: (updated) => {
        setSelectedCoiId('');
        patch(updated);
      }
    });
  };

  const handleUnlink = (coiId: string) => {
    if (!window.confirm("Disconnect this COI from the Policy Record? The COI and source file will remain unchanged.")) return;
    unlinkCoi.mutate({ id: profile.id, policyRecordId: policy.id, coiRecordId: coiId }, { onSuccess: patch });
  };

  const linkedIds = new Set(policy.coiRecords.map(c => c.id));
  const availableCois = profile.coiRecords.filter(c => !linkedIds.has(c.id));

  if (editing) {
    return <PolicyRecordForm profileId={profile.id} policy={policy} onCancel={() => setEditing(false)} onSaved={() => setEditing(false)} />
  }

  const isCurrent = policy.policyStatus === 'Current';
  const statusColor = isCurrent ? 'text-chart-3 border-chart-3/30 bg-chart-3/10' :
                      policy.policyStatus === 'Expired' ? 'text-muted-foreground border-border bg-muted/20' :
                      policy.policyStatus === 'Future' ? 'text-chart-2 border-chart-2/30 bg-chart-2/10' :
                      'text-chart-5 border-chart-5/30 bg-chart-5/10';

  return (
    <div className="rounded-md border border-border/75 bg-background p-4 shadow-xs" data-testid={`card-policy-${policy.id}`}>
      <div className="flex items-start justify-between gap-3">
         <div>
            <div className="flex items-center gap-2.5">
               <h4 className="font-semibold text-sm text-foreground" data-testid={`text-policy-coverage-${policy.id}`}>{policy.coverage}</h4>
               <span className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold tracking-wide ${statusColor}`} data-testid={`status-policy-${policy.id}`}>{policy.policyStatus}</span>
            </div>
            <p className="mt-1 font-mono text-[10px] text-muted-foreground" data-testid={`text-policy-id-${policy.id}`}>{policy.id}</p>
         </div>
         <div className="flex items-center gap-1">
            <Button variant="ghost" size="icon" className="h-7 w-7 text-muted-foreground hover:text-primary" onClick={() => setEditing(true)} data-testid={`button-edit-policy-${policy.id}`} aria-label="Edit policy">
               <PencilLine size={13} />
            </Button>
            <Button variant="ghost" size="icon" className="h-7 w-7 text-muted-foreground hover:text-destructive" onClick={handleDelete} disabled={deletePolicy.isPending} data-testid={`button-delete-policy-${policy.id}`} aria-label="Delete policy">
               <Trash2 size={13} />
            </Button>
         </div>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 text-[11px] sm:grid-cols-3">
         <div>
            <span className="font-semibold uppercase tracking-[0.05em] text-muted-foreground">Carrier</span>
             <p className="mt-0.5 text-sm font-medium text-foreground break-words leading-tight" data-testid={`text-policy-carrier-${policy.id}`}>{policy.carrier}</p>
            <p className="font-mono text-[9px] text-muted-foreground mt-0.5">{policy.carrierIdentifier}</p>
         </div>
         <div>
            <span className="font-semibold uppercase tracking-[0.05em] text-muted-foreground">Policy #</span>
             <p className="mt-0.5 font-mono text-xs font-medium text-foreground break-words" data-testid={`text-policy-number-${policy.id}`}>{policy.policyNumber}</p>
         </div>
         <div>
            <span className="font-semibold uppercase tracking-[0.05em] text-muted-foreground">Form Basis</span>
            <p className="mt-0.5 text-xs text-foreground break-words">{policy.policyFormBasis || '—'}</p>
         </div>
         <div>
            <span className="font-semibold uppercase tracking-[0.05em] text-muted-foreground">Effective</span>
            <p className="mt-0.5 text-xs text-foreground">{policy.effectiveDate ? policy.effectiveDate.slice(0, 10) : '—'}</p>
         </div>
         <div>
            <span className="font-semibold uppercase tracking-[0.05em] text-muted-foreground">X-Date</span>
            <p className="mt-0.5 text-xs text-foreground">{policy.expirationDate ? policy.expirationDate.slice(0, 10) : '—'}</p>
         </div>
         <div>
            <span className="font-semibold uppercase tracking-[0.05em] text-muted-foreground">Deductibles</span>
             <p className="mt-0.5 text-xs text-foreground" data-testid={`text-policy-deductibles-${policy.id}`}>{policy.deductibleAmounts.length > 0 ? policy.deductibleAmounts.map(formatAmount).join(', ') : 'None'}</p>
         </div>
      </div>

      <div className="mt-5 border-t border-border/70 pt-4">
         <div className="mb-3 flex items-center justify-between gap-4">
            <p className="text-[10px] font-semibold uppercase tracking-[0.05em] text-muted-foreground flex items-center gap-1.5">
               <ShieldCheck size={13} /> Connected COI Evidence
            </p>
         </div>
         
         {policy.coiRecords.length === 0 ? (
            <p className="text-[11px] italic text-muted-foreground mb-4" data-testid={`empty-coi-policy-${policy.id}`}>No certificates connected to this policy.</p>
         ) : (
            <ul className="mb-4 space-y-2" data-testid={`list-coi-policy-${policy.id}`}>
               {policy.coiRecords.map(coi => (
                  <li key={coi.id} className="flex items-center justify-between gap-3 rounded bg-card px-3 py-2 border border-border/50 text-xs">
                     <div className="min-w-0">
                        <Link href={`/coi-records/${coi.id}`} className="font-medium text-primary hover:underline truncate" data-testid={`link-policy-coi-${coi.id}`}>
                           {coi.insuredName}
                        </Link>
                        <p className="text-[10px] text-muted-foreground truncate mt-0.5 font-mono">{coi.sourceFile.originalFilename}</p>
                     </div>
                     <Button variant="ghost" size="icon" className="h-6 w-6 shrink-0 text-muted-foreground hover:text-destructive" onClick={() => handleUnlink(coi.id)} disabled={unlinkCoi.isPending} data-testid={`button-unlink-policy-coi-${coi.id}`} aria-label="Unlink COI">
                        <Unlink size={12} />
                     </Button>
                  </li>
               ))}
            </ul>
         )}

          {(deletePolicy.isError || linkCoi.isError || unlinkCoi.isError) && (
            <p className="mb-3 text-xs text-destructive" data-testid={`error-policy-mutation-${policy.id}`}>
              The last Policy Record change did not save. Profile evidence is unchanged.
            </p>
          )}
         {availableCois.length > 0 && (
            <div className="flex items-center gap-2">
               <select value={selectedCoiId} onChange={e => setSelectedCoiId(e.target.value)} className="h-7 flex-1 rounded border border-input bg-card px-2 text-[11px] focus:ring-1 focus:ring-ring focus:outline-none" data-testid={`select-link-coi-policy-${policy.id}`}>
                  <option value="">Link an eligible COI...</option>
                  {availableCois.map(c => <option key={c.id} value={c.id}>{c.insuredName}</option>)}
               </select>
               <Button size="sm" variant="secondary" className="h-7 px-2.5 text-[11px] gap-1" onClick={handleLink} disabled={!selectedCoiId || linkCoi.isPending} data-testid={`button-link-coi-policy-${policy.id}`}>
                  <Link2 size={12} /> {linkCoi.isPending ? 'Linking...' : 'Link'}
               </Button>
            </div>
         )}
      </div>
    </div>
  );
}

export function CommercialRiskProfilePolicyRecords({ profile }: { profile: CommercialRiskProfile }) {
  const [isAdding, setIsAdding] = useState(false);

  const policies = profile.insuranceInformation?.policyRecords ?? [];

  return (
    <div data-testid="section-insurance-policy-records">
      <div className="flex items-center justify-between mb-5">
        <div>
           <div className="flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.13em] text-muted-foreground">
             <FileText size={14} className="text-primary/70" /> Policy Records
           </div>
           <p className="mt-1 text-xs leading-5 text-muted-foreground">Coverage lines and underlying policy evidence.</p>
        </div>
        {!isAdding && (
           <Button type="button" size="sm" className="h-8 gap-1.5 px-3 text-xs" onClick={() => setIsAdding(true)} data-testid="button-add-policy-record">
              <Plus size={14} /> Add policy
           </Button>
        )}
      </div>

      <div className="space-y-4">
        {policies.map(policy => (
          <PolicyCard key={policy.id} profile={profile} policy={policy} />
        ))}

        {policies.length === 0 && !isAdding && (
          <div className="rounded-md bg-background border border-dashed border-border p-8 text-center" data-testid="empty-policies-list">
             <FileText size={18} className="mx-auto text-muted-foreground/50 mb-2" />
             <p className="text-sm font-medium text-foreground">No policies recorded</p>
             <p className="text-xs text-muted-foreground mt-1">Add the first policy record for this profile.</p>
          </div>
        )}

        {isAdding && (
          <PolicyRecordForm profileId={profile.id} onCancel={() => setIsAdding(false)} onSaved={() => setIsAdding(false)} />
        )}
      </div>
    </div>
  );
}
