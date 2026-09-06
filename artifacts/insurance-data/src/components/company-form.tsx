import { useEffect } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { ArrowLeft, Check, LoaderCircle } from "lucide-react";
import { Link } from "wouter";
import type { Company } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

const companySchema = z.object({
  legalName: z.string().trim().min(1, "Company name is required."),
  notes: z.string().trim().optional(),
});

export type CompanyFormValues = z.input<typeof companySchema>;

type CompanyFormProps = {
  company?: Company;
  isSaving: boolean;
  onSubmit: (values: CompanyFormValues) => void;
};

const inputClass =
  "h-11 rounded-md border-[#DDDDDD] bg-[#FFFFFF] px-3.5 shadow-none placeholder:text-[#666666]/60 focus-visible:ring-0 focus-visible:border-[#111111] focus-visible:ring-transparent";

export function CompanyForm({ company, isSaving, onSubmit }: CompanyFormProps) {
  const form = useForm<CompanyFormValues>({
    resolver: zodResolver(companySchema),
    defaultValues: {
      legalName: "",
      notes: "",
    },
  });

  useEffect(() => {
    if (company) {
      form.reset({
        legalName: company.legalName,
        notes: company.notes ?? "",
      });
    }
  }, [company, form]);

  return (
    <Form {...form}>
      <form
        onSubmit={form.handleSubmit(onSubmit)}
        className="space-y-7"
        data-testid="form-company"
      >
        <section className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-5 shadow-none sm:p-7">
          <div className="mb-6 flex items-start justify-between gap-4">
            <div>
              <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">
                Normalized identity
              </p>
              <h2 className="mt-1 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">

                                              Vendor details
                                            </h2>
              <p className="mt-1 text-xs text-[#666666]">
                Capture the identity your team has decided represents this
                business.
              </p>
            </div>
            <span className="rounded-[6px] bg-[#FFFFFF] px-2.5 py-1 font-sans text-[9px] uppercase tracking-[0.12em] text-[#111111]">
              Required
            </span>
          </div>
          <div className="grid gap-5 md:grid-cols-2">
            <FormField
              control={form.control}
              name="legalName"
              render={({ field }) => (
                <FormItem className="md:col-span-2">
                  <FormLabel className="text-xs font-semibold text-[#111111]">

                                              Vendor Name <span className="text-destructive">*</span>
                  </FormLabel>
                  <FormControl>
                    <Input
                      {...field}
                      className={inputClass}
                      placeholder="e.g. Acme Construction, Inc."
                      data-testid="input-company-legal-name"
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </div>
        </section>

        <section className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-5 shadow-none sm:p-7">
          <div className="mb-6">
            <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">
              Working context
            </p>
            <h2 className="mt-1 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">
              Notes
            </h2>
          </div>
          <FormField
            control={form.control}
            name="notes"
            render={({ field }) => (
              <FormItem>
                <FormLabel className="text-xs font-semibold text-[#111111]">
                  Internal notes
                </FormLabel>
                <FormControl>
                  <Textarea
                    {...field}
                    value={field.value ?? ""}
                    className="min-h-[112px] resize-y rounded-md border-[#DDDDDD] bg-[#FFFFFF] px-3.5 py-3 shadow-none placeholder:text-[#666666]/60 focus-visible:ring-0 focus-visible:border-[#111111] focus-visible:ring-transparent"
                    placeholder="Capture useful context for the team..."
                    data-testid="input-company-notes"
                  />
                </FormControl>
                <FormDescription className="text-[11px]">
                  Visible only to the Insurance Data team.
                </FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />
        </section>

        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
          <Link
            href={company ? `/companies/${company.id}` : "/companies"}
            className="inline-flex min-h-10 items-center justify-center gap-2 rounded-md px-3 text-sm text-[#666666] hover:bg-muted hover:text-[#111111]"
            data-testid="link-company-form-cancel"
          >
            <ArrowLeft size={15} /> Cancel
          </Link>
          <Button
            type="submit"
            disabled={isSaving}
            className="min-h-11 rounded-md px-5"
            data-testid="button-save-company"
          >
            {isSaving ? (
              <LoaderCircle size={16} className="animate-spin" />
            ) : (
              <Check size={16} />
            )}
            {isSaving
              ? "Saving record…"
              : company
                ? "Save changes"
                : 'Add vendor'}
          </Button>
        </div>
      </form>
    </Form>
  );
}
