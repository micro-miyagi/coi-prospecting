import { type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ErrorBoundary } from '@/components/error-boundary';
import { AppShell } from '@/components/app-shell';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import NotFound from '@/pages/not-found';
import PublicEntitiesList from '@/pages/public-entities-list';
import PublicEntityNew from '@/pages/public-entity-new';
import PublicEntityDetail from '@/pages/public-entity-detail';
import RecordsRequestsList from '@/pages/records-requests-list';
import RecordsRequestNew from '@/pages/records-request-new';
import RecordsRequestDetail from '@/pages/records-request-detail';
import DeliveryNew from '@/pages/delivery-new';
import DeliveryDetail from '@/pages/delivery-detail';
import ReturnedBusinessRecordsList from '@/pages/returned-business-records-list';
import ReturnedBusinessRecordNew from '@/pages/returned-business-record-new';
import ReturnedBusinessRecordDetail from '@/pages/returned-business-record-detail';
import CoiRecordsList from '@/pages/coi-records-list';
import CoiRecordNew from '@/pages/coi-record-new';
import CoiRecordDetail from '@/pages/coi-record-detail';
import CompaniesList from '@/pages/companies-list';
import CompanyNew from '@/pages/company-new';
import CompanyDetail from '@/pages/company-detail';
import {
  Route,
  Switch,
  useLocation,
  Router as WouterRouter,
} from 'wouter';

const queryClient = new QueryClient();

function Router() {
  return (
    <AppShell>
      <RoutedErrorBoundary>
        <Switch>
          <Route path="/" component={PublicEntitiesList} />
          <Route path="/public-entities" component={PublicEntitiesList} />
          <Route path="/public-entities/new" component={PublicEntityNew} />
          <Route path="/public-entities/:id" component={PublicEntityDetail} />
          <Route path="/records-requests" component={RecordsRequestsList} />
          <Route path="/records-requests/new" component={RecordsRequestNew} />
          <Route path="/records-requests/:requestId/deliveries/new" component={DeliveryNew} />
          <Route path="/records-requests/:id" component={RecordsRequestDetail} />
          <Route path="/deliveries/:id" component={DeliveryDetail} />
          <Route path="/returned-business-records" component={ReturnedBusinessRecordsList} />
          <Route path="/returned-business-records/new" component={ReturnedBusinessRecordNew} />
          <Route path="/returned-business-records/:id" component={ReturnedBusinessRecordDetail} />
          <Route path="/coi-records" component={CoiRecordsList} />
          <Route path="/coi-records/new" component={CoiRecordNew} />
          <Route path="/coi-records/:id" component={CoiRecordDetail} />
          <Route path="/companies" component={CompaniesList} />
          <Route path="/companies/new" component={CompanyNew} />
          <Route path="/companies/:id" component={CompanyDetail} />
          <Route component={NotFound} />
        </Switch>
      </RoutedErrorBoundary>
    </AppShell>
  );
}

function RoutedErrorBoundary({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  return <ErrorBoundary resetKey={location}>{children}</ErrorBoundary>;
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, '')}>
          <Router />
        </WouterRouter>
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
