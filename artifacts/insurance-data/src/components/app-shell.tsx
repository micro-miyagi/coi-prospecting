import * as Dialog from "@radix-ui/react-dialog";
import { ChevronDown, ChevronRight, Menu, X } from "lucide-react";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { getNewYorkDateInputValue, type DashboardDateRange, type DashboardPeriod } from "@/lib/home-dashboard";

const DashboardPeriodContext = createContext<{
  period: DashboardPeriod;
  setPeriod: (period: DashboardPeriod) => void;
  customRange: DashboardDateRange;
  setCustomRange: (range: DashboardDateRange) => void;
} | null>(null);

export function useDashboardPeriod() {
  const context = useContext(DashboardPeriodContext);
  if (!context) {
    throw new Error("useDashboardPeriod must be used within AppShell");
  }
  return context;
}

export function AppShell({ children }: { children: ReactNode }) {
  const [location, navigate] = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [period, setPeriod] = useState<DashboardPeriod>("Today");
  const [selectedPeriod, setSelectedPeriod] = useState<DashboardPeriod>("Today");
  const [customRangeOpen, setCustomRangeOpen] = useState(false);
  const customRangeAutoOpeningRef = useRef(false);
  const [customRange, setCustomRange] = useState<DashboardDateRange>(() => {
    const today = getNewYorkDateInputValue();
    return { start: today, end: today };
  });
  const [draftCustomRange, setDraftCustomRange] = useState<DashboardDateRange>(customRange);

  const openCustomRangeAfterSelect = () => {
    if (customRangeAutoOpeningRef.current) return;
    customRangeAutoOpeningRef.current = true;
    window.setTimeout(() => {
      setCustomRangeOpen(true);
      window.setTimeout(() => {
        customRangeAutoOpeningRef.current = false;
      }, 500);
    }, 150);
  };

  const isHome = location === '/';
  const isCustodians = location.startsWith('/public-entities');
  const isVendors = location.startsWith('/companies');
  const isAccounts = isCustodians || isVendors;

  const isRequests = location.startsWith("/records-requests") || location.startsWith("/deliveries");
  const isVendorLists = location.startsWith('/returned-business-records');
  const isCOIs = location.startsWith('/coi-records');
  const isRecords = isRequests || isVendorLists || isCOIs;

  const isReview = location.startsWith('/review-items');
  const isRisk = location.startsWith('/commercial-risk-profiles');
  const routePrimarySection = isAccounts
    ? "accounts"
    : isRecords
      ? "records"
      : isReview
        ? "review"
        : isRisk
          ? "risk"
          : "home";

  const [accountsOpen, setAccountsOpen] = useState(isAccounts);
  const [recordsOpen, setRecordsOpen] = useState(isRecords);
  const [activePrimarySection, setActivePrimarySection] = useState(routePrimarySection);

  useEffect(() => {
    setAccountsOpen(isAccounts);
    setRecordsOpen(isRecords);
  }, [isAccounts, isRecords]);

  useEffect(() => {
    setMobileOpen(false);
    setActivePrimarySection(routePrimarySection);
  }, [location, routePrimarySection]);

  const navItemClass = (isActive: boolean) =>
    `w-full flex items-center px-[12px] py-[8px] text-[12px] font-display font-bold uppercase tracking-[0.14em] transition-colors rounded-[6px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#111111] focus-visible:ring-offset-2 ${isActive ? "bg-[#F0F0F0] text-[#111111]" : "app-nav-item-inactive text-[#111111] hover:bg-[#F5F5F5]"}`;

  const navChildClass = (isActive: boolean) =>
    `block rounded-[6px] px-[12px] py-[6px] font-sans text-[14px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#111111] focus-visible:ring-offset-2 ${isActive ? "bg-[#F0F0F0] font-medium text-[#111111]" : "text-[#444444] hover:bg-[#F5F5F5] hover:text-[#111111]"}`;

  const NavContent = ({ idSuffix }: { idSuffix: string }) => (
    <nav className="flex flex-col space-y-[20px]" aria-label="Primary navigation">
      <div className="flex flex-col">
        <Link href="/" onClick={() => setActivePrimarySection("home")} className={navItemClass(activePrimarySection === "home")} data-testid={idSuffix === "desktop" ? "link-home" : "link-home-mobile"} aria-current={isHome ? "page" : undefined}>HOME</Link>
      </div>

      <div className="flex flex-col">
        <button
          onClick={() => {
            setActivePrimarySection("accounts");
            if (accountsOpen) {
              setAccountsOpen(false);
            } else {
              setAccountsOpen(true);
              setRecordsOpen(false);
              navigate("/public-entities");
            }
          }}
          className={navItemClass(activePrimarySection === "accounts") + " justify-between group"}
          aria-expanded={accountsOpen}
          aria-controls={`accounts-navigation-${idSuffix}`}
          data-testid={`button-toggle-accounts-${idSuffix}`}
        >
          <span>ACCOUNTS</span>
          <ChevronRight size={14} className={`text-[#999999] transition-transform duration-200 ${accountsOpen ? 'rotate-90' : ''}`} />
        </button>
        {accountsOpen && (
          <div id={`accounts-navigation-${idSuffix}`} className="ml-[12px] mt-1 flex flex-col space-y-1 border-l border-[#E5E5E5] pl-[12px]">
             <Link href="/public-entities" onClick={() => setActivePrimarySection("accounts")} className={navChildClass(isCustodians)} data-testid={idSuffix === "desktop" ? "link-public-entities" : "link-public-entities-mobile"} aria-current={isCustodians ? "page" : undefined}>Custodians</Link>
             <Link href="/companies" onClick={() => setActivePrimarySection("accounts")} className={navChildClass(isVendors)} data-testid={idSuffix === "desktop" ? "link-companies" : "link-companies-mobile"} aria-current={isVendors ? "page" : undefined}>Vendors</Link>
          </div>
        )}
      </div>

      <div className="flex flex-col">
        <button
          onClick={() => {
            setActivePrimarySection("records");
            if (recordsOpen) {
              setRecordsOpen(false);
            } else {
              setRecordsOpen(true);
              setAccountsOpen(false);
              navigate("/records-requests");
            }
          }}
          className={navItemClass(activePrimarySection === "records") + " justify-between group"}
          aria-expanded={recordsOpen}
          aria-controls={`records-navigation-${idSuffix}`}
          data-testid={`button-toggle-records-${idSuffix}`}
        >
          <span>RECORDS</span>
          <ChevronRight size={14} className={`text-[#999999] transition-transform duration-200 ${recordsOpen ? 'rotate-90' : ''}`} />
        </button>
        {recordsOpen && (
          <div id={`records-navigation-${idSuffix}`} className="ml-[12px] mt-1 flex flex-col space-y-1 border-l border-[#E5E5E5] pl-[12px]">
             <Link href="/records-requests" onClick={() => setActivePrimarySection("records")} className={navChildClass(isRequests)} data-testid={idSuffix === "desktop" ? "link-records-requests" : "link-records-requests-mobile"} aria-current={isRequests ? "page" : undefined}>Requests</Link>
             <Link href="/returned-business-records" onClick={() => setActivePrimarySection("records")} className={navChildClass(isVendorLists)} data-testid={idSuffix === "desktop" ? "link-returned-business-records" : "link-returned-business-records-mobile"} aria-current={isVendorLists ? "page" : undefined}>Vendor Lists</Link>
             <Link href="/coi-records" onClick={() => setActivePrimarySection("records")} className={navChildClass(isCOIs)} data-testid={idSuffix === "desktop" ? "link-coi-records" : "link-coi-records-mobile"} aria-current={isCOIs ? "page" : undefined}>COIs</Link>
          </div>
        )}
      </div>

      <div className="flex flex-col space-y-[20px]">
        <Link href="/review-items" onClick={() => setActivePrimarySection("review")} className={navItemClass(activePrimarySection === "review")} data-testid={idSuffix === "desktop" ? "link-review-items" : "link-review-items-mobile"}>REVIEW QUEUE</Link>
        <Link href="/commercial-risk-profiles" onClick={() => setActivePrimarySection("risk")} className={navItemClass(activePrimarySection === "risk")} data-testid={idSuffix === "desktop" ? "nav-risk-profiles" : "nav-risk-profiles-mobile"}>RISK PROFILES</Link>
      </div>
    </nav>
  );

  return (
    <DashboardPeriodContext.Provider value={{ period, setPeriod, customRange, setCustomRange }}>
    <Dialog.Root open={mobileOpen} onOpenChange={setMobileOpen}>
    <div className="h-[100dvh] overflow-hidden bg-[#FFFFFF] text-[#111111] font-sans">
      {/* Desktop Rail */}
      <aside className="fixed inset-y-0 left-0 hidden w-[240px] flex-col border-r border-[#DDDDDD] bg-[#FFFFFF] md:flex">
        <div className="h-[60px] flex items-center px-[20px] shrink-0">
          <Link href="/" className="whitespace-nowrap font-display text-[24px] font-bold tracking-[0.025em] text-[#111111]" data-testid="link-brand">
            <span data-testid="icon-brand">Insurance Data</span>
          </Link>
        </div>
        <div className="flex-1 overflow-y-auto px-[20px] py-[20px]">
          <NavContent idSuffix="desktop" />
        </div>
      </aside>

      <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-40 bg-[#111111]/50 md:hidden" />
          <Dialog.Content className="fixed inset-y-0 left-0 z-50 flex h-full w-4/5 max-w-[280px] flex-col border-r border-[#DDDDDD] bg-[#FFFFFF] shadow-none focus:outline-none md:hidden">
            <div className="h-[60px] flex items-center justify-between px-[20px] shrink-0">
              <Link href="/" className="whitespace-nowrap font-display text-[24px] font-bold tracking-[0.025em] text-[#111111]" onClick={() => setMobileOpen(false)} data-testid="link-mobile-brand">
                Insurance Data
              </Link>
              <Dialog.Close asChild>
                <button className="-mr-2 rounded-[6px] p-2 text-[#111111] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#111111] focus-visible:ring-offset-2" aria-label="Close navigation" data-testid="button-close-mobile-navigation">
                  <X size={20} />
                </button>
              </Dialog.Close>
            </div>
            <Dialog.Title className="sr-only">Primary navigation</Dialog.Title>
            <Dialog.Description className="sr-only">Navigate the Insurance Data workspace.</Dialog.Description>
            <div className="flex-1 overflow-y-auto p-[20px]">
              <NavContent idSuffix="mobile" />
            </div>
          </Dialog.Content>
      </Dialog.Portal>

      {/* Main Content Area */}
       <div className="flex h-full min-w-0 flex-col md:ml-[240px]">
        <header className="h-[60px] border-b border-[#DDDDDD] flex items-center justify-between px-4 md:px-8 bg-[#FFFFFF] shrink-0">
          <div className="flex items-center">
            <Dialog.Trigger asChild>
              <button className="-ml-2 mr-4 rounded-[6px] p-2 text-[#111111] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#111111] focus-visible:ring-offset-2 md:hidden" aria-label="Open navigation" data-testid="button-open-mobile-navigation">
                <Menu size={20} />
              </button>
            </Dialog.Trigger>
          </div>
           {isHome && (
             <div className="flex shrink-0 items-center gap-2">
               <Select
                 value={selectedPeriod}
                 onOpenChange={(open) => {
                   if (!open && selectedPeriod === "Custom") {
                     openCustomRangeAfterSelect();
                   }
                 }}
                 onValueChange={(value) => {
                   const nextPeriod = value as DashboardPeriod;
                   if (nextPeriod === "Custom") {
                     setSelectedPeriod("Custom");
                     setDraftCustomRange(customRange);
                     openCustomRangeAfterSelect();
                   } else {
                     setSelectedPeriod(nextPeriod);
                     setPeriod(nextPeriod);
                   }
                 }}
               >
                 <SelectTrigger
                   data-testid="select-dashboard-period"
                   aria-label="Dashboard period"
                   className="w-48 max-w-[55vw] border-[#DDDDDD] bg-[#FFFFFF]"
                 >
                   <SelectValue />
                 </SelectTrigger>
                 <SelectContent className="border-[#DDDDDD] bg-[#FFFFFF]">
                   <SelectItem value="Today">Today</SelectItem>
                   <SelectItem value="Yesterday">Yesterday</SelectItem>
                   <SelectItem value="This Week">This Week</SelectItem>
                   <SelectItem value="Last Week">Last Week</SelectItem>
                   <SelectItem value="This Month">This Month</SelectItem>
                   <SelectItem value="Last Month">Last Month</SelectItem>
                   <SelectItem value="This Quarter">This Quarter</SelectItem>
                   <SelectItem value="Last Quarter">Last Quarter</SelectItem>
                   <SelectItem value="This Year">This Year</SelectItem>
                   <SelectItem value="Last Year">Last Year</SelectItem>
                   <SelectItem value="Custom">Custom</SelectItem>
                 </SelectContent>
               </Select>
               {selectedPeriod === "Custom" && (
                 <Popover
                   open={customRangeOpen}
                   onOpenChange={(open) => {
                     if (!open && customRangeAutoOpeningRef.current) return;
                     if (open) setDraftCustomRange(customRange);
                     setCustomRangeOpen(open);
                   }}
                 >
                   <PopoverAnchor asChild>
                     <span className="h-0 w-0" aria-hidden="true" />
                   </PopoverAnchor>
                   <PopoverContent align="end" className="w-[min(320px,calc(100vw-32px))] border-[#DDDDDD] bg-[#FFFFFF]">
                     <div className="space-y-4">
                       <div>
                         <p className="text-sm font-semibold text-[#111111]">Custom date range</p>
                       </div>
                       <div className="grid grid-cols-2 gap-3">
                         <label className="space-y-1.5 text-xs font-medium text-[#333333]">
                           <span>Start</span>
                           <Input
                             type="date"
                             value={draftCustomRange.start}
                             max={draftCustomRange.end}
                             onChange={(event) =>
                               setDraftCustomRange({
                                 ...draftCustomRange,
                                 start: event.target.value,
                               })
                             }
                             aria-label="Custom range start date"
                             data-testid="input-custom-range-start"
                           />
                         </label>
                         <label className="space-y-1.5 text-xs font-medium text-[#333333]">
                           <span>End</span>
                           <Input
                             type="date"
                             value={draftCustomRange.end}
                             min={draftCustomRange.start}
                             onChange={(event) =>
                               setDraftCustomRange({
                                 ...draftCustomRange,
                                 end: event.target.value,
                               })
                             }
                             aria-label="Custom range end date"
                             data-testid="input-custom-range-end"
                           />
                         </label>
                       </div>
                       {draftCustomRange.start > draftCustomRange.end && (
                         <p className="text-xs font-medium text-[#111111]" role="alert">
                           Start date must be on or before end date.
                         </p>
                       )}
                       <div className="flex justify-end gap-2 border-t border-[#EEEEEE] pt-3">
                         <Button
                           type="button"
                           variant="outline"
                           size="sm"
                           onClick={() => {
                             setDraftCustomRange(customRange);
                             setSelectedPeriod(period);
                             setCustomRangeOpen(false);
                           }}
                           data-testid="button-cancel-custom-range"
                         >
                           Cancel
                         </Button>
                         <Button
                           type="button"
                           size="sm"
                           disabled={
                             !draftCustomRange.start ||
                             !draftCustomRange.end ||
                             draftCustomRange.start > draftCustomRange.end
                           }
                           onClick={() => {
                             setCustomRange(draftCustomRange);
                             setPeriod("Custom");
                             setSelectedPeriod("Custom");
                             setCustomRangeOpen(false);
                           }}
                           data-testid="button-apply-custom-range"
                         >
                           Apply
                         </Button>
                       </div>
                     </div>
                   </PopoverContent>
                 </Popover>
               )}
             </div>
           )}
        </header>
         <main className="flex-1 overflow-auto bg-[#FFFFFF]">
          <div className="mx-auto max-w-[1520px] p-[32px]">
            {children}
          </div>
        </main>
      </div>
    </div>
    </Dialog.Root>
    </DashboardPeriodContext.Provider>
  );
}