import { useMemo, useState } from "react";
import { ArrowUpRight, Link2, Plus, Search } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import {
  getListReturnedBusinessRecordsQueryKey,
  getListVendorWorkingListQueryKey,
  useListVendorWorkingList,
  useUpdateCompany,
  useUpdateReturnedBusinessRecord,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { HelpTooltip } from "@/components/help-tooltip";

export default function CompaniesList() {
  const queryClient = useQueryClient();
  const [query, setQuery] = useState("");
  const [showExcluded, setShowExcluded] = useState(false);
  const params = showExcluded ? { excluded: true } : undefined;
  const { data, isLoading, isError, refetch } = useListVendorWorkingList(params);
  const updateRecord = useUpdateReturnedBusinessRecord();
  const updateCompany = useUpdateCompany();
  const list = data ?? [];
  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return list;
    return list.filter((item) => {
      const companyText = item.company
        ? `${item.company.legalName} ${item.company.alternateNames.map((name) => name.name).join(" ")} ${item.company.city ?? ""} ${item.company.state ?? ""}`
        : "";
      const recordText = item.returnedBusinessRecords
        .map((record) => `${record.businessName} ${record.vendorNumber ?? ""} ${record.publicEntity.officialName} ${record.recordsRequest.shortTitle} ${record.id}`)
        .join(" ");
      return `${item.id} ${companyText} ${recordText}`.toLowerCase().includes(term);
    });
  }, [list, query]);
  const recordCount = list.reduce(
    (total, item) => total + item.returnedBusinessRecords.length,
    0,
  );

  const setExcluded = (recordId: string, excluded: boolean) => {
    updateRecord.mutate(
      {
        id: recordId,
        data: { excludedAt: excluded ? new Date().toISOString() : null },
      },
      {
        onSuccess: () => {
          queryClient.invalidateQueries({
            queryKey: getListVendorWorkingListQueryKey(),
          });
          queryClient.invalidateQueries({
            queryKey: getListReturnedBusinessRecordsQueryKey(),
          });
        },
      },
    );
  };
  const setCompanyExcluded = (companyId: string, excluded: boolean) => {
    updateCompany.mutate(
      {
        id: companyId,
        data: { excludedAt: excluded ? new Date().toISOString() : null },
      },
      {
        onSuccess: () => {
          queryClient.invalidateQueries({
            queryKey: getListVendorWorkingListQueryKey(),
          });
        },
      },
    );
  };

  return (
    <div>
      <div className="animate-rise-in">
        <div className="flex flex-col justify-between gap-6 lg:flex-row lg:items-end">
          <div>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <h1 className="font-sans text-[24px] font-semibold text-[#111111]" data-testid="heading-companies">
                Businesses
              </h1>
              <HelpTooltip ariaLabel="More info about vendors">
                Normalized vendors and approved returned business records. Records
                are grouped only by explicit operator connections, never by name.
              </HelpTooltip>
            </div>
          </div>
          <div className="flex gap-2">
            <Button
              variant="outline"
              onClick={() => setShowExcluded((value) => !value)}
              data-testid="button-toggle-excluded-vendors"
            >
              {showExcluded ? "View active vendors" : "View excluded"}
            </Button>
            <Button asChild>
              <Link href="/companies/new" data-testid="link-add-company">
                <Plus size={16} /> Add vendor
              </Link>
            </Button>
          </div>
        </div>
      </div>
      <div className="mt-9 grid gap-3 border-y border-[#DDDDDD] py-4 sm:grid-cols-2 sm:gap-0 sm:divide-x">
        <div className="px-1 sm:px-5 sm:first:pl-0">
          <p className="text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">
            {showExcluded ? "Excluded groups" : "Businesses"}
          </p>
          <p className="mt-1 text-[24px] font-semibold" data-testid="text-total-companies">
            {isLoading ? "—" : list.length}
          </p>
        </div>
        <div className="px-1 sm:px-5">
          <p className="text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">
            Returned records
          </p>
          <p className="mt-1 text-[24px] font-semibold" data-testid="text-connected-returned-records">
            {isLoading ? "—" : recordCount}
          </p>
        </div>
      </div>
      <div className="mt-7">
        <div className="relative w-full lg:max-w-[560px]">
          <Search size={16} className="pointer-events-none absolute left-3.5 top-3 text-[#666666]" />
          <Input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="h-10 border-[#DDDDDD] pl-10"
            placeholder="Search vendor, returned name, custodian, vendor number or ID"
            data-testid="input-search-companies"
          />
        </div>
      </div>
      <div className="mt-4">
        {isLoading ? (
          <div className="space-y-2" data-testid="loading-companies">
            {[1, 2, 3].map((item) => <div key={item} className="h-24 animate-pulse rounded-md bg-muted" />)}
          </div>
        ) : isError ? (
          <div className="rounded-md border border-destructive/25 px-6 py-12 text-center" data-testid="error-companies">
            <p className="font-semibold">Vendors unavailable</p>
            <Button variant="outline" className="mt-4" onClick={() => refetch()} data-testid="button-retry-companies">Try again</Button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="rounded-md border border-dashed border-[#DDDDDD] px-6 py-14 text-center" data-testid="empty-companies">
            <p className="text-sm text-[#666666]">
              {showExcluded ? "No excluded entries." : query ? "No vendors match that search." : "No vendors or approved returned records yet."}
            </p>
          </div>
        ) : (
          <div className="overflow-hidden rounded-md border border-[#DDDDDD]" data-testid="list-companies">
            {filtered.map((item) => (
              <div key={`${item.kind}-${item.id}`} className="border-b border-[#DDDDDD] p-5 last:border-b-0" data-testid={`row-vendor-${item.id}`}>
                {item.company ? (
                  <div className="flex items-center justify-between gap-4">
                    <Link href={`/companies/${item.company.id}`} className="group flex min-w-0 items-center gap-3" data-testid={`row-company-${item.company.id}`}>
                      <div className="min-w-0">
                        <p className="truncate font-semibold">{item.company.legalName}</p>
                        <p className="mt-1 text-[10px] text-[#666666]">{item.company.id}</p>
                      </div>
                      <ArrowUpRight size={15} className="shrink-0 text-[#666666]" />
                    </Link>
                    {(!showExcluded || item.company.excludedAt !== null) && (
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={updateCompany.isPending}
                        onClick={() => setCompanyExcluded(item.company!.id, !showExcluded)}
                        data-testid={`${showExcluded ? "button-restore" : "button-exclude"}-company-${item.company.id}`}
                      >
                        {showExcluded ? "Restore" : "Exclude"}
                      </Button>
                    )}
                  </div>
                ) : (
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-[#666666]">Unlinked returned record</p>
                )}
                <div className={item.company ? "mt-4 border-l-2 border-[#DDDDDD] pl-4" : "mt-2"}>
                  {item.returnedBusinessRecords.map((record) => (
                    <div key={record.id} className="flex flex-col justify-between gap-3 py-2 sm:flex-row sm:items-center" data-testid={`row-returned-business-record-${record.id}`}>
                      <Link href={`/returned-business-records/${record.id}`} className="group min-w-0" data-testid={`link-returned-business-record-${record.id}`}>
                        <p className="truncate text-sm font-semibold">{record.businessName}</p>
                        <p className="mt-1 text-xs text-[#666666]">
                          {record.publicEntity.officialName}
                          {record.vendorNumber ? ` · Vendor #${record.vendorNumber}` : ""}
                        </p>
                      </Link>
                      {!item.company && (
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={updateRecord.isPending}
                          onClick={() => setExcluded(record.id, !showExcluded)}
                          data-testid={`${showExcluded ? "button-restore" : "button-exclude"}-returned-business-record-${record.id}`}
                        >
                          {showExcluded ? "Restore" : "Exclude"}
                        </Button>
                      )}
                      {item.company && showExcluded && item.company.excludedAt === null && (
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={updateRecord.isPending}
                          onClick={() => setExcluded(record.id, false)}
                          data-testid={`button-restore-returned-business-record-${record.id}`}
                        >
                          Restore record
                        </Button>
                      )}
                    </div>
                  ))}
                  {!item.company && (
                    <p className="mt-2 flex items-center gap-1 text-xs text-[#666666]">
                      <Link2 size={12} /> Open the record to create or connect a vendor.
                    </p>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
        {(updateRecord.isError || updateCompany.isError) && (
          <p className="mt-3 text-sm text-destructive" data-testid="error-exclude-returned-business-record">
            The visibility change could not be saved.
          </p>
        )}
      </div>
    </div>
  );
}