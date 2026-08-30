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

const inputClass = 'h-11 rounded-md border-input bg-background/55 px-3.5 shadow-none placeholder:text-muted-foreground/60 focus-visible:ring-2 focus-visible:ring-ring';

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
      <section className="rounded-lg border border-border bg-card p-5 shadow-xs sm:p-7">
        <div className="mb-6 flex items-start justify-between gap-4">
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.17em] text-primary/70">Profile identity</p>
            <h2 className="mt-1 font-serif text-[24px] tracking-[-0.025em]">Risk profile details</h2>
            <p className="mt-1 max-w-[620px] text-xs leading-5 text-muted-foreground">
              A profile is an operator-maintained view over a normalized company and its source evidence.
            </p>
          </div>
          <span className="rounded-full bg-accent/30 px-2.5 py-1 font-mono text-[9px] uppercase tracking-[0.12em] text-primary">
            {profile ? 'Editable' : 'New record'}
          </span>
        </div>

        {profile && (
          <div className="mb-5 rounded-md border border-border/80 bg-muted/20 px-4 py-3">
            <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">Permanent profile ID</p>
            <p className="mt-1 break-all font-mono text-xs text-foreground">{profile.id}</p>
          </div>
        )}

        <div className="grid gap-5 md:grid-cols-3">
          <label className="space-y-2 md:col-span-3">
            <span className="text-xs font-semibold text-foreground">Company <span className="text-destructive">*</span></span>
            {profile ? (
              <div className={`${inputClass} flex items-center border text-sm text-foreground/80`}>
                {profile.company.legalName}
                <span className="ml-2 font-mono text-[10px] text-muted-foreground">{profile.companyId}</span>
              </div>
            ) : (
              <select
                value={values.companyId}
                onChange={(event) => update('companyId', event.target.value)}
                className={`${inputClass} w-full`}
                required
                data-testid="select-commercial-risk-profile-company"
              >
                <option value="">Select an existing company</option>
                {companies.map((company) => (
                  <option key={company.id} value={company.id}>{company.legalName} · {company.id}</option>
                ))}
              </select>
            )}
            <p className="text-[11px] leading-5 text-muted-foreground">Only normalized companies can own a commercial risk profile.</p>
          </label>

          <label className="space-y-2">
            <span className="text-xs font-semibold text-foreground">Profile status</span>
            <select
              value={values.profileStatus}
              onChange={(event) => update('profileStatus', event.target.value as ProfileStatus)}
              className={`${inputClass} w-full`}
              data-testid="select-commercial-risk-profile-status"
            >
              {PROFILE_STATUSES.map((status) => <option key={status} value={status}>{status}</option>)}
            </select>
            <p className="text-[11px] leading-5 text-muted-foreground">Use Stale when verification needs an operator review.</p>
          </label>

          <label className="space-y-2">
            <span className="text-xs font-semibold text-foreground">Data as-of date</span>
            <Input
              type="date"
              value={values.dataAsOfDate}
              onChange={(event) => update('dataAsOfDate', event.target.value)}
              className={inputClass}
              data-testid="input-commercial-risk-profile-data-as-of-date"
            />
            <p className="text-[11px] leading-5 text-muted-foreground">The date the underlying data was last refreshed.</p>
          </label>

          <label className="space-y-2">
            <span className="text-xs font-semibold text-foreground">Last verified date</span>
            <Input
              type="date"
              value={values.lastVerifiedDate}
              onChange={(event) => update('lastVerifiedDate', event.target.value)}
              className={inputClass}
              data-testid="input-commercial-risk-profile-last-verified-date"
            />
            <p className="text-[11px] leading-5 text-muted-foreground">The latest date an operator checked the profile against source records.</p>
          </label>

          <label className="space-y-2 md:col-span-3">
            <span className="text-xs font-semibold text-foreground">Internal notes</span>
            <Textarea
              value={values.internalNotes}
              onChange={(event) => update('internalNotes', event.target.value)}
              className="min-h-[140px] resize-y rounded-md border-input bg-background/55 px-3.5 py-3 shadow-none placeholder:text-muted-foreground/60 focus-visible:ring-2 focus-visible:ring-ring"
              placeholder="Record review context, open questions, or underwriting notes…"
              data-testid="input-commercial-risk-profile-notes"
            />
            <p className="text-[11px] leading-5 text-muted-foreground">Visible only to the Insurance Data team.</p>
          </label>
        </div>
      </section>

      <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Link href={onCancelHref} className="inline-flex min-h-10 items-center justify-center gap-2 rounded-md px-3 text-sm text-muted-foreground hover:bg-muted hover:text-foreground" data-testid="link-commercial-risk-profile-form-cancel">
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