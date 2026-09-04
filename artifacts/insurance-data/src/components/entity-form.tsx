import { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { ArrowLeft, Check, ExternalLink, LoaderCircle } from 'lucide-react';
import { Link } from 'wouter';
import type { PublicEntity } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';

const entitySchema = z.object({
  officialName: z.string().trim().min(1, 'Official name is required.'),
  entityType: z.string().trim().min(1, 'Entity type is required.'),
  city: z.string().trim(),
  state: z.string().trim().regex(/^[A-Za-z]{2}$/, 'Use exactly two letters for the state abbreviation.').transform((value) => value.toUpperCase()),
  website: z.string().trim().url('Enter a valid URL.').or(z.literal('')).optional(),
  publicRecordsContactName: z.string().trim().optional(),
  publicRecordsEmail: z.string().trim().email('Enter a valid email address.').or(z.literal('')).optional(),
  publicRecordsPortalUrl: z.string().trim().url('Enter a valid portal URL.').or(z.literal('')).optional(),
  notes: z.string().trim().optional(),
}).superRefine((values, context) => {
  if (!values.publicRecordsEmail && !values.publicRecordsPortalUrl) {
    const message = 'Enter a public-records email address or portal URL.';
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['publicRecordsEmail'],
      message,
    });
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['publicRecordsPortalUrl'],
      message,
    });
  }
});

export type EntityFormValues = z.input<typeof entitySchema>;

type EntityFormProps = {
  entity?: PublicEntity;
  isSaving: boolean;
  onSubmit: (values: EntityFormValues) => void;
};

const inputClass = 'h-11 rounded-md border-[#DDDDDD] bg-[#FFFFFF] px-3.5 shadow-none placeholder:text-[#666666]/60 focus-visible:ring-0 focus-visible:border-[#111111] focus-visible:ring-transparent';

export function EntityForm({ entity, isSaving, onSubmit }: EntityFormProps) {
  const form = useForm<EntityFormValues>({
    resolver: zodResolver(entitySchema),
    defaultValues: {
      officialName: '',
      entityType: '',
      city: '',
      state: '',
      website: '',
      publicRecordsContactName: '',
      publicRecordsEmail: '',
      publicRecordsPortalUrl: '',
      notes: '',
    },
  });

  useEffect(() => {
    if (entity) {
      form.reset({
        officialName: entity.officialName,
        entityType: entity.entityType,
        city: entity.city ?? '',
        state: entity.state,
        website: entity.website ?? '',
        publicRecordsContactName: entity.publicRecordsContactName ?? '',
        publicRecordsEmail: entity.publicRecordsEmail ?? '',
        publicRecordsPortalUrl: entity.publicRecordsPortalUrl ?? '',
        notes: entity.notes ?? '',
      });
    }
  }, [entity, form]);

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-7" data-testid="form-public-entity">
        <section className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-5 shadow-none sm:p-7">
          <div className="mb-6 flex items-start justify-between gap-4">
            <div>
              <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Identity & location</p>
              <h2 className="mt-1 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Official details</h2>
            </div>
            <span className="rounded-[6px] bg-[#FFFFFF] px-2.5 py-1 font-sans text-[9px] uppercase tracking-[0.12em] text-[#111111]">Required</span>
          </div>
          <div className="grid gap-5 md:grid-cols-2">
            <FormField control={form.control} name="officialName" render={({ field }) => (
              <FormItem className="md:col-span-2">
                <FormLabel className="text-xs font-semibold text-[#111111]">Official name <span className="text-destructive">*</span></FormLabel>
                <FormControl><Input {...field} className={inputClass} placeholder="e.g. City of Portland" data-testid="input-official-name" /></FormControl>
                <FormMessage />
              </FormItem>
            )} />
            <FormField control={form.control} name="entityType" render={({ field }) => (
              <FormItem>
                <FormLabel className="text-xs font-semibold text-[#111111]">Entity type <span className="text-destructive">*</span></FormLabel>
                <FormControl><Input {...field} className={inputClass} placeholder="e.g. Municipal government" data-testid="input-entity-type" /></FormControl>
                <FormMessage />
              </FormItem>
            )} />
            <div className="grid grid-cols-[1fr_92px] gap-4">
              <FormField control={form.control} name="city" render={({ field }) => (
                <FormItem>
                  <FormLabel className="text-xs font-semibold text-[#111111]">City</FormLabel>
                  <FormControl><Input {...field} className={inputClass} placeholder="Portland" data-testid="input-city" /></FormControl>
                  <FormMessage />
                </FormItem>
              )} />
              <FormField control={form.control} name="state" render={({ field }) => (
                <FormItem>
                  <FormLabel className="text-xs font-semibold text-[#111111]">State <span className="text-destructive">*</span></FormLabel>
                  <FormControl><Input {...field} maxLength={2} className={`${inputClass} uppercase`} placeholder="OR" data-testid="input-state" /></FormControl>
                  <FormMessage />
                </FormItem>
              )} />
            </div>
          </div>
        </section>

        <section className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-5 shadow-none sm:p-7">
          <div className="mb-6">
            <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Records desk</p>
            <h2 className="mt-1 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Public records contact</h2>
            <p className="mt-1 text-xs text-[#666666]">At least one valid public-records email address or portal URL is required.</p>
          </div>
          <div className="grid gap-5 md:grid-cols-2">
            <FormField control={form.control} name="publicRecordsContactName" render={({ field }) => (
              <FormItem>
                <FormLabel className="text-xs font-semibold text-[#111111]">Contact name</FormLabel>
                <FormControl><Input {...field} value={field.value ?? ''} className={inputClass} placeholder="Records officer" data-testid="input-contact-name" /></FormControl>
                <FormMessage />
              </FormItem>
            )} />
            <FormField control={form.control} name="publicRecordsEmail" render={({ field }) => (
              <FormItem>
                <FormLabel className="text-xs font-semibold text-[#111111]">Email address</FormLabel>
                <FormControl><Input {...field} value={field.value ?? ''} type="email" className={inputClass} placeholder="records@agency.gov" data-testid="input-contact-email" /></FormControl>
                <FormDescription className="text-[11px]">Required when no portal URL is provided.</FormDescription>
                <FormMessage />
              </FormItem>
            )} />
            <FormField control={form.control} name="publicRecordsPortalUrl" render={({ field }) => (
              <FormItem className="md:col-span-2">
                <FormLabel className="text-xs font-semibold text-[#111111]">Public records portal</FormLabel>
                <FormControl><div className="relative"><ExternalLink size={15} className="pointer-events-none absolute left-3.5 top-3 text-[#666666]" /><Input {...field} value={field.value ?? ''} className={`${inputClass} pl-10`} placeholder="https://records.example.gov" data-testid="input-public-records-portal" /></div></FormControl>
                <FormDescription className="text-[11px]">Required when no public-records email is provided.</FormDescription>
                <FormMessage />
              </FormItem>
            )} />
            <FormField control={form.control} name="website" render={({ field }) => (
              <FormItem className="md:col-span-2">
                <FormLabel className="text-xs font-semibold text-[#111111]">Website</FormLabel>
                <FormControl><div className="relative"><ExternalLink size={15} className="pointer-events-none absolute left-3.5 top-3 text-[#666666]" /><Input {...field} value={field.value ?? ''} className={`${inputClass} pl-10`} placeholder="https://www.example.gov" data-testid="input-website" /></div></FormControl>
                <FormDescription className="text-[11px]">Optional. Include the public-facing agency URL.</FormDescription>
                <FormMessage />
              </FormItem>
            )} />
          </div>
        </section>

        <section className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-5 shadow-none sm:p-7">
          <div className="mb-6">
            <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Working context</p>
            <h2 className="mt-1 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Notes</h2>
          </div>
          <FormField control={form.control} name="notes" render={({ field }) => (
            <FormItem>
              <FormLabel className="text-xs font-semibold text-[#111111]">Internal notes</FormLabel>
              <FormControl><Textarea {...field} value={field.value ?? ''} className="min-h-[112px] resize-y rounded-md border-[#DDDDDD] bg-[#FFFFFF] px-3.5 py-3 shadow-none placeholder:text-[#666666]/60 focus-visible:ring-0 focus-visible:border-[#111111] focus-visible:ring-transparent" placeholder="Capture useful context for the team..." data-testid="input-notes" /></FormControl>
              <FormDescription className="text-[11px]">Visible only to the Insurance Data team.</FormDescription>
              <FormMessage />
            </FormItem>
          )} />
        </section>

        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
          <Link href={entity ? `/public-entities/${entity.id}` : '/'} className="inline-flex min-h-10 items-center justify-center gap-2 rounded-md px-3 text-sm text-[#666666] hover:bg-muted hover:text-[#111111]" data-testid="link-cancel">
            <ArrowLeft size={15} /> Cancel
          </Link>
          <Button type="submit" disabled={isSaving} className="min-h-11 rounded-md px-5" data-testid="button-save-entity">
            {isSaving ? <LoaderCircle size={16} className="animate-spin" /> : <Check size={16} />}
            {isSaving ? 'Saving record…' : entity ? 'Save changes' : 'Add public entity'}
          </Button>
        </div>
      </form>
    </Form>
  );
}