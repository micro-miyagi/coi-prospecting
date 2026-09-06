import { useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Download, FileArchive, FileSpreadsheet, FileText, ListChecks, LoaderCircle, Plus, Upload, X } from 'lucide-react';
import {
  getDownloadSourceFileUrl,
  getListSourceFilesQueryKey,
  useCreateSourceFile,
  useListSourceFiles,
  useRequestUploadUrl,
  usePrepareVendorList,
} from '@workspace/api-client-react';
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
import { useToast } from '@/hooks/use-toast';

const MAX_SOURCE_FILE_BYTES = 100 * 1024 * 1024;
const ACCEPTED_EXTENSIONS = ['pdf', 'csv', 'tsv', 'xls', 'xlsx', 'zip'];

type PendingFile = {
  id: string;
  file: File;
  notes: string;
};

function contentTypeFor(file: File) {
  if (file.type) return file.type;
  const extension = file.name.toLowerCase().split('.').pop();
  const types: Record<string, string> = {
    pdf: 'application/pdf',
    csv: 'text/csv',
    tsv: 'text/tab-separated-values',
    xls: 'application/vnd.ms-excel',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    zip: 'application/zip',
  };
  return (extension && types[extension]) || 'application/octet-stream';
}

function fileIcon(filename: string) {
  const extension = filename.toLowerCase().split('.').pop();
  if (extension === 'zip') return FileArchive;
  if (['csv', 'tsv', 'xls', 'xlsx'].includes(extension ?? '')) return FileSpreadsheet;
  return FileText;
}

function formatBytes(size: number) {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDateTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}

export function SourceFilesSection({
  deliveryId,
  request,
}: {
  deliveryId: string;
  request: { id: string; shortTitle: string };
}) {
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [pendingFiles, setPendingFiles] = useState<PendingFile[]>([]);
  const [isUploading, setIsUploading] = useState(false);
  const [activeFilename, setActiveFilename] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [vendorListSource, setVendorListSource] = useState<(typeof sourceFiles)[number] | null>(null);
  const { toast } = useToast();
  const sourceFilesQueryKey = useMemo(
    () => getListSourceFilesQueryKey(deliveryId),
    [deliveryId],
  );
  const { data: sourceFiles = [], isLoading, isError, refetch } = useListSourceFiles(
    deliveryId,
    { query: { enabled: Boolean(deliveryId), queryKey: sourceFilesQueryKey } },
  );
  const requestUploadUrl = useRequestUploadUrl();
  const createSourceFile = useCreateSourceFile();
  const prepareVendorList = usePrepareVendorList();

  const confirmVendorList = async () => {
    if (!vendorListSource) return;
    try {
      const queued = await prepareVendorList.mutateAsync({
        deliveryId,
        id: vendorListSource.id,
        data: { confirmed: true },
      });
      toast({
        title: 'Vendor List preparation queued',
        description: `Job ${queued.jobId} will verify and parse ${vendorListSource.originalFilename}.`,
      });
      setVendorListSource(null);
    } catch (error) {
      toast({
        variant: 'destructive',
        title: 'Vendor List could not be queued',
        description: error instanceof Error ? error.message : 'Please try again.',
      });
    }
  };

  const selectFiles = (files: FileList | null) => {
    if (!files) return;
    setUploadError(null);
    const selections = Array.from(files);
    const invalid = selections.find((file) => {
      const extension = file.name.toLowerCase().split('.').pop() ?? '';
      return (
        !ACCEPTED_EXTENSIONS.includes(extension) ||
        file.size < 1 ||
        file.size > MAX_SOURCE_FILE_BYTES
      );
    });
    if (invalid) {
      setUploadError(
        `${invalid.name} is not a supported PDF, spreadsheet, or ZIP file up to 100 MB.`,
      );
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }
    setPendingFiles((current) => [
      ...current,
      ...selections.map((file, index) => ({
        id: `${file.name}-${file.size}-${file.lastModified}-${Date.now()}-${index}`,
        file,
        notes: '',
      })),
    ]);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const uploadSelectedFiles = async () => {
    if (!pendingFiles.length || isUploading) return;
    setIsUploading(true);
    setUploadError(null);

    for (const pending of pendingFiles) {
      setActiveFilename(pending.file.name);
      try {
        const contentType = contentTypeFor(pending.file);
        const upload = await requestUploadUrl.mutateAsync({
          data: {
            deliveryId,
            name: pending.file.name,
            size: pending.file.size,
            contentType,
          },
        });
        const uploadResponse = await fetch(upload.uploadURL, {
          method: 'PUT',
          headers: { 'Content-Type': contentType },
          body: pending.file,
        });
        if (!uploadResponse.ok) {
          throw new Error(`Storage upload failed with status ${uploadResponse.status}.`);
        }
        await createSourceFile.mutateAsync({
          deliveryId,
          data: {
            name: pending.file.name,
            objectPath: upload.objectPath,
            notes: pending.notes.trim() || null,
          },
        });
        setPendingFiles((current) =>
          current.filter((item) => item.id !== pending.id),
        );
        await queryClient.invalidateQueries({ queryKey: sourceFilesQueryKey });
      } catch (error) {
        setUploadError(
          error instanceof Error
            ? `${pending.file.name}: ${error.message}`
            : `${pending.file.name} could not be uploaded.`,
        );
        break;
      }
    }

    setActiveFilename(null);
    setIsUploading(false);
  };

  return (
    <section className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-6 shadow-none sm:p-7" data-testid="card-delivery-source-files">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
        <div>
          <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Original records</p>
          <h2 className="mt-2 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Source files</h2>
          <p className="mt-1 max-w-[620px] text-xs leading-5 text-[#666666]">
            Store unchanged PDF, spreadsheet, and ZIP files received with this delivery.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="gap-2 self-start"
          onClick={() => fileInputRef.current?.click()}
          disabled={isUploading}
          data-testid="button-select-source-files"
        >
          <Plus size={14} /> Select files
        </Button>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept=".pdf,.csv,.tsv,.xls,.xlsx,.zip"
          className="sr-only"
          onChange={(event) => selectFiles(event.target.files)}
          data-testid="input-source-files"
        />
      </div>

      {pendingFiles.length > 0 && (
        <div className="mt-6 space-y-3 border-t border-[#DDDDDD] pt-5" data-testid="pending-source-files">
          <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">
            Ready to upload
          </p>
          {pendingFiles.map((pending) => {
            const Icon = fileIcon(pending.file.name);
            return (
              <div key={pending.id} className="rounded-md border border-[#DDDDDD] bg-background/45 p-4">
                <div className="flex items-start gap-3">
                  <Icon size={18} className="mt-0.5 shrink-0 text-[#666666]" />
                  <div className="min-w-0 flex-1">
                    <p className="break-all text-sm font-semibold">{pending.file.name}</p>
                    <p className="mt-1 text-[11px] text-[#666666]">
                      {formatBytes(pending.file.size)} · {contentTypeFor(pending.file)}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 shrink-0"
                    onClick={() =>
                      setPendingFiles((current) =>
                        current.filter((item) => item.id !== pending.id),
                      )
                    }
                    disabled={isUploading}
                    aria-label={`Remove ${pending.file.name}`}
                  >
                    <X size={14} />
                  </Button>
                </div>
                <Input
                  value={pending.notes}
                  onChange={(event) =>
                    setPendingFiles((current) =>
                      current.map((item) =>
                        item.id === pending.id
                          ? { ...item, notes: event.target.value }
                          : item,
                      ),
                    )
                  }
                  className="mt-3 h-9 bg-background"
                  placeholder="Optional notes for this file"
                  disabled={isUploading}
                  data-testid={`input-source-file-notes-${pending.id}`}
                />
              </div>
            );
          })}
          <div className="flex justify-end">
            <Button
              type="button"
              className="gap-2"
              onClick={uploadSelectedFiles}
              disabled={isUploading}
              data-testid="button-upload-source-files"
            >
              {isUploading ? <LoaderCircle size={15} className="animate-spin" /> : <Upload size={15} />}
              {isUploading
                ? `Uploading ${activeFilename ?? 'files'}…`
                : `Upload ${pendingFiles.length} ${pendingFiles.length === 1 ? 'file' : 'files'}`}
            </Button>
          </div>
        </div>
      )}

      {uploadError && (
        <div className="mt-4 rounded-md border border-destructive/25 bg-destructive/5 px-4 py-3 text-sm text-destructive" data-testid="error-source-file-upload">
          {uploadError}
        </div>
      )}

      <div className="mt-6 border-t border-[#DDDDDD] pt-5">
        {isLoading ? (
          <div className="space-y-3 animate-pulse" data-testid="loading-source-files">
            <div className="h-20 rounded-md bg-muted" />
            <div className="h-20 rounded-md bg-muted" />
          </div>
        ) : isError ? (
          <div className="rounded-md border border-destructive/25 bg-destructive/5 px-4 py-4 text-sm text-destructive">
            Source files could not be loaded.
            <Button variant="link" size="sm" onClick={() => refetch()} className="ml-2 h-auto p-0">
              Try again
            </Button>
          </div>
        ) : sourceFiles.length === 0 ? (
          <div className="rounded-md border border-dashed border-[#DDDDDD] bg-muted/20 px-5 py-8 text-center" data-testid="empty-source-files">
            <FileText size={22} className="mx-auto text-[#666666]/60" />
            <p className="mt-3 text-sm font-semibold">No source files yet</p>
            <p className="mt-1 text-xs text-[#666666]">Add the original records received with this delivery.</p>
          </div>
        ) : (
          <div className="space-y-3" data-testid="list-source-files">
            {sourceFiles.map((sourceFile) => {
              const Icon = fileIcon(sourceFile.originalFilename);
              return (
                <article key={sourceFile.id} className="rounded-md border border-[#DDDDDD] bg-background/45 p-4" data-testid={`source-file-${sourceFile.id}`}>
                  <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
                    <div className="flex min-w-0 flex-1 items-start gap-3">
                      <Icon size={19} className="mt-0.5 shrink-0 text-[#666666]" />
                      <div className="min-w-0 flex-1">
                        <p className="break-all text-sm font-semibold">{sourceFile.originalFilename}</p>
                        <p className="mt-1 text-[11px] text-[#666666]">
                          {formatBytes(sourceFile.sizeBytes)} · {sourceFile.contentType} · Uploaded {formatDateTime(sourceFile.createdAt)}
                        </p>
                        <p className="mt-2 break-all font-sans text-[10px] leading-5 text-[#666666]" title={sourceFile.sha256}>
                          SHA-256 {sourceFile.sha256}
                        </p>
                        <p className="mt-1 break-all font-sans text-[10px] text-[#666666]">
                          {sourceFile.id}
                        </p>
                        {sourceFile.notes && (
                          <p className="mt-3 whitespace-pre-wrap text-xs leading-5 text-[#111111]/80">
                            {sourceFile.notes}
                          </p>
                        )}
                      </div>
                    </div>
                    <div className="flex shrink-0 flex-wrap gap-2">
                    {sourceFile.originalFilename.toLowerCase().endsWith('.csv') && (
                      <Button type="button" variant="outline" size="sm" className="gap-2" onClick={() => setVendorListSource(sourceFile)} data-testid={`prepare-vendor-list-${sourceFile.id}`}>
                        <ListChecks size={14} /> Prepare vendor list
                      </Button>
                    )}
                    <Button asChild variant="outline" size="sm" className="gap-2">
                      <a
                        href={getDownloadSourceFileUrl(deliveryId, sourceFile.id)}
                        download={sourceFile.originalFilename}
                        data-testid={`download-source-file-${sourceFile.id}`}
                      >
                        <Download size={14} /> Download
                      </a>
                    </Button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
      <AlertDialog open={vendorListSource !== null} onOpenChange={(open) => !open && setVendorListSource(null)}>
        <AlertDialogContent data-testid="dialog-prepare-vendor-list">
          <AlertDialogHeader>
            <AlertDialogTitle>Prepare this Vendor List?</AlertDialogTitle>
            <AlertDialogDescription>
              The worker will verify and parse this preserved CSV into one Review Queue item. No Returned Business Records will be created yet.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {vendorListSource && (
            <dl className="space-y-3 rounded-md border bg-muted/20 p-4 text-sm">
              <div><dt className="text-xs text-[#666666]">Request</dt><dd>{request.shortTitle} · {request.id}</dd></div>
              <div><dt className="text-xs text-[#666666]">Delivery</dt><dd>{deliveryId}</dd></div>
              <div><dt className="text-xs text-[#666666]">Source File</dt><dd className="break-all">{vendorListSource.originalFilename} · {vendorListSource.id}</dd></div>
            </dl>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={(event) => { event.preventDefault(); void confirmVendorList(); }} disabled={prepareVendorList.isPending} data-testid="button-confirm-prepare-vendor-list">
              {prepareVendorList.isPending ? 'Queueing…' : 'Prepare vendor list'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}