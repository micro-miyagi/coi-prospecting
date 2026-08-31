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
    website: nullable(values.website),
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
    <div className="app-grid min-h-[100dvh]">
      <div className="mx-auto max-w-[980px] px-5 py-8 sm:px-8 lg:py-11">
        <Link
          href="/companies"
          className="inline-flex items-center gap-2 text-xs text-muted-foreground hover:text-foreground"
          data-testid="link-back-companies-new"
        >
          <ArrowLeft size={14} /> Back to companies
        </Link>
        <div className="mt-8 animate-rise-in">
          <p className="font-mono text-[10px] uppercase tracking-[0.17em] text-primary/70">
            Normalized business directory
          </p>
          <h1
            className="mt-2 font-serif text-[clamp(2.1rem,5vw,3.3rem)] leading-none tracking-[-0.045em]"
            data-testid="heading-add-company"
          >
            Add company
          </h1>
          <p className="mt-3 max-w-[610px] text-sm leading-6 text-muted-foreground">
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
        <div className="mt-7 flex items-center justify-between text-[11px] text-muted-foreground">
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
