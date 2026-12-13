import React, { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { FileText, ImagePlus, Link2, Loader2, Sparkles, X } from "lucide-react";
import { AdminButton as Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { getHostOnboardingQueryKey, getOwnerOnboardingQueryKey } from "@/hooks/use-host-onboarding";
import { HostImportChat, type ChatMessage } from "./host-import-chat";
import { HostImportUpdate } from "./host-import-update";
import { CategoryProposalList, ImportLessonsPanel, type CategoryProposal } from "./host-import-lessons";
import { GuideCommandPanel } from "./guide-command-panel";

type Line = { what: string; where?: string; reason?: string };
type ImportReport = {
  placed: Array<{ what: string; where: string }>;
  skipped: Array<{ what: string; reason: string }>;
  images: Array<{ filename: string; where: string }>;
  screenshots?: Array<{ filename: string; crops: number }>;
  gpx?: Array<{ filename: string; where: string }>;
  read?: Array<{ what: string; where: string }>;
  unassignedImages: Array<{ what: string; reason: string }>;
  categoryProposals?: CategoryProposal[];
  cost: { model: string; inputTokens: number; outputTokens: number; usd: number | null };
};

const MAX_IMAGES = 40;
const MAX_TEXTS = 10;
const MAX_URLS = 5;

/** Failure copy by status only; server text is never rendered. */
function importErrorMessage(status: number): string {
  if (status === 400) return "Gradiva ni bilo mogoče prebrati. Preverite datoteke (največ 40 slik, 10 dokumentov, 30 MB na datoteko, 60.000 znakov).";
  if (status === 409) return "Obrazec je bil medtem spremenjen ali že oddan. Osvežite stran in poskusite znova.";
  if (status === 404) return "Obrazec za to namestitev še ni odprt.";
  return "Razvrščanje gradiva ni uspelo. Poskusite znova.";
}

function ReportList({ title, rows, tone }: { title: string; rows: Line[]; tone: "ok" | "warn" }) {
  if (!rows.length) return null;
  return <section className="mt-4">
    <h3 className="text-sm font-semibold text-[#121A14]">{title} <span className="text-[#66716A] font-normal">({rows.length})</span></h3>
    <ul className="mt-2 space-y-1.5 text-sm">
      {rows.map((row, index) => <li key={index} className="rounded-[8px] border px-3 py-2" style={{ borderColor: tone === "warn" ? "#DD9A2B" : "#E8EBE6" }}>
        <span className="break-words text-[#121A14]">{row.what}</span>
        <span className="block text-xs text-[#66716A] mt-0.5 break-words">{row.where ? `→ ${row.where}` : row.reason}</span>
      </li>)}
    </ul>
  </section>;
}

/**
 * `label` / `beforeOpen` / `onReview` let the guide editor host the same agent
 * (owner, Dec 2026: »agent mora biti tudi v okolju vodnika«). The agent still
 * writes only the form package; the guide changes via »Prenesi v vodnik«.
 * `commandMode` (guide editor only) adds »Ukaz«: direct, double-confirmed
 * changes to this guide's draft (owner, 13. 12. 2026).
 */
export function HostMaterialImport({ tenantId, label = "Uvozni agent", beforeOpen, onReview, commandMode = false }: {
  tenantId: string;
  label?: string;
  beforeOpen?: () => Promise<boolean>;
  onReview?: () => void;
  commandMode?: boolean;
}) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [urls, setUrls] = useState("");
  const [texts, setTexts] = useState<File[]>([]);
  const [images, setImages] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<ImportReport | null>(null);
  const [lastReport, setLastReport] = useState<ImportReport | null>(null);
  const [tab, setTab] = useState<"command" | "import" | "update" | "chat" | "lessons">(commandMode ? "command" : "import");
  const [chat, setChat] = useState<ChatMessage[]>([]);
  const textInput = useRef<HTMLInputElement>(null);
  const imageInput = useRef<HTMLInputElement>(null);

  const [opening, setOpening] = useState(false);
  const openDialog = async () => {
    if (beforeOpen) {
      setOpening(true);
      try { if (!(await beforeOpen())) return; } finally { setOpening(false); }
    }
    reset(); setTab(commandMode ? "command" : "import"); setChat([]); setLastReport(null); setOpen(true);
  };
  const reset = () => {
    setText(""); setUrls(""); setTexts([]); setImages([]); setError(null); setReport(null);
  };
  const urlCount = urls.split(/\s+/).filter(Boolean).length;
  const canSubmit = !busy && urlCount <= MAX_URLS &&
    (text.trim().length > 0 || urlCount > 0 || texts.length > 0 || images.length > 0);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const body = new FormData();
      if (text.trim()) body.append("text", text);
      if (urls.trim()) body.append("urls", urls);
      texts.forEach((file) => body.append("texts", file, file.name));
      images.forEach((file) => body.append("images", file, file.name));
      const res = await fetch(`/api/admin/tenants/${tenantId}/host/onboarding/form/import`, {
        method: "POST", body, credentials: "include",
      });
      if (!res.ok) {
        setError(importErrorMessage(res.status));
        return;
      }
      const result = await res.json() as ImportReport;
      setReport(result);
      setLastReport(result);
      setText(""); setUrls(""); setTexts([]); setImages([]);
      void queryClient.invalidateQueries({ queryKey: getOwnerOnboardingQueryKey(tenantId) });
      void queryClient.invalidateQueries({ queryKey: getHostOnboardingQueryKey(`/api/admin/tenants/${tenantId}/host/onboarding/form`) });
    } catch {
      setError("Povezava ni uspela. Poskusite znova.");
    } finally {
      setBusy(false);
    }
  };

  const addFiles = (list: FileList | null, kind: "texts" | "images") => {
    const files = Array.from(list ?? []);
    if (kind === "texts") setTexts((prev) => [...prev, ...files].slice(0, MAX_TEXTS));
    else setImages((prev) => [...prev, ...files].slice(0, MAX_IMAGES));
  };

  return <>
    <Button variant="outline" disabled={opening} onClick={() => void openDialog()} data-testid="button-import-material">
      {opening ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Sparkles className="w-4 h-4 mr-2" />}{label}
    </Button>
    <Dialog open={open} onOpenChange={(next) => { if (!busy) setOpen(next); }}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{commandMode ? "Agent" : "Uvozni agent"}</DialogTitle>
          <DialogDescription>
            {tab === "command" ? "Povejte agentu, kaj naj naredi v tem vodniku. Agent pripravi načrt, spremembe pa izvede šele po vaši dvojni potrditvi neposredno v osnutek vodnika (gostje jih vidijo po Objavi)." : <>Prilepite besedila in spletne povezave ali naložite PDF-je, GPX, fotografije, videe in posnetke zaslona. Agent prebere besedilo, strani PDF in spletne strani, izbere fotografije in poti GPX ter vse razporedi v ustrezne kategorije obrazca. Izpolnjenih polj uvoz ne prepiše in v vodnik ne piše. Za dvojnik drugega vodnika uporabite »Posodobi podatke«: tam agent po vaši potrditvi prepiše navedeno.</>}
          </DialogDescription>
        </DialogHeader>
        {onReview && tab !== "command" && <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[#E8EBE6] bg-[#F4F6F2] px-3 py-2 text-sm" data-testid="guide-agent-review-hint">
          <span className="text-[#66716A]">Vse, kar agent pripravi, pregledate in z »Prenesi v vodnik« prenesete v vodnik.</span>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => { setOpen(false); onReview(); }} data-testid="button-guide-agent-review">Pregled in prenos</Button>
        </div>}

        <div role="tablist" aria-label="Način" className="flex rounded-[10px] border border-[#E8EBE6] bg-[#F4F6F2] p-1 text-sm">
          {([...(commandMode ? [["command", "Ukaz"]] as const : []), ["import", "Uvoz gradiva"], ["update", "Posodobi podatke"], ["chat", "Vprašaj agenta"], ["lessons", "Izkušnje"]] as const).map(([key, label]) => <button
            key={key} type="button" role="tab" aria-selected={tab === key} disabled={busy}
            onClick={() => setTab(key)}
            className={`flex-1 rounded-[8px] px-3 py-1.5 font-semibold ${tab === key ? "bg-white text-[#121A14] shadow-sm" : "text-[#66716A]"}`}
            data-testid={`tab-import-${key}`}
          >{label}</button>)}
        </div>

        {tab === "command" && <GuideCommandPanel tenantId={tenantId} onClose={() => setOpen(false)} />}

        {tab === "update" && <HostImportUpdate tenantId={tenantId} />}

        {tab === "lessons" && <ImportLessonsPanel tenantId={tenantId} />}

        {tab === "chat" && <HostImportChat tenantId={tenantId} messages={chat} setMessages={setChat} lastImport={lastReport} />}

        {tab === "import" && !report && <div className="space-y-4">
          <textarea
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder="Prilepite besedila gostitelja: opis nastanitve, hišni red, Wi-Fi, cenik, priporočila …"
            className="w-full min-h-[180px] rounded-[10px] border border-[#E8EBE6] bg-white p-3 text-sm text-[#121A14] focus:outline-none focus:ring-2 focus:ring-[#157347]/30"
            data-testid="input-import-text"
            disabled={busy}
          />
          <label className="block">
            <span className="flex items-center gap-1.5 text-sm font-medium text-[#121A14]"><Link2 className="w-4 h-4" />Spletne povezave</span>
            <textarea
              value={urls}
              onChange={(event) => setUrls(event.target.value)}
              placeholder={"https://… (ena povezava na vrstico, največ 5)"}
              className="mt-1.5 w-full min-h-[72px] rounded-[10px] border border-[#E8EBE6] bg-white p-3 text-sm text-[#121A14] focus:outline-none focus:ring-2 focus:ring-[#157347]/30"
              data-testid="input-import-urls"
              disabled={busy}
            />
            {urlCount > MAX_URLS && <span className="block text-xs mt-1" style={{ color: "#DD9A2B" }}>Največ {MAX_URLS} povezav na uvoz.</span>}
          </label>
          <div className="flex flex-wrap gap-2">
            <input ref={textInput} type="file" multiple accept=".pdf,.gpx,.txt,.md,.csv,application/pdf,text/plain,text/markdown,text/csv" className="hidden" data-testid="input-import-documents"
              onChange={(event) => { addFiles(event.target.files, "texts"); event.target.value = ""; }} />
            <input ref={imageInput} type="file" multiple accept="image/*,video/*" className="hidden" data-testid="input-import-images"
              onChange={(event) => { addFiles(event.target.files, "images"); event.target.value = ""; }} />
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => textInput.current?.click()}><FileText className="w-4 h-4 mr-2" />Dokumenti: PDF, GPX, besedila</Button>
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => imageInput.current?.click()}><ImagePlus className="w-4 h-4 mr-2" />Slike, videi, posnetki zaslona</Button>
          </div>
          {texts.length + images.length > 0 && (
            <ul className="flex flex-wrap gap-2" aria-label="Izbrane datoteke">
              {texts.map((file, index) => <FileChip key={`t${index}`} name={file.name} disabled={busy} onRemove={() => setTexts((prev) => prev.filter((_, i) => i !== index))} />)}
              {images.map((file, index) => <FileChip key={`i${index}`} name={file.name} disabled={busy} onRemove={() => setImages((prev) => prev.filter((_, i) => i !== index))} />)}
            </ul>
          )}
          <p className="text-xs text-[#66716A]">Agent razpozna vsebino slik; ime datoteke po kraju ali temi (npr. »Plaža Strunjan.jpg«) pomaga. Video dodeli po imenu datoteke. S spletne strani prebere besedilo, fotografije in povezane PDF-je ter GPX (brez podstrani). Največ {MAX_IMAGES} slik ali videov, {MAX_TEXTS} dokumentov (do 30 MB) in {MAX_URLS} povezav na uvoz. Uvoz lahko traja nekaj minut.</p>
          {error && <p role="alert" className="text-sm rounded-[10px] border px-3 py-2 text-[#121A14]" style={{ borderColor: "#DD9A2B" }}>{error}</p>}
          <div className="flex justify-end">
            <Button onClick={() => void submit()} disabled={!canSubmit} data-testid="button-run-import">
              {busy && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}{busy ? "Razvrščam …" : "Razvrsti v obrazec"}
            </Button>
          </div>
        </div>}

        {tab === "import" && report && <div data-testid="import-report">
          <p className="text-sm text-[#121A14]">
            Razporejeno: <strong>{report.placed.length}</strong> · slik: <strong>{report.images.length}</strong>{report.gpx?.length ? <> · poti GPX: <strong>{report.gpx.length}</strong></> : null} · preskočeno: <strong>{report.skipped.length + report.unassignedImages.length}</strong>
          </p>
          <ReportList title="Prebrani dokumenti in spletne strani" tone="ok" rows={report.read ?? []} />
          <ReportList title="Razporejeno v obrazec" tone="ok" rows={report.placed} />
          <CategoryProposalList tenantId={tenantId} proposals={report.categoryProposals ?? []} />
          <ReportList title="Prebrani posnetki zaslona" tone="ok" rows={(report.screenshots ?? []).map((row) => ({ what: row.filename, where: row.crops ? `besedilo razporejeno zgoraj · izrezanih fotografij: ${row.crops}` : "besedilo razporejeno zgoraj · brez fotografij za izrez" }))} />
          <ReportList title="Slike" tone="ok" rows={report.images.map((row) => ({ what: row.filename, where: row.where }))} />
          <ReportList title="Poti GPX" tone="ok" rows={(report.gpx ?? []).map((row) => ({ what: row.filename, where: row.where }))} />
          <ReportList title="Slike in poti brez mesta" tone="warn" rows={report.unassignedImages} />
          <ReportList title="Preskočeno" tone="warn" rows={report.skipped} />
          <p className="mt-4 text-xs text-[#66716A]">
            Strošek: {report.cost.usd === null ? "ni sporočen" : `${report.cost.usd.toFixed(4)} USD`} · {report.cost.inputTokens.toLocaleString("sl-SI")} vhodnih in {report.cost.outputTokens.toLocaleString("sl-SI")} izhodnih žetonov
          </p>
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="outline" onClick={() => setTab("chat")}>Vprašaj agenta</Button>
            <Button variant="outline" onClick={reset}>Uvozi še</Button>
            <Button onClick={() => setOpen(false)}>Zapri</Button>
          </div>
        </div>}
      </DialogContent>
    </Dialog>
  </>;
}

function FileChip({ name, onRemove, disabled }: { name: string; onRemove: () => void; disabled: boolean }) {
  return <li className="flex items-center gap-1 rounded-full border border-[#E8EBE6] bg-[#F4F6F2] pl-3 pr-1 py-1 text-xs text-[#121A14] max-w-full">
    <span className="truncate max-w-[220px]">{name}</span>
    <button type="button" aria-label={`Odstrani ${name}`} disabled={disabled} onClick={onRemove} className="rounded-full p-1 hover:bg-white"><X className="w-3 h-3" /></button>
  </li>;
}
