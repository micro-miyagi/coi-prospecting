import { useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, Check, LoaderCircle } from 'lucide-react';
import { Link } from 'wouter';
import type {
  CommercialRiskProfile,
  CompanySummary,
} from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { HelpTooltip } from "@/components/help-tooltip";

export const PROFILE_STATUSES = ['Draft', 'Current', 'Stale', 'Archived'] as const;
export type ProfileStatus = (typeof PROFILE_STATUSES)[number];

export type CommercialRiskProfileFormValues = {
  companyId: string;
  profileStatus: ProfileStatus;
  lastVerifiedDate: string;
  dataAsOfDate: string;
  internalNotes: string;
};

type CommercialRiskProfileFormProps = {
  profile?: CommercialRiskProfile;
  companies: CompanySummary[];
  isSaving: boolean;
  onSubmit: (values: CommercialRiskProfileFormValues) => void;
  onCancelHref: string;
};

const inputClass = 'h-11 rounded-md border-[#DDDDDD] bg-[#FFFFFF] px-3.5 shadow-none placeholder:text-[#666666]/60 focus-visible:ring-0 focus-visible:border-[#111111] focus-visible:ring-transparent';

function dateInputValue(value: string | null | undefined) {
  return value ? value.slice(0, 10) : '';
}

export function CommercialRiskProfileForm({
  profile,
  companies,
  isSaving,
  onSubmit,
  onCancelHref,
}: CommercialRiskProfileFormProps) {
  const [values, setValues] = useState<CommercialRiskProfileFormValues>({
    companyId: '',
    profileStatus: 'Draft',
    lastVerifiedDate: '',
    dataAsOfDate: '',
    internalNotes: '',
  });

  useEffect(() => {
    if (profile) {
      setValues({
        companyId: profile.companyId,
        profileStatus: profile.profileStatus,
        lastVerifiedDate: dateInputValue(profile.lastVerifiedDate),
        dataAsOfDate: dateInputValue(profile.dataAsOfDate),
        internalNotes: profile.internalNotes ?? '',
      });
    }
  }, [profile]);

  const update = <K extends keyof CommercialRiskProfileFormValues>(
    key: K,
    value: CommercialRiskProfileFormValues[K],
  ) => setValues((current) => ({ ...current, [key]: value }));

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!values.companyId) return;
    onSubmit(values);
  };

  return (
    <form onSubmit={submit} className="space-y-7" data-testid="form-commercial-risk-profile">
      <section className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-5 shadow-none sm:p-7">
        <div className="mb-6 flex items-start justify-between gap-4">
          <div>
            <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Profile identity</p>
            <div className="mt-1 flex items-center gap-2 flex-wrap min-w-0">
<h2 className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Risk profile details</h2>
<HelpTooltip ariaLabel="More info about risk profile details">A profile is an operator-maintained view over a normalized vendor and its source evidence.
                                                            </HelpTooltip>
</div>

          </div>
          <span className="rounded-[6px] bg-[#FFFFFF] px-2.5 py-1 font-sans text-[9px] uppercase tracking-[0.12em] text-[#111111]">
            {profile ? 'Editable' : 'New record'}
          </span>
        </div>

        {profile && (
          <div className="mb-5 rounded-md border border-[#DDDDDD] bg-muted/20 px-4 py-3">
            <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Permanent profile ID</p>
            <p className="mt-1 break-all font-sans text-xs text-[#111111]">{profile.id}</p>
          </div>
        )}

        <div className="grid gap-5 md:grid-cols-3">
          <label className="space-y-2 md:col-span-3">
            <span className="text-xs font-semibold text-[#111111]">Vendor <span className="text-destructive">*</span></span>
            {profile ? (
              <div className={`${inputClass} flex items-center border text-sm text-[#111111]/80`}>
                {profile.company.legalName}
                <span className="ml-2 font-sans text-[10px] text-[#666666]">{profile.companyId}</span>
              </div>
            ) : (
              <select
                value={values.companyId}
                onChange={(event) => update('companyId', event.target.value)}
                className={`${inputClass} w-full`}
                required
                data-testid="select-commercial-risk-profile-company"
              >
                <option value="">Select an existing vendor</option>
                {companies.map((company) => (
                  <option key={company.id} value={company.id}>{company.legalName} · {company.id}</option>
                ))}
              </select>
            )}
            <p className="text-[11px] leading-5 text-[#666666]">Only normalized vendors can own a risk profile.</p>
          </label>

          <label className="space-y-2">
            <span className="text-xs font-semibold text-[#111111]">Profile status</span>
            <select
              value={values.profileStatus}
              onChange={(event) => update('profileStatus', event.target.value as ProfileStatus)}
              className={`${inputClass} w-full`}
              data-testid="select-commercial-risk-profile-status"
            >
              {PROFILE_STATUSES.map((status) => <option key={status} value={status}>{status}</option>)}
            </select>
            <p className="text-[11px] leading-5 text-[#666666]">Use Stale when verification needs an operator review.</p>
          </label>

          <label className="space-y-2">
            <span className="text-xs font-semibold text-[#111111]">Data as-of date</span>
            <Input
              type="date"
              value={values.dataAsOfDate}
              onChange={(event) => update('dataAsOfDate', event.target.value)}
              className={inputClass}
              data-testid="input-commercial-risk-profile-data-as-of-date"
            />
            <p className="text-[11px] leading-5 text-[#666666]">The date the underlying data was last refreshed.</p>
          </label>

          <label className="space-y-2">
            <span className="text-xs font-semibold text-[#111111]">Last verified date</span>
            <Input
              type="date"
              value={values.lastVerifiedDate}
              onChange={(event) => update('lastVerifiedDate', event.target.value)}
              className={inputClass}
              data-testid="input-commercial-risk-profile-last-verified-date"
            />
            <p className="text-[11px] leading-5 text-[#666666]">The latest date an operator checked the profile against source records.</p>
          </label>

          <label className="space-y-2 md:col-span-3">
            <span className="text-xs font-semibold text-[#111111]">Internal notes</span>
            <Textarea
              value={values.internalNotes}
              onChange={(event) => update('internalNotes', event.target.value)}
              className="min-h-[140px] resize-y rounded-md border-[#DDDDDD] bg-[#FFFFFF] px-3.5 py-3 shadow-none placeholder:text-[#666666]/60 focus-visible:ring-0 focus-visible:border-[#111111] focus-visible:ring-transparent"
              placeholder="Record review context, open questions, or underwriting notes…"
              data-testid="input-commercial-risk-profile-notes"
            />
            <p className="text-[11px] leading-5 text-[#666666]">Visible only to the Insurance Data team.</p>
          </label>
        </div>
      </section>

      <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Link href={onCancelHref} className="inline-flex min-h-10 items-center justify-center gap-2 rounded-md px-3 text-sm text-[#666666] hover:bg-muted hover:text-[#111111]" data-testid="link-commercial-risk-profile-form-cancel">
          <ArrowLeft size={15} /> Cancel
        </Link>
        <Button type="submit" disabled={isSaving || !values.companyId} className="min-h-11 rounded-md px-5" data-testid="button-save-commercial-risk-profile">
          {isSaving ? <LoaderCircle size={16} className="animate-spin" /> : <Check size={16} />}
          {isSaving ? 'Saving profile…' : profile ? 'Save changes' : 'Create profile'}
        </Button>
      </div>
    </form>
  );
}