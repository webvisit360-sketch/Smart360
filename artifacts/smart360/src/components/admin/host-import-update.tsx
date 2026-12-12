import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { AdminButton as Button } from "@/components/ui/button";
import { getHostOnboardingQueryKey, getOwnerOnboardingQueryKey } from "@/hooks/use-host-onboarding";

type Change = { area: string; before: string; after: string };
type Preview = {
  revision: number;
  canonicalRevision: string;
  patch: Record<string, unknown>;
  whatsapp: string | null;
  changes: Change[];
  skipped: Array<{ what: string; reason: string }>;
  cost: { usd: number | null; inputTokens: number; outputTokens: number };
};

/**
 * »Posodobi podatke« (operator only): for a guide copied from another one.
 * The agent proposes overwrites only for what the text names; nothing is
 * saved until »Potrdi spremembe«. The guide changes only with »Prenesi v
 * vodnik« and guests see it after Objava.
 */
export function HostImportUpdate({ tenantId }: { tenantId: string }) {
  const queryClient = useQueryClient();
  const base = `${import.meta.env.BASE_URL}api/admin/tenants/${tenantId}/host/onboarding/form`;
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [done, setDone] = useState(false);

  const post = (path: string, body: unknown) => fetch(`${base}${path}`, {
    method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });

  const run = async () => {
    setBusy(true); setError(""); setPreview(null); setDone(false);
    try {
      const res = await post("/import/update", { text });
      if (!res.ok) {
        setError(res.status === 409 ? "Oddanega obrazca ni več mogoče spreminjati." : res.status === 404 ? "Obrazec za to namestitev še ni odprt." : "Agent ni uspel. Poskusite znova.");
        return;
      }
      setPreview(await res.json() as Preview);
    } catch {
      setError("Povezava ni uspela. Poskusite znova.");
    } finally {
      setBusy(false);
    }
  };

  const confirm = async () => {
    if (!preview) return;
    setBusy(true); setError("");
    try {
      const res = await post("/import/update/confirm", {
        revision: preview.revision, canonicalRevision: preview.canonicalRevision, patch: preview.patch, whatsapp: preview.whatsapp,
      });
      if (!res.ok) {
        setError(res.status === 409 ? "Obrazec je bil medtem spremenjen. Zaženite posodobitev znova." : "Sprememb ni bilo mogoče shraniti. Poskusite znova.");
        return;
      }
      setDone(true);
      setText("");
      void queryClient.invalidateQueries({ queryKey: getOwnerOnboardingQueryKey(tenantId) });
      void queryClient.invalidateQueries({ queryKey: getHostOnboardingQueryKey(`/api/admin/tenants/${tenantId}/host/onboarding/form`) });
    } catch {
      setError("Povezava ni uspela. Poskusite znova.");
    } finally {
      setBusy(false);
    }
  };

  if (done && preview) {
    return <div className="space-y-3 text-sm" data-testid="update-done">
      <p>Shranjeno v obrazec: <strong>{preview.changes.length}</strong> sprememb. V vodnik jih prenese »Prenesi v vodnik«, gostje jih vidijo po Objavi. Zamenjane ponudbe gredo ob prenosu v koš (obnovljivo).</p>
      <div className="flex justify-end"><Button variant="outline" onClick={() => { setPreview(null); setDone(false); }}>Nova posodobitev</Button></div>
    </div>;
  }

  return <div className="space-y-4">
    {!preview && <>
      <p className="text-sm text-[#66716A]">Za vodnik, ustvarjen kot dvojnik: napišite samo, kar je pri tej nastanitvi drugače (npr. naslov, telefon, WhatsApp, dobrodošlica, prodaja izdelkov, najem, hišna pravila). Agent prepiše samo navedeno; ostalo ostane. Pred shranjevanjem pokaže predogled »staro → novo«. Seznam izdelkov ali najema se zamenja v celoti.</p>
      <textarea
        value={text} disabled={busy} onChange={(event) => setText(event.target.value)}
        placeholder={"Naslov: …\nTelefon: …\nWhatsApp: …\nDobrodošlica: …\nProdaja izdelkov: …\nNajem: …\nHišna pravila: …"}
        className="w-full min-h-[220px] rounded-[10px] border border-[#E8EBE6] bg-white p-3 text-sm text-[#121A14] focus:outline-none focus:ring-2 focus:ring-[#157347]/30"
        data-testid="input-update-text"
      />
    </>}
    {preview && <div data-testid="update-preview">
      {preview.changes.length === 0
        ? <p className="text-sm">Agent ni našel nobenih sprememb glede na trenutni obrazec.</p>
        : <>
          <h3 className="text-sm font-semibold">Predlagane spremembe ({preview.changes.length})</h3>
          <ul className="mt-2 space-y-2 text-sm">
            {preview.changes.map((change, index) => <li key={index} className="rounded-[8px] border border-[#E8EBE6] px-3 py-2">
              <p className="font-semibold">{change.area}</p>
              <div className="mt-1 grid gap-2 sm:grid-cols-2">
                <div><span className="text-xs text-[#66716A]">Staro</span><p className="whitespace-pre-wrap break-words text-[#66716A] line-through decoration-[#DD9A2B]">{change.before || "(prazno)"}</p></div>
                <div><span className="text-xs text-[#66716A]">Novo</span><p className="whitespace-pre-wrap break-words">{change.after}</p></div>
              </div>
            </li>)}
          </ul>
        </>}
      {preview.skipped.length > 0 && <section className="mt-4">
        <h3 className="text-sm font-semibold">Ni upoštevano ({preview.skipped.length})</h3>
        <ul className="mt-2 space-y-1.5 text-sm">{preview.skipped.map((row, index) => <li key={index} className="rounded-[8px] border px-3 py-2" style={{ borderColor: "#DD9A2B" }}>
          {row.what}<span className="block text-xs text-[#66716A]">{row.reason}</span></li>)}</ul>
      </section>}
      <p className="mt-3 text-xs text-[#66716A]">Strošek: {preview.cost.usd === null ? "ni sporočen" : `${preview.cost.usd.toFixed(4)} USD`}</p>
    </div>}
    {error && <p role="alert" className="text-sm rounded-[10px] border px-3 py-2" style={{ borderColor: "#DD9A2B" }}>{error}</p>}
    <div className="flex justify-end gap-2">
      {preview && <Button variant="outline" disabled={busy} onClick={() => setPreview(null)}>Nazaj</Button>}
      {!preview && <Button disabled={busy || !text.trim()} onClick={() => void run()} data-testid="button-run-update">
        {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{busy ? "Berem …" : "Pokaži spremembe"}
      </Button>}
      {preview && preview.changes.length > 0 && <Button disabled={busy} onClick={() => void confirm()} data-testid="button-confirm-update">
        {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Potrdi spremembe
      </Button>}
    </div>
  </div>;
}
