import React, { useEffect, useRef, useState } from "react";
import { Loader2, Send } from "lucide-react";
import { AdminButton as Button } from "@/components/ui/button";

export type ChatMessage = { role: "user" | "assistant"; content: string };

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
      let sent = next.slice(-MAX_MESSAGES);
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
      const body = await res.json() as { answer: string; cost: { usd: number | null } };
      setMessages((prev) => [...prev, { role: "assistant", content: body.answer }]);
      setCost((prev) => prev + (body.cost.usd ?? 0));
    } catch {
      setError("Povezava ni uspela. Poskusite znova.");
    } finally {
      setBusy(false);
    }
  };

  return <div className="space-y-3" data-testid="import-chat">
    <p className="text-sm text-[#66716A]">
      Vprašajte agenta o trenutnem stanju obrazca, na primer kaj še manjka. Agent ob vsakem vprašanju znova prebere obrazec. V pogovoru obrazca ne spreminja; gradivo dodate pri »Uvoz gradiva«.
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
      {messages.map((message, index) => <div key={index} className={message.role === "user" ? "flex justify-end" : "flex justify-start"}>
        <div
          className={`max-w-[88%] rounded-[12px] px-3 py-2 text-sm whitespace-pre-wrap break-words ${message.role === "user" ? "bg-[#157347] text-white" : "bg-white border border-[#E8EBE6] text-[#121A14]"}`}
          data-testid={`import-chat-${message.role}`}
        >{message.content}</div>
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
