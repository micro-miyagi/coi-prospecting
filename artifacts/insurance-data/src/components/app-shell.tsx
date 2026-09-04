import * as Dialog from "@radix-ui/react-dialog";
import { CalendarRange, ChevronDown, ChevronRight, Menu, X } from "lucide-react";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  getNewYorkDateInputValue,
  type DashboardDateRange,
  type DashboardPeriod,
} from "@/lib/home-dashboard";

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
  const [location] = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [period, setPeriod] = useState<DashboardPeriod>("Today");
  const [customRangeOpen, setCustomRangeOpen] = useState(false);
  const [customRange, setCustomRange] = useState<DashboardDateRange>(() => {
    const today = getNewYorkDateInputValue();
    return { start: today, end: today };
  });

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
    `px-3 py-2 text-[12px] font-bold uppercase tracking-wider transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#111111] rounded-md ${isActive ? "bg-[#F0F0F0] text-[#111111]" : "app-nav-item-inactive text-[#333333]"}`;

  const navChildClass =
    "block py-1.5 pl-4 text-[13px] text-[#666666] transition-colors hover:text-[#111111] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#111111]";

  const NavContent = ({ idSuffix }: { idSuffix: string }) => (
    <nav className="flex flex-col space-y-1.5 p-4 font-sans" aria-label="Primary navigation">
      <Link href="/" className={navItemClass(isHome)} data-testid={idSuffix === "desktop" ? "link-home" : "link-home-mobile"} aria-current={isHome ? "page" : undefined}>HOME</Link>

      <div className="flex flex-col">
        <button
          onClick={() => setAccountsOpen(!accountsOpen)}
          className={`w-full flex items-center justify-between px-3 py-2 text-[12px] font-bold uppercase tracking-wider rounded-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#111111] ${isAccounts ? 'bg-[#F0F0F0] text-[#111111]' : 'app-nav-item-inactive text-[#333333]'}`}
          aria-expanded={accountsOpen}
          aria-controls={`accounts-navigation-${idSuffix}`}
          data-testid={`button-toggle-accounts-${idSuffix}`}
        >
          <span>ACCOUNTS</span>
          {accountsOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        </button>
        {accountsOpen && (
          <div id={`accounts-navigation-${idSuffix}`} className="ml-5 mt-1 flex flex-col space-y-1 border-l border-[#E5E5E5]">
            <Link href="/public-entities" className={navChildClass} data-testid={idSuffix === "desktop" ? "link-public-entities" : "link-public-entities-mobile"} aria-current={isCustodians ? "page" : undefined}>Custodians</Link>
            <Link href="/companies" className={navChildClass} data-testid={idSuffix === "desktop" ? "link-companies" : "link-companies-mobile"} aria-current={isVendors ? "page" : undefined}>Vendors</Link>
          </div>
        )}
      </div>

      <div className="flex flex-col">
        <button
          onClick={() => setRecordsOpen(!recordsOpen)}
          className={`w-full flex items-center justify-between px-3 py-2 text-[12px] font-bold uppercase tracking-wider rounded-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#111111] ${isRecords ? 'bg-[#F0F0F0] text-[#111111]' : 'app-nav-item-inactive text-[#333333]'}`}
          aria-expanded={recordsOpen}
          aria-controls={`records-navigation-${idSuffix}`}
          data-testid={`button-toggle-records-${idSuffix}`}
        >
          <span>RECORDS</span>
          {recordsOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        </button>
        {recordsOpen && (
          <div id={`records-navigation-${idSuffix}`} className="ml-5 mt-1 flex flex-col space-y-1 border-l border-[#E5E5E5]">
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
    <DashboardPeriodContext.Provider value={{ period, setPeriod, customRange, setCustomRange }}>
    <Dialog.Root open={mobileOpen} onOpenChange={setMobileOpen}>
    <div className="h-[100dvh] overflow-hidden bg-[#FFFFFF] text-[#111111] font-sans">
      {/* Desktop Rail */}
      <aside className="fixed inset-y-0 left-0 hidden w-[240px] flex-col border-r border-[#DDDDDD] bg-[#FFFFFF] md:flex">
        <div className="h-[60px] flex items-center px-4 border-b border-[#EEEEEE] shrink-0">
          <Link href="/" className="whitespace-nowrap font-display text-[24px] font-bold tracking-[0.08em] text-[#111111]" data-testid="link-brand">
            <span data-testid="icon-brand">Insurance Data</span>
          </Link>
        </div>
        <div className="flex-1 overflow-y-auto">
          <NavContent idSuffix="desktop" />
        </div>
      </aside>

      <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-40 bg-black/50 md:hidden" />
          <Dialog.Content className="fixed inset-y-0 left-0 z-50 flex h-full w-4/5 max-w-[280px] flex-col border-r border-[#EEEEEE] bg-[#FFFFFF] shadow-xl focus:outline-none md:hidden">
            <div className="h-[60px] flex items-center justify-between px-6 border-b border-[#EEEEEE] shrink-0">
              <Link href="/" className="whitespace-nowrap font-display text-[24px] font-bold tracking-[0.08em] text-[#111111]" onClick={() => setMobileOpen(false)} data-testid="link-mobile-brand">
                Insurance Data
              </Link>
              <Dialog.Close asChild>
                <button className="p-2 -mr-2 text-[#111111] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#111111]" aria-label="Close navigation" data-testid="button-close-mobile-navigation">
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
       <div className="flex h-full min-w-0 flex-col md:ml-[240px]">
        <header className="h-[60px] border-b border-[#EEEEEE] flex items-center justify-between px-4 md:px-8 bg-[#FFFFFF] shrink-0">
          <div className="flex items-center">
            <Dialog.Trigger asChild>
              <button className="md:hidden p-2 -ml-2 text-[#111111] mr-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#111111]" aria-label="Open navigation" data-testid="button-open-mobile-navigation">
                <Menu size={20} />
              </button>
            </Dialog.Trigger>
          </div>
           {isHome && (
             <div className="flex shrink-0 items-center gap-2">
               <Select
                 value={period}
                 onValueChange={(value) => {
                   const nextPeriod = value as DashboardPeriod;
                   setPeriod(nextPeriod);
                   if (nextPeriod === "Custom") setCustomRangeOpen(true);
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
               {period === "Custom" && (
                 <Popover open={customRangeOpen} onOpenChange={setCustomRangeOpen}>
                   <PopoverTrigger asChild>
                     <button
                       type="button"
                       className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-[#DDDDDD] bg-[#FFFFFF] text-[#111111] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#111111]"
                       aria-label="Choose custom date range"
                       data-testid="button-custom-dashboard-range"
                     >
                       <CalendarRange size={16} />
                     </button>
                   </PopoverTrigger>
                   <PopoverContent align="end" className="w-[min(320px,calc(100vw-32px))] border-[#DDDDDD] bg-[#FFFFFF]">
                     <div className="space-y-4">
                       <div>
                         <p className="text-sm font-semibold text-[#111111]">Custom date range</p>
                         <p className="mt-1 text-xs text-[#666666]">Dates use America/New_York.</p>
                       </div>
                       <div className="grid grid-cols-2 gap-3">
                         <label className="space-y-1.5 text-xs font-medium text-[#333333]">
                           <span>Start</span>
                           <Input
                             type="date"
                             value={customRange.start}
                             max={customRange.end}
                             onChange={(event) =>
                               setCustomRange({ ...customRange, start: event.target.value })
                             }
                             aria-label="Custom range start date"
                             data-testid="input-custom-range-start"
                           />
                         </label>
                         <label className="space-y-1.5 text-xs font-medium text-[#333333]">
                           <span>End</span>
                           <Input
                             type="date"
                             value={customRange.end}
                             min={customRange.start}
                             onChange={(event) =>
                               setCustomRange({ ...customRange, end: event.target.value })
                             }
                             aria-label="Custom range end date"
                             data-testid="input-custom-range-end"
                           />
                         </label>
                       </div>
                       {customRange.start > customRange.end && (
                         <p className="text-xs font-medium text-destructive" role="alert">
                           Start date must be on or before end date.
                         </p>
                       )}
                     </div>
                   </PopoverContent>
                 </Popover>
               )}
             </div>
           )}
        </header>
         <main className="flex-1 overflow-auto bg-[#FFFFFF]">
          {children}
        </main>
      </div>
    </div>
    </Dialog.Root>
    </DashboardPeriodContext.Provider>
  );
}