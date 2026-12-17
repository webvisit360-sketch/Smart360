import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, FileText, Link2, Loader2, Send, XCircle } from "lucide-react";
import { AdminButton as Button } from "@/components/ui/button";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { refreshTenantAfterAdminWrite } from "@/lib/tenant-publication-state";

/**
 * »Ukaz« — tell the agent what to do in this guide (owner, 13. 12. 2026;
 * operator only). The agent prepares a plan; nothing changes until the
 * operator ticks the operations and confirms a second time. Changes go to the
 * guide draft (guests see them after Objava); deletions go to the trash.
 */

type Operation = {
  index: number;
  op: string;
  label: string;
  detail: string | null;
  danger: boolean;
  languages?: string[];
  count?: number;
  videos?: number;
  titles?: number;
  titleTranslations?: number;
  clearSl?: boolean;
  reviewOnly?: boolean;
  dependsOn: number[];
};
type Line = { what: string; where?: string; reason?: string };
type Preview = {
  planId: string | null;
  summary: string;
  review?: {scanned:number;missing:number;clean:number;changes:number;skipped:number;last:string|null};
  report?: { path: string; detail: string }[] | null;
  notes: string[];
  rejected: string[];
  operations: Operation[];
  read: Line[];
  skipped: Line[];
  cost: { inputTokens: number; outputTokens: number; usd: number | null };
};
type Result = { index: number; label: string; ok: boolean; message: string | null };

function replyContext(preview: Preview, results: Result[] | null) {
  const stats = preview.review;
  const lines = results ? [
    `Izvedeno: ${results.filter(r=>r.ok).length} od ${results.length}.`,
    ...results.map(r=>`${r.ok ? "Izvedeno" : "Ni uspelo"}: ${r.label} ${r.message ?? ""}`),
  ] : [preview.summary, ...preview.notes, ...preview.rejected,
    ...(stats ? [`Pregledani: ${stats.scanned}, brez slovenskega opisa: ${stats.missing}, že brez prevodov: ${stats.clean}, za spremembo: ${stats.changes}, preskočeni: ${stats.skipped}.`, stats.last ?? ""] : []),
    ...(preview.report ?? []).map(r=>`${r.path}: ${r.detail}`),
    ...preview.operations.map(op=>`Samo predlog: ${op.label} ${op.detail ?? ""}`),
  ];
  const context = lines.join("\n");
  return context.length > 3000 ? context.slice(0,2950) + "\n[Skrajšano; podatke preveri v vodniku.]" : context;
}

const MAX_FILES = 30;
const WARN = "#DD9A2B";

function previewError(status: number): string {
  if (status === 400) return "Ukaza ali prilog ni bilo mogoče prebrati (največ 30 datotek, do 100 MB na datoteko).";
  if (status === 404) return "Vodnik ni na voljo.";
  return "Agent ni pripravil načrta. Poskusite znova.";
}

export function GuideCommandPanel({ tenantId, onClose }: { tenantId: string; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [text, setText] = useState("");
  const [reply, setReply] = useState("");
  const [turns, setTurns] = useState<{question:string;answer:string;completed:boolean}[]>([]);
  const [urls, setUrls] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const [results, setResults] = useState<Result[] | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const reset = () => {
    setReply(""); setTurns([]); setText(""); setUrls(""); setFiles([]); setError(null); setPreview(null); setSelected(new Set()); setResults(null);
  };

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const body = new FormData();
      body.append("text", text);
      const conversation = preview && reply.trim() ? [...turns, {
        question: replyContext(preview, results),
        completed: results !== null || preview.report != null,
        answer: reply.trim(),
      }] : [];
      if (conversation.length) body.append("conversation", JSON.stringify(conversation.slice(-12)));
      if (urls.trim()) body.append("urls", urls);
      files.forEach((file) => body.append("files", file, file.name));
      const res = await fetch(`/api/admin/tenants/${tenantId}/agent/command/preview`, { method: "POST", body, credentials: "include" });
      if (!res.ok) {
        const reason = res.status === 400 ? await res.json().catch(()=>null) : null;
        setError(reason?.error || previewError(res.status)); return;
      }
      const next = await res.json() as Preview;
      setResults(null); setTurns(conversation); setReply(""); setPreview(next);
      setSelected(new Set(next.operations.filter(op => !op.reviewOnly).map((op) => op.index)));
    } catch {
      setError("Povezava ni uspela. Poskusite znova.");
    } finally {
      setBusy(false);
    }
  };

  // An operation whose parent is not selected cannot run either.
  const effective = (() => {
    const out = new Set<number>();
    for (const op of preview?.operations ?? []) {
      if (selected.has(op.index) && op.dependsOn.every((dep) => out.has(dep))) out.add(op.index);
    }
    return out;
  })();
  const deletions = (preview?.operations ?? []).filter((op) => op.danger && effective.has(op.index)).length;

  const removals = preview?.operations.filter(op=>op.op === "remove_photos" && effective.has(op.index)) ?? [];
  const sum = (key: "count" | "videos" | "titles" | "titleTranslations") => removals.reduce((n,op)=>n+(op[key] ?? 0),0);
  const removed = `Slike: ${sum("count")} · Videi: ${sum("videos")} · Naslovi: ${sum("titles")} · Prevodi naslovov: ${sum("titleTranslations")}`;
  const descriptions = preview?.operations.some(op => op.op === "clear_body");
  const chosen = preview?.operations.filter(op => op.op === "clear_body" && effective.has(op.index)) ?? [];
  const totals = `Vnosi: ${chosen.length} · Slovenski opisi: ${chosen.filter(op => op.clearSl).length} · Prevodi: ${chosen.reduce((sum, op) => sum + (op.languages?.length ?? 0), 0)}`;

  const toggle = (index: number) => setSelected((prev) => {
    const next = new Set(prev);
    if (next.has(index)) next.delete(index); else next.add(index);
    return next;
  });

  const execute = async () => {
    if (!preview?.planId) return;
    setConfirming(false);
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/tenants/${tenantId}/agent/command/confirm`, {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ planId: preview.planId, operations: [...effective] }),
      });
      if (res.status === 409) { setError("Načrt je potekel ali je bil že izveden. Ukaz pošljite znova."); return; }
      if (!res.ok) { setError("Izvedba ni uspela. Preverite vodnik in poskusite znova."); return; }
      const body = await res.json() as { results: Result[] };
      setResults(body.results);
      setFiles([]); setUrls("");
      await refreshTenantAfterAdminWrite(queryClient, tenantId);
      void queryClient.invalidateQueries();
    } catch {
      setError("Povezava ni uspela. Stanje vodnika preverite pred ponovnim poskusom.");
    } finally {
      setBusy(false);
    }
  };

  const errorBox = error && <p role="alert" className="text-sm rounded-[10px] border px-3 py-2 text-[#121A14]" style={{ borderColor: WARN }}>{error}</p>;

  const composer = <form className="space-y-2" onSubmit={e=>{e.preventDefault();if(reply.trim()&&!busy) void submit();}}>
        <label className="block text-sm font-semibold">Nadaljujte pogovor
          <textarea data-testid="command-reply" disabled={busy} value={reply} onChange={e=>setReply(e.target.value)} placeholder="Vprašajte ali napišite naslednji ukaz …" rows={3} maxLength={2000}
            className="mt-2 block w-full resize-y rounded-[10px] border border-[#CCD5CD] bg-white p-3 text-sm font-normal focus:outline-none focus:ring-2 focus:ring-[#157347]/30" />
        </label>
        <div className="flex justify-end"><Button type="submit" className="rounded-[10px] bg-[#157347] text-white hover:bg-[#105d39]" data-testid="send-command-reply" data-help="Pošlje odgovor v istem pogovoru. Ne potrdi izvedbe." disabled={busy || !reply.trim()}>
          {busy ? <Loader2 className="w-4 h-4 mr-2 animate-spin"/> : <Send className="w-4 h-4 mr-2"/>}{busy ? "Pošiljam …" : "Pošlji"}
        </Button></div>
      </form>;
  const thread = turns.length > 0 && <details className="text-sm break-words">
        <summary className="cursor-pointer text-[#157347] font-medium">Pogovor ({turns.length})</summary>
        <p className="mt-2"><strong>Vi:</strong> {text}</p>
        {turns.map((turn,i)=><div key={i} className="mt-2"><p className="whitespace-pre-line"><strong>Agent:</strong> {turn.question}</p><p><strong>Vi:</strong> {turn.answer}</p></div>)}
      </details>;

  if (results) {
    const ok = results.filter((r) => r.ok).length;
    return <div className="space-y-3" data-testid="command-report">
      {thread}
      <p className="text-sm text-[#121A14]" aria-live="polite">{ok ? results.length === 1 ? "Izvedel sem izbrano opravilo." : `Izvedel sem ${ok} od ${results.length} izbranih opravil.` : "Nobeno izbrano opravilo ni uspelo. Razlogi so navedeni spodaj."} {ok > 0 && results.some(r=>r.ok && preview?.operations.find(o=>o.index===r.index)?.op!=="remember") && "Spremembe so v osnutku. Gostje jih vidijo po objavi."}</p>
      <ul className="space-y-1.5 text-sm">
        {results.map((row) => <li key={row.index} className="flex items-start gap-2 rounded-[8px] border px-3 py-2" style={{ borderColor: row.ok ? "#E8EBE6" : WARN }}>
          {row.ok ? <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0 text-[#157347]" /> : <XCircle className="w-4 h-4 mt-0.5 shrink-0" style={{ color: WARN }} />}
          <span className="min-w-0 break-words">{row.label}{(removals.length > 0 || descriptions) && <span className="block text-xs">{preview?.operations.find(op => op.index === row.index)?.detail}</span>}{row.message && <span className="block text-xs text-[#66716A]">{row.message}</span>}</span>
        </li>)}
      </ul>
      {composer}
      {errorBox}
      <div className="flex justify-end gap-2">
        <Button variant="outline" disabled={busy} onClick={reset} data-help="Počisti poročilo in napiši nov ukaz za ta vodnik.">Nov ukaz</Button>
        <Button onClick={onClose} data-help="Zapre okno agenta.">Zapri</Button>
      </div>
    </div>;
  }

  if (preview) {
    return <div className="space-y-3" data-testid="command-preview">
      {thread}
      <p aria-live="polite" className="text-sm text-[#121A14] break-words">{preview.summary}</p>
      {preview.review && <div className="rounded-xl bg-[#F4F6F2] p-3 text-sm space-y-2">
        {[["Pregledani vnosi",preview.review.scanned],["Brez slovenskega opisa",preview.review.missing],
          ["Že brez izbranih prevodov",preview.review.clean],["Za spremembo",preview.review.changes],
          ...(preview.review.skipped ? [["Preskočeni",preview.review.skipped]] : [])].map(([label,count]) =>
            <div key={label} className="flex justify-between gap-3"><span>{label}</span><strong>{count}</strong></div>)}
        {preview.review.last && <p className="text-xs leading-5 text-[#66716A]">{preview.review.last}</p>}
      </div>}
      {preview.operations.some(op=>op.op==="remove_photos") && <div className="rounded-xl bg-[#F4F6F2] p-3 text-sm" aria-live="polite">
        <p className="font-semibold">V koš · Izbrani vnosi: {removals.length}</p>
        <p className="mt-1">{removed}</p>
      </div>}
      {descriptions && <div className="space-y-1 text-sm">
        <p aria-live="polite" className="font-semibold">{totals}</p>
        {preview.operations.some(op => op.reviewOnly) && <p>Vnosi samo s starejšimi odstavki na začetku niso označeni. Preglejte jih posebej.</p>}
        <p>Za izbris: 0 naslovov, 0 fotografij, 0 podstrani. Izbris besedil je trajen.</p>
        <Button type="button" size="sm" variant="outline" disabled={busy} data-help="Spremeni izbor vnosov za izbris opisov."
          onClick={() => setSelected(new Set(effective.size === preview.operations.length ? [] : preview.operations.map(op => op.index)))}>
          {effective.size === preview.operations.length ? "Odznači vse" : "Izberi vse"}
        </Button>
      </div>}
      {[...preview.notes, ...preview.rejected].length > 0 && <ul className="space-y-1 text-sm">
      {[...preview.notes, ...preview.rejected].map((note, i) => <li key={i} className="rounded-[8px] border px-3 py-2 break-words" style={{ borderColor: WARN }}>{note}</li>)}
      </ul>}
      {preview.report ? <ul className="space-y-2 text-sm" aria-label="Pregled osnutka">
        {preview.report.map((row, index) => <li key={index} className="rounded-lg border border-[#E8EBE6] p-3 break-words">
          <strong>{row.path}</strong><p className="mt-1 text-xs leading-5 text-[#66716A]">{row.detail}</p>
        </li>)}
      </ul> : preview.operations.length === 0
        ? null
        : <ul className="space-y-1.5 text-sm" aria-label="Predlagane spremembe">
          {preview.operations.map((op) => {
            const blocked = selected.has(op.index) && !effective.has(op.index);
            return <li key={op.index}>
              <label className="flex items-start gap-2 rounded-[8px] border px-3 py-2 cursor-pointer" style={{ borderColor: op.danger ? WARN : "#E8EBE6" }} data-testid="command-operation">
                <input type="checkbox" className="mt-1 accent-[#157347]" checked={selected.has(op.index)} disabled={busy} onChange={() => toggle(op.index)}
                  data-help={op.op === "clear_body" ? "Po potrditvi se trajno izbrišejo samo opisi v navedenih jezikih." : op.danger ? "Označeno: element se po potrditvi premakne v koš (obnovljivo 30 dni)." : "Označite spremembe, ki naj jih agent izvede."} />
                <span className="min-w-0 break-words">
                  <span style={op.danger ? { color: "#824900", fontWeight: 600 } : undefined}>{op.label}</span>
                  {op.detail && <span className="block text-xs text-[#66716A]">{op.detail}</span>}
                  {blocked && <span className="block text-xs" style={{ color: WARN }}>Ne bo izvedeno: nadrejena sprememba ni izbrana.</span>}
                </span>
              </label>
            </li>;
          })}
        </ul>}
      {[...preview.read, ...preview.skipped].length > 0 && <details className="text-xs text-[#66716A]">
        <summary className="cursor-pointer">Prebrano in preskočeno ({preview.read.length + preview.skipped.length})</summary>
        <ul className="mt-1 space-y-0.5">
          {preview.read.map((row, i) => <li key={`r${i}`} className="break-words">Prebrano: {row.what}</li>)}
          {preview.skipped.map((row, i) => <li key={`s${i}`} className="break-words">Preskočeno: {row.what} — {row.reason}</li>)}
        </ul>
      </details>}
      <p className="text-xs text-[#66716A]">Strošek tega odgovora: {preview.cost.usd === 0 && !preview.cost.inputTokens ? "0 USD (brez klica AI)" : preview.cost.usd === null ? "ni sporočen" : `${preview.cost.usd.toFixed(4)} USD`}</p>
      {composer}
      {errorBox}
      <div className="flex justify-end gap-2">
        <Button variant="outline" disabled={busy} onClick={() => { setPreview(null); setError(null); setReply(""); setTurns([]); }} data-help="Nazaj na ukaz; nič se ne spremeni.">Nazaj</Button>
        {preview.planId && <Button disabled={busy || !!reply.trim() || effective.size === 0} onClick={() => setConfirming(true)} data-testid="button-command-execute"
          data-help="Izvede označene spremembe v osnutku vodnika. Pred izvedbo še enkrat vpraša za potrditev.">
          {busy && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}Izvedi izbrane ({effective.size})
        </Button>}
      </div>
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent data-testid="dialog-command-confirm">
          <AlertDialogHeader>
            <AlertDialogTitle>Izvedem {effective.size} {effective.size === 1 ? "spremembo" : effective.size === 2 ? "spremembi" : effective.size <= 4 ? "spremembe" : "sprememb"}{deletions ? ` (od tega ${deletions} ${deletions === 1 ? "brisanje" : deletions === 2 ? "brisanji" : deletions <= 4 ? "brisanja" : "brisanj"})` : ""}?</AlertDialogTitle>
            <AlertDialogDescription className="space-y-2 text-left">
              <span className="block">Spremembe se zapišejo v osnutek vodnika. Gostje jih vidijo šele po objavi.</span>
              {descriptions && <span className="block font-semibold">{preview.summary}<br />{totals}<br />Izbranih besedil ni mogoče obnoviti iz koša.</span>}
              {removals.length > 0 && <span className="block font-semibold">{removed}. Vnosi in opisi ostanejo. Obnova ustvari ločen skrit vnos.</span>}
              {!descriptions && deletions > 0 && <span className="block font-semibold" style={{ color: WARN }}>Izbrisani elementi gredo v koš in jih lahko obnovite 30 dni.</span>}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Prekliči</AlertDialogCancel>
            <AlertDialogAction onClick={() => void execute()} data-testid="button-command-confirm">{descriptions ? "Potrdi brisanje" : "Izvedi"}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>;
  }

  return <div className="space-y-4" data-testid="command-input">
    <textarea
      value={text}
      onChange={(event) => setText(event.target.value)}
      placeholder={"Npr. »Ustvari kategorijo Vinske kleti v Okolici in vanjo dodaj priložene fotografije« ali »Kopiraj vnos Plaža Simonov zaliv iz vodnika Meli Pu v Kopanje« ali »Izbriši kategorijo Kolesarjenje«."}
      className="w-full min-h-[140px] rounded-[10px] border border-[#E8EBE6] bg-white p-3 text-sm text-[#121A14] focus:outline-none focus:ring-2 focus:ring-[#157347]/30"
      data-testid="input-command-text"
      disabled={busy}
    />
    <Button type="button" variant="outline" size="sm" className="max-w-full h-auto py-2 whitespace-normal" disabled={busy || !!text.trim() || !!files.length || !!urls.trim()}
      data-help="V prazen ukaz vstavi pregled prevodov brez slovenskega opisa. Brisanje zahteva predogled in potrditev."
      onClick={() => setText("Izbriši vse prevode, kjer slovenskega besedila ni več.")}>Prevodi brez slovenskega opisa</Button>
    <label className="block">
      <span className="flex items-center gap-1.5 text-sm font-medium text-[#121A14]"><Link2 className="w-4 h-4" />Spletne povezave</span>
      <textarea value={urls} onChange={(event) => setUrls(event.target.value)} disabled={busy}
        placeholder="https://… (ena povezava na vrstico, največ 5)"
        className="mt-1.5 w-full min-h-[60px] rounded-[10px] border border-[#E8EBE6] bg-white p-3 text-sm text-[#121A14] focus:outline-none focus:ring-2 focus:ring-[#157347]/30"
        data-testid="input-command-urls" />
    </label>
    <div className="flex flex-wrap gap-2">
      <input ref={fileInput} type="file" multiple accept="image/*,video/*,.pdf,application/pdf" className="hidden" data-testid="input-command-files"
        onChange={(event) => { const list = Array.from(event.target.files ?? []); setFiles((prev) => [...prev, ...list].slice(0, MAX_FILES)); event.target.value = ""; }} />
      <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => fileInput.current?.click()}
        data-help="Priložite fotografije (JPG, PNG …), videe ali PDF-je. V ukazu povejte, kam naj jih agent umesti.">
        <FileText className="w-4 h-4 mr-2" />Fotografije, videi, PDF
      </Button>
    </div>
    {files.length > 0 && <ul className="flex flex-wrap gap-2" aria-label="Priložene datoteke">
      {files.map((file, index) => <li key={index} className="flex items-center gap-1 rounded-full border border-[#E8EBE6] bg-[#F4F6F2] pl-3 pr-1 py-1 text-xs text-[#121A14] max-w-full">
        <span className="truncate max-w-[220px]">{file.name}</span>
        <button type="button" aria-label={`Odstrani ${file.name}`} disabled={busy} onClick={() => setFiles((prev) => prev.filter((_, i) => i !== index))}
          className="rounded-full p-1 hover:bg-white" data-help="Odstrani to prilogo iz ukaza.">×</button>
      </li>)}
    </ul>}
    <p className="text-xs text-[#66716A]">Vprašate lahko »Kaj si danes naredil?« ali »Kje manjkajo fotografije?« ali naročite »Kjer sem odstranil slovenski opis, odstrani še prevode«. Agent pozna potrjene posege zadnjih 24 ur v tem vodniku. Primer: »Kjer si prej izbrisal prevode, odstrani še slike, videe in naslove.« Naslov vnosa se premakne v koš skupaj s prevodi naslova. Po želji omejite brisanje na določene vnose ali jezike. Brez omejitve se predlagajo vsi jeziki. Agent lahko ustvari ali izbriše podstrani, kategorije in vnose, uredi naslov in besedilo vnosa, doda priložene fotografije in videe ter kopira vnose, kategorije in fotografije iz drugih vodnikov (vodnik imenujte v ukazu). Iz PDF-ja vzame besedilo in fotografije; PDF kot datoteka ne gre v vodnik. Najprej pokaže načrt, spremembe izvede šele po vaši dvojni potrditvi. Pravilo za prihodnje delo mu povejte z »Zapomni si: …«.</p>
    {errorBox}
    <div className="flex justify-end">
      <Button onClick={() => void submit()} disabled={busy || !text.trim()} data-testid="button-command-preview"
        data-help="Agent prebere ukaz in priloge ter pripravi načrt sprememb. V vodnik še nič ne zapiše.">
        {busy ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Send className="w-4 h-4 mr-2" />}{busy ? "Pripravljam načrt …" : "Pripravi načrt"}
      </Button>
    </div>
  </div>;
}
