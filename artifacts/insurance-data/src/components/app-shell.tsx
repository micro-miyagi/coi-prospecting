import { Building2, BriefcaseBusiness, ChevronRight, ClipboardCheck, ClipboardList, FileArchive, ShieldCheck, BadgeCheck, ListChecks } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link, useLocation } from 'wouter';

export function AppShell({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  const isDirectory = location === '/' || location.startsWith('/public-entities');
  const isRecordsRequests = location.startsWith('/records-requests');
  const isReturnedBusinessRecords = location.startsWith('/returned-business-records');
  const isCoiRecords = location.startsWith('/coi-records');
  const isCompanies = location.startsWith('/companies');
  const isRiskProfiles = location.startsWith('/commercial-risk-profiles');
  const isReviewItems = location.startsWith('/review-items');

  return (
    <div className="min-h-[100dvh] bg-background text-foreground">
      <aside className="fixed inset-y-0 left-0 z-20 hidden w-[248px] flex-col bg-sidebar text-sidebar-foreground md:flex">
        <div className="flex h-[74px] items-center border-b border-sidebar-border px-7">
          <Link href="/" className="flex items-center gap-3" data-testid="link-brand">
            <span className="flex h-8 w-8 items-center justify-center rounded-[9px] bg-sidebar-primary text-sidebar-primary-foreground" data-testid="icon-brand">
              <ShieldCheck size={18} strokeWidth={2.3} />
            </span>
            <span>
              <span className="block font-serif text-[21px] leading-none tracking-[-0.03em]">Insurance Data</span>
              <span className="mt-1 block font-mono text-[9px] uppercase tracking-[0.17em] text-sidebar-foreground/55">Operations workspace</span>
            </span>
          </Link>
        </div>

        <div className="flex-1 px-4 py-7">
          <p className="px-3 font-mono text-[10px] uppercase tracking-[0.18em] text-sidebar-foreground/40">Workspace</p>
          <nav className="mt-3 space-y-1" aria-label="Primary navigation">
            <Link
              href="/"
              className={`group flex items-center gap-3 rounded-md px-3 py-2.5 text-sm ${isDirectory ? 'bg-sidebar-accent text-sidebar-accent-foreground' : 'text-sidebar-foreground/65 hover:bg-sidebar-accent/70 hover:text-sidebar-foreground'}`}
              data-testid="link-public-entities"
            >
              <Building2 size={17} strokeWidth={1.8} />
              <span className="flex-1">Public entities</span>
              {isDirectory && <ChevronRight size={14} className="text-sidebar-primary" />}
            </Link>
            <Link
              href="/records-requests"
              className={`group flex items-center gap-3 rounded-md px-3 py-2.5 text-sm ${isRecordsRequests ? 'bg-sidebar-accent text-sidebar-accent-foreground' : 'text-sidebar-foreground/65 hover:bg-sidebar-accent/70 hover:text-sidebar-foreground'}`}
              data-testid="link-records-requests"
            >
              <ClipboardList size={17} strokeWidth={1.8} />
              <span className="flex-1">Records requests</span>
              {isRecordsRequests && <ChevronRight size={14} className="text-sidebar-primary" />}
            </Link>
            <Link
              href="/companies"
              className={`group flex items-center gap-3 rounded-md px-3 py-2.5 text-sm ${isCompanies ? 'bg-sidebar-accent text-sidebar-accent-foreground' : 'text-sidebar-foreground/65 hover:bg-sidebar-accent/70 hover:text-sidebar-foreground'}`}
              data-testid="link-companies"
            >
              <BriefcaseBusiness size={17} strokeWidth={1.8} />
              <span className="flex-1">Companies</span>
              {isCompanies && <ChevronRight size={14} className="text-sidebar-primary" />}
            </Link>
            <Link
              href="/returned-business-records"
              className={`group flex items-center gap-3 rounded-md px-3 py-2.5 text-sm ${isReturnedBusinessRecords ? 'bg-sidebar-accent text-sidebar-accent-foreground' : 'text-sidebar-foreground/65 hover:bg-sidebar-accent/70 hover:text-sidebar-foreground'}`}
              data-testid="link-returned-business-records"
            >
              <FileArchive size={17} strokeWidth={1.8} />
              <span className="flex-1">Returned business records</span>
              {isReturnedBusinessRecords && <ChevronRight size={14} className="text-sidebar-primary" />}
            </Link>
            <Link
              href="/coi-records"
              className={`group flex items-center gap-3 rounded-md px-3 py-2.5 text-sm ${isCoiRecords ? 'bg-sidebar-accent text-sidebar-accent-foreground' : 'text-sidebar-foreground/65 hover:bg-sidebar-accent/70 hover:text-sidebar-foreground'}`}
              data-testid="link-coi-records"
            >
              <BadgeCheck size={17} strokeWidth={1.8} />
              <span className="flex-1">COI records</span>
              {isCoiRecords && <ChevronRight size={14} className="text-sidebar-primary" />}
            </Link>
            <Link
              href="/commercial-risk-profiles"
              className={`group flex items-center gap-3 rounded-md px-3 py-2.5 text-sm ${isRiskProfiles ? 'bg-sidebar-accent text-sidebar-accent-foreground' : 'text-sidebar-foreground/65 hover:bg-sidebar-accent/70 hover:text-sidebar-foreground'}`}
              data-testid="nav-risk-profiles"
            >
              <ClipboardCheck size={17} strokeWidth={1.8} />
              <span className="flex-1">Risk profiles</span>
              {isRiskProfiles && <ChevronRight size={14} className="text-sidebar-primary" />}
            </Link>
            <Link
              href="/review-items"
              className={`group flex items-center gap-3 rounded-md px-3 py-2.5 text-sm ${isReviewItems ? 'bg-sidebar-accent text-sidebar-accent-foreground' : 'text-sidebar-foreground/65 hover:bg-sidebar-accent/70 hover:text-sidebar-foreground'}`}
              data-testid="link-review-items"
            >
              <ListChecks size={17} strokeWidth={1.8} />
              <span className="flex-1">Review queue</span>
              {isReviewItems && <ChevronRight size={14} className="text-sidebar-primary" />}
            </Link>
          </nav>
        </div>

        <div className="border-t border-sidebar-border px-7 py-5">
          <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-sidebar-foreground/40">Internal only</p>
          <p className="mt-2 text-xs leading-relaxed text-sidebar-foreground/60">Public records operations<br />v0.1 · Connected</p>
        </div>
      </aside>

      <div className="md:pl-[248px]">
        <header className="flex h-[66px] items-center justify-between border-b border-border bg-card/80 px-5 backdrop-blur-sm md:hidden">
          <Link href="/" className="flex items-center gap-2.5" data-testid="link-mobile-brand">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary text-primary-foreground"><ShieldCheck size={16} /></span>
            <span className="font-serif text-lg tracking-[-0.03em]">Insurance Data</span>
          </Link>
          <span className="font-mono text-[9px] uppercase tracking-[0.15em] text-muted-foreground">Internal</span>
        </header>
        <main className="min-h-[calc(100dvh-66px)] md:min-h-[100dvh]">{children}</main>
      </div>
    </div>
  );
}