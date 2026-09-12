/**
 * The persistence model currently represents one COI per source file. Keep
 * document-level reading metadata separate from the extraction itself so a
 * multi-certificate upload cannot accidentally be reduced to its first item.
 */
export type CoiDocumentPage = {
  page: number;
  kind: "certificate" | "continuation" | "unknown" | "blank";
  certificateId: string | null;
  evidence: string;
};

export type CoiCertificateResult<TExtraction, TAudit = unknown> = {
  id: string;
  pages: number[];
  extraction: TExtraction;
  checkboxAudit?: TAudit;
  method?: "acroform" | "visual";
  issues?: string[];
};

export function hasGroupedCoiCertificates<TExtraction>(
  certificates: readonly CoiCertificateResult<TExtraction>[],
) {
  return certificates.length > 1;
}

export function groupReviewSummary<TExtraction>(
  certificates: readonly CoiCertificateResult<TExtraction>[],
) {
  return certificates.length > 1
    ? `COI extraction needs review: ${certificates.length} separate certificates were found in one source file.`
    : "COI extraction needs review: insured identity or fields are uncertain.";
}