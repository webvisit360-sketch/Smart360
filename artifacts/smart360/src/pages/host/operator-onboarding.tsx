import { useEffect } from "react";
import { useLocation } from "wouter";
import { Loader2 } from "lucide-react";
import { useGetAdminSession } from "@workspace/api-client-react";
import HostOnboarding from "@/pages/host/onboarding";
import { HostFormTenantContext } from "@/hooks/use-host-onboarding";

/**
 * Operator (Smart360 owner) edits a host's onboarding form from admin, using
 * the owner session — no host login. The server enforces owner-only access;
 * edits land in the same review package and reach the guide only through
 * »Prenesi v vodnik«.
 */
export default function OperatorHostOnboarding({ tenantId }: { tenantId: string }) {
  const [, setLocation] = useLocation();
  const { data: session, isLoading, isError } = useGetAdminSession();
  const owner = !isError && Boolean(session?.authenticated);

  useEffect(() => {
    if (!isLoading && !owner) setLocation("/admin/login");
  }, [isLoading, owner, setLocation]);

  if (isLoading || !owner) {
    return (
      <div className="min-h-[100dvh] flex items-center justify-center bg-[#F4F6F2]">
        <Loader2 className="h-8 w-8 animate-spin text-[#157347]" />
      </div>
    );
  }

  return (
    <HostFormTenantContext.Provider value={tenantId}>
      <HostOnboarding key={tenantId} />
    </HostFormTenantContext.Provider>
  );
}
