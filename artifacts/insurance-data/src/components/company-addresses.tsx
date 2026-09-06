import { useState } from 'react';
import {
  useCreateCompanyAddress,
  useDeleteCompanyAddress,
  useUpdateCompanyAddress,
} from '@workspace/api-client-react';
import type {
  Company,
  CompanyAddressRecord,
  CompanyAddressRecordInput,
} from '@workspace/api-client-react';
import { AlertCircle, MapPin, PencilLine, Plus, Save, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { HelpTooltip } from "@/components/help-tooltip";

type AddressValues = {
  addressType: '' | 'Insured' | 'Business' | 'Mailing' | 'Other';
  addressLine1: string;
  addressLine2: string;
  city: string;
  state: string;
  zipCode: string;
  country: string;
};

const emptyValues: AddressValues = {
  addressType: '',
  addressLine1: '',
  addressLine2: '',
  city: '',
  state: '',
  zipCode: '',
  country: '',
};

function nullable(value: string) {
  const trimmed = value.trim();
  return trimmed || null;
}

function payload(values: AddressValues): CompanyAddressRecordInput {
  return {
    addressType: values.addressType || null,
    addressLine1: nullable(values.addressLine1),
    addressLine2: nullable(values.addressLine2),
    city: nullable(values.city),
    state: nullable(values.state)?.toUpperCase() ?? null,
    zipCode: nullable(values.zipCode),
    country: nullable(values.country),
  };
}

function validationMessage(values: AddressValues) {
  const hasAddressValue = [
    values.addressLine1,
    values.addressLine2,
    values.city,
    values.state,
    values.zipCode,
    values.country,
  ].some((value) => value.trim());
  if (!hasAddressValue) {
    return 'Add at least one address detail.';
  }
  if (values.state.trim() && !/^[A-Za-z]{2}$/.test(values.state.trim())) {
    return 'Use a two-letter State code.';
  }
  return null;
}

function formatLocation(city: string | null, state: string | null, zipCode: string | null) {
  const cityAndState = [city, state].filter(Boolean).join(', ');
  return [cityAndState, zipCode].filter(Boolean).join(' ');
}

function AddressFields({
  values,
  onChange,
  prefix,
  autoFocus,
}: {
  values: AddressValues;
  onChange: (next: AddressValues) => void;
  prefix: string;
  autoFocus?: boolean;
}) {
  const update = (field: keyof AddressValues, value: string) =>
    onChange({ ...values, [field]: value });
  const inputClass = 'mt-1.5 h-9 bg-background shadow-none';

  return (
    <>
      <div>
        <label className="text-xs font-semibold" htmlFor={`${prefix}-type`}>Address Type</label>
        <select id={`${prefix}-type`} value={values.addressType} onChange={(event) => update('addressType', event.target.value)} className="mt-1.5 h-9 w-full rounded-md border border-input bg-background px-3 text-sm" data-testid={`${prefix}-type`}>
          <option value="">No type</option>
          <option value="Insured">Insured</option>
          <option value="Business">Business</option>
          <option value="Mailing">Mailing</option>
          <option value="Other">Other</option>
        </select>
      </div>
      <div className="md:col-span-2">
        <label className="text-xs font-semibold" htmlFor={`${prefix}-line-1`}>Address Line 1</label>
        <Input id={`${prefix}-line-1`} value={values.addressLine1} onChange={(event) => update('addressLine1', event.target.value)} className={inputClass} autoFocus={autoFocus} data-testid={`${prefix}-line-1`} />
      </div>
      <div className="md:col-span-2">
        <label className="text-xs font-semibold" htmlFor={`${prefix}-line-2`}>Address Line 2</label>
        <Input id={`${prefix}-line-2`} value={values.addressLine2} onChange={(event) => update('addressLine2', event.target.value)} className={inputClass} data-testid={`${prefix}-line-2`} />
      </div>
      <div>
        <label className="text-xs font-semibold" htmlFor={`${prefix}-city`}>City</label>
        <Input id={`${prefix}-city`} value={values.city} onChange={(event) => update('city', event.target.value)} className={inputClass} data-testid={`${prefix}-city`} />
      </div>
      <div className="grid grid-cols-[90px_minmax(0,1fr)] gap-3">
        <div>
          <label className="text-xs font-semibold" htmlFor={`${prefix}-state`}>State</label>
          <Input id={`${prefix}-state`} value={values.state} onChange={(event) => update('state', event.target.value)} maxLength={2} className={`${inputClass} uppercase`} data-testid={`${prefix}-state`} />
        </div>
        <div>
          <label className="text-xs font-semibold" htmlFor={`${prefix}-zip`}>ZIP Code</label>
          <Input id={`${prefix}-zip`} value={values.zipCode} onChange={(event) => update('zipCode', event.target.value)} className={inputClass} inputMode="numeric" data-testid={`${prefix}-zip`} />
        </div>
      </div>
      <div>
        <label className="text-xs font-semibold" htmlFor={`${prefix}-country`}>Country</label>
        <Input id={`${prefix}-country`} value={values.country} onChange={(event) => update('country', event.target.value)} className={inputClass} data-testid={`${prefix}-country`} />
      </div>
    </>
  );
}

export function CompanyAddresses({ company, onUpdated }: { company: Company; onUpdated: (updated: Company) => void }) {
  const createAddress = useCreateCompanyAddress();
  const updateAddress = useUpdateCompanyAddress();
  const deleteAddress = useDeleteCompanyAddress();
  const [newValues, setNewValues] = useState<AddressValues>(emptyValues);
  const [newError, setNewError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingValues, setEditingValues] = useState<AddressValues>(emptyValues);
  const [editError, setEditError] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<CompanyAddressRecord | null>(null);

  const add = (event: React.FormEvent) => {
    event.preventDefault();
    const error = validationMessage(newValues);
    if (error) return setNewError(error);
    setNewError(null);
    createAddress.mutate({ id: company.id, data: payload(newValues) }, {
      onSuccess: (updated) => {
        onUpdated(updated);
        setNewValues(emptyValues);
      },
    });
  };

  const startEditing = (address: CompanyAddressRecord) => {
    setEditingId(address.id);
    setEditingValues({
      addressType: address.addressType ?? '',
      addressLine1: address.addressLine1 ?? '',
      addressLine2: address.addressLine2 ?? '',
      city: address.city ?? '',
      state: address.state ?? '',
      zipCode: address.zipCode ?? '',
      country: address.country ?? '',
    });
    setEditError(null);
  };

  const update = (event: React.FormEvent) => {
    event.preventDefault();
    if (!editingId) return;
    const error = validationMessage(editingValues);
    if (error) return setEditError(error);
    setEditError(null);
    updateAddress.mutate({ id: company.id, addressId: editingId, data: payload(editingValues) }, {
      onSuccess: (updated) => {
        onUpdated(updated);
        setEditingId(null);
      },
    });
  };

  const mutationError = createAddress.isError || updateAddress.isError || deleteAddress.isError;

  return (
    <section className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-6 shadow-none sm:p-7" data-testid="card-company-addresses">
      <div>
        <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Vendor locations</p>
        <div className="mt-2 flex items-center gap-2 flex-wrap min-w-0">
<h2 className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Addresses</h2>
<HelpTooltip ariaLabel="More info about addresses">Keep each set of address details together as its own Vendor record. ZIP Code formatting, including leading zeros, is preserved.</HelpTooltip>
</div>

      </div>
      <form onSubmit={add} className="mt-6 grid gap-3 rounded-md border border-[#DDDDDD] bg-muted/15 p-4 md:grid-cols-2 md:items-end" data-testid="form-add-company-address">
        <AddressFields values={newValues} onChange={setNewValues} prefix="input-company-address" />
        <div className="md:col-span-2 flex items-center justify-between gap-3">
          {newError ? <p className="text-xs text-destructive" data-testid="error-company-address-required">{newError}</p> : <span />}
          <Button type="submit" size="sm" className="gap-2" disabled={createAddress.isPending} data-testid="button-add-company-address"><Plus size={14} /> {createAddress.isPending ? 'Adding…' : 'Add address'}</Button>
        </div>
      </form>
      {mutationError && <div className="mt-4 flex items-center gap-2 rounded-md border border-destructive/25 bg-destructive/5 px-4 py-3 text-sm text-destructive" data-testid="error-company-address"><AlertCircle size={16} /> The address could not be changed. Please try again.</div>}
      <div className="mt-6 border-t border-[#DDDDDD] pt-5">
        {company.addresses.length === 0 ? (
          <div className="rounded-md border border-dashed border-[#DDDDDD] bg-muted/15 px-5 py-9 text-center" data-testid="empty-company-addresses">
            <MapPin size={20} className="mx-auto text-[#666666]" />
            <p className="mt-3 text-sm font-semibold">No addresses recorded</p>
            <p className="mt-1 text-xs text-[#666666]">Add the first Vendor address above.</p>
          </div>
        ) : (
          <div className="divide-y divide-border/75" data-testid="list-company-addresses">
            {company.addresses.map((address) => (
              <div key={address.id} className="py-5 first:pt-0 last:pb-0">
                {editingId === address.id ? (
                  <form onSubmit={update} className="grid gap-3 md:grid-cols-2 md:items-end">
                    <AddressFields values={editingValues} onChange={setEditingValues} prefix={`input-edit-company-address-${address.id}`} autoFocus />
                    <div className="md:col-span-2 flex items-center justify-between gap-3">
                      {editError ? <p className="text-xs text-destructive" data-testid="error-edit-company-address-required">{editError}</p> : <span />}
                      <div className="flex gap-1">
                        <Button type="submit" size="sm" variant="outline" disabled={updateAddress.isPending} data-testid={`button-save-company-address-${address.id}`}><Save size={14} /> Save</Button>
                        <Button type="button" size="icon" variant="ghost" onClick={() => setEditingId(null)} aria-label="Cancel editing address"><X size={14} /></Button>
                      </div>
                    </div>
                  </form>
                ) : (
                  <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
                    <div className="flex min-w-0 gap-3">
                      <MapPin size={17} className="mt-0.5 shrink-0 text-[#666666]" />
                      <div data-testid={`text-company-address-${address.id}`}>
                        <div className="mb-2"><span className="rounded-[6px] border border-[#DDDDDD] bg-muted/30 px-2 py-1 font-sans text-[9px] uppercase tracking-wider text-[#666666]">{address.addressType ?? 'No type'}</span></div>
                        {address.addressLine1 && <p className="text-sm font-medium">{address.addressLine1}</p>}
                        {address.addressLine2 && <p className="mt-1 text-sm">{address.addressLine2}</p>}
                        {formatLocation(address.city, address.state, address.zipCode) && <p className="mt-1 text-sm text-[#111111]/75">{formatLocation(address.city, address.state, address.zipCode)}</p>}
                        {address.country && <p className="mt-1 text-xs text-[#666666]">{address.country}</p>}
                      </div>
                    </div>
                    <div className="flex shrink-0 gap-1">
                      <Button type="button" size="sm" variant="ghost" className="gap-2 text-[#666666]" onClick={() => startEditing(address)} data-testid={`button-edit-company-address-${address.id}`}><PencilLine size={14} /> Edit</Button>
                      <Button type="button" size="icon" variant="ghost" className="text-[#666666] hover:text-destructive" onClick={() => setPendingDelete(address)} aria-label="Delete address" data-testid={`button-delete-company-address-${address.id}`}><Trash2 size={14} /></Button>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
      <AlertDialog open={Boolean(pendingDelete)} onOpenChange={(open) => !open && setPendingDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>Delete this address?</AlertDialogTitle><AlertDialogDescription>This removes only this Address Record. The Vendor and its other records will remain.</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction disabled={deleteAddress.isPending} onClick={() => pendingDelete && deleteAddress.mutate({ id: company.id, addressId: pendingDelete.id }, { onSuccess: (updated) => { onUpdated(updated); setPendingDelete(null); } })}>{deleteAddress.isPending ? 'Deleting…' : 'Delete address'}</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}