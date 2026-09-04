import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  ArrowLeft,
  ArrowUpRight,
  Building2,
  CalendarDays,
  CheckCircle2,
  Download,
  Edit3,
  FileArchive,
  Link2,
  PencilLine,
  Plus,
  Save,
  Trash2,
  Unlink,
  X,
} from "lucide-react";
import { Link, useLocation, useParams } from "wouter";
import {
  getGetCompanyQueryKey,
  getListCompaniesQueryKey,
  getListReturnedBusinessRecordsQueryKey,
  getDownloadSourceFileUrl,
  useCreateCompanyAlternateName,
  useDeleteCompanyAlternateName,
  useConnectCompanyReturnedBusinessRecord,
  useDisconnectCompanyReturnedBusinessRecord,
  useGetCompany,
  useListReturnedBusinessRecords,
  useUpdateCompanyAlternateName,
  useUpdateCompany,
} from "@workspace/api-client-react";
import type {
  Company,
  CompanyAlternateName,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { CompanyBusinessClassifications } from "@/components/company-business-classifications";
import { CompanyAddresses } from "@/components/company-addresses";
import { CompanyContacts } from "@/components/company-contacts";
import { CompanyWebsites } from "@/components/company-websites";
import { CompanyForm, type CompanyFormValues } from "@/components/company-form";
import { Input } from "@/components/ui/input";

function dateLabel(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(date);
}

function nullable(value?: string) {
  const trimmed = value?.trim() ?? "";
  return trimmed ? trimmed : null;
}

function companyPayload(values: CompanyFormValues) {
  return {
    legalName: values.legalName.trim(),
    notes: nullable(values.notes),
  };
}

function DetailSkeleton() {
  return (
    <div
      className="animate-pulse space-y-5"
      data-testid="loading-company-detail"
    >
      <div className="h-4 w-28 rounded bg-muted" />
      <div className="h-12 w-3/5 rounded bg-muted" />
      <div className="h-4 w-2/5 rounded bg-muted" />
      <div className="grid gap-4 md:grid-cols-2">
        <div className="h-52 rounded-[6px] bg-muted" />
        <div className="h-52 rounded-[6px] bg-muted" />
      </div>
    </div>
  );
}

function CompanyOverview({
  company,
  onEdit,
}: {
  company: Company;
  onEdit: () => void;
}) {
  return (
    <div className="space-y-5 animate-rise-in">
      <div className="grid gap-5 md:grid-cols-[1.05fr_0.95fr]">
        <section
          className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-6 shadow-none sm:p-7"
          data-testid="card-company-overview"
        >
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">
                Normalized identity
              </p>
              <h2
                className="mt-2 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]"
                data-testid="text-company-name"
              >
                {company.legalName}
              </h2>
            </div>
            <span className="inline-flex shrink-0 items-center gap-1.5 rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] px-2.5 py-1 font-sans text-[9px] uppercase tracking-[0.1em] text-chart-3">
              <CheckCircle2 size={12} /> Active
            </span>
          </div>
          <p className="mt-8 border-t border-[#DDDDDD] pt-5 text-sm text-[#666666]">
            Representative contact details are managed in Contact Records below.
          </p>
        </section>
        <section
          className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-6 shadow-none sm:p-7"
          data-testid="card-company-evidence-summary"
        >
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">
                Source evidence
              </p>
              <h2 className="mt-2 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">
                Connected records
              </h2>
            </div>
            <Link2 size={18} className="text-[#666666]" />
          </div>
          <div className="mt-7 border-t border-[#DDDDDD] pt-5">
            <p
              className="font-sans text-4xl tracking-[-0.04em]"
              data-testid="text-company-connected-count"
            >
              {company.returnedBusinessRecordCount}
            </p>
            <p className="mt-2 text-sm text-[#666666]">
              {company.returnedBusinessRecordCount === 1
                ? "Returned Business Record"
                : "Returned Business Records"}{" "}
              manually connected to this identity.
            </p>
            <p className="mt-5 text-xs leading-5 text-[#666666]">
              Connections are operator decisions. The original returned records,
              requests, entities, files, and COI evidence remain separate
              records.
            </p>
          </div>
        </section>
      </div>
      <section
        className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-6 shadow-none sm:p-7"
        data-testid="card-company-reference"
      >
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
          <div>
            <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">
              Reference
            </p>
            <h2 className="mt-2 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">
              Company details
            </h2>
          </div>
          <Button
            variant="outline"
            className="gap-2 self-start"
            onClick={onEdit}
            data-testid="button-edit-company"
          >
            <PencilLine size={15} /> Edit details
          </Button>
        </div>
        <div className="mt-6 grid gap-5 border-t border-[#DDDDDD] pt-5 sm:grid-cols-2">
          <div>
            <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">
              Permanent ID
            </p>
            <p
              className="mt-2 break-all font-sans text-xs text-[#111111]"
              data-testid="text-company-permanent-id"
            >
              {company.id}
            </p>
          </div>
          <div>
            <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">
              Added
            </p>
            <p
              className="mt-2 flex items-center gap-2 text-sm"
              data-testid="text-company-created-at"
            >
              <CalendarDays size={14} className="text-[#666666]" />
              {dateLabel(company.createdAt)}
            </p>
          </div>
          {company.notes && (
            <div className="sm:col-span-2">
              <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">
                Internal notes
              </p>
              <p
                className="mt-2 whitespace-pre-wrap text-sm leading-6 text-[#111111]/80"
                data-testid="text-company-notes"
              >
                {company.notes}
              </p>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

function AlternateNames({
  company,
  onUpdated,
}: {
  company: Company;
  onUpdated: (updated: Company) => void;
}) {
  const createAlternateName = useCreateCompanyAlternateName();
  const updateAlternateName = useUpdateCompanyAlternateName();
  const deleteAlternateName = useDeleteCompanyAlternateName();
  const [newName, setNewName] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState("");

  const handleAdd = (event: React.FormEvent) => {
    event.preventDefault();
    const name = newName.trim();
    if (!name) return;
    createAlternateName.mutate(
      { id: company.id, data: { name } },
      {
        onSuccess: (updated) => {
          onUpdated(updated);
          setNewName("");
        },
      },
    );
  };

  const startEditing = (alternateName: CompanyAlternateName) => {
    setEditingId(alternateName.id);
    setEditingName(alternateName.name);
  };

  const handleUpdate = (event: React.FormEvent) => {
    event.preventDefault();
    const name = editingName.trim();
    if (!editingId || !name) return;
    updateAlternateName.mutate(
      { id: company.id, alternateNameId: editingId, data: { name } },
      {
        onSuccess: (updated) => {
          onUpdated(updated);
          setEditingId(null);
          setEditingName("");
        },
      },
    );
  };

  const handleDelete = (alternateName: CompanyAlternateName) => {
    if (!window.confirm(`Delete “${alternateName.name}” from this company?`))
      return;
    deleteAlternateName.mutate(
      { id: company.id, alternateNameId: alternateName.id },
      { onSuccess: onUpdated },
    );
  };

  const mutationError =
    createAlternateName.isError ||
    updateAlternateName.isError ||
    deleteAlternateName.isError;

  return (
    <section
      className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-6 shadow-none sm:p-7"
      data-testid="card-company-alternate-names"
    >
      <div className="flex flex-col justify-between gap-5 sm:flex-row sm:items-start">
        <div>
          <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">
            Known identities
          </p>
          <h2 className="mt-2 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">
            DBA / Alternate Names
          </h2>
          <p className="mt-1 max-w-[640px] text-xs leading-5 text-[#666666]">
            Record each name exactly as used, including its spelling,
            capitalization, and punctuation.
          </p>
        </div>
        <form onSubmit={handleAdd} className="flex w-full gap-2 sm:w-auto">
          <Input
            value={newName}
            onChange={(event) => setNewName(event.target.value)}
            placeholder="Add alternate name"
            className="h-9 min-w-0 bg-background shadow-none sm:w-[260px]"
            data-testid="input-company-alternate-name"
          />
          <Button
            type="submit"
            size="sm"
            className="shrink-0 gap-2"
            disabled={!newName.trim() || createAlternateName.isPending}
            data-testid="button-add-company-alternate-name"
          >
            <Plus size={14} />{" "}
            {createAlternateName.isPending ? "Adding…" : "Add"}
          </Button>
        </form>
      </div>
      {mutationError && (
        <div
          className="mt-5 flex items-center gap-2 rounded-md border border-destructive/25 bg-destructive/5 px-4 py-3 text-sm text-destructive"
          data-testid="error-company-alternate-name"
        >
          <AlertCircle size={16} /> The alternate name could not be changed.
          Please try again.
        </div>
      )}
      <div className="mt-6 border-t border-[#DDDDDD] pt-5">
        {company.alternateNames.length === 0 ? (
          <div
            className="rounded-md border border-dashed border-[#DDDDDD] bg-muted/15 px-5 py-9 text-center"
            data-testid="empty-company-alternate-names"
          >
            <Building2 size={20} className="mx-auto text-[#666666]" />
            <p className="mt-3 text-sm font-semibold">
              No alternate names recorded
            </p>
            <p className="mt-1 text-xs text-[#666666]">
              This Company currently has only its Company Name.
            </p>
          </div>
        ) : (
          <div
            className="divide-y divide-border/75"
            data-testid="list-company-alternate-names"
          >
            {company.alternateNames.map((alternateName) => (
              <div
                key={alternateName.id}
                className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0"
              >
                {editingId === alternateName.id ? (
                  <form
                    onSubmit={handleUpdate}
                    className="flex min-w-0 flex-1 gap-2"
                  >
                    <Input
                      value={editingName}
                      onChange={(event) => setEditingName(event.target.value)}
                      className="h-9 min-w-0 bg-background shadow-none"
                      aria-label="Alternate name"
                      autoFocus
                      data-testid={`input-edit-company-alternate-name-${alternateName.id}`}
                    />
                    <Button
                      type="submit"
                      size="sm"
                      variant="outline"
                      disabled={
                        !editingName.trim() || updateAlternateName.isPending
                      }
                      data-testid={`button-save-company-alternate-name-${alternateName.id}`}
                    >
                      <Save size={14} /> Save
                    </Button>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      onClick={() => setEditingId(null)}
                      aria-label="Cancel editing alternate name"
                    >
                      <X size={14} />
                    </Button>
                  </form>
                ) : (
                  <>
                    <p
                      className="min-w-0 break-words text-sm font-medium"
                      data-testid={`text-company-alternate-name-${alternateName.id}`}
                    >
                      {alternateName.name}
                    </p>
                    <div className="flex shrink-0 gap-1">
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="gap-2 text-[#666666]"
                        onClick={() => startEditing(alternateName)}
                        data-testid={`button-edit-company-alternate-name-${alternateName.id}`}
                      >
                        <PencilLine size={14} /> Edit
                      </Button>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="text-[#666666] hover:text-destructive"
                        onClick={() => handleDelete(alternateName)}
                        disabled={deleteAlternateName.isPending}
                        aria-label={`Delete ${alternateName.name}`}
                        data-testid={`button-delete-company-alternate-name-${alternateName.id}`}
                      >
                        <Trash2 size={14} />
                      </Button>
                    </div>
                  </>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

function ConnectedRecords({
  company,
  companyId,
  onDisconnected,
}: {
  company: Company;
  companyId: string;
  onDisconnected: (updated: Company) => void;
}) {
  const queryClient = useQueryClient();
  const {
    data: allRecords,
    isLoading: recordsLoading,
    isError: recordsError,
    refetch: refetchRecords,
  } = useListReturnedBusinessRecords();
  const disconnect = useDisconnectCompanyReturnedBusinessRecord();
  const [selectedRecordId, setSelectedRecordId] = useState("");
  const availableRecords = (allRecords ?? []).filter(
    (record) => record.companyId === null,
  );

  const connect = useConnectCompanyReturnedBusinessRecord();
  const handleConnect = () => {
    if (!selectedRecordId) return;
    connect.mutate(
      { id: companyId, data: { returnedBusinessRecordId: selectedRecordId } },
      {
        onSuccess: (updated) => {
          onDisconnected(updated);
          setSelectedRecordId("");
          queryClient.invalidateQueries({
            queryKey: getListCompaniesQueryKey(),
          });
          queryClient.invalidateQueries({
            queryKey: getListReturnedBusinessRecordsQueryKey(),
          });
        },
      },
    );
  };
  const handleDisconnect = (recordId: string, businessName: string) => {
    if (
      !window.confirm(
        `Disconnect ${businessName} from this company? The returned record and all source evidence will remain.`,
      )
    )
      return;
    disconnect.mutate(
      { id: companyId, returnedBusinessRecordId: recordId },
      {
        onSuccess: (updated) => {
          onDisconnected(updated);
          queryClient.invalidateQueries({
            queryKey: getListCompaniesQueryKey(),
          });
          queryClient.invalidateQueries({
            queryKey: getListReturnedBusinessRecordsQueryKey(),
          });
        },
      },
    );
  };
  const mutationError = connect.isError || disconnect.isError;

  return (
    <section
      className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-6 shadow-none sm:p-7"
      data-testid="card-company-connected-records"
    >
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
        <div>
          <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">
            Manual connections
          </p>
          <h2 className="mt-2 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">
            Returned Business Records
          </h2>
          <p className="mt-1 max-w-[680px] text-xs leading-5 text-[#666666]">
            Choose source records one at a time. A returned record can belong to
            no more than one Company.
          </p>
        </div>
        <div className="flex w-full gap-2 sm:w-auto">
          <select
            value={selectedRecordId}
            onChange={(event) => setSelectedRecordId(event.target.value)}
            disabled={
              recordsLoading ||
              recordsError ||
              availableRecords.length === 0 ||
              connect.isPending
            }
            className="h-9 min-w-0 flex-1 rounded-md border border-input bg-background px-2.5 text-xs shadow-none focus:outline-none focus:ring-2 focus:ring-ring sm:w-[280px]"
            aria-label="Returned Business Record to connect"
            data-testid="select-company-record-to-connect"
          >
            <option value="">
              {recordsLoading
                ? "Loading records…"
                : recordsError
                  ? "Records unavailable"
                  : availableRecords.length === 0
                    ? "No unconnected records"
                    : "Select a returned record"}
            </option>
            {availableRecords.map((record) => (
              <option key={record.id} value={record.id}>
                {record.businessName} · {record.id}
              </option>
            ))}
          </select>
          <Button
            onClick={handleConnect}
            disabled={!selectedRecordId || connect.isPending}
            size="sm"
            className="shrink-0 gap-2"
            data-testid="button-connect-company-record"
          >
            {connect.isPending ? (
              "Connecting…"
            ) : (
              <>
                <Link2 size={14} /> Connect
              </>
            )}
          </Button>
        </div>
      </div>
      {(recordsError || mutationError) && (
        <div
          className="mt-5 flex items-center gap-2 rounded-md border border-destructive/25 bg-destructive/5 px-4 py-3 text-sm text-destructive"
          data-testid="error-company-record-connection"
        >
          <AlertCircle size={16} />{" "}
          {connect.isError
            ? "This returned record may already be connected to another company."
            : "The connection could not be changed."}{" "}
          <Button
            variant="link"
            size="sm"
            className="h-auto p-0 text-xs text-destructive"
            onClick={() => (recordsError ? refetchRecords() : undefined)}
          >
            {recordsError ? "Try again" : ""}
          </Button>
        </div>
      )}
      <div className="mt-6 border-t border-[#DDDDDD] pt-5">
        {company.returnedBusinessRecords.length === 0 ? (
          <div
            className="rounded-md border border-dashed border-[#DDDDDD] bg-muted/15 px-5 py-10 text-center"
            data-testid="empty-company-connected-records"
          >
            <Link2 size={20} className="mx-auto text-[#666666]" />
            <p className="mt-3 text-sm font-semibold">
              No returned records connected
            </p>
            <p className="mt-1 text-xs text-[#666666]">
              Use the selector above when an operator has confirmed a company
              identity.
            </p>
          </div>
        ) : (
          <div
            className="divide-y divide-border/75"
            data-testid="list-company-connected-records"
          >
            {company.returnedBusinessRecords.map((record) => (
              <div key={record.id} className="py-5 first:pt-0 last:pb-0">
                <div className="flex flex-col justify-between gap-3 lg:flex-row lg:items-start">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        href={`/returned-business-records/${record.id}`}
                        className="group inline-flex items-center gap-2 text-sm font-semibold text-[#111111] hover:text-[#111111]"
                        data-testid={`link-company-returned-record-${record.id}`}
                      >
                        {record.businessName}
                        <ArrowUpRight
                          size={13}
                          className="text-[#666666] group-hover:text-[#111111]"
                        />
                      </Link>
                      <span className="font-sans text-[10px] text-[#666666]">
                        {record.id}
                      </span>
                    </div>
                    <div className="mt-3 flex flex-wrap gap-x-4 gap-y-2 text-xs text-[#666666]">
                      <Link
                        href={`/public-entities/${record.publicEntity.id}`}
                        className="inline-flex items-center gap-1.5 text-[#111111] underline-offset-4 hover:underline"
                        data-testid={`link-company-public-entity-${record.id}`}
                      >
                        <Building2 size={13} />{" "}
                        {record.publicEntity.officialName}
                      </Link>
                      <Link
                        href={`/records-requests/${record.recordsRequest.id}`}
                        className="inline-flex items-center gap-1.5 text-[#111111] underline-offset-4 hover:underline"
                        data-testid={`link-company-records-request-${record.id}`}
                      >
                        <ArrowUpRight size={13} />{" "}
                        {record.recordsRequest.shortTitle}
                      </Link>
                      {record.delivery && (
                        <Link
                          href={`/deliveries/${record.delivery.id}`}
                          className="inline-flex items-center gap-1.5 text-[#111111] underline-offset-4 hover:underline"
                          data-testid={`link-company-delivery-${record.id}`}
                        >
                          <CalendarDays size={13} /> Delivery{" "}
                          {dateLabel(record.delivery.dateReceived)}
                        </Link>
                      )}
                    </div>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    className="shrink-0 gap-2 self-start text-[#666666] hover:text-destructive"
                    disabled={disconnect.isPending}
                    onClick={() =>
                      handleDisconnect(record.id, record.businessName)
                    }
                    data-testid={`button-disconnect-company-record-${record.id}`}
                  >
                    <Unlink size={14} />{" "}
                    {disconnect.isPending ? "Disconnecting…" : "Disconnect"}
                  </Button>
                </div>
                <div className="mt-4 flex flex-col gap-3 border-l-2 border-[#DDDDDD] pl-4 text-xs lg:ml-1">
                  <div>
                    <p className="font-sans text-[9px] uppercase tracking-[0.12em] text-[#666666]">
                      Source file
                    </p>
                    {record.sourceFile && record.delivery ? (
                      <a
                        href={getDownloadSourceFileUrl(
                          record.delivery.id,
                          record.sourceFile.id,
                        )}
                        download={record.sourceFile.originalFilename}
                        className="mt-1 inline-flex items-center gap-1.5 text-[#111111] underline-offset-4 hover:underline"
                        data-testid={`download-company-source-file-${record.id}`}
                      >
                        <Download size={13} />{" "}
                        {record.sourceFile.originalFilename}
                      </a>
                    ) : (
                      <p className="mt-1 italic text-[#666666]">
                        No source file linked
                      </p>
                    )}
                  </div>
                  <div>
                    <p className="font-sans text-[9px] uppercase tracking-[0.12em] text-[#666666]">
                      COI records
                    </p>
                    {record.coiRecords.length > 0 ? (
                      <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
                        {record.coiRecords.map((coi) => (
                          <Link
                            key={coi.id}
                            href={`/coi-records/${coi.id}`}
                            className="inline-flex items-center gap-1.5 text-[#111111] underline-offset-4 hover:underline"
                            data-testid={`link-company-coi-record-${coi.id}`}
                          >
                            {coi.insuredName}
                            <ArrowUpRight size={12} />
                          </Link>
                        ))}
                      </div>
                    ) : (
                      <p className="mt-1 italic text-[#666666]">
                        No COI records linked
                      </p>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

export default function CompanyDetail() {
  const params = useParams<{ id: string }>();
  const [, setLocation] = useLocation();
  const queryClient = useQueryClient();
  const id = params.id ?? "";
  const { data: company, isLoading, isError, refetch } = useGetCompany(id);
  const [editing, setEditing] = useState(false);
  const updateCompany = useUpdateCompany();
  const mutateRef = useRef(updateCompany.mutate);
  mutateRef.current = updateCompany.mutate;
  const applyCompanyUpdate = (updated: Company) => {
    queryClient.setQueryData(getGetCompanyQueryKey(id), updated);
    queryClient.invalidateQueries({ queryKey: getListCompaniesQueryKey() });
  };

  const handleSubmit = (values: CompanyFormValues) => {
    mutateRef.current(
      { id, data: companyPayload(values) },
      {
        onSuccess: (updated) => {
          applyCompanyUpdate(updated);
          queryClient.invalidateQueries({
            queryKey: getGetCompanyQueryKey(id),
          });
          setEditing(false);
        },
      },
    );
  };

  return (
    <div >
      <div >
        <div className="flex items-center justify-between gap-3">
          <Link
            href="/companies"
            className="inline-flex items-center gap-2 text-xs text-[#666666] hover:text-[#111111]"
            data-testid="link-back-companies-detail"
          >
            <ArrowLeft size={14} /> Back to companies
          </Link>
          {company && !editing && (
            <Button
              variant="outline"
              size="sm"
              className="gap-2"
              onClick={() => setEditing(true)}
              data-testid="button-edit-company-top"
            >
              <Edit3 size={14} /> Edit
            </Button>
          )}
        </div>
        {isLoading ? (
          <div className="mt-10">
            <DetailSkeleton />
          </div>
        ) : isError || !company ? (
          <div
            className="mt-12 rounded-[6px] border border-destructive/25 bg-[#FFFFFF] px-6 py-14 text-center"
            data-testid="error-company-detail"
          >
            <h1 className="font-sans text-[24px] font-semibold text-[#111111]">Company unavailable</h1>
            <p className="mt-2 text-sm text-[#666666]">
              This company could not be found or loaded.
            </p>
            <Button
              variant="outline"
              className="mt-5"
              onClick={() => refetch()}
              data-testid="button-retry-company"
            >
              Try again
            </Button>
          </div>
        ) : (
          <>
            <div className="mt-8 animate-rise-in">
              <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">
                Company record
              </p>
              <h1
                className="mt-2 font-sans text-[24px] font-semibold text-[#111111]"
                data-testid="heading-company-detail"
              >
                {editing ? "Edit company" : company.legalName}
              </h1>
              <p className="mt-3 max-w-[720px] text-[14px] text-[#666666]">
                {editing
                  ? "Update the normalized identity details. Existing source evidence connections are preserved."
                  : `Permanent record · ${company.id}`}
              </p>
            </div>
            <div className="mt-8">
              {editing ? (
                <div className="max-w-[980px]">
                  <CompanyForm
                    company={company}
                    isSaving={updateCompany.isPending}
                    onSubmit={handleSubmit}
                  />
                  {updateCompany.isError && (
                    <p
                      className="mt-4 text-sm text-destructive"
                      data-testid="error-update-company"
                    >
                      We couldn’t save these changes. Please try again.
                    </p>
                  )}
                </div>
              ) : (
                <>
                  <CompanyOverview
                    company={company}
                    onEdit={() => setEditing(true)}
                  />
                  <div className="mt-5">
                    <AlternateNames
                      company={company}
                      onUpdated={applyCompanyUpdate}
                    />
                  </div>
                  <div className="mt-5">
                    <CompanyContacts
                      company={company}
                      onUpdated={applyCompanyUpdate}
                    />
                  </div>
                  <div className="mt-5">
                    <CompanyWebsites
                      company={company}
                      onUpdated={applyCompanyUpdate}
                    />
                  </div>
                  <div className="mt-5">
                    <CompanyAddresses
                      company={company}
                      onUpdated={applyCompanyUpdate}
                    />
                  </div>
                  <div className="mt-5">
                    <CompanyBusinessClassifications
                      company={company}
                      onUpdated={applyCompanyUpdate}
                    />
                  </div>
                  <div className="mt-5">
                    <ConnectedRecords
                      company={company}
                      companyId={id}
                      onDisconnected={applyCompanyUpdate}
                    />
                  </div>
                </>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
