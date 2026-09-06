import { useState } from "react";
import {
  useCreateCompanyWebsite,
  useDeleteCompanyWebsite,
  useUpdateCompanyWebsite,
} from "@workspace/api-client-react";
import type {
  Company,
  CompanyWebsite,
} from "@workspace/api-client-react";
import {
  AlertCircle,
  ExternalLink,
  Globe2,
  PencilLine,
  Plus,
  Save,
  Trash2,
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

function validUrl(value: string) {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return undefined;
    }
    return trimmed;
  } catch {
    return undefined;
  }
}

export function CompanyWebsites({
  company,
  onUpdated,
}: {
  company: Company;
  onUpdated: (updated: Company) => void;
}) {
  const createWebsite = useCreateCompanyWebsite();
  const updateWebsite = useUpdateCompanyWebsite();
  const deleteWebsite = useDeleteCompanyWebsite();
  const [newUrl, setNewUrl] = useState("");
  const [newError, setNewError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingUrl, setEditingUrl] = useState("");
  const [editError, setEditError] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<CompanyWebsite | null>(
    null,
  );

  const handleAdd = (event: React.FormEvent) => {
    event.preventDefault();
    const url = validUrl(newUrl);
    if (!url) {
      setNewError("Enter a valid Website URL.");
      return;
    }
    setNewError(null);
    createWebsite.mutate(
      { id: company.id, data: { url } },
      {
        onSuccess: (updated) => {
          onUpdated(updated);
          setNewUrl("");
        },
      },
    );
  };

  const startEditing = (website: CompanyWebsite) => {
    setEditingId(website.id);
    setEditingUrl(website.url);
    setEditError(null);
  };

  const handleUpdate = (event: React.FormEvent) => {
    event.preventDefault();
    const url = validUrl(editingUrl);
    if (!editingId || !url) {
      setEditError("Enter a valid Website URL.");
      return;
    }
    setEditError(null);
    updateWebsite.mutate(
      { id: company.id, websiteId: editingId, data: { url } },
      {
        onSuccess: (updated) => {
          onUpdated(updated);
          setEditingId(null);
          setEditingUrl("");
        },
      },
    );
  };

  const mutationError =
    createWebsite.isError ||
    updateWebsite.isError ||
    deleteWebsite.isError;

  return (
    <section
      className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-6 shadow-none sm:p-7"
      data-testid="card-company-websites"
    >
      <div>
        <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">
          Online presence
        </p>
        <div className="mt-2 flex items-center gap-2 flex-wrap min-w-0">
<h2 className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">
                        Websites
                      </h2>
<HelpTooltip ariaLabel="More info about websites">Keep each valid Website URL as a separate Vendor value.
                                        </HelpTooltip>
</div>

      </div>

      <form
        onSubmit={handleAdd}
        className="mt-6 flex flex-col gap-2 rounded-md border border-[#DDDDDD] bg-muted/15 p-4 sm:flex-row"
        data-testid="form-add-company-website"
      >
        <Input
          type="url"
          value={newUrl}
          onChange={(event) => setNewUrl(event.target.value)}
          placeholder="https://www.example.com"
          className="h-9 bg-background shadow-none"
          data-testid="input-company-website-url"
        />
        <Button
          type="submit"
          size="sm"
          className="gap-2 sm:shrink-0"
          disabled={createWebsite.isPending}
          data-testid="button-add-company-website"
        >
          <Plus size={14} /> Add Website
        </Button>
      </form>
      {newError && (
        <p
          className="mt-2 text-xs text-destructive"
          data-testid="error-company-website-input"
        >
          {newError}
        </p>
      )}

      {mutationError && (
        <div
          className="mt-4 flex items-center gap-2 rounded-md border border-destructive/25 bg-destructive/5 px-4 py-3 text-sm text-destructive"
          data-testid="error-company-websites"
        >
          <AlertCircle size={16} /> We couldn’t save that Website change. Please
          try again.
        </div>
      )}

      {company.websites.length === 0 ? (
        <div
          className="mt-5 rounded-md border border-dashed border-[#DDDDDD] px-5 py-8 text-center"
          data-testid="empty-company-websites"
        >
          <Globe2 className="mx-auto text-[#666666]/60" size={22} />
          <p className="mt-2 text-sm italic text-[#666666]">
            No Websites added
          </p>
        </div>
      ) : (
        <div className="mt-5 divide-y divide-border rounded-md border border-[#DDDDDD]">
          {company.websites.map((website) => (
            <div key={website.id} className="p-4">
              {editingId === website.id ? (
                <form
                  onSubmit={handleUpdate}
                  className="flex flex-col gap-2 sm:flex-row"
                  data-testid={`form-edit-company-website-${website.id}`}
                >
                  <Input
                    type="url"
                    value={editingUrl}
                    onChange={(event) => setEditingUrl(event.target.value)}
                    className="h-9 bg-background shadow-none"
                    data-testid={`input-edit-company-website-${website.id}`}
                  />
                  <div className="flex gap-2 sm:shrink-0">
                    <Button
                      type="submit"
                      size="sm"
                      className="gap-2"
                      disabled={updateWebsite.isPending}
                      data-testid={`button-save-company-website-${website.id}`}
                    >
                      <Save size={14} /> Save
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setEditingId(null)}
                      data-testid={`button-cancel-company-website-${website.id}`}
                    >
                      <X size={14} /> Cancel
                    </Button>
                  </div>
                </form>
              ) : (
                <div className="flex items-start justify-between gap-3">
                  <a
                    href={website.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex min-w-0 items-center gap-2 break-all text-sm text-[#111111] underline-offset-4 hover:underline"
                    data-testid={`link-company-website-${website.id}`}
                  >
                    {website.url}
                    <ExternalLink size={13} className="shrink-0" />
                  </a>
                  <div className="flex shrink-0 gap-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={() => startEditing(website)}
                      data-testid={`button-edit-company-website-${website.id}`}
                      aria-label={`Edit ${website.url}`}
                    >
                      <PencilLine size={14} />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={() => setPendingDelete(website)}
                      data-testid={`button-delete-company-website-${website.id}`}
                      aria-label={`Delete ${website.url}`}
                    >
                      <Trash2 size={14} />
                    </Button>
                  </div>
                </div>
              )}
              {editingId === website.id && editError && (
                <p
                  className="mt-2 text-xs text-destructive"
                  data-testid="error-edit-company-website"
                >
                  {editError}
                </p>
              )}
            </div>
          ))}
        </div>
      )}

      <AlertDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Website?</AlertDialogTitle>
            <AlertDialogDescription>
              This removes {pendingDelete?.url}  from this Vendor. The Vendor
                                        and its other Websites will remain.
                                      </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={deleteWebsite.isPending}
              onClick={() => {
                if (!pendingDelete) return;
                deleteWebsite.mutate(
                  { id: company.id, websiteId: pendingDelete.id },
                  {
                    onSuccess: (updated) => {
                      onUpdated(updated);
                      setPendingDelete(null);
                    },
                  },
                );
              }}
              data-testid="button-confirm-delete-company-website"
            >
              {deleteWebsite.isPending ? "Deleting…" : "Delete Website"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}