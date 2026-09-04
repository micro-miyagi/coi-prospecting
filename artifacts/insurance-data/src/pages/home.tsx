import { useMemo } from "react";
import {
  useListCoiRecords,
  useListCompanies,
  useListPublicEntities,
  useListRecordsRequests,
  useListReturnedBusinessRecords,
  useListReviewItems,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { useDashboardPeriod } from "@/components/app-shell";
import {
  countVendorLists,
  dashboardDateFormatter,
  dashboardDateTimeFormatter,
  getDashboardPeriodBounds,
  isDateInDashboardPeriod,
} from "@/lib/home-dashboard";
import { Link } from "wouter";

export default function Home() {
  const { period, customRange } = useDashboardPeriod();

  const publicEntitiesQuery = useListPublicEntities();
  const returnedRecordsQuery = useListReturnedBusinessRecords();
  const companiesQuery = useListCompanies();
  const coiRecordsQuery = useListCoiRecords();
  const recordsRequestsQuery = useListRecordsRequests();
  const reviewActivityQuery = useListReviewItems();
  const openReviewQuery = useListReviewItems({ status: "Open" });

  const publicEntities = publicEntitiesQuery.data;
  const returnedRecords = returnedRecordsQuery.data;
  const companies = companiesQuery.data;
  const coiRecords = coiRecordsQuery.data;
  const recordsRequests = recordsRequestsQuery.data;
  const reviewItems = reviewActivityQuery.data;
  const openReviewItems = openReviewQuery.data;

  const vendorListsCount = useMemo(() => {
    return countVendorLists(returnedRecords ?? [], recordsRequests ?? []);
  }, [returnedRecords, recordsRequests]);

  const periodBounds = useMemo(
    () => getDashboardPeriodBounds(period, new Date(), customRange),
    [period, customRange],
  );

  const activityFeed = useMemo(() => {
    const events: Array<{ type: string; date: string; title: string; id: string; link: string }> = [];

    recordsRequests?.forEach(r => {
      events.push({ type: 'Request created', date: r.createdAt, title: r.shortTitle, id: `req-c-${r.id}`, link: `/records-requests/${r.id}` });
      if (r.gmailSentAt) {
        events.push({ type: 'Request sent', date: r.gmailSentAt, title: r.shortTitle, id: `req-s-${r.id}`, link: `/records-requests/${r.id}` });
      }
    });

    publicEntities?.forEach(e => {
      events.push({ type: 'Custodian created', date: e.createdAt, title: e.officialName, id: `cust-${e.id}`, link: `/public-entities/${e.id}` });
    });

    companies?.forEach(c => {
      events.push({ type: 'Vendor created', date: c.createdAt, title: c.legalName, id: `vend-${c.id}`, link: `/companies/${c.id}` });
    });

    returnedRecords?.forEach(rr => {
      events.push({ type: 'Vendor/payee record created', date: rr.createdAt, title: rr.businessName, id: `payee-${rr.id}`, link: `/returned-business-records/${rr.id}` });
    });

    coiRecords?.forEach(c => {
      events.push({ type: 'COI created', date: c.createdAt, title: c.insuredName, id: `coi-${c.id}`, link: `/coi-records/${c.id}` });
    });

    reviewItems?.forEach(ri => {
      events.push({ type: 'Review item created', date: ri.createdAt, title: ri.summary, id: `rev-${ri.id}`, link: `/review-items/${ri.id}` });
    });

    return events
      .filter((event) => isDateInDashboardPeriod(event.date, periodBounds))
      .sort(
        (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime(),
      );
  }, [recordsRequests, publicEntities, companies, returnedRecords, coiRecords, reviewItems, periodBounds]);

  const filteredRequests = useMemo(() => {
    return (recordsRequests || [])
      .filter((request) =>
        isDateInDashboardPeriod(request.createdAt, periodBounds),
      )
      .sort(
        (a, b) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
      );
  }, [recordsRequests, periodBounds]);

  const newestOpenReviewItems = useMemo(() => {
    return [...(openReviewItems ?? [])]
      .sort(
        (a, b) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
      )
      .slice(0, 10);
  }, [openReviewItems]);

  const queries = [
    publicEntitiesQuery,
    returnedRecordsQuery,
    companiesQuery,
    coiRecordsQuery,
    recordsRequestsQuery,
    reviewActivityQuery,
    openReviewQuery,
  ];
  const isError = queries.some((query) => query.isError);
  const activityIsLoading = [
    recordsRequestsQuery,
    publicEntitiesQuery,
    companiesQuery,
    returnedRecordsQuery,
    coiRecordsQuery,
    reviewActivityQuery,
  ].some((query) => query.isLoading);
  const activityIsError = [
    recordsRequestsQuery,
    publicEntitiesQuery,
    companiesQuery,
    returnedRecordsQuery,
    coiRecordsQuery,
    reviewActivityQuery,
  ].some((query) => query.isError);
  const retry = () => {
    void Promise.all(queries.map((query) => query.refetch()));
  };

  return (
    <div className="space-y-[16px]">
      {isError && (
        <div className="border border-[#DDDDDD] bg-[#FFFFFF] px-5 py-4 rounded-[6px]" role="alert" data-testid="error-home-dashboard">
          <p className="text-sm font-semibold">Some dashboard data could not be loaded.</p>
          <p className="mt-1 text-sm text-[#666666]">
            Retry to refresh the current totals and operational lists.
          </p>
          <Button variant="outline" size="sm" className="mt-4" onClick={retry} data-testid="button-retry-home-dashboard">
            Retry
          </Button>
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-[16px]">
        <div className="bg-[#FFFFFF] border border-[#DDDDDD] rounded-[6px] p-[16px] flex flex-col items-center justify-center">
          <h3 className="font-display text-[14px] font-bold uppercase tracking-[0.12em] text-[#111111] mb-1">Custodians</h3>
          <div className="font-display text-[28px] font-bold text-[#111111]" data-testid="metric-custodians">
            {publicEntitiesQuery.isLoading || publicEntitiesQuery.isError
              ? "—"
              : (publicEntities?.length ?? 0)}
          </div>
        </div>

        <div className="bg-[#FFFFFF] border border-[#DDDDDD] rounded-[6px] p-[16px] flex flex-col items-center justify-center">
          <h3 className="font-display text-[14px] font-bold uppercase tracking-[0.12em] text-[#111111] mb-1">Vendor lists</h3>
          <div className="font-display text-[28px] font-bold text-[#111111]" data-testid="metric-vendor-lists">
            {returnedRecordsQuery.isLoading ||
            returnedRecordsQuery.isError ||
            recordsRequestsQuery.isLoading ||
            recordsRequestsQuery.isError
              ? "—"
              : vendorListsCount}
          </div>
        </div>

        <div className="bg-[#FFFFFF] border border-[#DDDDDD] rounded-[6px] p-[16px] flex flex-col items-center justify-center">
          <h3 className="font-display text-[14px] font-bold uppercase tracking-[0.12em] text-[#111111] mb-1">Vendors</h3>
          <div className="font-display text-[28px] font-bold text-[#111111]" data-testid="metric-vendors">
            {companiesQuery.isLoading || companiesQuery.isError
              ? "—"
              : (companies?.length ?? 0)}
          </div>
        </div>

        <div className="bg-[#FFFFFF] border border-[#DDDDDD] rounded-[6px] p-[16px] flex flex-col items-center justify-center">
          <h3 className="font-display text-[14px] font-bold uppercase tracking-[0.12em] text-[#111111] mb-1">COIs</h3>
          <div className="font-display text-[28px] font-bold text-[#111111]" data-testid="metric-cois">
            {coiRecordsQuery.isLoading || coiRecordsQuery.isError
              ? "—"
              : (coiRecords?.length ?? 0)}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-[16px]">
        
        {/* Activity Column */}
        <div className="flex flex-col rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-[16px]">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-sans font-semibold text-[12px] uppercase tracking-[0.12em] text-[#666666]">Activity</h2>
          </div>
          <div className="flex flex-col gap-[16px]">
            {activityIsLoading ? (
              <div className="text-[14px] text-[#999999]" role="status">Loading activity...</div>
            ) : activityIsError ? (
              <div className="text-[14px] text-[#999999]">Activity is unavailable.</div>
            ) : activityFeed.length === 0 ? (
              <div className="text-[14px] text-[#999999]">No activity in this period.</div>
            ) : (
              activityFeed.slice(0, 10).map(event => (
                <div key={event.id} className="flex flex-col gap-1 rounded-[6px] border border-[#EEEEEE] p-[12px]">
                  <div className="flex items-start justify-between">
                    <Link href={event.link} className="text-[14px] font-medium text-[#111111] hover:underline leading-snug">
                      {event.title}
                    </Link>
                    <span className="text-[12px] text-[#999999] whitespace-nowrap ml-3">
                      {dashboardDateTimeFormatter.format(new Date(event.date))}
                    </span>
                  </div>
                  <div className="text-[12px] text-[#666666]">
                    {event.type}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Requests Column */}
        <div className="flex flex-col rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-[16px]">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-sans font-semibold text-[12px] uppercase tracking-[0.12em] text-[#666666]">Requests</h2>
            <Link href="/records-requests" className="text-[12px] text-[#666666] hover:text-[#111111] hover:underline">View all</Link>
          </div>
          <div className="flex flex-col gap-[16px]">
            {recordsRequestsQuery.isLoading ? (
              <div className="text-[14px] text-[#999999]" role="status">Loading requests...</div>
            ) : recordsRequestsQuery.isError ? (
              <div className="text-[14px] text-[#999999]">Requests are unavailable.</div>
            ) : filteredRequests.length === 0 ? (
              <div className="text-[14px] text-[#999999]">No requests in this period.</div>
            ) : (
              filteredRequests.slice(0, 10).map(req => (
                <div key={req.id} className="flex flex-col gap-1 rounded-[6px] border border-[#EEEEEE] p-[12px]">
                  <div className="flex items-start justify-between">
                    <Link href={`/records-requests/${req.id}`} className="text-[14px] font-medium text-[#111111] hover:underline leading-snug">
                      {req.publicEntity.officialName}
                    </Link>
                    <span className="text-[12px] text-[#999999] whitespace-nowrap ml-3">
                      {dashboardDateTimeFormatter.format(new Date(req.createdAt))}
                    </span>
                  </div>
                  <div className="text-[12px] text-[#666666]">
                    {req.status}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Review Queue Column */}
        <div className="flex flex-col rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-[16px]">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-sans font-semibold text-[12px] uppercase tracking-[0.12em] text-[#666666]">Review Queue</h2>
            <Link href="/review-items" className="text-[12px] text-[#666666] hover:text-[#111111] hover:underline">View all</Link>
          </div>
          <div className="flex flex-col gap-[16px]">
            {openReviewQuery.isLoading ? (
              <div className="text-[14px] text-[#999999]" role="status">Loading review queue...</div>
            ) : openReviewQuery.isError ? (
              <div className="text-[14px] text-[#999999]">Review Queue is unavailable.</div>
            ) : newestOpenReviewItems.length === 0 ? (
              <div className="text-[14px] text-[#999999]">No open review items.</div>
            ) : (
              newestOpenReviewItems.map(item => (
                <div key={item.id} className="flex flex-col gap-1 rounded-[6px] border border-[#EEEEEE] p-[12px]">
                  <div className="flex items-start justify-between">
                    <Link href={`/review-items/${item.id}`} className="text-[14px] font-medium text-[#111111] hover:underline leading-snug">
                      {item.summary}
                    </Link>
                    <span className="text-[12px] text-[#999999] whitespace-nowrap ml-3">
                      {dashboardDateFormatter.format(new Date(item.createdAt))}
                    </span>
                  </div>
                  <div className="text-[12px] text-[#666666]">
                    {item.relatedRecordType || 'General'}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

      </div>
    </div>
  );
}