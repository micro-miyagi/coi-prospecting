import * as Dialog from "@radix-ui/react-dialog";
import { ChevronDown, ChevronRight, Menu, X } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Link, useLocation } from "wouter";

export function AppShell({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);

  const isHome = location === '/';
  const isCustodians = location.startsWith('/public-entities');
  const isVendors = location.startsWith('/companies');
  const isAccounts = isCustodians || isVendors;

  const isRequests =
    location.startsWith("/records-requests") ||
    location.startsWith("/deliveries");
  const isVendorLists = location.startsWith('/returned-business-records');
  const isCOIs = location.startsWith('/coi-records');
  const isRecords = isRequests || isVendorLists || isCOIs;

  const isReview = location.startsWith('/review-items');
  const isRisk = location.startsWith('/commercial-risk-profiles');

  const [accountsOpen, setAccountsOpen] = useState(isAccounts);
  const [recordsOpen, setRecordsOpen] = useState(isRecords);

  useEffect(() => {
    if (isAccounts) setAccountsOpen(true);
    if (isRecords) setRecordsOpen(true);
  }, [isAccounts, isRecords]);

  useEffect(() => {
    setMobileOpen(false);
  }, [location]);

  const navItemClass = (isActive: boolean) =>
    `px-3 py-2 text-sm font-semibold tracking-[0.04em] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring ${isActive ? "bg-primary text-primary-foreground" : "text-foreground hover:bg-muted"}`;

  const navChildClass =
    "px-3 py-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring";

  const NavContent = ({ idSuffix }: { idSuffix: string }) => (
    <nav className="flex flex-col space-y-1.5 p-4 font-sans" aria-label="Primary navigation">
      <Link href="/" className={navItemClass(isHome)} data-testid={idSuffix === "desktop" ? "link-home" : "link-home-mobile"} aria-current={isHome ? "page" : undefined}>HOME</Link>

      <div className="flex flex-col">
        <button
          onClick={() => setAccountsOpen(!accountsOpen)}
          className={`w-full flex items-center justify-between px-3 py-2 text-sm font-medium rounded transition-colors ${isAccounts ? 'bg-primary text-primary-foreground' : 'hover:bg-muted text-foreground'}`}
          aria-expanded={accountsOpen}
          aria-controls={`accounts-navigation-${idSuffix}`}
          data-testid={`button-toggle-accounts-${idSuffix}`}
        >
          <span>ACCOUNTS</span>
          {accountsOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        </button>
        {accountsOpen && (
          <div id={`accounts-navigation-${idSuffix}`} className="flex flex-col pl-6 py-1 space-y-1">
            <Link href="/public-entities" className={navChildClass} data-testid={idSuffix === "desktop" ? "link-public-entities" : "link-public-entities-mobile"} aria-current={isCustodians ? "page" : undefined}>Custodians</Link>
            <Link href="/companies" className={navChildClass} data-testid={idSuffix === "desktop" ? "link-companies" : "link-companies-mobile"} aria-current={isVendors ? "page" : undefined}>Vendors</Link>
          </div>
        )}
      </div>

      <div className="flex flex-col">
        <button
          onClick={() => setRecordsOpen(!recordsOpen)}
          className={`w-full flex items-center justify-between px-3 py-2 text-sm font-medium rounded transition-colors ${isRecords ? 'bg-primary text-primary-foreground' : 'hover:bg-muted text-foreground'}`}
          aria-expanded={recordsOpen}
          aria-controls={`records-navigation-${idSuffix}`}
          data-testid={`button-toggle-records-${idSuffix}`}
        >
          <span>RECORDS</span>
          {recordsOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        </button>
        {recordsOpen && (
          <div id={`records-navigation-${idSuffix}`} className="flex flex-col pl-6 py-1 space-y-1">
            <Link href="/records-requests" className={navChildClass} data-testid={idSuffix === "desktop" ? "link-records-requests" : "link-records-requests-mobile"} aria-current={isRequests ? "page" : undefined}>Requests</Link>
            <Link href="/returned-business-records" className={navChildClass} data-testid={idSuffix === "desktop" ? "link-returned-business-records" : "link-returned-business-records-mobile"} aria-current={isVendorLists ? "page" : undefined}>Vendor Lists</Link>
            <Link href="/coi-records" className={navChildClass} data-testid={idSuffix === "desktop" ? "link-coi-records" : "link-coi-records-mobile"} aria-current={isCOIs ? "page" : undefined}>COIs</Link>
          </div>
        )}
      </div>

      <Link href="/review-items" className={navItemClass(isReview)} data-testid={idSuffix === "desktop" ? "link-review-items" : "link-review-items-mobile"}>REVIEW QUEUE</Link>
      <Link href="/commercial-risk-profiles" className={navItemClass(isRisk)} data-testid={idSuffix === "desktop" ? "nav-risk-profiles" : "nav-risk-profiles-mobile"}>RISK PROFILES</Link>
    </nav>
  );

  return (
    <Dialog.Root open={mobileOpen} onOpenChange={setMobileOpen}>
    <div className="min-h-[100dvh] flex bg-background text-foreground font-sans">
      {/* Desktop Rail */}
      <aside className="hidden md:flex flex-col w-[260px] border-r border-border bg-sidebar shrink-0">
        <div className="h-[60px] flex items-center px-6 border-b border-border shrink-0">
          <Link href="/" className="font-display font-bold tracking-widest text-[13px] text-sidebar-foreground" data-testid="link-brand">
            <span data-testid="icon-brand">INSURANCE DATA</span>
          </Link>
        </div>
        <div className="flex-1 overflow-y-auto">
          <NavContent idSuffix="desktop" />
        </div>
      </aside>

      <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-40 bg-black/50 md:hidden" />
          <Dialog.Content className="fixed inset-y-0 left-0 z-50 flex h-full w-4/5 max-w-[280px] flex-col border-r border-border bg-sidebar shadow-xl focus:outline-none md:hidden">
            <div className="h-[60px] flex items-center justify-between px-6 border-b border-border shrink-0">
              <Link href="/" className="font-display font-bold tracking-widest text-[13px] text-sidebar-foreground" onClick={() => setMobileOpen(false)} data-testid="link-mobile-brand">
                INSURANCE DATA
              </Link>
              <Dialog.Close asChild>
                <button className="p-2 -mr-2 text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring" aria-label="Close navigation" data-testid="button-close-mobile-navigation">
                  <X size={20} />
                </button>
              </Dialog.Close>
            </div>
            <Dialog.Title className="sr-only">Primary navigation</Dialog.Title>
            <Dialog.Description className="sr-only">Navigate the Insurance Data workspace.</Dialog.Description>
            <div className="flex-1 overflow-y-auto">
              <NavContent idSuffix="mobile" />
            </div>
          </Dialog.Content>
      </Dialog.Portal>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-[60px] border-b border-border flex items-center justify-between px-4 md:px-8 bg-card shrink-0">
          <div className="flex items-center">
            <Dialog.Trigger asChild>
              <button className="md:hidden p-2 -ml-2 text-foreground mr-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label="Open navigation" data-testid="button-open-mobile-navigation">
                <Menu size={20} />
              </button>
            </Dialog.Trigger>
          </div>
          <div className="font-display font-bold text-lg tracking-wider text-foreground">MC</div>
        </header>
        <main className="flex-1 overflow-auto bg-background">
          {children}
        </main>
      </div>
    </div>
    </Dialog.Root>
  );
}
