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
      className={`rounded-[6px] border p-5 shadow-none sm:p-6 ${
        isReady
          ? 'border-[#DDDDDD] bg-[#FFFFFF]'
          : 'border-[#DDDDDD] bg-[#FFFFFF]'
      }`}
      data-testid="card-commercial-risk-profile-readiness"
    >
      <div className="flex items-start gap-3">
        <span
          className={`mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-[6px] ${
            isReady
              ? 'bg-[#FFFFFF] text-chart-3'
              : 'bg-[#FFFFFF] text-[#111111]'
          }`}
        >
          {isReady ? <CheckCircle2 size={17} /> : <AlertCircle size={17} />}
        </span>
        <div className="min-w-0">
          <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">
            Publication readiness
          </p>
          <h2
            className="mt-1 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]"
            data-testid="heading-commercial-risk-profile-readiness"
          >
            {isReady ? 'Ready to publish' : 'Not ready to publish'}
          </h2>
          {!isReady && (
            <ul
              className="mt-3 space-y-1.5 text-[14px] text-[#666666]"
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