import { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { ArrowLeft, Check, ExternalLink, LoaderCircle } from 'lucide-react';
import { Link } from 'wouter';
import type { Company } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';

const companySchema = z.object({
  legalName: z.string().trim().min(1, 'Legal name is required.'),
  dbaName: z.string().trim().optional(),
  streetAddress: z.string().trim().optional(),
  city: z.string().trim().optional(),
  state: z.string().trim().length(2, 'Use the two-letter state abbreviation.').transform((value) => value.toUpperCase()).or(z.literal('')),
  zipCode: z.string().trim().optional(),
  phone: z.string().trim().optional(),
  email: z.string().trim().email('Enter a valid email address.').or(z.literal('')).optional(),
  website: z.string().trim().url('Enter a valid URL.').or(z.literal('')).optional(),
  contactName: z.string().trim().optional(),
  naicsCode: z.string().trim().optional(),
  naicsDescription: z.string().trim().optional(),
  notes: z.string().trim().optional(),
});

export type CompanyFormValues = z.input<typeof companySchema>;

type CompanyFormProps = {
  company?: Company;
  isSaving: boolean;
  onSubmit: (values: CompanyFormValues) => void;
};

const inputClass = 'h-11 rounded-md border-input bg-background/55 px-3.5 shadow-none placeholder:text-muted-foreground/60 focus-visible:ring-2 focus-visible:ring-ring';

export function CompanyForm({ company, isSaving, onSubmit }: CompanyFormProps) {
  const form = useForm<CompanyFormValues>({
    resolver: zodResolver(companySchema),
    defaultValues: {
      legalName: '',
      dbaName: '',
      streetAddress: '',
      city: '',
      state: '',
      zipCode: '',
      phone: '',
      email: '',
      website: '',
      contactName: '',
      naicsCode: '',
      naicsDescription: '',
      notes: '',
    },
  });

  useEffect(() => {
    if (company) {
      form.reset({
        legalName: company.legalName,
        dbaName: company.dbaName ?? '',
        streetAddress: company.streetAddress ?? '',
        city: company.city ?? '',
        state: company.state ?? '',
        zipCode: company.zipCode ?? '',
        phone: company.phone ?? '',
        email: company.email ?? '',
        website: company.website ?? '',
        contactName: company.contactName ?? '',
        naicsCode: company.naicsCode ?? '',
        naicsDescription: company.naicsDescription ?? '',
        notes: company.notes ?? '',
      });
    }
  }, [company, form]);

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-7" data-testid="form-company">
        <section className="rounded-lg border border-border bg-card p-5 shadow-xs sm:p-7">
          <div className="mb-6 flex items-start justify-between gap-4">
            <div>
              <p className="font-mono text-[10px] uppercase tracking-[0.17em] text-primary/70">Normalized identity</p>
              <h2 className="mt-1 font-serif text-[24px] tracking-[-0.025em]">Company details</h2>
              <p className="mt-1 text-xs text-muted-foreground">Capture the identity your team has decided represents this business.</p>
            </div>
            <span className="rounded-full bg-accent/30 px-2.5 py-1 font-mono text-[9px] uppercase tracking-[0.12em] text-primary">Required</span>
          </div>
          <div className="grid gap-5 md:grid-cols-2">
            <FormField control={form.control} name="legalName" render={({ field }) => (
              <FormItem className="md:col-span-2">
                <FormLabel className="text-xs font-semibold text-foreground">Company / legal name <span className="text-destructive">*</span></FormLabel>
                <FormControl><Input {...field} className={inputClass} placeholder="e.g. Acme Construction, Inc." data-testid="input-company-legal-name" /></FormControl>
                <FormMessage />
              </FormItem>
            )} />
            <FormField control={form.control} name="dbaName" render={({ field }) => (
              <FormItem>
                <FormLabel className="text-xs font-semibold text-foreground">DBA / trade name</FormLabel>
                <FormControl><Input {...field} value={field.value ?? ''} className={inputClass} placeholder="Name used in the field" data-testid="input-company-dba-name" /></FormControl>
                <FormMessage />
              </FormItem>
            )} />
            <FormField control={form.control} name="contactName" render={({ field }) => (
              <FormItem>
                <FormLabel className="text-xs font-semibold text-foreground">Contact name</FormLabel>
                <FormControl><Input {...field} value={field.value ?? ''} className={inputClass} placeholder="Primary business contact" data-testid="input-company-contact-name" /></FormControl>
                <FormMessage />
              </FormItem>
            )} />
          </div>
        </section>

        <section className="rounded-lg border border-border bg-card p-5 shadow-xs sm:p-7">
          <div className="mb-6">
            <p className="font-mono text-[10px] uppercase tracking-[0.17em] text-primary/70">Location</p>
            <h2 className="mt-1 font-serif text-[24px] tracking-[-0.025em]">Business address</h2>
          </div>
          <div className="grid gap-5 md:grid-cols-2">
            <FormField control={form.control} name="streetAddress" render={({ field }) => (
              <FormItem className="md:col-span-2">
                <FormLabel className="text-xs font-semibold text-foreground">Street address</FormLabel>
                <FormControl><Input {...field} value={field.value ?? ''} className={inputClass} placeholder="123 Main Street" data-testid="input-company-street-address" /></FormControl>
                <FormMessage />
              </FormItem>
            )} />
            <FormField control={form.control} name="city" render={({ field }) => (
              <FormItem>
                <FormLabel className="text-xs font-semibold text-foreground">City</FormLabel>
                <FormControl><Input {...field} value={field.value ?? ''} className={inputClass} placeholder="Portland" data-testid="input-company-city" /></FormControl>
                <FormMessage />
              </FormItem>
            )} />
            <div className="grid grid-cols-[1fr_120px] gap-4">
              <FormField control={form.control} name="state" render={({ field }) => (
                <FormItem>
                  <FormLabel className="text-xs font-semibold text-foreground">State</FormLabel>
                  <FormControl><Input {...field} value={field.value ?? ''} maxLength={2} className={`${inputClass} uppercase`} placeholder="OR" data-testid="input-company-state" /></FormControl>
                  <FormMessage />
                </FormItem>
              )} />
              <FormField control={form.control} name="zipCode" render={({ field }) => (
                <FormItem>
                  <FormLabel className="text-xs font-semibold text-foreground">ZIP</FormLabel>
                  <FormControl><Input {...field} value={field.value ?? ''} className={inputClass} placeholder="97205" data-testid="input-company-zip" /></FormControl>
                  <FormMessage />
                </FormItem>
              )} />
            </div>
          </div>
        </section>

        <section className="rounded-lg border border-border bg-card p-5 shadow-xs sm:p-7">
          <div className="mb-6">
            <p className="font-mono text-[10px] uppercase tracking-[0.17em] text-primary/70">Contact & classification</p>
            <h2 className="mt-1 font-serif text-[24px] tracking-[-0.025em]">Reference fields</h2>
          </div>
          <div className="grid gap-5 md:grid-cols-2">
            <FormField control={form.control} name="phone" render={({ field }) => (
              <FormItem>
                <FormLabel className="text-xs font-semibold text-foreground">Phone</FormLabel>
                <FormControl><Input {...field} value={field.value ?? ''} type="tel" className={inputClass} placeholder="(503) 555-0142" data-testid="input-company-phone" /></FormControl>
                <FormMessage />
              </FormItem>
            )} />
            <FormField control={form.control} name="email" render={({ field }) => (
              <FormItem>
                <FormLabel className="text-xs font-semibold text-foreground">Email</FormLabel>
                <FormControl><Input {...field} value={field.value ?? ''} type="email" className={inputClass} placeholder="office@example.com" data-testid="input-company-email" /></FormControl>
                <FormMessage />
              </FormItem>
            )} />
            <FormField control={form.control} name="website" render={({ field }) => (
              <FormItem className="md:col-span-2">
                <FormLabel className="text-xs font-semibold text-foreground">Website</FormLabel>
                <FormControl><div className="relative"><ExternalLink size={15} className="pointer-events-none absolute left-3.5 top-3 text-muted-foreground" /><Input {...field} value={field.value ?? ''} className={`${inputClass} pl-10`} placeholder="https://www.example.com" data-testid="input-company-website" /></div></FormControl>
                <FormMessage />
              </FormItem>
            )} />
            <FormField control={form.control} name="naicsCode" render={({ field }) => (
              <FormItem>
                <FormLabel className="text-xs font-semibold text-foreground">NAICS code</FormLabel>
                <FormControl><Input {...field} value={field.value ?? ''} className={inputClass} placeholder="236220" data-testid="input-company-naics-code" /></FormControl>
                <FormMessage />
              </FormItem>
            )} />
            <FormField control={form.control} name="naicsDescription" render={({ field }) => (
              <FormItem>
                <FormLabel className="text-xs font-semibold text-foreground">NAICS description</FormLabel>
                <FormControl><Input {...field} value={field.value ?? ''} className={inputClass} placeholder="Commercial building construction" data-testid="input-company-naics-description" /></FormControl>
                <FormMessage />
              </FormItem>
            )} />
          </div>
        </section>

        <section className="rounded-lg border border-border bg-card p-5 shadow-xs sm:p-7">
          <div className="mb-6">
            <p className="font-mono text-[10px] uppercase tracking-[0.17em] text-primary/70">Working context</p>
            <h2 className="mt-1 font-serif text-[24px] tracking-[-0.025em]">Notes</h2>
          </div>
          <FormField control={form.control} name="notes" render={({ field }) => (
            <FormItem>
              <FormLabel className="text-xs font-semibold text-foreground">Internal notes</FormLabel>
              <FormControl><Textarea {...field} value={field.value ?? ''} className="min-h-[112px] resize-y rounded-md border-input bg-background/55 px-3.5 py-3 shadow-none placeholder:text-muted-foreground/60 focus-visible:ring-2 focus-visible:ring-ring" placeholder="Capture useful context for the team..." data-testid="input-company-notes" /></FormControl>
              <FormDescription className="text-[11px]">Visible only to the Insurance Data team.</FormDescription>
              <FormMessage />
            </FormItem>
          )} />
        </section>

        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
          <Link href={company ? `/companies/${company.id}` : '/companies'} className="inline-flex min-h-10 items-center justify-center gap-2 rounded-md px-3 text-sm text-muted-foreground hover:bg-muted hover:text-foreground" data-testid="link-company-form-cancel">
            <ArrowLeft size={15} /> Cancel
          </Link>
          <Button type="submit" disabled={isSaving} className="min-h-11 rounded-md px-5" data-testid="button-save-company">
            {isSaving ? <LoaderCircle size={16} className="animate-spin" /> : <Check size={16} />}
            {isSaving ? 'Saving record…' : company ? 'Save changes' : 'Add company'}
          </Button>
        </div>
      </form>
    </Form>
  );
}