import { useState } from "react";
import {
  useAddCompanyContactEmail,
  useAddCompanyContactPhone,
  useCreateCompanyContact,
  useDeleteCompanyContact,
  useDeleteCompanyContactEmail,
  useDeleteCompanyContactPhone,
  useUpdateCompanyContact,
} from "@workspace/api-client-react";
import type {
  Company,
  CompanyContactRecord,
  CompanyContactRecordInput,
} from "@workspace/api-client-react";
import {
  AlertCircle,
  Mail,
  PencilLine,
  Phone,
  Plus,
  Save,
  Trash2,
  UserRound,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { HelpTooltip } from "@/components/help-tooltip";

type ContactValues = {
  companyRepresentative: string;
  representativeTitle: string;
  phone: string;
  email: string;
};

const emptyValues: ContactValues = {
  companyRepresentative: "",
  representativeTitle: "",
  phone: "",
  email: "",
};

function nullable(value: string) {
  const trimmed = value.trim();
  return trimmed || null;
}

function createPayload(values: ContactValues): CompanyContactRecordInput {
  const phone = values.phone.trim();
  const email = values.email.trim();
  return {
    companyRepresentative: nullable(values.companyRepresentative),
    representativeTitle: nullable(values.representativeTitle),
    phones: phone ? [phone] : [],
    emails: email ? [email] : [],
  };
}

function hasValue(values: ContactValues) {
  return Object.values(values).some((value) => value.trim());
}

export function CompanyContacts({
  company,
  onUpdated,
}: {
  company: Company;
  onUpdated: (updated: Company) => void;
}) {
  const createContact = useCreateCompanyContact();
  const updateContact = useUpdateCompanyContact();
  const deleteContact = useDeleteCompanyContact();
  const addPhone = useAddCompanyContactPhone();
  const deletePhone = useDeleteCompanyContactPhone();
  const addEmail = useAddCompanyContactEmail();
  const deleteEmail = useDeleteCompanyContactEmail();
  const [newValues, setNewValues] = useState<ContactValues>(emptyValues);
  const [newError, setNewError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingRepresentative, setEditingRepresentative] = useState("");
  const [editingTitle, setEditingTitle] = useState("");
  const [editError, setEditError] = useState<string | null>(null);
  const [phoneDrafts, setPhoneDrafts] = useState<Record<string, string>>({});
  const [emailDrafts, setEmailDrafts] = useState<Record<string, string>>({});
  const [pendingDelete, setPendingDelete] =
    useState<CompanyContactRecord | null>(null);

  const handleCreate = (event: React.FormEvent) => {
    event.preventDefault();
    if (!hasValue(newValues)) {
      setNewError("Add at least one name, title, Phone, or Email value.");
      return;
    }
    setNewError(null);
    createContact.mutate(
      { id: company.id, data: createPayload(newValues) },
      {
        onSuccess: (updated) => {
          onUpdated(updated);
          setNewValues(emptyValues);
        },
      },
    );
  };

  const startEditing = (contact: CompanyContactRecord) => {
    setEditingId(contact.id);
    setEditingRepresentative(contact.companyRepresentative ?? "");
    setEditingTitle(contact.representativeTitle ?? "");
    setEditError(null);
  };

  const handleUpdate = (
    event: React.FormEvent,
    contact: CompanyContactRecord,
  ) => {
    event.preventDefault();
    if (
      !editingRepresentative.trim() &&
      !editingTitle.trim() &&
      contact.phones.length === 0 &&
      contact.emails.length === 0
    ) {
      setEditError("A Contact Record cannot be completely blank.");
      return;
    }
    setEditError(null);
    updateContact.mutate(
      {
        id: company.id,
        contactId: contact.id,
        data: {
          companyRepresentative: nullable(editingRepresentative),
          representativeTitle: nullable(editingTitle),
        },
      },
      {
        onSuccess: (updated) => {
          onUpdated(updated);
          setEditingId(null);
        },
      },
    );
  };

  const handleAddPhone = (event: React.FormEvent, contactId: string) => {
    event.preventDefault();
    const value = phoneDrafts[contactId]?.trim() ?? "";
    if (!value) return;
    addPhone.mutate(
      { id: company.id, contactId, data: { value } },
      {
        onSuccess: (updated) => {
          onUpdated(updated);
          setPhoneDrafts((current) => ({ ...current, [contactId]: "" }));
        },
      },
    );
  };

  const handleAddEmail = (event: React.FormEvent, contactId: string) => {
    event.preventDefault();
    const value = emailDrafts[contactId]?.trim() ?? "";
    if (!value) return;
    addEmail.mutate(
      { id: company.id, contactId, data: { value } },
      {
        onSuccess: (updated) => {
          onUpdated(updated);
          setEmailDrafts((current) => ({ ...current, [contactId]: "" }));
        },
      },
    );
  };

  const mutationError =
    createContact.isError ||
    updateContact.isError ||
    deleteContact.isError ||
    addPhone.isError ||
    deletePhone.isError ||
    addEmail.isError ||
    deleteEmail.isError;

  return (
    <section
      className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-6 shadow-none sm:p-7"
      data-testid="card-company-contacts"
    >
      <div>
        <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">

                            Vendor representatives
                          </p>
        <div className="mt-2 flex items-center gap-2 flex-wrap min-w-0">
<h2 className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">
                        Contacts
                      </h2>
<HelpTooltip ariaLabel="More info about contacts">Keep each representative and their Phone and Email values together in
                        one Contact Record.
                      </HelpTooltip>
</div>

      </div>
      <form
        onSubmit={handleCreate}
        className="mt-6 grid gap-3 rounded-md border border-[#DDDDDD] bg-muted/15 p-4 md:grid-cols-2"
        data-testid="form-add-company-contact"
      >
        <div>
          <label
            className="text-xs font-semibold"
            htmlFor="input-company-contact-representative"
          >

                                  Vendor Representative
                                </label>
          <Input
            id="input-company-contact-representative"
            value={newValues.companyRepresentative}
            onChange={(event) =>
              setNewValues((current) => ({
                ...current,
                companyRepresentative: event.target.value,
              }))
            }
            className="mt-1.5 h-9 bg-background shadow-none"
            data-testid="input-company-contact-representative"
          />
        </div>
        <div>
          <label
            className="text-xs font-semibold"
            htmlFor="input-company-contact-title"
          >
            Representative Title
          </label>
          <Input
            id="input-company-contact-title"
            value={newValues.representativeTitle}
            onChange={(event) =>
              setNewValues((current) => ({
                ...current,
                representativeTitle: event.target.value,
              }))
            }
            className="mt-1.5 h-9 bg-background shadow-none"
            data-testid="input-company-contact-title"
          />
        </div>
        <div>
          <label
            className="text-xs font-semibold"
            htmlFor="input-company-contact-phone"
          >
            Phone
          </label>
          <Input
            id="input-company-contact-phone"
            value={newValues.phone}
            onChange={(event) =>
              setNewValues((current) => ({
                ...current,
                phone: event.target.value,
              }))
            }
            type="tel"
            className="mt-1.5 h-9 bg-background shadow-none"
            data-testid="input-company-contact-phone"
          />
        </div>
        <div>
          <label
            className="text-xs font-semibold"
            htmlFor="input-company-contact-email"
          >
            Email
          </label>
          <Input
            id="input-company-contact-email"
            value={newValues.email}
            onChange={(event) =>
              setNewValues((current) => ({
                ...current,
                email: event.target.value,
              }))
            }
            inputMode="email"
            className="mt-1.5 h-9 bg-background shadow-none"
            data-testid="input-company-contact-email"
          />
        </div>
        <div className="flex items-center justify-between gap-3 md:col-span-2">
          {newError ? (
            <p
              className="text-xs text-destructive"
              data-testid="error-company-contact-required"
            >
              {newError}
            </p>
          ) : (
            <span />
          )}
          <Button
            type="submit"
            size="sm"
            className="gap-2"
            disabled={createContact.isPending}
            data-testid="button-add-company-contact"
          >
            <Plus size={14} />{" "}
            {createContact.isPending ? "Adding…" : "Add contact"}
          </Button>
        </div>
      </form>
      {mutationError && (
        <div
          className="mt-4 flex items-center gap-2 rounded-md border border-destructive/25 bg-destructive/5 px-4 py-3 text-sm text-destructive"
          data-testid="error-company-contact"
        >
          <AlertCircle size={16} /> The contact could not be changed. A Contact
          Record must keep at least one value.
        </div>
      )}
      <div className="mt-6 border-t border-[#DDDDDD] pt-5">
        {company.contacts.length === 0 ? (
          <div
            className="rounded-md border border-dashed border-[#DDDDDD] bg-muted/15 px-5 py-9 text-center"
            data-testid="empty-company-contacts"
          >
            <UserRound size={20} className="mx-auto text-[#666666]" />
            <p className="mt-3 text-sm font-semibold">No contacts recorded</p>
            <p className="mt-1 text-xs text-[#666666]">

                                        Add the first Vendor Contact Record above.
                                      </p>
          </div>
        ) : (
          <div className="space-y-4" data-testid="list-company-contacts">
            {company.contacts.map((contact) => (
              <article
                key={contact.id}
                className="rounded-md border border-[#DDDDDD] bg-background/45 p-4"
                data-testid={`company-contact-${contact.id}`}
              >
                {editingId === contact.id ? (
                  <form
                    onSubmit={(event) => handleUpdate(event, contact)}
                    className="grid gap-3 md:grid-cols-2"
                  >
                    <Input
                      value={editingRepresentative}
                      onChange={(event) =>
                        setEditingRepresentative(event.target.value)
                      }
                      placeholder="Vendor Representative"
                      autoFocus
                      data-testid={`input-edit-company-contact-representative-${contact.id}`}
                    />
                    <Input
                      value={editingTitle}
                      onChange={(event) => setEditingTitle(event.target.value)}
                      placeholder="Representative Title"
                      data-testid={`input-edit-company-contact-title-${contact.id}`}
                    />
                    <div className="flex items-center justify-between gap-3 md:col-span-2">
                      {editError ? (
                        <p className="text-xs text-destructive">{editError}</p>
                      ) : (
                        <span />
                      )}
                      <div className="flex gap-1">
                        <Button
                          type="submit"
                          size="sm"
                          variant="outline"
                          disabled={updateContact.isPending}
                          data-testid={`button-save-company-contact-${contact.id}`}
                        >
                          <Save size={14} /> Save
                        </Button>
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          onClick={() => setEditingId(null)}
                          aria-label="Cancel editing contact"
                        >
                          <X size={14} />
                        </Button>
                      </div>
                    </div>
                  </form>
                ) : (
                  <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
                    <div className="flex min-w-0 gap-3">
                      <UserRound
                        size={17}
                        className="mt-0.5 shrink-0 text-[#666666]"
                      />
                      <div>
                        <p
                          className="text-sm font-semibold"
                          data-testid={`text-company-contact-representative-${contact.id}`}
                        >
                          {contact.companyRepresentative ?? "Unnamed contact"}
                        </p>
                        {contact.representativeTitle && (
                          <p
                            className="mt-1 text-xs text-[#666666]"
                            data-testid={`text-company-contact-title-${contact.id}`}
                          >
                            {contact.representativeTitle}
                          </p>
                        )}
                      </div>
                    </div>
                    <div className="flex shrink-0 gap-1">
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="gap-2 text-[#666666]"
                        onClick={() => startEditing(contact)}
                        data-testid={`button-edit-company-contact-${contact.id}`}
                      >
                        <PencilLine size={14} /> Edit
                      </Button>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="text-[#666666] hover:text-destructive"
                        onClick={() => setPendingDelete(contact)}
                        aria-label="Delete contact"
                        data-testid={`button-delete-company-contact-${contact.id}`}
                      >
                        <Trash2 size={14} />
                      </Button>
                    </div>
                  </div>
                )}
                <div className="mt-4 grid gap-4 border-t border-[#DDDDDD] pt-4 md:grid-cols-2">
                  <div>
                    <p className="flex items-center gap-2 font-sans text-[9px] uppercase tracking-[0.12em] text-[#666666]">
                      <Phone size={12} /> Phone values
                    </p>
                    <div className="mt-2 space-y-2">
                      {contact.phones.map((phone) => (
                        <div
                          key={phone.id}
                          className="flex items-center justify-between gap-2"
                        >
                          <a
                            href={`tel:${phone.value}`}
                            className="break-all text-sm text-[#111111] hover:underline"
                            data-testid={`link-company-contact-phone-${phone.id}`}
                          >
                            {phone.value}
                          </a>
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            className="h-7 w-7 text-[#666666] hover:text-destructive"
                            disabled={
                              deletePhone.isPending || deleteEmail.isPending
                            }
                            onClick={() =>
                              deletePhone.mutate(
                                {
                                  id: company.id,
                                  contactId: contact.id,
                                  phoneId: phone.id,
                                },
                                { onSuccess: onUpdated },
                              )
                            }
                            aria-label={`Remove Phone ${phone.value}`}
                            data-testid={`button-delete-company-contact-phone-${phone.id}`}
                          >
                            <X size={13} />
                          </Button>
                        </div>
                      ))}
                      {contact.phones.length === 0 && (
                        <p className="text-xs italic text-[#666666]">
                          No Phone values
                        </p>
                      )}
                    </div>
                    <form
                      onSubmit={(event) => handleAddPhone(event, contact.id)}
                      className="mt-3 flex gap-2"
                    >
                      <Input
                        value={phoneDrafts[contact.id] ?? ""}
                        onChange={(event) =>
                          setPhoneDrafts((current) => ({
                            ...current,
                            [contact.id]: event.target.value,
                          }))
                        }
                        type="tel"
                        placeholder="Add Phone"
                        className="h-8"
                        data-testid={`input-company-contact-phone-${contact.id}`}
                      />
                      <Button
                        type="submit"
                        size="sm"
                        variant="outline"
                        disabled={
                          !phoneDrafts[contact.id]?.trim() || addPhone.isPending
                        }
                        data-testid={`button-add-company-contact-phone-${contact.id}`}
                      >
                        <Plus size={13} /> Add
                      </Button>
                    </form>
                  </div>
                  <div>
                    <p className="flex items-center gap-2 font-sans text-[9px] uppercase tracking-[0.12em] text-[#666666]">
                      <Mail size={12} /> Email values
                    </p>
                    <div className="mt-2 space-y-2">
                      {contact.emails.map((email) => (
                        <div
                          key={email.id}
                          className="flex items-center justify-between gap-2"
                        >
                          <a
                            href={`mailto:${email.value}`}
                            className="break-all text-sm text-[#111111] hover:underline"
                            data-testid={`link-company-contact-email-${email.id}`}
                          >
                            {email.value}
                          </a>
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            className="h-7 w-7 text-[#666666] hover:text-destructive"
                            disabled={
                              deletePhone.isPending || deleteEmail.isPending
                            }
                            onClick={() =>
                              deleteEmail.mutate(
                                {
                                  id: company.id,
                                  contactId: contact.id,
                                  emailId: email.id,
                                },
                                { onSuccess: onUpdated },
                              )
                            }
                            aria-label={`Remove Email ${email.value}`}
                            data-testid={`button-delete-company-contact-email-${email.id}`}
                          >
                            <X size={13} />
                          </Button>
                        </div>
                      ))}
                      {contact.emails.length === 0 && (
                        <p className="text-xs italic text-[#666666]">
                          No Email values
                        </p>
                      )}
                    </div>
                    <form
                      onSubmit={(event) => handleAddEmail(event, contact.id)}
                      className="mt-3 flex gap-2"
                    >
                      <Input
                        value={emailDrafts[contact.id] ?? ""}
                        onChange={(event) =>
                          setEmailDrafts((current) => ({
                            ...current,
                            [contact.id]: event.target.value,
                          }))
                        }
                        inputMode="email"
                        placeholder="Add Email"
                        className="h-8"
                        data-testid={`input-company-contact-email-${contact.id}`}
                      />
                      <Button
                        type="submit"
                        size="sm"
                        variant="outline"
                        disabled={
                          !emailDrafts[contact.id]?.trim() || addEmail.isPending
                        }
                        data-testid={`button-add-company-contact-email-${contact.id}`}
                      >
                        <Plus size={13} /> Add
                      </Button>
                    </form>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>
      <AlertDialog
        open={Boolean(pendingDelete)}
        onOpenChange={(open) => !open && setPendingDelete(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this Contact Record?</AlertDialogTitle>
            <AlertDialogDescription>

                                        This removes the representative and all Phone and Email values
                                        stored under this Contact Record. The Vendor remains.
                                      </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={deleteContact.isPending}
              onClick={() =>
                pendingDelete &&
                deleteContact.mutate(
                  { id: company.id, contactId: pendingDelete.id },
                  {
                    onSuccess: (updated) => {
                      onUpdated(updated);
                      setPendingDelete(null);
                    },
                  },
                )
              }
            >
              {deleteContact.isPending ? "Deleting…" : "Delete contact"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
