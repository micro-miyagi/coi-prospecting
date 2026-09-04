import { useState, type ComponentType, type ReactNode } from 'react';
import { useForm } from 'react-hook-form';
import { useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  BadgeCheck,
  Building2,
  CalendarClock,
  Check,
  CirclePlus,
  FileCheck2,
  Mail,
  Minus,
  PencilLine,
  Phone,
  Save,
  ShieldCheck,
  UserRound,
  X,
} from 'lucide-react';
import { Link } from 'wouter';
import {
  getGetCommercialRiskProfileQueryKey,
  getListCommercialRiskProfilesQueryKey,
  useUpsertCommercialRiskProfileInsuranceInformation,
} from '@workspace/api-client-react';
import type {
  CommercialRiskProfile,
  CommercialRiskProfileInsuranceInformationInput,
} from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { CommercialRiskProfilePolicyRecords } from './commercial-risk-profile-policy-records';

type ArrayField =
  | 'namedInsureds'
  | 'agencyPhoneNumbers'
  | 'agencyEmailAddresses'
  | 'producerPhoneNumbers'
  | 'producerEmailAddresses';

type InsuranceDraft = CommercialRiskProfileInsuranceInformationInput;

type InsuranceInformationSectionProps = {
  profile: CommercialRiskProfile;
  onUpdated: (profile: CommercialRiskProfile) => void;
};

const emptyDraft = (): InsuranceDraft => ({
  namedInsureds: [''],
  incumbentAgency: '',
  incumbentAgencyAddress: '',
  agencyPhoneNumbers: [''],
  agencyEmailAddresses: [''],
  incumbentProducer: '',
  producerPhoneNumbers: [''],
  producerEmailAddresses: [''],
});

function draftFromProfile(profile: CommercialRiskProfile): InsuranceDraft {
  const info = profile.insuranceInformation;
  if (!info) return emptyDraft();
  return {
    namedInsureds: info.namedInsureds.length ? [...info.namedInsureds] : [''],
    incumbentAgency: info.incumbentAgency ?? '',
    incumbentAgencyAddress: info.incumbentAgencyAddress ?? '',
    agencyPhoneNumbers: info.agencyPhoneNumbers.length ? [...info.agencyPhoneNumbers] : [''],
    agencyEmailAddresses: info.agencyEmailAddresses.length ? [...info.agencyEmailAddresses] : [''],
    incumbentProducer: info.incumbentProducer ?? '',
    producerPhoneNumbers: info.producerPhoneNumbers.length ? [...info.producerPhoneNumbers] : [''],
    producerEmailAddresses: info.producerEmailAddresses.length ? [...info.producerEmailAddresses] : [''],
  };
}

function formatDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Date unavailable';
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).format(date);
}

function formatFileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function cleanValues(values: string[]) {
  return values.map((value) => value.trim()).filter(Boolean);
}

function ValueList({ values, emptyLabel = 'Not recorded', testId }: { values: string[]; emptyLabel?: string; testId: string }) {
  const visibleValues = values.filter((value) => value.trim());
  if (!visibleValues.length) {
    return <p className="text-sm text-[#666666]" data-testid={`${testId}-empty`}>{emptyLabel}</p>;
  }
  return (
    <ul className="space-y-2" data-testid={testId}>
      {visibleValues.map((value, index) => (
        <li key={`${value}-${index}`} className="flex items-start gap-2 text-sm leading-5" data-testid={`${testId}-item-${index}`}>
          <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-[6px] bg-accent" />
          <span className="break-words">{value}</span>
        </li>
      ))}
    </ul>
  );
}

function DetailField({
  label,
  icon: Icon,
  children,
}: {
  label: string;
  icon: ComponentType<{ size?: number; className?: string }>;
  children: ReactNode;
}) {
  return (
    <div className="rounded-md border border-[#DDDDDD] bg-background/45 p-4">
      <div className="flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.13em] text-[#666666]">
        <Icon size={14} className="text-[#666666]" />
        {label}
      </div>
      <div className="mt-3">{children}</div>
    </div>
  );
}

function RepeatedInput({
  label,
  values,
  field,
  type,
  placeholder,
  testId,
  onChange,
  onAdd,
  onRemove,
}: {
  label: string;
  values: string[];
  field: ArrayField;
  type: 'text' | 'email' | 'tel';
  placeholder: string;
  testId: string;
  onChange: (field: ArrayField, index: number, value: string) => void;
  onAdd: (field: ArrayField) => void;
  onRemove: (field: ArrayField, index: number) => void;
}) {
  return (
    <div className="space-y-2" data-testid={`field-group-${testId}`}>
      <div className="flex items-center justify-between gap-3">
        <label className="text-xs font-semibold text-[#111111]">{label}</label>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 gap-1 px-2 text-[11px] text-[#111111]"
          onClick={() => onAdd(field)}
          data-testid={`button-add-${testId}`}
        >
          <CirclePlus size={13} />
          Add
        </Button>
      </div>
      <div className="space-y-2">
        {values.map((value, index) => (
          <div key={`${field}-${index}`} className="flex items-center gap-2" data-testid={`row-${testId}-${index}`}>
            <Input
              type={type}
              value={value}
              placeholder={placeholder}
              onChange={(event) => onChange(field, index, event.target.value)}
              className="h-9 bg-[#FFFFFF] text-sm"
              aria-label={`${label} ${index + 1}`}
              data-testid={`input-${testId}-${index}`}
            />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-9 w-9 shrink-0 text-[#666666] hover:text-destructive"
              onClick={() => onRemove(field, index)}
              aria-label={`Remove ${label.toLowerCase()} ${index + 1}`}
              data-testid={`button-remove-${testId}-${index}`}
            >
              <Minus size={15} />
            </Button>
          </div>
        ))}
      </div>
    </div>
  );
}

function EvidenceList({ profile }: { profile: CommercialRiskProfile }) {
  return (
    <aside className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-5 shadow-none sm:p-6" data-testid="card-insurance-supporting-evidence">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Supporting evidence</p>
          <h3 className="mt-2 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Linked COI records</h3>
        </div>
        <div className="rounded-md border border-[#DDDDDD] bg-[#FFFFFF] p-2 text-[#111111]">
          <FileCheck2 size={17} />
        </div>
      </div>
      <p className="mt-3 text-xs leading-5 text-[#666666]">
        These certificates support the group-level contacts below. The source files and source-record values remain unchanged.
      </p>
      {profile.coiRecords.length === 0 ? (
        <div className="mt-5 rounded-md border border-dashed border-[#DDDDDD] bg-muted/15 px-4 py-7 text-center" data-testid="empty-insurance-supporting-evidence">
          <ShieldCheck size={19} className="mx-auto text-[#666666]" />
          <p className="mt-3 text-sm font-semibold">No linked COIs</p>
          <p className="mt-1 text-xs leading-5 text-[#666666]">Connect a COI record to make its file available as profile evidence.</p>
        </div>
      ) : (
        <div className="mt-5 divide-y divide-border/75" data-testid="list-insurance-supporting-evidence">
          {profile.coiRecords.map((record) => (
            <div key={record.id} className="py-4 first:pt-0 last:pb-0" data-testid={`evidence-coi-record-${record.id}`}>
              <div className="flex items-start gap-3">
                <div className="mt-0.5 rounded border border-[#DDDDDD] bg-background p-1.5 text-[#111111]/75">
                  <FileCheck2 size={14} />
                </div>
                <div className="min-w-0 flex-1">
                  <Link
                    href={`/coi-records/${record.id}`}
                    className="break-words text-sm font-semibold text-[#111111] underline-offset-4 hover:underline"
                    data-testid={`link-insurance-evidence-coi-${record.id}`}
                  >
                    {record.insuredName}
                  </Link>
                  <p className="mt-1 break-all font-sans text-[10px] text-[#666666]" data-testid={`text-insurance-evidence-coi-id-${record.id}`}>{record.id}</p>
                  <div className="mt-3 rounded border border-[#DDDDDD] bg-background/55 p-3">
                    <p className="break-words text-xs font-medium" data-testid={`text-insurance-evidence-source-file-${record.id}`}>{record.sourceFile.originalFilename}</p>
                    <p className="mt-1 text-[11px] text-[#666666]">
                      {record.sourceFile.contentType} · {formatFileSize(record.sourceFile.sizeBytes)}
                    </p>
                    <p className="mt-1 break-all font-sans text-[10px] text-[#666666]" data-testid={`text-insurance-evidence-source-hash-${record.id}`}>
                      SHA-256 {record.sourceFile.sha256.slice(0, 16)}…
                    </p>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#666666]">
                    <span className="inline-flex items-center gap-1"><CalendarClock size={12} /> Added {formatDate(record.createdAt)}</span>
                    <span>Issue date: {record.certificateIssueDate ? formatDate(record.certificateIssueDate) : 'Not recorded'}</span>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </aside>
  );
}

export function CommercialRiskProfileInsuranceInformation({
  profile,
  onUpdated,
}: InsuranceInformationSectionProps) {
  const queryClient = useQueryClient();
  const upsertInsurance = useUpsertCommercialRiskProfileInsuranceInformation();
  const [editing, setEditing] = useState(false);
  const form = useForm<InsuranceDraft>({
    defaultValues: draftFromProfile(profile),
  });
  const draft = form.watch();

  const beginEditing = () => {
    form.reset(draftFromProfile(profile));
    setEditing(true);
  };

  const cancelEditing = () => {
    form.reset(draftFromProfile(profile));
    setEditing(false);
  };

  const updateArray = (field: ArrayField, index: number, value: string) => {
    const current = form.getValues(field);
    form.setValue(
      field,
      current.map((item, itemIndex) => (itemIndex === index ? value : item)),
      { shouldDirty: true },
    );
  };

  const addArray = (field: ArrayField) => {
    form.setValue(field, [...form.getValues(field), ''], { shouldDirty: true });
  };

  const removeArray = (field: ArrayField, index: number) => {
    const next = form
      .getValues(field)
      .filter((_, itemIndex) => itemIndex !== index);
    form.setValue(field, next.length ? next : [''], { shouldDirty: true });
  };

  const save = form.handleSubmit((draft) => {
    upsertInsurance.mutate(
      {
        id: profile.id,
        data: {
          namedInsureds: cleanValues(draft.namedInsureds),
          incumbentAgency: draft.incumbentAgency?.trim() || null,
          incumbentAgencyAddress: draft.incumbentAgencyAddress?.trim() || null,
          agencyPhoneNumbers: cleanValues(draft.agencyPhoneNumbers),
          agencyEmailAddresses: cleanValues(draft.agencyEmailAddresses),
          incumbentProducer: draft.incumbentProducer?.trim() || null,
          producerPhoneNumbers: cleanValues(draft.producerPhoneNumbers),
          producerEmailAddresses: cleanValues(draft.producerEmailAddresses),
        },
      },
      {
        onSuccess: (updatedProfile) => {
          onUpdated(updatedProfile);
          queryClient.setQueryData(getGetCommercialRiskProfileQueryKey(profile.id), updatedProfile);
          queryClient.invalidateQueries({ queryKey: getListCommercialRiskProfilesQueryKey() });
           form.reset(draftFromProfile(updatedProfile));
          setEditing(false);
        },
      },
    );
  });

  const info = profile.insuranceInformation;
  const lastUpdated = info?.updatedAt ? formatDate(info.updatedAt) : null;

  return (
    <Form {...form}>
      <section className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] shadow-none" data-testid="section-commercial-risk-profile-insurance-information">
      <div className="relative overflow-hidden border-b border-[#DDDDDD] px-6 py-6 sm:px-7">
        <div className="absolute inset-y-0 left-0 w-1 bg-accent" />
        <div className="flex flex-col justify-between gap-5 sm:flex-row sm:items-start">
          <div className="max-w-[710px]">
            <div className="flex items-center gap-2">
              <span className="rounded border border-[#DDDDDD] bg-[#FFFFFF] p-1.5 text-[#111111]">
                <BadgeCheck size={15} />
              </span>
              <p className="font-sans text-[10px] uppercase tracking-[0.15em] text-[#111111]/75">Profile information</p>
            </div>
            <h2 className="mt-3 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Insurance information</h2>
            <p className="mt-2 text-xs leading-5 text-[#666666]">
              Group-level contacts associated with this risk profile. Keep agency and producer ownership distinct from policy coverage and source evidence.
            </p>
          </div>
          {!editing ? (
              <Button type="button" variant="outline" size="sm" className="gap-2 self-start" onClick={beginEditing} data-testid="button-edit-insurance-information">
              <PencilLine size={14} />
              {info ? 'Edit contacts' : 'Add contacts'}
            </Button>
          ) : (
            <div className="flex gap-2 self-start">
              <Button type="button" variant="ghost" size="sm" className="gap-2" onClick={cancelEditing} disabled={upsertInsurance.isPending} data-testid="button-cancel-insurance-information">
                <X size={14} /> Cancel
              </Button>
              <Button type="submit" form="insurance-information-form" size="sm" className="gap-2" disabled={upsertInsurance.isPending} data-testid="button-save-insurance-information">
                <Save size={14} />
                {upsertInsurance.isPending ? 'Saving…' : 'Save contacts'}
              </Button>
            </div>
          )}
        </div>
        <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-[#DDDDDD] pt-4 text-[11px] text-[#666666]">
          <span className="inline-flex items-center gap-1.5"><ShieldCheck size={13} className="text-chart-3" /> Controlled profile field</span>
          <span data-testid="status-insurance-information-save">{editing ? 'Editing unsaved values' : lastUpdated ? `Last saved ${lastUpdated}` : 'No group-level contacts recorded'}</span>
        </div>
      </div>

      {upsertInsurance.isError && (
        <div className="mx-6 mt-5 flex items-start gap-2 rounded-md border border-destructive/25 bg-destructive/5 px-4 py-3 text-sm text-destructive sm:mx-7" data-testid="error-save-insurance-information">
          <AlertCircle size={16} className="mt-0.5 shrink-0" />
          <span>These contacts could not be saved. The profile and linked source evidence are unchanged. Try again.</span>
        </div>
      )}

      {!editing ? (
        <div className="grid gap-5 p-6 sm:p-7 lg:grid-cols-[1fr_0.72fr]">
          <div className="space-y-5">
            <div className="rounded-md border border-[#DDDDDD] bg-background/45 p-4" data-testid="card-insurance-named-insureds">
              <div className="flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.13em] text-[#666666]">
                 <Building2 size={14} className="text-[#666666]" /> Named insured as shown
              </div>
              <div className="mt-3"><ValueList values={info?.namedInsureds ?? []} testId="list-insurance-named-insureds" /></div>
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-4" data-testid="card-insurance-incumbent-agency">
                <div className="flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.13em] text-[#666666]">
                  <Building2 size={14} className="text-[#666666]" /> Incumbent agency
                </div>
                <DetailField label="Agency" icon={Building2}><p className="break-words text-sm" data-testid="text-insurance-incumbent-agency">{info?.incumbentAgency || 'Not recorded'}</p></DetailField>
                <DetailField label="Agency address" icon={Building2}><p className="whitespace-pre-wrap break-words text-sm leading-5" data-testid="text-insurance-incumbent-agency-address">{info?.incumbentAgencyAddress || 'Not recorded'}</p></DetailField>
                <DetailField label="Agency phones" icon={Phone}><ValueList values={info?.agencyPhoneNumbers ?? []} testId="list-insurance-agency-phones" /></DetailField>
                <DetailField label="Agency emails" icon={Mail}><ValueList values={info?.agencyEmailAddresses ?? []} testId="list-insurance-agency-emails" /></DetailField>
              </div>
              <div className="space-y-4" data-testid="card-insurance-incumbent-producer">
                <div className="flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.13em] text-[#666666]">
                  <UserRound size={14} className="text-[#666666]" /> Incumbent producer
                </div>
                <DetailField label="Producer" icon={UserRound}><p className="break-words text-sm" data-testid="text-insurance-incumbent-producer">{info?.incumbentProducer || 'Not recorded'}</p></DetailField>
                <DetailField label="Producer phones" icon={Phone}><ValueList values={info?.producerPhoneNumbers ?? []} testId="list-insurance-producer-phones" /></DetailField>
                <DetailField label="Producer emails" icon={Mail}><ValueList values={info?.producerEmailAddresses ?? []} testId="list-insurance-producer-emails" /></DetailField>
              </div>
            </div>
          </div>
          <EvidenceList profile={profile} />
        </div>
      ) : (
        <form id="insurance-information-form" onSubmit={save} className="grid gap-6 p-6 sm:p-7 lg:grid-cols-[1fr_0.72fr]">
          <div className="space-y-6">
            <div className="rounded-md border border-[#DDDDDD] bg-[#FFFFFF] p-4 text-xs leading-5 text-[#111111]/80" data-testid="notice-insurance-information-edit">
              <div className="flex items-start gap-2">
                <Check size={15} className="mt-0.5 shrink-0 text-chart-3" />
                <p>Record only the group-level contact details visible in your evidence. Blank rows are ignored when saved.</p>
              </div>
            </div>
            <div className="space-y-4" data-testid="form-insurance-information">
               <RepeatedInput label="Named insured as shown" values={draft.namedInsureds} field="namedInsureds" type="text" placeholder="Name exactly as shown in evidence" testId="insurance-named-insureds" onChange={updateArray} onAdd={addArray} onRemove={removeArray} />
              <div className="grid gap-5 border-t border-[#DDDDDD] pt-5 md:grid-cols-2">
                <div className="space-y-5 rounded-md border border-[#DDDDDD] bg-background/35 p-4" data-testid="form-insurance-agency">
                  <div>
                    <p className="text-sm font-semibold">Incumbent agency</p>
                    <p className="mt-1 text-xs leading-5 text-[#666666]">Keep these values with the agency, not the producer.</p>
                  </div>
                  <div className="space-y-2">
                    <label htmlFor="input-insurance-agency-name" className="text-xs font-semibold">Agency name</label>
                     <Input id="input-insurance-agency-name" value={draft.incumbentAgency ?? ''} onChange={(event) => form.setValue('incumbentAgency', event.target.value, { shouldDirty: true })} placeholder="Agency or brokerage name" className="h-9 bg-[#FFFFFF] text-sm" data-testid="input-insurance-agency-name" />
                  </div>
                  <div className="space-y-2">
                    <label htmlFor="input-insurance-agency-address" className="text-xs font-semibold">Agency address</label>
                     <textarea id="input-insurance-agency-address" value={draft.incumbentAgencyAddress ?? ''} onChange={(event) => form.setValue('incumbentAgencyAddress', event.target.value, { shouldDirty: true })} placeholder="Street, city, state, postal code" className="min-h-20 w-full resize-y rounded-md border border-input bg-[#FFFFFF] px-3 py-2 text-sm outline-none ring-offset-background placeholder:text-[#666666] focus-visible:ring-0 focus-visible:border-[#111111] focus-visible:ring-transparent" data-testid="input-insurance-agency-address" />
                  </div>
                  <RepeatedInput label="Agency phone numbers" values={draft.agencyPhoneNumbers} field="agencyPhoneNumbers" type="tel" placeholder="Agency phone" testId="insurance-agency-phones" onChange={updateArray} onAdd={addArray} onRemove={removeArray} />
                  <RepeatedInput label="Agency email addresses" values={draft.agencyEmailAddresses} field="agencyEmailAddresses" type="email" placeholder="Agency email" testId="insurance-agency-emails" onChange={updateArray} onAdd={addArray} onRemove={removeArray} />
                </div>
                <div className="space-y-5 rounded-md border border-[#DDDDDD] bg-background/35 p-4" data-testid="form-insurance-producer">
                  <div>
                    <p className="text-sm font-semibold">Incumbent producer</p>
                    <p className="mt-1 text-xs leading-5 text-[#666666]">Store producer contacts separately from agency contacts.</p>
                  </div>
                  <div className="space-y-2">
                    <label htmlFor="input-insurance-producer-name" className="text-xs font-semibold">Producer name</label>
                     <Input id="input-insurance-producer-name" value={draft.incumbentProducer ?? ''} onChange={(event) => form.setValue('incumbentProducer', event.target.value, { shouldDirty: true })} placeholder="Producer name" className="h-9 bg-[#FFFFFF] text-sm" data-testid="input-insurance-producer-name" />
                  </div>
                  <RepeatedInput label="Producer phone numbers" values={draft.producerPhoneNumbers} field="producerPhoneNumbers" type="tel" placeholder="Producer phone" testId="insurance-producer-phones" onChange={updateArray} onAdd={addArray} onRemove={removeArray} />
                  <RepeatedInput label="Producer email addresses" values={draft.producerEmailAddresses} field="producerEmailAddresses" type="email" placeholder="Producer email" testId="insurance-producer-emails" onChange={updateArray} onAdd={addArray} onRemove={removeArray} />
                </div>
              </div>
            </div>
          </div>
          <EvidenceList profile={profile} />
        </form>
      )}
      <div className="border-t border-[#DDDDDD] p-6 sm:p-7">
        <CommercialRiskProfilePolicyRecords profile={profile} />
      </div>
      </section>
    </Form>
  );
}