import { useState } from "react";
import { Loader2, Sparkles } from "lucide-react";
import { AdminButton as Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

type Candidate = { id: string; name: string; slug: string };
export type NewGuideProposal = { source: Candidate; name: string; slug: string };

/**
 * »Agent« on the guide list (operator only): one sentence such as »Ustvari nov
 * vodnik Hotel Keltika Izola kot dvojnik Meli Pu« becomes a proposed copy.
 * Nothing is copied here; the proposal opens the ordinary »Podvoji« dialog.
 */
export function NewGuideAgent({ onProposal }: { onProposal: (proposal: NewGuideProposal) => void }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [choices, setChoices] = useState<{ name: string; slug: string; sourceHint: string; candidates: Candidate[] } | null>(null);

  const run = async () => {
    setBusy(true);
    setError("");
    setChoices(null);
    try {
      const res = await fetch(`${import.meta.env.BASE_URL}api/admin/agent/new-guide`, {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(res.status === 422 && typeof body?.error === "string" ? body.error : "Agent ni uspel. Poskusite znova.");
        return;
      }
      if (!body.candidates?.length) {
        setError(`Vodnika »${body.sourceHint}« ni bilo mogoče najti. Napišite ime ali slug obstoječega vodnika.`);
        return;
      }
      if (body.candidates.length === 1) {
        setOpen(false);
        onProposal({ source: body.candidates[0], name: body.name, slug: body.slug });
        return;
      }
      setChoices(body);
    } catch {
      setError("Povezava ni uspela. Poskusite znova.");
    } finally {
      setBusy(false);
    }
  };

  return <>
    <Button variant="outline" onClick={() => { setText(""); setError(""); setChoices(null); setOpen(true); }} data-testid="button-new-guide-agent">
      <Sparkles className="mr-2 h-4 w-4" /> Agent
    </Button>
    <Dialog open={open} onOpenChange={(next) => { if (!busy) setOpen(next); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Agent: nov vodnik kot dvojnik</DialogTitle>
          <DialogDescription>
            Napišite, kateri vodnik naj agent ustvari in katerega naj podvoji. Agent predlaga ime in slug; kopija se ustvari šele, ko jo potrdite. Nato v obrazcu novega vodnika v »Uvozni agent« → »Posodobi podatke« napišete, kaj je drugače.
          </DialogDescription>
        </DialogHeader>
        <textarea
          value={text} disabled={busy} maxLength={2000} autoFocus
          onChange={(event) => setText(event.target.value)}
          placeholder="npr. Ustvariva nov vodnik z nazivom Hotel Keltika Izola, dvojnik vodnika Meli Pu."
          className="w-full min-h-[96px] rounded-[10px] border border-[#E8EBE6] bg-white p-3 text-sm text-[#121A14] focus:outline-none focus:ring-2 focus:ring-[#157347]/30"
          data-testid="input-new-guide-agent"
        />
        {choices && <div className="space-y-2">
          <p className="text-sm">Več vodnikov ustreza »{choices.sourceHint}«. Katerega naj podvojim?</p>
          {choices.candidates.map((candidate) => <button data-help="Izbere ta vodnik kot izvor za dvojnik." key={candidate.id} type="button"
            className="block w-full rounded-[8px] border border-[#E8EBE6] px-3 py-2 text-left text-sm hover:bg-[#F4F6F2]"
            onClick={() => { setOpen(false); onProposal({ source: candidate, name: choices.name, slug: choices.slug }); }}>
            {candidate.name} <span className="text-[#66716A]">/{candidate.slug}</span>
          </button>)}
        </div>}
        {error && <p role="alert" className="text-sm rounded-[10px] border px-3 py-2" style={{ borderColor: "#DD9A2B" }}>{error}</p>}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={() => setOpen(false)}>Prekliči</Button>
          <Button disabled={busy || !text.trim()} onClick={() => void run()} data-testid="button-run-new-guide-agent">
            {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{busy ? "Berem …" : "Predlagaj dvojnik"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </>;
}
