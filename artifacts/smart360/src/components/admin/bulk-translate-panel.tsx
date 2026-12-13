// »Prevedi vse manjkajoče« (lastnik, 13. 12. 2026): strojni predlogi za vse
// manjkajoče prevode izbranega jezika. Nič se ne shrani, dokler gostitelj ali
// operater predlogov ne pregleda in klikne »Shrani izbrane«.
import { useState } from "react";
import {
  confirmMachineTranslations,
  previewMachineTranslations,
  type MachineTranslationProposal,
} from "@workspace/api-client-react";
import { AdminButton as Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Loader2, Languages } from "lucide-react";
import { mutationErrorMessage } from "@/lib/manual-pin-feedback";
import { useDoneMarker } from "@/lib/use-done-marker";

type Row = MachineTranslationProposal & { selected: boolean };

// The API's JSON body limit is 100 kB; long rich-text bodies made one big save
// fail with 413 (production, 13. 12. 2026). Save in chunks well under it.
const SAVE_CHUNK_BYTES = 60_000;
const SAVE_CHUNK_ROWS = 25;

type SaveEntry = { model: string; recordId: string; field: string; source: string; value: string };

export function chunkSaveEntries(entries: SaveEntry[]): SaveEntry[][] {
  const chunks: SaveEntry[][] = [];
  let current: SaveEntry[] = [];
  let bytes = 0;
  for (const entry of entries) {
    const size = new TextEncoder().encode(JSON.stringify(entry)).length;
    if (current.length > 0 && (current.length >= SAVE_CHUNK_ROWS || bytes + size > SAVE_CHUNK_BYTES)) {
      chunks.push(current);
      current = [];
      bytes = 0;
    }
    current.push(entry);
    bytes += size;
  }
  if (current.length) chunks.push(current);
  return chunks;
}

export function BulkTranslatePanel({
  tenantId,
  lang,
  langName,
  missingCount,
  headingFor,
  onSaved,
}: {
  tenantId: string;
  lang: string;
  langName: string;
  missingCount: number;
  headingFor: (entry: { model: string; recordId: string; field: string }) => string;
  onSaved: (message: string) => void;
}) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [remaining, setRemaining] = useState(0);
  const [costUsd, setCostUsd] = useState<number | null>(0);
  const [savingProgress, setSavingProgress] = useState<string | null>(null);
  const confirm = { isPending: savingProgress !== null };
  const [savedNote, setSavedNote] = useState("");
  const selectedKey = (rows ?? []).filter((r) => r.selected).map((r) => [r.key, r.value]);
  const saved = useDoneMarker(selectedKey);

  const run = async (start: Row[]) => {
    setRunning(true);
    setError("");
    let collected = start;
    let left = 0;
    try {
      do {
        setProgress(`Prevajam … pripravljenih ${collected.length} od ${Math.max(missingCount, collected.length)}`);
        let batch;
        try {
          batch = await previewMachineTranslations(tenantId, { lang, offset: collected.length });
        } catch {
          // One automatic retry: a single slow model batch must not stop the run.
          batch = await previewMachineTranslations(tenantId, { lang, offset: collected.length });
        }
        collected = [...collected, ...batch.proposals.map((p) => ({ ...p, selected: true }))];
        left = batch.remaining;
        setCostUsd((prev) => (prev === null || batch.cost.usd === null ? null : prev + batch.cost.usd));
        setRows(collected);
        if (batch.proposals.length === 0) break;
      } while (left > 0);
      setRemaining(0);
    } catch (err) {
      setRemaining(left || Math.max(0, missingCount - collected.length));
      setRows(collected);
      setError(`${mutationErrorMessage(err) ?? "Prevajanje ni uspelo."} Pripravljeni predlogi ostanejo; z »Nadaljuj prevajanje« nadaljujete.`);
    } finally {
      setRunning(false);
      setProgress("");
    }
  };

  const reset = () => { setRows(null); setError(""); setRemaining(0); setCostUsd(0); setSavedNote(""); };

  if (rows === null) {
    return (
      <div className="flex flex-wrap items-center gap-3 rounded-[14px] border border-[#E8EBE6] bg-white p-3 text-sm">
        <Button
          size="sm"
          disabled={running || missingCount === 0}
          title={missingCount === 0 ? `V jeziku ${langName} ni manjkajočih prevodov` : undefined}
          onClick={() => void run([])}
          data-testid="button-bulk-translate"
          data-help={`Strojno pripravi predloge za vse manjkajoče prevode v jeziku ${langName} (${missingCount}). Predloge nato pregledate in šele »Shrani izbrane« jih shrani. Obstoječih prevodov ne spremeni. Prevajanje stane nekaj centov.`}
        >
          {running ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Languages className="mr-2 h-4 w-4" />}
          Prevedi vse manjkajoče ({missingCount})
        </Button>
        <span className="text-[#66716A]">{progress || "Pripravi predloge za pregled; nič se ne shrani brez vaše potrditve."}</span>
        {error && <p role="alert" className="w-full text-[#68460A]">{error}</p>}
      </div>
    );
  }

  const selected = rows.filter((r) => r.selected);
  const saveKey = selectedKey;
  const save = async () => {
    const entries = selected.map(({ model, recordId, field, source, value }) => ({ model, recordId, field, source, value }));
    const chunks = chunkSaveEntries(entries);
    const total = { set: 0, skipped: 0, sent: 0 };
    setError("");
    try {
      for (const chunk of chunks) {
        setSavingProgress(`Shranjujem … ${total.sent} od ${entries.length}`);
        const report = await confirmMachineTranslations(tenantId, { lang, entries: chunk });
        total.set += report.set;
        total.skipped += report.skippedExisting + report.skippedChanged;
        total.sent += chunk.length;
      }
    } catch (err) {
      setSavingProgress(null);
      if (total.sent > 0) {
        // Drop already-saved rows so a retry sends only the rest.
        const done = new Set(entries.slice(0, total.sent).map((e) => `${e.model}:${e.recordId}:${e.field}`));
        setRows((current) => (current ?? []).filter((r) => !done.has(`${r.model}:${r.recordId}:${r.field}`)));
        onSaved(`Shranjenih prevodov: ${total.set}. Ostale predloge shranite znova.`);
      }
      setError(`${mutationErrorMessage(err) ?? "Shranjevanje ni uspelo."} ${total.sent > 0 ? `Shranjenih je ${total.set}; preostale predloge ostanejo, kliknite »Shrani izbrane« znova.` : "Nič ni shranjeno; predlogi ostanejo, poskusite znova."}`);
      return;
    }
    setSavingProgress(null);
    // Keep the review open with a white »done« button (owner, 13. 12. 2026).
    saved.markDone(saveKey);
    const message = `Shranjenih prevodov: ${total.set}${total.skipped ? ` · preskočenih (medtem prevedeno ali spremenjen izvirnik): ${total.skipped}` : ""}. Gostje jih vidijo po »Objavi spremembe«.`;
    setSavedNote(message);
    onSaved(message);
  };


  return (
    <div className="space-y-3 rounded-[14px] border border-[#157347] bg-white p-4 text-sm" data-testid="bulk-translate-review">
      <div className="flex flex-wrap items-center gap-2">
        <p className="font-bold">Predlogi strojnega prevoda · {langName}</p>
        <span className="text-[#66716A]">
          {rows.length} predlogov · izbranih {selected.length}
          {costUsd !== null && costUsd > 0 && ` · strošek ${costUsd.toFixed(4)} USD`}
        </span>
      </div>
      <p className="text-[#66716A]">Preglejte predloge in jih po potrebi popravite. Odznačite tiste, ki jih ne želite. Shranijo se šele z »Shrani izbrane«.</p>
      {progress && <p role="status" className="text-[#66716A]"><Loader2 className="mr-1 inline h-4 w-4 animate-spin" />{progress}</p>}
      {error && <p role="alert" className="rounded-[10px] border border-[#DD9A2B] px-3 py-2 text-[#68460A]">{error}</p>}
      {saved.done && savedNote && <p role="status" className="rounded-[10px] border border-[#157347] px-3 py-2 text-[#157347]">{savedNote}</p>}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" done={saved.done} disabled={running || confirm.isPending || selected.length === 0 || saved.done} onClick={() => void save()}
          data-help="Shrani izbrane predloge kot prevode v osnutek vodnika. Že obstoječih prevodov ne prepiše. Gostje jih vidijo po »Objavi spremembe«.">
          {confirm.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
          {savingProgress ?? (saved.done ? `Shranjeno (${selected.length})` : `Shrani izbrane (${selected.length})`)}
        </Button>
        {remaining > 0 && !running && (
          <Button size="sm" variant="outline" onClick={() => void run(rows)}
            data-help="Nadaljuje prevajanje preostalih manjkajočih besedil. Že pripravljeni predlogi ostanejo.">
            Nadaljuj prevajanje ({remaining})
          </Button>
        )}
        <Button size="sm" variant="outline" disabled={running || confirm.isPending}
          onClick={() => setRows(rows.map((r) => ({ ...r, selected: selected.length !== rows.length })))}
          data-help="Izbere vse predloge ali odstrani izbiro vseh.">
          {selected.length === rows.length ? "Odznači vse" : "Izberi vse"}
        </Button>
        <Button size="sm" variant="outline" disabled={running || confirm.isPending} onClick={reset}
          data-help={saved.done ? "Zapre pregled. Shranjeni prevodi ostanejo." : "Zavrže vse predloge. Nič se ne shrani."}>
          {saved.done ? "Zapri" : "Zavrzi predloge"}
        </Button>
      </div>
      <ul className="max-h-[60vh] space-y-2 overflow-y-auto">
        {rows.map((row, index) => (
          <li key={row.key} className="grid gap-2 rounded-[10px] border border-[#E8EBE6] p-3 md:grid-cols-[auto_1fr_1fr]">
            <input type="checkbox" className="mt-1 h-4 w-4" checked={row.selected} aria-label={`Shrani predlog: ${headingFor(row)}`}
              onChange={(e) => setRows(rows.map((r, i) => (i === index ? { ...r, selected: e.target.checked } : r)))} />
            <div>
              <p className="text-xs font-semibold" title={row.key}>{headingFor(row)}</p>
              {row.rich
                ? <div className="prose prose-sm mt-1 max-w-none text-[#66716A]" dangerouslySetInnerHTML={{ __html: row.source }} />
                : <p className="mt-1 whitespace-pre-wrap text-[#66716A]">{row.source}</p>}
            </div>
            {row.rich ? (
              <div>
                <div className="prose prose-sm max-w-none rounded-md bg-[#F4F6F2] p-2" dangerouslySetInnerHTML={{ __html: row.value }} />
                <p className="mt-1 text-xs text-[#66716A]">Oblikovano besedilo popravite po shranjevanju v spodnjem seznamu.</p>
              </div>
            ) : (
              <Textarea
                value={row.value}
                aria-label={`Predlog prevoda: ${headingFor(row)}`}
                rows={Math.min(6, Math.max(1, Math.ceil(row.value.length / 60)))}
                onChange={(e) => setRows(rows.map((r, i) => (i === index ? { ...r, value: e.target.value } : r)))}
              />
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
