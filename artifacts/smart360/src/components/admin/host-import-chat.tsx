import React, { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Eraser, Loader2, Send } from "lucide-react";
import { AdminButton as Button } from "@/components/ui/button";
import { getHostOnboardingQueryKey, getOwnerOnboardingQueryKey } from "@/hooks/use-host-onboarding";
import { summaryLines, type KeepArea, type Removed } from "./host-form-reset";
import { LessonCard, type ChatLesson } from "./host-import-lessons";

/** A clearing command the agent prepared; only the operator's click runs it. */
export type ResetProposal = { keep: KeepArea[]; removed: Removed; state: "open" | "running" | "done" | "cancelled"; error?: string };
export type ChatMessage = { role: "user" | "assistant"; content: string; proposal?: ResetProposal; lesson?: ChatLesson };

const KEEP_LABELS: Record<KeepArea, string> = {
  accommodationName: "ime nastanitve",
  address: "naslov",
  guestPhone: "telefon za goste",
  guestEmail: "e-pošta za goste",
  website: "spletna stran",
  checkInFrom: "prijava od",
  checkOutUntil: "odjava do",
  events: "dogodki",
  contacts: "kontaktne osebe",
  offers: "ponudba in cene",
  recommendations: "kraji v okolici",
  photos: "splošne fotografije",
};

const SUGGESTIONS = [
  "Katere strani, podstrani in kategorije so še brez podatkov?",
  "Kateri vnosi nimajo besedila ali fotografij?",
  "Kaj še manjka pred oddajo obrazca?",
];
const MAX_MESSAGES = 24;
const MAX_CHARS = 4000;

/** Failure copy by status only; server text is never rendered. */
function chatErrorMessage(status: number): string {
  if (status === 400) return "Vprašanje ni veljavno (največ 4.000 znakov).";
  if (status === 404) return "Obrazec za to namestitev še ni odprt.";
  return "Agent trenutno ne odgovarja. Poskusite znova.";
}

/**
 * Conversation with the import agent about the current form. The server
 * reads the form fresh on every question; the chat never changes it.
 */
export function HostImportChat({
  tenantId, messages, setMessages, lastImport,
}: {
  tenantId: string;
  messages: ChatMessage[];
  setMessages: React.Dispatch<React.SetStateAction<ChatMessage[]>>;
  lastImport: unknown;
}) {
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cost, setCost] = useState(0);
  const queryClient = useQueryClient();
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => { end.current?.scrollIntoView({ block: "nearest" }); }, [messages, busy]);

  // The oldest turns are dropped first so a long conversation keeps working.
  const ask = async (question: string) => {
    const text = question.trim().slice(0, MAX_CHARS);
    if (!text || busy) return;
    const next = [...messages, { role: "user" as const, content: text }];
    setMessages(next);
    setDraft("");
    setBusy(true);
    setError(null);
    try {
      let sent = next.slice(-MAX_MESSAGES).map(({ role, content }) => ({ role, content }));
      if (sent[0]?.role === "assistant") sent = sent.slice(1);
      const res = await fetch(`/api/admin/tenants/${tenantId}/host/onboarding/form/import/ask`, {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ messages: sent, ...(lastImport ? { lastImport } : {}) }),
      });
      if (!res.ok) {
        setError(chatErrorMessage(res.status));
        return;
      }
      const body = await res.json() as {
        answer: string;
        proposal: { keep: KeepArea[]; removed: Removed } | null;
        lesson?: ChatLesson | null;
        cost: { usd: number | null };
      };
      setMessages((prev) => [
        // An unanswered earlier proposal is withdrawn by a newer question.
        ...prev.map((message) => message.proposal?.state === "open"
          ? { ...message, proposal: { ...message.proposal, state: "cancelled" as const } } : message),
        { role: "assistant", content: body.answer, ...(body.proposal ? { proposal: { ...body.proposal, state: "open" as const } } : {}), ...(body.lesson ? { lesson: body.lesson } : {}) },
      ]);
      setCost((prev) => prev + (body.cost.usd ?? 0));
    } catch {
      setError("Povezava ni uspela. Poskusite znova.");
    } finally {
      setBusy(false);
    }
  };

  const setProposal = (index: number, patch: Partial<ResetProposal>) => setMessages((prev) => prev.map((message, i) =>
    i === index && message.proposal ? { ...message, proposal: { ...message.proposal, ...patch } } : message));

  // Runs the ordinary »Počisti obrazec« reset with the proposed keep list.
  const confirmReset = async (index: number, proposal: ResetProposal) => {
    setProposal(index, { state: "running", error: undefined });
    try {
      const res = await fetch(`/api/admin/tenants/${tenantId}/host/onboarding/form/reset`, {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ keep: proposal.keep, dryRun: false }),
      });
      if (!res.ok) {
        setProposal(index, {
          state: "open",
          error: res.status === 409 ? "Oddanega obrazca ni več mogoče spreminjati." : "Čiščenje ni uspelo. Poskusite znova.",
        });
        return;
      }
      const { removed } = await res.json() as { removed: Removed };
      const lines = summaryLines(removed);
      setProposal(index, { state: "done", removed });
      setMessages((prev) => [...prev, {
        role: "assistant",
        content: `Obrazec je počiščen.${lines.length ? `\nOdstranjeno:\n${lines.map((line) => `- ${line}`).join("\n")}` : " Ničesar ni bilo treba odstraniti."}\nVodnik se spremeni šele ob »Prenesi v vodnik«, gostje pa vidijo spremembe po Objavi.`,
      }]);
      void queryClient.invalidateQueries({ queryKey: getOwnerOnboardingQueryKey(tenantId) });
      void queryClient.invalidateQueries({ queryKey: getHostOnboardingQueryKey(`/api/admin/tenants/${tenantId}/host/onboarding/form`) });
    } catch {
      setProposal(index, { state: "open", error: "Povezava ni uspela. Poskusite znova." });
    }
  };

  return <div className="space-y-3" data-testid="import-chat">
    <p className="text-sm text-[#66716A]">
      Vprašajte agenta o trenutnem stanju obrazca, na primer kaj še manjka, ali mu naročite čiščenje (npr. »izbriši vse, obdrži ime, telefon in e-pošto«) ali ga naučite razvrščanja (npr. »terme vedno daj v Wellness«). Agent ob vsakem vprašanju znova prebere obrazec. Sam ničesar ne spremeni: čiščenje pripravi kot predlog, ki ga izvedete s »Potrdi čiščenje«; gradivo dodate pri »Uvoz gradiva«.
    </p>
    <div className="rounded-[10px] border border-[#E8EBE6] bg-[#F4F6F2] p-3 max-h-[46vh] min-h-[160px] overflow-y-auto space-y-3" aria-live="polite" data-testid="import-chat-log">
      {!messages.length && <div className="space-y-2">
        <p className="text-xs font-semibold uppercase tracking-[0.06em] text-[#66716A]">Predlogi vprašanj</p>
        {SUGGESTIONS.map((suggestion) => <button
          key={suggestion} type="button" onClick={() => void ask(suggestion)} disabled={busy}
          className="block w-full text-left rounded-[10px] border border-[#E8EBE6] bg-white px-3 py-2 text-sm text-[#121A14] hover:border-[#157347]"
          data-testid="import-chat-suggestion"
        >{suggestion}</button>)}
      </div>}
      {messages.map((message, index) => <div key={index} className={message.role === "user" ? "flex flex-col items-end" : "flex flex-col items-start gap-2"}>
        <div
          className={`max-w-[88%] rounded-[12px] px-3 py-2 text-sm whitespace-pre-wrap break-words ${message.role === "user" ? "bg-[#157347] text-white" : "bg-white border border-[#E8EBE6] text-[#121A14]"}`}
          data-testid={`import-chat-${message.role}`}
        >{message.content}</div>
        {message.proposal && <ResetProposalCard
          proposal={message.proposal}
          onConfirm={() => void confirmReset(index, message.proposal!)}
          onCancel={() => setProposal(index, { state: "cancelled" })}
        />}
        {message.lesson && <LessonCard tenantId={tenantId} lesson={message.lesson} />}
      </div>)}
      {busy && <div className="flex items-center gap-2 text-sm text-[#66716A]"><Loader2 className="w-4 h-4 animate-spin" />Agent pregleduje obrazec …</div>}
      <div ref={end} />
    </div>
    {error && <p role="alert" className="text-sm rounded-[10px] border px-3 py-2 text-[#121A14]" style={{ borderColor: "#DD9A2B" }}>{error}</p>}
    <form className="flex gap-2 items-end" onSubmit={(event) => { event.preventDefault(); void ask(draft); }}>
      <textarea
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            void ask(draft);
          }
        }}
        maxLength={MAX_CHARS}
        rows={2}
        placeholder="Vprašajte agenta …"
        aria-label="Vprašanje za agenta"
        className="min-w-0 flex-1 rounded-[10px] border border-[#E8EBE6] bg-white p-3 text-sm text-[#121A14] focus:outline-none focus:ring-2 focus:ring-[#157347]/30"
        data-testid="input-import-chat"
        disabled={busy}
      />
      <Button type="submit" disabled={busy || !draft.trim()} aria-label="Pošlji vprašanje" data-testid="button-import-chat-send">
        <Send className="w-4 h-4" />
      </Button>
    </form>
    {cost > 0 && <p className="text-xs text-[#66716A]">Strošek pogovora: {cost.toFixed(4)} USD</p>}
  </div>;
}

function ResetProposalCard({ proposal, onConfirm, onCancel }: { proposal: ResetProposal; onConfirm: () => void; onCancel: () => void }) {
  const lines = summaryLines(proposal.removed);
  const kept = proposal.keep.map((key) => KEEP_LABELS[key]).join(", ");
  const active = proposal.state === "open" || proposal.state === "running";
  return <section
    className="w-full max-w-[88%] rounded-[12px] border-2 bg-white px-3 py-3 text-sm text-[#121A14]"
    style={{ borderColor: active ? "#DD9A2B" : "#E8EBE6" }}
    data-testid="import-chat-reset-proposal"
  >
    <h3 className="flex items-center gap-2 font-semibold"><Eraser className="w-4 h-4" />Predlog čiščenja obrazca</h3>
    <p className="mt-1.5 break-words"><span className="text-[#66716A]">Ostane:</span> {kept || "nič"}</p>
    {lines.length
      ? <><p className="mt-1.5 text-[#66716A]">Odstranjeno iz obrazca, ob »Prenesi v vodnik« tudi iz vodnika (vnosi v koš):</p>
        <ul className="mt-1 list-disc pl-5 space-y-0.5 break-words">{lines.map((line) => <li key={line}>{line}</li>)}</ul></>
      : <p className="mt-1.5 text-[#66716A]">Ni ničesar za odstranitev.</p>}
    {proposal.error && <p role="alert" className="mt-2 rounded-[8px] border px-2 py-1.5" style={{ borderColor: "#DD9A2B" }}>{proposal.error}</p>}
    {proposal.state === "done" && <p className="mt-2 font-semibold text-[#157347]">Izvedeno.</p>}
    {proposal.state === "cancelled" && <p className="mt-2 text-[#66716A]">Preklicano. Obrazec ni spremenjen.</p>}
    {active && <div className="mt-3 flex flex-wrap justify-end gap-2">
      <Button variant="outline" size="sm" disabled={proposal.state === "running"} onClick={onCancel} data-testid="button-reset-proposal-cancel">Prekliči</Button>
      <Button variant="destructive" size="sm" disabled={proposal.state === "running" || !lines.length} onClick={onConfirm} data-testid="button-reset-proposal-confirm">
        {proposal.state === "running" && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}Potrdi čiščenje
      </Button>
    </div>}
  </section>;
}
