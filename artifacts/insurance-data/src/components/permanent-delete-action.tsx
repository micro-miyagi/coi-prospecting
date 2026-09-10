import { useState } from 'react';
import { MoreHorizontal, PencilLine, Trash2 } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { useLocation } from 'wouter';
import {
  getPreviewPublicEntityDeletionQueryKey,
  getPreviewRecordsRequestDeletionQueryKey,
  useDeletePublicEntity,
  useDeleteRecordsRequest,
  usePreviewPublicEntityDeletion,
  usePreviewRecordsRequestDeletion,
} from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { serverErrorMessage } from '@/lib/server-error-message';

type Props = {
  id: string;
  type: 'Custodian' | 'Request';
  onEdit: () => void;
};

const countLabels = {
  custodians: 'Custodians',
  requests: 'Requests',
  processingJobs: 'processing jobs',
  reviewItems: 'review items',
  intakeRecords: 'intake records',
  deliveries: 'deliveries',
  sourceFiles: 'source file links',
  uploadIntents: 'source file upload intents',
  returnedRecords: 'returned records',
  preservedProfileLinksRemoved: 'Risk Profile links (profiles are preserved)',
} as const;

export function PermanentDeleteAction({ id, type, onEdit }: Props) {
  const [open, setOpen] = useState(false);
  const [needsReconfirmation, setNeedsReconfirmation] = useState(false);
  const [, setLocation] = useLocation();
  const queryClient = useQueryClient();
  const custodianPreview = usePreviewPublicEntityDeletion(id, {
    query: {
      enabled: open && type === 'Custodian',
      retry: false,
      queryKey: getPreviewPublicEntityDeletionQueryKey(id),
    },
  });
  const requestPreview = usePreviewRecordsRequestDeletion(id, {
    query: {
      enabled: open && type === 'Request',
      retry: false,
      queryKey: getPreviewRecordsRequestDeletionQueryKey(id),
    },
  });
  const deleteCustodian = useDeletePublicEntity();
  const deleteRequest = useDeleteRecordsRequest();
  const previewQuery = type === 'Custodian' ? custodianPreview : requestPreview;
  const mutation = type === 'Custodian' ? deleteCustodian : deleteRequest;
  const preview = previewQuery.data;
  const error =
    serverErrorMessage(mutation.error) ??
    serverErrorMessage(previewQuery.error) ??
    (mutation.isError
      ? 'Deletion failed. No records were changed. Please try again.'
      : previewQuery.isError
        ? 'The deletion details could not be loaded. Please try again.'
        : null);

  const changeOpen = (next: boolean) => {
    setOpen(next);
    if (next) {
      setNeedsReconfirmation(false);
      deleteCustodian.reset();
      deleteRequest.reset();
      void previewQuery.refetch();
    }
  };

  const confirm = () => {
    if (!preview || preview.blockers.length) return;
    const variables = {
      id,
      data: {
        confirmed: true,
        scope: preview.scope,
        fingerprint: preview.fingerprint,
      },
    };
    const options = {
      onSuccess: async () => {
        setOpen(false);
        // Mark lists/counts stale without refetching the now-deleted detail.
        await queryClient.invalidateQueries({ refetchType: 'none' });
        setLocation(type === 'Custodian' ? '/public-entities' : '/records-requests');
      },
      onError: (deleteError: unknown) => {
        if (
          typeof deleteError === 'object' &&
          deleteError !== null &&
          'status' in deleteError &&
          (deleteError as { status?: number }).status === 409
        ) {
          setNeedsReconfirmation(true);
          void previewQuery.refetch();
        }
      },
    };
    if (type === 'Custodian') deleteCustodian.mutate(variables, options);
    else deleteRequest.mutate(variables, options);
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm" aria-label={`${type} actions`} data-testid="button-detail-actions">
            <MoreHorizontal size={16} />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={onEdit}>
            <PencilLine /> Edit
          </DropdownMenuItem>
          <DropdownMenuItem
            className="text-destructive focus:text-destructive"
            onSelect={() => changeOpen(true)}
            data-testid="button-open-delete"
          >
            <Trash2 /> Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <AlertDialog open={open} onOpenChange={changeOpen}>
        <AlertDialogContent data-testid="dialog-permanent-delete">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {preview ? `Delete ${type} “${preview.targetName}”?` : `Delete ${type}?`}
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-4">
                {previewQuery.isLoading && <p>Loading the exact deletion scope…</p>}
                {preview && (
                  <>
                    <p>This permanently deletes the following database records:</p>
                    <ul className="list-disc space-y-1 pl-5 text-left">
                      {Object.entries(preview.counts).map(([key, value]) => (
                        <li key={key}>{value} {countLabels[key as keyof typeof countLabels]}</li>
                      ))}
                    </ul>
                    {preview.linkedStage2Requests.length > 0 && (
                      <div>
                        <p className="font-semibold text-foreground">Linked Stage 2 Requests</p>
                        <ul className="mt-1 list-disc pl-5 text-left">
                          {preview.linkedStage2Requests.map((request) => (
                            <li key={request.id}>{request.name} ({request.id})</li>
                          ))}
                        </ul>
                      </div>
                    )}
                    <div>
                      <p className="font-semibold text-foreground">Preserved</p>
                      <p>{preview.preserved.join(', ')}.</p>
                    </div>
                    {preview.blockers.length > 0 && (
                      <div className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-destructive" role="alert">
                        {preview.blockers.map((blocker) => <p key={blocker}>{blocker}</p>)}
                      </div>
                    )}
                  </>
                )}
                {error && <p className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-destructive" role="alert">{error}</p>}
                {needsReconfirmation && (
                  <p className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-destructive" role="alert">
                    The scope was refreshed. Close this confirmation and open Delete again to explicitly confirm the updated scope.
                  </p>
                )}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={mutation.isPending}>Cancel</AlertDialogCancel>
            <Button
              variant="destructive"
              onClick={confirm}
              disabled={!preview || previewQuery.isFetching || mutation.isPending || needsReconfirmation || preview.blockers.length > 0}
              data-testid="button-confirm-delete"
            >
              {mutation.isPending ? 'Deleting…' : `Delete ${type}`}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}