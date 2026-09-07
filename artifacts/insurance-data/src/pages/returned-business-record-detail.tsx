import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ArrowUpRight, CalendarDays, CheckCircle2, Download, Edit3, FileArchive, FileText, Link2, MapPin, PencilLine, Plus } from 'lucide-react';
import { Link, useLocation, useParams } from 'wouter';
import {
  getDownloadSourceFileUrl,
  getGetReturnedBusinessRecordQueryKey,
  getListCompaniesQueryKey,
  getListReturnedBusinessRecordsQueryKey,
  getListRecordsRequestReturnedBusinessRecordsQueryKey,
  getListVendorWorkingListQueryKey,
  useConnectCompanyReturnedBusinessRecord,
  useGetReturnedBusinessRecord,
  useListCompanies,
  useUpdateReturnedBusinessRecord,
} from '@workspace/api-client-react';
import type { ReturnedBusinessRecord } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { ReturnedBusinessRecordForm, returnedBusinessRecordPayload, type ReturnedBusinessRecordFormValues } from '@/components/returned-business-record-form';
import { ReturnedBusinessRecordCoiRecordsSection } from '@/components/returned-business-record-coi-records-section';
import { HelpTooltip } from "@/components/help-tooltip";

function dateLabel(value: string | null) {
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

function DetailSkeleton() {
  return <div className="animate-pulse space-y-5" data-testid="loading-returned-business-record"><div className="h-4 w-40 rounded bg-muted" /><div className="h-12 w-3/5 rounded bg-muted" /><div className="h-4 w-2/5 rounded bg-muted" /><div className="grid gap-4 md:grid-cols-2"><div className="h-48 rounded-[6px] bg-muted" /><div className="h-48 rounded-[6px] bg-muted" /></div><div className="h-56 rounded-[6px] bg-muted" /></div>;
}

function DetailView({ record, onEdit }: { record: ReturnedBusinessRecord; onEdit: () => void }) {
  return (
    <div className="space-y-5 animate-rise-in">
      <section className="relative overflow-hidden rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-6 shadow-none sm:p-7" data-testid="card-returned-business-record-overview">
        <div className="absolute inset-y-0 left-0 w-1 bg-accent" />
        <div className="flex flex-col justify-between gap-5 sm:flex-row sm:items-start"><div className="min-w-0"><span className="inline-flex rounded-[6px] border border-[#DDDDDD] bg-primary/7 px-2.5 py-1 font-sans text-[9px] uppercase tracking-[0.1em] text-[#111111]">Returned evidence</span><h2 className="mt-4 max-w-[760px] break-words font-sans text-[24px] font-semibold text-[#111111]" data-testid="text-returned-business-record-name">{record.businessName}</h2><p className="mt-2 break-all font-sans text-[10px] text-[#666666]" data-testid="text-returned-business-record-permanent-id">{record.id}</p></div><Button variant="outline" className="gap-2 self-start" onClick={onEdit} data-testid="button-edit-returned-business-record"><PencilLine size={15} /> Edit details</Button></div>
        <div className="mt-7 grid gap-5 border-t border-[#DDDDDD] pt-5 sm:grid-cols-3"><div><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Custodian</p><Link href={`/public-entities/${record.publicEntity.id}`} className="mt-2 inline-flex items-start gap-2 text-sm font-semibold text-[#111111] underline-offset-4 hover:underline" data-testid="link-detail-returned-business-record-public-entity"><MapPin size={15} className="mt-0.5 shrink-0 text-[#666666]" /><span>{record.publicEntity.officialName}<span className="block text-xs font-normal text-[#666666]">{record.publicEntity.city}, {record.publicEntity.state}</span></span></Link></div><div><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Relevant date</p><p className="mt-2 flex items-center gap-2 text-sm" data-testid="text-detail-returned-relevant-date"><CalendarDays size={14} className="text-[#666666]" />{dateLabel(record.relevantDate)}</p></div><div><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Recorded</p><p className="mt-2 text-sm" data-testid="text-returned-business-record-created">{dateTimeLabel(record.createdAt)}</p></div></div>
      </section>
      <div className="grid gap-5 md:grid-cols-[1.1fr_0.9fr]">
        <section className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-6 shadow-none sm:p-7" data-testid="card-returned-business-record-details"><div><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Returned fields</p><h2 className="mt-2 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Record details</h2></div><dl className="mt-6 grid gap-4 border-t border-[#DDDDDD] pt-5 sm:grid-cols-2">{[['Vendor number', record.vendorNumber, 'text-returned-vendor-number'], ['Contract or order', record.contractOrOrderNumber, 'text-returned-contract-number'], ['Responsible department', record.responsibleDepartment, 'text-returned-department'], ['Source location', record.sourceLocation, 'text-returned-source-location']].map(([label, value, testId]) => <div key={label}><dt className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">{label}</dt><dd className="mt-2 break-words text-sm" data-testid={testId}>{value || 'Not recorded'}</dd></div>)}<div className="sm:col-span-2"><dt className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Work description</dt><dd className="mt-2 whitespace-pre-wrap text-sm leading-7 text-[#111111]/85" data-testid="text-returned-work-description">{record.workDescription || 'Not recorded'}</dd></div></dl></section>
        <section className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-6 shadow-none sm:p-7" data-testid="card-returned-business-record-relationships"><div><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Source chain</p><h2 className="mt-2 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Relationships</h2></div><div className="mt-6 space-y-4 border-t border-[#DDDDDD] pt-5"><div><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Request</p><Link href={`/records-requests/${record.recordsRequest.id}`} className="mt-2 inline-flex items-start gap-2 text-sm font-semibold text-[#111111] underline-offset-4 hover:underline" data-testid="link-detail-returned-business-record-request"><span>{record.recordsRequest.shortTitle}<span className="block font-sans text-[10px] font-normal text-[#666666]">{record.recordsRequest.id}</span></span><ArrowUpRight size={13} className="mt-0.5" /></Link></div>{record.delivery ? <div><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Delivery</p><Link href={`/deliveries/${record.delivery.id}`} className="mt-2 inline-flex items-start gap-2 text-sm font-semibold text-[#111111] underline-offset-4 hover:underline" data-testid="link-detail-returned-business-record-delivery"><span>{record.delivery.deliveryType}<span className="block font-sans text-[10px] font-normal text-[#666666]">{record.delivery.id}</span></span><ArrowUpRight size={13} className="mt-0.5" /></Link></div> : <div><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Delivery</p><p className="mt-2 text-sm italic text-[#666666]" data-testid="text-detail-returned-business-record-no-delivery">No delivery linked</p></div>}{record.sourceFile && record.delivery ? <div><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Source file</p><div className="mt-2 flex items-start justify-between gap-3"><div className="flex min-w-0 items-start gap-2 text-sm"><FileArchive size={15} className="mt-0.5 shrink-0 text-[#666666]" /><span className="min-w-0"><span className="block break-all font-semibold">{record.sourceFile.originalFilename}</span><span className="mt-1 block break-all font-sans text-[10px] text-[#666666]">{record.sourceFile.id}</span></span></div><Button asChild variant="outline" size="sm" className="shrink-0 gap-2"><a href={getDownloadSourceFileUrl(record.delivery.id, record.sourceFile.id)} download={record.sourceFile.originalFilename} data-testid="download-detail-returned-source-file"><Download size={14} /> Download</a></Button></div></div> : <div><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Source file</p><p className="mt-2 text-sm italic text-[#666666]" data-testid="text-detail-returned-business-record-no-source-file">No source file linked</p></div>}</div></section>
      </div>
       <ReturnedBusinessRecordCoiRecordsSection returnedBusinessRecordId={record.id} />
       <section className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-6 shadow-none sm:p-7" data-testid="card-returned-business-record-notes-detail"><div className="flex justify-between gap-4"><div><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Working context</p><h2 className="mt-2 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Notes</h2></div><FileText size={18} className="text-[#666666]" /></div><p className="mt-6 whitespace-pre-wrap border-t border-[#DDDDDD] pt-5 text-sm leading-7 text-[#111111]/85" data-testid="text-detail-returned-business-record-notes">{record.notes || 'No internal notes have been added.'}</p></section>
      <div className="flex items-center gap-2 text-[11px] text-[#666666]"><CheckCircle2 size={14} className="text-chart-3" /> Last updated {dateTimeLabel(record.updatedAt)}</div>
    </div>
  );
}

function VendorConnection({ record }: { record: ReturnedBusinessRecord }) {
  const queryClient = useQueryClient();
  const { data: companies, isLoading } = useListCompanies();
  const connect = useConnectCompanyReturnedBusinessRecord();
  const [companyId, setCompanyId] = useState("");
  if (record.companyId) {
    const company = companies?.find((item) => item.id === record.companyId);
    return (
      <section className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-6" data-testid="card-returned-business-record-vendor">
        <p className="text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Vendor connection</p>
        <Link href={`/companies/${record.companyId}`} className="mt-3 inline-flex items-center gap-2 font-semibold hover:underline" data-testid="link-returned-business-record-company">
          {company?.legalName ?? record.companyId} <ArrowUpRight size={14} />
        </Link>
      </section>
    );
  }
  const handleConnect = () => {
    if (!companyId) return;
    connect.mutate(
      { id: companyId, data: { returnedBusinessRecordId: record.id } },
      {
        onSuccess: () => {
          queryClient.invalidateQueries({ queryKey: getGetReturnedBusinessRecordQueryKey(record.id) });
          queryClient.invalidateQueries({ queryKey: getListCompaniesQueryKey() });
          queryClient.invalidateQueries({ queryKey: getListVendorWorkingListQueryKey() });
        },
      },
    );
  };
  return (
    <section className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-6" data-testid="card-returned-business-record-vendor">
      <p className="text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Vendor connection</p>
      <p className="mt-2 text-sm text-[#666666]">This record is unlinked. Connect it only after confirming the identity.</p>
      <div className="mt-4 flex flex-col gap-2 sm:flex-row">
        <select value={companyId} onChange={(event) => setCompanyId(event.target.value)} disabled={isLoading || connect.isPending} className="h-9 min-w-0 flex-1 rounded-md border border-input bg-background px-3 text-sm" data-testid="select-returned-business-record-company">
          <option value="">{isLoading ? "Loading vendors…" : "Select an existing vendor"}</option>
          {(companies ?? []).map((company) => <option key={company.id} value={company.id}>{company.legalName} · {company.id}</option>)}
        </select>
        <Button onClick={handleConnect} disabled={!companyId || connect.isPending} size="sm" data-testid="button-connect-returned-business-record-company">
          <Link2 size={14} /> {connect.isPending ? "Connecting…" : "Connect"}
        </Button>
        <Button asChild variant="outline" size="sm">
          <Link href={`/companies/new?returnedBusinessRecordId=${encodeURIComponent(record.id)}`} data-testid="link-create-vendor-from-returned-business-record">
            <Plus size={14} /> Create vendor
          </Link>
        </Button>
      </div>
      {connect.isError && <p className="mt-3 text-sm text-destructive" data-testid="error-connect-returned-business-record-company">The record could not be connected.</p>}
    </section>
  );
}

export default function ReturnedBusinessRecordDetail() {
  const params = useParams<{ id: string }>();
  const [, setLocation] = useLocation();
  const queryClient = useQueryClient();
  const id = params.id ?? '';
  const { data: record, isLoading, isError, refetch } = useGetReturnedBusinessRecord(id, { query: { enabled: Boolean(id), queryKey: getGetReturnedBusinessRecordQueryKey(id) } });
  const [editing, setEditing] = useState(false);
  const updateRecord = useUpdateReturnedBusinessRecord();
  const mutateRef = useRef(updateRecord.mutate);
  mutateRef.current = updateRecord.mutate;
  const setExcluded = (excluded: boolean) => {
    updateRecord.mutate(
      { id, data: { excludedAt: excluded ? new Date().toISOString() : null } },
      {
        onSuccess: (updated) => {
          queryClient.setQueryData(getGetReturnedBusinessRecordQueryKey(id), updated);
          queryClient.invalidateQueries({ queryKey: getListVendorWorkingListQueryKey() });
        },
      },
    );
  };

  const handleSubmit = (values: ReturnedBusinessRecordFormValues) => {
    mutateRef.current({ id, data: returnedBusinessRecordPayload(values) }, { onSuccess: (updated) => { queryClient.setQueryData(getGetReturnedBusinessRecordQueryKey(id), updated); queryClient.invalidateQueries({ queryKey: getListReturnedBusinessRecordsQueryKey() }); queryClient.invalidateQueries({ queryKey: getListVendorWorkingListQueryKey() }); queryClient.invalidateQueries({ queryKey: getListRecordsRequestReturnedBusinessRecordsQueryKey(record?.recordsRequestId ?? updated.recordsRequestId) }); queryClient.invalidateQueries({ queryKey: getListRecordsRequestReturnedBusinessRecordsQueryKey(updated.recordsRequestId) }); setEditing(false); } });
  };

  return <div ><div ><div className="flex items-center justify-between gap-3"><Link href="/companies" className="inline-flex items-center gap-2 text-xs text-[#666666] hover:text-[#111111]" data-testid="link-back-returned-business-record-detail"><ArrowLeft size={14} /> Back to vendors</Link>{record && !editing && <div className="flex gap-2"><Button variant="ghost" size="sm" onClick={() => setExcluded(!record.excludedAt)} disabled={updateRecord.isPending} data-testid="button-toggle-returned-business-record-excluded">{record.excludedAt ? "Restore to vendors" : "Exclude from vendors"}</Button><Button variant="outline" size="sm" className="gap-2" onClick={() => setEditing(true)} data-testid="button-edit-returned-business-record-top"><Edit3 size={14} /> Edit</Button></div>}</div>{isLoading ? <div className="mt-10"><DetailSkeleton /></div> : isError || !record ? <div className="mt-12 rounded-[6px] border border-destructive/25 bg-[#FFFFFF] px-6 py-14 text-center" data-testid="error-returned-business-record-detail"><h1 className="font-sans text-[24px] font-semibold text-[#111111]">Record unavailable</h1><p className="mt-2 text-sm text-[#666666]">This vendor list entry could not be found or loaded.</p><Button variant="outline" className="mt-5" onClick={() => refetch()} data-testid="button-retry-returned-business-record">Try again</Button></div> : <><div className="mt-8 animate-rise-in"><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Vendor List entry</p><div className="mt-2 flex items-center gap-2 flex-wrap min-w-0">
<h1 className="font-sans text-[24px] font-semibold text-[#111111]" data-testid="heading-returned-business-record-detail">{editing ? 'Edit returned record' : record.businessName}</h1>
<HelpTooltip ariaLabel="Help for Vendor List entry details">{editing ? 'Update source-evidence fields while keeping the permanent ID and relationships intact.' : `Permanent source-evidence record · ${record.id}`}</HelpTooltip>
</div></div><div className="mt-8">{editing ? <div className="max-w-[920px]"><ReturnedBusinessRecordForm record={record} isSaving={updateRecord.isPending} onSubmit={handleSubmit} onCancel={() => setEditing(false)} />{updateRecord.isError && <p className="mt-4 text-sm text-destructive" data-testid="error-update-returned-business-record">We could not save these changes. Please try again.</p>}</div> : <div className="space-y-5"><VendorConnection record={record} /><DetailView record={record} onEdit={() => setEditing(true)} /></div>}</div></>}</div></div>;
}