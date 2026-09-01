import { AlertCircle, CheckCircle2 } from 'lucide-react';
import type { CommercialRiskProfile } from '@workspace/api-client-react';

export function CommercialRiskProfileReadiness({
  profile,
}: {
  profile: CommercialRiskProfile;
}) {
  const { isReady, missingRequirements } = profile.publicationReadiness;

  return (
    <section
      className={`rounded-lg border p-5 shadow-xs sm:p-6 ${
        isReady
          ? 'border-chart-3/35 bg-chart-3/5'
          : 'border-border bg-card'
      }`}
      data-testid="card-commercial-risk-profile-readiness"
    >
      <div className="flex items-start gap-3">
        <span
          className={`mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full ${
            isReady
              ? 'bg-chart-3/15 text-chart-3'
              : 'bg-accent/35 text-primary'
          }`}
        >
          {isReady ? <CheckCircle2 size={17} /> : <AlertCircle size={17} />}
        </span>
        <div className="min-w-0">
          <p className="font-mono text-[10px] uppercase tracking-[0.15em] text-primary/70">
            Publication readiness
          </p>
          <h2
            className="mt-1 font-serif text-[24px] tracking-[-0.03em]"
            data-testid="heading-commercial-risk-profile-readiness"
          >
            {isReady ? 'Ready to publish' : 'Not ready to publish'}
          </h2>
          {!isReady && (
            <ul
              className="mt-3 space-y-1.5 text-sm leading-6 text-muted-foreground"
              data-testid="list-commercial-risk-profile-readiness-missing"
            >
              {missingRequirements.map((requirement) => (
                <li className="flex gap-2" key={requirement}>
                  <span aria-hidden="true">•</span>
                  <span>{requirement}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}