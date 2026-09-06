import { useState } from 'react';
import {
  useCreateCompanyBusinessClassification,
  useDeleteCompanyBusinessClassification,
  useUpdateCompanyBusinessClassification,
} from '@workspace/api-client-react';
import type {
  Company,
  CompanyBusinessClassificationRecord,
  CompanyBusinessClassificationRecordInput,
} from '@workspace/api-client-react';
import { AlertCircle, Plus, Save, Tags, Trash2, X } from 'lucide-react';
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

type ClassificationValues = {
  classificationCode: string;
  classificationDescription: string;
};

const emptyValues: ClassificationValues = {
  classificationCode: '',
  classificationDescription: '',
};

function payload(
  values: ClassificationValues,
): CompanyBusinessClassificationRecordInput {
  const classificationCode = values.classificationCode.trim();
  const classificationDescription = values.classificationDescription.trim();
  if (classificationCode) {
    return {
      classificationSystem: 'NAICS',
      classificationCode,
      ...(classificationDescription ? { classificationDescription } : {}),
    };
  }
  return {
    classificationSystem: 'NAICS',
    classificationDescription,
  };
}

function hasValue(values: ClassificationValues) {
  return Boolean(
    values.classificationCode.trim() ||
      values.classificationDescription.trim(),
  );
}

export function CompanyBusinessClassifications({
  company,
  onUpdated,
}: {
  company: Company;
  onUpdated: (updated: Company) => void;
}) {
  const createClassification = useCreateCompanyBusinessClassification();
  const updateClassification = useUpdateCompanyBusinessClassification();
  const deleteClassification = useDeleteCompanyBusinessClassification();
  const [newValues, setNewValues] =
    useState<ClassificationValues>(emptyValues);
  const [newValidationError, setNewValidationError] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingValues, setEditingValues] =
    useState<ClassificationValues>(emptyValues);
  const [editValidationError, setEditValidationError] = useState(false);
  const [pendingDelete, setPendingDelete] =
    useState<CompanyBusinessClassificationRecord | null>(null);

  const handleAdd = (event: React.FormEvent) => {
    event.preventDefault();
    if (!hasValue(newValues)) {
      setNewValidationError(true);
      return;
    }
    setNewValidationError(false);
    createClassification.mutate(
      { id: company.id, data: payload(newValues) },
      {
        onSuccess: (updated) => {
          onUpdated(updated);
          setNewValues(emptyValues);
        },
      },
    );
  };

  const startEditing = (
    classification: CompanyBusinessClassificationRecord,
  ) => {
    setEditingId(classification.id);
    setEditingValues({
      classificationCode: classification.classificationCode ?? '',
      classificationDescription:
        classification.classificationDescription ?? '',
    });
    setEditValidationError(false);
  };

  const handleUpdate = (event: React.FormEvent) => {
    event.preventDefault();
    if (!editingId) return;
    if (!hasValue(editingValues)) {
      setEditValidationError(true);
      return;
    }
    setEditValidationError(false);
    updateClassification.mutate(
      {
        id: company.id,
        businessClassificationId: editingId,
        data: payload(editingValues),
      },
      {
        onSuccess: (updated) => {
          onUpdated(updated);
          setEditingId(null);
          setEditingValues(emptyValues);
        },
      },
    );
  };

  const handleDelete = (
    classification: CompanyBusinessClassificationRecord,
  ) => {
    deleteClassification.mutate(
      {
        id: company.id,
        businessClassificationId: classification.id,
      },
      {
        onSuccess: (updated) => {
          onUpdated(updated);
          setPendingDelete(null);
        },
      },
    );
  };

  const mutationError =
    createClassification.isError ||
    updateClassification.isError ||
    deleteClassification.isError;

  return (
    <section
      className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-6 shadow-none sm:p-7"
      data-testid="card-company-business-classifications"
    >
      <div>
        <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">
          Industry reference
        </p>
        <div className="mt-2 flex items-center gap-2 flex-wrap min-w-0">
<h2 className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">
                        Business Classifications
                      </h2>
<HelpTooltip ariaLabel="More info about business classifications">Add each NAICS code and description as one classification record.
                        Leading zeros and entered wording are preserved.
                      </HelpTooltip>
</div>

      </div>

      <form
        onSubmit={handleAdd}
        className="mt-6 grid gap-3 rounded-md border border-[#DDDDDD] bg-muted/15 p-4 md:grid-cols-[130px_180px_minmax(0,1fr)_auto] md:items-end"
        data-testid="form-add-company-business-classification"
      >
        <div>
          <label className="text-xs font-semibold" htmlFor="classification-system">
            System
          </label>
          <Input
            id="classification-system"
            value="NAICS"
            readOnly
            className="mt-1.5 h-9 bg-background/60 font-sans text-xs shadow-none"
            data-testid="input-company-classification-system"
          />
        </div>
        <div>
          <label className="text-xs font-semibold" htmlFor="classification-code">
            Code
          </label>
          <Input
            id="classification-code"
            value={newValues.classificationCode}
            onChange={(event) =>
              setNewValues((current) => ({
                ...current,
                classificationCode: event.target.value,
              }))
            }
            className="mt-1.5 h-9 bg-background shadow-none"
            placeholder="023620"
            data-testid="input-company-classification-code"
          />
        </div>
        <div>
          <label
            className="text-xs font-semibold"
            htmlFor="classification-description"
          >
            Description
          </label>
          <Input
            id="classification-description"
            value={newValues.classificationDescription}
            onChange={(event) =>
              setNewValues((current) => ({
                ...current,
                classificationDescription: event.target.value,
              }))
            }
            className="mt-1.5 h-9 bg-background shadow-none"
            placeholder="Commercial building construction"
            data-testid="input-company-classification-description"
          />
        </div>
        <Button
          type="submit"
          size="sm"
          className="gap-2"
          disabled={createClassification.isPending}
          data-testid="button-add-company-business-classification"
        >
          <Plus size={14} />
          {createClassification.isPending ? 'Adding…' : 'Add'}
        </Button>
        {newValidationError && (
          <p
            className="text-xs text-destructive md:col-span-4"
            data-testid="error-company-classification-required"
          >
            Enter a Classification Code or Classification Description.
          </p>
        )}
      </form>

      {mutationError && (
        <div
          className="mt-4 flex items-center gap-2 rounded-md border border-destructive/25 bg-destructive/5 px-4 py-3 text-sm text-destructive"
          data-testid="error-company-business-classification"
        >
          <AlertCircle size={16} />
          The business classification could not be changed. Please try again.
        </div>
      )}

      <div className="mt-6 border-t border-[#DDDDDD] pt-5">
        {company.businessClassifications.length === 0 ? (
          <div
            className="rounded-md border border-dashed border-[#DDDDDD] bg-muted/15 px-5 py-9 text-center"
            data-testid="empty-company-business-classifications"
          >
            <Tags size={20} className="mx-auto text-[#666666]" />
            <p className="mt-3 text-sm font-semibold">
              No business classifications recorded
            </p>
            <p className="mt-1 text-xs text-[#666666]">
              Add the first NAICS record above.
            </p>
          </div>
        ) : (
          <div
            className="divide-y divide-border/75"
            data-testid="list-company-business-classifications"
          >
            {company.businessClassifications.map((classification) => (
              <div
                key={classification.id}
                className="py-4 first:pt-0 last:pb-0"
              >
                {editingId === classification.id ? (
                  <form
                    onSubmit={handleUpdate}
                    className="grid gap-3 md:grid-cols-[130px_180px_minmax(0,1fr)_auto] md:items-end"
                  >
                    <div>
                      <label className="text-xs font-semibold">System</label>
                      <Input
                        value="NAICS"
                        readOnly
                        className="mt-1.5 h-9 bg-background/60 font-sans text-xs shadow-none"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-semibold">Code</label>
                      <Input
                        value={editingValues.classificationCode}
                        onChange={(event) =>
                          setEditingValues((current) => ({
                            ...current,
                            classificationCode: event.target.value,
                          }))
                        }
                        className="mt-1.5 h-9 bg-background shadow-none"
                        autoFocus
                        data-testid={`input-edit-company-classification-code-${classification.id}`}
                      />
                    </div>
                    <div>
                      <label className="text-xs font-semibold">
                        Description
                      </label>
                      <Input
                        value={editingValues.classificationDescription}
                        onChange={(event) =>
                          setEditingValues((current) => ({
                            ...current,
                            classificationDescription: event.target.value,
                          }))
                        }
                        className="mt-1.5 h-9 bg-background shadow-none"
                        data-testid={`input-edit-company-classification-description-${classification.id}`}
                      />
                    </div>
                    <div className="flex gap-1">
                      <Button
                        type="submit"
                        size="sm"
                        variant="outline"
                        disabled={updateClassification.isPending}
                        data-testid={`button-save-company-classification-${classification.id}`}
                      >
                        <Save size={14} /> Save
                      </Button>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        onClick={() => setEditingId(null)}
                        aria-label="Cancel editing business classification"
                      >
                        <X size={14} />
                      </Button>
                    </div>
                    {editValidationError && (
                      <p
                        className="text-xs text-destructive md:col-span-4"
                        data-testid="error-edit-company-classification-required"
                      >
                        Enter a Classification Code or Classification
                        Description.
                      </p>
                    )}
                  </form>
                ) : (
                  <div className="grid gap-4 md:grid-cols-[130px_180px_minmax(0,1fr)_auto] md:items-start">
                    <div>
                      <p className="font-sans text-[9px] uppercase tracking-[0.12em] text-[#666666]">
                        System
                      </p>
                      <p className="mt-1.5 font-sans text-xs font-semibold">
                        {classification.classificationSystem}
                      </p>
                    </div>
                    <div>
                      <p className="font-sans text-[9px] uppercase tracking-[0.12em] text-[#666666]">
                        Code
                      </p>
                      <p
                        className="mt-1.5 break-words font-sans text-xs"
                        data-testid={`text-company-classification-code-${classification.id}`}
                      >
                        {classification.classificationCode ?? '—'}
                      </p>
                    </div>
                    <div>
                      <p className="font-sans text-[9px] uppercase tracking-[0.12em] text-[#666666]">
                        Description
                      </p>
                      <p
                        className="mt-1.5 break-words text-sm"
                        data-testid={`text-company-classification-description-${classification.id}`}
                      >
                        {classification.classificationDescription ?? '—'}
                      </p>
                    </div>
                    <div className="flex gap-1">
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="text-[#666666]"
                        onClick={() => startEditing(classification)}
                        data-testid={`button-edit-company-classification-${classification.id}`}
                      >
                        Edit
                      </Button>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="text-[#666666] hover:text-destructive"
                        onClick={() => setPendingDelete(classification)}
                        aria-label="Delete business classification"
                        data-testid={`button-delete-company-classification-${classification.id}`}
                      >
                        <Trash2 size={14} />
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      <AlertDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open && !deleteClassification.isPending) setPendingDelete(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete business classification?</AlertDialogTitle>
            <AlertDialogDescription>

                                        This removes only this NAICS record. The Vendor and its other
                                        classifications will remain.
                                      </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleteClassification.isPending}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              disabled={!pendingDelete || deleteClassification.isPending}
              onClick={(event) => {
                event.preventDefault();
                if (pendingDelete) handleDelete(pendingDelete);
              }}
              data-testid="button-confirm-delete-company-classification"
            >
              {deleteClassification.isPending ? 'Deleting…' : 'Delete'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}