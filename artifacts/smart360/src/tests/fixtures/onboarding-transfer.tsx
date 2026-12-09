import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RoundReview } from "../../components/admin/host-onboarding-review";
import "../../index.css";

// Isolated real-component fixture: synthetic round, no accounts or writes.
const state = new URLSearchParams(location.search).get("state") ?? "submitted";
const changes = [
  { area: "field", label: "Ime nastanitve", guide: "Apartmaji Primer", package: "Apartmaji Primer ob morju", guideChangedMeanwhile: false },
  { area: "offers", label: "Ponudba in cene", guide: [{ name: "Košarica zajtrka", price: "14 EUR" }], package: [{ name: "Košarica zajtrka", price: "16 EUR" }, { name: "Izposoja koles", price: "12 EUR" }], guideChangedMeanwhile: true },
  { area: "entry", label: "Hišni red", guide: { title: "Hišni red", body: "Po 22. uri prosimo za mir." }, package: { title: "Hišni red", body: "Po 21. uri prosimo za mir. Kajenje ni dovoljeno." }, guideChangedMeanwhile: false },
  { area: "media", label: "Dobrodošli: 1 nova fotografija, 1 odstranjena", guide: null, package: null, guideChangedMeanwhile: false },
];
const round = {
  id: "fixture-round", round: 2, status: state === "draft" ? "draft" : "submitted",
  submittedAt: "2026-12-09T10:15:00Z", updatedAt: "2026-12-09T10:15:00Z",
  package: {
    transfer: state === "transferred" ? { appliedAt: "2026-12-09T11:02:00Z", result: {} } : null,
    superseded: false, changes,
  },
  recommendations: [], customCategories: [], events: [], photos: [], targetReview: [],
} as any;
function Fixture() {
  return <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <main data-surface="admin" style={{ padding: 24, background: "#F4F6F2", minHeight: "100vh" }}>
      <div style={{ maxWidth: 860, margin: "0 auto", background: "white", border: "1px solid #E8EBE6", borderRadius: 16, padding: 24 }}>
        <RoundReview round={round} tenantId="fixture-tenant" onOpenEntry={() => {}} />
      </div>
    </main>
  </QueryClientProvider>;
}
createRoot(document.getElementById("root")!).render(<Fixture />);
