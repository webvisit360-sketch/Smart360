import { useState } from "react";
import { Loader2, Sparkles } from "lucide-react";
import { AdminButton as Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useGetOwnerOnboarding, useOpenOnboarding, useReopenOnboarding } from "@/hooks/use-host-onboarding";
import { HostMaterialImport } from "./host-material-import";
import { GuideCommandPanel } from "./guide-command-panel";

/**
 * The guide-building agent inside the guide editor (owner, Dec 2026: build the
 * guide together where it is edited, not only from the dashboard). Operator
 * only. It works on the guide's form package like »Uvozni agent«: with no form
 * yet it opens one (no host account or e-mail); a submitted form is reopened
 * only after explicit confirmation. Form work reaches the guide only through
 * »Prenesi v vodnik«; »Ukaz« (owner, 13. 12. 2026) changes the guide draft
 * directly after a double confirmation, also while the form is submitted.
 */
export function GuideEditorAgent({ tenantId, onReview }: { tenantId: string; onReview: () => void }) {
  const query = useGetOwnerOnboarding(tenantId, { enabled: !!tenantId });
  const openMutation = useOpenOnboarding(tenantId);
  const reopenMutation = useReopenOnboarding(tenantId);
  const [askReopen, setAskReopen] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [error, setError] = useState("");
  const latest = [...(query.data?.rounds ?? [])].sort((a, b) => b.round - a.round)[0];

  if (query.isLoading || query.isError) {
    return <Button variant="outline" disabled data-testid="button-import-material" title={query.isError ? "Stanja obrazca ni bilo mogoče naložiti." : undefined}>
      <Sparkles className="w-4 h-4 mr-2" />Agent
    </Button>;
  }

  if (latest?.status === "submitted") {
    return <>
      <Button variant="outline" onClick={() => { setError(""); setAskReopen(true); }} data-testid="button-import-material">
        <Sparkles className="w-4 h-4 mr-2" />Agent
      </Button>
      <Dialog open={askReopen} onOpenChange={(next) => { if (!reopenMutation.isPending) setAskReopen(next); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Obrazec je oddan</DialogTitle>
            <DialogDescription>
              Agent dela v obrazcu tega vodnika. Zadnji krog je oddan, zato ga za nadaljnje delo ponovno odprite. Če oddanega kroga še niste prenesli v vodnik, ga najprej preglejte in prenesite.
            </DialogDescription>
          </DialogHeader>
          {error && <p role="alert" className="text-sm rounded-[10px] border px-3 py-2" style={{ borderColor: "#DD9A2B" }}>{error}</p>}
          <DialogFooter className="flex-wrap gap-2">
            <Button variant="outline" disabled={reopenMutation.isPending} onClick={() => { setAskReopen(false); setCommandOpen(true); }} data-testid="button-guide-agent-command"
              data-help="Ukaz agentu za neposredne spremembe tega vodnika (z dvojno potrditvijo); obrazca ni treba odpreti.">Ukaz za vodnik</Button>
            <Button variant="outline" disabled={reopenMutation.isPending} onClick={() => { setAskReopen(false); onReview(); }}>Pregled in prenos</Button>
            <Button disabled={reopenMutation.isPending} data-testid="button-guide-agent-reopen" onClick={() => reopenMutation.mutate(crypto.randomUUID(), {
              onSuccess: () => setAskReopen(false),
              onError: () => setError("Obrazca ni bilo mogoče ponovno odpreti. Poskusite znova."),
            })}>
              {reopenMutation.isPending && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}Ponovno odpri obrazec
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={commandOpen} onOpenChange={setCommandOpen}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Ukaz agentu</DialogTitle>
            <DialogDescription>Agent pripravi načrt sprememb tega vodnika; izvede jih šele po vaši dvojni potrditvi.</DialogDescription>
          </DialogHeader>
          <GuideCommandPanel tenantId={tenantId} onClose={() => setCommandOpen(false)} />
        </DialogContent>
      </Dialog>
    </>;
  }

  // No round yet: open the first one on demand, then show the agent.
  const beforeOpen = latest ? undefined : async () => {
    try {
      await openMutation.mutateAsync();
      await query.refetch();
      return true;
    } catch {
      alert("Obrazca za ta vodnik ni bilo mogoče odpreti. Poskusite znova.");
      return false;
    }
  };
  return <HostMaterialImport tenantId={tenantId} label="Agent" beforeOpen={beforeOpen} onReview={onReview} commandMode />;
}
