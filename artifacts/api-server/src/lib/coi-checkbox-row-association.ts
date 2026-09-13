type SourcePolicy = {
  coverage: string | null;
  evidence: readonly { page: number; text: string }[];
};

const coverageNames = [
  /\b(?:commercial general liability|general liability|cgl|gl)\b/,
  /\b(?:automobile liability|auto liability|automobile|auto)\b/,
  /\bumbrella(?: liability| liab)?\b/,
  /\bexcess(?: liability| liab)?\b/,
  /\b(?:workers compensation|workers comp|worker s compensation|workers compensation and employers liability|employers liability|employer s liability|wc)\b/,
  /\b(?:professional liability|errors and omissions|e o)\b/,
  /\b(?:employment practices liability|epli)\b/,
  /\bcrime\b/,
  /\b(?:commercial property|property)\b/,
] as const;

const words = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const coverageKeys = (text: string) => coverageNames.flatMap((pattern, index) =>
  pattern.test(words(text)) ? [index] : [],
);

/**
 * Resolve the observation against policy source evidence, not its array index,
 * editable policy number, or an arbitrary model-generated row name.
 */
export function visualCheckboxRowIssue(
  policies: readonly SourcePolicy[],
  policyIndex: number,
  evidence: { page: number; text: string; policyRow?: string },
): string | undefined {
  const target = policies[policyIndex];
  if (!target) return "Checkbox observation references a missing policy row.";
  const label = target.coverage ?? `Policy ${policyIndex + 1}`;
  const row = evidence.policyRow ? words(evidence.policyRow) : "";
  const targetKeys = coverageKeys(target.coverage ?? "");
  const declaredKeys = coverageKeys(evidence.policyRow ?? "");
  // Prose is not required to use a particular sentence. But an explicit
  // coverage-row statement must not contradict the typed descriptor either.
  const prose = words(evidence.text);
  const proseKeys = coverageNames.flatMap((pattern, index) => {
    const match = pattern.exec(prose);
    if (!match) return [];
    const after = prose.slice(match.index + match[0].length);
    const before = prose.slice(0, match.index);
    return /^\s+(?:coverage\s+)?row\b/.test(after) ||
      /\brow\s+(?:for|of)\s*$/.test(before) ? [index] : [];
  });
  const namedKeys = [...new Set([...declaredKeys, ...proseKeys])];
  if (namedKeys.some((key) => !targetKeys.includes(key))) {
    return `${label}: checkbox source row explicitly identifies a different coverage; reconcile the observation with the policy's source row.`;
  }
  const onPage = policies.map((policy, index) => ({ policy, index }))
    .filter(({ policy }) => policy.evidence.some((entry) => entry.page === evidence.page));
  if (!onPage.some(({ index }) => index === policyIndex)) {
    return `${label}: checkbox source row is not on the policy's source page.`;
  }
  // A descriptor is useful only if independently present in the stored policy
  // evidence. Do not let a matching page or a made-up "row-1" resolve two rows.
  const anchored = row ? onPage.filter(({ policy }) => policy.evidence.some((entry) =>
    entry.page === evidence.page &&
    ` ${words(entry.text)} `.includes(` ${row} `),
  )) : [];
  if (anchored.length === 1) {
    return anchored[0]!.index === policyIndex ? undefined :
      `${label}: checkbox source row belongs to another policy's source evidence.`;
  }
  const candidates = namedKeys.length ? onPage.filter(({ policy }) => {
    const keys = coverageKeys(policy.coverage ?? "");
    return namedKeys.every((key) => keys.includes(key));
  }) : onPage;
  if (candidates.length === 1 && candidates[0]!.index === policyIndex) return undefined;
  return `${label}: checkbox source-row association is ambiguous on page ${evidence.page}; identify the coverage row using its source evidence.`;
}