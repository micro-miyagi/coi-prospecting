import { useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AlertCircle, ArrowLeft } from "lucide-react";
import { Link, useLocation } from "wouter";
import {
  getListCompaniesQueryKey,
  useCreateCompany,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { CompanyForm, type CompanyFormValues } from "@/components/company-form";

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
          setLocation(`/companies/${company.id}`);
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
          <ArrowLeft size={14} /> Back to companies
        </Link>
        <div className="mt-8 animate-rise-in">
          <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">
            Normalized business directory
          </p>
          <h1
            className="mt-2 font-sans text-[24px] font-semibold text-[#111111]"
            data-testid="heading-add-company"
          >
            Add company
          </h1>
          <p className="mt-3 max-w-[610px] text-[14px] text-[#666666]">
            Create a permanent identity record first. Returned Business Records
            are connected separately by an operator decision.
          </p>
        </div>
        <div className="mt-8">
          <CompanyForm
            isSaving={createCompany.isPending}
            onSubmit={handleSubmit}
          />
          {createCompany.isError && (
            <div
              className="mt-4 flex items-center gap-2 rounded-md border border-destructive/25 bg-destructive/5 px-4 py-3 text-sm text-destructive"
              data-testid="error-create-company"
            >
              <AlertCircle size={16} /> We couldn’t save this company. Check the
              details and try again.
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
