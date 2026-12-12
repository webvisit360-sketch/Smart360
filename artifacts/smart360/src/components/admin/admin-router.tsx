import { Route, Switch, useLocation } from "wouter";
import { lazy, Suspense } from "react";
import AdminLogin from "@/pages/admin/login";
import { ChunkLoadSucceeded } from "@/lib/chunk-recovery";

// Login must not wait for the content editor, preview bridge or onboarding.
const AdminEnroll = lazy(() => import("@/pages/admin/enroll"));
const AdminAccount = lazy(() => import("@/pages/admin/account"));
const AdminDashboard = lazy(() => import("@/pages/admin/dashboard"));
const AdminLayout = lazy(() => import("@/components/admin/admin-layout"));
const AdminTenantEdit = lazy(() => import("@/pages/admin/tenant-edit"));
const AdminEnquiriesPage = lazy(() => import("@/pages/admin/enquiries"));
const HostOnboarding = lazy(() => import("@/pages/host/onboarding"));
const OperatorHostOnboarding = lazy(() => import("@/pages/host/operator-onboarding"));
const LazyAdminHelpLayer = lazy(() => import("@/components/admin/admin-help-layer").then((m) => ({ default: m.AdminHelpLayer })));

/** Button help never delays or replaces the page it helps with. */
function AdminHelpLayer(props: { bottomOffset?: number }) {
  return <Suspense fallback={null}><LazyAdminHelpLayer {...props} /></Suspense>;
}

export function AdminRouter() {
  const [location] = useLocation();

  if (location === "/admin/login") {
    return <div data-surface="admin" className="admin-scope"><AdminLogin /><AdminHelpLayer /><ChunkLoadSucceeded /></div>;
  }

  if (location === "/admin/enroll") {
    return <div data-surface="admin" className="admin-scope"><AdminEnroll /><AdminHelpLayer /><ChunkLoadSucceeded /></div>;
  }

  if (location === "/admin/onboarding") {
    return <div data-surface="admin" className="admin-scope"><HostOnboarding /><AdminHelpLayer bottomOffset={112} /><ChunkLoadSucceeded /></div>;
  }

  const operatorForm = /^\/admin\/tenants\/([0-9a-f-]{36})\/obrazec$/i.exec(location);
  if (operatorForm) {
    return <div data-surface="admin" className="admin-scope"><OperatorHostOnboarding tenantId={operatorForm[1]!} /><AdminHelpLayer bottomOffset={112} /><ChunkLoadSucceeded /></div>;
  }

  return (
    <div data-surface="admin" className="admin-scope">
      <AdminLayout>
        <Switch>
          <Route path="/admin" component={AdminDashboard} />
          <Route path="/admin/account" component={AdminAccount} />
          <Route path="/admin/enquiries" component={AdminEnquiriesPage} />
          <Route path="/admin/tenants/:id" component={AdminTenantEdit} />
        </Switch>
        <ChunkLoadSucceeded />
      </AdminLayout>
      <AdminHelpLayer />
    </div>
  );
}
