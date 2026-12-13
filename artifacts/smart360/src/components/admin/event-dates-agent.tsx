import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { AdminButton as Button } from "@/components/ui/button";
import { refreshTenantAfterAdminWrite } from "@/lib/tenant-publication-state";
import { useDoneMarker } from "@/lib/use-done-marker";

type Proposal = {
  itemId: string;
  title: string;
  excerpt: string;
  kind: "missing" | "correction";
  current: string | null;
  label: string | null;
  evidence: string | null;
  reason: string | null;
};

/**
 * »Datumi iz opisov« (operator only, owner Dec 2026): events without a date
 * do not appear in the guest Programme, and the description is authoritative
 * for dates and times. The agent proposes dates for undated events and
 * corrections where a stored date disagrees with the description; it saves
 * only the confirmed rows.
 */
export function EventDatesAgent({ tenantId }: { tenantId: string }) {
  const queryClient = useQueryClient();
  const base = `${import.meta.env.BASE_URL}api/admin/tenants/${tenantId}/events/dates-from-text`;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [proposals, setProposals] = useState<Proposal[] | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [result, setResult] = useState("");
  const selectedKey = [...selected].sort();
  const saved = useDoneMarker(selectedKey);

  const post = (path: string, body: unknown) => fetch(`${base}${path}`, {
    method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });

  const scan = async () => {
    setBusy(true); setError(""); setResult(""); setProposals(null); saved.clearDone();
    try {
      const res = await post("", {});
      if (!res.ok) { setError("Pregled ni uspel. Poskusite znova."); return; }
      const data = await res.json() as { proposals: Proposal[] };
      setProposals(data.proposals);
      setSelected(new Set(data.proposals.filter((row) => row.label).map((row) => row.itemId)));
    } catch {
      setError("Povezava ni uspela. Poskusite znova.");
    } finally {
      setBusy(false);
    }
  };

  const confirm = async () => {
    setBusy(true); setError("");
    const saveKey = selectedKey;
    try {
      const res = await post("/confirm", { itemIds: [...selected] });
      if (!res.ok) { setError("Shranjevanje ni uspelo. Poskusite znova."); return; }
      const data = await res.json() as { updated: number };
      setResult(`Shranjeni datumi: ${data.updated}. Gostje jih vidijo po Objavi.`);
      // Keep the list with a white »done« button (owner, 13. 12. 2026).
      saved.markDone(saveKey);
      await refreshTenantAfterAdminWrite(queryClient, tenantId);
    } catch {
      setError("Povezava ni uspela. Poskusite znova.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div data-testid="event-dates-agent" className="mb-4 rounded-[10px] border border-[#E8EBE6] bg-white px-4 py-3 text-[#121A14]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-[14px]">
          <b>Datumi iz opisov</b>
          <span className="text-[#66716A]"> — agent prebere opise dogodkov: dogodkom brez datuma predlaga datum, napačne datume ali ure pa popravi po opisu.</span>
        </div>
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void scan()} data-testid="button-event-dates-scan">
          {busy && !proposals && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}Poišči datume
        </Button>
      </div>
      {proposals && proposals.length === 0 && <p className="mt-3 text-[14px] text-[#66716A]">Vsi dogodki imajo datum, ki se ujema z opisom.</p>}
      {proposals && proposals.length > 0 && (
        <div className="mt-3 space-y-2">
          {proposals.map((row) => (
            <label key={row.itemId} className="flex items-start gap-3 rounded-[8px] border border-[#E8EBE6] bg-[#F4F6F2] px-3 py-2 text-[14px]">
              <input
                type="checkbox"
                className="mt-1"
                disabled={!row.label || busy || saved.done}
                checked={selected.has(row.itemId)}
                onChange={(event) => setSelected((prev) => {
                  const next = new Set(prev);
                  if (event.target.checked) next.add(row.itemId); else next.delete(row.itemId);
                  return next;
                })}
              />
              <span className="min-w-0">
                <span className="block font-semibold">{row.title || "Brez naslova"}</span>
                {row.kind === "correction" && <span className="block text-[#66716A]" data-testid="event-dates-current">Zdaj: {row.current} — opis navaja drugače</span>}
                {row.label
                  ? <span className="block">→ {row.kind === "correction" ? "Popravi na " : ""}{row.label} <span className="text-[#66716A]">(iz opisa: »{row.evidence}«)</span></span>
                  : <span className="block text-[#66716A]">{row.reason}</span>}
              </span>
            </label>
          ))}
          <Button type="button" size="sm" done={saved.done} disabled={busy || selected.size === 0 || saved.done} onClick={() => void confirm()} data-testid="button-event-dates-confirm">
            {busy && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}{saved.done ? `Datumi shranjeni (${selected.size})` : `Shrani izbrane datume (${selected.size})`}
          </Button>
        </div>
      )}
      {result && <p className="mt-3 text-[14px]" role="status">{result}</p>}
      {error && <p role="alert" className="mt-3 text-[13px] rounded-[8px] border px-2 py-1.5" style={{ borderColor: "#DD9A2B" }}>{error}</p>}
    </div>
  );
}
