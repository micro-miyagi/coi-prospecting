import { useMemo, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  ArrowLeft,
  ArrowUpRight,
  CalendarDays,
  CheckCircle2,
  ClipboardCheck,
  FileArchive,
  FileText,
  Link2,
  PencilLine,
  Unlink,
} from 'lucide-react';
import { Link, useLocation, useParams } from 'wouter';
import {
  getGetCommercialRiskProfileQueryKey,
  getListCoiRecordsQueryKey,
  getListCommercialRiskProfilesQueryKey,
  getListReturnedBusinessRecordsQueryKey,
  useGetCommercialRiskProfile,
  useLinkCommercialRiskProfileCoiRecord,
  useLinkCommercialRiskProfileReturnedBusinessRecord,
  useListCoiRecords,
  useListReturnedBusinessRecords,
  useUnlinkCommercialRiskProfileCoiRecord,
  useUnlinkCommercialRiskProfileReturnedBusinessRecord,
  useUpdateCommercialRiskProfile,
} from '@workspace/api-client-react';
import type {
  CommercialRiskProfile,
  CommercialRiskProfileUpdate,
  CoiRecord,
  ReturnedBusinessRecord,
} from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { CommercialRiskProfileForm, type CommercialRiskProfileFormValues } from '@/components/commercial-risk-profile-form';
import { CommercialRiskProfileInsuranceInformation } from '@/components/commercial-risk-profile-insurance-information';
import { CommercialRiskProfileReadiness } from '@/components/commercial-risk-profile-readiness';
import { HelpTooltip } from "@/components/help-tooltip";

function dateLabel(value: string | null | undefined) {
  if (!value) return 'Not recorded';
  const date = new Date(`${value.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(date.getTime())) return 'Not recorded';
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).format(date);
}

function dateTimeLabel(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).format(date);
}

function statusClass(status: CommercialRiskProfile['profileStatus']) {
  if (status === 'Current') return 'border-[#DDDDDD] bg-[#FFFFFF] text-[#111111]';
  if (status === 'Stale') return 'border-[#DDDDDD] bg-[#FFFFFF] text-[#666666]';
  if (status === 'Archived') return 'border-muted-foreground/20 bg-muted/50 text-[#666666]';
  return 'border-[#DDDDDD] bg-[#FFFFFF] text-[#111111]';
}

function DetailSkeleton() {
  return <div className="animate-pulse space-y-5" data-testid="loading-commercial-risk-profile-detail"><div className="h-4 w-40 rounded bg-muted" /><div className="h-12 w-3/5 rounded bg-muted" /><div className="h-4 w-2/5 rounded bg-muted" /><div className="grid gap-4 md:grid-cols-2"><div className="h-48 rounded-[6px] bg-muted" /><div className="h-48 rounded-[6px] bg-muted" /></div><div className="h-60 rounded-[6px] bg-muted" /></div>;
}

function SourceLink({ href, children }: { href: string; children: ReactNode }) {
  return <Link href={href} className="inline-flex items-center gap-1.5 text-[#111111] underline-offset-4 hover:underline">{children}<ArrowUpRight size={12} /></Link>;
}

function LinkManager({
  profile,
  onUpdated,
}: {
  profile: CommercialRiskProfile;
  onUpdated: (profile: CommercialRiskProfile) => void;
}) {
  const queryClient = useQueryClient();
  const { data: returnedRecords, isLoading: returnedLoading, isError: returnedError, refetch: refetchReturned } = useListReturnedBusinessRecords();
  const { data: coiRecords, isLoading: coiLoading, isError: coiError, refetch: refetchCoi } = useListCoiRecords();
  const linkReturned = useLinkCommercialRiskProfileReturnedBusinessRecord();
  const unlinkReturned = useUnlinkCommercialRiskProfileReturnedBusinessRecord();
  const linkCoi = useLinkCommercialRiskProfileCoiRecord();
  const unlinkCoi = useUnlinkCommercialRiskProfileCoiRecord();
  const [returnedId, setReturnedId] = useState('');
  const [coiId, setCoiId] = useState('');

  const linkedReturnedIds = useMemo(() => new Set(profile.returnedBusinessRecords.map((record) => record.id)), [profile.returnedBusinessRecords]);
  const sameCompanyReturned = useMemo(() => (returnedRecords ?? []).filter((record) => record.companyId === profile.companyId), [returnedRecords, profile.companyId]);
  const availableReturned = sameCompanyReturned.filter((record) => !linkedReturnedIds.has(record.id));
  const sameCompanyReturnedIds = useMemo(() => new Set(sameCompanyReturned.map((record) => record.id)), [sameCompanyReturned]);
  const linkedCoiIds = useMemo(() => new Set(profile.coiRecords.map((record) => record.id)), [profile.coiRecords]);
  const availableCoi = (coiRecords ?? []).filter((record) => sameCompanyReturnedIds.has(record.returnedBusinessRecordId) && !linkedCoiIds.has(record.id));

  const patch = (updated: CommercialRiskProfile) => {
    onUpdated(updated);
    queryClient.setQueryData(getGetCommercialRiskProfileQueryKey(profile.id), updated);
    queryClient.invalidateQueries({ queryKey: getListCommercialRiskProfilesQueryKey() });
    queryClient.invalidateQueries({ queryKey: getListReturnedBusinessRecordsQueryKey() });
    queryClient.invalidateQueries({ queryKey: getListCoiRecordsQueryKey() });
  };

  const handleLinkReturned = () => {
    if (!returnedId) return;
    linkReturned.mutate({ id: profile.id, data: { returnedBusinessRecordId: returnedId } }, { onSuccess: (updated) => { setReturnedId(''); patch(updated); } });
  };
  const handleUnlinkReturned = (record: ReturnedBusinessRecord | CommercialRiskProfile['returnedBusinessRecords'][number]) => {
    if (!window.confirm(`Remove ${record.businessName} from this profile? The source record will remain unchanged.`)) return;
    unlinkReturned.mutate({ id: profile.id, returnedBusinessRecordId: record.id }, { onSuccess: patch });
  };
  const handleLinkCoi = () => {
    if (!coiId) return;
    linkCoi.mutate({ id: profile.id, data: { coiRecordId: coiId } }, { onSuccess: (updated) => { setCoiId(''); patch(updated); } });
  };
  const handleUnlinkCoi = (record: CoiRecord) => {
    if (!window.confirm(`Remove ${record.insuredName} from this profile? The certificate record will remain unchanged.`)) return;
    unlinkCoi.mutate({ id: profile.id, coiRecordId: record.id }, { onSuccess: patch });
  };
  const mutationError = linkReturned.isError || unlinkReturned.isError || linkCoi.isError || unlinkCoi.isError;

  return (
    <div className="space-y-5">
      <CommercialRiskProfileInsuranceInformation profile={profile} onUpdated={onUpdated} />
      <section className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-6 shadow-none sm:p-7" data-testid="card-commercial-risk-profile-returned-records">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
          <div><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Evidence connections</p><div className="mt-2 flex items-center gap-2 flex-wrap min-w-0">
<h2 className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Vendor Lists</h2>
<HelpTooltip ariaLabel="More info about vendor lists">Only records already connected to {profile.company.legalName} are eligible. Linking adds a profile relationship and does not alter the source record.</HelpTooltip>
</div></div>
          <div className="flex w-full gap-2 sm:w-auto"><select value={returnedId} onChange={(event) => setReturnedId(event.target.value)} disabled={returnedLoading || returnedError || availableReturned.length === 0 || linkReturned.isPending} className="h-9 min-w-0 flex-1 rounded-md border border-input bg-background px-2.5 text-xs shadow-none focus:outline-none focus:ring-2 focus:ring-ring sm:w-[265px]" aria-label="Returned record to link" data-testid="select-profile-returned-record">{<option value="">{returnedLoading ? 'Loading same-vendor records…' : returnedError ? 'Records unavailable' : availableReturned.length === 0 ? 'No eligible records' : 'Select a returned record'}</option>}{availableReturned.map((record) => <option key={record.id} value={record.id}>{record.businessName} · {record.id}</option>)}</select><Button onClick={handleLinkReturned} disabled={!returnedId || linkReturned.isPending} size="sm" className="shrink-0 gap-2" data-testid="button-link-profile-returned-record"><Link2 size={14} />{linkReturned.isPending ? 'Linking…' : 'Link'}</Button></div>
        </div>
        {(returnedError || linkReturned.isError || unlinkReturned.isError) && <div className="mt-5 flex flex-wrap items-center gap-2 rounded-md border border-destructive/25 bg-destructive/5 px-4 py-3 text-sm text-destructive" data-testid="error-profile-returned-record-connection"><AlertCircle size={16} /> This relationship could not be changed. {returnedError && <Button variant="link" size="sm" className="h-auto p-0 text-xs text-destructive" onClick={() => refetchReturned()}>Try again</Button>}</div>}
        <div className="mt-6 border-t border-[#DDDDDD] pt-5">{profile.returnedBusinessRecords.length === 0 ? <div className="rounded-md border border-dashed border-[#DDDDDD] bg-muted/15 px-5 py-10 text-center"><Link2 size={20} className="mx-auto text-[#666666]" /><p className="mt-3 text-sm font-semibold">No returned records linked</p><p className="mt-1 text-xs text-[#666666]">Select an eligible same-vendor record above.</p></div> : <div className="divide-y divide-border/75" data-testid="list-profile-returned-records">{profile.returnedBusinessRecords.map((record) => <div key={record.id} className="flex flex-col justify-between gap-3 py-4 first:pt-0 sm:flex-row sm:items-start"><div className="min-w-0"><SourceLink href={`/returned-business-records/${record.id}`}><span className="font-semibold">{record.businessName}</span></SourceLink><p className="mt-1 font-sans text-[10px] text-[#666666]">{record.id}</p><div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-[#666666]"><SourceLink href={`/public-entities/${record.publicEntity.id}`}>{record.publicEntity.officialName}</SourceLink><SourceLink href={`/records-requests/${record.recordsRequest.id}`}>{record.recordsRequest.shortTitle}</SourceLink></div></div><Button variant="outline" size="sm" className="shrink-0 gap-2 self-start text-[#666666] hover:text-destructive" disabled={unlinkReturned.isPending} onClick={() => handleUnlinkReturned(record)} data-testid={`button-unlink-profile-returned-record-${record.id}`}><Unlink size={14} /> Unlink</Button></div>)}</div>}</div>
      </section>

      <section className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-6 shadow-none sm:p-7" data-testid="card-commercial-risk-profile-coi-records">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
          <div><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Certificate connections</p><div className="mt-2 flex items-center gap-2 flex-wrap min-w-0">
<h2 className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">COIs</h2>
<HelpTooltip ariaLabel="More info about cois">Eligible certificates are those attached to a Vendor List entry already belonging to this vendor.</HelpTooltip>
</div></div>
          <div className="flex w-full gap-2 sm:w-auto"><select value={coiId} onChange={(event) => setCoiId(event.target.value)} disabled={coiLoading || coiError || availableCoi.length === 0 || linkCoi.isPending} className="h-9 min-w-0 flex-1 rounded-md border border-input bg-background px-2.5 text-xs shadow-none focus:outline-none focus:ring-2 focus:ring-ring sm:w-[265px]" aria-label="COI to link" data-testid="select-profile-coi-record"><option value="">{coiLoading ? 'Loading same-vendor COIs…' : coiError ? 'COIs unavailable' : availableCoi.length === 0 ? 'No eligible COIs' : 'Select a COI'}</option>{availableCoi.map((record) => <option key={record.id} value={record.id}>{record.insuredName} · {record.id}</option>)}</select><Button onClick={handleLinkCoi} disabled={!coiId || linkCoi.isPending} size="sm" className="shrink-0 gap-2" data-testid="button-link-profile-coi-record"><Link2 size={14} />{linkCoi.isPending ? 'Linking…' : 'Link'}</Button></div>
        </div>
        {(coiError || linkCoi.isError || unlinkCoi.isError) && <div className="mt-5 flex flex-wrap items-center gap-2 rounded-md border border-destructive/25 bg-destructive/5 px-4 py-3 text-sm text-destructive" data-testid="error-profile-coi-connection"><AlertCircle size={16} /> This certificate relationship could not be changed. {coiError && <Button variant="link" size="sm" className="h-auto p-0 text-xs text-destructive" onClick={() => refetchCoi()}>Try again</Button>}</div>}
        <div className="mt-6 border-t border-[#DDDDDD] pt-5">{profile.coiRecords.length === 0 ? <div className="rounded-md border border-dashed border-[#DDDDDD] bg-muted/15 px-5 py-10 text-center"><FileArchive size={20} className="mx-auto text-[#666666]" /><p className="mt-3 text-sm font-semibold">No COIs linked</p><p className="mt-1 text-xs text-[#666666]">Link a certificate after its vendor list entry is connected.</p></div> : <div className="divide-y divide-border/75" data-testid="list-profile-coi-records">{profile.coiRecords.map((record) => <div key={record.id} className="flex flex-col justify-between gap-3 py-4 first:pt-0 sm:flex-row sm:items-start"><div className="min-w-0"><SourceLink href={`/coi-records/${record.id}`}><span className="font-semibold">{record.insuredName}</span></SourceLink><p className="mt-1 font-sans text-[10px] text-[#666666]">{record.id}</p><div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-[#666666]"><span>Issue date · {dateLabel(record.certificateIssueDate)}</span><SourceLink href={`/returned-business-records/${record.returnedBusinessRecord.id}`}>Returned: {record.returnedBusinessRecord.businessName}</SourceLink></div></div><Button variant="outline" size="sm" className="shrink-0 gap-2 self-start text-[#666666] hover:text-destructive" disabled={unlinkCoi.isPending} onClick={() => handleUnlinkCoi(record)} data-testid={`button-unlink-profile-coi-record-${record.id}`}><Unlink size={14} /> Unlink</Button></div>)}</div>}</div>
      </section>
      {mutationError && <p className="text-xs text-destructive">The last profile connection change did not save. The source evidence remains intact; try again.</p>}
    </div>
  );
}

export default function CommercialRiskProfileDetail() {
  const params = useParams<{ id: string }>();
  const [, setLocation] = useLocation();
  const queryClient = useQueryClient();
  const id = params.id ?? '';
  const { data: profile, isLoading, isError, refetch } = useGetCommercialRiskProfile(id, { query: { enabled: Boolean(id), queryKey: getGetCommercialRiskProfileQueryKey(id) } });
  const [editing, setEditing] = useState(false);
  const updateProfile = useUpdateCommercialRiskProfile();
  const mutateRef = useRef(updateProfile.mutate);
  mutateRef.current = updateProfile.mutate;

  const handleSubmit = (values: CommercialRiskProfileFormValues) => {
    const payload: CommercialRiskProfileUpdate = {
      profileStatus: values.profileStatus,
      lastVerifiedDate: values.lastVerifiedDate.trim() || null,
      dataAsOfDate: values.dataAsOfDate.trim() || null,
      internalNotes: values.internalNotes.trim() || null,
    };
    mutateRef.current({ id, data: payload }, { onSuccess: (updated) => { queryClient.setQueryData(getGetCommercialRiskProfileQueryKey(id), updated); queryClient.invalidateQueries({ queryKey: getListCommercialRiskProfilesQueryKey() }); setEditing(false); } });
  };

 return <div ><div ><div className="flex items-center justify-between gap-3"><Link href="/commercial-risk-profiles" className="inline-flex items-center gap-2 text-xs text-[#666666] hover:text-[#111111]" data-testid="link-back-commercial-risk-profile-detail"><ArrowLeft size={14} /> Back to risk profiles</Link>{profile && !editing && <Button variant="outline" size="sm" className="gap-2" onClick={() => setEditing(true)} data-testid="button-edit-commercial-risk-profile-top"><PencilLine size={14} /> Edit</Button>}</div>{isLoading ? <div className="mt-10"><DetailSkeleton /></div> : isError || !profile ? <div className="mt-12 rounded-[6px] border border-destructive/25 bg-[#FFFFFF] px-6 py-14 text-center" data-testid="error-commercial-risk-profile-detail"><h1 className="font-sans text-[24px] font-semibold text-[#111111]">Risk profile unavailable</h1><p className="mt-2 text-sm text-[#666666]">This profile could not be found or loaded.</p><Button variant="outline" className="mt-5" onClick={() => refetch()} data-testid="button-retry-commercial-risk-profile-detail">Try again</Button></div> : <><div className="mt-8 animate-rise-in"><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Risk Profile</p><div className="mt-2 flex items-center gap-2 flex-wrap min-w-0">
<h1 className="font-sans text-[24px] font-semibold text-[#111111]" data-testid="heading-commercial-risk-profile-detail">{editing ? 'Edit risk profile' : profile.companyName}</h1>
<HelpTooltip ariaLabel="Help for Risk Profile details">{editing ? 'Update review state and operator context without changing the permanent profile or vendor.' : `Permanent profile · ${profile.id}`}</HelpTooltip>
</div></div><div className="mt-8">{editing ? <div className="max-w-[980px]"><CommercialRiskProfileForm profile={profile} companies={[]} isSaving={updateProfile.isPending} onSubmit={handleSubmit} onCancelHref={`/commercial-risk-profiles/${profile.id}`} />{updateProfile.isError && <p className="mt-4 text-sm text-destructive" data-testid="error-update-commercial-risk-profile">We could not save these changes. Please try again.</p>}</div> : <div className="space-y-5 animate-rise-in"><section className="relative overflow-hidden rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-6 shadow-none sm:p-7" data-testid="card-commercial-risk-profile-overview"><div className="absolute inset-y-0 left-0 w-1 bg-accent" /><div className="flex flex-col justify-between gap-5 sm:flex-row sm:items-start"><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><span className={`inline-flex rounded-[6px] border px-2.5 py-1 font-sans text-[9px] uppercase tracking-[0.1em] ${statusClass(profile.profileStatus)}`}><ClipboardCheck size={12} className="mr-1.5" />{profile.profileStatus}</span><span className="font-sans text-[10px] text-[#666666]">v{profile.profileVersion} · schema {profile.schemaVersion}</span></div><h2 className="mt-4 max-w-[760px] break-words font-sans text-[24px] font-semibold text-[#111111]">{profile.companyName}</h2><p className="mt-2 break-all font-sans text-[10px] text-[#666666]">{profile.id}</p></div><Button variant="outline" className="gap-2 self-start" onClick={() => setEditing(true)} data-testid="button-edit-commercial-risk-profile"><PencilLine size={15} /> Edit details</Button></div><div className="mt-7 grid gap-5 border-t border-[#DDDDDD] pt-5 sm:grid-cols-4"><div><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Vendor</p><SourceLink href={`/companies/${profile.company.id}`}><span>{profile.company.legalName}</span></SourceLink></div><div><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Data as-of</p><p className="mt-2 flex items-center gap-2 text-sm"><CalendarDays size={14} className="text-[#666666]" />{dateLabel(profile.dataAsOfDate)}</p></div><div><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Last verified</p><p className="mt-2 flex items-center gap-2 text-sm"><CalendarDays size={14} className="text-[#666666]" />{dateLabel(profile.lastVerifiedDate)}</p></div><div><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Updated</p><p className="mt-2 text-sm">{dateTimeLabel(profile.updatedAt)}</p></div></div></section><CommercialRiskProfileReadiness profile={profile} /><div className="grid gap-5 md:grid-cols-[1.08fr_0.92fr]"><section className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-6 shadow-none sm:p-7" data-testid="card-commercial-risk-profile-company"><div><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Live vendor information</p><h2 className="mt-2 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">{profile.company.legalName}</h2></div><dl className="mt-6 grid gap-4 border-t border-[#DDDDDD] pt-5 sm:grid-cols-2"><div><dt className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Vendor ID</dt><dd className="mt-2 break-all font-sans text-xs">{profile.company.id}</dd></div><div><dt className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">DBA</dt><dd className="mt-2 text-sm">{profile.company.dbaName || 'Not recorded'}</dd></div><div><dt className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Location</dt><dd className="mt-2 text-sm">{[profile.company.city, profile.company.state, profile.company.zipCode].filter(Boolean).join(', ') || 'Not recorded'}</dd></div><div><dt className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Contact</dt><dd className="mt-2 break-words text-sm">{profile.company.contactName || profile.company.email || 'Not recorded'}</dd></div></dl><SourceLink href={`/companies/${profile.company.id}`}>Open live vendor record</SourceLink></section><section className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-6 shadow-none sm:p-7" data-testid="card-commercial-risk-profile-notes"><div className="flex items-start justify-between gap-4"><div><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Working context</p><h2 className="mt-2 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Internal notes</h2></div><FileText size={18} className="text-[#666666]" /></div><p className="mt-6 min-h-[96px] whitespace-pre-wrap border-t border-[#DDDDDD] pt-5 text-sm leading-7 text-[#111111]/85">{profile.internalNotes || 'No internal notes have been added.'}</p><div className="mt-5 flex items-center gap-2 text-[11px] text-[#666666]"><CheckCircle2 size={14} className="text-chart-3" /> Created {dateTimeLabel(profile.createdAt)}</div></section></div><LinkManager profile={profile} onUpdated={(updated) => queryClient.setQueryData(getGetCommercialRiskProfileQueryKey(id), updated)} /><div className="flex items-center gap-2 text-[11px] text-[#666666]"><CheckCircle2 size={14} className="text-chart-3" /> Last updated {dateTimeLabel(profile.updatedAt)}</div></div>}</div></>}</div></div>;
}