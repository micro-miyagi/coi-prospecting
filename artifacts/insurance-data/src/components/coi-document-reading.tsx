import * as React from 'react';
import type { CoiExtraction } from '@workspace/api-client-react';

export type CertificateReading = {
  id: string;
  pages: number[];
  extraction: CoiExtraction;
  checkboxAudit?: unknown;
  method?: string;
  issues?: string[];
  sourceReadings?: Array<{
    method: string;
    pages: number[];
    extraction: CoiExtraction;
    checkboxAudit?: unknown;
    issues?: string[];
  }>;
};

export type DocumentPageReading = {
  page: number;
  kind: string;
  certificateId: string | null;
  evidence: string;
};

export type CoiDocumentReadingData = {
  certificates?: CertificateReading[];
  documentPages?: DocumentPageReading[];
  documentIssues?: string[];
  readingProvenance?: unknown;
  requiresDocumentReview?: boolean;
};

export function needsWholeDocumentReview(data: CoiDocumentReadingData): boolean {
  return data.requiresDocumentReview === true || (data.certificates?.length ?? 0) > 1;
}

/** Source readings are inspectable, never client-supplied approval authority. */
export function CoiDocumentReading({ data }: { data: CoiDocumentReadingData }): React.ReactElement | null {
  const blocked = needsWholeDocumentReview(data);
  if (!data.certificates?.length && !data.documentPages?.length && !data.readingProvenance) return null;
  return (
    <section className="rounded-md border bg-card p-5 space-y-4" data-testid="coi-document-reading">
      <div>
        <h2 className="font-semibold">Certificate and page readings</h2>
        {blocked && (
          <p className="mt-2 text-sm text-destructive" role="status">
            Document-level review required. All separate certificate readings are preserved below.
            This screen cannot save multiple certificates or unresolved page associations from one file.
            No certificate will be saved by selecting only the first result.
          </p>
        )}
      </div>
      {!!data.documentIssues?.length && (
        <ul className="list-disc pl-5 text-sm space-y-1">
          {data.documentIssues.map((issue, index) => <li key={`${index}:${issue}`}>{issue}</li>)}
        </ul>
      )}
      {!!data.documentPages?.length && (
        <div className="space-y-2">
          <h3 className="text-sm font-medium">Page inventory</h3>
          <ul className="space-y-2 text-sm">
            {data.documentPages.map((page, index) => (
              <li key={`${page.page}:${index}`} className="rounded border p-2">
                <strong>Page {page.page}</strong> · {page.kind}
                {' · '}{page.certificateId || 'Association unresolved'}
                <p className="mt-1 text-muted-foreground whitespace-pre-wrap">{page.evidence}</p>
              </li>
            ))}
          </ul>
        </div>
      )}
      {data.certificates?.map((certificate, index) => (
        <details key={`${certificate.id}:${index}`} className="rounded border p-3" open={blocked}>
          <summary className="cursor-pointer text-sm font-medium">
            Certificate {index + 1}: {certificate.extraction.insuredLegalName || 'Insured unreadable'}
            {' — '}pages {certificate.pages.join(', ') || 'unresolved'}
            {certificate.method ? ` (${certificate.method})` : ''}
          </summary>
          <div className="mt-3 space-y-2 text-sm">
            <p>Reference: {certificate.id}</p>
            <p>Insurer roster: {certificate.extraction.insurers.join('; ') || 'Not stated'}</p>
            <p>{certificate.extraction.policies.length} policy reading(s). Values below are proposed readings, not saved policy records.</p>
            <ul className="list-disc pl-5">
              {[...new Set([...(certificate.issues ?? []), ...certificate.extraction.uncertainFields])].map(issue => (
                <li key={issue}>{issue}</li>
              ))}
            </ul>
            {!!certificate.sourceReadings?.length && (
              <div className="space-y-2 rounded border border-amber-500/30 bg-amber-500/5 p-3">
                <p className="font-medium">Independent source readings</p>
                <p className="text-xs text-muted-foreground">
                  These readings are kept side-by-side; a disagreement remains blocked until resolved from the source document.
                </p>
                {certificate.sourceReadings.map((reading, readingIndex) => (
                  <details key={`${reading.method}:${readingIndex}`} open>
                    <summary className="cursor-pointer text-xs font-medium">
                      {reading.method} reading — {reading.extraction.insuredLegalName || 'Insured unreadable'}
                      {' — '}pages {reading.pages.join(', ')}
                    </summary>
                    <pre className="mt-2 max-h-72 overflow-auto rounded bg-muted p-2 text-xs whitespace-pre-wrap break-all">
                      {JSON.stringify(reading, null, 2)}
                    </pre>
                  </details>
                ))}
              </div>
            )}
            <details>
              <summary className="cursor-pointer">Complete extraction and selection audit</summary>
              <pre className="mt-2 max-h-96 overflow-auto rounded bg-muted p-3 text-xs whitespace-pre-wrap break-all">
                {JSON.stringify({ extraction: certificate.extraction, checkboxAudit: certificate.checkboxAudit ?? null }, null, 2)}
              </pre>
            </details>
          </div>
        </details>
      ))}
      {data.readingProvenance != null && (
        <details>
          <summary className="cursor-pointer text-sm font-medium">Original field values and page provenance</summary>
          <pre className="mt-2 max-h-96 overflow-auto rounded bg-muted p-3 text-xs whitespace-pre-wrap break-all">
            {JSON.stringify(data.readingProvenance, null, 2)}
          </pre>
        </details>
      )}
    </section>
  );
}