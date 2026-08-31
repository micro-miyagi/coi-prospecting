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
  ExternalLink,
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
    website: nullable(values.website),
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
        <div className="h-52 rounded-lg bg-muted" />
        <div className="h-52 rounded-lg bg-muted" />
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
          className="rounded-lg border border-border bg-card p-6 shadow-xs sm:p-7"
          data-testid="card-company-overview"
        >
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="font-mono text-[10px] uppercase tracking-[0.15em] text-primary/70">
                Normalized identity
              </p>
              <h2
                className="mt-2 font-serif text-[29px] leading-tight tracking-[-0.035em]"
                data-testid="text-company-name"
              >
                {company.legalName}
              </h2>
            </div>
            <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-chart-3/25 bg-chart-3/10 px-2.5 py-1 font-mono text-[9px] uppercase tracking-[0.1em] text-chart-3">
              <CheckCircle2 size={12} /> Active
            </span>
          </div>
          <p className="mt-8 border-t border-border/75 pt-5 text-sm text-muted-foreground">
            Representative contact details are managed in Contact Records below.
          </p>
        </section>
        <section
          className="rounded-lg border border-border bg-card p-6 shadow-xs sm:p-7"
          data-testid="card-company-evidence-summary"
        >
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="font-mono text-[10px] uppercase tracking-[0.15em] text-primary/70">
                Source evidence
              </p>
              <h2 className="mt-2 font-serif text-[24px] tracking-[-0.03em]">
                Connected records
              </h2>
            </div>
            <Link2 size={18} className="text-muted-foreground" />
          </div>
          <div className="mt-7 border-t border-border/75 pt-5">
            <p
              className="font-serif text-4xl tracking-[-0.04em]"
              data-testid="text-company-connected-count"
            >
              {company.returnedBusinessRecordCount}
            </p>
            <p className="mt-2 text-sm text-muted-foreground">
              {company.returnedBusinessRecordCount === 1
                ? "Returned Business Record"
                : "Returned Business Records"}{" "}
              manually connected to this identity.
            </p>
            <p className="mt-5 text-xs leading-5 text-muted-foreground">
              Connections are operator decisions. The original returned records,
              requests, entities, files, and COI evidence remain separate
              records.
            </p>
          </div>
        </section>
      </div>
      <section
        className="rounded-lg border border-border bg-card p-6 shadow-xs sm:p-7"
        data-testid="card-company-reference"
      >
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.15em] text-primary/70">
              Reference
            </p>
            <h2 className="mt-2 font-serif text-[24px] tracking-[-0.03em]">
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
        <div className="mt-6 grid gap-5 border-t border-border/75 pt-5 sm:grid-cols-2">
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">
              Permanent ID
            </p>
            <p
              className="mt-2 break-all font-mono text-xs text-foreground"
              data-testid="text-company-permanent-id"
            >
              {company.id}
            </p>
          </div>
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">
              Added
            </p>
            <p
              className="mt-2 flex items-center gap-2 text-sm"
              data-testid="text-company-created-at"
            >
              <CalendarDays size={14} className="text-primary/70" />
              {dateLabel(company.createdAt)}
            </p>
          </div>
          <div className="sm:col-span-2">
            <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">
              Website
            </p>
            {company.website ? (
              <a
                href={company.website}
                target="_blank"
                rel="noreferrer"
                className="mt-2 inline-flex items-center gap-2 break-all text-sm text-primary underline-offset-4 hover:underline"
                data-testid="link-company-website"
              >
                {company.website}
                <ExternalLink size={13} />
              </a>
            ) : (
              <p className="mt-2 text-sm italic text-muted-foreground">
                No website listed
              </p>
            )}
          </div>
          {company.notes && (
            <div className="sm:col-span-2">
              <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">
                Internal notes
              </p>
              <p
                className="mt-2 whitespace-pre-wrap text-sm leading-6 text-foreground/80"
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
      className="rounded-lg border border-border bg-card p-6 shadow-xs sm:p-7"
      data-testid="card-company-alternate-names"
    >
      <div className="flex flex-col justify-between gap-5 sm:flex-row sm:items-start">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.15em] text-primary/70">
            Known identities
          </p>
          <h2 className="mt-2 font-serif text-[24px] tracking-[-0.03em]">
            DBA / Alternate Names
          </h2>
          <p className="mt-1 max-w-[640px] text-xs leading-5 text-muted-foreground">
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
      <div className="mt-6 border-t border-border/75 pt-5">
        {company.alternateNames.length === 0 ? (
          <div
            className="rounded-md border border-dashed border-border bg-muted/15 px-5 py-9 text-center"
            data-testid="empty-company-alternate-names"
          >
            <Building2 size={20} className="mx-auto text-muted-foreground" />
            <p className="mt-3 text-sm font-semibold">
              No alternate names recorded
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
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
                        className="gap-2 text-muted-foreground"
                        onClick={() => startEditing(alternateName)}
                        data-testid={`button-edit-company-alternate-name-${alternateName.id}`}
                      >
                        <PencilLine size={14} /> Edit
                      </Button>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="text-muted-foreground hover:text-destructive"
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
      className="rounded-lg border border-border bg-card p-6 shadow-xs sm:p-7"
      data-testid="card-company-connected-records"
    >
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.15em] text-primary/70">
            Manual connections
          </p>
          <h2 className="mt-2 font-serif text-[24px] tracking-[-0.03em]">
            Returned Business Records
          </h2>
          <p className="mt-1 max-w-[680px] text-xs leading-5 text-muted-foreground">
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
      <div className="mt-6 border-t border-border/75 pt-5">
        {company.returnedBusinessRecords.length === 0 ? (
          <div
            className="rounded-md border border-dashed border-border bg-muted/15 px-5 py-10 text-center"
            data-testid="empty-company-connected-records"
          >
            <Link2 size={20} className="mx-auto text-muted-foreground" />
            <p className="mt-3 text-sm font-semibold">
              No returned records connected
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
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
                        className="group inline-flex items-center gap-2 text-sm font-semibold text-foreground hover:text-primary"
                        data-testid={`link-company-returned-record-${record.id}`}
                      >
                        {record.businessName}
                        <ArrowUpRight
                          size={13}
                          className="text-muted-foreground group-hover:text-primary"
                        />
                      </Link>
                      <span className="font-mono text-[10px] text-muted-foreground">
                        {record.id}
                      </span>
                    </div>
                    <div className="mt-3 flex flex-wrap gap-x-4 gap-y-2 text-xs text-muted-foreground">
                      <Link
                        href={`/public-entities/${record.publicEntity.id}`}
                        className="inline-flex items-center gap-1.5 text-primary underline-offset-4 hover:underline"
                        data-testid={`link-company-public-entity-${record.id}`}
                      >
                        <Building2 size={13} />{" "}
                        {record.publicEntity.officialName}
                      </Link>
                      <Link
                        href={`/records-requests/${record.recordsRequest.id}`}
                        className="inline-flex items-center gap-1.5 text-primary underline-offset-4 hover:underline"
                        data-testid={`link-company-records-request-${record.id}`}
                      >
                        <ArrowUpRight size={13} />{" "}
                        {record.recordsRequest.shortTitle}
                      </Link>
                      {record.delivery && (
                        <Link
                          href={`/deliveries/${record.delivery.id}`}
                          className="inline-flex items-center gap-1.5 text-primary underline-offset-4 hover:underline"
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
                    className="shrink-0 gap-2 self-start text-muted-foreground hover:text-destructive"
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
                <div className="mt-4 flex flex-col gap-3 border-l-2 border-border pl-4 text-xs lg:ml-1">
                  <div>
                    <p className="font-mono text-[9px] uppercase tracking-[0.12em] text-muted-foreground">
                      Source file
                    </p>
                    {record.sourceFile && record.delivery ? (
                      <a
                        href={getDownloadSourceFileUrl(
                          record.delivery.id,
                          record.sourceFile.id,
                        )}
                        download={record.sourceFile.originalFilename}
                        className="mt-1 inline-flex items-center gap-1.5 text-primary underline-offset-4 hover:underline"
                        data-testid={`download-company-source-file-${record.id}`}
                      >
                        <Download size={13} />{" "}
                        {record.sourceFile.originalFilename}
                      </a>
                    ) : (
                      <p className="mt-1 italic text-muted-foreground">
                        No source file linked
                      </p>
                    )}
                  </div>
                  <div>
                    <p className="font-mono text-[9px] uppercase tracking-[0.12em] text-muted-foreground">
                      COI records
                    </p>
                    {record.coiRecords.length > 0 ? (
                      <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
                        {record.coiRecords.map((coi) => (
                          <Link
                            key={coi.id}
                            href={`/coi-records/${coi.id}`}
                            className="inline-flex items-center gap-1.5 text-primary underline-offset-4 hover:underline"
                            data-testid={`link-company-coi-record-${coi.id}`}
                          >
                            {coi.insuredName}
                            <ArrowUpRight size={12} />
                          </Link>
                        ))}
                      </div>
                    ) : (
                      <p className="mt-1 italic text-muted-foreground">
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
    <div className="app-grid min-h-[100dvh]">
      <div className="mx-auto max-w-[1180px] px-5 py-8 sm:px-8 lg:px-12 lg:py-11">
        <div className="flex items-center justify-between gap-3">
          <Link
            href="/companies"
            className="inline-flex items-center gap-2 text-xs text-muted-foreground hover:text-foreground"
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
            className="mt-12 rounded-lg border border-destructive/25 bg-card px-6 py-14 text-center"
            data-testid="error-company-detail"
          >
            <h1 className="font-serif text-2xl">Company unavailable</h1>
            <p className="mt-2 text-sm text-muted-foreground">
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
              <p className="font-mono text-[10px] uppercase tracking-[0.17em] text-primary/70">
                Company record
              </p>
              <h1
                className="mt-2 font-serif text-[clamp(2.2rem,5vw,3.5rem)] leading-none tracking-[-0.045em]"
                data-testid="heading-company-detail"
              >
                {editing ? "Edit company" : company.legalName}
              </h1>
              <p className="mt-3 max-w-[720px] text-sm leading-6 text-muted-foreground">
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
