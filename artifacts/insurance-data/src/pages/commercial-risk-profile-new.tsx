import { useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AlertCircle, ArrowLeft } from 'lucide-react';
import { Link, useLocation } from 'wouter';
import {
  getListCommercialRiskProfilesQueryKey,
  useCreateCommercialRiskProfile,
  useListCompanies,
} from '@workspace/api-client-react';
import type { CommercialRiskProfileInput } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { CommercialRiskProfileForm, type CommercialRiskProfileFormValues } from '@/components/commercial-risk-profile-form';
import { HelpTooltip } from "@/components/help-tooltip";

function nullable(value: string) {
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function profilePayload(values: CommercialRiskProfileFormValues): CommercialRiskProfileInput {
  return {
    companyId: values.companyId,
    profileStatus: values.profileStatus,
    lastVerifiedDate: nullable(values.lastVerifiedDate),
    dataAsOfDate: nullable(values.dataAsOfDate),
    internalNotes: nullable(values.internalNotes),
  };
}

export default function CommercialRiskProfileNew() {
  const [, setLocation] = useLocation();
  const queryClient = useQueryClient();
  const { data: companies, isLoading: companiesLoading, isError: companiesError } = useListCompanies();
  const createProfile = useCreateCommercialRiskProfile();
  const mutateRef = useRef(createProfile.mutate);
  mutateRef.current = createProfile.mutate;

  const handleSubmit = (values: CommercialRiskProfileFormValues) => {
    mutateRef.current({ data: profilePayload(values) }, {
      onSuccess: (profile) => {
        queryClient.invalidateQueries({ queryKey: getListCommercialRiskProfilesQueryKey() });
        setLocation(`/commercial-risk-profiles/${profile.id}`);
      },
    });
  };

  return (
    <div >
      <div >
        <Link href="/commercial-risk-profiles" className="inline-flex items-center gap-2 text-xs text-[#666666] hover:text-[#111111]" data-testid="link-back-commercial-risk-profiles-new"><ArrowLeft size={14} /> Back to risk profiles</Link>
        <div className="mt-8 animate-rise-in">
          <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Underwriting workspace</p>
          <div className="mt-2 flex items-center gap-2 flex-wrap min-w-0">
<h1 className="font-sans text-[24px] font-semibold text-[#111111]" data-testid="heading-add-commercial-risk-profile">Create risk profile</h1>
<HelpTooltip ariaLabel="More info about create risk profile">Start a controlled review for an existing vendor. Source records are linked after the profile exists.</HelpTooltip>
</div>

        </div>
        <div className="mt-8">
          {companiesLoading ? <div className="animate-pulse space-y-5" data-testid="loading-commercial-risk-profile-companies"><div className="h-56 rounded-[6px] bg-muted" /><div className="h-11 w-40 rounded bg-muted" /></div>
            : companiesError ? <div className="rounded-[6px] border border-destructive/25 bg-[#FFFFFF] px-6 py-12 text-center" data-testid="error-commercial-risk-profile-companies"><h2 className="mt-3 font-sans text-xl font-semibold text-[#111111]">Vendors unavailable</h2><p className="mt-1 text-sm text-[#666666]">Create or load a normalized vendor before starting a profile.</p><Button variant="outline" className="mt-5" onClick={() => window.location.reload()} data-testid="button-retry-commercial-risk-profile-companies">Try again</Button></div>
            : <><CommercialRiskProfileForm companies={companies ?? []} isSaving={createProfile.isPending} onSubmit={handleSubmit} onCancelHref="/commercial-risk-profiles" />{createProfile.isError && <div className="mt-4 flex items-center gap-2 rounded-md border border-destructive/25 bg-destructive/5 px-4 py-3 text-sm text-destructive" data-testid="error-create-commercial-risk-profile"><AlertCircle size={16} />  We couldn’t create this profile. Check the vendor and try again.</div>}</>}
        </div>
        <div className="mt-7 flex items-center justify-between text-[11px] text-[#666666]"><span>Profiles are internal records; the selected vendor cannot be changed after creation.</span><Button variant="ghost" size="sm" onClick={() => setLocation('/commercial-risk-profiles')} data-testid="button-cancel-new-commercial-risk-profile">Cancel</Button></div>
      </div>
    </div>
  );
}