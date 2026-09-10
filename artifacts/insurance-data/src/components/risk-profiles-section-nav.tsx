import { Link, useLocation } from 'wouter';

export function RiskProfilesSectionNav() {
  const [location] = useLocation();
  const isCoiView = location.startsWith('/coi-records');

  const viewClass = (isActive: boolean) =>
    `inline-flex h-9 items-center justify-center rounded-md border px-4 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#111111] focus-visible:ring-offset-2 ${
      isActive
        ? 'border-[#111111] bg-[#111111] text-[#FFFFFF]'
        : 'border-[#DDDDDD] bg-[#FFFFFF] text-[#111111] hover:bg-[#F5F5F5]'
    }`;

  return (
    <nav className="mb-7 flex items-center gap-2" aria-label="Risk Profiles views">
      <Link
        href="/commercial-risk-profiles"
        className={viewClass(!isCoiView)}
        aria-current={!isCoiView ? 'page' : undefined}
        data-testid="link-risk-profiles-view"
      >
        Risk Profiles
      </Link>
      <Link
        href="/coi-records"
        className={viewClass(isCoiView)}
        aria-current={isCoiView ? 'page' : undefined}
        data-testid="link-cois-view"
      >
        COIs
      </Link>
    </nav>
  );
}