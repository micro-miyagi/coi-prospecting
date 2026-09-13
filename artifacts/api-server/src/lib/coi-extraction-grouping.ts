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
  /**
   * Independent readers of the same page group are retained rather than
   * replacing one another.  `extraction` is the current proposed reading;
   * this collection is the reviewable source record when readers differ.
   */
  sourceReadings?: Array<{
    method: "acroform" | "visual";
    pages: number[];
    extraction: TExtraction;
    checkboxAudit?: TAudit;
    issues?: string[];
  }>;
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

export function samePageGroup(left: readonly number[], right: readonly number[]) {
  return left.length === right.length &&
    left.every((page) => right.includes(page));
}