import { useMemo, useState } from "react";
import {
  useListCoiRecords,
  useListCompanies,
  useListPublicEntities,
  useListRecordsRequests,
  useListReturnedBusinessRecords,
  useListReviewItems,
} from "@workspace/api-client-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  countVendorLists,
  dashboardDateFormatter,
  dashboardDateTimeFormatter,
  getDashboardPeriodBounds,
  isDateInDashboardPeriod,
  type DashboardPeriod,
} from "@/lib/home-dashboard";
import { Link } from "wouter";

export default function Home() {
  const [period, setPeriod] = useState<DashboardPeriod>("This Week");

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
    () => getDashboardPeriodBounds(period),
    [period],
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
    <div className="mx-auto max-w-[1400px] space-y-10 p-6 md:p-10">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-6 border-b border-border pb-6">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">
            Operations overview
          </p>
          <h1 className="mt-2 font-display text-3xl font-bold tracking-tight" data-testid="heading-home">
            Home
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Current totals and provable record activity.
          </p>
        </div>
        <div className="w-48 shrink-0">
          <Select value={period} onValueChange={(value) => setPeriod(value as DashboardPeriod)}>
            <SelectTrigger data-testid="select-dashboard-period" aria-label="Dashboard period">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="Today">Today</SelectItem>
              <SelectItem value="This Week">This Week</SelectItem>
              <SelectItem value="This Month">This Month</SelectItem>
              <SelectItem value="This Quarter">This Quarter</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {isError && (
        <div className="border border-destructive bg-card px-5 py-4" role="alert" data-testid="error-home-dashboard">
          <p className="text-sm font-semibold">Some dashboard data could not be loaded.</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Retry to refresh the current totals and operational lists.
          </p>
          <Button variant="outline" size="sm" className="mt-4" onClick={retry} data-testid="button-retry-home-dashboard">
            Retry
          </Button>
        </div>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 md:gap-6">
        <Card className="bg-card">
          <CardHeader className="pb-2">
            <CardTitle className="text-[11px] font-bold text-muted-foreground uppercase tracking-widest">Custodians</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-3xl md:text-4xl font-display font-bold" data-testid="metric-custodians">
              {publicEntitiesQuery.isLoading || publicEntitiesQuery.isError
                ? "—"
                : (publicEntities?.length ?? 0)}
            </div>
          </CardContent>
        </Card>
        <Card className="bg-card">
          <CardHeader className="pb-2">
            <CardTitle className="text-[11px] font-bold text-muted-foreground uppercase tracking-widest">Vendor Lists</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-3xl md:text-4xl font-display font-bold" data-testid="metric-vendor-lists">
              {returnedRecordsQuery.isLoading ||
              returnedRecordsQuery.isError ||
              recordsRequestsQuery.isLoading ||
              recordsRequestsQuery.isError
                ? "—"
                : vendorListsCount}
            </div>
          </CardContent>
        </Card>
        <Card className="bg-card">
          <CardHeader className="pb-2">
            <CardTitle className="text-[11px] font-bold text-muted-foreground uppercase tracking-widest">Vendors</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-3xl md:text-4xl font-display font-bold" data-testid="metric-vendors">
              {companiesQuery.isLoading || companiesQuery.isError
                ? "—"
                : (companies?.length ?? 0)}
            </div>
          </CardContent>
        </Card>
        <Card className="bg-card">
          <CardHeader className="pb-2">
            <CardTitle className="text-[11px] font-bold text-muted-foreground uppercase tracking-widest">COIs</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-3xl md:text-4xl font-display font-bold" data-testid="metric-cois">
              {coiRecordsQuery.isLoading || coiRecordsQuery.isError
                ? "—"
                : (coiRecords?.length ?? 0)}
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-10">
        
        {/* Activity Column */}
        <div className="space-y-5">
          <div className="flex items-center justify-between border-b border-border pb-3">
            <h2 className="font-display font-bold text-lg tracking-wide uppercase">Activity</h2>
          </div>
          <div className="space-y-5">
            {activityIsLoading ? (
              <p className="text-sm text-muted-foreground" role="status">Loading activity…</p>
            ) : activityIsError ? (
              <p className="text-sm text-muted-foreground">Activity is unavailable.</p>
            ) : activityFeed.length === 0 ? (
              <p className="text-sm text-muted-foreground font-medium">No activity in this period.</p>
            ) : (
              activityFeed.map(event => (
                <div key={event.id} className="flex flex-col space-y-1.5 group">
                  <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                    <span className="uppercase tracking-widest font-bold">{event.type}</span>
                    <time className="whitespace-nowrap ml-4" dateTime={event.date}>
                      {dashboardDateTimeFormatter.format(new Date(event.date))}
                    </time>
                  </div>
                  <Link href={event.link} className="text-sm font-semibold leading-snug group-hover:underline text-foreground">
                    {event.title}
                  </Link>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Requests Column */}
        <div className="space-y-5">
          <div className="flex items-center justify-between border-b border-border pb-3">
            <h2 className="font-display font-bold text-lg tracking-wide uppercase">Requests</h2>
          </div>
          <div className="space-y-5">
            {recordsRequestsQuery.isLoading ? (
              <p className="text-sm text-muted-foreground" role="status">Loading requests…</p>
            ) : recordsRequestsQuery.isError ? (
              <p className="text-sm text-muted-foreground">Requests are unavailable.</p>
            ) : filteredRequests.length === 0 ? (
              <p className="text-sm text-muted-foreground font-medium">No requests in this period.</p>
            ) : (
              filteredRequests.map(req => (
                <div key={req.id} className="flex flex-col space-y-2 group">
                  <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                    <span className="uppercase tracking-widest font-bold">{req.stage}</span>
                    <time className="whitespace-nowrap ml-4" dateTime={req.createdAt}>
                      {dashboardDateTimeFormatter.format(new Date(req.createdAt))}
                    </time>
                  </div>
                  <Link href={`/records-requests/${req.id}`} className="text-sm font-semibold leading-snug group-hover:underline text-foreground">
                    {req.shortTitle}
                  </Link>
                  <div>
                    <Badge variant="outline" className="text-[10px]">{req.status}</Badge>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Review Queue Column */}
        <div className="space-y-5">
          <div className="flex items-center justify-between border-b border-border pb-3">
            <h2 className="font-display font-bold text-lg tracking-wide uppercase">Review Queue</h2>
          </div>
          <div className="space-y-5">
            {openReviewQuery.isLoading ? (
              <p className="text-sm text-muted-foreground" role="status">Loading review queue…</p>
            ) : openReviewQuery.isError ? (
              <p className="text-sm text-muted-foreground">Review Queue is unavailable.</p>
            ) : (openReviewItems ?? []).length === 0 ? (
              <p className="text-sm text-muted-foreground font-medium">No open review items.</p>
            ) : (
              (openReviewItems ?? []).map(item => (
                <div key={item.id} className="flex flex-col space-y-1.5 group">
                  <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                    <span className="uppercase tracking-widest font-bold">{item.relatedRecordType || 'General'}</span>
                    <time className="whitespace-nowrap ml-4" dateTime={item.createdAt}>
                      {dashboardDateFormatter.format(new Date(item.createdAt))}
                    </time>
                  </div>
                  <Link href={`/review-items/${item.id}`} className="text-sm font-semibold leading-snug group-hover:underline text-foreground">
                    {item.summary}
                  </Link>
                </div>
              ))
            )}
          </div>
        </div>

      </div>
    </div>
  );
}
