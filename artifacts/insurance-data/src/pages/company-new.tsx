import { useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AlertCircle, ArrowLeft } from "lucide-react";
import { Link, useLocation } from "wouter";
import {
  getListCompaniesQueryKey,
  getListReturnedBusinessRecordsQueryKey,
  getListVendorWorkingListQueryKey,
  useConnectCompanyReturnedBusinessRecord,
  useCreateCompany,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { CompanyForm, type CompanyFormValues } from "@/components/company-form";
import { HelpTooltip } from "@/components/help-tooltip";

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

export default function CompanyNew() {
  const [, setLocation] = useLocation();
  const queryClient = useQueryClient();
  const createCompany = useCreateCompany();
  const connectRecord = useConnectCompanyReturnedBusinessRecord();
  const returnedBusinessRecordId = new URLSearchParams(window.location.search).get(
    "returnedBusinessRecordId",
  );
  const mutateRef = useRef(createCompany.mutate);
  mutateRef.current = createCompany.mutate;

  const handleSubmit = (values: CompanyFormValues) => {
    mutateRef.current(
      { data: companyPayload(values) },
      {
        onSuccess: (company) => {
          queryClient.invalidateQueries({
            queryKey: getListCompaniesQueryKey(),
          });
          if (returnedBusinessRecordId) {
            connectRecord.mutate(
              {
                id: company.id,
                data: { returnedBusinessRecordId },
              },
              {
                onSuccess: () => {
                  queryClient.invalidateQueries({
                    queryKey: getListReturnedBusinessRecordsQueryKey(),
                  });
                  queryClient.invalidateQueries({
                    queryKey: getListVendorWorkingListQueryKey(),
                  });
                  setLocation(`/companies/${company.id}`);
                },
              },
            );
          } else {
            setLocation(`/companies/${company.id}`);
          }
        },
      },
    );
  };

  return (
    <div >
      <div >
        <Link
          href="/companies"
          className="inline-flex items-center gap-2 text-xs text-[#666666] hover:text-[#111111]"
          data-testid="link-back-companies-new"
        >
          <ArrowLeft size={14} />  Back to vendors
                          </Link>
        <div className="mt-8 animate-rise-in">
          <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">
            Normalized business directory
          </p>
          <div className="mt-2 flex items-center gap-2 flex-wrap min-w-0">
<h1
                              className="font-sans text-[24px] font-semibold text-[#111111]"
                              data-testid="heading-add-company"
                            >

                                                    Add vendor
                                                  </h1>
<HelpTooltip ariaLabel="More info about add vendor">Create a permanent identity record first. Vendor Lists
                                                    are connected separately by an operator decision.
                                                  </HelpTooltip>
</div>

        </div>
        <div className="mt-8">
          <CompanyForm
            isSaving={createCompany.isPending || connectRecord.isPending}
            onSubmit={handleSubmit}
          />
          {(createCompany.isError || connectRecord.isError) && (
            <div
              className="mt-4 flex items-center gap-2 rounded-md border border-destructive/25 bg-destructive/5 px-4 py-3 text-sm text-destructive"
              data-testid="error-create-company"
            >
              <AlertCircle size={16} />{" "}
              {connectRecord.isError
                ? "The vendor was created, but the returned record could not be connected. Open the vendor to connect it manually."
                : "We couldn’t save this vendor. Check the details and try again."}
                                      </div>
          )}
        </div>
        <div className="mt-7 flex items-center justify-between text-[11px] text-[#666666]">
          <span>
            Fields marked with <span className="text-destructive">*</span> are
            required.
          </span>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setLocation("/companies")}
            data-testid="button-cancel-new-company"
          >
            Cancel
          </Button>
        </div>
      </div>
    </div>
  );
}
